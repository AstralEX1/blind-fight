// Match layer: the 6-round schedule, public pools, drafts, round results, hint events and settlement.
// Pure logic, no Phaser. All secret state lives behind SecretLedger; this module never reads a secret card of a seat it
// does not view, and a match with no viewed seats (bot vs bot) never reads one at all.
import type { Stats } from './constants';
import { DRAFT, SCORING, type CardRow } from './carddata';
import { OFFLINE_VERSION, tableFor } from './practice-cards';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleOutcome } from './ledger';
import { packRecord, type KillRecord } from './killfacts';
import { dealPools, seededRng, type Pools } from './pools';
import { buildStats } from './upgrades';
import { CARD_BY_ID } from './carddata';
import { STARTERS, botStarter, offerPowers, practiceStats } from './builds';
import type { StarterId } from './starters';

export type DraftCategory = 'vulnerability' | 'mission' | 'upgrade' | 'curse' | 'intrigue';

/** The fixed schedule, read from cards-data.json `draft`. */
export const SCHEDULE: DraftCategory[] = (() => {
  const s: DraftCategory[] = [];
  const put = (round: number, c: DraftCategory) => { s[round - 1] = c; };
  put(DRAFT.vulnerability.round, 'vulnerability');
  put(DRAFT.mission.round, 'mission');
  for (const r of DRAFT.upgrade.rounds) put(r, 'upgrade');
  put(DRAFT.curse.round, 'curse');
  put(DRAFT.intrigue.round, 'intrigue');
  return s;
})();
export const ROUNDS = SCORING.rounds;
/** A round ends when a seat has won this many battles (first to 2 kills). */
export const BATTLES_TO_WIN_ROUND = 2;

/** One battle of a round: the kill records of its world and the battle points (both seats on a double kill, none on a draw). */
export interface BattleResult {
  records: KillRecord[];
  points: [number, number];
}

export type MatchEvent =
  | { t: 'draft'; round: number; category: DraftCategory; shown: string[] }
  | { t: 'upgrade'; round: number; seat: Seat; card: string }
  | { t: 'curse'; round: number; seat: Seat; card: string }
  | { t: 'battle'; round: number; points: [number, number]; kills: number }
  | { t: 'round'; round: number; winner: Seat; wins: [number, number] }
  /** Private: only emitted for seats listed in `viewSeats`. */
  | { t: 'hint'; round: number; seat: Seat; hint: FightHint & { mask: number } }
  | { t: 'settled'; winner: Seat; wins: [number, number] };

export interface MatchOptions {
  seed: number;
  ledger: SecretLedger;
  /** Seats played by the bot: their secret choices come from the ledger policy, their public choices from a local RNG. */
  bots: [boolean, boolean];
  /** Seats whose secrets and hints this client may read (a human seat). Default: none. */
  viewSeats?: Seat[];
  /**
   * Seats played by another client (PvP): that client locks its own secret picks on the ledger (on chain: msg.sender),
   * so this Match never calls lock() for them and never learns their slot. Their public picks still come in `picks`.
   */
  remote?: Seat[];
}

export type Picks = [number | null | undefined, number | null | undefined];


export class Match {
  readonly seed: number;
  /** Public pools: the local shuffle of `seed`, or the pools a chain ledger dealt from its on-chain seeds (IC-1). */
  pools: Pools;
  readonly events: MatchEvent[] = [];
  /** 1-based round of the draft or fight in progress; ROUNDS + 1 after the last fight. */
  round = 1;
  phase: 'draft' | 'fight' | 'settle' | 'done' = 'draft';
  wins: [number, number] = [0, 0];
  roundWinners: Seat[] = [];
  /** Public cards each seat holds (Upgrades by draft order, then the Curse). */
  upgrades: [string[], string[]] = [[], []];
  curse: [string | null, string | null] = [null, null];
  /** Every kill record of the match, in order, with its round (public). */
  killLog: { round: number; record: KillRecord }[] = [];
  outcome: SettleOutcome | null = null;

  private battlePts: [number, number] = [0, 0];
  private firstScorer: Seat | null = null;
  private roundRecords: KillRecord[] = [];
  private battlesPlayed = 0;
  get nextBattleNumber(): number { return this.battlesPlayed + 1; }
  private readonly botRng: [() => number, () => number];
  private readonly view: Set<Seat>;
  private readonly remote: Set<Seat>;
  private readonly ledger: SecretLedger;
  private readonly bots: [boolean, boolean];

  private constructor(o: MatchOptions) {
    this.seed = o.seed;
    this.ledger = o.ledger;
    this.bots = o.bots;
    this.view = new Set(o.viewSeats ?? []);
    this.remote = new Set(o.remote ?? []);
    this.pools = dealPools(o.seed);
    this.botRng = [seededRng(o.seed, 40), seededRng(o.seed, 41)];
  }

  static async create(o: MatchOptions): Promise<Match> {
    const m = new Match(o);
    const dealt = await o.ledger.deal(m.pools);
    if (dealt) m.pools = dealt;
    m.openDraft();
    return m;
  }

  private kits: readonly [StarterId, StarterId] | null = null;
  get starters() { return this.kits; }

  /** A public pre-match choice for local practice only. Never part of the secret slot sequence. */
  chooseStarter(id: StarterId): void {
    if (this.pools.version !== OFFLINE_VERSION || this.kits || this.round !== 1 || this.phase !== 'draft' || !STARTERS.includes(id)) {
      throw new Error('Invalid starter selection');
    }
    this.kits = [id,botStarter(this.seed)];
  }

  private firstPickDone = false;
  get doubleDraft(): boolean { return this.round === 4 || this.round === 5; }
  get category(): DraftCategory {
    if (!this.firstPickDone && this.doubleDraft) return this.round === 4 ? 'vulnerability' : 'mission';
    return SCHEDULE[this.round - 1];
  }

  /** Public ids of the cards shown in the current draft. */
  shown(): string[] {
    return this.shownRows().map((c) => c.id);
  }
  private shownRows(): CardRow[] {
    const cat = this.category;
    if (cat === 'upgrade' && this.kits) {
      const previous = this.round === 5 ? (this.upgrades[0][0] ?? null) : undefined;
      return offerPowers(this.seed,this.kits[0],previous).map(id=>CARD_BY_ID[id]);
    }
    const t = tableFor(this.pools, cat);
    const idx = cat === 'vulnerability' && this.round === 4 ? this.pools.vulnerability2
      : cat === 'mission' ? (this.round === 5 ? this.pools.mission2 : this.pools.mission.shown)
      : cat === 'upgrade' ? this.pools.upgrade[DRAFT.upgrade.rounds.indexOf(this.round)]
      : this.pools[cat];
    return idx.map((i) => t[i]);
  }
  private openDraft(): void {
    this.phase = 'draft';
    this.events.push({ t: 'draft', round: this.round, category: this.category, shown: this.shown() });
  }

  /**
   * Run the draft of the current round. `picks[seat]` is the slot a human seat chose (one of the shown cards);
   * null skips an Upgrade. Bot seats ignore `picks`. Returns the public reveal (null for an Upgrade).
   */
  async draft(picks: Picks = [undefined, undefined]): Promise<DraftReveal | null> {
    if (this.phase !== 'draft') throw new Error('not in a draft');
    const cat = this.category;
    const round = this.round;
    let reveal: DraftReveal | null = null;
    if (cat === 'upgrade' || cat === 'curse') {
      const shown = this.shown();
      const slot = ([0, 1] as Seat[]).map((s): number | null => {
        if (this.bots[s]) return Math.floor(this.botRng[s]() * shown.length);
        const p = picks[s];
        if (p === undefined || (p === null && cat === 'curse') || (p !== null && (!Number.isInteger(p) || p < 0 || p >= shown.length))) throw new Error(`seat ${s} has no pick`);
        return p;
      });
      if (cat === 'curse') {
        const curse: [string, string] = [shown[slot[1]!], shown[slot[0]!]];
        this.curse = curse;
        reveal = { kind: cat, curse };
        for (const seat of [0, 1] as const) this.events.push({ t: 'curse', round, seat, card: curse[seat] });
      } else {
        for (const seat of [0, 1] as const) {
          const k = slot[seat];
          if (k === null) continue;
          this.upgrades[seat].push(shown[k]);
          this.events.push({ t: 'upgrade', round, seat, card: shown[k] });
        }
      }
    } else {
      const kind = cat as LedgerKind;
      for (const s of [0, 1] as Seat[]) {
        if (this.bots[s]) await this.ledger.lockBot(s, kind);
        else if (this.remote.has(s)) continue;
        else {
          const p = picks[s];
          if (p === undefined || p === null) throw new Error(`seat ${s} has no pick`);
          await this.ledger.lock(s, kind, p, round);
        }
      }
      reveal = await this.ledger.resolve(kind, round);
      if (this.doubleDraft && !this.firstPickDone) {
        this.firstPickDone = true;
        this.openDraft();
        return reveal;
      }
    }
    this.phase = 'fight';
    return reveal;
  }

  /** The Stats of a seat for the fight now: every public Upgrade and the Curse. */
  statsOf(seat: Seat): Stats {
    const ids = [...this.upgrades[seat]];
    const c = this.curse[seat];
    if (c) ids.push(c);
    return this.kits ? practiceStats(this.kits[seat],ids) : buildStats(ids);
  }

  /** Owner-only read of a seat's secret cards. Throws for a seat this client does not view. */
  async mySecrets(seat: Seat): Promise<SeatSecrets> {
    if (!this.view.has(seat)) throw new Error(`seat ${seat} is not viewed by this client`);
    return this.ledger.secretsOf(seat);
  }

  /**
   * Add one finished battle. When a seat reaches BATTLES_TO_WIN_ROUND the round ends: the fight is reported to the ledger
   * in one call and the hints of the viewed seats are read. Returns the round winner or null while the round goes on.
   */
  async recordBattle(b: BattleResult): Promise<Seat | null> {
    if (this.phase !== 'fight') throw new Error('not in a fight');
    this.battlesPlayed++;
    for (const r of b.records) {
      this.roundRecords.push(r);
      this.killLog.push({ round: this.round, record: r });
    }
    // Both peers see the same record order, but each sees themselves as seat 0.
    // In a double KO, use that order before falling back to the points-only rule.
    if (this.firstScorer === null && b.points[0] && b.points[1] && b.records.length) {
      this.firstScorer = b.records[0].killer;
    }
    for (const s of [0, 1] as Seat[]) {
      this.battlePts[s] += b.points[s];
      if (b.points[s] > 0 && this.firstScorer === null) this.firstScorer = s;
    }
    this.events.push({ t: 'battle', round: this.round, points: b.points, kills: b.records.length });
    const [a, c] = this.battlePts;
    if (a < BATTLES_TO_WIN_ROUND && c < BATTLES_TO_WIN_ROUND) return null;
    // Both reach the target in one double-kill battle: the seat that scored first in the round takes it.
    const winner: Seat = a === c ? (this.firstScorer as Seat) : a > c ? 0 : 1;
    await this.endRound(winner);
    return winner;
  }

  private async endRound(winner: Seat): Promise<void> {
    const round = this.round;
    const packed = this.roundRecords.map(packRecord);
    await this.ledger.reportFight(round, packed, winner);
    for (const s of this.view) {
      for (const h of await this.ledger.hintsOf(s, round)) {
        this.events.push({ t: 'hint', round, seat: s, hint: { ...h, mask: this.roundRecords[h.kill].mask } });
      }
    }
    this.wins[winner]++;
    this.roundWinners.push(winner);
    this.events.push({ t: 'round', round, winner, wins: [this.wins[0], this.wins[1]] });
    this.battlePts = [0, 0];
    this.firstScorer = null;
    this.roundRecords = [];
    if (round >= ROUNDS) { this.round = ROUNDS + 1; this.phase = 'settle'; return; }
    this.round++;
    this.firstPickDone = false;
    this.openDraft();
  }

  async settle(): Promise<SettleOutcome> {
    if (this.phase !== 'settle') throw new Error('the match is not over');
    const out = await this.ledger.settle({ wins: [this.wins[0], this.wins[1]], lastRoundWinner: this.roundWinners[ROUNDS - 1] });
    this.outcome = out;
    this.phase = 'done';
    this.events.push({ t: 'settled', winner: out.winner, wins: [this.wins[0], this.wins[1]] });
    return out;
  }
}
