// D5 source: contracts/client/sdk.ts. Sync changes from the contract workspace.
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
  Mode,
  SECRET_ROUNDS,
  ROUNDS,
  RULESET_VERSION,
  isSecretRound,
  initialBotStyle,
  decodeKill,
  encodeKill,
  killsHash,
  maskPick,
  publicDeals,
  randomPads,
  secretPools,
} from "./blindfight";
import type { Kill, PickPads } from "./blindfight";
import { MemoryStore } from "./burner";
import type { KeyStore } from "./burner";
import { Emitter } from "./events";
import type { BreakdownRows, CardRef, EventMap, EventName, TxOperation } from "./events";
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

export type PvpEvent = "PublicDealsPublished" | "ReportAccepted" | "ScorePrepared" | "MatchFinalized" |
  "MatchSettled" | "BreakdownDisclosed" | "MatchJoined" | "MatchAborted" | "DraftResolved" | "PickLocked";

/** Only the receipt reader can attest a mined revert. RPC error text cannot. */
export class MinedRevert extends Error {
  readonly code = "BLINDFIGHT_MINED_REVERT";
  constructor(readonly hash: Hex, readonly blockNumber: number, readonly outOfGas: boolean) {
    super(`${outOfGas ? "out of gas" : "tx reverted"}: ${hash}`);
  }
}

// The game's bundled SDK and an injected Hardhat port can have separate class instances.
function isMinedRevert(value: unknown): value is MinedRevert {
  return value instanceof Error && "code" in value && value.code === "BLINDFIGHT_MINED_REVERT";
}

/** Everything the client needs from the outside world. Inject a fake in tests. */
export interface ChainPort {
  /** One domain-separated, off-chain proof for a ranked invitation. */
  proveDuelSeat?(challenge: Hex): Promise<Hex>;
  /** An optional, separate player action after PvP disclosure. Never part of settlement or retries. */
  enterMissionCup?(entry: { matchId: string; cup: Hex; season: string; clanId: number }): Promise<void>;
  readonly address: Hex;
  /** Production ports check the chain and deployment before funding, resume or sending. */
  assertCompatible?(): Promise<void>;
  verifyAccount?(): void;
  balance(block?: number): Promise<bigint>;
  /** Current max fee per gas the wallet would pay (wei). */
  gasPrice(): Promise<bigint>;
  latestBlock(): Promise<number>;
  /** Timestamp (s) of the latest block: contract windows run on chain time, not on the wall clock. */
  chainTime(): Promise<number>;
  /** Encrypt euint8 values in one input proof for (contract, burner). */
  encrypt8(values: readonly number[]): Promise<{ handles: Hex[]; proof: Hex }>;
  /**
   * Submit a contract call; resolves with the tx hash once the RPC accepted it. The port estimates gas and adds
   * headroom; `gasMultiplier` (R2-2) scales the limit after a gas-exhausted receipt.
   */
  send(fn: string, args: readonly unknown[], opts?: {
    gasMultiplier?: number;
    /** First send of a dependent call only: its precondition is not yet visible to estimateGas. */
    gas?: bigint;
    /** Reserve the pending parent's maximum cost before submitting a fixed-gas child. */
    parentHash?: Hex;
    /** Paired retries also need an exact hash when the send response is lost. */
    journalHash?: boolean;
    nonce?: number;
    /** Only a known pending transaction at this nonce needs a fee bump. */
    replacement?: boolean;
    /** Recheck consent and journal a locally signed child immediately before broadcast. */
    beforeSend?: (nonce?: number, signedHash?: Hex) => void;
  }): Promise<Hex>;
  /** Live RPC lookup, not the local cache of submitted transactions. */
  transactionByHash?(hash: Hex): Promise<{ nonce: number; pending: boolean } | null>;
  /** R2-4: the nonce of a tx this port sent (or the node knows); null if unknown. */
  txNonce?(hash: Hex): Promise<number | null>;
  /** R2-4: number of mined txs of this burner, at latest or a pinned block. */
  accountNonce?(block?: number): Promise<number>;
  pendingNonce?(): Promise<number>;
  /** Wait for a receipt. Throw MinedRevert on a mined failure, not on a timeout. */
  waitReceipt(hash: Hex, timeoutMs?: number): Promise<TxReceipt>;
  /**
   * R2-8: resolves true when this tab owns the burner session (Web Locks), false when another tab owns it.
   * Absent = owner. The non-owner tab runs read-only: no sends, no decrypt loops, no persisted-state writes.
   */
  sessionOwner?(): Promise<boolean>;
  /** One look at a receipt. Legacy string results lack block evidence and cannot confirm a UI row. */
  receiptOf(hash: Hex): Promise<TxReceipt | MinedRevert | "reverted" | "out-of-gas" | null>;
  /** Contract view pinned to a block (public RPCs are load-balanced and stale otherwise). */
  readAt<T = unknown>(block: number, fn: string, args: readonly unknown[]): Promise<T>;
  /** MatchCreated events with seatA = this address from `fromBlock` (reconciles a lost setup hash). */
  matchesCreated(fromBlock: number): Promise<{ id: bigint; block: number; hash: Hex }[]>;
  /** Cooperative PvP only. Look up a D5 event from the pinned game, never a peer-supplied hash. */
  matchWrite?(id: bigint, event: PvpEvent, throughBlock: number, round?: number): Promise<{ hash: Hex; block: number } | null>;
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
  outcomeHandle: Hex;
}
interface SeatViewLite {
  firstVulnCard: Hex;
  firstMissionCard: Hex;
  vulnCard: Hex;
  missionCard: Hex;
  intrigueCard: Hex;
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
  /** R2-3: how long settle waits for the public deals on chain before it reports "pending verification". */
  settleWaitMs: number;
  /** Wait for one receipt. */
  receiptMs: number;
}

export interface ClientOptions {
  /** Override retry policies (tests use tiny delays). */
  policies?: Partial<Record<"tx" | "decrypt", Partial<RetryPolicy>>>;
  /** Override the pad generator (tests). */
  pads?: () => PickPads;
  sleep?: (ms: number) => Promise<void>;
  timeouts?: Partial<Timeouts>;
  /** Where the match state is persisted (default: in memory). Browser: the same store as the burner key. */
  store?: KeyStore;
  /** Separates persisted state per deployment (the contract address). */
  storeKey?: string;
  /** Gas budget of one full match for the usable-balance gate (default 45M; a recorded bot match used 31.7M). */
  matchGas?: bigint;
  /** Tops the burner up (server-side sponsor). Called when the balance is below the usable amount. */
  funder?: (address: Hex, needWei: bigint) => Promise<void | { txHash?: Hex }>;
  /** The public browser reconciles an ambiguous send instead of replacing it. */
  safeStart?: boolean;
  /** Bot endgame only. Default on; ?serial disables new pairs, never their recovery. */
  pipeline?: boolean;
  /** Re-read the browser's startup slot before funding or a pre-draft send. */
  verifyStart?: () => void;
  /** Wait for a funder top-up to arrive (default 120 s). */
  fundingWaitMs?: number;
  /** Poll interval for state waits (including PvP picks). Default 3 s. */
  pollMs?: number;
  /** PvP only. Seat A submits shared writes. Seat B verifies them and can take over. */
  cooperativePvp?: boolean;
  /** Maximum head start per shared step, in milliseconds. Defaults to 30 s. */
  cooperativeGraceMs?: number;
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
  { kind: "pick", round: 4 },
  { kind: "report", round: 4 },
  { kind: "pick", round: 5 },
  { kind: "report", round: 5 },
  { kind: "pick", round: 6 },
  { kind: "report", round: 6 },
];
const ZERO32 = ("0x" + "0".repeat(64)) as Hex;
const LOCK_WINDOW_S = 120;
const FIRST_DRAFT_MARGIN_S = 65;
const REPORT_WINDOW_S = 600;
const JOIN_WINDOW_S = 600;
const sharedEvents: Partial<Record<TxOperation, PvpEvent>> = {
  publishPublicDeals: "PublicDealsPublished", report: "ReportAccepted", prepareScore: "ScorePrepared",
  finalize: "MatchFinalized", settle: "MatchSettled", discloseBreakdown: "BreakdownDisclosed",
};
const catalogRef = (cat: keyof typeof CARDS.ids, index: number): CardRef => {
  const id = CARDS.ids[cat][index];
  if (id === undefined) throw new NonRetryable(`invalid ${cat} card index ${index}`);
  return { index, id };
};
const num = (x: number | bigint) => Number(x);

function val(map: Record<string, bigint>, handle: string): bigint {
  if (handle in map) return map[handle];
  const k = Object.keys(map).find((x) => x.toLowerCase() === handle.toLowerCase());
  if (k === undefined) throw new Error(`decrypt result misses handle ${handle.slice(0, 10)}`);
  return map[k];
}

class Timeout extends Error {}
class Cancelled extends NonRetryable {
  constructor() { super("cooperative PvP cancelled"); }
}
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
  v: typeof RULESET_VERSION;
  mode?: "bot" | "pvp";
  seat: 0 | 1;
  matchId?: string;
  pads?: PickPads;
  startBlock?: number;
  grant?: Hex | "pending" | "credited";
  grantBlock?: number;
  /** Set immediately before a wallet handoff, even if the response hash is lost. */
  sending?: string;
  hashes: Record<string, Hex>;
  picks: Record<number, number>;
  reports: Record<number, { winner: number; words: number[]; sigs?: [Hex, Hex] }>;
  finalize?: boolean;
  /** Retain the pair across reloads and retries, including a lost wallet response. */
  pipeline?: keyof typeof PAIRS;
  /** Keep the child identifiable even if its parent must reuse the earlier nonce. */
  speculative?: boolean;
  /** R2-2: gas bumps used per write key (persisted so a reload does not reset the bound). */
  gasBumps?: Record<string, number>;
  /** R2-4: the nonce of the last sent tx per write key, so a reload replaces a stuck tx instead of adding one. */
  nonces?: Record<string, number>;
}

/** R2-2: at most this many resends with a higher gas limit after a gas-exhausted receipt. */
export const MAX_GAS_BUMPS = 2;


// Sepolia V6 #5, #7, #10, #11. Ceil(1.4 × peak gasUsed); serial retries estimate afresh.
const PAIRS = {
  report6: { key: "finalize", fn: "finalize", gas: 5_346_019n },
  settle: { key: "breakdown", fn: "discloseBreakdown", gas: 2_620_984n },
} as const;

// Only explicit admission failures. Timeouts, 'already known' and 'nonce too low'
// can all mean that this exact transaction reached the network.
function rejectedBroadcast(error: unknown): boolean {
  for (let e = error, i = 0; e && i < 6; i++, e = (e as Error).cause) {
    if (/insufficient funds|nonce (?:gap|too high)|underpriced|max fee per gas less than block base fee/i.test(String(e))) return true;
  }
  return false;
}

type Done = (m: MatchViewLite) => boolean;
type ChestDraw = Readonly<{ legendary: number; bonus: number }>;

export class BlindFightClient {
  private ev = new Emitter();
  private q: JobQueue;
  private t: Timeouts;
  private store: KeyStore;
  private key: string;
  private saved: Saved;
  private journal?: string | null;
  private checkingStart?: Promise<void>;
  #draw?: { matchId: string; selection: ChestDraw };

  private encP?: Promise<{ handles: Hex[]; proof: Hex }>;
  private warmed = false;
  private checkingFunds?: Promise<{ bal: bigint; need: bigint }>;
  private createJob: string | null = null;
  private cursor = 0;
  private buffered = new Map<string, () => void>();
  private submitted = new Set<string>();
  private finalizeQueued = false;
  private settleQueued = false;
  private pendingProof?: { id: bigint; handle: Hex; outcome: 0 | 1 | 2; proof: Hex };
  /** R2-8: whole-session ownership (sends, decrypt loops, persisted state). */
  private ownership: Promise<boolean>;
  private locked = false;
  private breakdownQueued = false;
  private status: { relayer?: "up" | "down"; rpc?: "up" | "down" } = {};

  private publishQueued = false;
  private readonly stop = new AbortController();

  constructor(private port: ChainPort, private opts: ClientOptions = {}) {
    const policies = {
      tx: { ...DEFAULT_POLICIES.tx, ...opts.policies?.tx },
      decrypt: { ...DEFAULT_POLICIES.decrypt, ...opts.policies?.decrypt },
    };
    this.t = { rpcMs: 30_000, relayMs: 90_000, receiptMs: 180_000, settleWaitMs: 300_000, ...opts.timeouts };
    this.store = opts.store ?? new MemoryStore();
    this.key = `blindfight.match.v${RULESET_VERSION}:${(opts.storeKey ?? "default").toLowerCase()}:${port.address.toLowerCase()}`;
    this.saved = this.load();
    this.ownership = (port.sessionOwner?.() ?? Promise.resolve(true)).then((ok) => {
      this.locked = !ok;
      if (!ok) this.ev.emit("session.locked", { address: port.address });
      return ok;
    });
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
  get grantHash(): Hex | undefined {
    const hash = this.saved.grant;
    return hash && hash !== "pending" && hash !== "credited" ? hash : undefined;
  }
  /** The league and this match share a sender. Queue the barrier synchronously at match creation,
   * before even the detached public deal can enqueue a write. Registration handles its own errors. */
  waitForRegistration(done: Promise<boolean>): void {
    this.q.enqueue({ label: "League registration", kind: "tx", run: () => done });
  }

  get pendingStart(): boolean {
    return !!(this.saved.grant || this.saved.sending || this.saved.hashes.setup || this.saved.matchId);
  }
  /** Reconcile only. Never enter the job queue, decrypt, request gas or publish deals. */
  checkStart(): Promise<void> {
    this.checkingStart ??= this.inspectStart().finally(() => { this.checkingStart = undefined; });
    return this.checkingStart;
  }

  private async inspectStart() {
    if (!this.opts.safeStart || !(await this.ownership)) throw new NonRetryable("cannot check this session");
    this.verifySession();
    if (this.port.assertCompatible) await this.rpc(() => this.port.assertCompatible!());
    if (this.saved.matchId) return;
    if (this.saved.sending || this.saved.hashes.setup) {
      if (!(await this.findSetup("createBotMatch")).receipt) throw new NonRetryable("setup receipt pending");
    } else if (this.saved.grant) {
      await this.ensureFunds(true);
    } else throw new NonRetryable("no saved attempt");
    this.verifySession();
  }
  /** Owner-only bot cosmetics. Recomputed on resume, never emitted or saved with the match. */
  get chestDraw(): ChestDraw | undefined {
    const draw = this.#draw;
    return draw && draw.matchId === this.matchId && this.mode === "bot" ? draw.selection : undefined;
  }
  /** This client's seat: 0 (seat A: bot match or PvP creator), 1 (PvP joiner). */
  get seat(): 0 | 1 {
    return this.saved.seat;
  }
  get mode(): "bot" | "pvp" | undefined {
    return this.saved.mode;
  }

  /** Permanently stop new cooperative writes for this client, even before pairing.
   * An in-flight sponsor request or wallet write cannot be revoked. Keep observing receipts. */
  cancelPending(): void {
    if (this.opts.cooperativePvp && this.mode !== "bot") this.stop.abort();
  }

  private requireConsent() {
    if (this.stop.signal.aborted) throw new Cancelled();
  }

  /** Check an invitation before joining, then check both identities before the first draft.
   * Only this client's configured port is consulted. The invitation cannot choose an RPC or game. */
  async verifyPvpMatch(matchId: string, seats: readonly [Hex, Hex], expectedPhase: "waiting" | "active"): Promise<boolean> {
    if (this.stop.signal.aborted) return false;
    if (!this.port.assertCompatible || typeof matchId !== "string" || !/^[1-9]\d{0,77}$/.test(matchId) || BigInt(matchId) >= (1n << 256n) ||
        (expectedPhase !== "waiting" && expectedPhase !== "active") ||
        !Array.isArray(seats) || seats.length !== 2 ||
        ![...seats].every(s => typeof s === "string" && /^0x[0-9a-f]{40}$/i.test(s) && !/^0x0{40}$/i.test(s))) return false;
    const [a, b] = seats.map(s => s.toLowerCase());
    const own = this.address.toLowerCase();
    const waiting = expectedPhase === "waiting";
    if (a === b || (this.matchId
      ? this.matchId !== matchId || this.mode !== "pvp" || own !== (this.seat ? b : a)
      : !waiting || own !== b)) return false;
    try {
      await this.rpc(() => this.port.assertCompatible!());
      const block = await this.rpc(() => this.port.latestBlock());
      if (!Number.isSafeInteger(block) || block < Math.max(1, this.minBlock)) return false;
      const [version, m, now] = await this.rpc(() => Promise.all([
        this.port.readAt<number | bigint>(block, "RULESET_VERSION", []),
        this.port.readAt<MatchViewLite>(block, "getMatch", [BigInt(matchId)]),
        this.port.chainTime(),
      ]));
      const opened = num(m.openedAt);
      if (num(version) !== RULESET_VERSION || num(m.mode) !== 2 ||
          num(m.phase) !== (waiting ? PHASE.WaitingForB : PHASE.Active) ||
          m.seatA.toLowerCase() !== a || m.seatB.toLowerCase() !== b ||
          num(m.drafted) !== 0 || num(m.reportsDone) !== 0 || m.scorePrepared || m.breakdownDisclosed ||
          !Number.isSafeInteger(opened) || opened <= 0 || !Number.isSafeInteger(now) ||
          now < opened || now >= opened + (waiting ? JOIN_WINDOW_S : LOCK_WINDOW_S) ||
          (!waiting && this.cooperative && opened + LOCK_WINDOW_S - now < FIRST_DRAFT_MARGIN_S) ||
          this.stop.signal.aborted) return false;
      this.seen(block);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- commands

  /** Page load: read the burner balance and pre-encrypt the five pads. Never funds or sends. */
  prewarm(): Command {
    return this.guard("prewarm", () => {
      if (this.warmed) return { jobId: null };
      this.warmed = true;
      // Start proof generation alongside the balance check, but only for the active tab.
      // Setup awaits the same bounded promise. A failed prewarm is retried there.
      void this.ownership.then(async (owner) => {
        if (!owner) return;
        const warm = Date.now();
        await this.encrypted();
        this.ev.emit("pads.encrypted", { ms: Date.now() - warm });
      }).catch(() => undefined);
      const jobId = this.q.detach({
        label: "session",
        kind: "decrypt",
        run: async () => {
          if (!(await this.ownership)) return;
          const { bal, need } = await this.funds();
          this.ev.emit("session.ready", { address: this.port.address, funded: bal >= need, balanceWei: bal.toString(), needWei: need.toString() });
        },
      });
      return { jobId };
    });
  }

  /** After Play: send createBotMatch and start both seed decrypts. Idempotent. */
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
          if (this.stop.signal.aborted) return;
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
          if (this.port.assertCompatible) await this.rpc(() => this.port.assertCompatible!());
          const m = await this.view();
          // A finished local fight needs no gameplay reconstruction. Resume only its
          // authorized final writes, not a mid-game journal or a new startup slot.
          if (s.mode === "bot" && (s.pipeline === "report6" || s.pipeline === "settle")) {
            if (!(await this.ownership)) throw new NonRetryable("read-only: another tab owns this burner session");
            this.verifySession();
            const r = s.reports[ROUNDS];
            const child = PAIRS[s.pipeline].key;
            // A lost handoff may have a child nonce and marker but no hash.
            if ((!s.hashes[s.pipeline] && !s.gasBumps?.[s.pipeline]) ||
                [s.pipeline, child].some(k => s.nonces?.[k] !== undefined && !s.hashes[k] && !(k === child && s.sending === k))) {
              throw new NonRetryable("incomplete transaction journal");
            }
            if (s.seat !== 0 || !s.pads || !s.finalize || !r || num(m.mode) !== Mode.Bot ||
                m.seatA.toLowerCase() !== this.address.toLowerCase() || !m.scorePrepared ||
                num(m.reportsDone) < ROUNDS - 1 || num(m.phase) < PHASE.Active || num(m.phase) > PHASE.Settled ||
                (s.pipeline === "settle" && num(m.phase) < PHASE.Finalized)) {
              throw new NonRetryable("saved endgame no longer matches this seat");
            }
            // Older fixed-gas handoffs saved only the marker. Derive their
            // missing slot before a retry can change the parent's nonce.
            const n = s.nonces?.[s.pipeline];
            if (s.sending === child && !s.hashes[child] && s.nonces?.[child] === undefined &&
                n !== undefined && n >= 0 && Number.isSafeInteger(n + 1)) {
              s.nonces![child] = n + 1;
              this.save("child nonce");
            }
            this.finalizeQueued = true;
            if (!m.dealsPublished) this.startPublicDeals(m);
            if (s.pipeline === "report6") {
              this.enqueueReport(ROUNDS, r.winner, r.words.map(decodeKill), r.words);
              this.queueFinalize();
            } else {
              this.settleQueued = true;
              this.queueSettlement(); // Reconcile first; only a resend needs another proof.
            }
            return;
          }
          if (this.opts.safeStart && s.mode === "bot" &&
              (s.seat !== 0 || !s.pads || num(m.mode) !== Mode.Bot || m.seatA.toLowerCase() !== this.address.toLowerCase() ||
               num(m.phase) !== PHASE.Active || num(m.drafted) !== 0 || num(m.reportsDone) !== 0 ||
               Object.keys(s.picks).length || Object.keys(s.reports).length)) {
            throw new NonRetryable("saved start no longer matches this seat");
          }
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
            this.cursor++;
          }
          if (drafted & (1 << 6)) this.q.enqueue({ label: "prepareScore", kind: "tx", run: () => this.tx("prepareScore", "prepareScore", [this.id()], { done: (v) => v.scorePrepared || num(v.phase) >= PHASE.Finalized }) });
          for (const [r, slot] of Object.entries(s.picks)) if (!this.submitted.has(`pick${r}`)) this.submitPick(Number(r), slot);
          for (const [r, rep] of Object.entries(s.reports)) {
            if (this.submitted.has(`report${r}`)) continue;
            const sigs = rep.sigs ? { a: rep.sigs[0], b: rep.sigs[1] } : undefined;
            this.submitReport(Number(r), rep.winner as 0 | 1 | 2, rep.words, sigs);
          }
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

  /** Secret draft pick (rounds 1, 2, 4, 5, 6). Held until the contract can accept it. */
  submitPick(round: number, slot: number): Command {
    return this.guard(`pick r${round}`, () => {
      const label = `pick r${round}`;
      if (!isSecretRound(round)) return this.reject(label, "round has no secret draft (1, 2, 4, 5 or 6)");
      if (!Number.isInteger(slot) || slot < 0 || slot > 3) return this.reject(label, "slot must be 0..3");
      if ((round === 1 || round === 4) && slot === 3) slot = 0;
      if (!this.createJob) return this.reject(label, "createMatch() was not called");
      const key = `pick${round}`;
      if (this.submitted.has(key)) return this.reject(label, "pick already submitted");
      this.submitted.add(key);
      this.saved.picks[round] = slot;
      this.persist();
      this.ev.emit("pick.queued", { round, slot });
      const pad = this.pads()[SECRET_ROUNDS.indexOf(round)];
      const masked = maskPick(slot, pad);
      this.buffered.set(key, () => this.enqueuePick(round, masked));
      this.flush();
      return { jobId: null };
    });
  }

  /** After settle.pending, recheck the current match. Failed jobs use retry(jobId). */
  retrySettlement(): Command {
    return this.guard("retrySettlement", () => {
      if (!this.saved.matchId) return this.reject("retrySettlement", "no match");
      if (this.settleQueued) return { jobId: null };
      this.startOutcome();
      return { jobId: null };
    });
  }

  /** PvP: this seat's EIP-712 signature over a fight report (exchange it with the other seat off chain). */
  async signReport(round: number, winner: 0 | 1 | 2, kills: readonly (Kill | number)[]): Promise<Hex> {
    this.requireConsent();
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
      const list: Kill[] = kills.map((k) => (typeof k === "number" ? decodeKill(k) : { ...k }));
      const words = list.map(encodeKill); // validates the fact mask and the self-out flag
      const signatures = sigs && { ...sigs };
      this.submitted.add(key);
      this.saved.reports[round] = { winner, words, sigs: signatures ? [signatures.a, signatures.b] : undefined };
      this.persist();
      this.buffered.set(key, () => this.enqueueReport(round, winner, list, words, signatures));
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
    this.pendingProof = undefined;
    this.#draw = undefined;
    this.saved = { v: RULESET_VERSION, seat: 0, hashes: {}, picks: {}, reports: {} };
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
  async whenIdle(): Promise<void> {
    await this.checkingStart?.catch(() => undefined);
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
        if (!(await this.ownership)) throw new NonRetryable("read-only: another tab owns this burner session");
        const fresh = this.saved.startBlock === undefined && !this.saved.hashes.setup;
        // Get the recovery marker during funding. No transaction is possible until the
        // balance and deployment have passed and the marker has been persisted.
        const marker = fresh ? this.rpc(() => this.port.latestBlock()).catch(() => undefined) : undefined;
        // A previous wallet handoff is read-only, even if it spent the remaining gas.
        if (this.opts.safeStart && (this.saved.sending === "setup" || this.saved.hashes.setup)) {
          const found = await this.findSetup(fn);
          if (found.receipt) return found.receipt;
          throw new NonRetryable("setup has not been confirmed");
        }
        await this.ensureFunds();
        if (this.saved.matchId) return this.synthetic("setup");
        this.saved.startBlock ??= (await marker) ?? await this.rpc(() => this.port.latestBlock());
        this.persist();
        // Only a previous attempt can have lost a receipt or even the broadcast hash.
        const recovery = fresh || this.opts.safeStart ? undefined : await this.findSetup(fn);
        if (recovery?.receipt) return recovery.receipt;
        this.requireConsent();
        const enc = await this.relay(() => this.encrypted());
        const args = mode === "bot" ? [enc.handles, enc.proof] : [seatB, enc.handles, enc.proof];
        const opts = recovery?.nonce === undefined ? undefined : { nonce: recovery.nonce };
        const hash = await this.send(fn, args, opts, "setup");
        this.ev.emit("tx.progress", { operation: fn, hash, status: "submitted" });
        await this.rememberTx("setup", hash, recovery?.nonce);
        this.ev.emit("match.setupSent", { hash });
        const rc = await this.receipt(fn, hash);
        this.takeMatchId(rc);
        return rc;
      },
      after: (rc) => {
        this.ev.emit("match.created", { matchId: this.saved.matchId!, block: rc.blockNumber, hash: rc.hash });
        if (this.stop.signal.aborted) return;
        if (mode === "bot") {
          // Both seeds exist in the creation block. Share that view instead of
          // requesting the latest height twice. Retry a stale node via the normal view.
          const initial = this.view(rc.blockNumber).catch(() => undefined);
          this.startSecretDeals(initial);
          this.startPublicDeals(initial);
        } else {
          this.startWhenJoined();
        }
      },
    });
    this.createJob = jobId;
    return { jobId };
  }

  private async findSetup(fn: TxOperation): Promise<{ receipt?: TxReceipt; nonce?: number }> {
    const prev = this.saved.hashes.setup;
    if (prev) {
      const r = await this.peekReceipt(fn, prev);
      if (r === "reverted" || r === "out-of-gas") return {}; // The old nonce was consumed.
      if (r) {
        this.takeMatchId(r);
        return { receipt: r };
      }
      if (this.opts.safeStart) return {}; // Unknown: Check again only. A log cannot confirm this hash.
    }
    const list = await this.rpc(() => this.port.matchesCreated(this.saved.startBlock ?? 0));
    const mine = this.opts.safeStart
      ? list.find(m => m.block > (this.saved.startBlock ?? 0))
      : list[list.length - 1];
    if (mine) {
      if (this.opts.safeStart) {
        // A lost wallet response leaves only a candidate log. Bind it to the
        // receipt and our bot seat before confirming or persisting a match.
        const rc = await this.rpc(() => this.port.receiptOf(mine.hash));
        if (!rc || typeof rc === "string" || isMinedRevert(rc) || rc.blockNumber !== mine.block ||
            !rc.events.some(e => e.name === "MatchCreated" && String(e.args.id) === String(mine.id))) return {};
        const match = await this.rpc(() => this.port.readAt<MatchViewLite>(mine.block, "getMatch", [mine.id]));
        if (num(match.mode) !== Mode.Bot || match.seatA.toLowerCase() !== this.address.toLowerCase()) {
          throw new NonRetryable("unexpected setup seat");
        }
        this.observeReceipt(fn, mine.hash, undefined, rc);
        delete this.saved.sending;
        this.saved.hashes.setup = mine.hash;
        this.saved.matchId = mine.id.toString();
        this.save("setup receipt");
        return { receipt: rc };
      }
      this.saved.matchId = mine.id.toString();
      this.persist();
      return { receipt: { hash: mine.hash, blockNumber: mine.block, events: [] } };
    }
    if (!prev) return {};
    // A pending creation has neither a receipt nor a log. Never create a second
    // match at a fresh nonce simply because RPC indexing is behind.
    let receipt: TxReceipt;
    try {
      receipt = await this.receipt(fn, prev, undefined, Math.min(this.t.receiptMs, 12_000));
    } catch {
      if (this.opts.safeStart) throw new NonRetryable("setup receipt pending");
      return { nonce: await this.replacementNonce("setup", prev) };
    }
    this.takeMatchId(receipt);
    return { receipt };
  }

  private takeMatchId(rc: TxReceipt) {
    const created = rc.events.find((e) => e.name === "MatchCreated");
    if (!created) throw new Error("MatchCreated not in receipt");
    this.saved.matchId = BigInt(created.args.id as bigint | number | string).toString();
    this.save("setup receipt");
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

  /** The sponsor targets two full budgets. Accept one at the *current* max fee:
   * small quote changes after mining must not invalidate an adequate grant. */
  private funds(): Promise<{ bal: bigint; need: bigint }> {
    // Prewarm and setup can request this simultaneously. Never cache a completed
    // reading across a sponsor transfer, a retry or a change in gas price.
    this.checkingFunds ??= this.rpc(() => Promise.all([this.port.balance(), this.port.gasPrice()]))
      .then(([bal, gp]) => {
        if (gp <= 0n) throw new Error("missing gas quote");
        return { bal, need: gp * (this.opts.matchGas ?? 45_000_000n) * (this.opts.safeStart ? 1n : 2n) };
      })
      .finally(() => { this.checkingFunds = undefined; });
    return this.checkingFunds;
  }

  private async ensureFunds(checkOnly = false) {
    if (!(await this.ownership)) throw new NonRetryable("read-only: another tab owns this burner session");
    // A retry may still need to find a prior creation/join receipt. Never fund that recovery.
    if (this.stop.signal.aborted) return;
    const [funds] = await Promise.all([
      this.funds(),
      this.port.assertCompatible && this.rpc(() => this.port.assertCompatible!()),
    ]);
    let { bal, need } = funds;
    if (this.stop.signal.aborted) return;
    if (bal >= need && !this.saved.grant) return;
    if (this.opts.funder || this.saved.grant) {
      this.ev.emit("funding.requested", { address: this.port.address, needWei: (need > bal ? need - bal : 0n).toString() });
      this.requireConsent();
      const until = Date.now() + (this.opts.fundingWaitMs ?? 120_000);
      if (!checkOnly && !this.saved.grant && this.opts.funder) {
        this.verifySession();
        // A dropped HTTP response does not prove the sponsor did not send.
        this.saved.grant = "pending";
        if (!this.persist(true)) {
          delete this.saved.grant;
          throw new NonRetryable("cannot save sponsor request marker");
        }
        this.verifySession();
        let answered = false, grant: { txHash?: Hex } | void = undefined;
        try {
          grant = await withTimeout(this.opts.funder(this.port.address, need - bal),
            Math.min(this.t.rpcMs * 2, until - Date.now()), "funder");
          answered = true;
        } catch (error) {
          if (error instanceof NonRetryable || !this.opts.safeStart) {
            delete this.saved.grant;
            this.persist();
            throw error;
          }
          // Still poll: the transfer may land without an HTTP acknowledgement.
        }
        if (answered) {
          this.saved.grant = grant?.txHash ?? "credited";
          this.save("sponsor response"); // The saved "pending" marker still blocks a second request.
        }
      }
      let polls = 0;
      while (Date.now() < until) {
        this.requireConsent();
        const bounded = <T>(p: Promise<T>) => withTimeout(p, Math.max(1, Math.min(this.t.rpcMs, until - Date.now())), "grant");
        try {
          const hash = this.grantHash;
          if (hash && !this.saved.grantBlock) {
            const rc = await bounded(this.port.receiptOf(hash)).catch(() => null);
            if (rc && typeof rc !== "string" && rc.hash.toLowerCase() === hash.toLowerCase() && Number.isSafeInteger(rc.blockNumber) && rc.blockNumber > 0) {
              if (isMinedRevert(rc)) {
                if (this.opts.safeStart) this.verifySession();
                delete this.saved.grant;
                if (!this.persist() && this.opts.safeStart) {
                  this.saved.grant = hash;
                  throw new NonRetryable("cannot save sponsor receipt");
                }
                throw new NonRetryable("sponsor transfer reverted");
              }
              // Wait for this RPC to serve the transfer block. Do not trust the
              // HTTP amount or an old block alone as proof of spendable funds.
              const atBlock = await bounded(this.port.balance(rc.blockNumber)).catch(() => null);
              if (atBlock !== null) {
                this.seen(rc.blockNumber);
                this.saved.grantBlock = rc.blockNumber;
                this.save("sponsor receipt");
              }
            }
          }
          ({ bal, need } = await bounded(this.funds()));
          if (bal >= need) {
            if (checkOnly) return; // Keep the grant until explicit continuation rechecks the balance.
            // Balance permits setup, but does not identify the transfer. Keep an
            // unresolved request across failed preparation, queue retries and reload.
            if (!this.opts.safeStart || (this.grantHash && this.saved.grantBlock)) {
              delete this.saved.grant;
              delete this.saved.grantBlock;
              this.save("sponsor receipt");
            }
            this.ev.emit("session.ready", { address: this.port.address, funded: true, balanceWei: bal.toString(), needWei: need.toString() });
            return;
          }
        } catch (error) {
          if (error instanceof NonRetryable) throw error;
        }
        const delay = this.opts.pollMs ?? (++polls <= 4 ? 1000 : 3000);
        await this.sleep(Math.max(0, Math.min(delay, until - Date.now())));
      }
    }
    this.ev.emit("funding.needed", { address: this.port.address, balanceWei: bal.toString(), needWei: need.toString() });
    throw new NonRetryable(`burner balance ${bal} wei is below the usable ${need} wei`);
  }

  // ---------------------------------------------------------------- internals: tx with reconciliation

  private async rememberTx(key: string, hash: Hex, nonce?: number) {
    if (this.saved.sending === key) delete this.saved.sending;
    this.saved.hashes[key] = hash;
    if (this.saved.nonces) delete this.saved.nonces[key];
    if (nonce === undefined) {
      // Preserve the hash even if the nonce lookup is interrupted.
      this.save("transaction hash");
      nonce = (await this.port.txNonce?.(hash).catch(() => null)) ?? undefined;
    }
    if (nonce === undefined) return;
    (this.saved.nonces ??= {})[key] = nonce;
    if (this.persist(true)) return nonce;
    if (this.opts.safeStart || this.saved.pipeline) throw new NonRetryable("cannot save transaction nonce");
  }

  private beginPair(key: string): keyof typeof PAIRS | undefined {
    if ((key !== "report6" && key !== "settle") || this.mode !== "bot" || !this.saved.finalize ||
        !this.port.accountNonce || !this.port.pendingNonce || this.opts.pipeline === false || new URLSearchParams(globalThis.location?.search).has("serial")) return;
    const child = PAIRS[key].key;
    if (this.saved.pipeline === key || this.saved.hashes[child] || this.saved.gasBumps?.[child]) return;
    // Include the intent in the first parent hash save, even before nonce lookup.
    this.saved.pipeline = key;
    return key;
  }

  /** Submit only. The existing job still owns receipt verification, retries and all follow-up work. */
  private async pipeline(parent: keyof typeof PAIRS, nonce: number) {
    const { key, fn, gas } = PAIRS[parent];
    if (this.saved.pipeline !== parent || this.saved.sending || !Number.isSafeInteger(nonce + 1) || nonce < 0) return;
    let hash: Hex;
    try {
      hash = await this.send(fn, [this.id()], { nonce: nonce + 1, gas, parentHash: this.saved.hashes[parent] }, key);
    } catch (e) {
      if (e instanceof NonRetryable) throw e;
      // No speculation on a preflight failure. The queued job owns recovery
      // for any handoff whose response was lost.
      return;
    }
    await this.rememberTx(key, hash, nonce + 1);
    this.ev.emit("tx.progress", { operation: fn, hash, status: "submitted" });
    if (fn === "finalize") this.ev.emit("final.sent", { hash });
  }

  private async replacementNonce(key: string, prev: Hex): Promise<number> {
    const n = this.saved.nonces?.[key] ?? (await this.rpc(async () => (await this.port.txNonce?.(prev)) ?? null));
    if (n === null || !Number.isSafeInteger(n) || n < 0 || !this.port.accountNonce) {
      throw new Error("cannot check the pending transaction nonce yet");
    }
    const latest = await this.rpc(() => this.port.accountNonce!());
    if (latest > n) throw new Error(`nonce ${n} is used but the result is not visible yet`);
    return n; // Still pending or dropped: replace only at the original nonce.
  }

  private get cooperative() {
    return this.opts.cooperativePvp === true && this.mode === "pvp";
  }

  private async send(fn: TxOperation, args: readonly unknown[], opts?: Parameters<ChainPort["send"]>[2], key?: string) {
    this.requireConsent();
    const parent = this.saved.pipeline;
    const child = parent && PAIRS[parent].key;
    const paired = !!child && (key === parent || key === child);
    // A pinned nonce may just fill a gap. Only replace a visible transaction
    // for this same operation; safe starts and dependent sends never replace.
    const prev = key && this.saved.hashes[key];
    if (prev && opts?.nonce !== undefined && opts.gas === undefined && this.port.transactionByHash) {
      const tx = await this.rpc(() => this.port.transactionByHash!(prev));
      if (tx?.nonce === opts.nonce) {
        if (!tx.pending || this.opts.safeStart || key === child) throw new NonRetryable("transaction receipt pending");
        opts = { ...opts, replacement: true };
      }
      this.requireConsent();
    }
    if ((!this.opts.safeStart && !paired) || !key) {
      const options = this.cooperative ? { ...opts, beforeSend: () => this.requireConsent() } : opts;
      return this.rpc(() => this.port.send(fn, args, options));
    }
    if (paired && this.port.sessionOwner && !(await this.rpc(() => this.port.sessionOwner!()))) {
      throw new NonRetryable("read-only: another tab owns this burner session");
    }
    this.verifySession();
    let active = true;
    const beforeSend = (nonce = opts?.nonce, signedHash?: Hex) => {
      this.requireConsent();
      if (!active) throw new NonRetryable("preparation timed out");
      this.verifySession();
      if (paired && nonce !== undefined) {
        (this.saved.nonces ??= {})[key] = nonce;
        if (signedHash) this.saved.hashes[key] = signedHash;
        if (key === child) this.saved.speculative = opts?.gas !== undefined;
      }
      // A dropped parent can be replaced at N while a hashless N+1 is still queued.
      if (!paired || this.saved.sending !== child) this.saved.sending = key;
      if (!this.persist(true)) {
        delete this.saved.sending;
        throw new NonRetryable("cannot save transaction marker");
      }
      this.verifySession();
    };
    try {
      return await this.rpc(() => this.port.send(fn, args, { ...opts, journalHash: paired, beforeSend }));
    } catch (error) {
      // A different backend may already have accepted the signed child.
      // Keep its journal on a hit or lookup error; a miss permits a serial estimate.
      if (key === child && this.saved.sending === key && rejectedBroadcast(error)) {
        const hash = this.saved.hashes[key];
        if (hash && this.port.transactionByHash && await this.rpc(() => this.port.transactionByHash!(hash))) throw error;
        this.verifySession();
        delete this.saved.sending;
        delete this.saved.hashes[key];
        if (this.saved.nonces) delete this.saved.nonces[key];
        delete this.saved.speculative;
        this.save("rejected child");
      }
      throw error;
    } finally {
      // A timed-out estimate must not hand a write to the wallet later.
      active = false;
    }
  }

  /** Poll only until the grace period expires. After that the ordinary tx lane takes
   * over, including nonce reconciliation. Stop waiting early near a contract deadline. */
  private async cooperativeStep(fn: TxOperation, args: readonly unknown[], done: Done, follow: boolean): Promise<TxReceipt | null> {
    const event = sharedEvents[fn] ?? (fn === "joinPvP" ? "MatchJoined" : fn === "abort" ? "MatchAborted" : "DraftResolved");
    const grace = this.opts.cooperativeGraceMs ?? 30_000;
    const until = Date.now() + (follow && this.seat === 1 && sharedEvents[fn] && Number.isFinite(grace)
      ? Math.min(60_000, Math.max(0, grace)) : 0);
    for (;;) {
      const block = await this.readBlock();
      const m = await this.view(block);
      if (num(m.mode) !== 2 || this.address.toLowerCase() !== (this.seat ? m.seatB : m.seatA).toLowerCase()) {
        throw new NonRetryable("wrong PvP match or seat");
      }
      if (num(m.phase) === PHASE.Aborted && fn !== "abort") throw new NonRetryable("match aborted");
      if (done(m)) {
        const round = event === "ReportAccepted" || event === "DraftResolved" ? Number(args[1]) : undefined;
        const rc = await this.confirmedWrite(event, block, round);
        const ev = rc.events.find(e => e.name === event && String(e.args.id) === String(args[0]) &&
          (round === undefined || Number(e.args.round) === round))?.args;
        // D5 checked both signatures over the same id, round, winner and ordered kills hash.
        if (!ev || (fn === "report" && (Number(ev.winner) !== args[2] ||
            String(ev.killsHash).toLowerCase() !== killsHash(args[3] as number[]))) ||
            (fn === "publishPublicDeals" && Number(ev.seed) !== args[1]) ||
            (fn === "finalize" && String(ev.outcomeHandle).toLowerCase() !== m.outcomeHandle.toLowerCase()) ||
            (fn === "settle" && (Number(ev.outcome) !== args[1] || num(m.outcome) !== args[1])) ||
            (fn === "joinPvP" && String(ev.seatB).toLowerCase() !== this.address.toLowerCase())) {
          throw new NonRetryable("confirmed PvP event does not match this step");
        }
        this.seen(block);
        return rc;
      }
      if (this.stop.signal.aborted || Date.now() >= until) return null;
      if (num(m.phase) === PHASE.Active && num(m.reportsDone) < ROUNDS) {
        const now = await this.rpc(() => this.port.chainTime());
        const window = fn === "publishPublicDeals" && !num(m.drafted) ? LOCK_WINDOW_S : REPORT_WINDOW_S;
        if (now >= num(m.openedAt) + window - 30) return null;
      }
      await this.sleep(Math.max(1, Math.min(this.opts.pollMs ?? 3000, until - Date.now())));
    }
  }

  /** A state change alone cannot supply a transaction hash. The event lookup is
   * pinned to this game and the receipt independently binds its block and hash. */
  private async confirmedWrite(event: PvpEvent, block: number, round?: number): Promise<TxReceipt> {
    if (!this.port.matchWrite) throw new NonRetryable("cooperative PvP needs a match-event reader");
    const found = await this.rpc(() => this.port.matchWrite!(this.id(), event, block, round));
    if (!found || !Number.isSafeInteger(found.block) || found.block < 1 || found.block > block ||
        !/^0x[0-9a-f]{64}$/i.test(found.hash) || found.hash === ZERO32) throw new Error("waiting for the PvP event");
    const rc = await this.rpc(() => this.port.receiptOf(found.hash));
    if (!rc || typeof rc === "string" || isMinedRevert(rc) || rc.blockNumber !== found.block ||
        rc.hash.toLowerCase() !== found.hash.toLowerCase()) throw new Error("waiting for the PvP receipt");
    return rc;
  }

  /** An already-submitted child is not an ordinary retry. It can still be
   * pending when the parent fails, or already mined in the parent's block. */
  private async pairReceipt(fn: TxOperation, hash: Hex, round?: number) {
    const known = await this.peekReceipt(fn, hash, round);
    if (known !== null) return known;
    // The parent already had its full wait. A speculative child has not,
    // but avoid a long stall for a signed hash that never reached the pool.
    const child = this.saved.pipeline && PAIRS[this.saved.pipeline].fn === fn;
    const visible = child && this.saved.speculative && this.port.transactionByHash
      ? await this.rpc(() => this.port.transactionByHash!(hash)).catch(() => null) : null;
    const full = child && (!this.saved.speculative || visible?.pending);
    try {
      return await this.receipt(fn, hash, round, full ? this.t.receiptMs : Math.min(this.t.receiptMs, 12_000));
    } catch (e) {
      if (isMinedRevert(e)) {
        if (e.hash !== hash || !Number.isSafeInteger(e.blockNumber) || e.blockNumber <= 0) throw e;
        return e.outOfGas ? "out-of-gas" as const : "reverted" as const;
      }
      // A timeout is not a revert. Check the exact hash again before nonce recovery.
      return this.peekReceipt(fn, hash, round);
    }
  }

  /** A missing hash may be a replacement. Check the postcondition and the
   * mined nonce at the SAME height before using a fresh nonce. Never jump
   * over a gap or replace a transaction the browser still sees pending. */
  private async pairRetry(key: string, done: Done): Promise<TxReceipt | number | undefined> {
    const block = await this.readBlock();
    if (done(await this.view(block))) return { hash: ZERO32, blockNumber: block, events: [] };
    const prior = this.saved.hashes[key];
    const nonce = this.saved.nonces?.[key] ?? (prior && await this.rpc(async () => this.port.txNonce?.(prior)));
    if (nonce == null || !Number.isSafeInteger(nonce) || nonce < 0 || !this.port.accountNonce) {
      throw new Error("cannot check the pending transaction nonce yet");
    }
    const latest = await this.rpc(() => this.port.accountNonce!(block));
    if (!Number.isSafeInteger(latest)) throw new Error("invalid account nonce");
    if (latest > nonce) return; // Consumed without this effect: estimate again in serial order.
    const child = this.saved.pipeline && PAIRS[this.saved.pipeline].key === key;
    if (latest !== nonce || ((this.opts.safeStart || child) && (!this.port.pendingNonce ||
        await this.rpc(() => this.port.pendingNonce!()) !== nonce))) {
      // Match the serial safe-start lane: surface Retry after one short recheck.
      if (!child && this.opts.safeStart) throw new NonRetryable("transaction receipt pending");
      throw new Error("transaction receipt pending");
    }
    return nonce;
  }

  /**
   * One tx step with a postcondition. Order: (1) postcondition true -> done; (2) a hash sent before -> its receipt;
   * (3) send, persist the hash, wait. A lost or failed receipt re-checks the postcondition before the queue retries.
   */
  private async tx(
    key: string,
    fn: TxOperation,
    args: readonly unknown[] | (() => Promise<readonly unknown[]>),
    o: { done?: Done; doneOnError?: RegExp; prefix?: "pick" | "report" | "final"; round?: number } = {},
  ): Promise<TxReceipt> {
    if (!(await this.ownership)) throw new NonRetryable("read-only: another tab owns this burner session");
    const prev = this.saved.hashes[key];
    const callArgs = async () => typeof args === "function" ? args() : args;
    const reconcile = async (follow = false) => {
      if (!o.done) return null;
      if (!this.cooperative) return o.done(await this.view()) ? this.synthetic(key) : null;
      const rc = await this.cooperativeStep(fn, await callArgs(), o.done, follow);
      if (!rc) return null;
      if (prev && prev.toLowerCase() === rc.hash.toLowerCase()) this.observeReceipt(fn, prev, o.round, rc);
      // A peer's draft resolution doesn't prove that our pick was sent.
      return o.prefix === "pick" ? rc : this.mined(o, rc);
    };
    const parent = this.mode === "bot" ? this.saved.pipeline : undefined;
    const child = parent && PAIRS[parent];
    const paired = child && (key === parent || key === child.key);
    let replaceNonce: number | undefined;
    const marker = this.saved.sending;
    if (paired && (marker === child.key || marker === parent) && marker && this.saved.hashes[marker] && this.saved.nonces?.[marker] !== undefined) {
      // The signed hash supersedes the handoff marker, not the receipt check below.
      delete this.saved.sending;
      this.save("signed transaction");
    }
    const hashless = paired && this.saved.sending === child.key;
    if (hashless && key === child.key && o.done) {
      const retry = await this.pairRetry(key, o.done);
      delete this.saved.sending;
      if (this.saved.nonces) delete this.saved.nonces[key];
      this.save("reconciled child");
      if (typeof retry === "object") return retry;
      replaceNonce = retry;
    } else if (paired && prev && o.done) {
      // Observe the real hash even if a same-block state read already shows success.
      const r = await this.pairReceipt(fn, prev, o.round);
      if (r && typeof r !== "string") return this.mined(o, r);
      if (r === null) {
        const retry = await this.pairRetry(key, o.done);
        if (typeof retry === "object") return retry;
        replaceNonce = retry;
      } else {
        const landed = await reconcile();
        if (landed) return landed;
      }
      // If the parent nonce was consumed without its effect, drain the child
      // first. A dropped child leaves a hole: reuse that slot for the parent.
      const dependent = this.saved.hashes[child.key];
      if (key === parent && (dependent || hashless) && replaceNonce === undefined) {
        const result = dependent ? await this.pairReceipt(child.fn, dependent) : null;
        if (result === null) {
          const retry = await this.pairRetry(child.key, o.done);
          if (typeof retry === "object") return retry;
          replaceNonce = retry;
        } else if (typeof result !== "string") {
          const landed = await reconcile();
          if (landed) return landed;
          throw new Error("waiting for the predecessor state");
        }
      }
      if (r === "out-of-gas") this.bumpGas(key, prev);
    } else {
      const confirmed = await reconcile(!prev);
      if (confirmed) return confirmed;
    }
    if ((this.opts.safeStart && this.saved.sending === key) || (paired && this.saved.sending && !hashless)) {
      throw new NonRetryable("transaction outcome unknown");
    }
    if (prev && !paired) {
      const r = await this.peekReceipt(fn, prev, o.round);
      if (r === "out-of-gas") this.bumpGas(key, prev);
      if (r && r !== "reverted" && r !== "out-of-gas") return this.mined(o, r);
      if (r === null) {
        try {
          return this.mined(o, await this.receipt(fn, prev, o.round, Math.min(this.t.receiptMs, 12_000)));
        } catch {
          const landed = await reconcile();
          if (landed) return landed;
          if (this.opts.safeStart) throw new NonRetryable("transaction receipt pending");
          // R2-4: not mined in time. Check the nonce before any resend.
          replaceNonce = await this.replacementNonce(key, prev);
        }
      }
    }
    const bumps = this.saved.gasBumps?.[key] ?? 0;
    let hash: Hex;
    try {
      const sendOpts = { ...(bumps ? { gasMultiplier: 1 + 0.5 * bumps } : {}), ...(replaceNonce !== undefined ? { nonce: replaceNonce } : {}) };
      hash = await this.send(fn, await callArgs(), Object.keys(sendOpts).length ? sendOpts : undefined, key);
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      if (!this.cooperative && o.doneOnError?.test(errMessage(e))) return this.synthetic(key);
      const landed = await reconcile();
      if (landed) return landed;
      throw e;
    }
    const pair = !prev && !bumps ? this.beginPair(key) : undefined;
    const nonce = await this.rememberTx(key, hash, replaceNonce);
    this.ev.emit("tx.progress", { operation: fn, hash, round: o.round, status: "submitted" });
    if (o.prefix === "pick") this.ev.emit("pick.sent", { round: o.round!, hash });
    if (o.prefix === "report") this.ev.emit("report.sent", { round: o.round!, hash });
    if (o.prefix === "final") this.ev.emit("final.sent", { hash });
    if (pair && nonce !== undefined) await this.pipeline(pair, nonce);
    try {
      return this.mined(o, await this.receipt(fn, hash, o.round));
    } catch (e) {
      const landed = await reconcile();
      if (landed) return landed;
      // Paired parents must retain their nonce until the child's slot is accounted for.
      if (isMinedRevert(e) && e.outOfGas && e.hash === hash && this.saved.pipeline !== key) this.bumpGas(key, hash);
      throw e;
    }
  }

  /** R2-2: record a gas-exhausted receipt; the queue's retry resends with a higher limit, bounded by MAX_GAS_BUMPS. */
  private bumpGas(key: string, hash: Hex) {
    const b = (this.saved.gasBumps ??= {});
    const n = (b[key] ?? 0) + 1;
    if (n > MAX_GAS_BUMPS) throw new NonRetryable(`out of gas after ${MAX_GAS_BUMPS} gas bumps: ${hash}`);
    b[key] = n;
    delete this.saved.hashes[key];
    if (this.saved.nonces) delete this.saved.nonces[key]; // the reverted tx used its nonce
    this.persist();
    this.ev.emit("tx.gasBump", { key, hash, attempt: n });
  }

  private mined(o: { prefix?: "pick" | "report" | "final"; round?: number }, rc: TxReceipt): TxReceipt {
    this.seen(rc.blockNumber);
    if (o.prefix === "pick") this.ev.emit("pick.mined", { round: o.round!, hash: rc.hash, block: rc.blockNumber });
    if (o.prefix === "report") this.ev.emit("report.mined", { round: o.round!, hash: rc.hash, block: rc.blockNumber });
    if (o.prefix === "final") this.ev.emit("final.mined", { hash: rc.hash, block: rc.blockNumber });
    return rc;
  }

  /** Receipt of a step that is already on chain (this or another account did it). */
  private async synthetic(key: string): Promise<TxReceipt> {
    const block = await this.readBlock();
    // A replacement can satisfy the postcondition while the saved hash never landed.
    const parent = this.saved.pipeline;
    const paired = parent && (key === parent || key === PAIRS[parent].key);
    return { hash: paired ? ZERO32 : this.saved.hashes[key] ?? ZERO32, blockNumber: block, events: [] };
  }

  private observeReceipt(operation: TxOperation, hash: Hex, round: number | undefined, rc: TxReceipt | MinedRevert) {
    // A wait for one hash can resolve with its replacement. It is not evidence for the original.
    if (rc.hash.toLowerCase() !== hash.toLowerCase() || !Number.isSafeInteger(rc.blockNumber) || rc.blockNumber <= 0) {
      throw new Error("receipt does not match the submitted transaction");
    }
    this.seen(rc.blockNumber);
    this.ev.emit("tx.progress", { operation, round, hash, status: isMinedRevert(rc) ? "failed" : "confirmed", block: rc.blockNumber });
    if (this.opts.safeStart && operation === "createBotMatch" && isMinedRevert(rc) &&
        this.saved.hashes.setup?.toLowerCase() === hash.toLowerCase()) {
      // Both a live wait and a later check must stop the queue here. Only
      // explicit Retry may acquire a new block marker and send again.
      delete this.saved.hashes.setup;
      if (this.saved.nonces) delete this.saved.nonces.setup;
      delete this.saved.sending;
      delete this.saved.startBlock;
      // Retry may only follow a journal that records the revert. Otherwise stop on storage.
      this.save("setup receipt");
      throw new NonRetryable("setup reverted");
    }
  }

  private async peekReceipt(operation: TxOperation, hash: Hex, round?: number) {
    const rc = await this.rpc(() => this.port.receiptOf(hash));
    if (!rc || typeof rc === "string") return rc;
    this.observeReceipt(operation, hash, round, rc);
    if (isMinedRevert(rc)) return rc.outOfGas ? "out-of-gas" as const : "reverted" as const;
    return rc;
  }

  private async receipt(operation: TxOperation, hash: Hex, round?: number, ms = this.t.receiptMs) {
    try {
      const rc = await this.rpc(() => this.port.waitReceipt(hash, ms), ms + 5000);
      this.observeReceipt(operation, hash, round, rc);
      return rc;
    } catch (e) {
      if (isMinedRevert(e) && e.hash === hash && Number.isSafeInteger(e.blockNumber) && e.blockNumber > 0) {
        this.observeReceipt(operation, hash, round, e);
      } else {
        this.ev.emit("tx.progress", { operation, round, hash, status: "unknown" });
      }
      throw e;
    }
  }

  /** R2-4: the highest block of any receipt this client saw. A read is never pinned below it. */
  private minBlock = 0;
  private seen(block: number) {
    if (block > this.minBlock) this.minBlock = block;
  }
  /** A block to pin reads at: max(latest from the node, last receipt block). A node behind it fails the read and the rpc retry runs. */
  private async readBlock(): Promise<number> {
    const latest = await this.rpc(() => this.port.latestBlock());
    return Math.max(latest, this.minBlock);
  }

  private async view(block?: number): Promise<MatchViewLite> {
    const b = Math.max(block ?? (await this.readBlock()), this.minBlock);
    return this.rpc(() => this.port.readAt<MatchViewLite>(b, "getMatch", [this.id()]));
  }
  private async seatView(seat: number, block?: number): Promise<SeatViewLite> {
    const b = Math.max(block ?? (await this.readBlock()), this.minBlock);
    return this.rpc(() => this.port.readAt<SeatViewLite>(b, "getSeat", [this.id(), seat]));
  }

  /** Poll the match view until `cond` holds; `tick` may act (forceLock) between polls. */
  private async waitFor(what: string, cond: Done, ms: number, tick?: (m: MatchViewLite) => Promise<void>): Promise<MatchViewLite> {
    const until = Date.now() + ms;
    for (;;) {
      this.requireConsent();
      const m = await this.view();
      if (num(m.phase) === PHASE.Aborted) throw new NonRetryable("match aborted");
      if (cond(m)) return m;
      this.requireConsent();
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
          try {
            await this.tx(`pick${round}`, "lockPick", [this.id(), round, masked], { done: drafted, doneOnError: /AlreadyDone/, prefix: "pick", round });
          } catch (e) {
            // A previous lock or an expired window still needs a confirmed draft before proceeding.
            if (!this.cooperative || !/AlreadyDone|DeadlinePassed/.test(errMessage(e))) throw e;
          }
          // The second lock resolves the draft; after the lock window anyone may force it (missing pick = sealed random).
          await this.waitFor(`the other seat's pick r${round}`, drafted, (LOCK_WINDOW_S + 180) * 1000, async (m) => {
            if ((await this.rpc(() => this.port.chainTime())) > num(m.openedAt) + LOCK_WINDOW_S) {
              await this.tx(`force${round}`, "forceLock", [this.id(), round], { done: drafted, round });
            }
          });
          this.ev.emit("pick.resolved", { round });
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
      after: () => this.startHint(round, kills),
    });
  }

  private queueFinalize(): string {
    return this.q.enqueue({
      label: "finalize",
      kind: "tx",
      run: () => this.tx("finalize", "finalize", [this.id()], { done: (m) => num(m.phase) >= PHASE.Finalized, prefix: "final" }),
      after: (rc) => this.startOutcome(rc),
    });
  }

  // ---------------------------------------------------------------- post steps (detached, off the tx queue)

  private detachJob(label: string, run: () => Promise<void>, round?: number) {
    return this.q.detach({
      label,
      kind: "decrypt",
      round,
      run: async () => {
        if (!(await this.ownership)) return; // R2-8: a read-only tab runs no decrypt loops
        await run();
      },
    });
  }

  private startSecretDeals(initial?: Promise<MatchViewLite | undefined>) {
    const matchId = this.matchId;
    this.detachJob("secret deals", async () => {
      const m = (await initial) ?? await this.view();
      initial = undefined; // Retry against a fresh view if a node returned unusable handles.
      const vals = await this.relay(() => this.port.userDecrypt([m.secretSeed]));
      const seed = Number(val(vals, m.secretSeed));
      const pools = secretPools(seed);
      // D5 _dealKey reads only bits 0–23. Use disjoint bits for the two cosmetic selections.
      if (matchId && this.matchId === matchId && this.mode === "bot" && num(m.mode) === Mode.Bot) {
        this.#draw = { matchId, selection: Object.freeze({ legendary: (seed >>> 28) & 1, bonus: seed >>> 29 }) };
      }
      this.ev.emit("deals.secretReady", {
        vuln: pools.vulnerability.map((i) => catalogRef("vulnerability", i)),
        mission: pools.mission.map((i) => catalogRef("mission", i)),
        vuln2: pools.vuln2.map((i) => catalogRef("vulnerability", i)),
        mission2: pools.mission2.map((i) => catalogRef("mission", i)),
        intrigue: pools.intrigue.map((i) => catalogRef("intrigue", i)),
      });
    });
  }

  private startPublicDeals(known?: MatchViewLite | Promise<MatchViewLite | undefined>) {
    this.detachJob("public deals", async () => {
      const id = this.id();
      const m = (await known) ?? await this.view();
      known = undefined; // Retry against a fresh view if a node returned unusable handles.
      const pd = await this.relay(() => this.port.publicDecrypt([m.publicSeed]));
      const seed = Number(val(pd.clearValues, m.publicSeed));
      const deals = publicDeals(seed);
      if (this.mode === "bot") {
        const index = initialBotStyle(seed);
        this.ev.emit("botStyle.ready", { style: CARDS.styles[index], index });
      }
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
            const b = Math.max(rc.blockNumber, await this.readBlock());
            const mv = await this.rpc(() =>
              this.port.readAt<{ dealsPublished: boolean; publicSeedClear: number | bigint }>(b, "getMatch", [id]),
            );
            if (!mv.dealsPublished) throw new Error("public deals not visible at the receipt block yet");
            const [up3, up5, cur] = await this.rpc(() =>
              Promise.all([
                this.port.readAt<readonly (number | bigint)[]>(b, "upgradePool", [id, 3]),
                this.port.readAt<readonly (number | bigint)[]>(b, "upgradePool", [id, 5]),
                this.port.readAt<readonly (number | bigint)[]>(b, "cursePool", [id]),
              ]),
            );
            const same = (a: readonly (number | bigint)[], e: number[]) => JSON.stringify(a.map(Number)) === JSON.stringify(e);
            if (num(mv.publicSeedClear) !== seed || !same(up3, deals.upgrade3) || !same(up5, deals.upgrade5) || !same(cur, deals.curse)) {
              throw new NonRetryable("on-chain public deals differ from the local shuffle");
            }
            this.ev.emit("deals.publicVerified", { hash: rc.hash });
          }),
      });
    });
  }

  private startPickReveal(round: number) {
    if (!isSecretRound(round)) return;
    const fields = {
      1: ["vulnerability", "firstVulnCard"],
      2: ["mission", "firstMissionCard"],
      4: ["vulnerability", "vulnCard"],
      5: ["mission", "missionCard"],
      6: ["intrigue", "intrigueCard"],
    } as const;
    const [category, field] = fields[round];
    this.detachJob(`${category} card`, async () => {
      const handle = (await this.seatView(this.seat))[field];
      const values = await this.relay(() => this.port.userDecrypt([handle]));
      const card = catalogRef(category, Number(val(values, handle)));
      this.ev.emit("card.ready", { round, category, card });
    }, round);
  }

  private startHint(round: number, kills: Kill[]) {
    const me = this.seat;
    this.detachJob("hint", async () => {
      // The contract writes a hint only for own kills with at least one fact (BlindFight._scoreKill).
      const ownKills = kills.some((k) => k.killer === me && !k.selfOut && k.facts !== 0);
      const b = await this.readBlock();
      const h = await this.rpc(() => this.port.readAt<Hex>(b, "hintOf", [this.id(), round, me]));
      let mask = 0;
      if (h !== ZERO32) {
        const v = await this.relay(() => this.port.userDecrypt([h]));
        mask = Number(val(v, h));
      } else if (ownKills) {
        // R2-4: a zero handle with own credited kills is a stale or missing read, never a negative hint.
        this.ev.emit("hint.unavailable", { round });
        return;
      }
      const bits: boolean[] = [];
      kills.forEach((k, i) => {
        if (k.killer === me && !k.selfOut) bits.push(((mask >>> i) & 1) === 1);
      });
      this.ev.emit("hint.ready", { round, bits, mask });
    }, round);
  }

  private async decryptOutcome(id: bigint, handle: Hex) {
    const cached = this.pendingProof;
    if (cached?.id === id && cached.handle === handle) return cached;
    const pd = await this.relay(() => this.port.publicDecrypt([handle]));
    const outcome = Number(val(pd.clearValues, handle));
    if (outcome !== 0 && outcome !== 1 && outcome !== 2) throw new Error("invalid outcome");
    return { id, handle, outcome: outcome as 0 | 1 | 2, proof: pd.proof };
  }

  /** Outcome decrypt -> outcome.ready (pending verification) -> settle after the deals are published -> breakdown. */
  private startOutcome(finalized?: TxReceipt) {
    if (this.settleQueued) return;
    this.settleQueued = true;
    this.q.detach({
      label: "outcome",
      kind: "decrypt",
      run: async () => {
        if (!(await this.ownership)) return;
        // The mined event gives us the handle before getMatch returns. Start the KMS call now,
        // but never publish a result until the pinned view agrees. Retries read fresh state.
        const id = this.id();
        const rc = finalized;
        finalized = undefined;
        const event = rc?.events.find((e) => e.name === "MatchFinalized" && String(e.args.id) === String(id));
        const h = event?.args.outcomeHandle;
        const view = this.view(rc?.blockNumber);
        const proof = typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h) && h !== ZERO32
          ? this.decryptOutcome(id, h as Hex)
          : view.then((m) => this.decryptOutcome(id, m.outcomeHandle));
        const [m, result] = await Promise.all([view, proof]);
        if (num(m.phase) !== PHASE.Finalized && num(m.phase) !== PHASE.Settled) throw new Error("finalization not visible yet");
        if (m.outcomeHandle.toLowerCase() !== result.handle.toLowerCase()) throw new Error("outcome handle changed");
        return { result, published: m.dealsPublished };
      },
      after: (result) => {
        if (!result) return;
        const { result: decoded, published } = result;
        const { outcome, proof } = decoded;
        if (decoded !== this.pendingProof) {
          const signatures = parseInt(proof.slice(2, 4), 16);
          this.ev.emit("outcome.ready", { outcome, winner: this.label(outcome), signatures, verified: false });
        }
        this.pendingProof = undefined;
        if (published) return this.queueSettlement(outcome, proof);
        // Publication has its own timeout. An RPC retry must not decrypt again or lose the proof.
        const until = Date.now() + this.t.settleWaitMs;
        this.q.detach({
          label: "wait for public deals",
          kind: "tx",
          run: async () => {
            while (!(await this.view()).dealsPublished) {
              this.requireConsent();
              const left = until - Date.now();
              if (left <= 0) return false;
              await this.sleep(Math.min(left, this.opts.pollMs ?? 3000));
            }
            return true;
          },
          after: (ready) => {
            if (ready) return this.queueSettlement(outcome, proof);
            this.pendingProof = decoded;
            this.settleQueued = false;
            this.ev.emit("settle.pending", { reason: "public deals not published yet; call retrySettlement()" });
          },
        });
      },
    });
  }

  private queueSettlement(outcome?: 0 | 1 | 2, proof?: Hex) {
    const args = async () => {
      if (proof === undefined || outcome === undefined) {
        const m = await this.view();
        if (num(m.phase) !== PHASE.Finalized || !m.dealsPublished) throw new Error("settlement not ready");
        ({ outcome, proof } = await this.decryptOutcome(this.id(), m.outcomeHandle));
      }
      return [this.id(), outcome, proof];
    };
    this.q.enqueue({
      label: "settle",
      kind: "tx",
      run: () => this.tx("settle", "settle", args, { done: (v) => num(v.phase) === PHASE.Settled }),
      after: (rc) => {
        // Queue callbacks are synchronous. Keep the receipt in a separate, retryable read-only job.
        let block: number | undefined = rc.blockNumber;
        this.q.detach({
          label: "verify settlement",
          kind: "tx",
          run: async () => {
            const pinned = block;
            block = undefined; // Refresh the head on retry if this node was behind.
            const v = await this.view(pinned);
            if (num(v.phase) !== PHASE.Settled) throw new Error("settle mined but phase is not Settled in reads yet");
            if (this.cooperative && num(v.outcome) !== outcome) throw new NonRetryable("settlement differs from the verified match result");
            return num(v.outcome) as 0 | 1 | 2;
          },
          after: (verifiedOutcome) => {
            this.ev.emit("settled", { outcome: verifiedOutcome, hash: rc.hash, verified: true });
            this.queueBreakdown();
          },
        });
      },
    });
  }

  private queueBreakdown() {
    if (this.breakdownQueued) return;
    this.breakdownQueued = true;
    this.q.detach({
      label: "discloseBreakdown",
      kind: "tx",
      run: () => this.tx("breakdown", "discloseBreakdown", [this.id()], { done: (m) => m.breakdownDisclosed }),
      after: (rc) => this.startBreakdown(rc.blockNumber),
    });
  }

  private startBreakdown(disclosedAt: number) {
    const me = this.seat;
    let first = true;
    this.detachJob("breakdown", async () => {
      const b = first ? disclosedAt : await this.readBlock();
      first = false;
      const [a, o] = await Promise.all([this.seatView(me, b), this.mode === "bot" ? this.seatView(1, b) : undefined]);
      const rowsH = (s: SeatViewLite) => [s.total, s.vulnPts, s.missionPts, s.bonus, s.paidHitsOn];
      const rows = (s: SeatViewLite, map: Record<string, bigint>): BreakdownRows => ({
        total: Number(val(map, s.total)),
        vulnPts: Number(val(map, s.vulnPts)),
        missionPts: Number(val(map, s.missionPts)),
        bonus: Number(val(map, s.bonus)),
        paidHitsOn: Number(val(map, s.paidHitsOn)),
      });
      if (!o) {
        const mine = await this.relay(() => this.port.userDecrypt(rowsH(a)));
        this.ev.emit("breakdown.ready", { mine: rows(a, mine), bot: null });
        return;
      }
      const cards = [o.firstVulnCard, o.firstMissionCard, o.vulnCard, o.missionCard, o.intrigueCard];
      const [mine, pub] = await this.relay(() => Promise.all([this.port.userDecrypt([...rowsH(a), ...rowsH(o)]), this.port.publicDecrypt(cards)]));
      this.ev.emit("breakdown.ready", {
        mine: rows(a, mine),
        bot: {
          ...rows(o, mine),
          cards: {
            firstVulnerability: catalogRef("vulnerability", Number(val(pub.clearValues, o.firstVulnCard))),
            firstMission: catalogRef("mission", Number(val(pub.clearValues, o.firstMissionCard))),
            vulnerability: catalogRef("vulnerability", Number(val(pub.clearValues, o.vulnCard))),
            mission: catalogRef("mission", Number(val(pub.clearValues, o.missionCard))),
            intrigue: catalogRef("intrigue", Number(val(pub.clearValues, o.intrigueCard))),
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
    if (this.stop.signal.aborted) return this.reject(label, new Cancelled().message);
    if (this.locked) return this.reject(label, "read-only: another tab owns this burner session");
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

  private pads(): PickPads {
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
      if (this.opts.safeStart && raw !== null && s?.v !== RULESET_VERSION) throw Error("invalid journal");
      this.journal = raw;
      if (s && s.v === RULESET_VERSION) return { ...s, hashes: s.hashes ?? {}, picks: s.picks ?? {}, reports: s.reports ?? {} };
    } catch {
      if (this.opts.safeStart) throw new NonRetryable("cannot read saved session");
      // A malformed entry starts a fresh state.
    }
    return { v: RULESET_VERSION, seat: 0, hashes: {}, picks: {}, reports: {} };
  }

  private verifySession() {
    try {
      this.port.verifyAccount?.();
      if (!this.opts.safeStart) return;
      if (!this.opts.store || !this.opts.verifyStart) throw Error();
      if (!Object.keys(this.saved.picks).length) this.opts.verifyStart();
      if (this.journal === undefined || this.store.getItem(this.key) !== this.journal) throw Error();
    } catch {
      throw new NonRetryable("cannot verify saved session");
    }
  }

  private persist(verify = false): boolean {
    if (this.locked) return false; // Only the owner tab writes the persisted match.
    try {
      if (this.opts.safeStart && (this.journal === undefined || this.store.getItem(this.key) !== this.journal)) throw Error();
      const raw = JSON.stringify(this.saved);
      this.store.setItem(this.key, raw);
      if ((verify || this.opts.safeStart) && this.store.getItem(this.key) !== raw) throw Error();
      this.journal = raw;
      return true;
    } catch {
      this.journal = undefined; // A failed save cannot be repaired by overwriting a different attempt.
      return false;
    }
  }

  /** Receipt reconciliation in safe-start mode fails closed when the journal and memory diverge. */
  private save(what: string) {
    if (!this.persist() && this.opts.safeStart) throw new NonRetryable(`cannot save ${what}`);
  }

  private sleep(ms: number) {
    if (this.opts.sleep) return this.opts.sleep(ms);
    const signal = this.stop.signal;
    return new Promise<void>(resolve => {
      if (signal.aborted) return resolve();
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      signal.addEventListener("abort", wake, { once: true });
    });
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
      if (e instanceof Cancelled) throw e;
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
      // R2-3: a hung encryption times out and is dropped, so a retry encrypts again.
      const p = withTimeout(this.port.encrypt8(pads), this.t.relayMs * 2, "encrypt");
      this.encP = p;
      p.catch(() => {
        if (this.encP === p) this.encP = undefined; // allow a later attempt to re-encrypt
      });
    }
    return this.encP;
  }
}
