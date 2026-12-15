// Browser adapter: only the D5 SDK may submit an encrypted pick. Public modifiers run locally.
import type { Abi, Hex } from 'viem';
import { CARD_BY_ID, dealTable, type CardCategory } from '../sim/carddata';
import { KILL_WIRE } from '../sim/killfacts';
import type { DraftReveal, FightHint, LedgerKind, Seat, SeatSecrets, SettleInput, ResultLines, SettleOutcome } from '../sim/ledger';
import type { Pools } from '../sim/pools';
import { POOL_VERSION } from '../sim/pools';
import type { ChainEvent, ChainJob, FlowLedger, JobStage, SecretKind } from '../sim/sim-chain-ledger';
import type { ChestDraw } from '../loot/fhe';
import { D5_ADDRESS, type ChainConfig } from './config';
import type { SealedDuel } from './sealed-duel';
import { ENCRYPT_WORKER, hintChainAssets, loadChainModules } from './startup-assets';
import { prefundOnVisit, settlePrefund } from './prefund';
import { mirroredFheKey } from './fhe-key';
import { currentStart, finishStart, openStart, startAction, startState, verifySlot, type StartSlot } from './saved-start';
import { NonRetryable } from './sdk/queue';
import type { BlindFightClient, CardRef, ChainPort, EventMap, EventName, JobInfo } from './sdk/sdk';

// Reconcile a missing receipt before an entire round can queue behind it.
// This only starts recovery. The SDK still checks state and nonce before replacing a transaction.
export const browserTimeouts = { receiptMs: 36_000 } as const;

const nowS = (): number => performance.now() / 1000;
const KIND_OF: Record<number, SecretKind> = { 1: 'vulnerability', 2: 'mission', 4: 'vulnerability', 5: 'mission', 6: 'intrigue' };

// A confirmed Cup entry and the next match share a sender. Keep their nonces ordered.
let entering: Promise<void> | null = null;
type PortSession = Promise<{ port: ChainPort; sdk: typeof import('./sdk/sdk'); store: import('./sdk/burner').KeyStore }>;
const ports = new Map<string, PortSession>();
function sessionPort(cfg: ChainConfig, existingOnly: boolean) {
  const key = cfg.address.toLowerCase();
  const cached = ports.get(key);
  if (cached) return cached;
  const session = (async () => {
    const [chain, sdk, burner, abiMod] = await loadChainModules();
    const store = burner.browserStore();
    // The mirrored key is requested on the first encryption only; undefined keeps the SDK's own download.
    const fheKey = () => mirroredFheKey('https://relayer.testnet.zama.org', 11155111, 25_000);
    const port = chain.createRealChain({ contract: cfg.address, abi: abiMod.default as unknown as Abi, rpcUrl: cfg.rpcUrl, storage: store, existingOnly, offloadWorker: ENCRYPT_WORKER, fheKey });
    return { port, sdk, store };
  })().catch((error) => {
    ports.delete(key);
    throw error;
  });
  ports.set(key, session);
  return session;
}

class SessionLocked extends Error {}
const STORAGE = /cannot (save|verify saved)|saved account/i;

// The SDK client is shared by the ledger and the signed-report coordinator.
// Only a bot startup may reuse its slot. A duel requires fresh room consent.
export async function newChainClient(cfg: ChainConfig, cooperativePvp = false, expected?: StartSlot): Promise<BlindFightClient> {
  if (entering) await entering.catch(() => undefined);
  const session = sessionPort(cfg, !!expected || !!currentStart(cfg.address));
  const { port, sdk, store } = await session;
  // Each port holds a single lock result. Never cache a denial or construct
  // a client with a random journal in place of the saved attempt.
  if (port.sessionOwner && !await port.sessionOwner()) {
    const key = cfg.address.toLowerCase();
    if (ports.get(key) === session) ports.delete(key);
    throw new SessionLocked('Session in use');
  }
  if (!port.assertCompatible) throw new Error('SDK does not support D5');
  await port.assertCompatible();
  port.verifyAccount?.();
  const previous = expected ?? currentStart(cfg.address, store);
  const slot = !cooperativePvp ? openStart(cfg.address, port.address, store, previous) : undefined;
  if (slot) startState(slot, store, !!previous); // Never treat a missing journal as a new match.
  const storeKey = slot?.key ?? `${cfg.address}:${crypto.randomUUID()}`;
  return new sdk.BlindFightClient(port, { store, storeKey, cooperativePvp, timeouts: browserTimeouts,
    verifyStart: slot ? () => verifySlot(cfg.address, store, slot) : undefined,
    // End-of-match pipelining stays opt-in (?pipeline) until its last F7 review passes.
    pipeline: new URLSearchParams(globalThis.location?.search).has("pipeline"),
    safeStart: !cooperativePvp, funder: sponsorFunder(cfg.sponsorUrl, cfg.invite), fundingWaitMs: cooperativePvp ? 180_000 : 75_000 });
}

/** Only explicit pre-send denials permit another request. A 200 can also mean pending. */
export function sponsorFunder(url: string | undefined, invite: string | undefined) {
  if (!url) return undefined;
  const endpoint = `${url.replace(/\/+$/, '')}/fund`;
  return async (address: Hex, _needWei: bigint): Promise<{ txHash?: Hex }> => {
    const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, invite: invite ?? '' }) });
    const r = (await res.json().catch(() => null)) as { status?: string; reason?: string; txHash?: Hex } | null;
    if (r?.status === 'denied' && r.reason !== 'pending' && r.reason !== 'unavailable') throw new NonRetryable('sponsor denied');
    if (!res.ok || (r?.status !== 'funded' && r?.status !== 'already-funded')) throw new Error('sponsor unavailable');
    return { txHash: r.txHash && /^0x[0-9a-f]{64}$/i.test(r.txHash) && !/^0x0+$/i.test(r.txHash) ? r.txHash : undefined };
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

/** Game deal index of a catalogue card (the game shows pools as indexes into dealTable). */
function dealIndex(cat: CardCategory, ref: CardRef): number {
  const i = dealTable(cat).findIndex((c) => c.id === ref.id);
  if (i < 0) throw new Error(`card ${ref.id} (${cat}) is not in the game's card table`);
  return i;
}

/** SDK job label -> the flow chip's job label (view.ts JOB_TXT). */
function jobLabel(l: string): string {
  if (l === 'createBotMatch' || l === 'secret deals' || l === 'public deals' || l === 'session') return 'setup';
  if (/^draft r[14]$|vulnerability card/.test(l)) return 'vulnerability';
  if (/^draft r[25]$|mission reveal/.test(l)) return 'mission';
  if (/^draft r6$|intrigue/.test(l)) return 'intrigue';
  if (/^report r\d$|^hint$/.test(l)) return 'hints';
  if (/finalize|settle|outcome|breakdown|discloseBreakdown/i.test(l)) return 'final';
  return l;
}

/** The part of BlindFightClient this ledger drives (tests pass a fake through ChainLedgerOptions.client). */
export type LedgerClient = Pick<BlindFightClient, 'address' | 'onAny' | 'prewarm' | 'createMatch' | 'submitPick' | 'submitReport' | 'finalize' | 'retry' | 'retrySettlement' | 'jobs'> & Partial<Pick<BlindFightClient, 'on' | 'chestDraw' | 'cancelPending' | 'matchId' | 'resume' | 'pendingStart' | 'grantHash' | 'checkStart' | 'waitForRegistration'>>;

export interface ChainLedgerOptions {
  /** Test seam: build the client without the SDK modules (default: a BlindFightClient over the page's burner port). */
  client?: () => Promise<LedgerClient>;
  duel?: SealedDuel;
}

export class ChainLedger implements FlowLedger {
  readonly kind = 'chain' as const;
  readonly log: { at: number; e: ChainEvent }[] = [];
  /** Match id on chain (after match.created). */
  matchId: string | null = null;
  burner: string | null = null;
  get contract(): string { return this.cfg.address; }
  private get portP() { return ports.get(this.contract.toLowerCase()); }
  legacyRecovery = false;
  /** Transactions of this match in send order, for receipt links. */
  readonly txs: EventMap['tx.progress'][] = [];

  // Derived cosmetic indices stay out of ChainEvent and the public match log.
  get chestDraw(): ChestDraw | undefined { return this.client?.chestDraw; }
  private client: LedgerClient | null = null;
  private privateHit?: (draw: ChestDraw) => void;
  onPrivateHit(fn: (draw: ChestDraw) => void): () => void {
    this.privateHit = fn;
    return () => { if (this.privateHit === fn) this.privateHit = undefined; };
  }

  private clientP!: Promise<LedgerClient>;
  started = false;
  private listeners = new Set<(e: ChainEvent) => void>();
  private offAny: (() => void) | null = null;
  private disposed = false;
  private seen = new Map<string, number>();
  private secret = deferred<EventMap['deals.secretReady']>();
  private pub = deferred<EventMap['deals.publicReady']>();
  private visible: SeatSecrets = {};
  private words = new Map<number, number[]>();
  private latest = new Map<LedgerKind, number>();
  private outcome = deferred<{ winner: Seat; draw: boolean }>();
  private failed = new Set<string>();
  private retryOpen: 'preflight' | 'locked' | null = null;
  private fundingPrompt = false;
  private settlementPending = false;
  private verified = false;
  private disclosed = false;
  private wins: [number, number] = [0, 0];
  private lastWinner: Seat = 0;

  private slot?: StartSlot;
  private checking = false;
  private continuation = false;
  private storageFault = false;
  get grantHash() { return this.client?.grantHash; }
  get checkOnly(): boolean {
    // Once play has begun, retrying jobs (including public deals) is write-capable.
    return !this.opts.duel && !this.matchId && !this.continuation &&
      (!!this.client?.pendingStart || (!this.client && !!this.slot));
  }
  async savedAction(): Promise<{ action: 'resume' | 'check'; legacy?: StartSlot } | undefined> {
    const action = this.slot && await startAction(this.slot);
    if (action) return { action };
    if (!D5_ADDRESS || this.opts.client || this.contract.toLowerCase() === D5_ADDRESS.toLowerCase()) return;
    const legacy = currentStart(D5_ADDRESS);
    if (!legacy) return;
    const oldAction = await startAction(legacy);
    if (oldAction) return { action: oldAction, legacy };
  }

  /** Only the separate D5 button selects this slot. PLAY and new rooms stay on the current deployment. */
  selectLegacyStart(slot: StartSlot): void {
    if (!D5_ADDRESS || this.started || this.checking || this.opts.client || this.disposed) return;
    this.cfg = { ...this.cfg, address: D5_ADDRESS };
    this.slot = slot; // openStart rechecks the exact key and account before use.
    this.legacyRecovery = true;
  }

  constructor(private cfg: ChainConfig, private opts: ChainLedgerOptions = {}) {
    if (opts.duel && !opts.client) throw new Error('Duel requires a paired client');
    if (!opts.client) {
      this.slot = currentStart(cfg.address);
      hintChainAssets();
      // FAST-START: the title may ask the sponsor for gas before PLAY. Never with a saved start (its journal owns funding).
      prefundOnVisit(cfg);
    }
  }

  /** Only a deliberate Play or Rematch starts a session or sends a transaction. The title may prefund (prefund.ts). */
  activate(): void {
    if (this.started || this.disposed || this.checking) return;
    this.started = true;
    this.storageFault = false; // Play rebuilds the client from the saved journal.
    if (this.client) {
      // An inspection on the title does not own a gameplay queue.
      this.retryOpen = null;
      this.continuation = false;
      this.offAny?.();
      this.client = null;
      this.emit({ t: 'chain.ok' });
    }
    this.openSession();
  }

  async proveDuelSeat(challenge: string): Promise<Hex> {
    if (!this.portP || !this.opts.duel || !/^0x[0-9a-f]{64}$/i.test(challenge)) throw new Error('Missing duel');
    const { port } = await this.portP;
    if (this.disposed || port.address !== this.burner || !port.proveDuelSeat) throw new Error('Duel account mismatch');
    return port.proveDuelSeat(challenge as Hex);
  }

  async prepareDuel(): Promise<void> {
    if (!this.opts.duel || this.disposed) throw new Error('Missing duel');
    this.activate();
    await this.clientP;
  }

  private openSession(): void {
    this.clientP = this.start();
    this.clientP.catch(error => {
      if (error instanceof SessionLocked) return this.locked();
      if (!this.client) this.retryOpen = 'preflight';
      this.emit({ t: 'chain.fail', reason: 'tx', label: 'session',
        error: this.slot ? 'Cannot verify the saved session. Keep this tab open and check again.' : 'Cannot verify Blind Fight v5 on Sepolia. Check the connection or deployment. No match was sent.' });
    });
  }

  private locked(): void {
    if (this.retryOpen === 'locked') return;
    this.retryOpen = 'locked';
    this.emit({ t: 'chain.fail', reason: 'locked', label: 'session', error: 'Another tab owns this session.' });
  }

  private async start(): Promise<LedgerClient> {
    // FAST-START: stop a pending visit prefund and let a running one finish, so only one request asks for gas.
    if (!this.opts.client) await settlePrefund();
    const client = this.opts.client ? await this.opts.client() : await newChainClient(this.cfg, false, this.slot);
    if (!this.opts.client) this.slot ??= currentStart(this.cfg.address);
    if (this.opts.duel && !Object.is(this.opts.duel.client, client)) throw new Error('Duel client mismatch');
    if (this.disposed) throw new Error('disposed');
    this.client = client;
    this.burner = client.address;
    this.offAny = client.onAny((name, p) => this.onSdk(name, p));
    this.emit({ t: 'chain.startup', stage: 'encrypting' });
    // The SDK owns detached decrypt jobs, including the last hint. Its private
    // signal can finish after Play Again, without keeping the old UI subscribed.
    // Each match owns its SDK. No global subscription or polling survives it.
    const stop = client.on?.('hint.ready', ({ bits }) => {
      if (!this.privateHit || this.client !== client) return;
      const draw = client.chestDraw;
      // The SDK filters these bits to this seat's credited kills only.
      if (!draw || !bits.some(Boolean)) return;
      const notify = this.privateHit;
      this.privateHit = undefined;
      stop?.();
      notify(draw);
    });
    if (!this.opts.duel && client.matchId && client.resume) client.resume();
    else {
      client.prewarm();
      if (!this.opts.duel) client.createMatch();
    }
    return client;
  }

  // ---------- FlowLedger plumbing ----------

  on(fn: (e: ChainEvent) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  jobs(): ChainJob[] {
    const list: JobInfo[] = this.client?.jobs() ?? [];
    const out: ChainJob[] = [];
    for (const j of list) {
      if (j.status === 'done' || j.status === 'failed') continue;
      if (!this.seen.has(j.id)) this.seen.set(j.id, nowS());
      const stage: JobStage = j.kind === 'decrypt' ? 'decrypting' : 'queued';
      out.push({ id: Number(j.id.replace(/\D/g, '')) || 0, label: jobLabel(j.label), round: j.round ?? 0, stage, startedAt: this.seen.get(j.id)!, attempt: Math.max(0, j.attempts - 1), readyAt: 0, done: false });
    }
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.opts.duel) this.client?.cancelPending?.();
    this.opts.duel?.dispose();
    this.offAny?.();
    this.listeners.clear();
  }

  /** Title and paused startup share one read-only path. No Play, resume or queue retry here. */
  check(): boolean {
    if (this.disposed || this.checking || !this.checkOnly) return false;
    if (this.started && !this.failed.size && !this.retryOpen) return false;
    this.checking = true;
    this.fundingPrompt = false;
    if (this.started) this.emit({ t: 'chain.ok' });
    else this.emit({ t: 'chain.fail', reason: 'tx', label: 'checking', error: 'Reading the saved attempt…' });
    void this.inspectStart();
    return true;
  }

  private async inspectStart(): Promise<void> {
    try {
      if (!this.client) {
        if (!this.slot) throw Error('No saved session');
        // A paused Play still needs a fresh queue after explicit continuation.
        this.retryOpen = this.started ? 'preflight' : null;
        const client = await newChainClient(this.cfg, false, this.slot);
        if (this.disposed) return;
        if (!client.pendingStart) throw Error('No saved attempt');
        this.client = client;
        this.offAny = client.onAny((name, p) => this.onSdk(name, p));
      }
      if (!this.client.checkStart || !this.client.pendingStart) throw Error('Cannot verify saved attempt');
      await this.client.checkStart();
      this.continuation = true;
      this.emit({ t: 'chain.fail', reason: 'tx', label: this.client.matchId ? 'resume-ready' : 'continue',
        error: this.client.matchId ? 'Match found. Resume to open your cards.' : 'Test gas is available. Continue to create your match.' });
    } catch (error) {
      if (error instanceof SessionLocked) return this.locked();
      if (this.fundingPrompt) return;
      if (error instanceof NonRetryable && STORAGE.test(error.message)) return this.storageFailed();
      if (error instanceof NonRetryable && this.showRevert(error.message)) return;
      this.emit({ t: 'chain.fail', reason: 'tx', label: 'session',
        error: 'Could not confirm the saved attempt. Check your connection and browser storage.' });
    } finally {
      this.checking = false;
    }
  }

  /** Memory and the saved journal may differ. Only a reload may continue; never offer Retry. */
  private storageFailed(reason: 'tx' | 'funding' = 'tx'): void {
    this.storageFault = true;
    this.continuation = false;
    this.emit({ t: 'chain.fail', reason, label: 'storage', error: 'Cannot verify browser storage. Restore storage and reload, or use Practice.' });
  }

  /** A setup revert permits retrying setup, not replacing an unresolved sponsor request. */
  private showRevert(error: string): boolean {
    if (this.opts.duel || this.matchId) return false;
    const last = this.txs.at(-1);
    const setup = error === 'setup reverted' && last?.operation === 'createBotMatch' && last.status === 'failed';
    const sponsor = error === 'sponsor transfer reverted' && !this.client?.pendingStart;
    if (!setup && !sponsor) return false;
    this.continuation = true;
    this.emit({ t: 'chain.fail', reason: sponsor ? 'funding' : 'tx', label: sponsor ? 'sponsor-reverted' : 'setup',
      error: sponsor ? 'The sponsor transfer reverted. No match was sent.' : 'Sepolia reverted the setup transaction. Retry to start a new match.' });
    return true;
  }

  /** Only an explicitly disclosed Retry or Continue may restart the job queue. */
  retry(): boolean {
    if (this.disposed || this.checking || this.storageFault) return false;
    if (this.checkOnly) return this.check();
    this.continuation = false;
    // A recovered receipt needs a fresh resume queue, not a retry of the old setup job.
    if (!this.matchId && (this.retryOpen || (this.client?.matchId && this.failed.size))) {
      this.failed.clear();
      this.retryOpen = null;
      this.offAny?.();
      this.offAny = null;
      this.client = null;
      this.emit({ t: 'chain.ok' });
      this.openSession();
      return true;
    }
    const c = this.client;
    if (!c) return false;
    let any = false;
    for (const id of [...this.failed]) { if (c.retry(id)) { any = true; this.failed.delete(id); } }
    if (this.settlementPending) {
      this.settlementPending = false;
      c.retrySettlement();
      any = true;
    }
    if (any) {
      this.fundingPrompt = false;
      this.emit({ t: 'chain.ok' });
    }
    return any;
  }

  private emit(e: ChainEvent): void {
    if (this.disposed) return;
    this.log.push({ at: nowS(), e });
    for (const f of [...this.listeners]) { try { f(e); } catch (err) { console.error('chain listener failed', err); } }
  }

  private tx(update: EventMap['tx.progress']): void {
    const { hash, operation, round, status, block } = update;
    if (!/^0x[0-9a-f]{64}$/i.test(hash) || /^0x0+$/.test(hash)) return;
    const index = this.txs.findIndex(t => t.hash.toLowerCase() === hash.toLowerCase());
    const prev = this.txs[index];
    if (prev && (prev.status === 'confirmed' || prev.status === 'failed' || prev.status === status || status === 'submitted')) return;
    const base = { hash: prev?.hash ?? hash, operation, round };
    let row: EventMap['tx.progress'];
    if (status === 'confirmed' || status === 'failed') {
      if (!Number.isSafeInteger(block) || block <= 0) return;
      row = { ...base, status, block };
    } else row = { ...base, status };
    if (index < 0) this.txs.push(row);
    else this.txs[index] = row;
    this.emit({ t: 'chain.tx', ...row });
  }

  // ---------- SDK events -> flow events ----------

  // The SDK works in contract seat order. FlowModel always renders the local player first.
  private localWinner(outcome: number): Seat {
    if (!outcome) return this.lastWinner;
    return outcome === (this.opts.duel?.seat ?? 0) + 1 ? 0 : 1;
  }

  private onSdk<K extends EventName>(name: K, payload: EventMap[K]): void {
    const p = payload as never as Record<string, unknown>;
    switch (name) {
      case 'tx.progress': this.tx(payload as EventMap['tx.progress']); break;
      case 'pads.encrypted': this.emit({ t: 'chain.startup', stage: 'encrypted' }); break;
      case 'funding.requested': this.emit({ t: 'chain.startup', stage: 'funding' }); break;
      case 'session.ready': {
        if ((payload as EventMap['session.ready']).funded) this.emit({ t: 'chain.startup', stage: 'funded' });
        break;
      }
      case 'match.setupSent': this.emit({ t: 'match.setupSent' }); break;
      case 'match.resumed':
      case 'match.created': {
        this.matchId = String(p.matchId);

        this.emit({ t: 'match.created' });
        this.emit({ t: 'chain.startup', stage: 'decrypting' });
        this.emit({ t: 'chain.match', id: this.matchId, contract: this.contract, burner: this.burner ?? '' });
        break;
      }
      case 'deals.secretReady': this.secret.resolve(payload as EventMap['deals.secretReady']); this.dealsReady(); break;
      case 'deals.publicReady': this.pub.resolve(payload as EventMap['deals.publicReady']); this.dealsReady(); break;
      case 'pick.sent': { const r = p.round as number; if (KIND_OF[r]) this.emit({ t: 'pick.sent', kind: KIND_OF[r], round: r }); break; }
      case 'pick.mined': { const r = p.round as number; if (KIND_OF[r]) { this.emit({ t: 'pick.mined', kind: KIND_OF[r], round: r }); this.emit({ t: 'job.stage', id: r, label: KIND_OF[r], stage: 'done' }); } break; }
      case 'card.ready': this.onCard(payload as EventMap['card.ready']); break;
      case 'botStyle.ready': {
        const s = (payload as EventMap['botStyle.ready']).style;
        if (s === 'aggressive' || s === 'careful') this.emit({ t: 'botStyle.ready', style: s });
        break;
      }
      case 'report.sent': this.emit({ t: 'report.sent', round: p.round as number }); break;
      case 'report.mined': this.emit({ t: 'report.mined', round: p.round as number }); this.emit({ t: 'job.stage', id: 100 + (p.round as number), label: 'hints', stage: 'done' }); break;
      case 'hint.ready': this.onHint(payload as EventMap['hint.ready']); break;
      case 'hint.unavailable': {
        const r = (payload as EventMap['hint.unavailable']).round;
        this.emit({ t: 'hint.unavailable', round: r });
        break;
      }
      case 'tx.retry': this.emit({ t: 'tx.retry', label: jobLabel(String(p.label)), attempt: p.attempt as number, reason: 'Awaiting network confirmation' }); break;
      case 'decrypt.retry': this.emit({ t: 'decrypt.retry', label: jobLabel(String(p.label)), attempt: p.attempt as number, nextIn: p.nextInSec as number }); break;
      case 'final.sent': this.emit({ t: 'final.sent' }); break;
      case 'final.mined': this.emit({ t: 'final.mined' }); this.emit({ t: 'job.stage', id: 999, label: 'final', stage: 'scoring' }); break;
      case 'outcome.ready': {
        const o = payload as EventMap['outcome.ready'];
        const draw = o.outcome === 0;
        // A draw has no winner seat; the placeholder is the round-6 winner and FlowModel shows DRAW, not this seat.
        const winner: Seat = this.localWinner(o.outcome);
        this.emit({ t: 'job.stage', id: 999, label: 'final', stage: 'decrypting' });
        this.emit({ t: 'outcome.ready', winner, draw });
        break;
      }
      case 'settle.pending': {
        if (this.verified || this.settlementPending) break;
        this.settlementPending = true;
        this.emit({ t: 'chain.fail', reason: 'tx', label: 'result', error: 'The public deal is not confirmed yet. Retry to check this match again.' });
        break;
      }
      case 'settled': {
        const s = payload as EventMap['settled'];

        this.emit({ t: 'job.stage', id: 999, label: 'final', stage: 'done' });
        if (!s.verified) break;
        this.verified = true;
        if (this.settlementPending && !this.failed.size) this.emit({ t: 'chain.ok' });
        this.settlementPending = false;
        const winner: Seat = this.localWinner(s.outcome);
        const hash = /^0x[0-9a-f]{64}$/i.test(s.hash) && !/^0x0+$/.test(s.hash) ? s.hash : undefined;
        this.emit({ t: 'settled', winner, draw: s.outcome === 0, hash });
        this.outcome.resolve({ winner, draw: s.outcome === 0 });
        break;
      }
      case 'breakdown.ready': {
        const result = payload as EventMap['breakdown.ready'];
        if (this.opts.duel) {
          this.disclosed = true;
          this.emit({ t: 'breakdown.private', mine: result.mine });
        }
        else this.emit({ t: 'breakdown.ready', lines: this.lines(result) });
        break;
      }
      case 'funding.needed': {
        this.fundingPrompt = true;
        this.emit({ t: 'chain.fail', reason: 'funding', label: 'setup', error: 'This session has insufficient Sepolia ETH.' });
        break;
      }
      case 'session.locked': this.locked(); break;
      case 'tx.failed': {
        const f = payload as EventMap['tx.failed'];
        // The SDK can resolve the lock before onAny attaches. It then rejects both commands.
        if (!this.matchId && /another tab owns this burner session/i.test(f.error)) {
          this.locked();
          break;
        }
        // Detached reads are optional. Settlement, deal verification and all writes stay blocking.
        if (f.kind === 'decrypt' && f.label === 'hint') {
          const round = this.client?.jobs().find(j => j.id === f.jobId)?.round;
          if (round) this.emit({ t: 'hint.unavailable', round });
          break;
        }
        if (f.kind === 'decrypt' && f.label === 'session') break;
        if (f.kind === 'decrypt' && /^(vulnerability|mission|intrigue) card$/.test(f.label)) {
          const round = this.client?.jobs().find(j => j.id === f.jobId)?.round;
          const kind = round && KIND_OF[round];
          if (round && kind && this.latest.get(kind) === round && !this.visible[kind]) {
            this.emit({ t: 'card.unavailable', kind, round });
          }
          break;
        }
        if (this.verified && (f.label === 'breakdown' || f.label === 'discloseBreakdown')) {
          this.emit({ t: 'breakdown.unavailable' });
          break;
        }
        if (f.jobId !== null) this.failed.add(f.jobId);
        if (this.showRevert(f.error)) break;
        const storage = STORAGE.test(f.error);
        const funding = /sponsor|usable|funder|insufficient funds/i.test(f.error);
        if (storage && !this.matchId) {
          this.storageFailed(funding ? 'funding' : 'tx');
          break;
        }
        // Deduplicate funding.needed only within this attempt. A second denial needs its own Retry.
        if (!(funding && this.fundingPrompt)) {
          this.emit({ t: 'chain.fail', reason: funding ? 'funding' : 'tx', label: storage ? 'storage' : jobLabel(f.label),
            error: storage ? 'Cannot verify browser storage. Restore storage and reload, or use Practice.' :
              funding ? 'Gas funding was not confirmed.' : 'Unable to confirm this step.' });
        }
        break;
      }
      default: break;
    }
  }

  // FAST-START: the first two drafts are private, so the match opens on the secret deal alone.
  // The public deal (upgrade and curse hands, bonus order) is applied when it lands; flow.draft waits for it.
  // Rooms (sealed duels) keep the old joint readiness: both seats must see the same draft timing.
  private dealsReady(): void {
    void (this.opts.duel ? Promise.all([this.secret.promise, this.pub.promise]) : this.secret.promise).then(() => {
      if (this.log.some((l) => l.e.t === 'deals.secretReady')) return;
      this.emit({ t: 'deals.secretReady' });
    });
    void Promise.all([this.secret.promise, this.publicHands()]).then(() => {
      if (this.log.some((l) => l.e.t === 'deals.publicReady')) return;
      this.emit({ t: 'deals.publicReady' });
      this.emit({ t: 'job.stage', id: 0, label: 'setup', stage: 'done' });
    }, () => {
      // A card the game does not know: never report the deal as ready. Reload or Practice are the only ways on.
      if (this.cardFault) return;
      this.cardFault = true;
      this.emit({ t: 'chain.fail', reason: 'tx', label: 'session',
        error: 'The contract and the game use different cards. Reload the page, or use Practice.' });
    });
  }

  private cardFault = false;
  private checkedPublic?: Promise<{ seed: number; upgrade: number[][]; curse: number[] }>;
  /** The public deal mapped to game card indexes. Rejects if a card is not in the game's table. */
  private publicHands() {
    this.checkedPublic ??= this.pub.promise.then((p) => ({
      seed: p.seed,
      upgrade: [p.upgrade3.map((c) => dealIndex('upgrade', c)), p.upgrade5.map((c) => dealIndex('upgrade', c))],
      curse: p.curse.map((c) => dealIndex('curse', c)),
    }));
    return this.checkedPublic;
  }

  private publicApplied = false;
  private publicDeal?: Promise<void>;
  /** Null when the public hands are in the dealt pools; else a promise that settles when they are. */
  publicPending(): Promise<void> | null {
    if (this.publicApplied) return null;
    return this.publicDeal ?? this.pub.promise.then(() => undefined);
  }

  private onCard(c: EventMap['card.ready']): void {
    const kind = KIND_OF[c.round];
    const id = c.card.id;
    if (!kind || kind !== c.category || CARD_BY_ID[id]?.category !== kind) {
      this.emit({ t: 'chain.fail', reason: 'tx', label: 'card check', error: 'The contract and game use different cards.' });
      return;
    }
    if (this.latest.get(kind) === c.round) this.visible[kind] = id;
    this.emit({ t: 'card.ready', kind, card: id, round: c.round });
  }

  /** SDK bits are one per own credited kill in kill order; FightHint.kill is the index in the reported word list. */
  private onHint(h: EventMap['hint.ready']): void {
    const words = this.words.get(h.round);
    const unavailable = () => this.emit({ t: 'hint.unavailable', round: h.round });
    if (!words || !Array.isArray(h.bits)) return unavailable();
    const hints: FightHint[] = [];
    let k = 0;
    words.forEach((w, i) => {
      const killer = (w >> KILL_WIRE.killerShift) & 1;
      const selfOut = (w & KILL_WIRE.selfOut) !== 0;
      if (killer === 0 && !selfOut) hints.push({ kill: i, role: 'killer', vulnHit: h.bits[k++] });
    });
    if (k !== h.bits.length || hints.some(v => typeof v.vulnHit !== 'boolean' ||
        (v.vulnHit && !(words[v.kill] & KILL_WIRE.facts)))) return unavailable();
    this.emit({ t: 'hint.ready', round: h.round, hints });
  }

  private lines(b: EventMap['breakdown.ready']): ResultLines | null {
    if (!b.bot) return null;
    const me = b.mine, bot = b.bot;
    const round = (r: typeof me) => r.total - r.vulnPts - r.missionPts - r.bonus;
    return {
      total: [me.total, bot.total],
      roundPts: [round(me), round(bot)],
      vuln: [me.vulnPts, bot.vulnPts],
      mission: [me.missionPts, bot.missionPts],
      bonus: [me.bonus, bot.bonus],
      // paidHitsOn of a seat = paid hits on that seat's Vulnerability (scored by the other seat).
      hitsOn: [me.paidHitsOn, bot.paidHitsOn],
    };
  }

  async enterCup(cup: Hex, season: string, clanId: number): Promise<void> {
    if (this.disposed || entering || !this.portP || !this.verified || !this.disclosed || !this.matchId ||
        !this.opts.duel || this.opts.duel.client.mode !== 'pvp' || this.opts.duel.client.matchId !== this.matchId) {
      throw new Error('A settled duel with your disclosed score is required');
    }
    const { port } = await this.portP;
    if (this.disposed || entering || !port.enterMissionCup || port.address !== this.burner) throw new Error('Game account unavailable');
    entering = port.enterMissionCup({ matchId: this.matchId, cup, season, clanId });
    try { await entering; } finally { entering = null; }
  }

  // ---------- SecretLedger ----------

  async deal(_pools: Pools): Promise<Pools> {
    const s = await this.secret.promise;
    // A room keeps the joint readiness and, as before FAST-START, fails the deal on an unknown card.
    if (this.opts.duel) await this.publicHands();
    // Public hands stay empty until the public deal lands. Nothing reads them before the first public draft.
    const dealt: Pools = {
      version: POOL_VERSION,
      seed: 0,
      vulnerability: s.vuln.map((c) => dealIndex('vulnerability', c)),
      vulnerability2: s.vuln2.map((c) => dealIndex('vulnerability', c)),
      mission: { shown: s.mission.map((c) => dealIndex('mission', c)) },
      mission2: s.mission2.map((c) => dealIndex('mission', c)),
      upgrade: [[], []],
      curse: [],
      intrigue: s.intrigue.map((c) => dealIndex('intrigue', c)),
    };
    this.publicDeal = this.publicHands().then((p) => {
      dealt.seed = p.seed;
      dealt.upgrade = p.upgrade;
      dealt.curse = p.curse;
      this.publicApplied = true;
    }, () => new Promise<void>(() => undefined)); // Keep the public draft closed. dealsReady shows the failure.
    if (this.opts.duel) await this.publicDeal;
    return dealt;
  }

  async lock(seat: Seat, kind: LedgerKind, slot: number, round?: number): Promise<void> {
    if (seat !== 0) return;
    if (!round || KIND_OF[round] !== kind || !Number.isInteger(slot) || slot < 0 || slot >= (kind === 'vulnerability' ? 3 : 4)) throw new Error('invalid private pick');
    const c = await this.clientP;
    this.latest.set(kind, round);
    delete this.visible[kind];
    this.emit({ t: 'pick.queued', kind, round });
    c.submitPick(round, slot);
    if (this.slot) finishStart(this.cfg.address, this.slot);
  }

  async lockBot(): Promise<void> { /* the contract draws the independent bot choices */ }
  async resolve(kind: LedgerKind): Promise<DraftReveal> { return { kind }; }

  async secretsOf(seat: Seat): Promise<SeatSecrets> {
    return seat === 0 ? { ...this.visible } : {};
  }

  private registration?: Promise<boolean>;
  waitForRegistration(done: Promise<boolean>): void {
    this.registration = done;
    this.client?.waitForRegistration?.(done);
  }

  async reportFight(round: number, records: number[], winner?: Seat): Promise<void> {
    const c = await this.clientP;
    if (this.registration) await this.registration; // A failed registration resolves false and play continues unranked.
    const w: Seat = winner ?? 0;
    this.wins[w]++;
    this.lastWinner = w;
    // The contract accepts at most MAX_KILLS words; the first ones are kept (same rule as the PvP room server).
    const words = records.slice(0, KILL_WIRE.maxKills);
    if (records.length > words.length) console.warn(`round ${round}: ${records.length} kill words, cut to ${words.length}`);
    this.words.set(round, words);
    if (this.opts.duel) this.opts.duel.book(round, w, words);
    else c.submitReport(round, w, words);
    this.emit({ t: 'report.queued', round });
  }

  /** Never blocks the match: the hint decrypt takes seconds, so hints reach FlowModel as 'hint.ready' events. */
  async hintsOf(_seat: Seat, _round: number): Promise<FightHint[]> {
    return [];
  }

  async settle(input: SettleInput): Promise<SettleOutcome> {
    const c = await this.clientP;
    this.lastWinner = input.lastRoundWinner;
    if (this.opts.duel) this.opts.duel.finish();
    else c.finalize();
    const o = await this.outcome.promise;
    return { winner: o.winner };
  }
}
