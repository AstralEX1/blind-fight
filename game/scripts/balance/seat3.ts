// Pass 3 seat check on the product battle runner (fight-runner playBattle: spawn side alternates by battle number,
// same-tick double kill gives one point to each seat). Equal bots, no cards. (seatbias.ts is the pass-2 version.)
// Run (from game/):  npx tsx scripts/balance/seat3.ts <fightsPerArena> <seed> [i/N] > out.jsonl
// Output: one JSON line per arena: seat-0 wins, seat-1 wins, double kills, draws, split by the spawn side of seat 0.
import { playBattle, makeBattleWorld } from '../../src/sim/fight-runner';
import { buildStats } from '../../src/sim/upgrades';
import { ALL_MAPS, mixSeed } from './facts-run';

const n = Number(process.argv[2] ?? 200);
const seed = Number(process.argv[3] ?? 5);
const [sh, shN] = (process.argv[4] ?? '0/1').split('/').map(Number);
ALL_MAPS.forEach((map, ai) => {
  if (ai % shN !== sh) return;
  const r = { map: map.name, ai, n, seed, w0: 0, w1: 0, dbl: 0, draw: 0, left: { w0: 0, w1: 0, n: 0 }, right: { w0: 0, w1: 0, n: 0 } };
  for (let i = 0; i < n; i++) {
    const s = mixSeed(seed, ai, i);
    const bn = i + 1;
    const w = makeBattleWorld(map, [buildStats([]), buildStats([])], s, bn);
    const left0 = w.players[0].x < w.players[1].x;
    const b = playBattle(map, [buildStats([]), buildStats([])], s, ['normal', 'normal'], bn);
    const side = left0 ? r.left : r.right;
    side.n++;
    if (b.points[0] && b.points[1]) r.dbl++;
    else if (b.points[0]) { r.w0++; side.w0++; }
    else if (b.points[1]) { r.w1++; side.w1++; }
    else r.draw++;
  }
  console.log(JSON.stringify(r));
});
