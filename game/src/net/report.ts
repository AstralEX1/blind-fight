// Fight reports. A BATTLE report is the public result of one battle (the server builds it, each client rebuilds it by
// replaying the applied-input log, so a client trusts only what it has verified itself). A ROUND report is what both
// players sign for the contract (EIP-712 FightReport, contracts/docs/SDK.md): round 1..6, round winner, and the
// round's kill words in death order, built from verified battle reports only.
// Kill words come from the sim's own kill records (sim/killfacts.ts); the layout is KILL_WIRE there, nowhere else.
import type { Stats } from '../sim/constants';
import type { MapData } from '../sim/map';
import { step } from '../sim/world';
import type { World } from '../sim/world';
import { makeBattleWorld } from '../sim/fight-runner';
import { KILL_WIRE, packRecord } from '../sim/killfacts';
import { unpackInput, type WireInput } from './protocol';
import { crateStartOf, worldHash } from './snapshot';

export interface FightReport {
  /** Lobby code. The signed matchId is the on-chain id bound to the lobby (sign.ts reportMessage). */
  match: string;
  /** Battle report: global battle number of the match. Round report: the contract round (1..6). */
  n: number;
  winner: 0 | 1;
  /** Kill words (uint16, KILL_WIRE layout) in death order. */
  kills: number[];
  /** Battle report: last simulated tick. Round report: 0. */
  ticks: number;
  /** Battle report: worldHash() of the final state (both replays must reach the same bits). Round report: ''. */
  hash: string;
}

/** The contract's MAX_KILLS: report() reverts above it. */
export const MAX_KILLS = KILL_WIRE.maxKills;

/** Kill words of a finished battle world, in death order. */
export function killWords(w: World): number[] {
  return w.kills.map((r) => packRecord(r));
}

export function buildReport(match: string, n: number, w: World, ticks: number, template: MapData, crate0: Uint8Array, winner: 0 | 1): FightReport {
  return { match, n, winner, kills: killWords(w), ticks, hash: worldHash(w, template, crate0) };
}

/** The battle winner field: the seat with the point (seat 0 on a double kill or a tie; `points` are the real result). */
export function battleWinner(points: [number, number]): 0 | 1 {
  return points[1] > points[0] ? 1 : 0;
}

/**
 * Client-side check: replay the battle from its public start (map, stats, seed, battle number) with the applied-input
 * log and rebuild the report. Cost: ~0.07 ms per tick in Node (60 s battle ≈ 0.25 s).
 */
export function replayReport(match: string, n: number, map: MapData, stats: [Stats, Stats], seed: number, log: [WireInput[], WireInput[]], ticks: number, winner: 0 | 1): FightReport | null {
  if (log[0].length < ticks || log[1].length < ticks) return null;
  const w = makeBattleWorld(map, [{ ...stats[0] }, { ...stats[1] }], seed, n);
  const crate0 = crateStartOf(w);
  for (let k = 0; k < ticks; k++) step(w, [unpackInput(log[0][k]), unpackInput(log[1][k])]);
  return buildReport(match, n, w, ticks, map, crate0, winner);
}

export function sameReport(a: FightReport, b: FightReport): boolean {
  return a.match === b.match && a.n === b.n && a.winner === b.winner && a.ticks === b.ticks && a.hash === b.hash && a.kills.join() === b.kills.join();
}

/** Round report for signing: the concatenated kill words of the round's battles (max MAX_KILLS). */
export function roundReport(match: string, round: number, winner: 0 | 1, kills: number[]): FightReport {
  if (kills.length > MAX_KILLS) throw new Error(`round ${round}: ${kills.length} kill words > MAX_KILLS ${MAX_KILLS}`);
  return { match, n: round, winner, kills: [...kills], ticks: 0, hash: '' };
}
