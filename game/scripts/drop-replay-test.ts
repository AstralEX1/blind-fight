// Run from game: ./node_modules/.bin/tsx scripts/drop-replay-test.ts
// Use the real first drop, pickup and attack. Only the map names come from the arena handoff.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorld, crateStartOf, encodeWorld, worldHash } from '../src/net/snapshot';
import { WEAPON_ART } from '../src/render/weapons';
import { baseStats, COLS, DT, TILE, WEAPONS } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { parseMap, type MapData } from '../src/sim/map';
import { buildStats } from '../src/sim/upgrades';
import { rollWeapon } from '../src/sim/weapons';
import { IDLE_INPUT, makeWorld, step, type PlayerInput, type World } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const lane = parseMap('Drop lab', [
  ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
], { fallOut: true });
const featured = {
  'Bookends': 'shotgun', 'Footprints': 'chainsaw', 'Turnstile': 'uzi',
  'High Five': 'hammer', 'Trapdoor Derby': 'swordShield',
} as const;
const tick = (w: World, a: Partial<PlayerInput> = {}, b: Partial<PlayerInput> = {}) =>
  step(w, [{ ...IDLE_INPUT, ...a }, { ...IDLE_INPUT, ...b }]);

function opening(map: MapData, seed = 51, battle = 1, cards: string[] = []) {
  const w = makeBattleWorld(map, [buildStats(cards), baseStats()], seed, battle);
  assert.deepEqual(w.players.map(p => p.weapon), [null, null]);
  for (let i = 0; i < 3 / DT; i++) {
    if (!tick(w).some(e => e.t === 'gunSpawn' && e.id === 1)) continue;
    assert.ok(w.time >= 1.5 && w.time <= 1.5 + 2 * DT + 1e-9, `first drop at ${w.time}s`);
    assert.equal(w.guns.length, 1);
    return w;
  }
  throw new Error(`${map.name}: no first drop`);
}

function ready(name: string, cards: string[] = []) {
  const w = opening({ ...lane, name }, 51, 1, cards);
  const drop = w.guns[0];
  for (let i = 0; i < 2 / DT && !drop.landed; i++) tick(w);
  assert.ok(drop.landed, `${name}: drop never reached the floor`);
  const [a, b] = w.players;
  a.x = drop.x;
  assert.ok(tick(w).some(e => e.t === 'pickup' && e.p === 0 && e.weapon === drop.kind));
  assert.equal(a.weapon, drop.kind);
  assert.ok(a.ammo > 0);
  assert.equal(w.guns.length, 0);
  for (let i = 0; i < 15; i++) tick(w);
  a.x = 8 * TILE;
  b.x = 28 * TILE;
  assert.ok(a.grounded && b.grounded && !a.cooldown);
  assert.equal(w.kills.length, 0);
  return w;
}

// Start a fresh prediction world, not a shallow copy of the live objects.
function restore(w: World) {
  const template = { ...lane, name: w.map.name };
  const copy = makeWorld(template, [{ ...w.players[0].stats }, { ...w.players[1].stats }], 51);
  const crates = crateStartOf(copy);
  const wire = JSON.stringify(encodeWorld(w, template, crates, true));
  applyWorld(copy, JSON.parse(wire), template, crates);
  const hash = (state: World) => worldHash(state, template, crates);
  assert.equal(hash(copy), hash(w), 'snapshot changed the starting state');
  return { copy, hash };
}

test('Meadow still opens unarmed with the shared D5 drop on both spawn orders', () => {
  const meadow = WORLDS[0].maps[0];
  assert.equal(meadow.name, 'Meadow');
  for (const battle of [1, 2]) {
    const w = opening(meadow, 51, battle);
    assert.equal(w.players[0].x < w.players[1].x, battle === 1);
    assert.ok(w.guns[0].kind in WEAPONS);
  }
  for (const name of ['bookends', 'High Five II', 'Turnstile ']) {
    assert.equal(opening({ ...lane, name }).guns[0].kind, opening(lane).guns[0].kind, name);
  }
});

test('the pickup label and hand anchor are available for all five featured silhouettes', () => {
  const names = { shotgun:'SHOTGUN', chainsaw:'CHAINSAW', uzi:'UZI', hammer:'HAMMER', swordShield:'SWORD + SHIELD' };
  for (const id of Object.values(featured)) {
    assert.equal(WEAPONS[id].name, names[id]);
    const art = WEAPON_ART[id];
    assert.ok(art && Number.isFinite(art.center) && art.tip > art.center && art.color > 0, id);
  }
});

test('seeded rolls repeat and still offer the D5 pool', () => {
  function rolls() {
    const w = makeWorld(lane, [baseStats(), baseStats()], 2301);
    return Array.from({ length: 512 }, () => rollWeapon(w));
  }
  const a = rolls();
  assert.deepEqual(a, rolls());
  const pool = new Set<string>(a);
  for (const id of ['pistol', 'shotgun', 'sniper', 'uzi', 'minigun', 'rocket', 'grenade', 'sword', 'spear', ...Object.values(featured)]) {
    assert.ok(pool.has(id), `missing from later drops: ${id}`);
  }
});

for (const [name, expected] of Object.entries(featured)) {
  test(`${name}: first drop is ${expected}, without changing placement or the next roll`, () => {
    for (const seed of [51, 913, 727]) {
      const plain = opening(lane, seed);
      const w = opening({ ...lane, name }, seed);
      assert.equal(w.guns[0].kind, expected);
      assert.equal(w.guns[0].x, plain.guns[0].x);
      for (let i = 0; i < 5 / DT && plain.nextGunId === 2; i++) { tick(plain); tick(w); }
      assert.ok(plain.guns[1]);
      assert.deepEqual(w.guns[1], plain.guns[1], 'only the first item is featured');
    }
  });
}

for (const [name, expected] of Object.entries(featured)) {
  test(`${expected}: pickup, one tap, mid-action wire replay, expiry and fresh battle`, () => {
    const w = ready(name);
    const p = w.players[0];
    const before = p.ammo;
    const events = tick(w, { fire: true });
    assert.ok(events.some(e => (e.t === 'shot' || e.t === 'punch') && e.weapon === expected && e.p === 0),
      `${name}: expected ${expected} action, got ${events.map(e => 'weapon' in e ? e.weapon : e.t).join(', ')}`);
    assert.equal(p.ammo, before - 1);
    const { copy, hash } = restore(w);
    for (let i = 0; i < 2 / DT; i++) {
      const input = { mx: i >= 30 && i < 45 ? 1 : 0 };
      assert.deepEqual(tick(copy, input), tick(w, input), `events at tick ${i}`);
      assert.equal(hash(copy), hash(w), `prediction diverged at tick ${i}`);
      assert.deepEqual(copy.kills, w.kills);
    }
    for (let i = 0; i < 10 / DT; i++) tick(w);
    assert.equal(w.bullets.length, 0, 'a single action cannot persist past a full drop lifetime');
    const fresh = makeWorld({ ...lane, name }, [baseStats(), baseStats()], 51);
    assert.deepEqual([fresh.bullets, fresh.guns, fresh.kills], [[], [], []]);
    assert.deepEqual(fresh.players.map(q => q.weapon), [null, null]);
  });
}
