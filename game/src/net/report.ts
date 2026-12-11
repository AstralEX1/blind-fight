// Fight report: the public result of one fight that both players sign and the contract consumes
// (A1 `report(id, Report, sigA, sigB)`). Built from the sim's events by the server, and rebuilt by each
// client from the applied-input log it received in the snapshots (replay), so a client signs only what it
// has verified itself.
import { DT } from '../sim/constants';
import type { Stats } from '../sim/constants';
import type { MapData } from '../sim/map';
import { makeWorld, step, winnerOf } from '../sim/world';
import type { SimEvent, World } from '../sim/world';
import { unpackInput, type WireInput } from './protocol';
import { crateStartOf, worldHash } from './snapshot';

/**
 * PROVISIONAL kill-fact bits (bits 0-15). The final vocabulary belongs to A2 (cards) and A1 (contract);
 * this list only proves that the facts can be derived from authoritative sim state at the kill tick.
 */
export const FACT = {
  AIRBORNE: 1 << 0, // victim not on the ground
  CLOSE: 1 << 1, // fighters closer than 160 px
  LONG: 1 << 2, // fighters farther than 640 px
  KILLER_AIR: 1 << 3, // killer not on the ground
  EDGE: 1 << 4, // victim died at the screen edge / out of the world (edge damage)
  HAZARD: 1 << 5, // victim died to a map hazard (saw, laser, lava, spikes)
  BLOCKED: 1 << 6, // killer blocked a bullet in the last 1 s
  LAST_BULLET: 1 << 7, // killer's magazine is empty after the kill
  UNTOUCHED: 1 << 8, // killer took no damage this fight
} as const;

export interface Kill { tick: number; killer: 0 | 1; victim: 0 | 1; facts: number }

export interface FightReport {
  /** Lobby code, maps 1:1 to the on-chain match id (DESIGN.md §Chain binding). */
  match: string;
  /** Fight number in the match (1-based) = contract round of the report. */
  n: number;
  winner: 0 | 1;
  /** A1 encoding: facts | killerSeat << 16 | victimSeat << 17. */
  kills: number[];
  /** Last simulated tick of the fight. */
  ticks: number;
  /** worldHash() of the final state: both replays must reach the same bits. */
  hash: string;
}

/** Tracks the per-fight context that kill facts need (blocks, damage taken). Feed it every step's events. */
export class KillTracker {
  kills: Kill[] = [];
  private lastBlock: [number, number] = [-1e9, -1e9];
  private hurt: [boolean, boolean] = [false, false];
  private lastCause: [string, string] = ['', ''];

  observe(w: World, tick: number, ev: SimEvent[]): void {
    for (const e of ev) {
      if (e.t === 'blocked' || e.t === 'reflect') this.lastBlock[e.p] = tick;
      else if (e.t === 'hit') { this.hurt[e.p] = true; this.lastCause[e.p] = 'hit'; }
      else if (e.t === 'edge') { this.hurt[e.p] = true; this.lastCause[e.p] = 'edge'; }
      else if (e.t === 'hazard') { if (!e.blocked) { this.hurt[e.p] = true; this.lastCause[e.p] = 'hazard'; } }
      else if (e.t === 'death') {
        const victim = e.p, killer = e.by;
        const v = w.players[victim], k = w.players[killer];
        let f = 0;
        if (!v.grounded) f |= FACT.AIRBORNE;
        const d = Math.hypot(v.x - k.x, v.y - k.y);
        if (d < 160) f |= FACT.CLOSE;
        if (d > 640) f |= FACT.LONG;
        if (!k.grounded) f |= FACT.KILLER_AIR;
        if (this.lastCause[victim] === 'edge') f |= FACT.EDGE;
        if (this.lastCause[victim] === 'hazard') f |= FACT.HAZARD;
        if (tick - this.lastBlock[killer] <= Math.round(1 / DT)) f |= FACT.BLOCKED;
        if (k.ammo === 0) f |= FACT.LAST_BULLET;
        if (!this.hurt[killer]) f |= FACT.UNTOUCHED;
        this.kills.push({ tick, killer, victim, facts: f });
      }
    }
  }
}

export const encodeKill = (k: Kill): number => (k.facts & 0xffff) | (k.killer << 16) | (k.victim << 17);

export function buildReport(match: string, n: number, w: World, ticks: number, kills: Kill[], template: MapData, crate0: Uint8Array): FightReport {
  return { match, n, winner: winnerOf(w), kills: kills.slice(0, 8).map(encodeKill), ticks, hash: worldHash(w, template, crate0) };
}

/**
 * Client-side check: replay the fight from its public start (map, stats, seed) with the applied-input log
 * from the snapshots and rebuild the report. Cost: ~0.07 ms per tick in Node (60 s fight ≈ 0.25 s).
 */
export function replayReport(match: string, n: number, map: MapData, stats: [Stats, Stats], seed: number, log: [WireInput[], WireInput[]], ticks: number): FightReport | null {
  if (log[0].length < ticks || log[1].length < ticks) return null;
  const w = makeWorld(map, [{ ...stats[0] }, { ...stats[1] }], seed);
  const crate0 = crateStartOf(w);
  const kt = new KillTracker();
  for (let k = 0; k < ticks; k++) {
    const ev = step(w, [unpackInput(log[0][k]), unpackInput(log[1][k])]);
    kt.observe(w, k + 1, ev);
  }
  return buildReport(match, n, w, ticks, kt.kills, map, crate0);
}

export function sameReport(a: FightReport, b: FightReport): boolean {
  return a.match === b.match && a.n === b.n && a.winner === b.winner && a.ticks === b.ticks && a.hash === b.hash && a.kills.join() === b.kills.join();
}
