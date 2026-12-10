// Unit checks for the 9 element cards and the counter rule. Run: npx tsx scripts/balance/effects-test.ts
import assert from 'node:assert/strict';
import { CARD_BY_ID, CARD_TUNING, applyCounter, drawRow, elementOf, setCardTuning } from '../../src/sim/cards';
import { GUN, baseStats } from '../../src/sim/constants';
import { parseMap } from '../../src/sim/map';
import { Bullet, IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step } from '../../src/sim/world';
import { runFight, buildStats } from './fight';
import { BOT_PRESETS } from '../../src/sim/bot';
import { ROUNDS_MAPS } from '../../src/sim/maps-rounds';

let failed = 0;
function test(name: string, f: () => void): void {
  try { f(); console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${(e as Error).message}`); }
}
const row = (s: string) => s.padEnd(32, '.');
const FLAT = parseMap('Flat', [
  ...Array.from({ length: 14 }, () => row('')),
  row('....A..................B.....'),
  row('.'.repeat(32)),
  '#'.repeat(32), '#'.repeat(32),
]);
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...o });
/** World with builds a and b; the counter rule is applied like in a real fight. */
const world = (a: string[], b: string[] = []): World => {
  const sa = buildStats(a);
  const sb = buildStats(b);
  applyCounter(sa, sb, a, b);
  const w = makeWorld(FLAT, [sa, sb]);
  for (let i = 0; i < 20; i++) step(w, [inp(), inp()]); // settle on the floor
  return w;
};
const mkBullet = (w: World, owner: 0 | 1, x: number, y: number, vx: number, vy: number, extra: Partial<Bullet> = {}): Bullet => {
  const s = w.players[owner].stats;
  const b: Bullet = {
    id: w.nextBulletId++, owner, x, y, vx, vy, bounces: s.bounces, bounced: false, life: GUN.life,
    damage: GUN.damage * s.damageMul, knock: 0, radius: GUN.bulletR * s.bulletScale, gravMul: s.bulletGravityMul,
    explodeR: s.explodeR, explodeDmg: s.explodeDmg, age: 0, growRate: s.growRate, growCap: s.growCap,
    burnDps: s.burnDps, burnTime: s.burnTime, slowMul: s.slowMul, slowTime: s.slowTime, ...extra,
  };
  w.bullets.push(b);
  return b;
};
const evs = (w: World, n: number, f: (i: number) => [PlayerInput, PlayerInput] = () => [inp(), inp()]): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...step(w, f(i)));
  return out;
};
const approx = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const fxOf = (e: SimEvent[], kind: string, p?: 0 | 1) => e.filter((x) => x.t === 'fx' && x.kind === kind && (p === undefined || x.p === p)).length;
/** A straight bullet from `owner` into the other player, from 40 px away. */
const shootAt = (w: World, owner: 0 | 1, extra: Partial<Bullet> = {}) => {
  const t = w.players[1 - owner];
  return mkBullet(w, owner, t.x + (owner === 0 ? -40 : 40), t.y, owner === 0 ? 900 : -900, 0, { gravMul: 0, ...extra });
};

test('no cards = base game (one bullet, base radius, base damage, no counter)', () => {
  const s = baseStats();
  assert.equal(s.outMul, 1);
  assert.equal(s.leech, 0);
  const w = world([]);
  evs(w, 1, () => [inp({ fire: true }), inp()]);
  assert.equal(w.bullets.length, 1);
  assert.equal(w.bullets[0].radius, GUN.bulletR);
  assert.equal(w.bullets[0].damage, GUN.damage);
  approx(w.players[0].cooldown, GUN.cooldown, 1e-9);
  const w2 = world([]);
  shootAt(w2, 0);
  evs(w2, 10);
  assert.equal(w2.players[1].hp, 45);
});

test('boom: explosion at a wall impact damages a player nearby (30), not the owner', () => {
  const w = world(['boom'], []);
  const p1 = w.players[1];
  p1.x = 440;
  const hp0 = w.players[0].hp;
  mkBullet(w, 0, 420, 560, 0, 900, { gravMul: 0 });
  const e = evs(w, 20);
  assert.ok(e.some((x) => x.t === 'impact'));
  assert.equal(fxOf(e, 'boom', 0), 1);
  assert.equal(p1.hp, 70);
  assert.equal(w.players[0].hp, hp0);
});

test('boom: direct hit = bullet damage + explosion damage', () => {
  const w = world(['boom'], []);
  shootAt(w, 0, { damage: 40 });
  evs(w, 20);
  assert.equal(w.players[1].hp, 100 - 40 - 30);
});

test('fireball: bullet radius x2.5, speed x0.8, fx per shot', () => {
  const w = world(['fireball']);
  const e = evs(w, 1, () => [inp({ fire: true, aim: 0 }), inp()]);
  approx(w.bullets[0].radius, GUN.bulletR * 2.5);
  approx(Math.hypot(w.bullets[0].vx, w.bullets[0].vy), GUN.bulletSpeed * 0.8, 15);
  assert.equal(fxOf(e, 'fireball', 0), 1);
});

test('burn: 30 damage over 3 s after the hit; a new hit refreshes the timer, dps does not stack', () => {
  const w = world(['burn'], []);
  const p1 = w.players[1];
  shootAt(w, 0, { damage: 10 });
  const e = evs(w, 220); // > 3 s
  assert.equal(fxOf(e, 'burn', 0), 1);
  approx(100 - 10 - p1.hp, 30, 0.6);
  assert.equal(p1.burnT, 0);
  const w2 = world(['burn'], []);
  shootAt(w2, 0, { damage: 1 });
  evs(w2, 60);
  shootAt(w2, 0, { damage: 1 });
  evs(w2, 10);
  assert.equal(w2.players[1].burnDps, 10);
  assert.ok(w2.players[1].burnT > 2.5);
});

test('bounce: +3 bounces, fx on each bounce', () => {
  const w = world(['bounce']);
  assert.equal(w.players[0].stats.bounces, 3);
  mkBullet(w, 0, 420, 560, 0, 600, { gravMul: 8 });
  const e = evs(w, 120);
  const bounces = e.filter((x) => x.t === 'bounce').length;
  assert.ok(bounces >= 2, `bounces ${bounces}`);
  assert.equal(fxOf(e, 'bounce', 0), bounces);
});

test('wave: knockback x3, fx on hit', () => {
  assert.equal(buildStats(['wave']).knockMul, 3);
  const w = world(['wave'], []);
  shootAt(w, 0, { knock: GUN.knock * 3 });
  const e = evs(w, 10);
  assert.equal(fxOf(e, 'wave', 0), 1);
  assert.ok(w.players[1].vx > GUN.knock * 1.5, `vx ${w.players[1].vx}`);
});

test('freeze: hit target runs at half speed for 1.5 s', () => {
  const w = world(['freeze'], []);
  shootAt(w, 0, { damage: 1 });
  const e = evs(w, 5);
  assert.equal(fxOf(e, 'freeze', 0), 1);
  const p1 = w.players[1];
  assert.ok(p1.slowT > 1.3);
  evs(w, 40, () => [inp(), inp({ mx: 1 })]);
  assert.ok(Math.abs(p1.vx) <= 380 * 0.5 + 1, `slow vx ${p1.vx}`);
  evs(w, 90, () => [inp(), inp({ mx: -1 })]);
  assert.equal(p1.slowT, 0);
  assert.ok(Math.abs(p1.vx) > 300, `free vx ${p1.vx}`);
});

test('seeds: 3 bullets per trigger pull, 1 ammo, 14 deg fan, full damage each', () => {
  const w = world(['seeds']);
  const e = evs(w, 1, () => [inp({ fire: true, aim: 0 }), inp()]);
  assert.equal(w.bullets.length, 3);
  assert.equal(w.players[0].ammo, GUN.ammo - 1);
  const angles = w.bullets.map((b) => Math.atan2(b.vy, b.vx) * (180 / Math.PI)).sort((a, b) => a - b);
  assert.ok(Math.abs(angles[2] - angles[0] - 14) < 1.5, `fan ${angles}`);
  assert.equal(w.bullets[0].damage, GUN.damage);
  assert.equal(fxOf(e, 'seeds', 0), 1);
});

test('grow: damage grows with flight time (about x1 at once, x1.5 after 0.5 s, cap x2.5)', () => {
  const near = world(['grow'], []);
  shootAt(near, 0, { damage: 20 });
  evs(near, 5);
  assert.ok(100 - near.players[1].hp < 23, `near dmg ${100 - near.players[1].hp}`);
  const far = world(['grow'], []);
  shootAt(far, 0, { damage: 20, age: 0.5 });
  evs(far, 5);
  approx(100 - far.players[1].hp, 30, 2);
  const cap = world(['grow'], []);
  shootAt(cap, 0, { damage: 20, age: 5 });
  evs(cap, 5);
  approx(100 - cap.players[1].hp, 50);
});

test('leech: heals 50% of damage dealt, capped at max HP', () => {
  const w = world(['leech'], []);
  w.players[0].hp = 50;
  shootAt(w, 0);
  const e = evs(w, 10);
  approx(w.players[0].hp, 50 + 27.5);
  assert.equal(fxOf(e, 'leech', 0), 1);
  const w2 = world(['leech'], []);
  shootAt(w2, 0);
  evs(w2, 10);
  assert.equal(w2.players[0].hp, 100);
});

test('elements: the last card decides; triangle water > fire > plant > water', () => {
  assert.equal(elementOf([]), null);
  assert.equal(elementOf(['boom', 'seeds']), 'plant');
  const pair = () => [baseStats(), baseStats()] as const;
  let [a, b] = pair();
  assert.equal(applyCounter(a, b, ['bounce'], ['boom']), 1);
  assert.equal(b.outMul, 0.7);
  assert.equal(a.outMul, 1);
  [a, b] = pair();
  assert.equal(applyCounter(a, b, ['boom'], ['seeds']), 1);
  [a, b] = pair();
  assert.equal(applyCounter(a, b, ['seeds'], ['wave']), 1);
  [a, b] = pair();
  assert.equal(applyCounter(a, b, ['boom'], ['wave']), 0);
  assert.equal(a.outMul, 0.7);
  [a, b] = pair();
  assert.equal(applyCounter(a, b, ['boom'], ['burn']), null);
  [a, b] = pair();
  assert.equal(applyCounter(a, b, ['boom'], []), null);
});

test('counter rule: the beaten side deals x0.7 on bullets, explosions and burn; one countered fx', () => {
  const w = world(['bounce'], ['boom']); // water beats fire: player 1 is beaten
  assert.equal(w.players[1].stats.outMul, 0.7);
  shootAt(w, 1);
  const e = evs(w, 12);
  approx(100 - w.players[0].hp, (55 + 30) * 0.7);
  assert.equal(fxOf(e, 'countered', 1), 1);
  const w3 = world(['wave'], ['burn']); // water beats fire: player 1 (burn) is beaten
  shootAt(w3, 1, { damage: 10 });
  evs(w3, 220);
  approx(100 - w3.players[0].hp, (10 + 30) * 0.7, 0.5);
});

test('counter rule: edge damage is never changed', () => {
  const w = world(['boom'], ['bounce']); // player 0 is beaten
  const p0 = w.players[0];
  p0.x = -20;
  evs(w, 2);
  assert.equal(p0.hp, 50);
});

test('tuning table overrides numbers without code edits (incl. counterMul)', () => {
  setCardTuning({ leech: { leech: 0.25 }, rule: { counterMul: 0.5 } });
  assert.equal(buildStats(['leech']).leech, 0.25);
  const a = baseStats();
  const b = baseStats();
  applyCounter(a, b, ['bounce'], ['boom']);
  assert.equal(b.outMul, 0.5);
  setCardTuning(null);
  assert.equal(CARD_TUNING.rule.counterMul, 0.7);
  assert.equal(buildStats(['leech']).leech, 0.5);
});

test('drawRow: one fire, one water, one plant; every card has an icon, fx and a short text', () => {
  for (let i = 0; i < 50; i++) assert.deepEqual(drawRow().map((c) => c.element), ['fire', 'water', 'plant']);
  for (const c of Object.values(CARD_BY_ID)) assert.ok(c.fx && c.element && c.icon.startsWith('icons/') && c.description.split(' ').length <= 8);
});

test('runFight is deterministic for a seed', () => {
  const o = { map: ROUNDS_MAPS[3].map, builds: [['boom'], ['seeds']] as [string[], string[]], skills: [BOT_PRESETS.normal, BOT_PRESETS.normal] as [typeof BOT_PRESETS.normal, typeof BOT_PRESETS.normal], seed: 7 };
  assert.deepEqual(runFight(o), runFight(o));
});

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) process.exit(1);
