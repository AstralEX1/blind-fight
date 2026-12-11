// BlindFight browser client SDK: event-driven, non-blocking commands over a serial tx queue.
// Every command returns at once and never throws; results and failures arrive as events (events.ts).
// The chain layer sits behind ChainPort (see chain.ts for the viem + @zama-fhe/sdk implementation).
import type { Hex } from "viem";
import {
  CARDS,
  MAX_KILLS,
  NONE,
  SECRET_ROUNDS,
  ROUNDS,
  decodeKill,
  encodeKill,
  maskPick,
  publicDeals,
  randomPads,
  secretPools,
} from "./blindfight";
import type { Kill } from "./blindfight";
import { Emitter } from "./events";
import type { BreakdownRows, CardCategory, CardRef, EventMap, EventName } from "./events";
import { DEFAULT_POLICIES, JobQueue, NonRetryable, errMessage } from "./queue";
import type { JobInfo, RetryPolicy } from "./queue";

export * from "./events";
export type { JobInfo, JobStatus, RetryPolicy } from "./queue";

// ------------------------------------------------------------------ chain port

export interface ChainEvent {
  name: string;
  args: Record<string, unknown>;
}
export interface TxReceipt {
  hash: Hex;
  blockNumber: number;
  /** Decoded contract events of the receipt (e.g. MatchCreated). */
  events: ChainEvent[];
}

/** Everything the client needs from the outside world. Inject a fake in tests. */
export interface ChainPort {
  readonly address: Hex;
  balance(): Promise<bigint>;
  /** Encrypt euint8 values in one input proof for (contract, burner). */
  encrypt8(values: readonly number[]): Promise<{ handles: Hex[]; proof: Hex }>;
  /** Submit a contract call; resolves with the tx hash once the RPC accepted it. */
  send(fn: string, args: readonly unknown[]): Promise<Hex>;
  /** Wait for the receipt; must throw on a reverted tx. */
  waitReceipt(hash: Hex): Promise<TxReceipt>;
  /** Contract view pinned to a block (public RPCs are load-balanced and stale otherwise). */
  readAt<T = unknown>(block: number, fn: string, args: readonly unknown[]): Promise<T>;
  /** One attempt at a user decrypt; retries are the client's job. Result keyed by handle. */
  userDecrypt(handles: readonly Hex[]): Promise<Record<string, bigint>>;
  /** One attempt at a public decrypt; `proof` is the KMS decryption proof for on-chain checks. */
  publicDecrypt(handles: readonly Hex[]): Promise<{ clearValues: Record<string, bigint>; proof: Hex }>;
  aclStatus(handle: Hex, addresses: readonly Hex[]): Promise<{ publicDecryptable: boolean; allowed: Record<string, boolean> }>;
}

// ------------------------------------------------------------------ contract view shapes (subset)

interface MatchViewLite {
  publicSeed: Hex;
  secretSeed: Hex;
  burnedMission: Hex;
  burnedIntrigue: Hex;
  botStyle: Hex;
  outcomeHandle: Hex;
}
interface SeatViewLite {
  vulnCard: Hex;
  missionCard: Hex;
  intrigueCard: Hex;
  curseSlot: Hex;
  vulnPts: Hex;
  missionPts: Hex;
  bonus: Hex;
  total: Hex;
  paidHitsOn: Hex;
}

// ------------------------------------------------------------------ options

export interface ClientOptions {
  /** Override retry policies (tests use tiny delays). */
  policies?: Partial<Record<"tx" | "decrypt", Partial<RetryPolicy>>>;
  /** Override the pad generator (tests). */
  pads?: () => [number, number, number];
  sleep?: (ms: number) => Promise<void>;
}

export interface Command {
  /** Job id of the main job the command queued, or null when it was rejected or held. */
  jobId: string | null;
}

type Item = { kind: "pick" | "report"; round: number };
// Contract order: draft(r) needs reportsDone == r-1; report(r) needs draft(r) on secret rounds.
const SEQUENCE: Item[] = [
  { kind: "pick", round: 1 },
  { kind: "report", round: 1 },
  { kind: "pick", round: 2 },
  { kind: "report", round: 2 },
  { kind: "report", round: 3 },
  { kind: "report", round: 4 },
  { kind: "report", round: 5 },
  { kind: "pick", round: 6 },
  { kind: "report", round: 6 },
];
const ZERO32 = "0x" + "0".repeat(64);
const catalogRef = (cat: keyof typeof CARDS.ids, index: number): CardRef => ({ index, id: CARDS.ids[cat][index] });
const cardOrNull = (cat: keyof typeof CARDS.ids, index: number): CardRef | null => (index === NONE ? null : catalogRef(cat, index));

function val(map: Record<string, bigint>, handle: string): bigint {
  if (handle in map) return map[handle];
  const k = Object.keys(map).find((x) => x.toLowerCase() === handle.toLowerCase());
  if (k === undefined) throw new Error(`decrypt result misses handle ${handle.slice(0, 10)}`);
  return map[k];
}

export class BlindFightClient {
  private ev = new Emitter();
  private q: JobQueue;

  private padsClear?: [number, number, number];
  private encP?: Promise<{ handles: Hex[]; proof: Hex }>;
  private warmed = false;
  private createJob: string | null = null;
  private matchIdValue?: bigint;
  private publicSeed?: number;
  private cursor = 0;
  private buffered = new Map<string, () => void>();
  private submitted = new Set<string>();
  private curseBanSent = false;
  private curseRevealed = false;
  private report4Queued = false;
  private finalizeQueued = false;
  private status: { relayer?: "up" | "down"; rpc?: "up" | "down" } = {};

  constructor(private port: ChainPort, private opts: ClientOptions = {}) {
    const policies = {
      tx: { ...DEFAULT_POLICIES.tx, ...opts.policies?.tx },
      decrypt: { ...DEFAULT_POLICIES.decrypt, ...opts.policies?.decrypt },
    };
    this.q = new JobQueue(
      {
        retry: (job, attempt, max, reason, nextMs) => {
          const nextInSec = Math.round(nextMs / 100) / 10;
          if (job.kind === "tx") this.ev.emit("tx.retry", { jobId: job.id, label: job.label, attempt, maxAttempts: max, reason, nextInSec });
          else this.ev.emit("decrypt.retry", { jobId: job.id, label: job.label, attempt, reason, nextInSec });
        },
        failed: (job, error) => this.ev.emit("tx.failed", { jobId: job.id, label: job.label, error, kind: job.kind }),
      },
      policies,
      opts.sleep,
    );
  }

  // ---------------------------------------------------------------- events

  on<K extends EventName>(name: K, fn: (p: EventMap[K]) => void) {
    return this.ev.on(name, fn);
  }
  off<K extends EventName>(name: K, fn: (p: EventMap[K]) => void) {
    this.ev.off(name, fn);
  }
  once<K extends EventName>(name: K, fn: (p: EventMap[K]) => void) {
    return this.ev.once(name, fn);
  }
  onAny(fn: <K extends EventName>(name: K, payload: EventMap[K]) => void) {
    return this.ev.onAny(fn);
  }

  get address(): Hex {
    return this.port.address;
  }
  get matchId(): string | undefined {
    return this.matchIdValue?.toString();
  }

  // ---------------------------------------------------------------- commands

  /** Page load: read the burner balance (session.ready) and pre-encrypt the 3 pads. Idempotent. */
  prewarm(): Command {
    return this.guard("prewarm", () => {
      if (this.warmed) return { jobId: null };
      this.warmed = true;
      this.padsClear ??= (this.opts.pads ?? randomPads)();
      this.q.detach({ label: "encrypt pads", kind: "decrypt", run: () => this.encrypted().then(() => undefined) });
      const jobId = this.q.detach({
        label: "session",
        kind: "decrypt",
        run: async () => {
          const bal = await this.rpc(() => this.port.balance());
          this.ev.emit("session.ready", { address: this.port.address, funded: bal > 0n, balanceWei: bal.toString() });
        },
      });
      return { jobId };
    });
  }

  /** Page load (not on Play): send createBotMatch and start both seed decrypts. Idempotent. */
  createMatch(): Command {
    return this.guard("createMatch", () => {
      if (this.createJob) return { jobId: this.createJob };
      this.prewarm();
      const jobId = this.q.enqueue({
        label: "createBotMatch",
        kind: "tx",
        run: async () => {
          const enc = await this.relay(() => this.encrypted());
          const hash = await this.rpc(() => this.port.send("createBotMatch", [enc.handles, enc.proof]));
          this.ev.emit("match.setupSent", { hash });
          const rc = await this.rpc(() => this.port.waitReceipt(hash));
          const created = rc.events.find((e) => e.name === "MatchCreated");
          if (!created) throw new Error("MatchCreated not in receipt");
          this.matchIdValue = BigInt(created.args.id as bigint | number | string);
          this.ev.emit("match.created", { matchId: this.matchIdValue.toString(), block: rc.blockNumber, hash });
          return rc;
        },
        after: (rc) => {
          this.startSecretDeals(rc.blockNumber);
          this.startPublicDeals(rc.blockNumber);
        },
      });
      this.createJob = jobId;
      return { jobId };
    });
  }

  /** Secret draft pick (rounds 1, 2, 6). Held until the contract can accept it, then queued in order. */
  submitPick(round: number, slot: number): Command {
    return this.guard(`pick r${round}`, () => {
      const label = `pick r${round}`;
      if (!(SECRET_ROUNDS as readonly number[]).includes(round)) return this.reject(label, "round has no secret draft (1, 2 or 6)");
      if (!Number.isInteger(slot) || slot < 0 || slot > 3) return this.reject(label, "slot must be 0..3");
      if (!this.createJob || !this.padsClear) return this.reject(label, "createMatch() was not called");
      const key = `pick${round}`;
      if (this.submitted.has(key)) return this.reject(label, "pick already submitted");
      this.submitted.add(key);
      this.ev.emit("pick.queued", { round, slot });
      const pad = this.padsClear[SECRET_ROUNDS.indexOf(round as 1 | 2 | 6)];
      const masked = maskPick(slot, pad);
      this.buffered.set(key, () => this.enqueuePick(round, masked));
      this.flush();
      return { jobId: null };
    });
  }

  /** Public Curse ban (0..2). Must reach the chain before report 4 (otherwise it is auto-locked). */
  lockCurseBan(ban: number): Command {
    return this.guard("lockCurseBan", () => {
      const label = "lockCurseBan";
      if (!Number.isInteger(ban) || ban < 0 || ban > 2) return this.reject(label, "ban must be 0..2");
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      if (this.curseBanSent) return this.reject(label, "curse ban already sent");
      if (this.report4Queued) return this.reject(label, "too late: curse is auto-locked at report 4");
      this.curseBanSent = true;
      const jobId = this.q.enqueue({
        label,
        kind: "tx",
        run: async () => this.tx("lockCurseBan", [this.needMatch(), ban]),
        after: (rc) => this.startCurseReveal(rc.blockNumber),
      });
      return { jobId };
    });
  }

  /** Report one fight. `winner`: 0 me, 1 bot, 2 draw. `kills` in kill order (killer 0 = me). */
  submitReport(round: number, winner: 0 | 1 | 2, kills: readonly (Kill | number)[]): Command {
    return this.guard(`report r${round}`, () => {
      const label = `report r${round}`;
      if (!Number.isInteger(round) || round < 1 || round > ROUNDS) return this.reject(label, "round must be 1..6");
      if (winner !== 0 && winner !== 1 && winner !== 2) return this.reject(label, "winner must be 0, 1 or 2");
      if (kills.length > MAX_KILLS) return this.reject(label, `at most ${MAX_KILLS} kills`);
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      const key = `report${round}`;
      if (this.submitted.has(key)) return this.reject(label, "report already submitted");
      const list: Kill[] = kills.map((k) => (typeof k === "number" ? decodeKill(k) : k));
      const words = list.map(encodeKill); // validates the fact mask
      this.submitted.add(key);
      this.buffered.set(key, () => this.enqueueReport(round, winner, list, words));
      this.flush();
      return { jobId: null };
    });
  }

  /** After report 6: finalize, decrypt the outcome, disclose the breakdown, settle. */
  finalize(): Command {
    return this.guard("finalize", () => {
      const label = "finalize";
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      if (this.finalizeQueued) return this.reject(label, "finalize already queued");
      this.finalizeQueued = true;
      const jobId = this.q.enqueue({
        label,
        kind: "tx",
        run: () => this.tx("finalize", [this.needMatch()], undefined, undefined, "final"),
        after: (rc) => this.startOutcome(rc.blockNumber),
      });
      this.q.enqueue({
        label: "discloseBreakdown",
        kind: "tx",
        run: () => this.tx("discloseBreakdown", [this.needMatch()]),
        after: (rc) => this.startBreakdown(rc.blockNumber),
      });
      return { jobId };
    });
  }

  /** Re-run a failed job (tx.failed / decrypt failure carry the handle). Returns false if it is not retryable. */
  retry(jobId: string): boolean {
    try {
      return this.q.retry(jobId);
    } catch {
      return false;
    }
  }

  jobs(): JobInfo[] {
    return this.q.list();
  }

  /** Inspector: who may decrypt `handle`. Defaults to the burner address. */
  inspectAcl(handle: Hex, addresses?: readonly Hex[]): Command {
    return this.guard("aclStatus", () => {
      const jobId = this.q.detach({
        label: "aclStatus",
        kind: "decrypt",
        run: async () => {
          const r = await this.rpc(() => this.port.aclStatus(handle, addresses ?? [this.port.address]));
          this.ev.emit("aclStatus", { handle, publicDecryptable: r.publicDecryptable, allowed: r.allowed });
        },
      });
      return { jobId };
    });
  }

  /** PvP is out of scope for this version: reported as an event, never thrown. */
  createPvpMatch(): Command {
    return this.reject("createPvpMatch", "not implemented");
  }
  joinPvpMatch(_matchId: string): Command {
    return this.reject("joinPvpMatch", "not implemented");
  }

  /** Resolves when no job is running and the serial lane is empty or stalled (tests, loading screens). */
  whenIdle(): Promise<void> {
    return this.q.idle();
  }

  // ---------------------------------------------------------------- internals

  private guard(label: string, f: () => Command): Command {
    try {
      return f();
    } catch (e) {
      return this.reject(label, errMessage(e));
    }
  }

  private reject(label: string, error: string): Command {
    this.ev.emit("tx.failed", { jobId: null, label, error, kind: "tx" });
    return { jobId: null };
  }

  private needMatch(): bigint {
    if (this.matchIdValue === undefined) throw new NonRetryable("match not created yet");
    return this.matchIdValue;
  }

  private setStatus(part: "rpc" | "relayer", up: boolean) {
    const v = up ? "up" : "down";
    if (this.status[part] === v) return;
    this.status[part] = v;
    this.ev.emit("chain.status", { relayer: this.status.relayer ?? "up", rpc: this.status.rpc ?? "up" });
  }
  private async rpc<T>(f: () => Promise<T>): Promise<T> {
    try {
      const r = await f();
      this.setStatus("rpc", true);
      return r;
    } catch (e) {
      this.setStatus("rpc", false);
      throw e;
    }
  }
  private async relay<T>(f: () => Promise<T>): Promise<T> {
    try {
      const r = await f();
      this.setStatus("relayer", true);
      return r;
    } catch (e) {
      this.setStatus("relayer", false);
      throw e;
    }
  }

  private encrypted() {
    if (!this.padsClear) this.padsClear = (this.opts.pads ?? randomPads)();
    if (!this.encP) {
      const p = this.port.encrypt8(this.padsClear);
      this.encP = p;
      p.catch(() => {
        if (this.encP === p) this.encP = undefined; // allow a later attempt to re-encrypt
      });
    }
    return this.encP;
  }

  /** One tx attempt: send, wait for the receipt. Emits `<prefix>.sent` / `<prefix>.mined` for picks, reports, finalize. */
  private async tx(fn: string, args: readonly unknown[], prefix?: "pick" | "report", round?: number, finalPrefix?: "final"): Promise<{ hash: Hex; blockNumber: number; events: { name: string; args: Record<string, unknown> }[] }> {
    const hash = await this.rpc(() => this.port.send(fn, args));
    if (prefix === "pick") this.ev.emit("pick.sent", { round: round!, hash });
    if (prefix === "report") this.ev.emit("report.sent", { round: round!, hash });
    if (finalPrefix) this.ev.emit("final.sent", { hash });
    const rc = await this.rpc(() => this.port.waitReceipt(hash));
    if (prefix === "pick") this.ev.emit("pick.mined", { round: round!, hash, block: rc.blockNumber });
    if (prefix === "report") this.ev.emit("report.mined", { round: round!, hash, block: rc.blockNumber });
    if (finalPrefix) this.ev.emit("final.mined", { hash, block: rc.blockNumber });
    return rc;
  }

  private flush() {
    while (this.cursor < SEQUENCE.length) {
      const it = SEQUENCE[this.cursor];
      const fn = this.buffered.get(`${it.kind}${it.round}`);
      if (!fn) return;
      this.buffered.delete(`${it.kind}${it.round}`);
      this.cursor++;
      fn();
    }
  }

  private enqueuePick(round: number, masked: number) {
    this.q.enqueue({
      label: `draft r${round}`,
      kind: "tx",
      round,
      run: () => this.tx("draft", [this.needMatch(), round, masked], "pick", round),
      after: (rc) => this.startPickReveal(round, rc.blockNumber),
    });
    if (round === 6) {
      this.q.enqueue({ label: "prepareScore", kind: "tx", round, run: () => this.tx("prepareScore", [this.needMatch()]) });
    }
  }

  private enqueueReport(round: number, winner: number, kills: Kill[], words: number[]) {
    if (round === 4) this.report4Queued = true;
    this.q.enqueue({
      label: `report r${round}`,
      kind: "tx",
      round,
      run: () => this.tx("report", [this.needMatch(), round, winner, words, "0x", "0x"], "report", round),
      after: (rc) => {
        this.startHint(round, kills, rc.blockNumber);
        if (round === 4 && !this.curseRevealed) this.startCurseReveal(rc.blockNumber); // auto-locked at report 4
      },
    });
  }

  // ---------------------------------------------------------------- post steps (detached, off the tx queue)

  private detachJob(label: string, run: () => Promise<void>, round?: number) {
    return this.q.detach({ label, kind: "decrypt", round, run });
  }

  private startSecretDeals(block: number) {
    this.detachJob("secret deals", async () => {
      const id = this.needMatch();
      const m = await this.rpc(() => this.port.readAt<MatchViewLite>(block, "getMatch", [id]));
      const vals = await this.relay(() => this.port.userDecrypt([m.secretSeed]));
      const pools = secretPools(Number(val(vals, m.secretSeed)));
      this.ev.emit("deals.secretReady", {
        vuln: pools.vulnerability.map((i) => catalogRef("vulnerability", i)),
        mission: pools.mission.map((i) => catalogRef("mission", i)),
        intrigue: pools.intrigue.map((i) => catalogRef("intrigue", i)),
      });
    });
  }

  private startPublicDeals(block: number) {
    this.detachJob("public deals", async () => {
      const id = this.needMatch();
      const m = await this.rpc(() => this.port.readAt<MatchViewLite>(block, "getMatch", [id]));
      const pd = await this.relay(() => this.port.publicDecrypt([m.publicSeed]));
      const seed = Number(val(pd.clearValues, m.publicSeed));
      const deals = publicDeals(seed);
      this.publicSeed = seed;
      this.ev.emit("deals.publicReady", {
        seed,
        upgrade3: deals.upgrade3.map((i) => catalogRef("upgrade", i)),
        upgrade5: deals.upgrade5.map((i) => catalogRef("upgrade", i)),
        curse: deals.curse.map((i) => catalogRef("curse", i)),
      });
      this.q.enqueue({
        label: "publishPublicDeals",
        kind: "tx",
        run: () => this.tx("publishPublicDeals", [id, seed, pd.proof]),
        after: (rc) =>
          this.detachJob("verify public deals", async () => {
            const up3 = await this.rpc(() => this.port.readAt<readonly (number | bigint)[]>(rc.blockNumber, "upgradePool", [id, 3]));
            if (JSON.stringify(up3.map(Number)) !== JSON.stringify(deals.upgrade3)) {
              throw new NonRetryable("on-chain public deals differ from the local shuffle");
            }
            this.ev.emit("deals.publicVerified", { hash: rc.hash });
          }),
      });
    });
  }

  private startPickReveal(round: number, block: number) {
    const seat0 = () => this.rpc(() => this.port.readAt<SeatViewLite>(block, "getSeat", [this.needMatch(), 0]));
    if (round === 1) {
      this.detachJob("vulnerability card", async () => {
        const s = await seat0();
        const v = await this.relay(() => this.port.userDecrypt([s.vulnCard]));
        this.ev.emit("card.ready", { category: "vulnerability", card: catalogRef("vulnerability", Number(val(v, s.vulnCard))), replacement: false });
      }, round);
    } else if (round === 2) {
      this.detachJob("mission reveal", async () => {
        const id = this.needMatch();
        const m = await this.rpc(() => this.port.readAt<MatchViewLite>(block, "getMatch", [id]));
        const s = await seat0();
        const [pd, v] = await this.relay(() =>
          Promise.all([this.port.publicDecrypt([m.burnedMission, m.botStyle]), this.port.userDecrypt([s.missionCard])]),
        );
        const burned = Number(val(pd.clearValues, m.burnedMission));
        const style = Number(val(pd.clearValues, m.botStyle));
        this.ev.emit("burn.revealed", { round: 2, category: "mission", card: cardOrNull("mission", burned) });
        this.ev.emit("botStyle.ready", { style: CARDS.styles[style], index: style });
        this.ev.emit("card.ready", { category: "mission", card: catalogRef("mission", Number(val(v, s.missionCard))), replacement: burned !== NONE });
      }, round);
    } else if (round === 6) {
      this.detachJob("intrigue burn", async () => {
        const m = await this.rpc(() => this.port.readAt<MatchViewLite>(block, "getMatch", [this.needMatch()]));
        const pd = await this.relay(() => this.port.publicDecrypt([m.burnedIntrigue]));
        const b = Number(val(pd.clearValues, m.burnedIntrigue));
        this.ev.emit("burn.revealed", { round: 6, category: "intrigue", card: cardOrNull("intrigue", b) });
      }, round);
      this.detachJob("intrigue card", async () => {
        const s = await seat0();
        const v = await this.relay(() => this.port.userDecrypt([s.intrigueCard]));
        this.ev.emit("card.ready", { category: "intrigue", card: cardOrNull("intrigue", Number(val(v, s.intrigueCard))), replacement: false });
      }, round);
    }
  }

  private startCurseReveal(block: number) {
    if (this.curseRevealed) return;
    this.curseRevealed = true;
    this.detachJob("curse reveal", async () => {
      const id = this.needMatch();
      if (this.publicSeed === undefined) throw new Error("public seed not decrypted yet");
      const [a, b] = await this.rpc(() => Promise.all([0, 1].map((s) => this.port.readAt<SeatViewLite>(block, "getSeat", [id, s]))));
      const pd = await this.relay(() => this.port.publicDecrypt([a.curseSlot, b.curseSlot]));
      const pool = publicDeals(this.publicSeed!).curse;
      ([[0, a], [1, b]] as const).forEach(([seat, sv]) => {
        const slot = Number(val(pd.clearValues, sv.curseSlot));
        this.ev.emit("curse.ready", { seat, slot, card: catalogRef("curse", pool[slot]) });
      });
    });
  }

  private startHint(round: number, kills: Kill[], block: number) {
    this.detachJob("hint", async () => {
      const id = this.needMatch();
      const h = await this.rpc(() => this.port.readAt<Hex>(block, "hintOf", [id, round, 0]));
      let mask = 0;
      if (h !== ZERO32) {
        const v = await this.relay(() => this.port.userDecrypt([h]));
        mask = Number(val(v, h));
      }
      const bits: boolean[] = [];
      kills.forEach((k, i) => {
        if (k.killer === 0 && !k.selfOut) bits.push(((mask >>> i) & 1) === 1);
      });
      this.ev.emit("hint.ready", { round, bits, mask });
    }, round);
  }

  private startOutcome(block: number) {
    this.detachJob("outcome", async () => {
      const id = this.needMatch();
      const m = await this.rpc(() => this.port.readAt<MatchViewLite>(block, "getMatch", [id]));
      const pd = await this.relay(() => this.port.publicDecrypt([m.outcomeHandle]));
      const outcome = Number(val(pd.clearValues, m.outcomeHandle)) as 0 | 1 | 2;
      const signatures = parseInt(pd.proof.slice(2, 4), 16); // proof = numSigners (1 byte) | signatures | extraData
      this.ev.emit("outcome.ready", { outcome, winner: outcome === 1 ? "me" : outcome === 2 ? "bot" : "draw", signatures });
      this.q.enqueue({
        label: "settle",
        kind: "tx",
        run: async () => {
          const rc = await this.tx("settle", [id, outcome, pd.proof]);
          this.ev.emit("settled", { outcome, hash: rc.hash });
          return rc;
        },
      });
    });
  }

  private startBreakdown(block: number) {
    this.detachJob("breakdown", async () => {
      const id = this.needMatch();
      const [a, b] = await this.rpc(() => Promise.all([0, 1].map((s) => this.port.readAt<SeatViewLite>(block, "getSeat", [id, s]))));
      const mineH = [a.total, a.vulnPts, a.missionPts, a.bonus, a.paidHitsOn];
      const botH = [b.vulnCard, b.missionCard, b.intrigueCard, b.total, b.vulnPts, b.missionPts, b.bonus, b.paidHitsOn];
      const [mine, bot] = await this.relay(() => Promise.all([this.port.userDecrypt(mineH), this.port.publicDecrypt(botH)]));
      const rows = (t: Hex, v: Hex, m: Hex, bo: Hex, p: Hex, map: Record<string, bigint>): BreakdownRows => ({
        total: Number(val(map, t)),
        vulnPts: Number(val(map, v)),
        missionPts: Number(val(map, m)),
        bonus: Number(val(map, bo)),
        paidHitsOn: Number(val(map, p)),
      });
      this.ev.emit("breakdown.ready", {
        mine: rows(a.total, a.vulnPts, a.missionPts, a.bonus, a.paidHitsOn, mine),
        bot: {
          ...rows(b.total, b.vulnPts, b.missionPts, b.bonus, b.paidHitsOn, bot.clearValues),
          cards: {
            vulnerability: catalogRef("vulnerability", Number(val(bot.clearValues, b.vulnCard))),
            mission: catalogRef("mission", Number(val(bot.clearValues, b.missionCard))),
            intrigue: cardOrNull("intrigue", Number(val(bot.clearValues, b.intrigueCard))),
          },
        },
      });
    });
  }
}
