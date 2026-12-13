// Public kill facts (CARDS.md section 2).
import { DT, MOVE, TILE } from './constants';
import { FACT_BIT } from './carddata';
import type { Player, World } from './world';

export const CLOSE_RANGE = MOVE.hh * 2;
export const LONG_RANGE = 3 * TILE;
export const BLOCK_WINDOW = 3;
const FOE_HIT_WINDOW = 3;
const AIR_MIN = 0.25;
const HP_LOSS_MAX = 35;
const EPS = 1e-9;

/**
 * Kill-word layout (contracts/docs/WIRE.md, cards-data.json `killFactEncoding`). The ONLY definition in the game, the
 * net layer and the server: facts bits 0-9, reserved 10-13, self-out bit 14, killer seat bit 15, at most
 * `maxKills` words per round report.
 */
export const KILL_WIRE = { facts: 0x03ff, selfOut: 1 << 14, killerShift: 15, maxKills: 4 } as const;

export type KillCause = 'gun' | 'melee' | 'blast' | 'world';

export interface KillSrc {
  cause: KillCause;
  /** Delivered by a bullet, pellet, rocket, or grenade. */
  ranged?: boolean;
  /** The killing bullet or pellet bounced or was reflected. */
  rebound?: boolean;
}

export interface KillRecord {
  tick: number;
  /** Credited killer, or the seat awarded the point on a self-out. */
  killer: 0 | 1;
  victim: 0 | 1;
  selfOut: boolean;
  mask: number;
  cause: KillCause;
}

type WireRecord = Pick<KillRecord, 'killer' | 'mask' | 'selfOut'>;
const bit = (id: keyof typeof FACT_BIT): number => 1 << FACT_BIT[id];

export function snapshotFacts(p: Player) {
  return { x: p.x, y: p.y, air: !p.grounded && !p.wallSliding && p.airTime + EPS >= AIR_MIN,
    blocked: p.blockT > 0 || p.sinceBlock <= BLOCK_WINDOW + EPS, barelyHurt: p.stats.maxHp - p.hp <= HP_LOSS_MAX };
}

export function makeKillRecord(w: World, by: -1 | 0 | 1, victim: 0 | 1, src: KillSrc): KillRecord {
  const v = w.players[victim];
  const arena = src.cause === 'world' || by === -1;
  const selfOut = arena ? v.sinceFoeHit > FOE_HIT_WINDOW + EPS : by === victim;
  const killer = arena || selfOut ? (victim === 0 ? 1 : 0) : by as 0 | 1;
  const k = w.players[killer].factSnap;
  const d = Math.hypot(k.x - v.factSnap.x, k.y - v.factSnap.y);
  let mask = 0;
  if (!selfOut) {
    if (src.cause === 'melee') mask |= bit('MELEE');
    if (src.cause === 'blast') mask |= bit('BLAST');
    if (arena) mask |= bit('WORLD');
    if (!arena && d <= CLOSE_RANGE) mask |= bit('CLOSE');
    if (!arena && src.ranged && d >= LONG_RANGE) mask |= bit('LONG');
    if (v.factSnap.air) mask |= bit('VICTIM_AIR');
    if (k.air) mask |= bit('KILLER_AIR');
    if (src.rebound) mask |= bit('REBOUND');
    if (k.blocked) mask |= bit('BLOCK');
    if (k.barelyHurt) mask |= bit('FLAWLESS');
  }
  return { tick: Math.round(w.time / DT), killer, victim, selfOut, mask, cause: src.cause };
}

export function packRecord(r: WireRecord): number {
  return (r.selfOut ? KILL_WIRE.selfOut : r.mask & KILL_WIRE.facts) | (r.killer << KILL_WIRE.killerShift);
}

export function unpackRecord(u: number): WireRecord {
  const selfOut = (u & KILL_WIRE.selfOut) !== 0;
  return { killer: ((u >> KILL_WIRE.killerShift) & 1) as 0 | 1, mask: selfOut ? 0 : u & KILL_WIRE.facts, selfOut };
}
