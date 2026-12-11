// LocalLedger: plaintext in-memory SecretLedger for bot mode, tests and the UI before the contract exists.
// It follows CARDS.md section 5 line by line. Constants come from cards-data.json.
import { CARD_BY_ID, SCORING, dealTable, patternMask, type CardCategory } from './carddata';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleLines, SettleOutcome } from './ledger';
import { seededRng, type Pools } from './pools';
import { unpackRecord } from './killfacts';

const other = (s: Seat): Seat => (s === 0 ? 1 : 0);
const KINDS: LedgerKind[] = ['vulnerability', 'mission', 'curse', 'intrigue'];

interface Locked { slot?: number }

export class LocalLedger implements SecretLedger {
  private pools!: Pools;
  private rng: () => number;
  // Rolls dealt at setup, constant work: every seat gets every roll whether or not it is used.
  private coin: Record<'vulnerability' | 'curse', [number, number]> = { vulnerability: [0, 0], curse: [0, 0] };
  private reserveDraw: [number, number] = [0, 0];
  private jackpot: [boolean, boolean] = [false, false];
  private botRoll: Record<LedgerKind, [number, number]> = { vulnerability: [0, 0], mission: [0, 0], curse: [0, 0], intrigue: [0, 0] };
  private locked: Record<LedgerKind, [Locked, Locked]> = { vulnerability: [{}, {}], mission: [{}, {}], curse: [{}, {}], intrigue: [{}, {}] };
  private held: Record<Seat, SeatSecrets> = { 0: {}, 1: {} };
  private fights: { round: number; records: number[] }[] = [];
  private hints = new Map<string, FightHint[]>();
  private dealt = false;

  /** `secretSeed` is the stand-in for FHE.rand: private, never shown to the match layer. */
  constructor(secretSeed = 1) {
    this.rng = seededRng(secretSeed, 99);
  }

  async deal(pools: Pools): Promise<void> {
    if (this.dealt) throw new Error('already dealt');
    this.pools = pools;
    this.dealt = true;
    const bit = () => (this.rng() < 0.5 ? 0 : 1);
    const u = (n: number) => Math.floor(this.rng() * n);
    this.coin.vulnerability = [bit(), bit()];
    this.coin.curse = [bit(), bit()];
    this.reserveDraw = [u(4), u(4)];
    this.jackpot = [bit() === 1, bit() === 1];
    for (const k of KINDS) this.botRoll[k] = [u(4), u(4)];
  }

  private shown(kind: LedgerKind): number[] {
    if (kind === 'mission') return this.pools.mission.shown;
    if (kind === 'curse') return this.pools.curse;
    if (kind === 'vulnerability') return this.pools.vulnerability;
    return this.pools.intrigue;
  }
  private cardOf(kind: LedgerKind, dealIndex: number): string {
    return dealTable(kind as CardCategory)[dealIndex].id;
  }

  async lock(seat: Seat, kind: LedgerKind, slot: number): Promise<void> {
    if (!this.dealt) throw new Error('not dealt');
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.shown(kind).length) throw new Error(`bad slot ${slot} for ${kind}`);
    if (this.locked[kind][seat].slot !== undefined) throw new Error(`${kind} already locked by seat ${seat}`);
    this.locked[kind][seat].slot = slot;
  }

  async lockBot(seat: Seat, kind: LedgerKind): Promise<void> {
    // Published policy: value 0-2 = slot, 3 = no preference -> slot 0. For a 4-slot pool all four values are slots.
    const v = this.botRoll[kind][seat];
    const n = this.shown(kind).length;
    await this.lock(seat, kind, v < n ? v : 0);
  }

  async resolve(kind: LedgerKind, _round: number): Promise<DraftReveal> {
    const [a, b] = this.locked[kind];
    if (a.slot === undefined || b.slot === undefined) throw new Error(`${kind}: both seats must lock first`);
    const shown = this.shown(kind);
    if (kind === 'vulnerability' || kind === 'curse') {
      // Ban 1, random 1 of the 2 left by the seat's coin.
      const out: string[] = [];
      for (const seat of [0, 1] as Seat[]) {
        const left = shown.map((_, i) => i).filter((i) => i !== this.locked[kind][seat].slot);
        const card = this.cardOf(kind, shown[left[this.coin[kind][seat]]]);
        out.push(card);
        if (kind === 'vulnerability') this.held[seat].vulnerability = card;
      }
      return kind === 'curse' ? { kind, curse: [out[0], out[1]] } : { kind };
    }
    if (a.slot === b.slot) {
      const burned = { slot: a.slot, card: this.cardOf(kind, shown[a.slot]) };
      if (kind === 'mission') {
        // Each seat gets a hidden replacement from the reserve (the two seats may get the same card).
        for (const seat of [0, 1] as Seat[]) this.held[seat].mission = this.cardOf('mission', this.pools.mission.reserve[this.reserveDraw[seat]]);
      }
      return { kind, burned };
    }
    for (const seat of [0, 1] as Seat[]) {
      const card = this.cardOf(kind, shown[this.locked[kind][seat].slot as number]);
      if (kind === 'mission') this.held[seat].mission = card;
      else this.held[seat].intrigue = card;
    }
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
      const missionPlus = round >= 2 && (mis(killer) & mask) !== 0;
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
    return id ? patternMask(CARD_BY_ID[id]) : 0;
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
    let lastKiller: Seat | null = null;
    for (const f of this.fights) {
      for (const u of f.records) {
        const { killer, mask, selfOut } = unpackRecord(u);
        if (selfOut) continue;
        const victim = other(killer);
        if ((this.mask('vulnerability', victim) & mask) !== 0) hitsOn[victim]++;
        if (f.round >= 2 && (this.mask('mission', killer) & mask) !== 0) {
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
    for (const p of [0, 1] as Seat[]) {
      const q = other(p);
      const sel = (cond: boolean, a: number, b = 0) => (cond ? a : b);
      const paidHits = hitsOn[q] - sel(this.holds(q, 'int_insurance') && hitsOn[q] > 0, 1);
      vuln[p] = paidHits * sel(this.holds(p, 'int_bounty'), S.vulnHit + S.bountyBonus, S.vulnHit);
      const cap = sel(this.holds(q, 'int_sabotage'), S.missionCapSabotaged, S.missionCap);
      const paid = Math.min(missionKills[p], cap);
      mission[p] = paid * S.missionKill * sel(this.holds(p, 'int_all_in') && r6Kills[p] > 0, 2, 1);
      bonus[p] =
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
    return { winner, debug };
  }

  /** Test helper: the cards the settlement will use. Not part of SecretLedger. */
  peekAllForTests(): Record<Seat, SeatSecrets> & { jackpot: [boolean, boolean] } {
    return { 0: { ...this.held[0] }, 1: { ...this.held[1] }, jackpot: [...this.jackpot] };
  }
}
