// Kill facts for the secret per-round objective mechanic (context/concepts/fhe-core-mechanics.md C2).
// Every kill produces a public record with a 12-bit mask: bit i = objective i was satisfied by this kill.
// The contract ANDs the mask with the player's encrypted one-hot objective. Pure and deterministic:
// only world state at the moment of the kill is read (no RNG, no clock).
import { DT, TILE, WORLD_H, WORLD_W } from './constants';
import type { Bullet, World } from './world';

/** Objective is met if the killer is within this distance (centre to centre) of the victim. No melee exists in the sim; bot kills happen at >= 181 px (p10 224, median 382), so 6 tiles = 240 px. */
export const CLOSE_RANGE = 6 * TILE;
/** Long Shot (id 10): killer and victim at least this far apart, centre to centre (16 tiles = half the screen width). */
export const LONG_RANGE = 16 * TILE;
/** "Right after a block": the killer's last block ended (or is still active) at most this long ago. */
export const AFTER_BLOCK_WINDOW = 1.0;
/** Number of objective ids (mask width). */
export const OBJECTIVE_COUNT = 12;

/** How the victim died. 'edge' = hit points ran out from screen-edge damage (killer = the opponent). 'self' = killer === victim (own bounced bullet). */
export type KillCause = 'bullet' | 'edge' | 'self';

export interface KillFact {
  /** Round number (World.round, set by the match layer). */
  round: number;
  /** Fixed step index (time / DT). Integer. */
  tick: number;
  killer: 0 | 1;
  victim: 0 | 1;
  /** Bit i set = objective i satisfied. 0 for suicides; an edge death sets only bit 8. */
  mask: number;
  /** See KillCause. */
  cause: KillCause;
  /** The killer's hit points at the kill, rounded to an integer (Untouched compares against the exact value). */
  killerHp: number;
}

export interface Objective {
  id: number;
  name: string;
  /** Plain-English rule shown to the player and used in docs. */
  rule: string;
  /** Which kind of death can satisfy it: 'bullet' kills (ids 0-7, 9-11) or 'edge' deaths (id 8). */
  on: 'bullet' | 'edge';
  test: (w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet) => boolean;
}

const quadrant = (x: number, y: number): number => (x < WORLD_W / 2 ? 0 : 1) + (y < WORLD_H / 2 ? 0 : 2);
const dist = (w: World, k: 0 | 1, v: 0 | 1): number => Math.hypot(w.players[k].x - w.players[v].x, w.players[k].y - w.players[v].y);

export const OBJECTIVES: readonly Objective[] = [
  { id: 0, name: 'Zone NW', on: 'bullet', rule: 'Victim dies in the top-left quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 0 },
  { id: 1, name: 'Zone NE', on: 'bullet', rule: 'Victim dies in the top-right quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 1 },
  { id: 2, name: 'Zone SW', on: 'bullet', rule: 'Victim dies in the bottom-left quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 2 },
  { id: 3, name: 'Zone SE', on: 'bullet', rule: 'Victim dies in the bottom-right quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 3 },
  { id: 4, name: 'Airborne', on: 'bullet', rule: 'Killer is off the ground (not grounded) at the moment of the kill', test: (w, k) => !w.players[k].grounded },
  { id: 5, name: 'Close range', on: 'bullet', rule: `Killer and victim centres are at most ${CLOSE_RANGE} px (6 tiles) apart`, test: (w, k, v) => dist(w, k, v) <= CLOSE_RANGE },
  { id: 6, name: 'Bounced bullet', on: 'bullet', rule: 'The killing bullet had bounced off a wall (a reflected bullet resets this)', test: (_w, _k, _v, b) => !!b && b.bounced },
  { id: 7, name: 'After block', on: 'bullet', rule: `Killer blocked (block active or ended) within ${AFTER_BLOCK_WINDOW} s before the kill`, test: (w, k) => w.players[k].sinceBlock <= AFTER_BLOCK_WINDOW },
  { id: 8, name: 'Edge kill', on: 'edge', rule: 'Victim dies from screen-edge damage (the killer is the opponent)', test: () => true },
  { id: 9, name: 'Last bullet', on: 'bullet', rule: 'The killing bullet was the last of the magazine when it was fired', test: (_w, _k, _v, b) => !!b && b.lastInMag },
  { id: 10, name: 'Long shot', on: 'bullet', rule: `Killer and victim centres are at least ${LONG_RANGE} px (16 tiles) apart`, test: (w, k, v) => dist(w, k, v) >= LONG_RANGE },
  { id: 11, name: 'Untouched', on: 'bullet', rule: 'Killer is at full health at the moment of the kill', test: (w, k) => w.players[k].hp >= w.players[k].stats.maxHp },
];

/** 12-bit mask of the objectives satisfied by this kill. Suicides (killer === victim) give 0. An edge death sets only bit 8. A kill without a bullet that is not an edge death (burn damage) gives 0. */
export function computeKillMask(w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet, cause?: KillCause): number {
  if (killer === victim) return 0;
  const c: KillCause = cause ?? (bullet ? 'bullet' : 'edge');
  if (c === 'self') return 0;
  if (c === 'bullet' && !bullet) return 0;
  let m = 0;
  for (const o of OBJECTIVES) if (o.on === c && o.test(w, killer, victim, bullet)) m |= 1 << o.id;
  return m;
}

export function makeKillFact(w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet, cause?: KillCause): KillFact {
  const c: KillCause = killer === victim ? 'self' : (cause ?? (bullet ? 'bullet' : 'edge'));
  return {
    round: w.round,
    tick: Math.round(w.time / DT),
    killer,
    victim,
    mask: computeKillMask(w, killer, victim, bullet, c),
    cause: c,
    killerHp: Math.round(w.players[killer].hp),
  };
}
