// FlowModel: the match, the simulated chain and everything the between-fight screens show about them. No DOM.
// The model never waits on the ledger: chain results arrive as events (FLOW.md section 7) and change state here; the
// view subscribes. A chain-backed ledger with the same on() / jobs() replaces SimulatedChainLedger without touching this.
import { cardCues, netScore, ownerScore } from './score-note';
import { cardRule } from '../match-config';
import { cardLabel, revealRule } from './card-copy';
import { SCORING, patternMask } from '../sim/carddata';
import { DISPLAY_CARDS as CARD_BY_ID } from '../sim/practice-cards';
import type { FightHint, Seat, SecretLedger } from '../sim/ledger';
import { LocalLedger } from '../sim/local-ledger';
import { Match, type BattleResult } from '../sim/match';
import { SimulatedChainLedger, simOptionsFromUrl, type ChainEvent, type FlowLedger, type SecretKind } from '../sim/sim-chain-ledger';
import { rememberBuild } from '../scanner/builds';
import { ChainLedger } from '../chain/chain-ledger';
import { chainConfig } from '../chain/config';
import { KILL_WIRE, type KillRecord } from '../sim/killfacts';
import { deduceRead, weaknessOffers } from './read';
import { attachRated } from '../league/rated';

export type SlotState = 'empty' | 'sealed' | 'known' | 'unavailable';
export interface Slot { state: SlotState; card: string | null; note: string; since: number }

export interface HintRow {
  round: number;
  /** `unavailable`: the chain read of the hint failed; the view never shows it as a miss. */
  state: 'none' | 'pending' | 'ready' | 'unavailable';
  /** My credited KOs in this fight (kill order). */
  kills: number;
  /** One bit per own kill once the hint is ready: the kill matched the rival's Vulnerability. */
  bits: boolean[];
  since: number;
  /** Public kill records of the fight (for the local rows). */
  recs: KillRecord[];
}

export type Banner = { tone: 'private' | 'public' | 'hint'; small: boolean; title: string; text: string };

export type ModelEvent =
  | { t: 'slot'; kind: SecretKind }
  | { t: 'banner'; banner: Banner }
  | { t: 'hint'; round: number; late: boolean }
  | { t: 'setup' }
  | { t: 'bot'; style: string }
  | { t: 'chain'; e: ChainEvent }
  | { t: 'combat' }
  /** Chain mode: a blocking failure appeared (model.chainFail) or cleared. */
  | { t: 'fail' };

const nowS = (): number => performance.now() / 1000;
const SEEN_KEY = 'bf.onboarded';

export class FlowModel {
  /** SimulatedChainLedger (practice, PvP) or ChainLedger (bot match on Sepolia, when the build has a contract address). */
  readonly ledger: FlowLedger;
  readonly seed: number;
  match: Match | null = null;
  readonly matchReady: Promise<Match>;
  slots: Record<SecretKind, Slot> = { vulnerability: this.blank(), mission: this.blank(), intrigue: this.blank() };
  hints = new Map<number, HintRow>();
  botStyle: string | null = null;
  setup = { sent: false, created: false, ready: false, startedAt: nowS(), retry: 0 };
  chainErr: string | null = null;
  readonly onboarding: boolean;
  /** Rounds whose ticker row is on screen right now (the view fills this). */
  visibleHints = new Set<number>();
  private listeners = new Set<(e: ModelEvent) => void>();
  private recs: KillRecord[] = [];
  private allRecs: { round: number; r: KillRecord }[] = [];
  private off: () => void;
  settleLines: import('../sim/ledger').ResultLines | null = null;
  personalScore: import('../chain/sdk/events').BreakdownRows | null = null;
  private rawScore: import('../chain/sdk/events').BreakdownRows | null = null;
  breakdownUnavailable = false;
  private pausedAt: number | null = null;
  private pausedSeconds = 0;

  /** Time available to the player excludes a blocking network dialog. */
  playClock(): number { return (this.pausedAt ?? nowS()) - this.pausedSeconds; }
  outcome: Seat | null = null;
  /** The chain decrypted a draw (no winner seat). */
  draw = false;
  /** Chain mode: the blocking failure on screen (failure screen: Retry / Play practice instead). */
  duelIssue: string | null = null;
  readonly reassigned = new Set<number>();
  private requested = new Map<number, string>();
  chainFail: { reason: 'funding' | 'tx' | 'locked'; label: string; error: string } | null = null;
  /** Chain mode: the match on Sepolia (result screen). */
  settlementHash?: string;
  chainMatch: { id: string; contract: string; burner: string } | null = null;
  // Local planning is distinct from confirmed cards. Never publish future choices to a room.
  readonly planned = new Map<number, string>();
  readonly picks = new Map<number, string>();
  private activeDraft = new Map<SecretKind, number>();
  verified = false;
  settleFailed = false;

  /** PvP: the opponent is a person on another device (labels say "opponent"; their secret picks stay on their side). */
  readonly pvp: boolean;
  readonly offline: boolean;

  /**
   * PvP ledgers expose local seat zero. A sealed duel is already active when the room starts.
   */
  constructor(search: string, seed?: number, pvp?: { ledger: SecretLedger }) {
    this.pvp = !!pvp;
    const q = new URLSearchParams(search);
    this.offline = !pvp && q.has('practice');
    this.seed = seed ?? (q.has('seed') ? Number(q.get('seed')) >>> 0 : (Math.random() * 2 ** 32) >>> 0);
    const ob = q.get('onboard');
    let seen = false;
    try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch { /* storage blocked: treat as first match */ }
    this.onboarding = ob === '0' ? false : ob === '1' ? true : !seen;
    // The one line FLOW.md promised: a bot match on Sepolia when the build has a contract address, else practice.
    const cfg = pvp ? null : chainConfig(search);
    this.ledger = pvp?.ledger instanceof ChainLedger ? pvp.ledger : cfg ? new ChainLedger(cfg) : new SimulatedChainLedger(
      pvp ? pvp.ledger : new LocalLedger((this.seed * 7919 + 3) >>> 0, this.offline ? 'practice' : 'standard'), simOptionsFromUrl(pvp ? '' : search));
    const offChain = this.ledger.on((e) => this.onChain(e));
    // Secret League (ARCH §5): a PLAY match in rated mode registers itself on `chain.match`; otherwise a no-op.
    const offRated = pvp || !cfg ? () => {} : attachRated(this.ledger);
    this.off = () => { offChain(); offRated(); };
    // A sealed room starts its SDK after consent, before the game can construct a Match.
    if (pvp && this.ledger instanceof ChainLedger) {
      for (const { e } of this.ledger.log) this.onChain(e);
    }
    this.matchReady = Match.create({ seed: this.seed, ledger: this.ledger, bots: pvp ? [false, false] : [false, true], remote: pvp ? [1] : [] }).then((m) => { this.match = m; return m; });
    this.matchReady.catch((err) => console.error('match setup failed', err));
  }

  get started(): boolean { return !(this.ledger instanceof ChainLedger) || this.ledger.started; }
  activate(): void {
    if (this.ledger instanceof ChainLedger && !this.ledger.started) {
      this.setup.startedAt = nowS();
      this.ledger.activate();
      this.emit({ t: 'setup' });
    }
  }

  private blank(): Slot { return { state: 'empty', card: null, note: '', since: 0 }; }
  markOnboarded(): void { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ } }

  on(fn: (e: ModelEvent) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: ModelEvent): void { for (const f of [...this.listeners]) { try { f(e); } catch (err) { console.error('flow listener failed', err); } } }
  dispose(): void { this.off(); this.ledger.dispose(); this.listeners.clear(); }

  // ---------- draft side ----------

  /** The player locked a secret pick: its slot turns SEALED at once (the chain result comes later as an event). */
  lockSecret(kind: SecretKind, round: number, requested?: string): void {
    if (requested && this.pvp && this.ledger.kind === 'chain') this.requested.set(round, requested);
    this.activeDraft.set(kind, round);
    this.slots[kind] = { state: 'sealed', card: null, note: 'opening', since: nowS() };
    this.emit({ t: 'slot', kind });
  }

  /** My public cards: Upgrades by draft order, then the Curse. */
  combat(seat: Seat): { id: string; bad: boolean }[] {
    const m = this.match;
    if (!m) return [];
    const out = m.upgrades[seat].map((id) => ({ id, bad: false }));
    const c = m.curse[seat];
    if (c) out.push({ id: c, bad: true });
    return out;
  }
  combatChanged(): void { this.emit({ t: 'combat' }); }

  /** Failure screen: Retry. */
  retryChain(): boolean { return this.ledger instanceof ChainLedger ? this.ledger.retry() : false; }

  // ---------- fight side ----------

  /** Show a local estimate only for the owner. A confirmed D5 card overrides any late replacement. */
  feedback(round: number, records: KillRecord[]) {
    const cards = new Map([...this.planned, ...this.picks]);
    const room = this.ledger.kind === 'chain' ? KILL_WIRE.maxKills - this.recs.length : records.length;
    return cardCues(cards, this.allRecs, round, records.slice(0, Math.max(0,room)), this.offline);
  }

  async recordBattle(b: BattleResult, round: number): Promise<Seat | null> {
    const m = this.match as Match;
    for (const r of b.records) {
      if (this.ledger.kind === 'chain' && this.recs.length >= KILL_WIRE.maxKills) break;
      this.recs.push(r);
      this.allRecs.push({ round, r });
    }
    const done = await m.recordBattle(b);
    if (done !== null) {
      // Capture this fight's records even if submission happens after the next draft.
      const rows = this.reported(this.recs);
      this.recs = [];
      if (!this.hints.has(round)) this.hints.set(round, this.newRow(round, rows));
      else this.hints.get(round)!.recs = rows;
    }
    return done;
  }

  private reported(recs: KillRecord[]): KillRecord[] {
    return recs.slice(0, this.ledger.kind === 'chain' ? KILL_WIRE.maxKills : recs.length);
  }

  readFor(round: number) {
    if (!this.match || (this.pvp && this.ledger.kind !== 'chain')) return null;
    const history = [...this.hints.values()].filter(row => !this.offline || row.round > 1);
    return deduceRead(weaknessOffers(this.match.pools, round), history, round);
  }

  private newRow(round: number, recs: KillRecord[]): HintRow {
    const kills = recs.filter((r) => !r.selfOut && r.killer === 0).length;
    return { round, state: kills ? 'pending' : 'none', kills, bits: [], since: nowS(), recs };
  }

  /** Local rows of the ticker: computed here from my opened cards and public kill facts, no chain wait. */
  localRows(round: number): { vuln: number | null; mission: number | null; missionTotal: number | null; cap: number } {
    const row = this.hints.get(round);
    const myV = this.picks.get(round < 4 ? 1 : 4);
    const myM = this.picks.get(round < 5 ? 2 : 5);
    const mm = myM ? patternMask(CARD_BY_ID[myM]) : 0;
    const recs = row?.recs ?? [];
    const cards = new Map([...this.planned, ...this.picks]);
    const vuln = myV ? cardCues(cards, this.allRecs.filter(entry => entry.round < round), round, recs, this.offline)
      .filter(cue => cue.points < 0).length : null;
    const mine = (rec: KillRecord) => !rec.selfOut && rec.killer === 0 && rec.victim === 1 && (rec.mask & mm) !== 0;
    const mission = myM && (round >= 2 || this.offline) ? recs.filter(mine).length : null;
    const complete = this.picks.has(2) && (round < 5 || this.picks.has(5));
    const total = !complete ? null : Math.min(SCORING.missionCap, this.allRecs.filter(({ round: r, r: rec }) => {
      if ((!this.offline && r < 2) || r > round || rec.selfOut || rec.killer !== 0 || rec.victim !== 1) return false;
      const id = this.picks.get(r < 5 ? 2 : 5)!;
      return (rec.mask & patternMask(CARD_BY_ID[id])) !== 0;
    }).length);
    return { vuln, mission, missionTotal: total, cap: SCORING.missionCap };
  }
  totalHits(): { dots: number; kills: number } {
    let dots = 0, kills = 0;
    for (const r of this.hints.values()) { kills += r.kills; if (r.state === 'ready') dots += r.bits.filter(Boolean).length; }
    return { dots, kills };
  }

  // ---------- chain events ----------

  private banner(tone: Banner['tone'], small: boolean, title: string, text: string): void {
    this.emit({ t: 'banner', banner: { tone, small, title, text } });
  }

  private onChain(e: ChainEvent): void {
    const simulated = this.ledger.kind === 'simulated';
    switch (e.t) {
      case 'chain.tx':
        if (e.operation === 'createBotMatch' && e.status === 'failed') this.setup.sent = false;
        break;
      case 'match.setupSent': this.setup.sent = true; this.emit({ t: 'setup' }); break;
      case 'match.created': this.setup.created = true; this.emit({ t: 'setup' }); break;
      case 'deals.secretReady': this.setup.ready = true; this.emit({ t: 'setup' }); break;
      case 'tx.retry': this.chainErr = `${e.label}: ${simulated ? 'local retry' : 'checking again'} #${e.attempt + 1}`; if (e.label === 'setup') this.setup.retry = e.attempt; this.emit({ t: 'setup' }); break;
      case 'decrypt.retry': this.chainErr = `${e.label}: ${simulated ? 'local retry' : 'relayer slow, retrying'} #${e.attempt + 1}`; break;
      case 'job.stage': if (e.stage === 'done') this.chainErr = null; break;
      case 'card.ready': this.onCard(e); break;
      case 'card.unavailable':
        if (this.activeDraft.get(e.kind) === e.round && this.slots[e.kind].state === 'sealed') {
          this.slots[e.kind] = { state: 'unavailable', card: null, note: '', since: nowS() };
          this.emit({ t: 'slot', kind: e.kind });
        }
        break;
      case 'botStyle.ready': this.botStyle = e.style; this.emit({ t: 'bot', style: e.style }); break;
      case 'report.queued':
      case 'report.sent': if (!this.hints.has(e.round)) this.hints.set(e.round, this.newRow(e.round, this.reported(this.recs))); break;
      case 'hint.ready': this.onHint(e.round, e.hints); break;
      case 'outcome.ready': this.outcome = e.winner; this.draw = !!e.draw; break;
      case 'chain.fail':
        // The server clock and battle replay keep moving during chain retries.
        if (this.pvp) { this.duelIssue = e.label; this.emit({ t: 'fail' }); break; }
        this.pausedAt ??= nowS();
        this.chainFail = { reason: e.reason, label: e.label, error: e.error }; this.emit({ t: 'fail' }); break;
      case 'chain.ok':
        this.duelIssue = null;
        if (this.pausedAt !== null) this.pausedSeconds += nowS() - this.pausedAt;
        this.pausedAt = null;
        this.chainFail = null; this.emit({ t: 'fail' }); break;
      case 'chain.match': this.chainMatch = { id: e.id, contract: e.contract, burner: e.burner }; break;
      case 'hint.unavailable': {
        const row = this.hints.get(e.round);
        if (row) { row.state = 'unavailable'; this.emit({ t: 'hint', round: e.round, late: !this.visibleHints.has(e.round) }); }
        break;
      }
      case 'breakdown.ready': this.settleLines = e.lines && !this.offline ? netScore(e.lines) : e.lines; this.breakdownUnavailable = !e.lines; break;
      case 'breakdown.private':
        this.rawScore = e.mine;
        this.personalScore = ownerScore(e.mine, this.picks.get(6));
        this.breakdownUnavailable = !this.personalScore;
        break;
      case 'breakdown.unavailable': this.breakdownUnavailable = !this.settleLines && !this.personalScore; break;
      case 'settled':
        this.settlementHash = e.hash; this.outcome = e.winner; this.draw = !!e.draw; this.verified = !simulated;
        if (this.verified && this.chainMatch && this.match) rememberBuild(this.chainMatch, this.match.events);
        break;
      default: break;
    }
    this.emit({ t: 'chain', e });
  }

  private onCard(e: Extract<ChainEvent, { t: 'card.ready' }>): void {
    this.picks.set(e.round, e.card);
    // The owner's score may arrive before the last card decryption.
    if (e.round === 6 && this.rawScore) {
      this.personalScore = ownerScore(this.rawScore, e.card);
      this.breakdownUnavailable = !this.personalScore;
    }
    const expected = this.requested.get(e.round);
    if (expected && expected !== e.card) this.reassigned.add(e.round);
    if (this.activeDraft.get(e.kind) !== e.round) return;
    this.slots[e.kind] = { state: 'known', card: e.card, note: '', since: nowS() };
    this.emit({ t: 'slot', kind: e.kind });
    const c = CARD_BY_ID[e.card];
    this.banner('private', true, this.reassigned.has(e.round) ? 'PICK REPLACED' : this.ledger.kind === 'chain' ? 'FHE · DECRYPTED' : this.pvp ? 'PRIVATE · ROOM' : 'PRIVATE · PRACTICE',
      `${cardLabel(c)} · ${cardRule(revealRule(c, this.offline), this.ledger.kind)}`);
  }

  private onHint(round: number, hints: FightHint[]): void {
    const row = this.hints.get(round);
    if (!row) return;
    const indices = row.recs.flatMap((rec, i) => rec.killer === 0 && !rec.selfOut ? [i] : []);
    const mine = hints.filter(h => h.role === 'killer');
    const valid = mine.length === indices.length && mine.every((h, i) =>
      h.kill === indices[i] && typeof h.vulnHit === 'boolean' && (!h.vulnHit || row.recs[h.kill].mask !== 0));
    row.bits = valid ? mine.map(h => h.vulnHit!) : [];
    row.state = !valid ? 'unavailable' : row.kills ? 'ready' : 'none';
    const late = !this.visibleHints.has(round);
    this.emit({ t: 'hint', round, late });
  }
}
