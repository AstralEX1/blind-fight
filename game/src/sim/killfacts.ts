// Kill facts for the secret per-round objective mechanic (context/concepts/fhe-core-mechanics.md C2).
// Every kill produces a public record with an 8-bit mask: bit i = objective i was satisfied by this kill.
// The contract ANDs the mask with the player's encrypted one-hot objective. Pure and deterministic:
// only world state at the moment of the kill is read (no RNG, no clock).
import { DT, TILE, WORLD_H, WORLD_W } from './constants';
import type { Bullet, World } from './world';

/** Objective is met if the killer is within this distance (centre to centre) of the victim. No melee exists in the sim; bot kills happen at >= 181 px (p10 224, median 382), so 6 tiles = 240 px. */
export const CLOSE_RANGE = 6 * TILE;
/** "Right after a block": the killer's last block ended (or is still active) at most this long ago. */
export const AFTER_BLOCK_WINDOW = 1.0;

export interface KillFact {
  /** Round number (World.round, set by the match layer). */
  round: number;
  /** Fixed step index (time / DT). Integer. */
  tick: number;
  killer: 0 | 1;
  victim: 0 | 1;
  /** Bit i set = objective i satisfied. 0 for edge deaths and suicides. */
  mask: number;
}

export interface Objective {
  id: number;
  name: string;
  /** Plain-English rule shown to the player and used in docs. */
  rule: string;
  test: (w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet) => boolean;
}

const quadrant = (x: number, y: number): number => (x < WORLD_W / 2 ? 0 : 1) + (y < WORLD_H / 2 ? 0 : 2);

export const OBJECTIVES: readonly Objective[] = [
  { id: 0, name: 'Zone NW', rule: 'Victim dies in the top-left quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 0 },
  { id: 1, name: 'Zone NE', rule: 'Victim dies in the top-right quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 1 },
  { id: 2, name: 'Zone SW', rule: 'Victim dies in the bottom-left quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 2 },
  { id: 3, name: 'Zone SE', rule: 'Victim dies in the bottom-right quarter of the screen', test: (w, _k, v) => quadrant(w.players[v].x, w.players[v].y) === 3 },
  { id: 4, name: 'Airborne', rule: 'Killer is off the ground (not grounded) at the moment of the kill', test: (w, k) => !w.players[k].grounded },
  { id: 5, name: 'Close range', rule: `Killer and victim centres are at most ${CLOSE_RANGE} px (6 tiles) apart`, test: (w, k, v) => Math.hypot(w.players[k].x - w.players[v].x, w.players[k].y - w.players[v].y) <= CLOSE_RANGE },
  { id: 6, name: 'Bounced bullet', rule: 'The killing bullet had bounced off a wall (a reflected bullet resets this)', test: (_w, _k, _v, b) => !!b && b.bounced },
  { id: 7, name: 'After block', rule: `Killer blocked (block active or ended) within ${AFTER_BLOCK_WINDOW} s before the kill`, test: (w, k) => w.players[k].sinceBlock <= AFTER_BLOCK_WINDOW },
];

/** 8-bit mask of the objectives satisfied by this kill. Edge deaths and suicides (killer === victim) give 0. */
export function computeKillMask(w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet): number {
  if (killer === victim || !bullet) return 0;
  let m = 0;
  for (const o of OBJECTIVES) if (o.test(w, killer, victim, bullet)) m |= 1 << o.id;
  return m;
}

export function makeKillFact(w: World, killer: 0 | 1, victim: 0 | 1, bullet?: Bullet): KillFact {
  return { round: w.round, tick: Math.round(w.time / DT), killer, victim, mask: computeKillMask(w, killer, victim, bullet) };
}
