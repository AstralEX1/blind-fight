// Pair guns, the M4, the turret and the even melee/ranged drop split (Alex 2026-12-14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, TURRET, WEAPONS, baseStats, isMeleeWeapon, magazine, type WeaponId } from '../src/sim/constants';
import { parseMap, withRules } from '../src/sim/map';
import { IDLE_INPUT, makeWorld, step, type GunItem, type SimEvent, type World } from '../src/sim/world';
import { dropChance, rollWeapon } from '../src/sim/weapons';

function arena(seed = 1, floor = true) {
  const rows = Array.from({ length: ROWS }, () => '.'.repeat(COLS));
  rows[5] = '....A' + '.'.repeat(COLS - 10) + 'B....';
  if (floor) rows[12] = '#'.repeat(COLS);
  const w = makeWorld(withRules(parseMap('Test', rows), {}), [baseStats(), baseStats()], seed);
  w.nextGunT = Infinity;
  return w;
}
function drop(w: World, kind: GunItem['kind'], seat = 0) {
  const { x, y } = w.players[seat];
  w.guns.push({ kind, x, y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 10 });
  return step(w, [IDLE_INPUT, IDLE_INPUT]);
}
const tick = (w: World, n: number, fire = false, aim = 0) => {
  const log: SimEvent[] = [];
  for (let i = 0; i < n; i++) log.push(...step(w, [{ ...IDLE_INPUT, fire, aim }, IDLE_INPUT]));
  return log;
};

test('standard drops are half melee and half ranged, whatever the weights inside each half', () => {
  const kinds = Object.keys(WEAPONS) as WeaponId[];
  const melee = kinds.filter(isMeleeWeapon).reduce((s, k) => s + dropChance(k), 0);
  assert.ok(Math.abs(melee - 0.5) < 1e-9);
  assert.ok(Math.abs(kinds.reduce((s, k) => s + dropChance(k), 0) - 1) < 1e-9);
  const w = arena(7);
  let m = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) if (isMeleeWeapon(rollWeapon(w))) m++;
  assert.ok(Math.abs(m / n - 0.5) < 0.02, `melee share ${m / n}`);
  for (const k of ['akimbo', 'akimboUzi', 'm4', 'turret'] as const) assert.equal(isMeleeWeapon(k), false, k);
});

for (const [one, pair] of [['pistol', 'akimbo'], ['uzi', 'akimboUzi']] as const) {
  test(`a second ${one} turns the held one into ${pair} and adds the rounds`, () => {
    const w = arena(), p = w.players[0];
    drop(w, one);
    assert.equal(p.weapon, one);
    p.ammo = 2;
    const ev = drop(w, one);
    assert.equal(p.weapon, pair);
    assert.equal(p.ammo, Math.min(magazine(pair, p.stats), 2 + magazine(one, p.stats)));
    assert.ok(ev.some(e => e.t === 'pickup' && e.weapon === pair));
    // A third copy is not collected.
    drop(w, one);
    assert.equal(p.weapon, pair);
    assert.equal(w.guns.length, 1);
  });
}

test('pair pistols reload forever like the pistol; pair uzis are thrown away when empty', () => {
  const w = arena(), p = w.players[0];
  p.weapon = 'akimbo'; p.ammo = 1;
  tick(w, 3, true);
  assert.equal(p.weapon, 'akimbo');
  assert.ok(p.reloadT > 0);
  p.weapon = 'akimboUzi'; p.ammo = 1; p.reloadT = 0; p.cooldown = 0;
  const ev = tick(w, 3, true);
  assert.equal(p.weapon, null);
  assert.ok(ev.some(e => e.t === 'throw' && e.weapon === 'akimboUzi'));
});

test('the M4 is automatic and its shots fly flatter than the uzi', () => {
  const w = arena(), p = w.players[0];
  p.weapon = 'm4'; p.ammo = magazine('m4', p.stats);
  const ev = tick(w, 40, true);
  assert.ok(ev.filter(e => e.t === 'shot').length >= 4);
  assert.ok(WEAPONS.m4.speed > WEAPONS.uzi.speed && WEAPONS.m4.gravity < WEAPONS.uzi.gravity);
});

test('a deployed turret lands, shoots the rival in view, and breaks after three hits', () => {
  const w = arena(), [p, q] = w.players;
  for (let i = 0; i < 60; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  q.x = p.x + 300;
  drop(w, 'turret');
  assert.equal(p.weapon, 'turret');
  const ev = tick(w, 12, true, 0); // pickup cooldown first
  assert.ok(ev.some(e => e.t === 'shot' && e.weapon === 'turret'));
  const t = w.bullets.find(b => b.kind === 'turret')!;
  assert.ok(t, 'turret placed');
  assert.equal(p.weapon, null, 'standard: one deploy, hand empty again');
  const log = tick(w, 120);
  assert.ok(log.some(e => e.t === 'turretShot'), 'turret fires');
  assert.ok(log.some(e => e.t === 'hit' && e.p === 1), 'turret hits the rival');
  assert.ok(Math.abs(t.y + TURRET.halfH - w.players[0].y - w.players[0].hh) < 2, 'turret rests on the floor');
  // Rival shots break it.
  const hits: SimEvent[] = [];
  q.hp = q.stats.maxHp; q.weapon = 'pistol'; q.ammo = 6; q.x = t.x + 120; q.y = p.y;
  p.x = t.x - 200;
  for (let i = 0; i < 200 && w.bullets.includes(t); i++) {
    hits.push(...step(w, [IDLE_INPUT, { ...IDLE_INPUT, fire: true, aim: Math.atan2(t.y - q.y, t.x - q.x) }]));
  }
  assert.ok(hits.filter(e => e.t === 'turretHit').length >= TURRET.hp);
  assert.ok(hits.some(e => e.t === 'turretBreak'));
  assert.ok(!w.bullets.includes(t));
});

test('the turret expires after its life and never shoots its owner', () => {
  const w = arena(), [p, q] = w.players;
  for (let i = 0; i < 60; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  q.alive = false;
  p.weapon = 'turret'; p.ammo = 1;
  tick(w, 1, true);
  assert.ok(w.bullets.some(b => b.kind === 'turret'));
  const hp = p.hp;
  const log = tick(w, Math.ceil(WEAPONS.turret.life * 60) + 30);
  assert.ok(!log.some(e => e.t === 'turretShot'));
  assert.equal(p.hp, hp);
  assert.ok(!w.bullets.some(b => b.kind === 'turret'));
});
