// Public kill facts (CARDS.md section 2). Every death makes one record: the killer's seat and a 16-bit mask.
// Bits come from cards-data.json. Each bit is a pure function of the world at the kill tick (no RNG, no clock).
import { DT, TILE } from './constants';
import { FACT_BIT } from './carddata';
import type { Player, World } from './world';

/** Killer and victim centres at most this far apart (6 tiles). Matches the CLOSE rule text in cards-data.json. */
export const CLOSE_RANGE = 6 * TILE;
/** Killer and victim centres at least this far apart (16 tiles). */
export const LONG_RANGE = 16 * TILE;
/** The killer's block was active or ended at most this long ago (seconds). */
export const BLOCK_WINDOW = 1.0;

/** What delivered the killing damage. 'gun' = bullet, pellet, thrown gun or a burn tick (no cause bit). */
export type KillCause = 'gun' | 'melee' | 'blast' | 'world';

export interface KillSrc {
  cause: KillCause;
  /** The killing projectile had bounced off a wall or had been reflected (grenades never count). */
  rebound?: boolean;
}

export interface KillRecord {
  /** Fixed step index of the kill. */
  tick: number;
  killer: 0 | 1;
  victim: 0 | 1;
  /** Bits 0-9 of cards-data.json killFacts; 0 for a self-kill. */
  mask: number;
  cause: KillCause;
}

const bit = (id: keyof typeof FACT_BIT): number => 1 << FACT_BIT[id];

/** Whether a fighter counts as in the air for the facts: not grounded after this tick's movement (wall slide = air). */
export const inAir = (p: Player): boolean => p.airSnap;

/** The public fact mask of one kill. A self-kill (killer === victim) gives 0 and the contract ignores it. */
export function killMask(w: World, killer: 0 | 1, victim: 0 | 1, src: KillSrc): number {
  if (killer === victim) return 0;
  const k = w.players[killer];
  const v = w.players[victim];
  let m = 0;
  if (src.cause === 'melee') m |= bit('MELEE');
  if (src.cause === 'blast') m |= bit('BLAST');
  if (src.cause === 'world') m |= bit('WORLD');
  const d = Math.hypot(k.x - v.x, k.y - v.y);
  if (d <= CLOSE_RANGE) m |= bit('CLOSE');
  if (d >= LONG_RANGE) m |= bit('LONG');
  if (inAir(v)) m |= bit('VICTIM_AIR');
  if (inAir(k)) m |= bit('KILLER_AIR');
  if (src.rebound) m |= bit('REBOUND');
  if (k.sinceBlock <= BLOCK_WINDOW + 1e-9) m |= bit('BLOCK');
  if (k.hp >= k.stats.maxHp) m |= bit('FLAWLESS');
  return m;
}

export function makeKillRecord(w: World, killer: 0 | 1, victim: 0 | 1, src: KillSrc): KillRecord {
  return { tick: Math.round(w.time / DT), killer, victim, mask: killMask(w, killer, victim, src), cause: src.cause };
}

/** Wire format of one record: uint16 = mask | (killerSeat << 15). */
export function packRecord(r: Pick<KillRecord, 'killer' | 'mask'>): number {
  return (r.mask & 0x3ff) | (r.killer << 15);
}
export function unpackRecord(u: number): { killer: 0 | 1; mask: number } {
  return { killer: ((u >> 15) & 1) as 0 | 1, mask: u & 0x7fff };
}
