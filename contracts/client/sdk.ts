// BlindFight browser client SDK: event-driven, non-blocking commands over a serial tx queue.
// Every command returns at once and never throws; results and failures arrive as events (events.ts).
// The chain layer sits behind ChainPort (see chain.ts for the viem + @zama-fhe/sdk implementation).
//
// Robustness rules (review S1, S2, S8; docs/DESIGN.md section 7):
//  - Every write has a postcondition on contract state. Before a send and after a lost receipt the client reads the
//    state; a postcondition that is already true (the tx landed, or another account did the step) counts as success.
//    A sent hash is persisted and its receipt is checked before any re-send.
//  - Every port call has a timeout, so a hung RPC or relayer becomes a retry, never a stall.
//  - Match id, pads, sent hashes, picks and reports are persisted (KeyStore); resume() rebuilds from contract views.
//  - setup waits for a usable balance (gas price x match gas); a funder callback can top the burner up.
//  - settle is queued only after publishPublicDeals is confirmed; the breakdown runs only after Settled.
//  - outcome.ready is "pending verification"; only `settled` carries a verified result.
import type { Hex } from "viem";
import {
  CARDS,
  MAX_KILLS,
  NONE,
  SECRET_ROUNDS,
  ROUNDS,
  decodeKill,
  encodeKill,
  killsHash,
  maskPick,
  publicDeals,
  randomPads,
  secretPools,
} from "./blindfight";
import type { Kill } from "./blindfight";
import { MemoryStore } from "./burner";
import type { KeyStore } from "./burner";
import { Emitter } from "./events";
import type { BreakdownRows, CardRef, EventMap, EventName } from "./events";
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
  /** Current max fee per gas the wallet would pay (wei). */
  gasPrice(): Promise<bigint>;
  latestBlock(): Promise<number>;
  /** Timestamp (s) of the latest block: contract windows run on chain time, not on the wall clock. */
  chainTime(): Promise<number>;
  /** Encrypt euint8 values in one input proof for (contract, burner). */
  encrypt8(values: readonly number[]): Promise<{ handles: Hex[]; proof: Hex }>;
  /** Submit a contract call; resolves with the tx hash once the RPC accepted it. */
  send(fn: string, args: readonly unknown[]): Promise<Hex>;
  /** Wait for the receipt; must throw on a reverted tx. */
  waitReceipt(hash: Hex, timeoutMs?: number): Promise<TxReceipt>;
  /** One look at a receipt: null = not mined (or unknown), "reverted" = mined and reverted. */
  receiptOf(hash: Hex): Promise<TxReceipt | "reverted" | null>;
  /** Contract view pinned to a block (public RPCs are load-balanced and stale otherwise). */
  readAt<T = unknown>(block: number, fn: string, args: readonly unknown[]): Promise<T>;
  /** MatchCreated events with seatA = this address from `fromBlock` (reconciles a lost setup hash). */
  matchesCreated(fromBlock: number): Promise<{ id: bigint; block: number; hash: Hex }[]>;
  /** EIP-712 FightReport signature of this burner (PvP). */
  signReport(matchId: bigint, round: number, winner: number, killsHash: Hex): Promise<Hex>;
  /** One attempt at a user decrypt; retries are the client's job. Result keyed by handle. */
  userDecrypt(handles: readonly Hex[]): Promise<Record<string, bigint>>;
  /** One attempt at a public decrypt; `proof` is the KMS decryption proof for on-chain checks. */
  publicDecrypt(handles: readonly Hex[]): Promise<{ clearValues: Record<string, bigint>; proof: Hex }>;
  aclStatus(handle: Hex, addresses: readonly Hex[]): Promise<{ publicDecryptable: boolean; allowed: Record<string, boolean> }>;
}

// ------------------------------------------------------------------ contract view shapes (subset)

export const PHASE = { None: 0, WaitingForB: 1, Active: 2, Finalized: 3, Settled: 4, Aborted: 5 } as const;

export interface MatchViewLite {
  mode: number | bigint;
  phase: number | bigint;
  seatA: Hex;
  seatB: Hex;
  reportsDone: number | bigint;
  drafted: number | bigint;
  dealsPublished: boolean;
  scorePrepared: boolean;
  breakdownDisclosed: boolean;
  outcome: number | bigint;
  openedAt: number | bigint;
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
  curseLocked: boolean;
  vulnPts: Hex;
  missionPts: Hex;
  bonus: Hex;
  total: Hex;
  paidHitsOn: Hex;
}

// ------------------------------------------------------------------ options

export interface Timeouts {
  /** One RPC call (send, view, balance). */
  rpcMs: number;
  /** One relayer call (encrypt, user or public decrypt). */
  relayMs: number;
  /** Wait for one receipt. */
  receiptMs: number;
}

export interface ClientOptions {
  /** Override retry policies (tests use tiny delays). */
  policies?: Partial<Record<"tx" | "decrypt", Partial<RetryPolicy>>>;
  /** Override the pad generator (tests). */
  pads?: () => [number, number, number];
  sleep?: (ms: number) => Promise<void>;
  timeouts?: Partial<Timeouts>;
  /** Where the match state is persisted (default: in memory). Browser: the same store as the burner key. */
  store?: KeyStore;
  /** Separates persisted state per deployment (the contract address). */
  storeKey?: string;
  /** Gas budget of one full match for the usable-balance gate (default 45M; a recorded bot match used 31.7M). */
  matchGas?: bigint;
  /** Tops the burner up (server-side sponsor). Called when the balance is below the usable amount. */
  funder?: (address: Hex, needWei: bigint) => Promise<void>;
  /** Wait for a funder top-up to arrive (default 120 s). */
  fundingWaitMs?: number;
  /** Poll interval for state waits (PvP picks, Curse of the other seat). Default 3 s. */
  pollMs?: number;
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
const ZERO32 = ("0x" + "0".repeat(64)) as Hex;
const LOCK_WINDOW_S = 120;
const catalogRef = (cat: keyof typeof CARDS.ids, index: number): CardRef => ({ index, id: CARDS.ids[cat][index] });
const cardOrNull = (cat: keyof typeof CARDS.ids, index: number): CardRef | null => (index === NONE ? null : catalogRef(cat, index));
const num = (x: number | bigint) => Number(x);

function val(map: Record<string, bigint>, handle: string): bigint {
  if (handle in map) return map[handle];
  const k = Object.keys(map).find((x) => x.toLowerCase() === handle.toLowerCase());
  if (k === undefined) throw new Error(`decrypt result misses handle ${handle.slice(0, 10)}`);
  return map[k];
}

class Timeout extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  if (!Number.isFinite(ms)) return p;
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => t && clearTimeout(t)),
    new Promise<T>((_, rej) => {
      t = setTimeout(() => rej(new Timeout(`${what}: no answer in ${Math.round(ms / 1000)} s`)), ms);
    }),
  ]);
}

/** Persisted match state (one per contract and burner). */
interface Saved {
  v: 1;
  mode?: "bot" | "pvp";
  seat: 0 | 1;
  matchId?: string;
  pads?: [number, number, number];
  startBlock?: number;
  hashes: Record<string, Hex>;
  picks: Record<number, number>;
  reports: Record<number, { winner: number; words: number[]; sigs?: [Hex, Hex] }>;
  curseBan?: number;
  finalize?: boolean;
}

type Done = (m: MatchViewLite) => boolean;

export class BlindFightClient {
  private ev = new Emitter();
  private q: JobQueue;
  private t: Timeouts;
  private store: KeyStore;
  private key: string;
  private saved: Saved;

  private encP?: Promise<{ handles: Hex[]; proof: Hex }>;
  private warmed = false;
  private createJob: string | null = null;
  private publicSeed?: number;
  private cursor = 0;
  private buffered = new Map<string, () => void>();
  private submitted = new Set<string>();
  private curseRevealed = new Set<number>();
  private report4Queued = false;
  private finalizeQueued = false;
  private settleQueued = false;
  private breakdownQueued = false;
  private status: { relayer?: "up" | "down"; rpc?: "up" | "down" } = {};
  private publishedResolve!: () => void;
  private published = new Promise<void>((r) => (this.publishedResolve = r));
  private publishQueued = false;

  constructor(private port: ChainPort, private opts: ClientOptions = {}) {
    const policies = {
      tx: { ...DEFAULT_POLICIES.tx, ...opts.policies?.tx },
      decrypt: { ...DEFAULT_POLICIES.decrypt, ...opts.policies?.decrypt },
    };
    this.t = { rpcMs: 30_000, relayMs: 90_000, receiptMs: 180_000, ...opts.timeouts };
    this.store = opts.store ?? new MemoryStore();
    this.key = `blindfight.match.v1:${(opts.storeKey ?? "default").toLowerCase()}:${port.address.toLowerCase()}`;
    this.saved = this.load();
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
    return this.saved.matchId;
  }
  /** This client's seat: 0 (seat A: bot match or PvP creator), 1 (PvP joiner). */
  get seat(): 0 | 1 {
    return this.saved.seat;
  }
  get mode(): "bot" | "pvp" | undefined {
    return this.saved.mode;
  }

  // ---------------------------------------------------------------- commands

  /** Page load: read the burner balance (session.ready) and pre-encrypt the 3 pads. Idempotent. */
  prewarm(): Command {
    return this.guard("prewarm", () => {
      if (this.warmed) return { jobId: null };
      this.warmed = true;
      this.pads();
      this.q.detach({ label: "encrypt pads", kind: "decrypt", run: () => this.encrypted().then(() => undefined) });
      const jobId = this.q.detach({
        label: "session",
        kind: "decrypt",
        run: async () => {
          const { bal, need } = await this.funds();
          this.ev.emit("session.ready", { address: this.port.address, funded: bal >= need, balanceWei: bal.toString(), needWei: need.toString() });
        },
      });
      return { jobId };
    });
  }

  /** Page load (not on Play): send createBotMatch and start both seed decrypts. Idempotent. */
  createMatch(): Command {
    return this.guard("createMatch", () => this.setup("bot"));
  }

  /** PvP seat A: open a match for `seatB` (the other player's burner address). */
  createPvpMatch(seatB: Hex): Command {
    return this.guard("createPvpMatch", () => {
      if (!/^0x[0-9a-fA-F]{40}$/.test(seatB)) return this.reject("createPvpMatch", "seatB must be an address");
      return this.setup("pvp", seatB);
    });
  }

  /** PvP seat B: join match `matchId` (created for this burner). */
  joinPvpMatch(matchId: string): Command {
    return this.guard("joinPvpMatch", () => {
      if (!/^\d+$/.test(matchId)) return this.reject("joinPvpMatch", "matchId must be a decimal id");
      if (this.createJob) return { jobId: this.createJob };
      this.saved.mode = "pvp";
      this.saved.seat = 1;
      this.saved.matchId = matchId;
      this.persist();
      this.prewarm();
      const id = BigInt(matchId);
      const jobId = this.q.enqueue({
        label: "joinPvP",
        kind: "tx",
        run: async () => {
          await this.ensureFunds();
          const enc = await this.relay(() => this.encrypted());
          return this.tx("join", "joinPvP", [id, enc.handles, enc.proof], { done: (m) => num(m.phase) >= PHASE.Active });
        },
        after: (rc) => {
          this.ev.emit("match.created", { matchId, block: rc.blockNumber, hash: rc.hash });
          this.startSecretDeals();
          this.startPublicDeals();
        },
      });
      this.createJob = jobId;
      return { jobId };
    });
  }

  /** Rebuild a persisted match after a reload: reads contract views, re-runs reveals, re-queues unsent steps. */
  resume(): Command {
    return this.guard("resume", () => {
      const s = this.saved;
      if (!s.matchId || !s.mode) return this.reject("resume", "no saved match");
      if (this.createJob) return { jobId: this.createJob };
      this.createJob = "resumed";
      const jobId = this.q.detach({
        label: "resume",
        kind: "decrypt",
        run: async () => {
          const m = await this.view();
          const phase = num(m.phase);
          const reportsDone = num(m.reportsDone);
          const drafted = num(m.drafted);
          this.ev.emit("match.resumed", { matchId: s.matchId!, mode: s.mode!, seat: s.seat, phase, reportsDone, drafted });
          if (phase === PHASE.Aborted) return;
          if (phase === PHASE.WaitingForB) return; // the other seat has not joined yet; joinPvpMatch handles seat B
          this.startSecretDeals();
          this.startPublicDeals(m);
          // Steps already on chain are skipped; saved-but-unsent steps are re-queued in contract order.
          while (this.cursor < SEQUENCE.length) {
            const it = SEQUENCE[this.cursor];
            const onChain = it.kind === "pick" ? (drafted & (1 << it.round)) !== 0 : reportsDone >= it.round;
            if (!onChain) break;
            this.submitted.add(`${it.kind}${it.round}`);
            if (it.kind === "pick") this.startPickReveal(it.round);
            if (it.kind === "report" && s.reports[it.round]) {
              const r = s.reports[it.round];
              this.startHint(it.round, r.words.map(decodeKill));
            }
            if (it.kind === "report" && it.round === 4) this.report4Queued = true;
            this.cursor++;
          }
          if (drafted & (1 << 6)) this.q.enqueue({ label: "prepareScore", kind: "tx", run: () => this.tx("prepareScore", "prepareScore", [this.id()], { done: (v) => v.scorePrepared || num(v.phase) >= PHASE.Finalized }) });
          if (reportsDone >= 4 || s.curseBan !== undefined) this.startCurseReveal();
          for (const [r, slot] of Object.entries(s.picks)) if (!this.submitted.has(`pick${r}`)) this.submitPick(Number(r), slot);
          for (const [r, rep] of Object.entries(s.reports)) {
            if (this.submitted.has(`report${r}`)) continue;
            const sigs = rep.sigs ? { a: rep.sigs[0], b: rep.sigs[1] } : undefined;
            this.submitReport(Number(r), rep.winner as 0 | 1 | 2, rep.words, sigs);
          }
          if (s.curseBan !== undefined && reportsDone < 4) this.lockCurseBan(s.curseBan, true);
          if (phase === PHASE.Finalized || phase === PHASE.Settled || s.finalize) {
            this.finalizeQueued = true;
            if (phase === PHASE.Active) this.queueFinalize();
            else this.startOutcome();
          }
        },
      });
      return { jobId };
    });
  }

  /** Secret draft pick (rounds 1, 2, 6). Held until the contract can accept it, then queued in order. */
  submitPick(round: number, slot: number): Command {
    return this.guard(`pick r${round}`, () => {
      const label = `pick r${round}`;
      if (!(SECRET_ROUNDS as readonly number[]).includes(round)) return this.reject(label, "round has no secret draft (1, 2 or 6)");
      if (!Number.isInteger(slot) || slot < 0 || slot > 3) return this.reject(label, "slot must be 0..3");
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      const key = `pick${round}`;
      if (this.submitted.has(key)) return this.reject(label, "pick already submitted");
      this.submitted.add(key);
      this.saved.picks[round] = slot;
      this.persist();
      this.ev.emit("pick.queued", { round, slot });
      const pad = this.pads()[SECRET_ROUNDS.indexOf(round as 1 | 2 | 6)];
      const masked = maskPick(slot, pad);
      this.buffered.set(key, () => this.enqueuePick(round, masked));
      this.flush();
      return { jobId: null };
    });
  }

  /**
   * Public Curse ban (0..2). Must reach the chain before report 4; otherwise the contract draws a sealed ban at
   * report 4 (the result then arrives after fight 4 has started: see ChainLedger for the late-Curse policy).
   */
  lockCurseBan(ban: number, resumed = false): Command {
    return this.guard("lockCurseBan", () => {
      const label = "lockCurseBan";
      if (!Number.isInteger(ban) || ban < 0 || ban > 2) return this.reject(label, "ban must be 0..2");
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      if (this.submitted.has("curse")) return this.reject(label, "curse ban already sent");
      if (this.report4Queued) return this.reject(label, "too late: curse is auto-locked at report 4");
      if (this.saved.curseBan !== undefined && !resumed) return this.reject(label, "curse ban already sent");
      this.submitted.add("curse");
      this.saved.curseBan = ban;
      this.persist();
      const seat = this.seat;
      const jobId = this.q.enqueue({
        label,
        kind: "tx",
        run: async () => {
          const s = await this.seatView(seat);
          if (s.curseLocked) return this.synthetic("curse");
          return this.tx("curse", "lockCurseBan", [this.id(), ban], { doneOnError: /AlreadyDone/ });
        },
        after: () => this.startCurseReveal(),
      });
      return { jobId };
    });
  }

  /** PvP: this seat's EIP-712 signature over a fight report (exchange it with the other seat off chain). */
  async signReport(round: number, winner: 0 | 1 | 2, kills: readonly (Kill | number)[]): Promise<Hex> {
    const words = kills.map((k) => (typeof k === "number" ? encodeKill(decodeKill(k)) : encodeKill(k)));
    return this.port.signReport(this.id(), round, winner, killsHash(words));
  }

  /**
   * Report one fight. `winner`: seat index (0 seat A, 1 seat B; bot match: 0 me, 1 bot) or 2 for a draw.
   * `kills` in kill order (killer = seat index). PvP: `sigs` of both seats over the same report (signReport).
   */
  submitReport(round: number, winner: 0 | 1 | 2, kills: readonly (Kill | number)[], sigs?: { a: Hex; b: Hex }): Command {
    return this.guard(`report r${round}`, () => {
      const label = `report r${round}`;
      if (!Number.isInteger(round) || round < 1 || round > ROUNDS) return this.reject(label, "round must be 1..6");
      if (winner !== 0 && winner !== 1 && winner !== 2) return this.reject(label, "winner must be 0, 1 or 2");
      if (kills.length > MAX_KILLS) return this.reject(label, `at most ${MAX_KILLS} kills`);
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      if (this.mode === "pvp" && !sigs) return this.reject(label, "PvP report needs both signatures");
      const key = `report${round}`;
      if (this.submitted.has(key)) return this.reject(label, "report already submitted");
      const list: Kill[] = kills.map((k) => (typeof k === "number" ? decodeKill(k) : k));
      const words = list.map(encodeKill); // validates the fact mask and the self-out flag
      this.submitted.add(key);
      this.saved.reports[round] = { winner, words, sigs: sigs ? [sigs.a, sigs.b] : undefined };
      this.persist();
      this.buffered.set(key, () => this.enqueueReport(round, winner, list, words, sigs));
      this.flush();
      return { jobId: null };
    });
  }

  /** After report 6: prepare/finalize, decrypt the outcome (pending verification), publish deals, settle, breakdown. */
  finalize(): Command {
    return this.guard("finalize", () => {
      const label = "finalize";
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      if (this.finalizeQueued) return this.reject(label, "finalize already queued");
      this.finalizeQueued = true;
      this.saved.finalize = true;
      this.persist();
      return { jobId: this.queueFinalize() };
    });
  }

  /** Close the match without an outcome (bot: seat A while Active; PvP: after the join or report window). */
  abort(): Command {
    return this.guard("abort", () => {
      if (!this.saved.matchId) return this.reject("abort", "no match");
      const jobId = this.q.detach({
        label: "abort",
        kind: "tx",
        run: async () => {
          const rc = await this.tx("abort", "abort", [this.id()], { done: (m) => num(m.phase) === PHASE.Aborted });
          this.ev.emit("match.aborted", { hash: rc.hash });
          this.forget();
          return rc;
        },
      });
      return { jobId };
    });
  }

  /** Drop the persisted match (after Settled or Aborted, or to start a new one). */
  forget() {
    this.saved = { v: 1, seat: 0, hashes: {}, picks: {}, reports: {} };
    this.persist();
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

  /** Resolves when no job is running and the serial lane is empty or stalled (tests, loading screens). */
  whenIdle(): Promise<void> {
    return this.q.idle();
  }

  // ---------------------------------------------------------------- internals: setup and funding

  private setup(mode: "bot" | "pvp", seatB?: Hex): Command {
    if (this.createJob) return { jobId: this.createJob };
    if (this.saved.matchId && this.saved.mode) return this.resume();
    this.saved.mode = mode;
    this.saved.seat = 0;
    this.persist();
    this.prewarm();
    const fn = mode === "bot" ? "createBotMatch" : "createPvP";
    const jobId = this.q.enqueue({
      label: fn,
      kind: "tx",
      run: async () => {
        await this.ensureFunds();
        if (this.saved.matchId) return this.synthetic("setup");
        this.saved.startBlock ??= await this.rpc(() => this.port.latestBlock());
        this.persist();
        // A setup tx sent before (receipt lost, or the hash itself lost after broadcast): find the match first.
        const found = await this.findSetup();
        if (found) return found;
        const enc = await this.relay(() => this.encrypted());
        const args = mode === "bot" ? [enc.handles, enc.proof] : [seatB, enc.handles, enc.proof];
        const hash = await this.rpc(() => this.port.send(fn, args));
        this.saved.hashes.setup = hash;
        this.persist();
        this.ev.emit("match.setupSent", { hash });
        const rc = await this.receipt(hash);
        this.takeMatchId(rc);
        return rc;
      },
      after: (rc) => {
        this.ev.emit("match.created", { matchId: this.saved.matchId!, block: rc.blockNumber, hash: rc.hash });
        if (mode === "bot") {
          this.startSecretDeals();
          this.startPublicDeals();
        } else {
          this.startWhenJoined();
        }
      },
    });
    this.createJob = jobId;
    return { jobId };
  }

  private async findSetup(): Promise<TxReceipt | null> {
    const prev = this.saved.hashes.setup;
    if (prev) {
      const r = await this.rpc(() => this.port.receiptOf(prev));
      if (r && r !== "reverted") {
        this.takeMatchId(r);
        return r;
      }
    }
    const list = await this.rpc(() => this.port.matchesCreated(this.saved.startBlock ?? 0));
    const mine = list[list.length - 1];
    if (!mine) return null;
    this.saved.matchId = mine.id.toString();
    this.persist();
    return { hash: mine.hash, blockNumber: mine.block, events: [] };
  }

  private takeMatchId(rc: TxReceipt) {
    const created = rc.events.find((e) => e.name === "MatchCreated");
    if (!created) throw new Error("MatchCreated not in receipt");
    this.saved.matchId = BigInt(created.args.id as bigint | number | string).toString();
    this.persist();
  }

  /** PvP seat A: wait until seat B joined (the deal is drawn at join), then start the deal reveals. */
  private startWhenJoined() {
    this.detachJob("wait for seat B", async () => {
      await this.waitFor("seat B to join", (m) => num(m.phase) >= PHASE.Active, 15 * 60_000);
      this.ev.emit("match.joined", { matchId: this.saved.matchId! });
      this.startSecretDeals();
      this.startPublicDeals();
    });
  }

  /** Usable balance = max fee per gas x match gas (x2 headroom for fee moves during the match). */
  private async funds(): Promise<{ bal: bigint; need: bigint }> {
    const [bal, gp] = await this.rpc(() => Promise.all([this.port.balance(), this.port.gasPrice()]));
    const need = gp * (this.opts.matchGas ?? 45_000_000n) * 2n;
    return { bal, need };
  }

  private async ensureFunds() {
    let { bal, need } = await this.funds();
    if (bal >= need) return;
    if (this.opts.funder) {
      this.ev.emit("funding.requested", { address: this.port.address, needWei: (need - bal).toString() });
      await withTimeout(this.opts.funder(this.port.address, need - bal), this.t.rpcMs * 2, "funder");
      const until = Date.now() + (this.opts.fundingWaitMs ?? 120_000);
      while (Date.now() < until) {
        ({ bal, need } = await this.funds());
        if (bal >= need) {
          this.ev.emit("session.ready", { address: this.port.address, funded: true, balanceWei: bal.toString(), needWei: need.toString() });
          return;
        }
        await this.sleep(this.opts.pollMs ?? 3000);
      }
    }
    this.ev.emit("funding.needed", { address: this.port.address, balanceWei: bal.toString(), needWei: need.toString() });
    throw new NonRetryable(`burner balance ${bal} wei is below the usable ${need} wei`);
  }

  // ---------------------------------------------------------------- internals: tx with reconciliation

  /**
   * One tx step with a postcondition. Order: (1) postcondition true -> done; (2) a hash sent before -> its receipt;
   * (3) send, persist the hash, wait. A lost or failed receipt re-checks the postcondition before the queue retries.
   */
  private async tx(
    key: string,
    fn: string,
    args: readonly unknown[],
    o: { done?: Done; doneOnError?: RegExp; prefix?: "pick" | "report" | "final"; round?: number } = {},
  ): Promise<TxReceipt> {
    const isDone = async () => (o.done ? o.done(await this.view()) : false);
    if (await isDone()) return this.synthetic(key);
    const prev = this.saved.hashes[key];
    if (prev) {
      const r = await this.rpc(() => this.port.receiptOf(prev));
      if (r && r !== "reverted") return this.mined(o, r);
      if (r === null) {
        try {
          return this.mined(o, await this.receipt(prev, Math.min(this.t.receiptMs, 30_000)));
        } catch {
          if (await isDone()) return this.synthetic(key);
          // Not mined in time (dropped or underpriced): fall through and send again.
        }
      }
    }
    let hash: Hex;
    try {
      hash = await this.rpc(() => this.port.send(fn, args));
    } catch (e) {
      if (o.doneOnError?.test(errMessage(e))) return this.synthetic(key);
      if (await isDone()) return this.synthetic(key);
      throw e;
    }
    this.saved.hashes[key] = hash;
    this.persist();
    if (o.prefix === "pick") this.ev.emit("pick.sent", { round: o.round!, hash });
    if (o.prefix === "report") this.ev.emit("report.sent", { round: o.round!, hash });
    if (o.prefix === "final") this.ev.emit("final.sent", { hash });
    try {
      return this.mined(o, await this.receipt(hash));
    } catch (e) {
      if (await isDone()) return this.synthetic(key);
      throw e;
    }
  }

  private mined(o: { prefix?: "pick" | "report" | "final"; round?: number }, rc: TxReceipt): TxReceipt {
    if (o.prefix === "pick") this.ev.emit("pick.mined", { round: o.round!, hash: rc.hash, block: rc.blockNumber });
    if (o.prefix === "report") this.ev.emit("report.mined", { round: o.round!, hash: rc.hash, block: rc.blockNumber });
    if (o.prefix === "final") this.ev.emit("final.mined", { hash: rc.hash, block: rc.blockNumber });
    return rc;
  }

  /** Receipt of a step that is already on chain (this or another account did it). */
  private async synthetic(key: string): Promise<TxReceipt> {
    const block = await this.rpc(() => this.port.latestBlock());
    return { hash: this.saved.hashes[key] ?? ZERO32, blockNumber: block, events: [] };
  }

  private receipt(hash: Hex, ms = this.t.receiptMs) {
    return this.rpc(() => this.port.waitReceipt(hash, ms), ms + 5000);
  }

  private async view(block?: number): Promise<MatchViewLite> {
    const b = block ?? (await this.rpc(() => this.port.latestBlock()));
    return this.rpc(() => this.port.readAt<MatchViewLite>(b, "getMatch", [this.id()]));
  }
  private async seatView(seat: number, block?: number): Promise<SeatViewLite> {
    const b = block ?? (await this.rpc(() => this.port.latestBlock()));
    return this.rpc(() => this.port.readAt<SeatViewLite>(b, "getSeat", [this.id(), seat]));
  }

  /** Poll the match view until `cond` holds; `tick` may act (forceLock) between polls. */
  private async waitFor(what: string, cond: Done, ms: number, tick?: (m: MatchViewLite) => Promise<void>): Promise<MatchViewLite> {
    const until = Date.now() + ms;
    for (;;) {
      const m = await this.view();
      if (cond(m)) return m;
      if (num(m.phase) === PHASE.Aborted) throw new NonRetryable("match aborted");
      if (tick) await tick(m);
      if (Date.now() > until) throw new Error(`still waiting for ${what}`);
      await this.sleep(this.opts.pollMs ?? 3000);
    }
  }

  // ---------------------------------------------------------------- internals: queue items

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
    const bit = 1 << round;
    const drafted: Done = (m) => (num(m.drafted) & bit) !== 0;
    if (this.mode === "pvp") {
      this.q.enqueue({
        label: `lockPick r${round}`,
        kind: "tx",
        round,
        run: async () => {
          await this.tx(`pick${round}`, "lockPick", [this.id(), round, masked], { done: drafted, doneOnError: /AlreadyDone/, prefix: "pick", round });
          // The second lock resolves the draft; after the lock window anyone may force it (missing pick = sealed random).
          await this.waitFor(`the other seat's pick r${round}`, drafted, (LOCK_WINDOW_S + 180) * 1000, async (m) => {
            if ((await this.rpc(() => this.port.chainTime())) > num(m.openedAt) + LOCK_WINDOW_S) {
              await this.tx(`force${round}`, "forceLock", [this.id(), round], { done: drafted });
            }
          });
          this.ev.emit("pick.resolved", { round });
          return this.synthetic(`pick${round}`);
        },
        after: () => this.startPickReveal(round),
      });
    } else {
      this.q.enqueue({
        label: `draft r${round}`,
        kind: "tx",
        round,
        run: () => this.tx(`pick${round}`, "draft", [this.id(), round, masked], { done: drafted, prefix: "pick", round }),
        after: () => {
          this.ev.emit("pick.resolved", { round });
          this.startPickReveal(round);
        },
      });
    }
    if (round === 6) {
      this.q.enqueue({
        label: "prepareScore",
        kind: "tx",
        round,
        run: () => this.tx("prepareScore", "prepareScore", [this.id()], { done: (m) => m.scorePrepared || num(m.phase) >= PHASE.Finalized }),
      });
    }
  }

  private enqueueReport(round: number, winner: number, kills: Kill[], words: number[], sigs?: { a: Hex; b: Hex }) {
    if (round === 4) this.report4Queued = true;
    this.q.enqueue({
      label: `report r${round}`,
      kind: "tx",
      round,
      run: () =>
        this.tx(`report${round}`, "report", [this.id(), round, winner, words, sigs?.a ?? "0x", sigs?.b ?? "0x"], {
          done: (m) => num(m.reportsDone) >= round,
          prefix: "report",
          round,
        }),
      after: () => {
        this.startHint(round, kills);
        if (round === 4) this.startCurseReveal(); // a skipped ban is auto-locked at report 4
      },
    });
  }

  private queueFinalize(): string {
    return this.q.enqueue({
      label: "finalize",
      kind: "tx",
      run: () => this.tx("finalize", "finalize", [this.id()], { done: (m) => num(m.phase) >= PHASE.Finalized, prefix: "final" }),
      after: () => this.startOutcome(),
    });
  }

  // ---------------------------------------------------------------- post steps (detached, off the tx queue)

  private detachJob(label: string, run: () => Promise<void>, round?: number) {
    return this.q.detach({ label, kind: "decrypt", round, run });
  }

  private startSecretDeals() {
    this.detachJob("secret deals", async () => {
      const m = await this.view();
      const vals = await this.relay(() => this.port.userDecrypt([m.secretSeed]));
      const pools = secretPools(Number(val(vals, m.secretSeed)));
      this.ev.emit("deals.secretReady", {
        vuln: pools.vulnerability.map((i) => catalogRef("vulnerability", i)),
        mission: pools.mission.map((i) => catalogRef("mission", i)),
        intrigue: pools.intrigue.map((i) => catalogRef("intrigue", i)),
      });
    });
  }

  private startPublicDeals(known?: MatchViewLite) {
    this.detachJob("public deals", async () => {
      const id = this.id();
      const m = known ?? (await this.view());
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
      if (this.publishQueued) return;
      this.publishQueued = true;
      this.q.enqueue({
        label: "publishPublicDeals",
        kind: "tx",
        run: () => this.tx("publish", "publishPublicDeals", [id, seed, pd.proof], { done: (v) => v.dealsPublished }),
        after: (rc) =>
          this.detachJob("verify public deals", async () => {
            const b = rc.blockNumber;
            const [up3, up5, cur, mv] = await this.rpc(() =>
              Promise.all([
                this.port.readAt<readonly (number | bigint)[]>(b, "upgradePool", [id, 3]),
                this.port.readAt<readonly (number | bigint)[]>(b, "upgradePool", [id, 5]),
                this.port.readAt<readonly (number | bigint)[]>(b, "cursePool", [id]),
                this.port.readAt<{ publicSeedClear: number | bigint }>(b, "getMatch", [id]),
              ]),
            );
            const same = (a: readonly (number | bigint)[], e: number[]) => JSON.stringify(a.map(Number)) === JSON.stringify(e);
            if (num(mv.publicSeedClear) !== seed || !same(up3, deals.upgrade3) || !same(up5, deals.upgrade5) || !same(cur, deals.curse)) {
              throw new NonRetryable("on-chain public deals differ from the local shuffle");
            }
            this.publishedResolve();
            this.ev.emit("deals.publicVerified", { hash: rc.hash });
          }),
      });
    });
  }

  private startPickReveal(round: number) {
    const me = this.seat;
    if (round === 1) {
      this.detachJob("vulnerability card", async () => {
        const s = await this.seatView(me);
        const v = await this.relay(() => this.port.userDecrypt([s.vulnCard]));
        this.ev.emit("card.ready", { category: "vulnerability", card: catalogRef("vulnerability", Number(val(v, s.vulnCard))), replacement: false });
      }, round);
    } else if (round === 2) {
      this.detachJob("mission reveal", async () => {
        const b = await this.rpc(() => this.port.latestBlock());
        const m = await this.view(b);
        const s = await this.seatView(me, b);
        const pub = this.mode === "bot" ? [m.burnedMission, m.botStyle] : [m.burnedMission];
        const [pd, v] = await this.relay(() => Promise.all([this.port.publicDecrypt(pub), this.port.userDecrypt([s.missionCard])]));
        const burned = Number(val(pd.clearValues, m.burnedMission));
        this.ev.emit("burn.revealed", { round: 2, category: "mission", card: cardOrNull("mission", burned) });
        if (this.mode === "bot") {
          const style = Number(val(pd.clearValues, m.botStyle));
          this.ev.emit("botStyle.ready", { style: CARDS.styles[style], index: style });
        }
        this.ev.emit("card.ready", { category: "mission", card: catalogRef("mission", Number(val(v, s.missionCard))), replacement: burned !== NONE });
      }, round);
    } else if (round === 6) {
      this.detachJob("intrigue burn", async () => {
        const m = await this.view();
        const pd = await this.relay(() => this.port.publicDecrypt([m.burnedIntrigue]));
        const b = Number(val(pd.clearValues, m.burnedIntrigue));
        this.ev.emit("burn.revealed", { round: 6, category: "intrigue", card: cardOrNull("intrigue", b) });
      }, round);
      this.detachJob("intrigue card", async () => {
        const s = await this.seatView(me);
        const v = await this.relay(() => this.port.userDecrypt([s.intrigueCard]));
        this.ev.emit("card.ready", { category: "intrigue", card: cardOrNull("intrigue", Number(val(v, s.intrigueCard))), replacement: false });
      }, round);
    }
  }

  /** Reveal each seat's public Curse roll once it is locked (the other PvP seat may lock later; report 4 locks all). */
  private startCurseReveal() {
    for (const seat of [0, 1] as const) {
      if (this.curseRevealed.has(seat)) continue;
      this.curseRevealed.add(seat);
      this.detachJob(`curse reveal ${seat}`, async () => {
        await this.waitPublicSeed();
        let s = await this.seatView(seat);
        const until = Date.now() + 20 * 60_000;
        while (!s.curseLocked) {
          if (Date.now() > until) throw new Error("curse not locked yet");
          await this.sleep(this.opts.pollMs ?? 3000);
          s = await this.seatView(seat);
        }
        const pd = await this.relay(() => this.port.publicDecrypt([s.curseSlot]));
        const slot = Number(val(pd.clearValues, s.curseSlot));
        const pool = publicDeals(this.publicSeed!).curse;
        this.ev.emit("curse.ready", { seat, slot, card: catalogRef("curse", pool[slot]) });
      });
    }
  }

  private async waitPublicSeed() {
    const until = Date.now() + this.t.relayMs * 3;
    while (this.publicSeed === undefined) {
      if (Date.now() > until) throw new Error("public seed not decrypted yet");
      await this.sleep(200);
    }
  }

  private startHint(round: number, kills: Kill[]) {
    const me = this.seat;
    this.detachJob("hint", async () => {
      const b = await this.rpc(() => this.port.latestBlock());
      const h = await this.rpc(() => this.port.readAt<Hex>(b, "hintOf", [this.id(), round, me]));
      let mask = 0;
      if (h !== ZERO32) {
        const v = await this.relay(() => this.port.userDecrypt([h]));
        mask = Number(val(v, h));
      }
      const bits: boolean[] = [];
      kills.forEach((k, i) => {
        if (k.killer === me && !k.selfOut) bits.push(((mask >>> i) & 1) === 1);
      });
      this.ev.emit("hint.ready", { round, bits, mask });
    }, round);
  }

  /** Outcome decrypt -> outcome.ready (pending verification) -> settle after the deals are published -> breakdown. */
  private startOutcome() {
    this.detachJob("outcome", async () => {
      const id = this.id();
      const m = await this.view();
      const pd = await this.relay(() => this.port.publicDecrypt([m.outcomeHandle]));
      const outcome = Number(val(pd.clearValues, m.outcomeHandle)) as 0 | 1 | 2;
      const signatures = parseInt(pd.proof.slice(2, 4), 16); // proof = numSigners (1 byte) | signatures | extraData
      this.ev.emit("outcome.ready", { outcome, winner: this.label(outcome), signatures, verified: false });
      if (this.settleQueued) return;
      this.settleQueued = true;
      if (!m.dealsPublished) await this.published; // S1: settle never waits in the lane behind its own dependency
      this.q.enqueue({
        label: "settle",
        kind: "tx",
        run: () => this.tx("settle", "settle", [id, outcome, pd.proof], { done: (v) => num(v.phase) === PHASE.Settled }),
        after: async (rc) => {
          const v = await this.view().catch(() => undefined);
          const onChain = v ? (num(v.outcome) as 0 | 1 | 2) : outcome;
          this.ev.emit("settled", { outcome: onChain, hash: rc.hash, verified: true });
          this.queueBreakdown();
        },
      });
    });
  }

  private queueBreakdown() {
    if (this.breakdownQueued) return;
    this.breakdownQueued = true;
    this.q.detach({
      label: "discloseBreakdown",
      kind: "tx",
      run: () => this.tx("breakdown", "discloseBreakdown", [this.id()], { done: (m) => m.breakdownDisclosed }),
      after: () => this.startBreakdown(),
    });
  }

  private startBreakdown() {
    const me = this.seat;
    this.detachJob("breakdown", async () => {
      const b = await this.rpc(() => this.port.latestBlock());
      const a = await this.seatView(me, b);
      const rowsH = (s: SeatViewLite) => [s.total, s.vulnPts, s.missionPts, s.bonus, s.paidHitsOn];
      const rows = (s: SeatViewLite, map: Record<string, bigint>): BreakdownRows => ({
        total: Number(val(map, s.total)),
        vulnPts: Number(val(map, s.vulnPts)),
        missionPts: Number(val(map, s.missionPts)),
        bonus: Number(val(map, s.bonus)),
        paidHitsOn: Number(val(map, s.paidHitsOn)),
      });
      if (this.mode !== "bot") {
        const mine = await this.relay(() => this.port.userDecrypt(rowsH(a)));
        this.ev.emit("breakdown.ready", { mine: rows(a, mine), bot: null });
        return;
      }
      const o = await this.seatView(1, b);
      const cards = [o.vulnCard, o.missionCard, o.intrigueCard];
      const [mine, pub] = await this.relay(() => Promise.all([this.port.userDecrypt([...rowsH(a), ...rowsH(o)]), this.port.publicDecrypt(cards)]));
      this.ev.emit("breakdown.ready", {
        mine: rows(a, mine),
        bot: {
          ...rows(o, mine),
          cards: {
            vulnerability: catalogRef("vulnerability", Number(val(pub.clearValues, o.vulnCard))),
            mission: catalogRef("mission", Number(val(pub.clearValues, o.missionCard))),
            intrigue: cardOrNull("intrigue", Number(val(pub.clearValues, o.intrigueCard))),
          },
        },
      });
    });
  }

  // ---------------------------------------------------------------- small helpers

  private label(outcome: 0 | 1 | 2): "me" | "bot" | "foe" | "draw" {
    if (outcome === 0) return "draw";
    if (outcome === this.seat + 1) return "me";
    return this.mode === "bot" ? "bot" : "foe";
  }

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

  private id(): bigint {
    if (this.saved.matchId === undefined) throw new NonRetryable("match not created yet");
    return BigInt(this.saved.matchId);
  }

  private pads(): [number, number, number] {
    if (!this.saved.pads) {
      this.saved.pads = (this.opts.pads ?? randomPads)();
      this.persist();
    }
    return this.saved.pads;
  }

  private load(): Saved {
    try {
      const raw = this.store.getItem(this.key);
      const s = raw ? (JSON.parse(raw) as Saved) : undefined;
      if (s && s.v === 1) return { ...s, hashes: s.hashes ?? {}, picks: s.picks ?? {}, reports: s.reports ?? {} };
    } catch {
      // A malformed entry starts a fresh state.
    }
    return { v: 1, seat: 0, hashes: {}, picks: {}, reports: {} };
  }

  private persist() {
    try {
      this.store.setItem(this.key, JSON.stringify(this.saved));
    } catch {
      // Storage full or blocked: the match still runs, it just cannot resume.
    }
  }

  private sleep(ms: number) {
    return (this.opts.sleep ?? ((x: number) => new Promise<void>((r) => setTimeout(r, x))))(ms);
  }

  private setStatus(part: "rpc" | "relayer", up: boolean) {
    const v = up ? "up" : "down";
    if (this.status[part] === v) return;
    this.status[part] = v;
    this.ev.emit("chain.status", { relayer: this.status.relayer ?? "up", rpc: this.status.rpc ?? "up" });
  }
  private async rpc<T>(f: () => Promise<T>, ms = this.t.rpcMs): Promise<T> {
    try {
      const r = await withTimeout(f(), ms, "rpc");
      this.setStatus("rpc", true);
      return r;
    } catch (e) {
      // A revert is an answer, not an outage.
      if (e instanceof Timeout || !/revert/i.test(errMessage(e))) this.setStatus("rpc", false);
      throw e;
    }
  }
  private async relay<T>(f: () => Promise<T>): Promise<T> {
    try {
      const r = await withTimeout(f(), this.t.relayMs, "relayer");
      this.setStatus("relayer", true);
      return r;
    } catch (e) {
      this.setStatus("relayer", false);
      throw e;
    }
  }

  private encrypted() {
    const pads = this.pads();
    if (!this.encP) {
      const p = this.port.encrypt8(pads);
      this.encP = p;
      p.catch(() => {
        if (this.encP === p) this.encP = undefined; // allow a later attempt to re-encrypt
      });
    }
    return this.encP;
  }
}
