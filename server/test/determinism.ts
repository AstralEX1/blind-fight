// Determinism and snapshot-completeness checks of the shared sim on every map, run headless in Node.
// 1. Same seed + same inputs, two runs -> identical state hash every tick.
// 2. A world restored from a JSON wire snapshot every 7 ticks stays identical to the continuous run.
// 3. Cost of step() and size of a snapshot.
import { Bot, BOT_PRESETS } from '../../game/src/sim/bot';
import { DT, baseStats } from '../../game/src/sim/constants';
import { WORLDS } from '../../game/src/sim/worlds';
import { makeWorld, step } from '../../game/src/sim/world';
import type { PlayerInput, World } from '../../game/src/sim/world';
import type { MapData } from '../../game/src/sim/map';
import { applyWorld, crateStartOf, encodeWorld, worldHash } from '../../game/src/net/snapshot';

const TICKS = Number(process.argv.find((a) => a.startsWith('--ticks='))?.split('=')[1] ?? 1800);
const maps: MapData[] = WORLDS.flatMap((w) => w.maps);
let bad = 0;
let stepMs = 0, steps = 0, maxStep = 0, snapBytes = 0, snapN = 0, snapMax = 0;

function botInputs(w: World, bots: [Bot, Bot]): [PlayerInput, PlayerInput] {
  return [bots[0].think(w, DT), bots[1].think(w, DT)];
}

for (const [mi, map] of maps.entries()) {
  const seed = 1000 + mi;
  // record inputs once from a bot-vs-bot run, so every replay uses the same input list
  const rec: [PlayerInput, PlayerInput][] = [];
  const a = makeWorld(map, [baseStats(), baseStats()], seed);
  const bots: [Bot, Bot] = [new Bot(0, seed, BOT_PRESETS.hard), new Bot(1, seed + 1, BOT_PRESETS.hard)];
  const hashesA: string[] = [];
  const ca = crateStartOf(a);
  for (let k = 0; k < TICKS; k++) {
    const ins = botInputs(a, bots);
    if (!ins.every(input => Number.isFinite(input.aim))) throw new Error(`${map.name}@${k}: non-finite bot aim`);
    rec.push([{ ...ins[0] }, { ...ins[1] }]);
    const t0 = performance.now();
    step(a, ins);
    const dt = performance.now() - t0;
    stepMs += dt; steps++; if (dt > maxStep) maxStep = dt;
    hashesA.push(worldHash(a, map, ca));
    if (k % 2 === 0) {
      const n = JSON.stringify(encodeWorld(a, map, ca)).length;
      snapBytes += n; snapN++; if (n > snapMax) snapMax = n;
    }
  }
  // run 2: same inputs
  const b = makeWorld(map, [baseStats(), baseStats()], seed);
  const cb = crateStartOf(b);
  let div = -1;
  for (let k = 0; k < TICKS; k++) {
    step(b, rec[k]);
    if (div < 0 && worldHash(b, map, cb) !== hashesA[k]) div = k;
  }
  // run 3: restore from a JSON wire snapshot of run 1's state every 7 ticks
  const c = makeWorld(map, [baseStats(), baseStats()], seed);
  const cc = crateStartOf(c);
  const src = makeWorld(map, [baseStats(), baseStats()], seed);
  const cs = crateStartOf(src);
  let rdiv = -1, restores = 0;
  for (let k = 0; k < TICKS; k++) {
    step(src, rec[k]);
    step(c, rec[k]);
    if (k % 7 === 0) {
      const wire = JSON.parse(JSON.stringify(encodeWorld(src, map, cs, true)));
      applyWorld(c, wire, map, cc);
      restores++;
    }
    if (rdiv < 0 && worldHash(c, map, cc) !== hashesA[k]) {
      rdiv = k;
      const expected = encodeWorld(src, map, cs, true), actual = encodeWorld(c, map, cc, true);
      const diff = (a: unknown, b: unknown, path: string): void => {
        if (a === b) return;
        if (a && b && typeof a === 'object' && typeof b === 'object') {
          for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diff(Reflect.get(a, key), Reflect.get(b, key), `${path}.${key}`);
        } else console.error(`${path}: expected ${a}, restored ${b}`);
      };
      diff(expected, actual, `${map.name}@${k}`);
    }
  }
  const ok = div < 0 && rdiv < 0;
  if (!ok) bad++;
  const deaths = a.players.filter((p) => !p.alive).length;
  console.log(`${ok ? 'ok ' : 'BAD'} ${map.name.padEnd(16)} run-twice ${div < 0 ? 'identical' : 'DIVERGED@' + div}, restore x${restores} ${rdiv < 0 ? 'identical' : 'DIVERGED@' + rdiv}, deaths ${deaths}, bullets ${a.nextBulletId - 1}, bodies ${a.props.bodies.length}`);
}
console.log(`maps ${maps.length}, ticks/map ${TICKS}`);
console.log(`step(): avg ${(stepMs / steps).toFixed(4)} ms, max ${maxStep.toFixed(2)} ms (node ${process.version})`);
console.log(`snapshot JSON: avg ${(snapBytes / snapN).toFixed(0)} B, max ${snapMax} B`);
console.log(bad ? `RESULT: ${bad} map(s) FAILED` : 'RESULT: deterministic and snapshot-complete on every map');
process.exit(bad ? 1 : 0);
