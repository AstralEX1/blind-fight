// Run from game/ with node --import tsx scripts/camera-feel-test.ts
import assert from 'node:assert/strict';
import { CAM, CameraRig, reduceShakeEnabled, setReduceShake } from '../src/render/camera';
import { VIEW_SCALE } from '../src/render/view';
import { GUN, MOVE, WORLD_H, WORLD_W } from '../src/sim/constants';
import type { SimEvent } from '../src/sim/world';

const W = WORLD_W, H = WORLD_H;
const shot = { t: 'shot', p: 0, x: 0, y: 0, a: 0, recoil: GUN.recoilAir, weapon: 'pistol' } as const;
const death = { t: 'death', p: 0, by: 1, x: 270, y: 210, vx: 680, vy: -300, selfOut: false } as const;

function setup(x = W / 2, y = H / 2, spread = 200) {
  const players = [{ x: x - spread / 2, y, alive: true }, { x: x + spread / 2, y, alive: true }];
  const cam = {
    width: W * VIEW_SCALE, scene: { world: { players } },
    x: 0, y: 0, z: 0, a: 0,
    centerOn(cx: number, cy: number) { this.x = cx; this.y = cy; },
    setZoom(n: number) { this.z = n / VIEW_SCALE; },
    setRotation(n: number) { this.a = n; },
  };
  const rig = new CameraRig(cam as unknown as ConstructorParameters<typeof CameraRig>[0]);
  const tick = (dt: number, events: SimEvent[] = [], dying = false, seat: 0 | 1 = 0) => {
    rig.advance(dt);
    for (const e of events) rig.event(e, seat);
    rig.present(dt, dying);
    const c = Math.cos(cam.a), s = Math.abs(Math.sin(cam.a));
    const halfW = (W * c + H * s) / (2 * cam.z), halfH = (H * c + W * s) / (2 * cam.z);
    assert(cam.z >= 1 && cam.z <= 1 + CAM.zoomMax + 1e-6);
    assert(cam.x - halfW >= -1e-5 && cam.x + halfW <= W + 1e-5, 'visible beyond side of arena');
    assert(cam.y - halfH >= -1e-5 && cam.y + halfH <= H + 1e-5, 'visible beyond top or bottom');
    if (!dying && !rig.sliding) {
      for (const p of players) if (p.alive) {
        assert(cam.x - halfW <= Math.max(0, p.x - MOVE.hw) + 1e-5 && cam.x + halfW >= Math.min(W, p.x + MOVE.hw) - 1e-5, 'fighter clipped horizontally');
        assert(cam.y - halfH <= Math.max(0, p.y - MOVE.hh) + 1e-5 && cam.y + halfH >= Math.min(H, p.y + MOVE.hh) - 1e-5, 'fighter clipped vertically');
      }
    }
  };
  rig.startBattle();
  const settle = () => { for (let i = 0; i < 180; i++) tick(1 / 60); };
  return { cam, rig, players, tick, settle };
}

// Camera must carry the very first recoil frame regardless of which side of the map is active.
for (const hz of [20, 30, 60, 144]) for (const x of [320, 640, 960]) {
  for (const seat of [0, 1] as const) {
    const { cam, tick, settle } = setup(x, 460);
    settle();
    const before = cam.x, zoom = cam.z;
    tick(1 / hz, [{ ...shot, p: seat }], false, seat);
    assert(Math.abs(before - cam.x - CAM.ev.shotLocal.kick) < 0.1, 'local kick was delayed, damped or swallowed by follow');
    assert(Math.abs(cam.z - zoom) < 0.001, 'firing changed framing');
    for (let i = 0; i < hz; i++) tick(1 / hz);
    assert(Math.abs(cam.x - before) < 0.35, 'spring has not settled');
    const rest = cam.x;
    tick(1 / hz, [{ ...shot, p: seat === 0 ? 1 : 0 }], false, seat);
    assert(Math.abs(rest - cam.x - CAM.ev.shotRemote.kick) < 0.35, 'guest/host recoil was reversed');
  }
}

// An item with no impulse does not start burst damping.
{
  const { cam, tick, settle } = setup();
  settle();
  const before = cam.x;
  tick(1 / 60, [{ ...shot, recoil: 0 }]);
  assert.equal(cam.x, before, 'a recoil-free toy moved the camera');
  tick(1 / 60, [shot]);
  assert(Math.abs(before - cam.x - CAM.ev.shotLocal.kick) < 0.1, 'a zero impulse consumed the first shot');
}

// A steady chase should never transition from a stationary view to tracking at full world speed.
{
  const { players, cam, tick, settle } = setup(340, 430);
  settle();
  let prev = cam.x, maxPan = 0;
  for (let i = 0; i < 120; i++) {
    for (const p of players) p.x += MOVE.run / 60;
    tick(1 / 60);
    maxPan = Math.max(maxPan, Math.abs(cam.x - prev));
    prev = cam.x;
  }
  assert(maxPan < 1, 'follow overshot on a center crossing');
  console.log('Chase peak pan (world px/frame at 60Hz)', maxPan.toFixed(3));
}

// Sustained fire keeps a readable first kick but cannot build a camera oscillation or pulse the zoom.
{
  const { cam, tick, settle } = setup();
  settle();
  const z = cam.z;
  let energy = 0;
  for (let i = 0; i < 120; i++) {
    tick(1 / 60, i % 3 === 0 ? [{ ...shot, weapon: 'minigun', recoil: 55 }] : []);
    energy += (cam.x - W / 2) ** 2;
    assert(Math.abs(cam.z - z) < 0.001);
  }
  const rms = Math.sqrt(energy / 120);
  assert(rms < 2.2, 'too much sustained motion for a fixed pointer');
  console.log('Sustained recoil RMS (world px)', rms.toFixed(3));
}

// Corner gates, spring launches and rapid separation must fit both bodies without a one-frame crop.
{
  const { cam, players, tick, settle, rig } = setup();
  settle();
  for (let i = 0; i < 300; i++) {
    players[0].x = i === 0 ? MOVE.hw : i * 113 % W;
    players[0].y = i === 0 ? MOVE.hh : i * 251 % H;
    players[1].x = i === 0 ? W - MOVE.hw : i * 173 % W;
    players[1].y = i === 0 ? H - MOVE.hh : i * 103 % H;
    tick(1 / 60, [shot, { t: 'edge', p: 0, x: 0, y: 150, side: 'left', dmg: 50 }]);
  }
  tick(1 / 60, [death], true);
  assert(rig.hitStop === CAM.ev.death.stop);
  for (let i = 0; i < 24; i++) tick(1 / 60, [], true);
  assert(Math.abs(cam.z - 1 - CAM.zoomMax) < 1e-5 && cam.x < W / 2 && cam.y < H / 2);
  rig.startBattle();
  assert(rig.hitStop === 0 && rig.timeScale === 1 && rig.trauma === 0);
  tick(1 / 60);
  assert(cam.z === 1 && cam.a === 0 && cam.x === W / 2 && cam.y === H / 2, 'leftover motion on reset');
}

// The preference works even in this storage-less process. Visual opt-out preserves the normal sim clock.
{
  setReduceShake(true);
  assert(reduceShakeEnabled());
  const { cam, tick, rig } = setup(340, 420);
  assert(!rig.sliding && rig.mapOffsetY === 0);
  tick(1 / 60, [shot]);
  tick(1 / 60, [death], true);
  assert(rig.hitStop === CAM.ev.death.stop);
  for (let i = 0; i < 20; i++) {
    tick(1 / 60, [], true);
    assert(cam.x === W / 2 && cam.y === H / 2 && cam.z === 1 && cam.a === 0);
  }
  assert(rig.timeScale === CAM.slowScale);
  setReduceShake(false);
}
console.log('PASS camera framing, first-frame recoil, sustained aim, guest seat, KO, reset and reduced motion');
