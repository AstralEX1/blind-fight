// Seat bias check (SWAP=1 swaps the two spawn points, so a spawn effect flips sign and an engine effect does not): base stats, normal vs normal, seat 0 always the same seat. Run (from game/): npx tsx scripts/balance/seatbias.ts [nPerMap] [seed]
import { Bot, BOT_PRESETS } from '../../src/sim/bot';
import { DT } from '../../src/sim/constants';
import { buildStats } from '../../src/sim/upgrades';
import { makeWorld, step } from '../../src/sim/world';
import { ALL_MAPS, mixSeed } from './facts-run';
const n = Number(process.argv[2] ?? 200), base = Number(process.argv[3] ?? 5);
let tot0 = 0, totN = 0, dbl = 0;
const rows: [string, number, number, number, number][] = [];
const SWAP = process.env.SWAP === '1';
for (const map0 of ALL_MAPS) {
  const map = SWAP ? { ...map0, spawns: [map0.spawns[1], map0.spawns[0]] } as typeof map0 : map0;
  let w0 = 0, k = 0, both = 0; let spawnDx = 0;
  for (let i = 0; i < n; i++) {
    const seed = mixSeed(base, i, map.name.length * 131 + map.name.charCodeAt(0));
    const w = makeWorld(map, [buildStats([]), buildStats([])], seed);
    if (i === 0) spawnDx = w.players[1].x - w.players[0].x;
    const bots = [new Bot(0, (seed * 2 + 1) >>> 0, BOT_PRESETS.normal), new Bot(1, (seed * 2 + 2) >>> 0, BOT_PRESETS.normal)];
    for (let t = 0; t < 3600 && w.players[0].alive && w.players[1].alive; t++) step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    const a = w.players[0], b = w.players[1];
    if (a.alive && !b.alive) w0++; else if (a.alive === b.alive) { if (!a.alive) both++; else if (a.hp > b.hp) w0++; else if (a.hp === b.hp) w0 += 0.5; }
    k++;
  }
  rows.push([map.name, w0 / k, both / k, spawnDx, k]); tot0 += w0; totN += k; dbl += both;
}
console.log(`seat 0 wins ${(100 * tot0 / totN).toFixed(1)}% of ${totN} fights; double kills ${(100 * dbl / totN).toFixed(1)}%`);
rows.sort((a, b) => b[1] - a[1]);
for (const r of rows) console.log(`${r[0].padEnd(16)} seat0 ${(100 * r[1]).toFixed(0)}%  dbl ${(100 * r[2]).toFixed(1)}%  spawn dx ${r[3].toFixed(0)}`);
