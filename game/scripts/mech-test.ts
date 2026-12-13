// Mechanic tests for the world mechanics (research/13): ice, soft platforms, crates, phase blocks, springs,
// spikes, rising lava, low gravity. Each test builds a tiny map and drives one player with fixed inputs.
// Run: npx tsx scripts/mech-test.ts
import { DT, MECH, MOVE, TILE, WORLD_H, baseStats } from '../src/sim/constants';
import { K, MapRules, parseMap } from '../src/sim/map';
import { IDLE_INPUT, PlayerInput, World, makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

const EMPTY = '................................';
/** 18-row map: rows given from the bottom up are placed at the bottom; A and B default to the floor corners. */
function map(bottom: string[], rules: Partial<MapRules> = {}) {
  const rows = [...Array(18 - bottom.length).fill(EMPTY), ...bottom];
  return parseMap('t', rows, rules);
}
function run(w: World, frames: number, inp: Partial<PlayerInput> = {}, foe: Partial<PlayerInput> = {}): void {
  for (let i = 0; i < frames; i++) step(w, [{ ...IDLE_INPUT, ...inp }, { ...IDLE_INPUT, ...foe }]);
}
/** Highest point (min y of the feet) the player reaches within `frames` after one jump press. */
function jumpHeight(w: World, frames = 120): number {
  const p = w.players[0];
  const feet0 = p.y + p.hh;
  let top = feet0;
  for (let i = 0; i < frames; i++) {
    step(w, [{ ...IDLE_INPUT, jumpPressed: i === 0, jumpHeld: true }, IDLE_INPUT]);
    top = Math.min(top, p.y + p.hh);
  }
  return feet0 - top;
}

// Ice: after a full-speed run, the stop distance on ice is much longer than on normal ground.
{
  const slide = (ch: string) => {
    const w = makeWorld(map(['.A............................B.', ch.repeat(32), '#'.repeat(32)]), [baseStats(), baseStats()]);
    w.players[1].x = 31 * TILE; // out of the way
    run(w, 40, { mx: 1 });
    const x0 = w.players[0].x;
    run(w, 90, {});
    return w.players[0].x - x0;
  };
  const normal = slide('#');
  const ice = slide('i');
  check('ice: stop slide is >= 4x longer than on normal ground', ice > normal * 4, `normal ${normal.toFixed(0)} px, ice ${ice.toFixed(0)} px`);
}

// Soft platform: land on it from above, jump up through it from below, Down drops through.
{
  const m = map(['.A............................B.', '..........====..................', EMPTY, EMPTY, '#'.repeat(32)]);
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const p = w.players[0];
  p.x = 11.5 * TILE;
  const softRow = m.kind.findIndex((k) => k === K.SOFT);
  const softTop = Math.floor(softRow / 32) * TILE;
  p.y = softTop - p.hh - 30;
  run(w, 30);
  check('soft: a falling player lands on top', Math.abs(p.y + p.hh - softTop) < 0.6 && p.grounded, `feet ${(p.y + p.hh).toFixed(1)} top ${softTop}`);
  run(w, 3, { crouch: true });
  run(w, 30);
  check('soft: Down drops through', p.y + p.hh > softTop + TILE, `feet ${(p.y + p.hh).toFixed(1)}`);
  // From the floor below, jump up through it.
  run(w, 30);
  let passed = false;
  for (let i = 0; i < 60; i++) {
    step(w, [{ ...IDLE_INPUT, jumpPressed: i === 0, jumpHeld: true }, IDLE_INPUT]);
    if (p.y + p.hh < softTop) passed = true;
  }
  run(w, 60);
  check('soft: jump up through it from below and land on top', passed && Math.abs(p.y + p.hh - softTop) < 0.6, `feet ${(p.y + p.hh).toFixed(1)}`);
}

// Crates: two bullet hits break a crate; the template map is not changed.
{
  const m = map(['.A.....c......................B.', '#'.repeat(32), '#'.repeat(32)]);
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const i = m.kind.findIndex((k) => k === K.CRATE);
  w.players[0].weapon = 'pistol'; // fighters spawn unarmed; this test needs a gun
  const events: string[] = [];
  for (let f = 0; f < 60 * 3 && w.map.solid[i]; f++) {
    const ev = step(w, [{ ...IDLE_INPUT, aim: 0.12, fire: f % 30 === 0 }, IDLE_INPUT]);
    for (const e of ev) if (e.t === 'tile') events.push(`hp${e.hp}`);
  }
  check('crate: breaks after 2 hits', w.map.solid[i] === 0 && events.join(',') === 'hp1,hp0', events.join(','));
  check('crate: template map unchanged', m.solid[i] === 1);
}

// Phase blocks: red is solid first, swaps after phasePeriod; a block does not turn solid inside a player.
{
  const m = map(['.A............................B.', '....rrrr....nnnn................', '#'.repeat(32)], { phasePeriod: 2 });
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const red = m.kind.findIndex((k) => k === K.PHASE_R);
  const green = m.kind.findIndex((k) => k === K.PHASE_G);
  check('phase: red solid and green empty at start', w.map.solid[red] === 1 && w.map.solid[green] === 0);
  run(w, Math.round(2.1 / DT));
  check('phase: swapped after the period', w.map.solid[red] === 0 && w.map.solid[green] === 1);
  // Put player 0 inside a red cell while red is off; at the next swap that cell must stay empty.
  const p = w.players[0];
  const c = red % 32;
  const r = Math.floor(red / 32);
  p.x = c * TILE + TILE / 2;
  p.y = (r + 1) * TILE - p.hh;
  let stuck = false;
  for (let f = 0; f < Math.round(2.2 / DT); f++) {
    step(w, [IDLE_INPUT, IDLE_INPUT]);
    const pc = Math.floor(p.x / TILE);
    const pr = Math.floor((p.y + p.hh - 1) / TILE);
    if (w.map.solid[pr * 32 + pc]) stuck = true;
  }
  check('phase: never turns solid inside a player', !stuck);
}

// Spring: landing on it launches ~10 rows up.
{
  const m = map(['.A............................B.', '....^...........................', '#'.repeat(32)]);
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const p = w.players[0];
  p.x = 4.5 * TILE;
  p.y -= 40;
  const feet0 = 16 * TILE; // spring top (row 16)
  let top = 1e9;
  for (let f = 0; f < 90; f++) {
    step(w, [IDLE_INPUT, IDLE_INPUT]);
    top = Math.min(top, p.y + p.hh);
  }
  const rows = (feet0 - top) / TILE;
  check('spring: launches 9-11 rows up', rows > 9 && rows < 11.5, `${rows.toFixed(1)} rows`);
}

// Spikes: walking into them costs MECH.spikeDamage and launches up; blocking avoids the damage.
{
  const m = map(['.A....xx......................B.', '#'.repeat(32), '#'.repeat(32)]);
  const w = makeWorld(m, [baseStats(), baseStats()]);
  const p = w.players[0];
  let hurt = 0;
  for (let f = 0; f < 60; f++) for (const e of step(w, [{ ...IDLE_INPUT, mx: 1 }, IDLE_INPUT])) if (e.t === 'hazard') hurt += e.dmg;
  check('spikes: touching them hurts', hurt === MECH.spikeDamage && p.hp === p.stats.maxHp - MECH.spikeDamage, `dmg ${hurt}, hp ${p.hp}`);
}

// Lava: lavaY stays at the bottom before the delay, then rises and stops at topRow.
{
  const m = map(['.A............................B.', '#'.repeat(32)], { lava: { delay: 1, speed: 100, topRow: 12 } });
  const w = makeWorld(m, [baseStats(), baseStats()]);
  run(w, Math.round(0.9 / DT));
  const y0 = w.lavaY;
  run(w, Math.round(10 / DT));
  check('lava: rises after the delay and stops at topRow', y0 === WORLD_H && w.lavaY === 12 * TILE, `before ${y0}, after ${w.lavaY}`);
  const p = w.players[0];
  check('lava: a player under it gets hurt or launched', p.hp < p.stats.maxHp || p.y + p.hh < 12 * TILE);
}

// Low gravity: a jump goes about 2x higher.
{
  const floor = ['.A............................B.', '#'.repeat(32)];
  const h1 = jumpHeight(makeWorld(map(floor), [baseStats(), baseStats()]));
  const h2 = jumpHeight(makeWorld(map(floor, { gravity: 0.5 }), [baseStats(), baseStats()]));
  check('low gravity: jump ~2x higher', h2 / h1 > 1.8 && h2 / h1 < 2.2, `${h1.toFixed(0)} px vs ${h2.toFixed(0)} px`);
}

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) throw new Error(`${failed} mechanic tests failed`);
