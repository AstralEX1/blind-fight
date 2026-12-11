// Tick trace of one base-mode cross-check fight (no cards): npx tsx scripts/balance/trace.ts <i> <baseSeed=11> <fromTick> <toTick>. Prints hp, grounded, airSnap, y, vy of both fighters and the events of each tick.
import { Bot, BOT_PRESETS } from '../../src/sim/bot';
import { DT } from '../../src/sim/constants';
import { buildStats } from '../../src/sim/upgrades';
import { makeWorld, step } from '../../src/sim/world';
import { ALL_MAPS, mixSeed } from './facts-run';
const [i, baseSeed, from, to] = process.argv.slice(2).map(Number);
const map = ALL_MAPS[i % ALL_MAPS.length]; const seed = mixSeed(baseSeed, i);
const w = makeWorld(map, [buildStats([]), buildStats([])], seed);
const bots = [new Bot(0, (seed * 2 + 1) >>> 0, BOT_PRESETS.normal), new Bot(1, (seed * 2 + 2) >>> 0, BOT_PRESETS.normal)];
for (let n = 0; n < 3600 && w.players[0].alive && w.players[1].alive; n++) {
  const tt = Math.round(w.time / DT) + 1; if (tt >= from && tt <= to) console.log('  pre bullets', JSON.stringify(w.bullets.map((b: any) => ({id: b.id, o: b.owner, k: b.kind, bn: b.bounced, rf: b.reflected, age: b.age, x: Math.round(b.x), y: Math.round(b.y)}))));
  const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
  const t = Math.round(w.time / DT);
  if (t >= from && t <= to) console.log(t, w.players.map((p) => `hp ${p.hp.toFixed(0)} g ${p.grounded?1:0} snap ${(p as any).airSnap?1:0} y ${p.y.toFixed(0)} vy ${p.vy.toFixed(0)} wall ${(p as any).wallDir ?? ''}`).join(' | '), JSON.stringify(ev.filter((e: any) => e.t !== 'step').map((e: any) => ({t: e.t, p: e.p, by: e.by, o: e.owner, k: e.kind, x: Math.round(e.x), y: Math.round(e.y)}))), 'kills', w.kills.length);
}
console.log('map', map.name, 'final time', Math.round(w.time / DT), w.kills.map((k) => JSON.stringify(k)).join(' '));
