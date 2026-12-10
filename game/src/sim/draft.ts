// Draft logic for the card pool v1 (context/10-build/balance/draft-v1.md sections 1-3, 5.1 item 3).
// Pure and deterministic given the RNG it is handed: no Math.random, no clock. The contract mock test can
// replay the same tables later. The headless runner is game/scripts/balance/.
import { rng } from './bot';
import { BUILD_CARDS } from './cards';
import { OBJECTIVES, OBJECTIVE_COUNT } from './killfacts';
import type { KillFact } from './killfacts';

/** Q20: both players picked the same card and it burned. What does each get? (owner has not chosen, all four are implemented) */
export type Q20 = 'nothing' | 'leftover' | 'backup' | 'loser';
export const Q20_VALUES: Q20[] = ['nothing', 'leftover', 'backup', 'loser'];
/** Q21: what is left of "only the loser picks"? */
export type Q21 = 'gone' | 'loser_wins_ties' | 'loser_second_build' | 'loser_extra_card' | 'loser_only_build';
export const Q21_VALUES: Q21[] = ['gone', 'loser_wins_ties', 'loser_second_build', 'loser_extra_card', 'loser_only_build'];

export interface DraftCfg {
  /** Build cards offered. */
  N: number;
  /** Objective cards offered. */
  M: number;
  /** Reward cards offered (to a player with a pending reward). */
  K: number;
  q20: Q20;
  q21: Q21;
}

export interface Offer {
  /** Card ids. */
  build: string[];
  /** Objective ids (kill-fact bit numbers). */
  obj: number[];
  /** Reward card ids. */
  reward: string[];
}

/** Ranked picks: indices into the player's own offer view, best first. build[0..k) are the picks, build[k] is the backup (Q20 'backup'). */
export interface Picks {
  build: number[];
  obj: number[];
  /** Index into Offer.reward, or -1 for none. */
  reward: number;
}

export interface Resolution {
  /** Build cards granted this round, per player. */
  build: [string[], string[]];
  /** Objective id each player carries into the round (null = none). */
  obj: [number | null, number | null];
  /** Reward card each player gets (null = none). */
  reward: [string | null, string | null];
  buildCollision: boolean;
  objCollision: boolean;
}

function shuffle<T>(arr: readonly T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Deterministic offer: a shuffle without replacement of the pools, seeded by (seed, round).
 * Build cards already held by either player are not dealt (public information); if fewer than N remain, fewer are offered.
 */
export function dealOffer(seed: number, round: number, cfg: Pick<DraftCfg, 'N' | 'M' | 'K'>, held: ReadonlySet<string>, rewardPool: readonly string[]): Offer {
  const r = rng((Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(round + 1, 0x85ebca6b)) >>> 0);
  const buildPool = BUILD_CARDS.map((c) => c.id).filter((id) => !held.has(id));
  return {
    build: shuffle(buildPool, r).slice(0, cfg.N),
    obj: shuffle(OBJECTIVES.map((o) => o.id), r).slice(0, cfg.M),
    reward: shuffle(rewardPool, r).slice(0, cfg.K),
  };
}

/** The private extra card of Q21 'loser_extra_card': a build card not in the offer and not held, drawn from the loser's own stream. */
export function dealExtra(offer: Offer, held: ReadonlySet<string>, rand: () => number): string | null {
  const pool = BUILD_CARDS.map((c) => c.id).filter((id) => !held.has(id) && !offer.build.includes(id));
  return pool.length ? pool[Math.floor(rand() * pool.length)] : null;
}

/**
 * Resolve one slot (build or objective) for two players.
 * pa/pb: items each player picked (already out of the offer). backupA/backupB: the Q20 'backup' item.
 * all: every offered item (for 'leftover'). loser: previous round's loser (null in round 1).
 * Returns what each player ends up with and whether any collision happened.
 */
export function resolveSlot<T extends string | number>(
  pa: T[], pb: T[], backupA: T | undefined, backupB: T | undefined,
  all: readonly T[], q20: Q20, loser: 0 | 1 | null, rand: () => number,
): { a: T[]; b: T[]; collided: boolean } {
  const collided = pa.filter((x) => pb.includes(x));
  if (collided.length === 0) return { a: pa, b: pb, collided: false };
  const drop = (list: T[]) => list.filter((x) => !collided.includes(x));
  if (q20 === 'nothing' || (q20 === 'loser' && loser === null)) return { a: drop(pa), b: drop(pb), collided: true };
  if (q20 === 'loser') {
    // The loser keeps the burned card, the winner gets nothing.
    return loser === 0 ? { a: pa, b: drop(pb), collided: true } : { a: drop(pa), b: pb, collided: true };
  }
  if (q20 === 'backup') {
    const fix = (mine: T[], backup: T | undefined, theirs: T[]): T[] => {
      const out = drop(mine);
      if (backup !== undefined && !theirs.includes(backup) && !out.includes(backup)) out.push(backup);
      return out;
    };
    return { a: fix(pa, backupA, pb), b: fix(pb, backupB, pa), collided: true };
  }
  // 'leftover': each collided slot is replaced by a random card nobody picked (drawn per player, sealed until the reveal).
  const left = all.filter((x) => !pa.includes(x) && !pb.includes(x));
  const refill = (mine: T[]): T[] => {
    const out = drop(mine);
    for (let i = 0; i < collided.length && left.length; i++) out.push(left[Math.floor(rand() * left.length)]);
    return out;
  };
  return { a: refill(pa), b: refill(pb), collided: true };
}

/** How many build cards each player picks this round (k), from Q21 and the previous loser. */
export function buildPickCounts(cfg: DraftCfg, loser: 0 | 1 | null): [number, number] {
  if (loser === null) return [1, 1];
  const k: [number, number] = [1, 1];
  if (cfg.q21 === 'loser_second_build') k[loser] = 2;
  if (cfg.q21 === 'loser_only_build') k[loser === 0 ? 1 : 0] = 0;
  return k;
}

/** The q20 rule that is really used: Q21 'loser_wins_ties' forces the 'loser' rule. */
export function effectiveQ20(cfg: DraftCfg): Q20 {
  return cfg.q21 === 'loser_wins_ties' ? 'loser' : cfg.q20;
}

/**
 * Both players' sealed picks -> what each gets.
 * views: each player's own build offer (offer.build, plus the private extra for the loser under 'loser_extra_card').
 * pending: whether each player earned a reward last round.
 */
export function resolveDraft(
  offer: Offer, views: [string[], string[]], picks: [Picks, Picks], cfg: DraftCfg,
  loser: 0 | 1 | null, pending: [boolean, boolean], rand: () => number,
): Resolution {
  const q20 = effectiveQ20(cfg);
  const k = buildPickCounts(cfg, loser);
  const take = (p: 0 | 1): { picks: string[]; backup: string | undefined } => {
    const ranked = picks[p].build.filter((i) => i >= 0 && i < views[p].length);
    return {
      picks: ranked.slice(0, k[p]).map((i) => views[p][i]),
      backup: q20 === 'backup' ? ranked.slice(k[p], k[p] + 1).map((i) => views[p][i])[0] : undefined,
    };
  };
  const ta = take(0);
  const tb = take(1);
  const b = resolveSlot(ta.picks, tb.picks, ta.backup, tb.backup, offer.build, q20, loser, rand);
  const objPick = (p: 0 | 1): { picks: number[]; backup: number | undefined } => {
    const ranked = picks[p].obj.filter((i) => i >= 0 && i < offer.obj.length).map((i) => offer.obj[i]);
    return { picks: ranked.slice(0, 1), backup: q20 === 'backup' ? ranked[1] : undefined };
  };
  const oa = objPick(0);
  const ob = objPick(1);
  const o = resolveSlot(oa.picks, ob.picks, oa.backup, ob.backup, offer.obj, q20, loser, rand);
  const rw = (p: 0 | 1): string | null => (pending[p] && picks[p].reward >= 0 && picks[p].reward < offer.reward.length ? offer.reward[picks[p].reward] : null);
  return {
    build: [b.a, b.b],
    obj: [o.a[0] ?? null, o.b[0] ?? null],
    reward: [rw(0), rw(1)],
    buildCollision: b.collided,
    objCollision: o.collided,
  };
}

/**
 * Slots j of the objective offer that the player's kills met: bit j set when offer.obj[j]'s kill-fact bit
 * is set in the mask of a kill by `player`. Plaintext, so it costs no FHE ops (draft-v1 section 1.4).
 */
export function hitSlots(offerObj: readonly number[], facts: readonly KillFact[], player: 0 | 1): number {
  let hit = 0;
  for (const f of facts) {
    if (f.killer !== player) continue;
    for (let j = 0; j < offerObj.length; j++) if (f.mask & (1 << offerObj[j])) hit |= 1 << j;
  }
  return hit;
}

/** `objIdx` is the slot the player chose (or -1 for none/out of range). An index outside the offer sets a bit outside hitSlots, so it is never fulfilled. */
export function fulfilled(objIdx: number, hit: number): boolean {
  return objIdx >= 0 && objIdx < OBJECTIVE_COUNT && (hit & (1 << objIdx)) !== 0;
}
