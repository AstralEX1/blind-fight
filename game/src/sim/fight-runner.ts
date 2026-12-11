// Headless battle runner: plays one battle of a round with the shared sim and the existing bots (no Phaser).
// The UI can use the same function for bot mode; it only needs Stats, a map and a seed.
import { DT, type Stats } from './constants';
import { Bot, BOT_PRESETS, type Difficulty } from './bot';
import type { MapData } from './map';
import type { KillRecord } from './killfacts';
import { makeWorld, step } from './world';
import type { BattleResult } from './match';

export const BATTLE_TIMEOUT_S = 60;

/** Seat 0 starts left on odd battles and right on even battles. Stats and IDs stay with their seats. */
export function makeBattleWorld(map: MapData, stats: [Stats, Stats], seed: number, battleNumber: number) {
  const left = map.spawns[0].x <= map.spawns[1].x ? 0 : 1;
  const firstSpawn = battleNumber % 2 === 1 ? left : (1 - left) as 0 | 1;
  const w = makeWorld(map, stats, seed, firstSpawn);
  w.players[0].aim = battleNumber % 2 === 1 ? 0 : Math.PI;
  w.players[1].aim = battleNumber % 2 === 1 ? Math.PI : 0;
  return w;
}

export function playBattle(map: MapData, stats: [Stats, Stats], seed: number, skill: [Difficulty, Difficulty] = ['normal', 'normal'], battleNumber = 1): BattleResult {
  const w = makeBattleWorld(map, stats, seed, battleNumber);
  const bots = [new Bot(0, seed * 2 + 1, BOT_PRESETS[skill[0]]), new Bot(1, seed * 2 + 2, BOT_PRESETS[skill[1]])];
  const maxSteps = Math.round(BATTLE_TIMEOUT_S / DT);
  for (let i = 0; i < maxSteps; i++) {
    step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    if (!w.players[0].alive || !w.players[1].alive) break;
  }
  const records: KillRecord[] = [...w.kills];
  return { records, points: battlePoints(w) };
}

/**
 * Battle points from the final world (bot mode, PvP server and the client replay use this one rule): one survivor
 * scores; a double kill gives one point each; both alive = timeout, more HP wins and a tie scores nothing (replayed).
 */
export function battlePoints(w: { players: { alive: boolean; hp: number }[] }): [number, number] {
  const [a, b] = w.players;
  const points: [number, number] = [0, 0];
  if (a.alive && !b.alive) points[0] = 1;
  else if (b.alive && !a.alive) points[1] = 1;
  else if (!a.alive && !b.alive) points[0] = points[1] = 1;
  else if (a.hp !== b.hp) points[a.hp > b.hp ? 0 : 1] = 1;
  return points;
}
