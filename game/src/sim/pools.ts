// Public card pools of one match, dealt from the public match seed with one versioned shuffle (CARDS.md section 4).
// The same code runs in the client and in the contract test, so a verifier can recompute every pool from the seed.
import { DRAFT, dealTable } from './carddata';

export const POOL_VERSION = 5;

/** Small seeded RNG (mulberry32); `domain` separates the streams so a pool does not depend on how many numbers another one used. */
export function seededRng(seed: number, domain: number): () => number {
  let h = (seed ^ Math.imul(domain + 1, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  let a = (h ^ (h >>> 16)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates over 0..n-1. */
export function shuffled(n: number, rng: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deal indexes (cards-data.json `dealIndex`) of every shown pool. */
export interface Pools {
  version: number;
  seed: number;
  vulnerability: number[];
  vulnerability2: number[];
  mission2: number[];
  mission: { shown: number[] };
  /** One entry per Upgrade draft round, in order (rounds 4 and 6). Four contract cards per hand, plus a client bonus in Match.shown(). */
  upgrade: number[][];
  curse: number[];
  intrigue: number[];
}

const DOMAIN = { vulnerability: 1, mission: 2, upgrade: 3, curse: 4, intrigue: 5 } as const;

export function dealPools(seed: number): Pools {
  const size = (c: Parameters<typeof dealTable>[0]) => dealTable(c).length;
  const vul = shuffled(size('vulnerability'), seededRng(seed, DOMAIN.vulnerability));
  const mis = shuffled(size('mission'), seededRng(seed, DOMAIN.mission));
  const upg = shuffled(size('upgrade'), seededRng(seed, DOMAIN.upgrade));
  const cur = shuffled(size('curse'), seededRng(seed, DOMAIN.curse));
  const int = shuffled(size('intrigue'), seededRng(seed, DOMAIN.intrigue));
  const shownUpg = DRAFT.upgrade.shown;
  return {
    version: POOL_VERSION,
    seed,
    vulnerability: vul.slice(0, DRAFT.vulnerability.shown),
    vulnerability2: vul.slice(DRAFT.vulnerability.shown, 2 * DRAFT.vulnerability.shown),
    mission: { shown: mis.slice(0, DRAFT.mission.shown) },
    mission2: mis.slice(DRAFT.mission.shown, 2 * DRAFT.mission.shown),
    upgrade: DRAFT.upgrade.rounds.map((_, i) => upg.slice(i * shownUpg, (i + 1) * shownUpg)),
    curse: cur.slice(0, DRAFT.curse.shown),
    intrigue: int.slice(0, DRAFT.intrigue.shown),
  };
}
