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

// Review fixes (Astra review of 21e579e).
function turretOn(rows: string[], px: number, py: number, qx: number) {
  const w = makeWorld(withRules(parseMap('Test', rows), {}), [baseStats(), baseStats()], 3);
  w.nextGunT = Infinity;
  const [p, q] = w.players;
  p.x = px; p.y = py; q.x = qx; q.y = py;
  return { w, p, q };
}
const blank = () => { const r = Array.from({ length: ROWS }, () => '.'.repeat(COLS)); r[2] = '..A' + '.'.repeat(COLS - 6) + 'B..'; return r; };

test('a turret dropped above a one-way ledge rests on it and fires only after landing', () => {
  const rows = blank();
  rows[8] = '.'.repeat(8) + '='.repeat(16) + '.'.repeat(8);
  rows[17] = '#'.repeat(COLS);
  const { w, p } = turretOn(rows, 600, 200, 900);
  p.vy = 0;
  w.bullets.push({ id: w.nextBulletId++, owner: 0, kind: 'turret', weapon: 'turret', x: 600, y: 200, vx: 0, vy: 0,
    gravity: WEAPONS.turret.gravity, bounces: 0, bounced: false, life: 7, damage: 9, knock: 140, reflected: false, r: 11, age: 0,
    growRate: 0, growCap: 0, burnDps: 0, burnTime: 0, slowMul: 1, slowTime: 0, drill: false, boomR: 0, boomDmg: 0,
    a0: 0, dir: 1, hitT: Infinity, hp: TURRET.hp, landed: false });
  const t = w.bullets.at(-1)!;
  const log: SimEvent[] = [];
  let firstShotY = NaN;
  for (let i = 0; i < 90; i++) {
    const ev = step(w, [IDLE_INPUT, IDLE_INPUT]);
    if (Number.isNaN(firstShotY) && ev.some(e => e.t === 'turretShot')) firstShotY = t.y;
    log.push(...ev);
  }
  assert.equal(t.landed, true);
  assert.ok(Math.abs(t.y + TURRET.halfH - 8 * 40) < 0.5, `rests on the ledge, bottom ${t.y + TURRET.halfH}`);
  if (!Number.isNaN(firstShotY)) assert.ok(Math.abs(firstShotY - t.y) < 0.5, 'no shot before landing');
});

test('turret shots ignore cards: no damage penalty, no extra effects', () => {
  const w = arena(), [p, q] = w.players;
  for (let i = 0; i < 60; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  p.stats.damageMul = 0.65; p.stats.knockMul = 2; p.stats.burnDps = 9; p.stats.bounces = 3;
  q.x = p.x + 300;
  p.weapon = 'turret'; p.ammo = 1;
  tick(w, 1, true);
  const t = w.bullets.find(b => b.kind === 'turret')!;
  assert.equal(t.damage, WEAPONS.turret.damage);
  let shot: typeof t | undefined;
  for (let i = 0; i < 120 && !shot; i++) { step(w, [IDLE_INPUT, IDLE_INPUT]); shot = w.bullets.find(b => b.weapon === 'turret' && b.kind === 'bullet'); }
  assert.ok(shot);
  assert.equal(shot.damage, WEAPONS.turret.damage);
  assert.equal(shot.knock, WEAPONS.turret.knock);
  assert.equal(shot.burnDps, 0);
  assert.equal(shot.bounces, 0);
});

test('a melee swing does not break a turret through a solid wall', async () => {
  const { slayMinions } = await import('../src/sim/s6-weapons');
  const rows = blank();
  rows[12] = '#'.repeat(COLS);
  for (let r = 6; r < 12; r++) rows[r] = rows[r].slice(0, 10) + '#' + rows[r].slice(11);
  const { w } = turretOn(rows, 300, 400, 470);
  w.players[0].x = 380; w.players[0].y = 440; w.players[1].x = 470; w.players[1].y = 440;
  w.bullets.push({ id: w.nextBulletId++, owner: 0, kind: 'turret', weapon: 'turret', x: 395, y: 467, vx: 0, vy: 0,
    gravity: 0, bounces: 0, bounced: false, life: 7, damage: 9, knock: 140, reflected: false, r: 11, age: 0,
    growRate: 0, growCap: 0, burnDps: 0, burnTime: 0, slowMul: 1, slowTime: 0, drill: false, boomR: 0, boomDmg: 0,
    a0: 0, dir: 1, hitT: Infinity, hp: TURRET.hp, landed: true });
  const ev: SimEvent[] = [];
  slayMinions(w, 1, 405, 467, 30, ev);
  assert.ok(!ev.some(e => e.t === 'turretHit'), 'wall blocks the swing');
  w.players[1].x = 430; // same side, clear line
  for (let r = 6; r < 12; r++) w.map.solid[r * COLS + 10] = 0;
  slayMinions(w, 1, 405, 467, 30, ev);
  assert.ok(ev.some(e => e.t === 'turretHit'));
});

test('a turret is removed when lava reaches its barrel', async () => {
  const { stepTurret } = await import('../src/sim/turret');
  const w = arena(), [p, q] = w.players;
  for (let i = 0; i < 60; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  q.x = p.x + 300;
  p.weapon = 'turret'; p.ammo = 1;
  tick(w, 30, true);
  const t = w.bullets.find(b => b.kind === 'turret')!;
  const ev: SimEvent[] = [];
  w.lavaY = t.y + TURRET.headY + 1; // barrel just above the surface: still standing
  assert.equal(stepTurret(w, t, ev), true);
  w.lavaY = t.y + TURRET.headY - 1; // barrel under the surface (players would burn too, so step it alone)
  assert.equal(stepTurret(w, t, ev), false);
  assert.ok(ev.some(e => e.t === 'turretBreak'));
  assert.ok(!ev.some(e => e.t === 'turretShot'));
});

test('an Easy bot with a turret deploys it instead of waiting out the battle', async () => {
  const { Bot, BOT_PRESETS } = await import('../src/sim/bot');
  const w = arena(1), [p, q] = w.players;
  for (let i = 0; i < 30; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  p.x = 300; q.x = 780;
  p.weapon = 'turret'; p.ammo = 1;
  const bot = new Bot(0, 1, BOT_PRESETS.easy);
  let deployed = false;
  for (let i = 0; i < 60 * 20 && !deployed; i++) {
    step(w, [bot.think(w, 1 / 60), IDLE_INPUT]);
    deployed = w.bullets.some(b => b.kind === 'turret');
  }
  assert.ok(deployed);
});
