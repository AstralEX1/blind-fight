// Unit checks for the 9 cards: each effect does what its text says. Run: npx tsx scripts/balance/effects-test.ts
import assert from 'node:assert/strict';
import { CARD_BY_ID, CARD_TUNING, drawRow, setCardTuning } from '../../src/sim/cards';
import { DT, GUN, baseStats } from '../../src/sim/constants';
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
const world = (a: string[], b: string[] = []): World => {
  const w = makeWorld(FLAT, [buildStats(a), buildStats(b)]);
  for (let i = 0; i < 20; i++) step(w, [inp(), inp()]); // settle on the floor
  return w;
};
const mkBullet = (w: World, owner: 0 | 1, x: number, y: number, vx: number, vy: number, extra: Partial<Bullet> = {}): Bullet => {
  const s = w.players[owner].stats;
  const b: Bullet = {
    id: w.nextBulletId++, owner, x, y, vx, vy, bounces: s.bounces, bounced: false, life: GUN.life,
    damage: GUN.damage * s.damageMul, knock: 0, radius: GUN.bulletR * s.bulletScale, gravMul: s.bulletGravityMul,
    explodeR: s.explodeR, explodeDmg: s.explodeDmg, passed: 0, ...extra,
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

test('no cards = base stats (nothing changed)', () => {
  const s = baseStats();
  assert.deepEqual({ ...s }, { damageMul: 1, bounces: 0, ammo: 3, reloadMul: 1, speedMul: 1, maxHp: 100, bulletSpeedMul: 1, knockMul: 1, airJumps: 0, shots: 1, spreadDeg: 0, bulletScale: 1, bulletGravityMul: 1, cooldownMul: 1, explodeR: 0, explodeDmg: 0, armor: 0, iframes: 0, regen: 0, cards: [] });
  const w = world([]);
  evs(w, 1, () => [inp({ fire: true }), inp()]);
  assert.equal(w.bullets.length, 1);
  assert.equal(w.bullets[0].radius, GUN.bulletR);
  assert.equal(w.bullets[0].damage, GUN.damage);
  approx(w.players[0].cooldown, GUN.cooldown, 1e-9);
});

test('buckshot: 3 bullets per trigger pull, 1 ammo, 18 deg fan, half damage', () => {
  const w = world(['buckshot']);
  const e = evs(w, 1, () => [inp({ fire: true, aim: 0 }), inp()]);
  assert.equal(w.bullets.length, 3);
  assert.equal(w.players[0].ammo, GUN.ammo - 1);
  const angles = w.bullets.map((b) => Math.atan2(b.vy, b.vx) * (180 / Math.PI)).sort((a, b) => a - b);
  assert.ok(Math.abs(angles[2] - angles[0] - 18) < 1.5, `fan ${angles}`); // gravity bends the step slightly
  assert.ok(Math.abs(angles[1] - (angles[0] + angles[2]) / 2) < 1.5);
  approx(w.bullets[0].damage, 27.5);
  assert.equal(e.filter((x) => x.t === 'shot').length, 1);
  assert.ok(e.some((x) => x.t === 'fx' && x.kind === 'buckshot' && x.p === 0));
});

test('big_shot: radius x2, damage x2, ammo 2, knock x1.5', () => {
  const w = world(['big_shot']);
  assert.equal(w.players[0].ammo, 2);
  evs(w, 1, () => [inp({ fire: true }), inp()]);
  assert.equal(w.bullets[0].radius, GUN.bulletR * 2);
  approx(w.bullets[0].damage, 110);
  approx(w.bullets[0].knock, GUN.knock * 1.5);
});

test('big_shot: bigger bullet hits where a normal bullet misses', () => {
  const hitAt = (cards: string[]) => {
    const w = world(cards, []);
    const p = w.players[1];
    const b = mkBullet(w, 0, p.x - 80, p.y - 20 - 19, 600, 0, { gravMul: 0 }); // passes 19 px above the capsule core top: inside radius 22, outside radius 17
    void b;
    evs(w, 40);
    return w.players[1].hp < 100;
  };
  assert.equal(hitAt([]), false);
  assert.equal(hitAt(['big_shot']), true);
});

test('railgun: speed x2, no drop, damage x1.5, +0.5 s reload', () => {
  const w = world(['railgun']);
  evs(w, 1, () => [inp({ fire: true, aim: 0 }), inp()]);
  const b = w.bullets[0];
  approx(Math.hypot(b.vx, b.vy), GUN.bulletSpeed * 2, 1e-6);
  const vy0 = b.vy;
  evs(w, 10);
  const bb = w.bullets[0];
  if (bb) approx(bb.vy, vy0, 1e-9);
  assert.equal(b.gravMul, 0);
  approx(b.damage, 82.5);
  approx(buildStats(['railgun']).reloadMul * GUN.reload, GUN.reload + 0.5);
});

test('boom: explosion at a wall impact damages a player nearby (30), not the owner', () => {
  const w = world(['boom'], []);
  const p1 = w.players[1];
  p1.x = 440;
  const hp0 = w.players[0].hp;
  mkBullet(w, 0, 420, 560, 0, 900, { gravMul: 0 }); // flies down into the floor at y=640, 20 px from p1's axis
  const e = evs(w, 20);
  assert.ok(e.some((x) => x.t === 'impact'));
  assert.ok(e.some((x) => x.t === 'fx' && x.kind === 'boom' && x.p === 0));
  assert.equal(p1.hp, 70);
  assert.equal(w.players[0].hp, hp0);
});

test('boom: direct hit = bullet damage + explosion damage', () => {
  const w = world(['boom'], []);
  const p1 = w.players[1];
  mkBullet(w, 0, p1.x - 60, p1.y, 900, 0, { gravMul: 0, damage: 40 });
  evs(w, 20);
  assert.equal(p1.hp, 100 - 40 - 30);
});

test('boom: far player takes nothing', () => {
  const w = world(['boom'], []);
  const p1 = w.players[1];
  p1.x = 700;
  mkBullet(w, 0, 420, 560, 0, 900, { gravMul: 0 });
  evs(w, 20);
  assert.equal(p1.hp, 100);
});

test('bouncy: +3 bounces, x0.75 damage, fx on each bounce', () => {
  const w = world(['bouncy']);
  assert.equal(w.players[0].stats.bounces, 3);
  const b = mkBullet(w, 0, 420, 560, 0, 600, { gravMul: 8 }); // heavy gravity: hops on the floor quickly
  const e = evs(w, 120);
  const bounces = e.filter((x) => x.t === 'bounce').length;
  assert.ok(bounces >= 2, `bounces ${bounces}`);
  assert.equal(e.filter((x) => x.t === 'fx' && x.kind === 'bouncy').length, bounces);
  approx(GUN.damage * w.players[0].stats.damageMul, 41.25);
  void b;
});

test('minigun: +3 ammo, cooldown halved, damage x0.6', () => {
  const w = world(['minigun']);
  assert.equal(w.players[0].ammo, 6);
  evs(w, 1, () => [inp({ fire: true }), inp()]);
  approx(w.players[0].cooldown, 0.15, 1e-9);
  approx(w.bullets[0].damage, 33);
  const w2 = world(['minigun']);
  const shots = evs(w2, 60, () => [inp({ fire: true }), inp()]).filter((x) => x.t === 'shot' && x.p === 0).length;
  assert.ok(shots >= 5, `shots in 1 s ${shots}`);
});

test('armor: a 55 hit deals 35; min damage 1', () => {
  const w = world([], ['armor']);
  const p1 = w.players[1];
  mkBullet(w, 0, p1.x - 40, p1.y, 900, 0, { gravMul: 0 });
  const e = evs(w, 10);
  assert.equal(p1.hp, 65);
  assert.ok(e.some((x) => x.t === 'fx' && x.kind === 'armor' && x.p === 1));
  const w2 = world([], ['armor']);
  mkBullet(w2, 0, w2.players[1].x - 40, w2.players[1].y, 900, 0, { gravMul: 0, damage: 5 });
  evs(w2, 10);
  assert.equal(w2.players[1].hp, 99);
});

test('flicker: second bullet within 0.5 s passes through (not consumed), later bullet hits', () => {
  const w = world([], ['flicker']);
  const p1 = w.players[1];
  mkBullet(w, 0, p1.x - 40, p1.y, 900, 0, { gravMul: 0 });
  evs(w, 10);
  assert.equal(p1.hp, 45);
  assert.ok(p1.invulnT > 0);
  const b2 = mkBullet(w, 0, p1.x - 40, p1.y, 900, 0, { gravMul: 0 });
  const e = evs(w, 8);
  assert.equal(p1.hp, 45);
  assert.ok(w.bullets.includes(b2), 'bullet must not be consumed');
  assert.equal(e.filter((x) => x.t === 'fx' && x.kind === 'flicker').length, 1);
  evs(w, 40); // > 0.5 s
  assert.equal(p1.invulnT, 0);
  mkBullet(w, 0, p1.x - 40, p1.y, 900, 0, { gravMul: 0, damage: 10 });
  evs(w, 10);
  assert.equal(p1.hp, 35);
});

test('regen: heals 10 HP per second, capped at max HP, fx at most once per second', () => {
  const w = world(['regen']);
  const p = w.players[0];
  p.hp = 50;
  const e = evs(w, 60);
  approx(p.hp, 60, 0.2);
  assert.ok(e.filter((x) => x.t === 'fx' && x.kind === 'regen').length <= 2);
  p.hp = 98;
  evs(w, 60);
  assert.equal(p.hp, 100);
  p.hp = 50; p.alive = false;
  evs(w, 60);
  assert.equal(p.hp, 50);
});

test('edge damage ignores armor and iframes', () => {
  const w = world([], ['armor', 'flicker']);
  const p1 = w.players[1];
  p1.invulnT = 1;
  p1.x = -20;
  evs(w, 2);
  assert.equal(p1.hp, 50);
});

test('tuning table overrides numbers without code edits', () => {
  setCardTuning({ armor: { armor: 30 } });
  assert.equal(buildStats(['armor']).armor, 30);
  setCardTuning(null);
  assert.equal(buildStats(['armor']).armor, CARD_TUNING.armor.armor);
  assert.equal(buildStats(['armor']).armor, 20);
});

test('drawRow: one red, one yellow, one blue', () => {
  for (let i = 0; i < 50; i++) assert.deepEqual(drawRow().map((c) => c.color), ['red', 'yellow', 'blue']);
  for (const c of Object.values(CARD_BY_ID)) assert.ok(c.fx && c.color && c.icon.startsWith('icons/'));
});

test('runFight is deterministic for a seed', () => {
  const o = { map: ROUNDS_MAPS[3].map, builds: [['boom'], ['buckshot']] as [string[], string[]], skills: [BOT_PRESETS.normal, BOT_PRESETS.normal] as [typeof BOT_PRESETS.normal, typeof BOT_PRESETS.normal], seed: 7 };
  assert.deepEqual(runFight(o), runFight(o));
});

void DT;
console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) process.exit(1);
