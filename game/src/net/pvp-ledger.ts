// PvP practice: each browser commits to five private choices. They exchange the slots and salt only after play.
// Both browsers and the room replay the same reports after both players open their commitments.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { LocalLedger } from '../sim/local-ledger';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleOutcome } from '../sim/ledger';
import type { Pools } from '../sim/pools';

export type SecretPickKind = LedgerKind | 'vulnerability2' | 'mission2';
const PRIVATE_ROUNDS: Partial<Record<number, LedgerKind>> = { 1: 'vulnerability', 2: 'mission', 4: 'vulnerability', 5: 'mission', 6: 'intrigue' };
const pickKey = (kind: LedgerKind, round: number): SecretPickKind => round === 4 ? 'vulnerability2' : round === 5 ? 'mission2' : kind;
export function secretKey(round: number): SecretPickKind | undefined {
  const kind = PRIVATE_ROUNDS[round];
  return kind && pickKey(kind, round);
}
export interface Reveal { picks: Partial<Record<SecretPickKind, number>>; salt: string }
export type Commitments = Partial<Record<SecretPickKind, string>>;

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

/** Check both the binding and the actual slot range of each deal before forwarding any reveal. */
export function validReveal(key: string, pools: Pools, reveal: Reveal, commits: Commitments): boolean {
  const { picks, salt } = reveal;
  if (!picks || typeof picks !== 'object' || Array.isArray(picks) || typeof salt !== 'string' || !salt.length || salt.length > 64) return false;
  const rounds = Object.keys(PRIVATE_ROUNDS);
  if (Object.keys(picks).length !== rounds.length) return false;
  return rounds.every((round) => {
    const k = secretKey(Number(round))!;
    const slot = picks[k], offered = k === 'mission' ? pools.mission.shown : pools[k];
    return slot !== undefined && Number.isInteger(slot) && slot >= 0 && slot < offered.length && commits[k] === commitOf(key, k, slot, salt);
  });
}

/** Rebuild in absolute seat order. A replacement pick must never affect earlier fights. */
export async function replayPvp(seed: number, pools: Pools, picks: [Reveal['picks'], Reveal['picks']],
  fights: { round: number; words: number[] }[], input: SettleInput): Promise<SettleOutcome> {
  const full = new LocalLedger(dealSeed(seed));
  await full.deal(pools);
  for (const f of fights) {
    const kind = PRIVATE_ROUNDS[f.round];
    if (kind) {
      const key = pickKey(kind, f.round);
      for (const seat of [0, 1] as const) await full.lock(seat, kind, picks[seat][key]!);
      await full.resolve(kind, f.round);
    }
    await full.reportFight(f.round, f.words);
  }
  return full.settle(input);
}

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
    if (!validReveal(this.matchKey, this.pools, reveal, commits)) throw new Error('invalid opponent reveal');
    return replayPvp(this.seed, this.pools, this.me === 0 ? [this.mine, reveal.picks] : [reveal.picks, this.mine], this.fights, input);
  }
}
