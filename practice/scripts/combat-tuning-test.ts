// Deterministic regression tests for combat tuning, drops, melee and open-edge arenas.
// Run: npx tsx scripts/combat-tuning-test.ts
import assert from 'node:assert/strict';
import { COLS, DT, ITEM, MOVE, PUNCH, TILE, WORLD_H, baseStats, magazine } from '../src/sim/constants';
import { MapRules, parseMap } from '../src/sim/map';
import { rollWeapon } from '../src/sim/weapons';
import { IDLE_INPUT, makeWorld, step } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const EMPTY = '.'.repeat(COLS);
function flatArena(rules: Partial<MapRules> = {}) {
  const rows = Array.from({ length: 18 }, () => EMPTY);
  const spawn = [...EMPTY];
  spawn[4] = 'A';
  spawn[27] = 'B';
  rows[14] = spawn.join('');
  rows[15] = '#'.repeat(COLS);
  return parseMap('Combat test', rows, rules);
}
function world(seed = 71, rules: Partial<MapRules> = {}) {
  const w = makeWorld(flatArena(rules), [baseStats(), baseStats()], seed);
  w.nextGunT = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 30; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  w.guns.length = 0;
  return w;
}
const input = (o: Partial<typeof IDLE_INPUT> = {}) => ({ ...IDLE_INPUT, ...o });

// Base movement and health change only at the shared tuning constants.
assert.ok(MOVE.run < 335 && MOVE.run >= 300, `base run speed: ${MOVE.run}`);
assert.ok(MOVE.hp > 100 && MOVE.hp <= 115, `base HP: ${MOVE.hp}`);
assert.equal(baseStats().maxHp, MOVE.hp);

// A melee tap gives forward momentum, and a landed hit adds a second forward pull.
{
  const w = world();
  const [attacker, target] = w.players;
  attacker.x = 500;
  target.x = 570;
  attacker.y = target.y;
  attacker.aim = 0;
  const tap = step(w, [input({ fire: true, aim: 0 }), IDLE_INPUT]);
  assert.ok(tap.some((e) => e.t === 'punch' && e.weapon === null));
  assert.ok(attacker.vx > 120, `tap pull: ${attacker.vx}`);
  let recovered = false;
  for (let i = 0; i < 15; i++) {
    const before = attacker.vx;
    const events = step(w, [IDLE_INPUT, IDLE_INPUT]);
    if (events.some((e) => e.t === 'punchHit' && e.by === 0)) {
      recovered = attacker.vx > before + 20;
      break;
    }
  }
  assert.ok(recovered, `landed punch did not pull forward during recovery; vx=${attacker.vx}`);
}

// The fictional Arc Lance pickup is a distinct long-reach dash melee attack and spends one charge.
{
  const w = world();
  const [attacker, target] = w.players;
  attacker.x = 500;
  target.x = 640;
  attacker.y = target.y;
  attacker.weapon = 'arcLance';
  attacker.ammo = magazine('arcLance', attacker.stats);
  attacker.aim = 0;
  const tap = step(w, [input({ fire: true, aim: 0 }), IDLE_INPUT]);
  assert.ok(tap.some((e) => e.t === 'punch' && e.weapon === 'arcLance'));
  assert.ok(attacker.vx > 600, `Arc Lance dash impulse: ${attacker.vx}`);
  assert.equal(attacker.ammo, magazine('arcLance', attacker.stats) - 1);
  let hit = false;
  for (let i = 0; i < 15; i++) hit ||= step(w, [IDLE_INPUT, IDLE_INPUT]).some((e) => e.t === 'punchHit' && e.by === 0);
  assert.ok(hit, 'Arc Lance dash did not reach the target');
}

// Extra drops arrive sooner; seeded rolls repeat and include varied ranged and melee pickups.
assert.ok(ITEM.interval < 7, `drop interval: ${ITEM.interval}`);
assert.ok(ITEM.cap >= 3, `concurrent drop cap: ${ITEM.cap}`);
function rollSequence(): string[] {
  const w = world(2301);
  return Array.from({ length: 160 }, () => rollWeapon(w));
}
const rolls = rollSequence();
assert.deepEqual(rolls, rollSequence(), 'weapon drop roll sequence must be deterministic');
assert.ok(new Set(rolls).size >= 8, `drop variety: ${new Set(rolls).size}`);
assert.ok(rolls.includes('sword') && rolls.includes('arcLance'), 'melee pickups missing from seeded drops');
{
  const w = world(911);
  w.nextGunT = w.time + ITEM.firstDelay;
  const spawnTimes: number[] = [];
  for (let i = 0; i < 12 * 60; i++) {
    const events = step(w, [IDLE_INPUT, IDLE_INPUT]);
    if (events.some((e) => e.t === 'gunSpawn')) spawnTimes.push(w.time);
    w.guns.length = 0;
  }
  assert.ok(spawnTimes.length >= 3, `only ${spawnTimes.length} drops in 12 s`);
  for (let i = 1; i < spawnTimes.length; i++) assert.ok(spawnTimes[i] - spawnTimes[i - 1] <= ITEM.interval + DT * 2);
}

// The selected sky maps have open boundaries and use real ring-outs, not screen-edge bounce damage.
{
  const sky = WORLDS.find((w) => w.id === 'skyfall');
  if (!sky) throw new Error('skyfall world is missing');
  const openMaps = sky.maps.filter((m) => m.name === 'Rimfall' || m.name === 'Skycut');
  assert.deepEqual(openMaps.map((m) => m.name).sort(), ['Rimfall', 'Skycut']);
  for (const m of openMaps) {
    assert.equal(m.rules.fallOut, true, `${m.name} must enable ring-outs`);
    for (let r = 0; r < 18; r++) {
      assert.equal(m.solid[r * COLS], 0, `${m.name}: left edge blocked on row ${r}`);
      assert.equal(m.solid[r * COLS + COLS - 1], 0, `${m.name}: right edge blocked on row ${r}`);
    }
    for (const spawn of m.spawns) {
      const c = Math.floor(spawn.x / TILE);
      const r = Math.floor(spawn.y / TILE) + 1;
      assert.equal(m.solid[r * COLS + c], 1, `${m.name}: spawn has no floor`);
    }
  }
  const fall = (side: 'left' | 'bottom') => {
    const w = makeWorld(openMaps[0], [baseStats(), baseStats()], 19);
    w.nextGunT = Number.POSITIVE_INFINITY;
    const p = w.players[0];
    p.edgeCd = 0;
    if (side === 'left') {
      p.x = -MOVE.hw - 2;
      p.vx = -150;
    } else {
      p.x = 500;
      p.y = WORLD_H + MOVE.hh + 2;
      p.vy = 200;
      p.grounded = false;
    }
    const events = [];
    for (let i = 0; i < 90 && p.alive; i++) events.push(...step(w, [IDLE_INPUT, IDLE_INPUT]));
    assert.equal(p.alive, false, `${side} ring-out did not kill the fighter`);
    assert.equal(w.kills.at(-1)?.cause, 'world');
    assert.ok(events.some((e) => e.t === 'death' && e.p === p.id));
  };
  fall('left');
  fall('bottom');
}

console.log('ALL COMBAT TUNING TESTS PASSED');