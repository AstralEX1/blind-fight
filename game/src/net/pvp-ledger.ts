// PvP ledger, SIMULATED (kind 'simulated' in every label): the stand-in for the FHEVM contract until the chain ledger
// exists. Speaks real seats; the flow wraps it in MirrorLedger so "you" is local seat 0.
//
// What stays private and how (no chain yet, so no shared encrypted state):
//  - A secret pick (Vulnerability ban, Mission, Intrigue) stays in this browser. The room server and the opponent get
//    only a commitment keccak256(matchKey|kind|slot|salt) with the 'lock' message: never the slot, never a card id.
//  - Everything that needs only MY pick is exact now: my Vulnerability (my ban + my coin of the public-seed deal),
//    hints on kills against me, my Mission kills. What needs the opponent's secret pick (Mission/Intrigue burns, my
//    kills on THEIR Vulnerability) waits for settlement.
//  - Settlement: both clients reveal their slots and salts through the room only after round 6, check the other's
//    commitments, and run the same LocalLedger over the same public deal, picks and kill words: both get the same
//    winner. The room never computes or announces it.
// The deal's coins come from the public match seed, so a technical opponent could compute my Vulnerability candidates
// (2 of 3, not my ban). The chain ledger (FHE.rand) closes that; this file is replaced by it, one line in FlowModel.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { LocalLedger } from '../sim/local-ledger';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleOutcome } from '../sim/ledger';
import type { Pools } from '../sim/pools';

export type SecretPickKind = 'vulnerability' | 'mission' | 'intrigue';
export interface Reveal { picks: Partial<Record<SecretPickKind, number>>; salt: string }

const enc = new TextEncoder();
const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function commitOf(matchKey: string, kind: SecretPickKind, slot: number, salt: string): string {
  return '0x' + toHex(keccak_256(enc.encode(`${matchKey}|${kind}|${slot}|${salt}`)));
}
function randomSalt(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toHex(b);
}

/** Seed of the simulated deal: public (both clients must deal the same rolls). */
const dealSeed = (seed: number): number => (seed * 7919 + 3) >>> 0;

export interface PvpLedgerIo {
  /** A secret pick was locked here: send its commitment (and nothing else) to the room. */
  commit(kind: SecretPickKind, commit: string): void;
  /** After round 6: send my reveal, get the opponent's reveal and their commitments (in pick order). */
  exchange(mine: Reveal): Promise<{ reveal: Reveal; commits: Partial<Record<SecretPickKind, string>> }>;
}

export class PvpLedger implements SecretLedger {
  private pools!: Pools;
  /** Live view: my real picks, placeholder picks for the opponent (never the same slot as mine). */
  private live: LocalLedger;
  private mine: Partial<Record<SecretPickKind, number>> = {};
  private oppCurseBan: number | null = null;
  private salt = randomSalt();
  private fights: { round: number; words: number[] }[] = [];
  private order: LedgerKind[] = [];
  private readonly other: Seat;

  constructor(private seed: number, private matchKey: string, readonly me: Seat, private io: PvpLedgerIo) {
    this.live = new LocalLedger(dealSeed(seed));
    this.other = (1 - me) as Seat;
  }

  /** The public Curse ban of the opponent (relayed by the room). Must be set before the Curse resolves. */
  setOpponentCurseBan(slot: number): void { this.oppCurseBan = slot; }

  async deal(pools: Pools): Promise<void> {
    this.pools = pools;
    await this.live.deal(pools);
  }

  async lock(seat: Seat, kind: LedgerKind, slot: number): Promise<void> {
    if (seat !== this.me) throw new Error('PvP: a client locks only its own seat');
    await this.live.lock(seat, kind, slot);
    if (kind !== 'curse') {
      this.mine[kind] = slot;
      this.io.commit(kind, commitOf(this.matchKey, kind, slot, this.salt));
    }
  }
  async lockBot(): Promise<void> { throw new Error('PvP has no bot seat'); }

  async resolve(kind: LedgerKind, round: number): Promise<DraftReveal> {
    this.order.push(kind);
    if (kind === 'curse') {
      if (this.oppCurseBan === null) throw new Error('opponent Curse ban not relayed');
      await this.live.lock(this.other, kind, this.oppCurseBan);
      this.oppCurseBan = null;
      return this.live.resolve(kind, round);
    }
    const n = kind === 'mission' ? this.pools.mission.shown.length : kind === 'vulnerability' ? this.pools.vulnerability.length : this.pools.intrigue.length;
    const placeholder = ((this.mine[kind] ?? 0) + 1) % n;
    await this.live.lock(this.other, kind, placeholder);
    await this.live.resolve(kind, round);
    return { kind }; // a burn needs the opponent's pick: it is settled at the end
  }

  async secretsOf(seat: Seat): Promise<SeatSecrets> {
    return seat === this.me ? this.live.secretsOf(seat) : {};
  }

  async reportFight(round: number, records: number[]): Promise<void> {
    this.fights.push({ round, words: [...records] });
    await this.live.reportFight(round, records);
  }

  async hintsOf(seat: Seat, round: number): Promise<FightHint[]> {
    if (seat !== this.me) return [];
    // Hints about the opponent's Vulnerability need their secret: none before settlement.
    return (await this.live.hintsOf(seat, round)).map((h) => (h.role === 'killer' ? { ...h, vulnHit: undefined } : h)).filter((h) => h.role === 'victim' || h.missionPlus);
  }

  async settle(input: SettleInput): Promise<SettleOutcome> {
    const { reveal, commits } = await this.io.exchange({ picks: { ...this.mine }, salt: this.salt });
    for (const k of ['vulnerability', 'mission', 'intrigue'] as SecretPickKind[]) {
      const slot = reveal.picks[k];
      if (slot === undefined) throw new Error(`opponent revealed no ${k}`);
      if (commits[k] !== commitOf(this.matchKey, k, slot, reveal.salt)) throw new Error(`opponent's ${k} reveal does not match the commitment`);
    }
    const full = new LocalLedger(dealSeed(this.seed));
    await full.deal(this.pools);
    const curse = this.order.includes('curse');
    let r = 0;
    for (const kind of this.order) {
      r++;
      if (kind === 'curse') continue;
      const k = kind as SecretPickKind;
      await full.lock(this.me, k, this.mine[k] as number);
      await full.lock(this.other, k, reveal.picks[k] as number);
      await full.resolve(k, r);
    }
    void curse;
    for (const f of this.fights) await full.reportFight(f.round, f.words);
    return full.settle(input);
  }
}
