// PvP practice: each browser commits to five private choices. They exchange the slots and salt only after play.
// Both browsers replay the reports against the picks that were active in each fight. The room only handles public effects.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { LocalLedger } from '../sim/local-ledger';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleOutcome } from '../sim/ledger';
import type { Pools } from '../sim/pools';

export type SecretPickKind = LedgerKind | 'vulnerability2' | 'mission2';
const PRIVATE_ROUNDS: Partial<Record<number, LedgerKind>> = { 1: 'vulnerability', 2: 'mission', 4: 'vulnerability', 5: 'mission', 6: 'intrigue' };
const pickKey = (kind: LedgerKind, round: number): SecretPickKind => round === 4 ? 'vulnerability2' : round === 5 ? 'mission2' : kind;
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
  private salt = randomSalt();
  private fights: { round: number; words: number[] }[] = [];
  private readonly other: Seat;

  constructor(private seed: number, private matchKey: string, readonly me: Seat, private io: PvpLedgerIo) {
    this.live = new LocalLedger(dealSeed(seed));
    this.other = (1 - me) as Seat;
  }

  async deal(pools: Pools): Promise<void> {
    this.pools = pools;
    await this.live.deal(pools);
  }

  async lock(seat: Seat, kind: LedgerKind, slot: number, round?: number): Promise<void> {
    if (seat !== this.me || !round) throw new Error('PvP: missing seat or round');
    await this.live.lock(seat, kind, slot);
    const key = pickKey(kind, round);
    this.mine[key] = slot;
    this.io.commit(key, commitOf(this.matchKey, key, slot, this.salt));
  }
  async lockBot(): Promise<void> { throw new Error('PvP has no bot seat'); }

  async resolve(kind: LedgerKind, round: number): Promise<DraftReveal> {
    // Direct picks are independent. A placeholder never enters settlement or a visible opponent hint.
    await this.live.lock(this.other, kind, 0);
    await this.live.resolve(kind, round);
    return { kind };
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
    for (const k of ['vulnerability', 'mission', 'vulnerability2', 'mission2', 'intrigue'] as SecretPickKind[]) {
      const slot = reveal.picks[k];
      if (slot === undefined) throw new Error(`opponent revealed no ${k}`);
      if (commits[k] !== commitOf(this.matchKey, k, slot, reveal.salt)) throw new Error(`opponent's ${k} reveal does not match the commitment`);
    }
    const full = new LocalLedger(dealSeed(this.seed));
    await full.deal(this.pools);
    for (const f of this.fights) {
      const kind = PRIVATE_ROUNDS[f.round];
      if (kind) {
        const key = pickKey(kind, f.round);
        await full.lock(this.me, kind, this.mine[key]!);
        await full.lock(this.other, kind, reveal.picks[key]!);
        await full.resolve(kind, f.round);
      }
      await full.reportFight(f.round, f.words);
    }
    return full.settle(input);
  }
}
