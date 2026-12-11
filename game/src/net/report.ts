// Fight report: the public result of one fight that both players sign and the contract consumes
// (A1 `report(id, Report, sigA, sigB)`). Built from the sim's events by the server, and rebuilt by each
// client from the applied-input log it received in the snapshots (replay), so a client signs only what it
// has verified itself.
import { DT, TILE } from '../sim/constants';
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
// Bit positions of A2's cards-v2 fact vocabulary (CARDS.md §2, A1 client/cards.gen.ts `factBits`).
// PROVISIONAL computation: on merge with feat/blind-fight the sim's own `w.kills` (sim/killfacts.ts) replaces
// KillTracker (buildReport() already prefers it); MELEE, BLAST and REBOUND need the hit source and stay 0 here.
export const FACT = {
  MELEE: 1 << 0,
  BLAST: 1 << 1,
  WORLD: 1 << 2, // arena death (edge, hazard)
  CLOSE: 1 << 3, // centres <= 6 tiles apart
  LONG: 1 << 4, // centres >= 16 tiles apart
  VICTIM_AIR: 1 << 5,
  KILLER_AIR: 1 << 6,
  REBOUND: 1 << 7,
  BLOCK: 1 << 8, // killer blocked in the last 1 s
  FLAWLESS: 1 << 9, // killer at full HP
} as const;

export interface Kill { tick: number; killer: 0 | 1; victim: 0 | 1; facts: number }

export interface FightReport {
  /** Lobby code. The signed matchId is the on-chain id bound to the lobby (sign.ts reportMessage). */
  match: string;
  /** Fight number in the match (1-based) = contract round of the report. */
  n: number;
  winner: 0 | 1;
  /** A1 kill words (uint16): facts | killerSeat << 15. */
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
        if (killer !== victim) {
          const d = Math.hypot(v.x - k.x, v.y - k.y);
          if (this.lastCause[victim] === 'edge' || this.lastCause[victim] === 'hazard') f |= FACT.WORLD;
          if (d <= 6 * TILE) f |= FACT.CLOSE;
          if (d >= 16 * TILE) f |= FACT.LONG;
          if (!v.grounded) f |= FACT.VICTIM_AIR;
          if (!k.grounded) f |= FACT.KILLER_AIR;
          if (tick - this.lastBlock[killer] <= Math.round(1 / DT)) f |= FACT.BLOCK;
          if (!this.hurt[killer]) f |= FACT.FLAWLESS;
        }
        this.kills.push({ tick, killer, victim, facts: f });
      }
    }
  }
}

/** Kill-word layout (A1 BlindFight.sol KILLER_BIT, MAX_KILLS). The ONLY place that defines it on this branch.
 *  Pending A1 contract review: a self-out flag, proposed at bit 14 (then FACT_MASK becomes 0x3fff). */
export const KILL_WORD = { FACT_MASK: 0x7fff, KILLER_SHIFT: 15, MAX_KILLS: 8 } as const;
/** A1 kill word (uint16): facts in bits 0-14, killer seat in bit 15. facts = 0 marks a self-kill. */
export const encodeKill = (k: { facts: number; killer: 0 | 1 }): number =>
  ((k.facts & KILL_WORD.FACT_MASK) | (k.killer << KILL_WORD.KILLER_SHIFT)) & 0xffff;
/** The contract's MAX_KILLS: report() reverts above it. */
export const MAX_KILLS = KILL_WORD.MAX_KILLS;

export function buildReport(match: string, n: number, w: World, ticks: number, kills: Kill[], template: MapData, crate0: Uint8Array): FightReport {
  // The integrated sim (feat/blind-fight) records kill facts itself; prefer them when present.
  const simKills = (w as unknown as { kills?: { mask: number; killer: 0 | 1 }[] }).kills;
  const words = Array.isArray(simKills) ? simKills.map((k) => encodeKill({ facts: k.mask, killer: k.killer })) : kills.map(encodeKill);
  return { match, n, winner: winnerOf(w), kills: words.slice(0, MAX_KILLS), ticks, hash: worldHash(w, template, crate0) };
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
