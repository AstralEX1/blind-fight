// Run from game: ./node_modules/.bin/tsx scripts/playtoys-test.ts
// Use the real first drop, pickup and attack. Only the map names come from the arena handoff.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorld, crateStartOf, encodeWorld, worldHash } from '../src/net/snapshot';
import { WEAPON_ART } from '../src/render/weapons';
import { FACT_BIT } from '../src/sim/carddata';
import { baseStats, COLS, DT, MOVE, TILE, WEAPONS, WORLD_H, WORLD_W } from '../src/sim/constants';
import { setFields, well, WIND } from '../src/sim/fields';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { K, parseMap, type MapData } from '../src/sim/map';
import { buildStats } from '../src/sim/upgrades';
import { rollWeapon } from '../src/sim/weapons';
import { IDLE_INPUT, makeWorld, step, type PlayerInput, type World } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const lane = parseMap('Toy lab', [
  ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
], { fallOut: true });
const floor = 15 * TILE;
const featured = {
  'Bookends': 'puff', 'Footprints': 'hopstar', 'Turnstile': 'loop',
  'High Five': 'mitt', 'Trapdoor Derby': 'jelly',
} as const;
const tick = (w: World, a: Partial<PlayerInput> = {}, b: Partial<PlayerInput> = {}) =>
  step(w, [{ ...IDLE_INPUT, ...a }, { ...IDLE_INPUT, ...b }]);
const active = (w: World) => w.bullets.filter(b => b.kind !== 'thrown');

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
    assert.equal(w.guns[0].kind, 'pistol');
  }
  for (const name of ['bookends', 'High Five II', 'Turnstile ']) {
    assert.equal(opening({ ...lane, name }).guns[0].kind, 'pistol', name);
  }
});

test('the pickup label and hand anchor are available for all five toy silhouettes', () => {
  const names = { puff: 'CLOUD PUFF', hopstar: 'HOPSTAR', loop: 'LOOP DISC', mitt: 'POP MITT', jelly: 'JELLY STAMP' };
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
  for (const id of ['pistol', 'shotgun', 'sniper', 'uzi', 'minigun', 'rocket', 'grenade', 'sword', 'arcLance', ...Object.values(featured)]) {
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

// The ordinary opening exercises this entire path even before featured drops exist.
for (const [name, expected] of Object.entries({ [lane.name]: 'pistol', ...featured })) {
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

test('Pop Mitt: contact separates both fighters; a block or miss prevents the hit', () => {
  function swing(gap: number, block = false, cards: string[] = []) {
    const w = ready('High Five', cards);
    const [a, b] = w.players;
    b.x = a.x + gap;
    const events = tick(w, { fire: true }, { block });
    for (let i = 0; i < 15 && !events.some(e => e.t === 'punchHit' || e.t === 'blocked'); i++) events.push(...tick(w));
    return { a, b, events, damage: b.stats.maxHp - b.hp };
  }
  const hit = swing(60);
  assert.ok(hit.events.some(e => e.t === 'punchHit' && e.by === 0 && e.p === 1), 'no mitt contact');
  assert.ok(hit.a.vx < 0 && hit.b.vx > 0, 'the owner must spring back, not follow the target');
  assert.ok(hit.damage > 0 && swing(60, false, ['upg_haymaker']).damage > hit.damage);
  const guard = swing(60, true);
  assert.ok(guard.events.some(e => e.t === 'blocked' && e.p === 1));
  for (const result of [guard, swing(6 * TILE)]) {
    assert.equal(result.damage, 0);
    assert.equal(result.b.vx, 0);
    assert.equal(result.b.sinceFoeHit, Infinity);
  }
});

function stamp(cards: string[] = []) {
  const w = ready('Trapdoor Derby', cards);
  tick(w, { fire: true });
  for (let i = 0; i < 1 / DT; i++) {
    const spots = active(w);
    assert.ok(spots.length <= 1, 'one stamp must not create a fan of pads');
    const pad = spots[0];
    if (pad && pad.vx === 0 && pad.vy === 0 && pad.y <= floor && pad.y >= floor - TILE) {
      assert.ok(pad.x > 0 && pad.x < WORLD_W);
      return { w, x: pad.x };
    }
    tick(w);
  }
  throw new Error('no visible stationary pad on the floor');
}

function landOn(w: World, seat: 0 | 1, x: number) {
  const p = w.players[seat];
  Object.assign(p, { x, y: floor - p.hh - TILE, vx: 0, vy: 120, grounded: false });
  for (let i = 0; i < 20; i++) {
    tick(w);
    if (p.vy < 0) return true;
    if (p.grounded) break;
  }
  return false;
}

for (const seat of [0, 1] as const) {
  test(`Jelly Stamp: seat ${seat} can use the spot once without damage or KO credit`, () => {
    const { w, x } = stamp(seat === 1 ? ['upg_buckshot', 'upg_boom'] : []);
    const { copy, hash } = restore(w);
    assert.ok(landOn(w, seat, x), 'first landing did not launch');
    assert.ok(landOn(copy, seat, x), 'the predicted pad did not launch');
    assert.equal(hash(copy), hash(w));
    assert.equal(active(w).length, 0);
    assert.equal(landOn(w, seat === 0 ? 1 : 0, x), false, 'a second fighter reused the pad');
    for (const p of w.players) {
      assert.equal(p.hp, p.stats.maxHp);
      assert.equal(p.sinceFoeHit, Infinity);
    }
    assert.equal(w.kills.length, 0);
    w.players[seat].x = -MOVE.hw - 5;
    tick(w);
    assert.equal(w.kills.length, 1);
    assert.equal(w.kills[0].victim, seat);
    assert.ok(w.kills[0].selfOut && w.kills[0].mask === 0, 'a pad must not claim a later exit');
  });
}

test('Jelly Stamp: a gap cannot support a floating launch spot', () => {
  const { w, x } = stamp();
  const support = (floor / TILE) * COLS + Math.floor(x / TILE);
  w.map.solid.fill(0, support - 1, support + 2);
  tick(w);
  assert.equal(active(w).length, 0, 'the pad must disappear if its support is gone');
  assert.equal(landOn(w, 1, x), false, 'pad still active over empty space');
});

test('Jelly Stamp: reject spikes in the launch path, keep the charge, then let a safe tap work', () => {
  const w = ready('Trapdoor Derby');
  const a = w.players[0];
  const row = 12 * COLS;
  const ammo = a.ammo;
  w.map = { ...w.map, kind: w.map.kind.slice() }; // Map templates share the read-only kind grid.
  w.map.kind.fill(K.SPIKES, row + 8, row + 10);
  tick(w, { fire: true });
  assert.equal(active(w).length, 0, 'a pad would launch straight through spikes');
  assert.equal(a.ammo, ammo);
  w.map.kind.fill(K.EMPTY, row + 8, row + 10);
  tick(w);
  tick(w, { fire: true });
  assert.equal(active(w).length, 1);
});

test('Jelly Stamp: walking across does not use the pad; an actual jump and landing does', () => {
  const { w, x } = stamp();
  const a = w.players[0];
  for (let i = 0; i < 30 && a.x < x; i++) tick(w, { mx: 1 });
  for (let i = 0; i < 10; i++) tick(w);
  assert.ok(a.x >= x && a.grounded && active(w).length === 1);
  a.x = x;
  const events = tick(w, { jumpPressed: true, jumpHeld: true });
  for (let i = 0; i < 2 / DT; i++) events.push(...tick(w));
  assert.equal(events.filter(e => e.t === 'spring' && e.p === 0).length, 1);
  assert.equal(a.hp, a.stats.maxHp);
});

test('Jelly Stamp: the whole landing strip must clear overhead spikes, not just its center', () => {
  const w = ready('Trapdoor Derby');
  w.map = { ...w.map, kind: w.map.kind.slice() };
  // A fighter at the left or right lip of a pad straddles the adjacent tile.
  for (const c of [7, 10]) w.map.kind[12 * COLS + c] = K.SPIKES;
  tick(w, { fire: true });
  assert.equal(active(w).length, 0);
  assert.equal(w.players[0].ammo, 1);
});

test('Jelly Stamp: do not launch a fighter through the core of a gravity well', () => {
  const w = ready('Trapdoor Derby');
  w.map = { ...w.map, name: 'Toy lab: well' };
  setFields(w.map.name, { wells: [well(9, 11)] });
  tick(w, { fire: true });
  assert.equal(active(w).length, 0);
  assert.equal(w.players[0].ammo, 1);
});

test('Jelly Stamp: a gust cannot turn the pad into a moving projectile in the snapshot', () => {
  const { w, x } = stamp();
  w.map = { ...w.map, name: 'Toy lab: gust' };
  setFields(w.map.name, { wind: { ...WIND, calm: 0, warn: 0, gust: 12 } });
  const { copy, hash } = restore(w);
  for (let i = 0; i < 15; i++) {
    tick(w); tick(copy);
    const [pad] = active(w);
    assert.deepEqual([pad.x, pad.y, pad.vx, pad.vy], [x, floor, 0, 0]);
    assert.equal(hash(w), hash(copy));
  }
});

for (const name of ['Trapdoor Derby', 'Turnstile']) {
  test(`${name}: repeated taps cannot stack active copies`, () => {
    const w = ready(name);
    let seen = false;
    for (let i = 0; i < 2 / DT; i++) {
      tick(w, { fire: i % 2 === 0 });
      const count = active(w).length;
      assert.ok(count <= 1, `${count} active copies on tick ${i}`);
      if (count) seen = true;
    }
    assert.ok(seen, 'the action never appeared');
  });
}

function returning(cards: string[] = []) {
  const w = ready('Turnstile', cards);
  const events = tick(w, { fire: true });
  const [ring] = active(w);
  assert.equal(active(w).length, 1, 'exactly one ring must leave the owner');
  assert.ok(ring.vx > 0);
  for (let i = 0; i < 2 / DT; i++) {
    events.push(...tick(w));
    const live = active(w);
    assert.ok(live.length <= 1);
    if (!live.length) break;
    if (live[0].vx >= 0) continue;
    assert.ok(!events.some(e => e.t === 'bounce' || e.t === 'reflect'), 'turning is not a collision');
    assert.ok(!live[0].bounced && !live[0].reflected);
    return { w, disc: live[0] };
  }
  throw new Error('the disc never turned back in open space');
}

test('Loop Disc: one ring even with extra shots, and a harmless nudge on return', () => {
  const { w } = returning(['upg_buckshot']);
  const a = w.players[0];
  let nudged = false;
  for (let i = 0; i < 2 / DT && active(w).length; i++) {
    const near = Math.abs(active(w)[0].x - a.x) < 2 * TILE;
    const speed = Math.hypot(a.vx, a.vy);
    tick(w);
    if (near && Math.hypot(a.vx, a.vy) > speed + 1) nudged = true;
  }
  assert.ok(nudged, 'the return did not move its owner');
  assert.equal(active(w).length, 0);
  assert.equal(a.hp, a.stats.maxHp);
  assert.equal(a.sinceFoeHit, Infinity);
});

test('Loop Disc: a lethal return through open air does not earn REBOUND', () => {
  const { w, disc } = returning();
  const b = w.players[1];
  // Put the target in the return lane only after the real turn. Never edit the ring.
  Object.assign(b, { x: disc.x - TILE, y: Math.min(disc.y, floor - b.hh), hp: 1, grounded: false });
  for (let i = 0; i < 30 && b.alive; i++) tick(w);
  assert.equal(w.kills.length, 1, 'the return must actually score a KO');
  const [ko] = w.kills;
  assert.ok(ko.killer === 0 && ko.victim === 1 && !ko.selfOut && ko.cause === 'gun');
  assert.equal(ko.mask & (1 << FACT_BIT.REBOUND), 0);
});

test('Loop Disc: a late block reflects the return without renewing the lifetime', () => {
  const { w, disc } = returning();
  const remaining = disc.life;
  w.players[1].x = disc.x - TILE;
  const events = tick(w, {}, { block: true });
  for (let i = 0; i < 10 && !disc.reflected; i++) events.push(...tick(w));
  assert.ok(events.some(e => e.t === 'reflect' && e.p === 1));
  assert.equal(disc.owner, 1);
  assert.ok(disc.life < remaining, 'a block extended the lifetime of the only active ring');
});

for (const cards of [[], ['upg_railgun', 'upg_buckshot']]) {
  test(`Cloud Puff: four clear tiles give at least 250 ms; a block at 150 ms works (${cards.join(', ') || 'base'})`, () => {
    checkPuff(cards);
  });
}

function checkPuff(cards: string[]) {
  const open = ready('Bookends', cards);
  const [a, b] = open.players;
  b.x = a.x + 4 * TILE;
  tick(open, { fire: true });
  // Start the clock on the first visible frame, not on the button press or a windup.
  for (let i = 0; i < 30 && !active(open).length; i++) tick(open);
  const [bubble] = active(open);
  assert.equal(active(open).length, 1);
  assert.ok(bubble && bubble.x > 0 && bubble.x < b.x && bubble.y > 0 && bubble.y < WORLD_H);
  assert.ok(a.vx < 0 || a.vy < 0, 'missing recoil');
  assert.ok(b.grounded && b.hp === b.stats.maxHp);
  const { copy: guarded, hash } = restore(open);
  const delay = Math.round(0.150 / DT);
  let hit = -1, blocked = -1;
  let lifted = false, guardMoved = false;
  for (let frame = 1; frame <= 1 / DT; frame++) {
    const press = frame - 1 === delay; // input is sampled at the start of the fixed step
    tick(open);
    const ev = tick(guarded, {}, { block: press });
    if (frame <= delay) assert.equal(hash(open), hash(guarded));
    if (press) assert.ok(ev.some(e => e.t === 'block' && e.p === 1));
    if (b.vy < 0) lifted = true;
    if (guarded.players[1].vy !== 0 || guarded.players[1].vx !== 0) guardMoved = true;
    if (hit < 0 && (b.hp < b.stats.maxHp || b.vy < 0 || b.vx !== 0)) hit = frame;
    if (blocked < 0 && ev.some(e => (e.t === 'blocked' || e.t === 'reflect') && e.p === 1)) blocked = frame;
  }
  assert.ok(hit > 0, 'unguarded control was never hit');
  assert.ok(hit * DT >= 0.250 - 1e-9, `first contact ${hit * DT * 1000} ms after visible spawn`);
  assert.ok(lifted, 'the unguarded bubble did not lift the target');
  assert.ok(blocked > delay, 'block input did not intercept the bubble');
  console.log(`Cloud Puff: visible to contact ${Math.round(hit * DT * 1000)} ms; block input ${Math.round(delay * DT * 1000)} ms; intercepted ${Math.round(blocked * DT * 1000)} ms`);
  assert.ok(!guardMoved, 'the bubble still moved the blocking target');
  assert.equal(guarded.players[1].hp, guarded.players[1].stats.maxHp);
  assert.equal(guarded.players[1].sinceFoeHit, Infinity);
  assert.equal(open.kills.length, 0);
  assert.equal(b.hp, b.stats.maxHp, 'lift does not deal contact damage');
}

for (const [name, kind] of Object.entries(featured)) {
  test(`${kind}: the last charge leaves no damaging discard or free credit for an untouched exit`, () => {
    const w = ready(name);
    const [a, b] = w.players;
    a.ammo = 1;
    const events = tick(w, { fire: true });
    for (let i = 0; i < 8; i++) events.push(...tick(w));
    assert.equal(a.weapon, null);
    assert.ok(!events.some(e => e.t === 'throw'));
    assert.ok(!w.bullets.some(q => q.kind === 'thrown'));
    assert.equal(b.sinceFoeHit, Infinity);
    b.x = WORLD_W + MOVE.hw + 5;
    tick(w);
    assert.equal(w.kills.length, 1);
    assert.ok(w.kills[0].selfOut && w.kills[0].mask === 0);
  });
}

for (const cards of [[], ['upg_ricochet']]) {
  test(`Hopstar: short self-hop and one or two terrain bounces (${cards[0] ?? 'base'})`, () => {
    const w = ready('Footprints', cards);
    const [a, b] = w.players;
    b.x = 2 * TILE; // keep the flight path clear
    const events = tick(w, { fire: true });
    assert.ok(!a.grounded && a.vy < 0 && a.vy > -MOVE.jump, `expected a short hop, vy=${a.vy}`);
    assert.equal(active(w).length, 1);
    let rises = 0;
    for (let i = 0; i < 5 / DT && active(w).length; i++) {
      const descending = active(w)[0].vy > 0;
      events.push(...tick(w));
      if (descending && active(w)[0]?.vy < 0) rises++;
    }
    assert.ok(rises >= 1 && rises <= 2, `upward reversals: ${rises}`);
    const bounces = events.filter(e => e.t === 'bounce');
    assert.ok(bounces.length >= 1 && bounces.length <= 2, `terrain bounces: ${bounces.length}`);
    assert.ok(bounces.some(e => e.ny < 0), 'the star did not jump off the floor');
    assert.equal(active(w).length, 0, 'the star did not expire');
  });
}
