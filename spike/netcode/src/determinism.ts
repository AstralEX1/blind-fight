// Determinism checks for the unchanged sim.
// 1. same inputs -> same state (two independent runs, per-tick JSON compare)
// 2. snapshot completeness: continuous run == run restored from a serialized snapshot + replay
// 3. prints a hash of a 3600-tick run; compare with the browser (window.__simHash() on the client page)
import { createHash } from 'node:crypto';
import { inputs, simHash } from './simhash';
import { MAPS, IDLE_INPUT, applyWorld, baseStats, makeWorld, serializeWorld, step } from './core';
import type { World } from './core';
const fresh = (): World => makeWorld(MAPS[0], [baseStats(), baseStats()]);
const snapJson = (w: World) => JSON.stringify({ p: w.players, b: w.bullets, nb: w.nextBulletId, t: w.time });

let ok = true;
// 1
for (const seed of [1, 2, 3]) {
  const ins = inputs(seed, 3600);
  const a = fresh(), b = fresh();
  let diff = -1;
  ins.forEach((i, k) => { step(a, i); step(b, i); if (diff < 0 && snapJson(a) !== snapJson(b)) diff = k; });
  console.log(`1. run-twice seed ${seed}: ${diff < 0 ? 'identical for 3600 ticks' : 'DIVERGED at tick ' + diff}`);
  if (diff >= 0) ok = false;
}
// 2: restore from the wire snapshot (JSON round trip, stats NOT included) at tick K, replay the rest, compare to continuous
{
  const ins = inputs(7, 1800);
  const cont = fresh();
  const restored = fresh();
  let bad = -1, nSnap = 0;
  ins.forEach((i, k) => {
    step(cont, i);
    step(restored, i);
    if (k % 7 === 0) { // snapshot over the wire into `restored`, mid-flight bullets, cooldowns included
      const wire = JSON.parse(JSON.stringify(serializeWorld(cont)));
      applyWorld(restored, wire); nSnap++;
    }
    if (bad < 0 && snapJson(cont) !== snapJson(restored)) bad = k;
  });
  console.log(`2. snapshot restore every 7 ticks (${nSnap} restores): ${bad < 0 ? 'state identical after every restore+replay' : 'DIVERGED at tick ' + bad}`);
  if (bad >= 0) ok = false;
}
// 3
console.log('3. simHash (node ' + process.version + '):', [30, 100, 300, 1000, 3600].map((n) => `${n}:${simHash(inputs(42, n))}`).join(' '));
console.log(ok ? 'RESULT: deterministic and snapshot-complete' : 'RESULT: PROBLEM');
void IDLE_INPUT; void createHash;
