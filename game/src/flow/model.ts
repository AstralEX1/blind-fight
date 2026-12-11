// FlowModel: the match, the simulated chain and everything the between-fight screens show about them. No DOM.
// The model never waits on the ledger: chain results arrive as events (FLOW.md section 7) and change state here; the
// view subscribes. A chain-backed ledger with the same on() / jobs() replaces SimulatedChainLedger without touching this.
import { cardRule } from '../match-config';
import { CARD_BY_ID, SCORING, patternMask } from '../sim/carddata';
import type { FightHint, Seat, SecretLedger } from '../sim/ledger';
import { LocalLedger } from '../sim/local-ledger';
import { Match, type BattleResult } from '../sim/match';
import { SimulatedChainLedger, simOptionsFromUrl, type ChainEvent, type SecretKind } from '../sim/sim-chain-ledger';
import type { KillRecord } from '../sim/killfacts';

export type SlotState = 'empty' | 'sealed' | 'burned' | 'known' | 'none';
export interface Slot { state: SlotState; card: string | null; note: string; since: number }

export interface HintRow {
  round: number;
  state: 'none' | 'pending' | 'ready';
  /** My kills of the bot in this fight (kill order). */
  kills: number;
  /** One bit per own kill once the hint is ready: the kill matched the bot's Vulnerability. */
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
  | { t: 'combat' };

const nowS = (): number => performance.now() / 1000;
const SEEN_KEY = 'bf.onboarded';

export class FlowModel {
  readonly ledger: SimulatedChainLedger;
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
  settleLines: import('../sim/ledger').SettleLines | null = null;
  outcome: Seat | null = null;
  verified = false;
  settleFailed = false;

  /** PvP: the opponent is a person on another device (labels say "opponent"; their secret picks stay on their side). */
  readonly pvp: boolean;

  /**
   * `pvp`: the ledger of a PvP match, speaking local seats (you = 0). Today the simulated PvP ledger
   * (net/pvp-ledger.ts); the chain ledger replaces it here, in one line, behind the same SecretLedger interface.
   */
  constructor(search: string, seed?: number, pvp?: { ledger: SecretLedger }) {
    this.pvp = !!pvp;
    const q = new URLSearchParams(search);
    this.seed = seed ?? (q.has('seed') ? Number(q.get('seed')) >>> 0 : (Math.random() * 2 ** 32) >>> 0);
    const ob = q.get('onboard');
    let seen = false;
    try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch { /* storage blocked: treat as first match */ }
    this.onboarding = ob === '0' ? false : ob === '1' ? true : !seen;
    this.ledger = new SimulatedChainLedger(pvp ? pvp.ledger : new LocalLedger((this.seed * 7919 + 3) >>> 0), simOptionsFromUrl(search));
    this.off = this.ledger.on((e) => this.onChain(e));
    // Setup goes out at page load / match start; nothing waits for it except the first draft (DEALING state).
    this.matchReady = Match.create({ seed: this.seed, ledger: this.ledger, bots: pvp ? [false, false] : [false, true], remote: pvp ? [1] : [] }).then((m) => { this.match = m; return m; });
    this.matchReady.catch((err) => console.error('match setup failed', err));
  }

  private blank(): Slot { return { state: 'empty', card: null, note: '', since: 0 }; }
  markOnboarded(): void { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ } }

  on(fn: (e: ModelEvent) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: ModelEvent): void { for (const f of [...this.listeners]) { try { f(e); } catch (err) { console.error('flow listener failed', err); } } }
  dispose(): void { this.off(); this.ledger.dispose(); this.listeners.clear(); }

  // ---------- draft side ----------

  /** The player locked a secret pick: its slot turns SEALED at once (the chain result comes later as an event). */
  lockSecret(kind: SecretKind): void {
    this.slots[kind] = { state: 'sealed', card: null, note: kind === 'vulnerability' ? 'opens during the fight' : 'burn check', since: nowS() };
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

  // ---------- fight side ----------

  async recordBattle(b: BattleResult, round: number): Promise<Seat | null> {
    const m = this.match as Match;
    for (const r of b.records) { this.recs.push(r); this.allRecs.push({ round, r }); }
    const done = await m.recordBattle(b);
    if (done !== null) {
      // The ledger emitted report.sent inside recordBattle; make sure the row exists even if the event order changes.
      const rows = this.recs;
      this.recs = [];
      if (!this.hints.has(round)) this.hints.set(round, this.newRow(round, rows));
      else this.hints.get(round)!.recs = rows;
    }
    return done;
  }

  private newRow(round: number, recs: KillRecord[]): HintRow {
    const kills = recs.filter((r) => !r.selfOut && r.killer === 0).length;
    return { round, state: kills ? 'pending' : 'none', kills, bits: [], since: nowS(), recs };
  }

  /** Local rows of the ticker: computed here from my opened cards and public kill facts, no chain wait. */
  localRows(round: number): { vuln: number | null; mission: number | null; missionTotal: number | null; cap: number } {
    const row = this.hints.get(round);
    const myV = this.slots.vulnerability.card;
    const myM = this.slots.mission.card;
    const vm = myV ? patternMask(CARD_BY_ID[myV]) : 0;
    const mm = myM ? patternMask(CARD_BY_ID[myM]) : 0;
    const recs = row?.recs ?? [];
    const vuln = myV ? recs.filter((r) => r.killer === 1 && r.victim === 0 && (r.mask & vm) !== 0).length : null;
    const mine = (rec: KillRecord) => rec.killer === 0 && rec.victim === 1 && (rec.mask & mm) !== 0;
    const mission = myM && round >= 2 ? recs.filter(mine).length : null;
    const total = myM ? Math.min(SCORING.missionCap, this.allRecs.filter((x) => x.round >= 2 && x.round <= round && mine(x.r)).length) : null;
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
    this.emit({ t: 'chain', e });
    switch (e.t) {
      case 'match.setupSent': this.setup.sent = true; this.emit({ t: 'setup' }); break;
      case 'match.created': this.setup.created = true; this.emit({ t: 'setup' }); break;
      case 'deals.secretReady': this.setup.ready = true; this.emit({ t: 'setup' }); break;
      case 'tx.retry': this.chainErr = `${e.label}: ${simulated ? 'local retry' : 'tx dropped, re-sending'} #${e.attempt + 1}`; if (e.label === 'setup') this.setup.retry = e.attempt; this.emit({ t: 'setup' }); break;
      case 'decrypt.retry': this.chainErr = `${e.label}: ${simulated ? 'local retry' : 'relayer slow, retrying'} #${e.attempt + 1}`; break;
      case 'job.stage': if (e.stage === 'done') this.chainErr = null; break;
      case 'card.ready': this.onCard(e); break;
      case 'burn.revealed': this.onBurn(e); break;
      case 'botStyle.ready': this.botStyle = e.style; this.emit({ t: 'bot', style: e.style }); break;
      case 'report.sent': if (!this.hints.has(e.round)) this.hints.set(e.round, this.newRow(e.round, this.recs.slice())); break;
      case 'hint.ready': this.onHint(e.round, e.hints); break;
      case 'outcome.ready': this.outcome = e.winner; break;
      case 'breakdown.ready': this.settleLines = e.lines; break;
      case 'settled': this.verified = true; break;
      default: break;
    }
  }

  private onCard(e: Extract<ChainEvent, { t: 'card.ready' }>): void {
    const kind = e.kind;
    const name = e.card ? CARD_BY_ID[e.card].name : '';
    const text = e.card ? cardRule(CARD_BY_ID[e.card].text, this.ledger.kind) : '';
    if (!e.card) {
      // Burned Intrigue: nobody gets one.
      this.slots[kind] = { state: 'none', card: null, note: 'burned', since: nowS() };
      this.emit({ t: 'slot', kind });
      return;
    }
    this.slots[kind] = { state: 'known', card: e.card, note: '', since: nowS() };
    this.emit({ t: 'slot', kind });
    if (kind === 'vulnerability') {
      this.banner('private', false, '🔒 ONLY YOU', `Your Vulnerability: ${name.toUpperCase()} — ${text} ${this.pvp ? 'Your opponent' : 'The bot'} scores hidden points when it happens.`);
    } else if (e.replacement) {
      this.banner('private', false, '🔒 ONLY YOU', `Your hidden new ${kind === 'mission' ? 'Mission' : 'Intrigue'}: ${name.toUpperCase()} — the bot knows only that it is not the burned one.`);
    } else {
      if (this.pvp) this.banner('private', true, '🔒 ONLY YOU', `Your ${kind === 'mission' ? 'Mission' : 'Intrigue'}: ${name.toUpperCase()} — sealed (simulated ledger). A burn is checked at settlement.`);
      else this.banner('private', true, '🔒 ONLY YOU', `No burn: your ${kind === 'mission' ? 'Mission' : 'Intrigue'} ${name.toUpperCase()} is ${this.ledger.kind === 'chain' ? 'sealed on chain' : 'set in the local ledger'} ✓`);
    }
  }

  private onBurn(e: Extract<ChainEvent, { t: 'burn.revealed' }>): void {
    if (!e.card) return;
    const name = CARD_BY_ID[e.card].name.toUpperCase();
    if (e.kind === 'mission') {
      this.slots.mission = { state: 'burned', card: null, note: 'burned · new one dealing', since: nowS() };
      this.emit({ t: 'slot', kind: 'mission' });
      this.banner('public', false, 'BURNED', `${name} — you both picked it`);
    } else {
      this.banner('public', false, 'BURNED', `${name} — nobody gets an Intrigue`);
    }
  }

  private onHint(round: number, hints: FightHint[]): void {
    const row = this.hints.get(round);
    if (!row) return;
    row.bits = hints.filter((h) => h.role === 'killer').map((h) => !!h.vulnHit);
    row.kills = row.bits.length;
    row.state = row.kills ? 'ready' : 'none';
    const late = !this.visibleHints.has(round);
    if (late && row.kills) {
      this.banner('hint', true, `🔒 HINT · FIGHT ${round}`, row.bits.map((b) => (b ? '●' : '○')).join(' '));
    }
    this.emit({ t: 'hint', round, late });
  }
}
