// Client side of a PvP match, transport-free: lobby state, draft relay, battle prediction, report check and signing.
// The browser wraps it with a WebSocket (net/client.ts); the latency harness drives the same class over
// simulated links, so the numbers in PROOF.md come from this exact code.
import { DT } from '../sim/constants';
import type { PlayerInput, SimEvent } from '../sim/world';
import { step } from '../sim/world';
import { battlePoints, makeBattleWorld } from '../sim/fight-runner';
import { packRecord, unpackRecord, type KillRecord } from '../sim/killfacts';
import { BATTLES_TO_WIN_ROUND, ROUNDS } from '../sim/match';
import { mapOf } from './pvp';
import { secretKey } from './pvp-ledger';
import { Predictor } from './predictor';
import { INPUT_BATCH, SIM_REV, isWireInput, unpackInput } from './protocol';
import type { ClientMsg, DraftCat, Score, SeatInfo, ServerMsg, WireInput } from './protocol';
import { buildReport, MAX_KILLS, roundReport, sameReport, type FightReport } from './report';
import { boundIds, signReport, validDuelChallenge } from './sign';
import { crateStartOf, type WorldSnap } from './snapshot';
import { mergeSnap } from './delta';
import type { Stats } from '../sim/constants';
import type { MapData } from '../sim/map';

/** Event kinds caused by the local player that the client shows from its own prediction (instant feedback). */
const LOCAL_KINDS = new Set(['shot', 'throw', 'jump', 'land', 'reload', 'block']);
// A tentative touch is visual only. It never enters the confirmed event stream.
function predictsContact(events: SimEvent[], you: 0 | 1): boolean {
  return events.some(e => (e.t === 'hit' || e.t === 'punchHit') && e.by === you && e.p !== you);
}
const validAddress = (x: unknown): x is string =>
  typeof x === 'string' && /^0x[\da-f]{40}$/i.test(x) && !/^0x0{40}$/i.test(x);
const validId = (id: string) => typeof id === 'string' && /^[1-9]\d{0,77}$/.test(id) && BigInt(id) < 1n << 256n;
const validRound = (n: number) => Number.isInteger(n) && n >= 1 && n <= ROUNDS;
const validSignature = (v: unknown): v is string => typeof v === 'string' && /^0x[\da-fA-F]{128}1[bBcC]$/.test(v);
const validWords = (r: FightReport) => Array.isArray(r?.kills) && r.kills.every(Number.isInteger);

export type SessionPhase = 'idle' | 'lobby' | 'draft' | 'intro' | 'fight' | 'ending' | 'done' | 'over' | 'error';

export interface FightInfo { introS: number; n: number; round: number; worldId: string; map: MapData; seed: number; stats: [Stats, Stats]; cards: [string[], string[]]; newWorld: boolean; worldN: number }
export interface BattleEnd { n: number; round: number; winner: 0 | 1; points: [number, number]; timeout: boolean; records: KillRecord[]; score: Score }

interface ReplayJob { rep: FightReport; fight: FightInfo; log: [WireInput[], WireInput[]]; k: number; w: ReturnType<typeof makeBattleWorld>; crate0: Uint8Array; sent: Set<string>; from: number; points: [number, number] }
/** Provenance key of a wire input: everything except the jump edge (the server clears it on a held repeat and ORs
 *  it into a merged double step). */
const provKey = (w: WireInput): string => `${w[0]},${w[1] & ~2},${w[2]}`;

export interface SessionHooks {
  cups?(award: Extract<ServerMsg, { t: 'cups' }>): void;
  lobby?(code: string, seat: 0 | 1, seats: [SeatInfo | null, SeatInfo | null], sealed?: string): void;
  /** A new match starts (also resent on resume). */
  match?(key: string, seed: number, matchN: number): void;
  draft?(round: number, category: DraftCat, shown: string[], deadlineS: number): void;
  locked?(round: number, seats: [boolean, boolean]): void;
  drafted?(round: number, picks: [number | null, number | null] | null): void;
  fight?(f: FightInfo, score: Score, resume: boolean): void;
  end?(e: BattleEnd, report: FightReport): void;
  round?(round: number, winner: 0 | 1, wins: [number, number]): void;
  done?(wins: [number, number]): void;
  over?(winner: 0 | 1, score: Score, reason: 'forfeit'): void;
  peer?(seat: 0 | 1, online: boolean, graceS: number): void;
  rematch?(seats: [boolean, boolean]): void;
  /** Settlement exchange: the other seat's reveal and its commitments. */
  reveal?(m: Extract<ServerMsg, { t: 'reveal' }>): void;
  verified?(n: number, ok: boolean): void;
  /** Sealed only. All constituent battles and the round result have been checked locally. */
  verifiedReport?(report: FightReport): void;
  signed?(n: number, sigs: [string | null, string | null]): void;
  /** The host announced a match id. D5 uses the coordinator, regular matches use confirmBinding. */
  bound?(id: bigint): void;
  error?(code: string, text: string): void;
}

export class NetSession {
  phase: SessionPhase = 'idle';
  code = '';
  token = '';
  you: 0 | 1 = 0;
  seats: [SeatInfo | null, SeatInfo | null] = [null, null];
  private pairing?: number;
  fight: FightInfo | null = null;
  pred: Predictor | null = null;
  score: Score = { rounds: [0, 0], battle: [0, 0] };
  matchKey = '';
  /** The first lobby pins the mode for a guest. Hosts and queues already know the requested mode. */
  sealed?: string;
  duelChallenge?: string;
  private expectSealed?: boolean;
  private consent?: string;
  private requestedId?: string;
  private dealSeed?: number;
  /** Whether each locally submitted round has also been relayed with both signatures. */
  private duelSigned = new Map<number, boolean>();
  private duelReceipt = false;
  private rejected = false;
  private pendingLock: Extract<ClientMsg, { t: 'lock' }> | null = null;
  private lastCommit: Extract<ClientMsg, { t: 'commit' }> | null = null;
  private drafted = new Set<string>();
  /** In-memory only, until the peer's opening arrives or the match closes. */
  private pendingReveal: Extract<ClientMsg, { t: 'reveal' }> | null = null;
  /** RTT estimate (ms), EWMA of ping/pong. */
  rtt = 0;
  rttSamples: number[] = [];
  private acc = 0;
  private lastNow = -1;
  private lastContact = -Infinity;
  private fightStartAt = 0;
  private batch: WireInput[] = [];
  private batchSeq = 0;
  private serverEv: SimEvent[] = [];
  private replay: ReplayJob | null = null;
  private replayQ: ReplayJob[] = [];
  private lastPing = 0;
  private jumpLatch = false;
  /** Inputs per message (1 = send every tick). */
  inputBatch = INPUT_BATCH;
  /** Seq of the last predicted tick (tests map a press to its seq). */
  lastStepSeq = 0;
  private lastSnap: WorldSnap | null = null;
  /** Correction sizes (px) of every snapshot of the session, for tests and the debug overlay. */
  corr = { local: [] as number[], remote: [] as number[] };
  verifiedOk = 0;
  verifiedBad = 0;
  /** Round reports this client verified and signed (this match). */
  mine: FightReport[] = [];
  /** Battles this client verified by replay: kill words and points. */
  private battles = new Map<number, { round: number; kills: number[]; points: [number, number] }>();
  private checked = new Set<number>();
  private pendingRounds: Extract<ServerMsg, { t: 'round' }>[] = [];
  private sentKeys = new Set<string>();
  private provFrom = 0;
  boundId = '';
  /** Why a report failed to verify (diagnostics; small, one entry per bad battle or round). */
  badInfo: { n: number; why: string; mine?: string; server?: string }[] = [];

  constructor(
    private send: (m: ClientMsg) => void,
    public hooks: SessionHooks = {},
    private signer: { key: Uint8Array; addr: string } | null = null,
    public domain = { chainId: 11155111, contract: '0x0000000000000000000000000000000000000000' },
  ) {}

  queue(look?: unknown): void {
    this.expectSealed = false;
    this.phase = 'lobby';
    this.send({ t: 'queue', look, addr: this.signer?.addr, sim: SIM_REV });
  }
  create(name: string, look?: unknown, sealed = false): void {
    this.expectSealed = sealed;
    this.phase = 'lobby';
    this.send(sealed ? { t: 'create', name, look, sealed: true, sim: SIM_REV } : { t: 'create', name, look, addr: this.signer?.addr, sim: SIM_REV });
  }
  join(code: string, name: string, look?: unknown): void {
    this.phase = 'lobby';
    this.send({ t: 'join', code, name, look, addr: this.signer?.addr, sim: SIM_REV });
  }
  resume(): void {
    if (this.code && this.token) this.send({ t: 'resume', code: this.code, token: this.token, sim: SIM_REV });
  }
  ready(choice?: number | string, duelProof?: string): void {
    if (this.rejected) return;
    if (!this.expectSealed) {
      if (typeof choice !== 'string') this.send({ t: 'ready', choice, pairing: this.pairing });
      return;
    }
    if (!this.sealed || this.consent || !validAddress(choice) || !this.seats.every(s => s?.online) ||
        this.seats[1 - this.you]?.addr?.toLowerCase() === choice.toLowerCase()) return;
    if (this.duelChallenge && !validSignature(duelProof)) return;
    this.consent = choice.toLowerCase();
    this.send({ t: 'ready', sealedAddr: choice, ...(this.pairing !== undefined ? { pairing: this.pairing } : {}),
      ...(this.duelChallenge ? { duelProof } : {}) });
  }

  /** Only the D5 coordinator can produce a verified deal or a signature from the SDK account. */
  sendSealed(msg: ClientMsg): void {
    if (this.rejected || !this.sealed || !this.consent || !this.seats.every(s => s?.ready) || this.phase === 'over') return;
    switch (msg.t) {
      case 'bind':
        if (this.you !== 0 || this.requestedId || !validId(msg.id)) return;
        this.requestedId = msg.id;
        break;
      case 'dealt':
        if (!this.boundId || msg.id !== this.boundId || this.dealSeed !== undefined ||
            !Number.isInteger(msg.seed) || msg.seed < 0 || msg.seed > 0xffffffff) return;
        this.dealSeed = msg.seed;
        break;
      case 'sign':
        if (!this.matchKey || !this.mine.some(r => r.n === msg.n && r.hash === msg.hash)) return;
        if (this.duelChallenge && !this.duelSigned.has(msg.n)) this.duelSigned.set(msg.n, false);
        break;
      default: return;
    }
    this.send(msg);
  }
  /** Lock in the draft of `round`. `slot` only for a public draft (Upgrade, Curse): a secret pick never goes here. */
  lock(round: number, slot?: number | null): void {
    this.pendingLock = slot === undefined ? { t: 'lock', round } : { t: 'lock', round, slot };
    this.send(this.pendingLock);
  }
  go(round: number, curse?: [string, string]): void { this.send(curse ? { t: 'go', round, curse } : { t: 'go', round }); }
  rematch(look?: unknown): void { if (!this.expectSealed && !this.rejected) this.send({ t: 'rematch', look }); }
  /** A secret pick's commitment (the hash only). */
  commit(kind: Extract<ClientMsg, { t: 'commit' }>['kind'], c: string): void {
    if (this.expectSealed || this.rejected) return;
    this.lastCommit = { t: 'commit', kind, c };
    this.send(this.lastCommit);
  }
  /** After round 6: my secret slots and salt for the settlement exchange. */
  reveal(picks: Extract<ClientMsg, { t: 'reveal' }>['picks'], salt: string): void {
    if (this.expectSealed || this.rejected || this.phase === 'over') return;
    this.pendingReveal = { t: 'reveal', picks: { ...picks }, salt };
    if (this.phase === 'done') this.send(this.pendingReveal);
  }
  /** After the app verified on chain that match `id` seats [seat 0 addr, seat 1 addr]: sign every verified report over it. */
  confirmBinding(id: bigint): void {
    if (this.expectSealed || this.rejected) return;
    this.boundId = id.toString();
    boundIds.set(this.code, id);
    for (const r of this.mine) this.signOne(r);
  }
  /** Host only: bind the on-chain match id once A1's createPvP receipt arrives (never blocks the fight). */
  bind(id: bigint): void { if (!this.expectSealed && !this.rejected) this.send({ t: 'bind', id: id.toString() }); }
  leave(): void { this.send({ t: 'leave' }); }

  private reject(text: string): void {
    this.rejected = true;
    this.phase = 'error';
    this.replay = null; this.replayQ = []; this.pendingRounds = [];
    this.hooks.error?.('bad-msg', text);
  }

  private acceptLobby(m: Extract<ServerMsg, { t: 'lobby' }>): boolean {
    const sealed = m.sealed !== undefined;
    if (this.expectSealed !== undefined && sealed !== this.expectSealed) return false;
    if (!sealed) return m.duelChallenge === undefined;
    // A host can see an empty lobby before the server allocates both challenges. Once paired,
    // neither adding/removing a proof requirement nor changing the challenge is allowed.
    if (m.duelChallenge !== undefined && !validDuelChallenge(m.duelChallenge)) return false;
    if ((this.duelChallenge || this.seats.every(Boolean)) && this.duelChallenge !== m.duelChallenge) return false;
    if (!validAddress(m.sealed) || (this.sealed && this.sealed.toLowerCase() !== m.sealed.toLowerCase()) ||
        !m.code || (this.code && (this.code !== m.code || this.you !== m.seat)) ||
        !Array.isArray(m.seats) || m.seats.length !== 2 || !m.seats[m.seat]) return false;
    for (const i of [0, 1] as const) {
      const seat = m.seats[i], previous = this.seats[i];
      if (seat?.ready) {
        if (!validAddress(seat.addr) || !m.seats[1 - i] || (i === m.seat && seat.addr.toLowerCase() !== this.consent)) return false;
      } else if (seat?.addr !== undefined) return false;
      if (previous?.ready && (!seat?.ready || previous.addr?.toLowerCase() !== seat.addr?.toLowerCase())) return false;
    }
    return !m.seats[0]?.addr || m.seats[0].addr.toLowerCase() !== m.seats[1]?.addr?.toLowerCase();
  }

  handle(m: ServerMsg, now: number): void {
    if (this.rejected) return;
    if (this.expectSealed && (m.t === 'rematch' || m.t === 'reveal')) return;
    if (this.expectSealed && !this.matchKey && ['draft', 'locked', 'drafted', 'fight', 's', 'end', 'round', 'done', 'signed'].includes(m.t)) {
      return this.reject('The duel has no confirmed match.');
    }
    switch (m.t) {
      case 'cups':
        if (this.expectSealed) {
          if (!this.duelChallenge || this.duelReceipt || this.phase !== 'done' ||
              this.duelSigned.size !== ROUNDS || ![...this.duelSigned.values()].every(Boolean)) return;
          const { matchId, award } = m;
          if (!award || award.extension !== undefined || typeof matchId !== 'string') return;
          const offline = matchId === '' && award.result === 'unranked' && award.reason === 'offline' &&
            award.delta === 0 && award.clanDelta === 0;
          if (!offline && !/^d5:[0-9a-f]{64}$/.test(matchId)) return;
          this.duelReceipt = true;
        }
        this.hooks.cups?.(m);
        break;
      case 'lobby':
        if (!this.acceptLobby(m)) return this.reject('The invitation mode or duel accounts changed.');
        this.expectSealed = m.sealed !== undefined;
        this.sealed = m.sealed;
        this.duelChallenge = m.duelChallenge;
        this.code = m.code; this.token = m.token; this.you = m.seat; this.seats = m.seats;
        this.pairing = m.pairing;
        if (this.phase === 'idle' || this.phase === 'lobby') this.phase = 'lobby';
        this.hooks.lobby?.(m.code, m.seat, m.seats, this.sealed);
        break;
      case 'match':
        if (this.expectSealed && (!this.boundId || this.dealSeed === undefined || this.dealSeed !== m.seed ||
            !m.key || m.matchN !== 1 || (this.matchKey && this.matchKey !== m.key))) {
          return this.reject('The match does not match the confirmed D5 deal.');
        }
        if (m.key !== this.matchKey) {
          this.matchKey = m.key;
          this.pendingLock = null;
          this.lastCommit = null;
          this.drafted.clear();
          this.pendingReveal = null;
          this.mine = []; this.battles.clear(); this.checked.clear(); this.pendingRounds = []; this.replay = null; this.replayQ = [];
          this.verifiedOk = this.verifiedBad = 0; this.badInfo = [];
          if (!this.sealed) { this.boundId = ''; boundIds.delete(this.code); }
          this.fight = null; this.pred = null;
          this.score = { rounds: [0, 0], battle: [0, 0] };
        }
        this.phase = 'draft';
        this.hooks.match?.(m.key, m.seed, m.matchN);
        break;
      case 'draft': {
        this.phase = 'draft';
        // On reconnect retry a lost lock only in its own subdraft. A skipped upgrade has an explicit null slot.
        const pending = this.pendingLock, pub = m.category === 'upgrade' || m.category === 'curse';
        if (pending?.round === m.round && (pending.slot !== undefined) === pub) this.send(pending);
        this.hooks.draft?.(m.round, m.category, m.shown, m.deadlineS);
        break;
      }
      case 'locked': this.hooks.locked?.(m.round, m.seats); break;
      case 'drafted': {
        // Rounds 4–6 have two independent acknowledgements. Never let a duplicated private reply
        // resolve the UI's pending public choice, even if the return commitment was lost.
        const id = m.round + (m.picks === null ? ':secret' : ':public');
        if (this.drafted.has(id)) {
          if (!m.picks && this.lastCommit && this.lastCommit.kind === secretKey(m.round)) this.send(this.lastCommit);
          break;
        }
        this.drafted.add(id);
        this.pendingLock = null;
        this.hooks.drafted?.(m.round, m.picks);
        break;
      }
      case 'fight': {
        const map = mapOf(m.worldId, m.map);
        if (!map) { this.phase = 'error'; this.hooks.error?.('bad-map', `unknown map ${m.map}`); return; }
        const resume = this.fight?.n === m.n;
        // A resume in the same session keeps the keys. A fresh session (page reload) never saw its earlier
        // inputs, so the provenance check starts at the resume tick; a new fight starts a new set.
        if (!resume) { this.sentKeys = new Set(); this.provFrom = this.sealed ? 0 : m.at ?? 0; }
        this.fight = { introS: m.introS, n: m.n, round: m.round, worldId: m.worldId, map, seed: m.seed, stats: m.stats, cards: m.cards, newWorld: m.newWorld, worldN: m.worldN };
        this.pred = new Predictor(this.you, map, m.stats, m.seed, m.n);
        this.score = m.score;
        this.acc = 0;
        this.batch = [];
        this.batchSeq = 1;
        this.serverEv = [];
        this.lastContact = -Infinity;
        this.lastSnap = null;
        this.fightStartAt = now + m.introS * 1000;
        this.phase = m.introS > 0 ? 'intro' : 'fight';
        this.hooks.fight?.(this.fight, m.score, resume);
        break;
      }
      case 's': {
        if (!this.pred || !this.fight || m.n !== this.fight.n) return;
        if (m.k <= this.pred.serverTick) return;
        const w = m.w ?? (this.lastSnap && m.d ? mergeSnap(this.lastSnap, m.d) : null);
        if (!w) return; // a delta without a base: wait for the next full state
        this.lastSnap = w;
        // applyWorld copies one level only; the sim must never mutate the delta base.
        const c = this.pred.onSnapshot({ ...m, w: structuredClone(w) }, now);
        this.corr.local.push(c.local);
        this.corr.remote.push(c.remote);
        if (m.ev) for (const e of m.ev) if (!(LOCAL_KINDS.has(e.t) && 'p' in e && e.p === this.you)) this.serverEv.push(e);
        if (this.phase === 'intro') this.phase = 'fight';
        break;
      }
      case 'end': {
        if (this.checked.has(m.n)) break;
        if (this.sealed && (!this.fight || m.n !== this.checked.size + 1 || m.n !== this.fight.n ||
            !validRound(m.round) || m.round !== this.fight.round || !validWords(m.report) ||
            m.report.n !== m.n || m.report.match !== this.code || m.report.winner !== m.winner ||
            !Number.isSafeInteger(m.k) || m.k <= 0 || m.k !== m.report.ticks ||
            !Array.isArray(m.log) || m.log.length !== 2 ||
            !m.log.every(row => Array.isArray(row) && row.length === m.k && row.every(isWireInput)) ||
            !Array.isArray(m.records) || m.records.length !== m.report.kills.length ||
            !m.records.every((record, i) => record && packRecord(record) === m.report.kills[i]) ||
            !Array.isArray(m.points) || m.points.length !== 2)) return this.reject('Invalid duel battle report.');
        if (!this.fight || m.n < this.fight.n) break; // before joining
        this.checked.add(m.n);
        this.score = m.score;
        if (this.phase === 'fight' || this.phase === 'intro') this.phase = 'ending';
        if (this.fight && m.report.n === this.fight.n) {
          const w = makeBattleWorld(this.fight.map, [{ ...this.fight.stats[0] }, { ...this.fight.stats[1] }], this.fight.seed, this.fight.n);
          // The server's full log is the input of the check; the snapshot-built log is the fallback.
          const log = m.log && m.log[0].length >= m.report.ticks ? m.log : this.pred!.log;
          this.replayQ.push({ rep: m.report, fight: this.fight, log, k: 0, w, crate0: crateStartOf(w), sent: this.sentKeys, from: this.provFrom, points: m.points });
        } else this.badInfo.push({ n: m.n, why: 'no fight to replay (joined late)' });
        this.hooks.end?.({ n: m.n, round: m.round, winner: m.winner, points: m.points, timeout: m.timeout, records: m.records, score: m.score }, m.report);
        break;
      }
      case 'round': {
        const known = this.pendingRounds.some(r => r.round === m.round) || this.mine.some(r => r.n === m.round);
        if (!validRound(m.round) || !validWords(m.report) || !Array.isArray(m.battles) || !m.battles.length ||
            !m.battles.every((n, i) => Number.isSafeInteger(n) && n > 0 && (i === 0 || n === m.battles[i - 1] + 1)) ||
            (this.sealed && !known && (m.round !== this.mine.length + this.pendingRounds.length + 1 ||
              m.battles.at(-1) !== this.checked.size))) {
          if (this.sealed) this.reject('Invalid duel round coverage.');
          return;
        }
        if (!known) this.pendingRounds.push(m);
        this.score = { rounds: m.wins, battle: [0, 0] };
        this.trySignRounds();
        if (!this.rejected) this.hooks.round?.(m.round, m.winner, m.wins);
        break;
      }
      case 'done':
        this.phase = 'done';
        // A resumed room repeats done. Re-send an unacknowledged opening even if the old socket accepted it.
        if (this.pendingReveal) this.send(this.pendingReveal);
        this.hooks.done?.(m.wins);
        break;
      case 'over':
        if (this.sealed) { this.replay = null; this.replayQ = []; this.pendingRounds = []; }
        this.pendingReveal = null; this.phase = 'over'; this.score = m.score; this.hooks.over?.(m.winner, m.score, m.reason);
        break;
      case 'peer': if (this.seats[m.seat]) this.seats[m.seat]!.online = m.online; this.hooks.peer?.(m.seat, m.online, m.graceS); break;
      case 'rematch': this.hooks.rematch?.(m.seats); break;
      case 'reveal': this.pendingReveal = null; this.hooks.reveal?.(m); break;
      case 'signed':
        if (this.sealed && (!validRound(m.n) || !Array.isArray(m.sigs) || m.sigs.length !== 2 ||
            !m.sigs.every(sig => sig === null || typeof sig === 'string'))) return this.reject('Invalid duel signature frame.');
        this.hooks.signed?.(m.n, m.sigs);
        if (this.duelChallenge && this.duelSigned.has(m.n) && m.sigs.every(validSignature)) this.duelSigned.set(m.n, true);
        break;
      case 'bound':
        if (this.expectSealed) {
          if (!validId(m.id) || !this.consent || !this.seats.every(s => s?.ready) ||
              (this.you === 0 && this.requestedId !== m.id) || (this.boundId && this.boundId !== m.id)) {
            return this.reject('Unexpected D5 match binding.');
          }
          // Repeated announcements let the coordinator retry a signature lost during reconnect.
          this.boundId = m.id;
        } else if (typeof m.id !== 'string' || !/^\d{1,78}$/.test(m.id)) return;
        this.hooks.bound?.(BigInt(m.id));
        break;
      case 'pong': {
        const r = now - m.c;
        this.rttSamples.push(r);
        this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r;
        break;
      }
      case 'err': this.phase = this.phase === 'lobby' || this.phase === 'idle' ? 'error' : this.phase; this.hooks.error?.(m.code, m.text); break;
    }
  }

  /**
   * Per render frame. `inp` is sampled once per frame; fixed 60 Hz steps run as time allows (jumpPressed only
   * on the first). Returns the events to show this frame: own events from prediction, the rest from the server.
   */
  frame(now: number, inp: PlayerInput): { steps: number; events: SimEvent[]; preview?: boolean } {
    let preview = false;
    const dt = this.lastNow < 0 ? 0 : Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    if (now - this.lastPing > 1000) { this.lastPing = now; this.send({ t: 'ping', c: now }); }
    this.runReplay(150);
    const out: SimEvent[] = [];
    let steps = 0;
    // The server freezes the fight while the opponent is offline or away: freeze the prediction with it.
    const other = this.seats[(1 - this.you) as 0 | 1];
    if (other && !other.online && this.phase === 'fight') {
      this.acc = 0;
      this.jumpLatch = false; // Discard a jump queued just before the pause, even on a zero-step frame.
      return { steps: 0, events: [] };
    }
    if (this.pred && (this.phase === 'fight' || this.phase === 'ending' || (this.phase === 'intro' && now >= this.fightStartAt))) {
      if (this.phase === 'intro') this.phase = 'fight';
      this.acc += dt;
      // A press in a frame that runs no fixed step is kept for the next step (never lost).
      if (inp.jumpPressed) this.jumpLatch = true;
      let jp = this.jumpLatch;
      while (this.acc >= DT) {
        this.acc -= DT;
        // After the server decided the fight, keep stepping locally (kill cam) but stop sending.
        const live = this.phase === 'fight';
        const r = this.pred.localStep(live ? { ...inp, jumpPressed: jp } : { ...inp, fire: false, jumpPressed: false });
        if (jp) this.jumpLatch = false;
        jp = false;
        steps++;
        this.lastStepSeq = r.seq;
        for (const e of r.events) if (LOCAL_KINDS.has(e.t) && 'p' in e && e.p === this.you) out.push(e);
        if (live) {
          preview ||= predictsContact(r.events, this.you);
          this.sentKeys.add(provKey(r.wire));
          this.batch.push(r.wire);
          if (this.batch.length >= this.inputBatch) this.flush();
        }
      }
      this.pred.decay(dt);
    }
    if (this.serverEv.length) { out.push(...this.serverEv); this.serverEv = []; }
    // A burst of snapshots or repeated prediction of the same contact gets one glint.
    if (predictsContact(out, this.you)) this.lastContact = now;
    preview = preview && now - this.lastContact >= 90;
    if (preview) this.lastContact = now;
    return { steps, events: out, preview };
  }

  private flush(): void {
    if (!this.batch.length || !this.fight) return;
    this.send({ t: 'in', n: this.fight.n, s: this.batchSeq, i: this.batch });
    this.batchSeq += this.batch.length;
    this.batch = [];
  }

  /** Incremental replay of finished battles (budget ticks per call), then compare; round reports are signed after. */
  private runReplay(budget: number): void {
    while (budget > 0) {
      if (!this.replay) this.replay = this.replayQ.shift() ?? null;
      const j = this.replay;
      if (!j) return;
      const { rep, log } = j;
      if (log[0].length < rep.ticks || log[1].length < rep.ticks) {
        // The input log is incomplete (should not happen over TCP): refuse to sign.
        this.badInfo.push({ n: rep.n, why: `short log ${log[0].length}/${log[1].length} of ${rep.ticks}` });
        this.replay = null; this.verifiedBad++; this.hooks.verified?.(rep.n, false); continue;
      }
      const end = Math.min(rep.ticks, j.k + budget);
      budget -= end - j.k;
      for (; j.k < end; j.k++) step(j.w, [unpackInput(log[0][j.k]), unpackInput(log[1][j.k])]);
      if (j.k < rep.ticks) return;
      this.replay = null;
      const points = battlePoints(j.w);
      const mine = buildReport(rep.match, rep.n, j.w, rep.ticks, j.fight.map, j.crate0, rep.winner);
      // Provenance: every input the server applied for MY seat must be one I sent, or idle (starved seat).
      // This catches a server that moves, fires or blocks for me; it cannot catch delayed or withheld inputs.
      let foreign = 0;
      if (j.sent.size || this.sealed) for (let k = j.from; k < rep.ticks; k++) {
        const w = j.log[this.you][k];
        if (!j.sent.has(provKey(w)) && !(w[0] === 0 && (w[1] & ~2) === 0)) foreign++;
      }
      const same = sameReport(mine, rep) && rep.winner === (points[1] > points[0] ? 1 : 0) &&
        (!this.sealed || points.every((p, i) => p === j.points[i]));
      const ok = same && foreign === 0;
      if (ok) { this.verifiedOk++; this.battles.set(rep.n, { round: j.fight.round, kills: mine.kills, points }); }
      else {
        this.verifiedBad++;
        this.badInfo.push(same ? { n: rep.n, why: `foreign inputs ${foreign}` } :
          this.sealed ? { n: rep.n, why: 'differs' } : { n: rep.n, why: 'differs', mine: JSON.stringify(mine), server: JSON.stringify(rep) });
      }
      this.hooks.verified?.(rep.n, ok);
      if (!ok && this.sealed) return this.reject('The duel replay does not match this battle.');
      this.trySignRounds();
    }
  }

  /** Sign a round report once every battle it covers is verified here and it matches them (kill words and winner). */
  private trySignRounds(): void {
    for (const r of [...this.pendingRounds]) {
      if (!r.battles.every((n) => this.battles.has(n))) continue;
      this.pendingRounds = this.pendingRounds.filter((x) => x !== r);
      const words = r.battles.flatMap(n => this.battles.get(n)!.kills).slice(0, MAX_KILLS);
      const pts: [number, number] = [0, 0];
      let first: 0 | 1 | null = null;
      let covered = [...this.battles.values()].filter(b => b.round === r.round).length === r.battles.length;
      for (const n of r.battles) {
        const { points: p, kills, round } = this.battles.get(n)!;
        if (round !== r.round || Math.max(...pts) >= BATTLES_TO_WIN_ROUND) covered = false;
        // As in Match.recordBattle, a double KO uses the first kill record to resolve a tied round.
        if (first === null && p[0] && p[1] && kills.length) first = unpackRecord(kills[0]).killer;
        for (const s of [0, 1] as const) { pts[s] += p[s]; if (p[s] > 0 && first === null) first = s; }
      }
      const winner: 0 | 1 = pts[0] === pts[1] ? (first ?? 0) : pts[0] > pts[1] ? 0 : 1;
      const report = roundReport(this.code, r.round, winner, words);
      if (!covered || pts[winner] < BATTLES_TO_WIN_ROUND || winner !== r.winner || !sameReport(report, r.report)) {
        this.badInfo.push({ n: r.round, why: 'round report differs' });
        if (this.sealed) return this.reject('The duel replay does not match this round.');
        continue;
      }
      this.mine.push(report);
      if (this.sealed) this.hooks.verifiedReport?.(report);
      else this.signOne(report);
    }
  }

  private signOne(r: FightReport): void {
    if (!this.expectSealed && !this.rejected && this.signer) this.send({ t: 'sign', n: r.n, sig: signReport(r, this.domain, this.signer.key), hash: r.hash });
  }

  /** Finish any pending replay at once (tests). */
  drainReplay(): void { this.runReplay(1e9); }
}
