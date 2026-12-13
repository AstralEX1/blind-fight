// Run from game/ with node --import tsx scripts/camera-maps-test.ts
// Exercise the actual map pool, movement and portal events. No browser or network required.
import assert from 'node:assert/strict';
import { CameraRig } from '../src/render/camera';
import { contactEvents } from '../src/render/contacts';
import { VIEW_SCALE } from '../src/render/view';
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { DT, MOVE, WORLD_H, WORLD_W, baseStats } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const maps = WORLDS.flatMap(w => w.maps);
const pans: number[] = [];
let frames = 0, gates = 0;
for (const [index, map] of maps.entries()) for (let i = 0; i < 3; i++) {
  const seed = 401 + index * 7 + i;
  const world = makeBattleWorld(map, [baseStats(), baseStats()], seed, i + 1);
  const botA = new Bot(0, seed * 2, BOT_PRESETS.normal);
  const botB = new Bot(1, seed * 2 + 1, BOT_PRESETS.normal);
  const cam = {
    width: WORLD_W * VIEW_SCALE, scene: { world }, x: 0, y: 0, z: 0,
    centerOn(x: number, y: number) { this.x = x; this.y = y; },
    setZoom(z: number) { this.z = z / VIEW_SCALE; },
    setRotation(angle: number) { assert.equal(Math.abs(angle), 0, 'roll outside KO'); },
  };
  const rig = new CameraRig(cam as unknown as ConstructorParameters<typeof CameraRig>[0]);
  rig.startBattle();
  for (let j = 0; j < 100; j++) { rig.advance(DT); rig.present(DT, false); }
  let quiet = 30;
  for (let j = 0; j < 2400; j++) {
    const { x, y } = cam;
    rig.advance(DT);
    const events = rig.hitStop > 0 ? [] : step(world, [botA.think(world, DT), botB.think(world, DT)]);
    if (world.players.some(p => !p.alive)) break;
    for (const e of contactEvents(events)) {
      if (e.t === 'gate' && e.who >= 0) gates++;
      if (!['jump', 'land', 'gunSpawn', 'gunExpire', 'reload', 'pickup', 'tile', 'gate'].includes(e.t)) quiet = 0;
      rig.event(e, i === 1 ? 1 : 0);
    }
    rig.present(DT, false);
    if (++quiet >= 30) pans.push(Math.hypot(cam.x - x, cam.y - y));
    const hw = WORLD_W / (2 * cam.z), hh = WORLD_H / (2 * cam.z);
    const msg = map.name + ' seed ' + seed + ' frame ' + j;
    assert(cam.x - hw >= -1e-5 && cam.x + hw <= WORLD_W + 1e-5, msg);
    assert(cam.y - hh >= -1e-5 && cam.y + hh <= WORLD_H + 1e-5, msg);
    for (const p of world.players) {
      const radius = MOVE.hw * p.stats.bodyScale;
      assert(cam.x - hw <= Math.max(0, p.x - radius) + 1e-5 && cam.x + hw >= Math.min(WORLD_W, p.x + radius) - 1e-5, msg);
      assert(cam.y - hh <= Math.max(0, p.y - p.hh) + 1e-5 && cam.y + hh >= Math.min(WORLD_H, p.y + p.hh) - 1e-5, msg);
    }
    frames++;
  }
}
pans.sort((a, b) => a - b);
const p95 = pans[Math.floor(pans.length * 0.95)];
assert(p95 < 1.3, 'excess camera travel during ordinary movement');
console.log('PASS arena bounds and living bodies', { maps: maps.length, frames, gates, quietPanP95: p95.toFixed(3) });
