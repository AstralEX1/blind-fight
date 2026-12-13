// SimulatedChainLedger: wraps any SecretLedger (LocalLedger) and behaves like the chain client of FLOW.md section 7.
// Calls that are transactions (lock, resolve, reportFight) return at once and their RESULT becomes visible after `lat`
// seconds, through events, never through a blocked promise. Reads that really wait on the chain (deal = setup,
// hintsOf, settle) resolve when their job is ready. The UI talks to this class only through SecretLedger + on() + jobs().
// A chain-backed ledger exposes the same on() / jobs() and replaces this class with no UI change.
//
// URL params (see simOptionsFromUrl): ?lat=<seconds> click-to-result latency of one job (default 0),
// ?fail=1 drops the first pick tx once and re-sends it; ?fail=2 also drops the final report and shows relayer retries.
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, ResultLines, SettleOutcome } from './ledger';
import type { Pools } from './pools';
import type { TxProgress } from '../chain/sdk/events';

export type SecretKind = 'vulnerability' | 'mission' | 'intrigue';
export type JobStage = 'queued' | 'sent' | 'mined' | 'scoring' | 'decrypting' | 'done';

export type ChainEvent =
  | { t: 'match.setupSent' }
  | { t: 'match.created' }
  | { t: 'deals.secretReady' }
  | { t: 'deals.publicReady' }
  | { t: 'pick.queued'; kind: LedgerKind; round: number }
  | { t: 'pick.sent'; kind: LedgerKind; round: number }
  | { t: 'pick.mined'; kind: LedgerKind; round: number }
  | { t: 'card.ready'; kind: SecretKind; card: string; round: number }
  | { t: 'card.unavailable'; kind: SecretKind; round: number }
  | { t: 'botStyle.ready'; style: 'aggressive' | 'careful' }
  | { t: 'report.queued' | 'report.sent'; round: number }
  | { t: 'report.mined'; round: number }
  | { t: 'hint.ready'; round: number; hints: FightHint[] }
  | { t: 'tx.retry'; label: string; attempt: number; reason: string }
  | { t: 'decrypt.retry'; label: string; attempt: number; nextIn: number }
  | { t: 'final.sent' }
  | { t: 'final.mined' }
  | { t: 'job.stage'; id: number; label: string; stage: JobStage }
  /** `draw`: the chain decrypted a draw (outcome 0); `winner` is then a placeholder and is not shown. */
  | { t: 'outcome.ready'; winner: Seat; draw?: boolean }
  | { t: 'breakdown.ready'; lines: ResultLines | null }
  | { t: 'breakdown.private'; mine: import('../chain/sdk/events').BreakdownRows }
  | { t: 'breakdown.unavailable' }
  | { t: 'settled'; winner: Seat; draw?: boolean; hash?: string }
  // ---- chain ledger only (the simulated ledger never emits these) ----
  /** The hint handle read as zero although this seat made credited kills: no hint is shown, never a negative one. */
  | { t: 'hint.unavailable'; round: number }
  /** Funding and pad encryption run concurrently, so their completion order can vary. */
  | { t: 'chain.startup'; stage: 'encrypting' | 'funding' | 'funded' | 'encrypted' | 'decrypting' }
  /** The match exists on chain. */
  | { t: 'chain.match'; id: string; contract: string; burner: string }
  /** A transaction of this match (receipt links). */
  | ({ t: 'chain.tx' } & TxProgress)
  /** A blocking failure: no gas (sponsor denied, spend cap, no sponsor), a failed job, or another tab owns the burner. */
  | { t: 'chain.fail'; reason: 'funding' | 'tx' | 'locked'; label: string; error: string }
  /** A retry after chain.fail was accepted. */
  | { t: 'chain.ok' };

export interface ChainJob {
  id: number;
  label: string;
  round: number;
  stage: JobStage;
  /** Seconds (performance clock) the job started. */
  startedAt: number;
  attempt: number;
  readyAt: number;
  done: boolean;
}

export interface SimOptions {
  /** Seconds from click to readable result of one job. */
  lat: number;
  /** 0 none, 1 drop the first pick tx once, 2 also drop the final report. */
  fail: number;
  /** The seat whose secrets this client may read. */
  viewer: Seat;
}

export function simOptionsFromUrl(search: string): SimOptions {
  const q = new URLSearchParams(search);
  const lat = Math.max(0, Number(q.get('lat') ?? 0));
  const fail = Math.max(0, Math.floor(Number(q.get('fail') ?? 0)));
  return { lat: Number.isFinite(lat) ? lat : 0, fail: Number.isFinite(fail) ? fail : 0, viewer: 0 };
}

/** Seconds a dropped tx costs before the SDK re-sends it. */
export const RETRY_S = 2.4;
const nowS = (): number => performance.now() / 1000;

type Listener = (e: ChainEvent) => void;

/** What FlowModel needs from a ledger. SimulatedChainLedger (practice) and ChainLedger (Sepolia, chain/) both fit. */
export interface FlowLedger extends SecretLedger {
  enterCup?(cup: `0x${string}`, season: string, clanId: number): Promise<void>;
  readonly kind: 'simulated' | 'chain';
  readonly txs?: readonly TxProgress[];
  readonly log: { at: number; e: ChainEvent }[];
  on(fn: Listener): () => void;
  jobs(): ChainJob[];
  dispose(): void;
}

export class SimulatedChainLedger implements FlowLedger {
  readonly kind: 'simulated' | 'chain' = 'simulated';
  private listeners = new Set<Listener>();
  private active: ChainJob[] = [];
  private nextId = 1;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private failedPick = false;
  private failedFinal = false;
  private latest = new Map<LedgerKind, number>();
  private readyHints = new Map<string, FightHint[]>();
  private jobReady = new Map<string, Promise<void>>();
  private disposed = false;
  /** Cards of the viewer that are readable now (a missing key = not ready or burned). */
  private visible: SeatSecrets = {};
  readonly log: { at: number; e: ChainEvent }[] = [];

  constructor(private inner: SecretLedger, readonly opts: SimOptions) {}

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  jobs(): ChainJob[] {
    return this.active.map((j) => ({ ...j }));
  }
  dispose(): void {
    this.disposed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.listeners.clear();
    this.active = [];
  }

  private emit(e: ChainEvent): void {
    if (this.disposed) return;
    this.log.push({ at: nowS(), e });
    for (const f of [...this.listeners]) {
      try { f(e); } catch (err) { console.error('chain listener failed', err); }
    }
  }
  private at(sec: number, fn: () => void): void {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.disposed) fn(); }, Math.max(0, sec) * 1000);
    this.timers.add(t);
  }

  /**
   * One pipeline job: sent -> mined -> scoring on encrypted data -> decrypting -> done, spread over `total` seconds.
   * `retryAt` (optional) inserts a dropped-tx retry. Returns a promise that resolves when the job is done.
   */
  private begin(label: string, round: number, total: number, finish: () => void, retry?: { reason: string }): Promise<void> {
    const job: ChainJob = { id: this.nextId++, label, round, stage: 'sent', startedAt: nowS(), attempt: 0, readyAt: nowS() + total, done: false };
    this.active.push(job);
    const stage = (s: JobStage) => { job.stage = s; this.emit({ t: 'job.stage', id: job.id, label, stage: s }); };
    this.emit({ t: 'job.stage', id: job.id, label, stage: 'sent' });
    if (retry) {
      this.at(Math.min(1.0, total * 0.4), () => { job.attempt = 1; stage('sent'); this.emit({ t: 'tx.retry', label, attempt: 1, reason: retry.reason }); });
    }
    this.at(total * 0.4 + 0.001, () => stage('mined'));
    this.at(total * 0.6, () => stage('scoring'));
    this.at(total * 0.85, () => stage('decrypting'));
    return new Promise<void>((resolve) => {
      this.at(total, () => {
        job.done = true;
        job.stage = 'done';
        this.active = this.active.filter((j) => j !== job);
        finish();
        resolve();
      });
    });
  }

  // ---------- setup ----------

  async deal(pools: Pools): Promise<Pools | void> {
    const dealt = await this.inner.deal(pools);
    this.emit({ t: 'match.setupSent' });
    const total = this.opts.lat;
    this.at(total * 0.4, () => this.emit({ t: 'match.created' }));
    await this.begin('setup', 0, total, () => {
      this.emit({ t: 'deals.secretReady' });
      this.emit({ t: 'deals.publicReady' });
    });
    return dealt;
  }

  // ---------- drafts ----------

  async lock(seat: Seat, kind: LedgerKind, slot: number, round = 0): Promise<void> {
    await this.inner.lock(seat, kind, slot, round);
    if (seat === this.opts.viewer) this.emit({ t: 'pick.queued', kind, round });
  }
  async lockBot(seat: Seat, kind: LedgerKind): Promise<void> {
    await this.inner.lockBot(seat, kind);
  }

  async resolve(kind: LedgerKind, round: number): Promise<DraftReveal> {
    const reveal = await this.inner.resolve(kind, round);
    const card = (await this.inner.secretsOf(this.opts.viewer))[kind];
    if (!card) throw new Error(`missing ${kind} for round ${round}`);
    this.latest.set(kind, round);
    let retry: { reason: string } | undefined;
    if (this.opts.fail >= 1 && !this.failedPick) { this.failedPick = true; retry = { reason: 'tx dropped' }; }
    const total = this.opts.lat + (retry ? RETRY_S : 0);
    this.emit({ t: 'pick.sent', kind, round });
    void this.begin(`${kind}`, round, total, async () => {
      this.emit({ t: 'pick.mined', kind, round });
      if (this.latest.get(kind) === round) this.visible[kind] = card;
      this.emit({ t: 'card.ready', kind, card, round });
    }, retry);
    return reveal;
  }

  async secretsOf(seat: Seat): Promise<SeatSecrets> {
    // Owner-only and only what has been opened by now.
    if (seat !== this.opts.viewer) return this.inner.secretsOf(seat);
    return { ...this.visible };
  }

  // ---------- fights ----------

  async reportFight(round: number, records: number[]): Promise<void> {
    await this.inner.reportFight(round, records);
    this.emit({ t: 'report.sent', round });
    const hints = await this.inner.hintsOf(this.opts.viewer, round);
    const key = `${this.opts.viewer}:${round}`;
    this.jobReady.set(key, this.begin('hints', round, this.opts.lat, () => {
      this.readyHints.set(key, hints);
      this.emit({ t: 'report.mined', round });
      this.emit({ t: 'hint.ready', round, hints });
    }));
  }

  async hintsOf(seat: Seat, round: number): Promise<FightHint[]> {
    if (seat !== this.opts.viewer) return this.inner.hintsOf(seat, round);
    const key = `${seat}:${round}`;
    await this.jobReady.get(key);
    return [...(this.readyHints.get(key) ?? [])];
  }

  // ---------- settlement ----------

  async settle(input: SettleInput): Promise<SettleOutcome> {
    const out = await this.inner.settle(input);
    this.emit({ t: 'final.sent' });
    let retry: { reason: string } | undefined;
    if (this.opts.fail >= 2 && !this.failedFinal) { this.failedFinal = true; retry = { reason: 'tx dropped' }; }
    const total = this.opts.lat + (retry ? RETRY_S : 0);
    this.at(total * 0.4, () => this.emit({ t: 'final.mined' }));
    if (this.opts.fail >= 2) {
      this.at(total * 0.8, () => this.emit({ t: 'decrypt.retry', label: 'final', attempt: 1, nextIn: 2 }));
    }
    await this.begin('final', 0, total, () => {
      this.emit({ t: 'outcome.ready', winner: out.winner });
      this.emit({ t: 'breakdown.ready', lines: out.debug ?? null });
    }, retry);
    this.at(1.2 + this.opts.lat * 0.1, () => this.emit({ t: 'settled', winner: out.winner }));
    return out;
  }
}
