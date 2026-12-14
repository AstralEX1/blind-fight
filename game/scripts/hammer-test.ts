// Run from game: ./node_modules/.bin/tsx --test scripts/hammer-test.ts
// Hammer pickup: heavy wind-up, interruptible, upward launch, bot pickup and use, history unchanged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseStats, COLS, DT, PUNCH, WEAPONS } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { parseMap } from '../src/sim/map';
import { IDLE_INPUT, step, type GunItem, type PlayerInput, type SimEvent, type World } from '../src/sim/world';
import { Bot, BOT_NORMAL } from '../src/sim/bot';

const lane = parseMap('Hammer lab', [
  ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
], { fallOut: true });
const input = (i: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...i });

function world(seed = 517): World {
  const w = makeBattleWorld(lane, [baseStats(), baseStats()], seed, 1);
  w.nextGunT = Infinity;
  for (let i = 0; i < 30; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  return w;
}
function give(w: World, kind: GunItem['kind'], seat: 0 | 1 = 0): void {
  const { x, y } = w.players[seat];
  w.guns.push({ kind, x, y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 10 });
  step(w, [IDLE_INPUT, IDLE_INPUT]);
  assert.equal(w.players[seat].weapon, kind);
  // Wait out the pickup delay so the first press swings.
  for (let i = 0; i < 20 && w.players[seat].cooldown > 1e-9; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
}
/** Put the foe at arm's length to the right of seat 0, standing. */
function closeIn(w: World, gap = 40): void {
  const [a, b] = w.players;
  b.x = a.x + gap; b.y = a.y; b.vx = b.vy = 0; a.vx = a.vy = 0; a.aim = 0;
}
/** Ticks from the swing press to the punchHit event (or -1). */
function swingTicks(w: World, attacker: PlayerInput, defender: () => PlayerInput = () => IDLE_INPUT, max = 40) {
  const all: SimEvent[] = [];
  for (let t = 1; t <= max; t++) {
    const ev = step(w, [t === 1 ? attacker : IDLE_INPUT, defender()]);
    all.push(...ev);
    if (ev.some(e => e.t === 'punchHit' && e.by === 0)) return { t, all };
  }
  return { t: -1, all };
}

test('hammer has a heavy wind-up; other melee keeps PUNCH.windup', () => {
  assert.ok((WEAPONS.hammer.windup ?? 0) > PUNCH.windup * 2);
  for (const k of ['sword', 'spear', 'chainsaw', 'swordShield'] as const) assert.equal(WEAPONS[k].windup, undefined, k);
  const ticks = (kind: 'hammer' | 'sword') => {
    const w = world();
    give(w, kind);
    closeIn(w);
    return swingTicks(w, input({ fire: true, aim: 0 })).t;
  };
  const hammer = ticks('hammer'), sword = ticks('sword');
  assert.ok(hammer > 0 && sword > 0, `hammer ${hammer}, sword ${sword}`);
  // Same input latency for both, so the gap is the extra wind-up (within one tick of rounding).
  const extra = (WEAPONS.hammer.windup! - PUNCH.windup) / DT;
  assert.ok(Math.abs(hammer - sword - extra) <= 1, `hammer ${hammer}, sword ${sword}, extra ${extra}`);
});

test('hammer hit launches the foe upward and hard', () => {
  const w = world();
  give(w, 'hammer');
  closeIn(w);
  const foe = w.players[1];
  const hp = foe.hp;
  assert.notEqual(swingTicks(w, input({ fire: true, aim: 0 })).t, -1);
  assert.ok(foe.hp <= hp - WEAPONS.hammer.damage + 1e-6);
  assert.ok(foe.vy < -300, `vy ${foe.vy}`);
  assert.ok(foe.vx > 900, `vx ${foe.vx}`);
});

test('a block during the wind-up stops the hammer', () => {
  const w = world();
  give(w, 'hammer');
  closeIn(w);
  let n = 0;
  const { t, all } = swingTicks(w, input({ fire: true, aim: 0 }), () => input({ block: ++n === 6 }));
  assert.equal(t, -1);
  assert.ok(all.some(e => e.t === 'blocked'));
});

test('the hammer wind-up has armour: a quicker hit does not cancel it', () => {
  const w = world();
  give(w, 'hammer');
  give(w, 'sword', 1);
  closeIn(w);
  w.players[1].aim = Math.PI;
  let swordHit = false;
  for (let t = 1; t <= 12 && !swordHit; t++) {
    const ev = step(w, [t === 1 ? input({ fire: true, aim: 0 }) : IDLE_INPUT, input({ fire: t === 2, aim: Math.PI })]);
    swordHit = ev.some(e => e.t === 'punchHit' && e.by === 1);
  }
  assert.ok(swordHit, 'the sword lands first');
  assert.ok(w.players[0].punchT > 0, 'the hammer swing is still pending (knockback may still move it out of reach)');
});

test('the hammer does not give armour to other melee swings', () => {
  const w = world();
  give(w, 'sword');
  give(w, 'sword', 1);
  closeIn(w);
  w.players[1].aim = Math.PI;
  let n = 0;
  // Seat 0 presses on tick 1; seat 1 already swung and lands first, which cancels seat 0's swing.
  w.players[0].punchT = PUNCH.windup; w.players[0].punchDir = 0;
  w.players[1].punchT = DT; w.players[1].punchDir = Math.PI;
  const { t } = swingTicks(w, IDLE_INPUT, () => input({ fire: ++n === 99 }), 10);
  assert.equal(t, -1);
});

test('the bot picks up a hammer drop and lands hammer hits', () => {
  let picked = 0, swings = 0, hits = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const w = world(seed);
    const bot = new Bot(0, seed, BOT_NORMAL), foe = new Bot(1, seed + 99, BOT_NORMAL);
    const g = w.players[0];
    w.guns.push({ kind: 'hammer', x: g.x + 120, y: g.y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 20 });
    for (let i = 0; i < Math.round(12 / DT) && w.players.every(p => p.alive); i++) {
      const ev = step(w, [bot.think(w, DT), foe.think(w, DT)]);
      for (const e of ev) {
        if (e.t === 'pickup' && e.p === 0 && e.weapon === 'hammer') picked++;
        if (e.t === 'punch' && e.p === 0 && e.weapon === 'hammer') swings++;
        if (e.t === 'punchHit' && e.by === 0 && w.players[0].weapon === 'hammer') hits++;
      }
    }
  }
  assert.ok(picked >= 4, `picked ${picked}/6`);
  assert.ok(swings > 0 && hits > 0, `swings ${swings}, hits ${hits}`);
  console.log(`bot hammer: picked ${picked}/6, swings ${swings}, hits ${hits}`);
});

test('historical duels 8 and 10 still replay from the frozen simulator', async () => {
  const { replayExample } = await import('../src/economy/replay');
  const { default: d10 } = await import('../src/economy/duel-10.json', { with: { type: 'json' } });
  const { default: d8 } = await import('../src/economy/duel-8.json', { with: { type: 'json' } });
  const ten = await replayExample(d10);
  assert.equal(ten.simulationRoundsMatched, 6);
  assert.equal(ten.publicSeedRoundsMatched, 6);
  const eight = await replayExample(d8);
  assert.equal(eight.simulationRoundsMatched, 6);
});
