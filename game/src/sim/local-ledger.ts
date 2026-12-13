// LocalLedger: plaintext in-memory SecretLedger for bot mode, tests and the UI before the contract exists.
// It follows CARDS.md section 5 line by line. Constants come from cards-data.json.
import { SCORING, patternMask } from './carddata';
import { DISPLAY_CARDS, FINALE_POINTS, practicePools, tableFor } from './practice-cards';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleLines, SettleOutcome } from './ledger';
import { seededRng, type Pools } from './pools';
import { unpackRecord } from './killfacts';

const other = (s: Seat): Seat => (s === 0 ? 1 : 0);
interface Locked { slot?: number }

export class LocalLedger implements SecretLedger {
  private pools!: Pools;
  private rng: () => number;
  private jackpot: [boolean, boolean] = [false, false];
  private renewed = new Set<LedgerKind>();
  private locked: Record<LedgerKind, [Locked, Locked]> = { vulnerability: [{}, {}], mission: [{}, {}], intrigue: [{}, {}] };
  private held: Record<Seat, SeatSecrets> = { 0: {}, 1: {} };
  private resolved = new Set<number>();
  private fights: { round: number; records: number[] }[] = [];
  private hints = new Map<string, FightHint[]>();
  private dealt = false;

  /** `secretSeed` is the stand-in for FHE.rand: private, never shown to the match layer. */
  constructor(secretSeed = 1, private readonly deck: 'standard' | 'practice' = 'standard') {
    this.rng = seededRng(secretSeed, 99);
  }

  async deal(pools: Pools): Promise<Pools | void> {
    if (this.dealt) throw new Error('already dealt');
    this.pools = this.deck === 'practice' ? practicePools(pools) : pools;
    this.dealt = true;
    this.jackpot = [this.rng() < .5, this.rng() < .5];
    if (this.deck === 'practice') return this.pools;
  }

  private shown(kind: LedgerKind): number[] {
    if (kind === 'mission') return this.renewed.has(kind) ? this.pools.mission2 : this.pools.mission.shown;
    if (kind === 'vulnerability') return this.renewed.has(kind) ? this.pools.vulnerability2 : this.pools.vulnerability;
    return this.pools.intrigue;
  }
  private cardOf(kind: LedgerKind, dealIndex: number): string {
    return tableFor(this.pools, kind)[dealIndex].id;
  }

  async lock(seat: Seat, kind: LedgerKind, slot: number): Promise<void> {
    if (!this.dealt) throw new Error('not dealt');
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.shown(kind).length) throw new Error(`bad slot ${slot} for ${kind}`);
    if (this.locked[kind][seat].slot !== undefined) throw new Error(`${kind} already locked by seat ${seat}`);
    this.locked[kind][seat].slot = slot;
  }

  async lockBot(seat: Seat, kind: LedgerKind): Promise<void> {
    await this.lock(seat, kind, Math.floor(this.rng() * this.shown(kind).length));
  }

  async resolve(kind: LedgerKind, round: number): Promise<DraftReveal> {
    const [a, b] = this.locked[kind];
    if (a.slot === undefined || b.slot === undefined) throw new Error(`${kind}: both seats must lock first`);
    const expected = kind === 'intrigue' ? 6 : kind === 'mission' ? (this.renewed.has(kind) ? 5 : 2) : (this.renewed.has(kind) ? 4 : 1);
    if (round !== expected || this.resolved.has(round)) throw new Error(`unexpected ${kind} draft in round ${round}`);
    const offered = this.shown(kind);
    this.held[0][kind] = this.cardOf(kind, offered[a.slot]);
    this.held[1][kind] = this.cardOf(kind, offered[b.slot]);
    this.resolved.add(round);
    this.renewed.add(kind);
    this.locked[kind] = [{}, {}];
    return { kind };
  }

  async secretsOf(seat: Seat): Promise<SeatSecrets> {
    return { ...this.held[seat] };
  }

  async reportFight(round: number, records: number[]): Promise<void> {
    if (this.fights.some((f) => f.round === round)) throw new Error(`round ${round} already reported`);
    this.fights.push({ round, records: [...records] });
    const vul = (s: Seat) => this.mask('vulnerability', s);
    const mis = (s: Seat) => this.mask('mission', s);
    const h: [FightHint[], FightHint[]] = [[], []];
    records.forEach((u, i) => {
      const { killer, mask, selfOut } = unpackRecord(u);
      if (selfOut) return;
      const victim = other(killer);
      const vulnHit = (vul(victim) & mask) !== 0;
      const missionPlus = (this.deck === 'practice' || round >= 2) && (mis(killer) & mask) !== 0;
      h[killer].push({ kill: i, role: 'killer', vulnHit, missionPlus });
      h[victim].push({ kill: i, role: 'victim', vulnWasHit: vulnHit });
    });
    this.hints.set(`0:${round}`, h[0]);
    this.hints.set(`1:${round}`, h[1]);
  }

  async hintsOf(seat: Seat, round: number): Promise<FightHint[]> {
    return [...(this.hints.get(`${seat}:${round}`) ?? [])];
  }

  private mask(kind: 'vulnerability' | 'mission', seat: Seat): number {
    const id = this.held[seat][kind];
    return id ? patternMask(DISPLAY_CARDS[id]) : 0;
  }
  private holds(seat: Seat, id: string): boolean {
    return this.held[seat].intrigue === id;
  }

  async settle(input: SettleInput): Promise<SettleOutcome> {
    const S = SCORING;
    // 5.1 counters, per credited kill.
    const hitsOn: [number, number] = [0, 0];
    const missionKills: [number, number] = [0, 0];
    const r6Kills = [0, 0];
    const finalKOs = [0, 0], doubleMatch = [false, false];
    let lastKiller: Seat | null = null;
    for (const f of this.fights) {
      for (const [i, u] of f.records.entries()) {
        const { killer, selfOut } = unpackRecord(u);
        if (selfOut) continue;
        const victim = other(killer);
        // A later draft must never rescore an earlier fight. Use the answer recorded at report time.
        const answer = this.hints.get(`${killer}:${f.round}`)?.find((h) => h.kill === i);
        if (f.round === S.rounds && this.deck === 'practice') {
          finalKOs[killer]++;
          if (answer?.missionPlus && answer.vulnHit) doubleMatch[killer] = true;
        }
        if (answer?.vulnHit) hitsOn[victim]++;
        if (answer?.missionPlus) {
          missionKills[killer]++;
          if (f.round === S.rounds) r6Kills[killer]++;
        }
        lastKiller = killer;
      }
    }
    // 5.2 settlement, fixed order, same work for every card.
    const total: [number, number] = [0, 0];
    const roundPts: [number, number] = [0, 0];
    const vuln: [number, number] = [0, 0];
    const mission: [number, number] = [0, 0];
    const bonus: [number, number] = [0, 0];
    const counted: SettleLines['counted'] = this.deck==='practice' ? {missions:[0,0],losses:[0,0]} : undefined;
    for (const p of [0, 1] as Seat[]) {
      const q = other(p);
      const sel = (cond: boolean, a: number, b = 0) => (cond ? a : b);
      // D5 credits the attacker. Offline play charges the same amount to the
      // victim instead. This preserves both the score margin and tie-breaks.
      const victim = this.deck === 'practice' ? p : q;
      const attacker = other(victim);
      const charged = Math.max(0, hitsOn[victim] - sel(this.holds(victim, 'int_insurance'), 1));
      const cost = charged * (S.vulnHit + sel(this.holds(attacker, 'int_bounty'), S.bountyBonus));
      vuln[p] = this.deck === 'practice' && cost > 0 ? -cost : cost;
      const cap = sel(this.holds(q, 'int_sabotage'), S.missionCapSabotaged, S.missionCap);
      const paid = Math.min(missionKills[p], cap);
      if (counted) {
        counted.missions[p] = paid;
        counted.losses[p] = charged;
      }
      mission[p] = paid * S.missionKill * sel(this.holds(p, 'int_all_in') && r6Kills[p] > 0, 2, 1);
      bonus[p] =
        sel(this.holds(p, 'int_double_match') && doubleMatch[p], FINALE_POINTS) +
        sel(this.holds(p, 'int_shutout') && finalKOs[p] > 0 && finalKOs[q] === 0, FINALE_POINTS) +
        sel(this.holds(p, 'int_comeback') && input.wins[p] < input.wins[q], S.comeback) +
        sel(this.holds(p, 'int_final_blow') && lastKiller === p, S.finalBlow) +
        sel(this.holds(p, 'int_clean_sheet') && hitsOn[p] <= S.cleanSheetMaxHits, S.cleanSheet) +
        sel(this.holds(p, 'int_jackpot') && this.jackpot[p], S.jackpot) +
        sel(this.holds(q, 'int_all_in') && r6Kills[q] === 0, S.allInFail);
      roundPts[p] = S.roundWin * input.wins[p];
      total[p] = roundPts[p] + vuln[p] + mission[p] + bonus[p];
    }
    let winner: Seat;
    if (total[0] !== total[1]) winner = total[0] > total[1] ? 0 : 1;
    else if (input.wins[0] !== input.wins[1]) winner = input.wins[0] > input.wins[1] ? 0 : 1;
    else winner = input.lastRoundWinner;
    const debug: SettleLines = { total, roundPts, vuln, mission, bonus, hitsOn, missionKills };
    if (counted) debug.counted = counted;
    else {
      const paid = (seat: Seat) => Math.max(0, hitsOn[seat] - Number(this.holds(seat, 'int_insurance')));
      debug.paidHitsOn = [paid(0), paid(1)];
    }
    return { winner, debug };
  }

  /** Test helper: the cards the settlement will use. Not part of SecretLedger. */
  peekAllForTests(): Record<Seat, SeatSecrets> & { jackpot: [boolean, boolean] } {
    return { 0: { ...this.held[0] }, 1: { ...this.held[1] }, jackpot: [...this.jackpot] };
  }
}
