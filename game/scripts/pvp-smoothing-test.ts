// Run from game with node --import tsx scripts/pvp-smoothing-test.ts
import assert from 'node:assert/strict';
import { Predictor } from '../src/net/predictor';
import { encodeWorld } from '../src/net/snapshot';
import { baseStats } from '../src/sim/constants';
import { WORLDS } from '../src/sim/worlds';
import { IDLE_INPUT } from '../src/sim/world';

const make = (seat: 0 | 1) => new Predictor(seat, WORLDS[0].maps[0], [baseStats(), baseStats()], 5);
function shift(p: Predictor, dx: number) {
  const w = encodeWorld(p.world, p.template, p.crate0);
  for (const body of w.p) body.x += dx;
  p.onSnapshot({ k: p.serverTick + 1, a: 0, ri: [], mi: [], w });
}
for (const seat of [0, 1] as const) {
  const other = 1 - seat;
  const p = make(seat);
  const x = p.world.players[other].x;
  shift(p, 200);
  assert.equal(p.off[seat].x, 0);
  assert.equal(p.world.players[other].x, x + 200);
  assert.equal(p.world.players[other].x + p.off[other].x, x);
  const state = JSON.stringify(p.world);
  p.decay(1 / 60);
  assert.ok(p.off[other].x > -200 && p.off[other].x < -160);
  for (let i = 0; i < 60; i++) p.decay(1 / 60);
  assert.equal(p.off[other].x, 0);
  assert.equal(JSON.stringify(p.world), state);
  shift(p, 190);
  shift(p, 190);
  assert.equal(p.off[other].x, 0);
  shift(p, 30);
  p.world.players[other].alive = false;
  p.decay(1 / 60);
  assert.equal(p.off[other].x, 0);

  const residual = (ticks: number, hz: number) => {
    const q = make(seat);
    for (let i = 0; i < ticks; i++) q.localStep(IDLE_INPUT);
    q.off[other].x = 80;
    for (let i = 0; i < hz / 10; i++) q.decay(1 / hz);
    return q.off[other].x;
  };
  assert.ok(residual(14, 60) > residual(1, 60));
  assert.ok(Math.abs(residual(14, 30) - residual(14, 120)) < 4);
}
console.log('PvP smoothing passed for both seats');

import { NetSession } from '../src/net/session';
import { packInput } from '../src/net/protocol';

function trace(gap: number, turn: boolean) {
  const p = make(0);
  for (const [k, mx] of [[1, turn ? -1 : 1], [2, 1]]) {
    const w = encodeWorld(p.world, p.template, p.crate0);
    p.onSnapshot({ k, a: 0, ri: [packInput({ ...IDLE_INPUT, mx })], mi: [], w }, k === 1 ? 0 : gap);
  }
  for (let i = 0; i < 14; i++) p.localStep(IDLE_INPUT);
  p.world.players[1].vx = 300;
  p.world.players[1].x += 100;
  p.off[1].y = 80;
  p.decay(1 / 60);
  return p.off[1];
}
assert.ok(trace(100, false).y > trace(1000 / 60, false).y);
assert.ok(trace(17, true).x < 0);
assert.equal(trace(17, false).x, 0);

for (const you of [0, 1] as const) {
  const s = new NetSession(() => {});
  s.you = you;
  s.phase = 'fight';
  const p = make(you);
  s.pred = p;
  const contact = { t: 'hit', p: you === 0 ? 1 : 0, by: you, x: 0, y: 0, vx: 1, vy: 0, dmg: 1 } as const;
  const step = p.localStep.bind(p);
  p.localStep = input => ({ ...step(input), events: [contact] });
  s.frame(0, IDLE_INPUT);
  const first = s.frame(18, IDLE_INPUT);
  assert.equal(first.preview, true);
  assert.equal(first.events.length, 0);
  assert.equal(s.frame(36, IDLE_INPUT).preview, false);
  s['serverEv'].push(contact);
  const confirmed = s.frame(150, IDLE_INPUT);
  assert.equal(confirmed.preview, false);
  assert.deepEqual(confirmed.events, [contact]);
  p.localStep = input => ({ ...step(input), events: [{ ...contact, by: contact.p, p: you }] });
  assert.equal(s.frame(260, IDLE_INPUT).preview, false);
}
console.log('PvP jitter, turns and tentative contact passed');
