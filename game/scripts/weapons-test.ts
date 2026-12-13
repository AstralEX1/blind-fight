import assert from 'node:assert/strict';
import { baseStats, BLOCK, COLS, DT, GUN, magazine, PROP, TILE, WEAPONS } from '../src/sim/constants';
import { parseMap, withRules } from '../src/sim/map';
import { blastAt } from '../src/sim/props';
import { grenadeAim, safeRecoil } from '../src/sim/bot-weapons';
import { IDLE_INPUT, makeWorld, step, winnerOf } from '../src/sim/world';
import type { World } from '../src/sim/world';

const map = parseMap('weapon lab', [...Array(16).fill('.'.repeat(32)), '....A.....................B.....', '#'.repeat(32)]);
function lab(): World { return makeWorld(map, [baseStats(), baseStats()], 77); }
function tick(w: World, fire = false, aim = 0) { return step(w, [{ ...IDLE_INPUT, aim, fire }, IDLE_INPUT]); }
const kinds = ['pistol', 'shotgun', 'sniper', 'uzi', 'minigun', 'rocket', 'grenade', 'sword'] as const;
const ammo = [3, 4, 4, 24, 60, 2, 3, 14];
function equip(i: number) {
  const w = lab();
  Object.assign(w.players[0], { weapon: kinds[i], ammo: ammo[i] });
  return w;
}
for (const [i, kind] of kinds.entries()) {
  const w = equip(i);
  const events = Array.from({ length: kind === 'minigun' ? 25 : 1 }, () => tick(w, true)).flat();
  assert.ok(events.some(e => e.t === (kind === 'sword' ? 'punch' : 'shot') && 'weapon' in e && e.weapon === kind), `${kind} reports the attack`);
  assert.equal(w.bullets.length, kind === 'shotgun' ? 6 : kind === 'sword' ? 0 : 1, kind);
  assert.equal(w.players[0].ammo, ammo[i] - 1, kind);
}
console.log('PASS  all eight attacks, projectile and magazine counts');
for (const [i, damage, knock] of [[0, 28, 320], [1, 11, 160], [2, 70, 560], [3, 8, 115], [4, 6, 90]]) {
  const w = equip(i);
  for (let f = 0; f < (i === 4 ? 24 : 1); f++) tick(w, true);
  assert.ok(w.bullets.every(b => b.damage === damage && b.knock === knock), kinds[i]);
}
const cards = equip(1);
Object.assign(cards.players[0].stats, { damageMul: 2, knockMul: 2, bounces: 1, bulletSpeedMul: 1.5 });
tick(cards, true);
assert.ok(cards.bullets.every(b => b.damage === 22 && b.knock === 320 && b.bounces === 1 && b.vx > 1400));
const blade = equip(7);
blade.players[1].x = blade.players[0].x + 70;
assert.ok(Array.from({ length: 8 }, (_, f) => tick(blade, f === 0)).flat().some(e => e.t === 'punchHit' && e.dmg === 34));
assert.ok(blade.players[1].vx > 850);
console.log('PASS  projectile and sword damage/knockback, projectile cards');
for (const i of [0, 3, 4]) {
  const w = equip(i);
  const fires = Array.from({ length: 45 }, (_, f) => Number(tick(w, true).some(e => e.t === 'shot')) ? f + 1 : 0).filter(Boolean);
  if (i === 0) assert.deepEqual(fires, [1, 19, 37]);
  if (i === 3) assert.ok(fires.length >= 8);
  if (i === 4) { assert.equal(fires[0], Math.round(0.4 / DT)); assert.ok(fires.length >= 7); }
}
console.log('PASS  held pistol, held Uzi and held minigun spin-up');
for (const i of [5, 6]) {
  const w = equip(i);
  const y = w.players[0].y;
  w.players[1].x = w.players[0].x + 38;
  const events = Array.from({ length: 102 }, (_, f) => tick(w, f === 0, i === 5 ? 0 : Math.PI / 2)).flat();
  const blasts = events.filter(e => e.t === 'explode');
  assert.equal(blasts.length, 1, kinds[i]);
  assert.equal(blasts[0].r, i === 5 ? 110 : 120);
  assert.ok(events.some(e => e.t === 'hazard' && e.src === 'blast' && e.p === 0 && e.dmg > 0), `${kinds[i]} self-damage from y ${y}`);
  assert.ok(events.some(e => e.t === 'hazard' && e.src === 'blast' && e.p === 1 && e.dmg > 0), `${kinds[i]} foe damage`);
}
console.log('PASS  rocket/grenade blast radius and self-damage');
const empty = equip(2);
empty.players[0].ammo = 1;
const tossed = tick(empty, true).find(e => e.t === 'throw');
assert.ok(tossed);
assert.equal(empty.players[0].weapon, null);
assert.ok(empty.bullets.some(b => b.kind === 'thrown' && b.damage === 10));
const reload = equip(0);
reload.players[0].ammo = 1;
assert.ok(tick(reload, true).some(e => e.t === 'shot'));
assert.ok(Array.from({ length: 121 }, () => tick(reload)).flat().some(e => e.t === 'reload'));
assert.equal(reload.players[0].ammo, 3);
console.log('PASS  special weapon toss and pistol reload');
const drop = lab();
while (!drop.guns.length && drop.time < 4) tick(drop);
assert.ok(drop.guns[0]?.kind in WEAPONS);
function replay() {
  const w = equip(4);
  for (let f = 0; f < 1200; f++) tick(w, f % 100 < 70, f / 30);
  return JSON.stringify(w);
}
assert.equal(replay(), replay());
console.log('PASS  first random drop and deterministic replay');
const pump = equip(1);
tick(pump);
assert.ok(pump.players[0].grounded);
tick(pump, true, 0.2);
assert.ok(pump.players[0].vx < -300 && !pump.players[0].grounded && pump.players[0].vy < 0);
const jumpPump = equip(1);
jumpPump.players[0].y -= 180;
tick(jumpPump, true, Math.PI / 2);
assert.ok(jumpPump.players[0].vy < -700);
const gatling = equip(4);
const x0 = gatling.players[0].x;
for (let i = 0; i < 60; i++) tick(gatling, true);
assert.ok(x0 - gatling.players[0].x > 80, `minigun moved ${x0 - gatling.players[0].x}`);
console.log('PASS  ground shotgun launch, air rocket jump, and minigun slide');

const capped = equip(2);
const [shooter, target] = capped.players;
target.x = shooter.x + 60;
shooter.ammo = 1;
Object.assign(shooter.stats, { damageMul: 3, bounces: 2 });
const cappedEvents = Array.from({ length: 6 }, (_, f) => tick(capped, f === 0)).flat();
assert.equal(cappedEvents.find(e => e.t === 'hit')?.dmg, 90);
const discarded = capped.bullets.find(b => b.kind === 'thrown');
assert.ok(discarded ? discarded.damage === 10 && discarded.bounces === 0 : cappedEvents.some(e => e.t === 'hit' && e.dmg === 10));
const flat = equip(3);
flat.players[0].ammo = 1;
Object.assign(flat.players[0].stats, { damageMul: 3, bounces: 2 });
tick(flat, true);
assert.ok(flat.bullets.some(b => b.kind === 'thrown' && b.bounces === 0 && b.damage === 10));
console.log('PASS  review P1: sniper hard cap and flat non-bouncing toss');

const block = equip(1);
tick(block, true);
const guard = block.players[1];
const shotIds = new Set(block.bullets.map(b => b.shotId));
assert.equal(shotIds.size, 1);
const [first, second] = block.bullets;
const nearGuard = (b: typeof first) => Object.assign(b, { x: guard.x - 14, y: guard.y, vx: 900, vy: 0 });
guard.blockT = 0.05;
nearGuard(first);
assert.equal(tick(block).filter(e => e.t === 'blocked').length, 1);
assert.equal(guard.blockT, BLOCK.duration);
nearGuard(second);
const sameShot = tick(block);
assert.equal(sameShot.filter(e => e.t === 'reflect').length, 1);
assert.equal(sameShot.filter(e => e.t === 'blocked').length, 0);
assert.ok(Math.abs(guard.blockT - (BLOCK.duration - DT)) < 1e-9);
console.log('PASS  review P1: one block refill per shot, capped at the base window');

const edge = equip(1);
edge.players[0].x = 100;
tick(edge);
const edgeShot = tick(edge, true, 0.18).find(e => e.t === 'shot');
assert.equal(edgeShot?.recoil, 850);
assert.equal(edge.players[0].lockT, 0.15);
for (let f = 0; f < 60; f++) step(edge, [{ ...IDLE_INPUT, mx: 1 }, IDLE_INPUT]);
assert.ok(edge.players[0].alive && edge.players[0].hp > 0);
const orbital = makeWorld(withRules(map, { gravity: 0.5 }), [baseStats(), baseStats()], 77);
const flyer = orbital.players[0];
Object.assign(flyer, { weapon: 'minigun', ammo: 120, y: 145 });
for (let f = 0; f < 300; f++) {
  const ev = tick(orbital, true, Math.PI / 2);
  assert.ok(flyer.alive && !ev.some(e => e.t === 'edge' && e.p === 0 && e.side === 'top'));
  assert.ok(flyer.vy >= -75 - 1e-9, `minigun thrust: ${flyer.vy}`);
}
console.log('PASS  review P1: shotgun survives near edge and low-gravity minigun thrust stays capped');

const cover = lab();
const [open, hidden] = cover.players;
open.x = 220;
hidden.x = 300;
const row = Math.floor(hidden.y / TILE);
cover.map.solid[row * COLS + 6] = 1;
const wallEvents: ReturnType<typeof tick> = [];
blastAt(cover, 225, hidden.y, PROP.blastR, 0, wallEvents);
assert.equal(hidden.hp, hidden.stats.maxHp);
assert.deepEqual([hidden.vx, hidden.vy], [0, 0]);
assert.ok(open.hp < open.stats.maxHp && open.vy < 0);
cover.map.solid[row * COLS + 6] = 0;
blastAt(cover, 225, hidden.y, PROP.blastR, 0, wallEvents);
assert.ok(hidden.hp < hidden.stats.maxHp && hidden.vx > 0);
console.log('PASS  review P1: solid cover stops blast damage and knockback, exposed owner takes both');

const expires = lab();
const staleEvents: ReturnType<typeof tick> = [];
for (let f = 0; f < 21 / DT; f++) staleEvents.push(...tick(expires));
const stale = staleEvents.find(e => e.t === 'gunExpire');
assert.equal(stale?.weapon, drop.guns[0].kind);
assert.ok(staleEvents.filter(e => e.t === 'gunSpawn').length >= 3 && !expires.guns.some(g => g.id === 1));
const buffer = equip(0);
const swap = buffer.players[0];
swap.prevFire = true;
buffer.guns.push({ id: 99, kind: 'shotgun', x: swap.x, y: swap.y, vy: 0, landed: true, expiresAt: 12 });
assert.ok(tick(buffer, true).some(e => e.t === 'pickup' && e.weapon === 'shotgun'));
assert.equal(swap.ammo, 4);
const heldEvents = Array.from({ length: 65 }, () => tick(buffer, true, -0.3)).flat();
assert.equal(heldEvents.filter(e => e.t === 'shot' && e.weapon === 'shotgun').length, 2);
assert.equal(swap.ammo, 2);
console.log('PASS  review P1: stale drops expire and holding fire repeats after a pistol swap');

const seedShot = equip(3);
const rng = seedShot.rngState;
const spread = seedShot.shotRngState;
tick(seedShot, true);
assert.equal(seedShot.rngState, rng);
assert.notEqual(seedShot.shotRngState, spread);
const tieWinner = (seed: number) => {
  const w = makeWorld(map, [baseStats(), baseStats()], seed);
  w.players[1].x = w.players[0].x + 40;
  w.guns.push({ id: 99, kind: 'pistol', x: w.players[0].x + 20, y: w.players[0].y, vy: 0, landed: true, expiresAt: 12 });
  return tick(w).find(e => e.t === 'pickup')?.p;
};
const winners = Array.from({ length: 12 }, (_, i) => tieWinner(i));
assert.deepEqual(winners, Array.from({ length: 12 }, (_, i) => tieWinner(i)));
assert.deepEqual(new Set(winners), new Set([0, 1]));
assert.equal(magazine('grenade', { ...baseStats(), ammo: 20 }), 4);
assert.equal(magazine('minigun', { ...baseStats(), ammo: 20 }), 90);
assert.equal(magazine('pistol', { ...baseStats(), ammo: 20 }), 20);
const pelletCap = equip(1);
pelletCap.players[0].stats.knockMul = 4;
pelletCap.players[1].x = pelletCap.players[0].x + 38;
const hit = Array.from({ length: 5 }, (_, f) => tick(pelletCap, f === 0, 0.25)).flat().filter(e => e.t === 'hit');
assert.equal(hit.length, 6);
assert.ok(Math.hypot(pelletCap.players[1].vx, pelletCap.players[1].vy) <= GUN.knock * 1.5 + 1e-9);
const recoilBot = equip(4);
recoilBot.players[0].x = 100;
assert.ok(!recoilBot.players[0].grounded && !safeRecoil(recoilBot, recoilBot.players[0], 0));
const grenadier = equip(6);
const [lobber, mark] = grenadier.players;
mark.x = lobber.x + 170;
assert.ok(grenadeAim(grenadier, lobber, mark, 1)! < 0);
mark.x = lobber.x + 450;
assert.equal(grenadeAim(grenadier, lobber, mark, 1), null);
console.log('PASS  review P2: separated RNG, seeded pickup ties, ammo/knock caps, and bot reach/recoil checks');
const mutualRocket = (seed: number) => {
  const w = makeWorld(map, [baseStats(), baseStats()], seed);
  for (const p of w.players) {
    p.hp = 1;
    w.bullets.push({ id: p.id + 1, owner: p.id === 0 ? 1 : 0, kind: 'rocket', weapon: 'rocket', x: p.x, y: p.y,
      vx: 0, vy: 0, gravity: 0, bounces: 0, bounced: false, life: DT / 2, damage: 100, knock: 100 });
  }
  assert.equal(tick(w).filter(e => e.t === 'death').length, 2);
  assert.equal(w.players[0].deadAt, w.players[1].deadAt);
  const winner = winnerOf(w);
  assert.equal(winnerOf(w), winner);
  return winner;
};
const rocketWinners = Array.from({ length: 12 }, (_, i) => mutualRocket(i));
assert.deepEqual(rocketWinners, Array.from({ length: 12 }, (_, i) => mutualRocket(i)));
assert.deepEqual(new Set(rocketWinners), new Set([0, 1]));
console.log('PASS  simultaneous rocket KOs score with a reproducible seed, not seat order');

for (const seat of [0, 1] as const) {
  const w = lab();
  const blade = w.players[seat], sniper = w.players[1 - seat];
  const dir = seat === 0 ? 1 : -1;
  blade.x = seat === 0 ? 600 : 680;
  sniper.x = seat === 0 ? 900 : 380;
  Object.assign(blade, { weapon: 'sword', ammo: 2, punchDir: seat === 0 ? 0 : Math.PI, punchT: DT / 2 });
  w.bullets.push({ id: 1, owner: sniper.id, kind: 'bullet', weapon: 'sniper', x: blade.x + dir * 50, y: blade.y, vx: -dir * 1800, vy: 0,
    gravity: 0, bounces: 0, bounced: false, life: 1, damage: 70, knock: 560 });
  const ev = tick(w);
  assert.ok(ev.some(e => e.t === 'reflect' && e.p === seat), `parry from seat ${seat}`);
  assert.equal(blade.hp, blade.stats.maxHp);
  assert.equal(w.bullets[0]?.owner, seat);
}
console.log('PASS  a sword parry beats a sniper bullet on the same tick from either seat');
{
  const w = lab();
  const [a, b] = w.players;
  a.x = 600; b.x = 622;
  Object.assign(a, { hp: 1, punchT: DT / 2, punchDir: 0 });
  Object.assign(b, { hp: 1, punchT: DT / 2, punchDir: Math.PI });
  const ev = tick(w);
  assert.equal(ev.filter(e => e.t === 'death').length, 2, 'both swings land');
  assert.equal(a.deadAt, b.deadAt);
}
console.log('PASS  two punches landing on the same tick trade, whatever the seat');
console.log('ALL PASSED');