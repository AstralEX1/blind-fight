import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crateStartOf, worldHash } from '../src/net/snapshot';
import { COLS, DT, ROWS, baseStats, type Stats } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { Highlights } from '../src/sim/highlights';
import { parseMap } from '../src/sim/map';
import { shoulderY } from '../src/sim/weapons';
import { IDLE_INPUT, step, type PlayerInput, type SimEvent } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const idle = (): [PlayerInput, PlayerInput] => [{ ...IDLE_INPUT }, { ...IDLE_INPUT }];
function lab() {
  const rows = Array.from({ length: ROWS }, () => '.'.repeat(COLS));
  rows[4] = 'A' + '.'.repeat(COLS - 2) + 'B';
  const map = parseMap('Replay lab', rows, { gravity: 0 });
  const stats: [Stats, Stats] = [baseStats(), baseStats()];
  const seed = 19, battle = 2;
  const world = makeBattleWorld(map, stats, seed, battle);
  world.nextGunT = Infinity;
  return { map, stats, seed, battle, world };
}

test('a decisive KO replays with exact aim assist, immutable inputs and post-death ticks', () => {
  const highlights = new Highlights();
  const { map, stats, seed, battle, world } = lab();
  const [me, bot] = world.players;
  Object.assign(me, { x: 200, y: 200, weapon: 'pistol', ammo: 3 });
  Object.assign(bot, { x: 300, y: shoulderY(me) + Math.tan(Math.PI / 30) * 100, hp: 1 });
  highlights.begin(map, stats, seed, battle, world);
  const initial = structuredClone(world);
  const input = idle();
  const expected: SimEvent[][] = [];
  for (let i = 0; i < 50; i++) {
    input[0].fire = i === 2;
    const assist = i === 2 ? 0 : undefined;
    highlights.beforeStep(world, input, assist);
    expected.push(structuredClone(step(world, input, { aimAssistPlayer: assist })));
    input[0].fire = false;
  }
  assert.ok(expected.flat().some(e => e.t === 'shot' && e.a > 0));
  assert.ok(expected.flat().some(e => e.t === 'death'));
  const final = structuredClone(world);
  highlights.finish(1, 0);
  const replay = highlights.open(1);
  assert.ok(replay);
  assert.equal(replay.winner, 0);
  assert.equal(replay.round, 1);
  assert.equal(replay.progress, 0);
  assert.deepEqual(replay.world, initial);
  for (const events of expected) {
    assert.equal(replay.done, false);
    assert.deepEqual(replay.advance(), events);
  }
  assert.equal(replay.done, true);
  assert.equal(replay.progress, 1);
  assert.deepEqual(replay.advance(), []);
  assert.deepEqual(replay.world, final);
  assert.deepEqual(world, final);
});

test('a long battle retains only the last four to five seconds, with exact simulation state every tick', () => {
  const highlights = new Highlights();
  const map = WORLDS.flatMap(w => w.maps).find(m => m.props.length > 0)!;
  const stats: [Stats, Stats] = [baseStats(), baseStats()];
  const world = makeBattleWorld(map, stats, 335, 3);
  const crates = crateStartOf(world);
  highlights.begin(map, stats, 335, 3, world);
  const frames: { hash: string; events: SimEvent[] }[] = [];
  const inputs = idle();
  const ticks = 2537;
  for (let i = 0; i < ticks; i++) {
    inputs[0].aim = Math.sin(i / 7);
    inputs[0].mx = Math.cos(i / 19);
    inputs[0].jumpPressed = i % 67 === 0;
    inputs[0].fire = i % 13 < 4;
    inputs[1].block = i % 39 === 2;
    inputs[1].aim = i / 17;
    inputs[1].fire = i % 3 === 0;
    const assist = i % 2 ? 0 : undefined;
    highlights.beforeStep(world, inputs, assist);
    const events = step(world, inputs, { aimAssistPlayer: assist });
    if (ticks - i <= 5 / DT) frames.push({ hash: worldHash(world, map, crates), events: structuredClone(events) });
  }
  highlights.finish(6, 1);
  const replay = highlights.open(6);
  assert.ok(replay);
  const count = ticks - Math.round(replay.world.time / DT);
  assert.ok(count >= 4 / DT && count <= 5 / DT);
  for (const frame of frames.slice(-count)) {
    const last = replay.progress;
    assert.deepEqual(replay.advance(), frame.events);
    assert.equal(worldHash(replay.world, map, crates), frame.hash);
    assert.ok(replay.progress > last && replay.progress <= 1);
  }
  assert.ok(replay.done);
  assert.deepEqual(replay.world, world);
});

test('reopens in isolation, discards nondecisive battles and clears the recorder on rematch', () => {
  const h = new Highlights();
  const { map, stats, seed, battle, world } = lab();
  assert.equal(h.open(1), null);
  h.begin(map, stats, seed, battle, world);
  h.beforeStep(world, idle(), undefined);
  step(world, idle());
  h.begin(map, stats, seed, battle, world);
  h.beforeStep(world, idle(), undefined);
  const start = structuredClone(world);
  step(world, idle());
  h.finish(2, 1);
  const clip = h.open(2)!;
  clip.world.players[0].stats.maxHp = 0;
  clip.world.players[1].factSnap.x++;
  clip.world.map.kind.fill(1);
  clip.map.rules.gravity = 1;
  clip.advance();
  assert.equal(stats[0].maxHp, start.players[0].stats.maxHp);
  assert.deepEqual(world.map, start.map);
  assert.deepEqual(h.open(2)!.world, start);
  h.begin(map, stats, seed, battle, world);
  h.beforeStep(world, idle(), undefined);
  h.clear();
  h.finish(3, 0);
  assert.equal(h.open(2), null);
  assert.equal(h.open(3), null);
});

test('replays a timeout declared by the arena between two simulation ticks', () => {
  const h = new Highlights();
  const { map, stats, seed, battle, world } = lab();
  h.begin(map, stats, seed, battle, world);
  for (let tick = 0; tick < 45; tick++) {
    if (tick === 12) Object.assign(world.players[1], { hp: 0, alive: false, deadAt: world.time });
    h.beforeStep(world, idle(), undefined);
    step(world, idle());
  }
  h.finish(1, 0);
  const replay = h.open(1)!;
  while (!replay.done) replay.advance();
  assert.deepEqual(replay.world, world);
});
