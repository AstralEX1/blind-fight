// Local, deterministic checks of the real render rig. No Phaser scene, wallet or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FighterView } from '../src/render/fighter';
import { PT, DIM } from '../src/render/stickman/rig';
import { COLS, ROWS, MOVE } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { makePlayer } from '../src/sim/world';

const floor = 400;
const map = parseMap('flat', Array.from({ length: ROWS }, (_, r) =>
  r === 9 ? 'A' + '.'.repeat(COLS - 2) + 'B' : (r >= 10 ? '#' : '.').repeat(COLS)));
function actor() {
  const p = makePlayer(0, 220, floor - MOVE.hh);
  p.grounded = true;
  const v = new FighterView(0xff7711, 0x341100, p.x, p.y);
  v.update(p, map, 1 / 60);
  return { p, v };
}

test('idle guard keeps both knees apart and both feet planted in either direction', () => {
  for (const face of [1, -1]) {
    const { v, p } = actor();
    p.aim = face === 1 ? 0 : Math.PI;
    const state = structuredClone(p);
    for (let frame = 0; frame < 240; frame++) {
      v.update(p, map, 1 / 60);
      if (frame < 60) continue;
      const q = v.rig.pts;
      const hip = q[PT.PELVIS];
      assert.ok(q[PT.KNEE_L].x < hip.x && q[PT.KNEE_R].x > hip.x);
      assert.ok(q[PT.KNEE_R].x - q[PT.KNEE_L].x > 8);
      assert.ok(q[PT.FOOT_R].x - q[PT.FOOT_L].x > 16);
      for (const foot of [q[PT.FOOT_L], q[PT.FOOT_R]]) {
        assert.ok(Math.abs(foot.y - floor) < 0.25);
        assert.ok(Math.abs(foot.x - p.x) + DIM.line / 2 <= MOVE.hw + 0.1);
      }
    }
    assert.deepEqual(p, state);
  }
});

test('jump, landing and immediate rebound never teleport the drawn pose', () => {
  const { p, v } = actor();
  p.grounded = false;
  p.vy = 920;
  for (let i = 0; i < 8; i++) v.update(p, map, 1 / 60);
  const stretch = v.sq.x;
  v.onLand(920);
  assert.equal(v.sq.x, stretch);
  p.grounded = true;
  p.vy = 0;
  for (let i = 0; i < 6; i++) v.update(p, map, 1 / 60);
  const compression = v.sq.x;
  assert.ok(compression < -0.04);
  v.onJump();
  assert.equal(v.sq.x, compression);
});

for (const hz of [20, 30, 60, 90, 120, 144]) {
  test('both feet pass the hips and alternate lift at ' + hz + ' Hz', () => {
    const { p, v } = actor();
    const extrema = [PT.FOOT_L, PT.FOOT_R].map(i => ({ i, front: -Infinity, back: Infinity, lift: 0, support: 0 }));
    let headMin = Infinity, headMax = -Infinity;
    p.vx = MOVE.run;
    for (let i = 0; i < hz * 2; i++) {
      p.x += p.vx / hz;
      v.update(p, map, 1 / hz);
      if (i < hz / 2) continue;
      const pts = v.rig.pts;
      for (const e of extrema) {
        const dx = pts[e.i].x - pts[PT.PELVIS].x;
        e.front = Math.max(e.front, dx);
        e.back = Math.min(e.back, dx);
        e.lift = Math.max(e.lift, floor - pts[e.i].y);
        if (Math.abs(pts[e.i].y - floor) < 2.5) e.support++;
      }
      headMin = Math.min(headMin, pts[PT.HEAD].y);
      headMax = Math.max(headMax, pts[PT.HEAD].y);
    }
    for (const e of extrema) {
      assert.ok(e.front > 6 && e.back < -6 && e.lift > 6 && e.support >= hz / 5, JSON.stringify(e));
    }
    assert.ok(headMax - headMin < 8, 'stable head during a run');
  });
}

test('long frames, landing, reversal, wall, hit stop, ragdoll, respawn', () => {
  const { p, v } = actor();
  const dt = [1 / 60, 1 / 144, 0.05, 1 / 30];
  for (let i = 0; i < 150; i++) {
    const h = dt[i % dt.length];
    p.aim = i < 12 ? 0 : Math.PI;
    p.vx = i < 20 ? 240 : i < 56 ? -240 : 0;
    p.x += p.vx * h;
    p.grounded = i < 12 || i >= 38;
    p.wallDir = i >= 32 && i < 37 ? -1 : 0;
    p.vy = p.grounded ? 0 : Math.min(880, -740 + (i - 12) * 65);
    p.y += p.vy * h;
    if (i === 12) v.onJump();
    if (i === 38) v.onLand(880);
    if (i === 46) v.onHit();
    if (i === 63) v.onPunch(Math.PI);
    if (i === 80) v.die(160, -250);
    const state = { ...p };
    v.update(p, map, h);
    assert.deepEqual(p, state);
    const pts = v.rig.pts;
    assert.ok(pts.every(q => Number.isFinite(q.x + q.y + q.vx + q.vy)));
    if (i < 80) {
      const torso = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      assert.ok(Math.abs(torso - DIM.torso) < 2.5, 'torso length ' + torso);
    }
  }
  const before = v.rig.pts.map(q => [q.x, q.y]);
  v.update(p, map, 0);
  assert.deepEqual(v.rig.pts.map(q => [q.x, q.y]), before);
  v.reset(700, 368);
  p.x = 700; p.y = 368;
  v.update(p, map, 1 / 60);
  assert.ok(!v.dead && Math.abs(v.rig.pts[PT.PELVIS].x - 700) < 1);
});

test('an abrupt correction moves the entire rig without pulling the torso apart', () => {
  const { v } = actor();
  const control = actor().v.rig;
  Object.assign(control, { pts: v.rig.pts.map(q => ({ ...q })) });
  const hips = v.rig.pts[PT.PELVIS];
  const anchor = { x: hips.x + 90, y: hips.y - 50, maxDrift: 16 };
  v.rig.step(map, 1 / 120, anchor);
  control.step(map, 1 / 120);
  assert.ok(Math.abs(Math.hypot(hips.x - anchor.x, hips.y - anchor.y) - anchor.maxDrift) < 1e-6);
  for (let i = 0; i < control.pts.length; i++) {
    const a = v.rig.pts[i], b = control.pts[i];
    assert.ok(Math.hypot(a.vx - b.vx, a.vy - b.vy) < 1e-6);
  }
});

test('the head stays over the shoulders, feet meet the floor and a KO keeps the current pose', () => {
  const { v, p } = actor();
  for (let i = 0; i < 115; i++) {
    p.vx = MOVE.run;
    p.x += p.vx / 60;
    if (i === 60) { p.grounded = false; p.vy = -MOVE.jump; v.onJump(); }
    if (!p.grounded) {
      p.vy += MOVE.gravity / 60;
      p.y += p.vy / 60;
      if (p.y + p.hh >= floor) { p.y = floor - p.hh; p.grounded = true; v.onLand(p.vy); p.vy = 0; }
    }
    v.update(p, map, 1 / 60);
    const q = v.rig.pts;
    assert.ok(q[PT.HEAD].y < q[PT.CHEST].y, 'neck folded at ' + i);
    if (p.grounded) assert.ok(Math.max(q[PT.FOOT_L].y, q[PT.FOOT_R].y) <= floor + 0.01);
    if (i > 70 && p.grounded) {
      const pose = q.map(pt => [pt.x, pt.y]);
      const sx = v.sx;
      v.die(120, -200);
      assert.equal(v.sx, sx);
      assert.deepEqual(q.map(pt => [pt.x, pt.y]), pose);
      return;
    }
  }
  assert.fail('jump did not land');
});

test('steady motion between 60 Hz simulation ticks stays smooth on other displays', () => {
  for (const hz of [50, 72, 90, 120, 144]) {
    const { v, p } = actor();
    p.vx = MOVE.run;
    let prev = p.x, prev2 = p.x;
    for (let i = 1; i <= hz * 2; i++) {
      p.x = 220 + Math.floor(i * 60 / hz) * MOVE.run / 60;
      v.update(p, map, 1 / hz);
      const x = v.rig.pts[PT.PELVIS].x;
      if (i > hz / 2) assert.ok(Math.abs(x - 2 * prev + prev2) < 2.3, 'pelvis jitter at ' + hz);
      prev2 = prev; prev = x;
    }
  }
});
