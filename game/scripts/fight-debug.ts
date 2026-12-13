// Debug: why do bot fights on a map run long? Prints per-fight end time, hp, positions every 10 s.
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { DT, baseStats } from '../src/sim/constants';
import { WORLDS } from '../src/sim/worlds';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';
import { makeWorld, step } from '../src/sim/world';

const ARGV: string[] = (globalThis as unknown as { process?: { argv: string[] } }).process?.argv ?? [];
const name = ARGV[2] ?? 'Turnstile';
const BASE = ARGV[3] === 'base';
const m = BASE ? ROUNDS_MAPS.find((e) => e.map.name.toLowerCase() === name.toLowerCase())!.map : WORLDS.flatMap((w) => w.maps).find((x) => x.name.toLowerCase() === name.toLowerCase())!;
for (let s = 0; s < 6; s++) {
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const bots = [new Bot(0, 900 + s * 2, BOT_PRESETS.normal), new Bot(1, 901 + s * 2, BOT_PRESETS.normal)];
  let i = 0;
  let shots = 0;
  const log: string[] = [];
  for (; i < 60 * 60 && w.players[0].alive && w.players[1].alive; i++) {
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    shots += ev.filter((e) => e.t === 'shot').length;
    if (i % 600 === 0) log.push(w.players.map((p) => `(${(p.x / 40).toFixed(1)},${(p.y / 40).toFixed(1)} hp${Math.round(p.hp)})`).join(' '));
  }
  console.log(`fight ${s}: ${(i / 60).toFixed(1)} s, shots ${shots}, alive ${w.players.map((p) => p.alive)}  ${log.join(' | ')}`);
}
