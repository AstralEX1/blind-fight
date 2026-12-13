// Run from game/ with node --import tsx scripts/toy-feedback-test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setReduceShake } from '../src/render/camera';
import type { ParticleSpec } from '../src/render/fx';
import { ToyFeedback } from '../src/render/toy-feedback';
import { WEAPON_ART } from '../src/render/weapons';
import { COLS, DT, PUNCH, TILE, WEAPONS, baseStats } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { returning } from '../src/sim/toys';
import { fireWeapon } from '../src/sim/weapons';
import { IDLE_INPUT, makeWorld, step } from '../src/sim/world';

const pose = { x: 240, y: 240, hh: 32 };
const shot = { x: 276, y: 235, a: 0 };
function fixture() {
  const particles: ParticleSpec[] = [];
  const toys = new ToyFeedback({ add(p) { particles.push(p); } });
  return { toys, particles };
}

test('five distinct silhouettes stay flat, compact and short at every aim angle', () => {
  const silhouettes = new Set<string>();
  for (const kind of ['mitt', 'jelly', 'loop', 'puff', 'hopstar'] as const) {
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 2.37]) {
      const { toys, particles } = fixture();
      if (kind === 'mitt') toys.mitt(shot.x, shot.y, a, shot);
      else toys.release(kind, { ...shot, a }, pose);
      assert.ok(particles.length > 0 && particles.length <= 6, kind);
      assert.ok(particles.some(p => p.color === WEAPON_ART[kind].color), kind);
      for (const p of particles) {
        assert.ok(!p.add && !p.paint && !p.bounce && !p.top, kind);
        assert.ok((p.life ?? Infinity) + (p.delay ?? 0) <= 0.36, kind);
        assert.ok(Object.values(p).every(v => typeof v !== 'number' || Number.isFinite(v)), kind);
      }
      if (a === 0) silhouettes.add([...new Set(particles.map(p => p.kind))].sort().join());
    }
  }
  assert.equal(silhouettes.size, 5);
});

test('jelly lands on the actual floor and the two self-lifts start at the visible feet', () => {
  const { toys, particles } = fixture();
  const pad = { x: 8.5 * TILE, y: 11 * TILE, a: -Math.PI / 2 };
  toys.release('jelly', pad, pose);
  assert.ok(particles.every(p => Math.abs(p.x - pad.x) <= TILE / 2 && p.y <= pad.y));
  assert.ok(particles.some(p => p.kind === 'ring' && p.asp! < 0.4 && p.x === pad.x));
  for (const kind of ['hopstar', 'puff'] as const) {
    particles.length = 0;
    const low = { ...pose, hh: 19 };
    toys.release(kind, shot, low);
    assert.ok(particles.some(p => Math.abs(p.x - low.x) <= 10 && Math.abs(p.y - low.y - low.hh) <= 3));
  }
});

test('mitt unfolds along the swing and leaves hit confirmation to the contact event', () => {
  for (const dir of [Math.PI, -Math.PI / 2, 0.73]) {
    const { toys, particles } = fixture();
    toys.mitt(shot.x, shot.y, dir, shot);
    const arc = particles.find(p => p.kind === 'arc')!;
    assert.ok(Math.abs(arc.x - shot.x - WEAPONS.mitt.reach! * Math.cos(dir)) < 1e-6);
    assert.ok(Math.abs(arc.y - shot.y - WEAPONS.mitt.reach! * Math.sin(dir)) < 1e-6);
    assert.ok(arc.delay! > 0 && arc.delay! <= PUNCH.windup);
    assert.ok(!particles.some(p => p.kind === 'star' || p.kind === 'glow'));
  }
});

test('raised mitt clears the face and a rapid reversal ignores the previous hand pose', () => {
  const { toys, particles } = fixture();
  const raised = { x: shot.x + 13, y: shot.y - 48 };
  toys.mitt(shot.x, shot.y, -Math.PI / 2, raised);
  const arc = particles.find(p => p.kind === 'arc')!;
  assert.equal(arc.x, raised.x);
  assert.ok(arc.vy! < 0);
  particles.length = 0;
  toys.mitt(shot.x, shot.y, Math.PI / 2, raised);
  assert.equal(particles.find(p => p.kind === 'arc')!.x, shot.x);
});

test('one natural reversal per disc, with no replay on paused frames, reflections or late joins', () => {
  const { toys, particles } = fixture();
  const map = parseMap('Disc lane', [
    ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
  ]);
  const w = makeWorld(map, [baseStats(), baseStats()], 16);
  const p = w.players[0];
  p.weapon = 'loop';
  p.ammo = WEAPONS.loop.ammo;
  fireWeapon(w, p, 'loop', [], 0);
  const b = w.bullets[0];
  const outgoing = { ...b };
  let tipX = b.x;
  for (let i = 0; i < 1 / DT && !returning(b); i++) {
    tipX = b.x;
    toys.disc(b);
    assert.equal(particles.length, 0);
    step(w, [IDLE_INPUT, IDLE_INPUT]);
  }
  assert.ok(returning(b) && b.vx < 0);
  const arrival = Object.freeze({ ...b });
  toys.disc(arrival);
  assert.ok(particles.length >= 2 && particles.length <= 4);
  assert.ok(particles.every(q => Math.abs(q.x - tipX) < 20 && Math.cos(q.rot!) > 0));
  particles.length = 0;
  for (let i = 0; i < 30; i++) toys.disc(arrival);
  toys.disc(outgoing);
  toys.disc(arrival);
  toys.clear();
  toys.disc(arrival);
  toys.clear();
  toys.disc(outgoing);
  toys.disc({ ...arrival, reflected: true });
  toys.disc(arrival);
  assert.equal(particles.length, 0);
  toys.clear();
  toys.disc(outgoing);
  toys.disc(arrival);
  assert.ok(particles.length > 0, 'IDs can repeat on a new map');
  particles.length = 0;
  setReduceShake(true);
  try {
    toys.clear();
    toys.disc(outgoing);
    toys.disc(arrival);
    toys.mitt(shot.x, shot.y, shot.a, shot);
    for (const kind of ['jelly', 'loop', 'puff', 'hopstar'] as const) toys.release(kind, shot, pose);
    assert.equal(particles.length, 0);
  } finally { setReduceShake(false); }
});
