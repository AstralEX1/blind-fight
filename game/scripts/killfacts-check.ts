// Kill-fact checks: scripted predicate tests + bot-vs-bot hit-rate histogram. Run: npx tsx scripts/killfacts-check.ts (from game/)
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { DT, GUN, TILE, WORLD_H, WORLD_W, baseStats } from '../src/sim/constants';
import { AFTER_BLOCK_WINDOW, CLOSE_RANGE, OBJECTIVES, computeKillMask } from '../src/sim/killfacts';
import { MAPS, parseMap } from '../src/sim/map';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';
import { Bullet, IDLE_INPUT, PlayerInput, World, makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...o });
const row = (s: string) => s.padEnd(32, '.');
const FLAT = parseMap('Flat', [
  ...Array.from({ length: 14 }, () => row('')),
  row('....A..................B.....'),
  row('.'.repeat(32)),
  '#'.repeat(32), '#'.repeat(32),
]);
const bit = (id: number) => 1 << id;
const fakeBullet = (owner: 0 | 1, bounced: boolean): Bullet => ({ id: 1, owner, x: 0, y: 0, vx: 0, vy: 0, bounces: 0, bounced, life: 1, damage: 55, knock: 0 });

/** World with both players placed, grounded, killer = 0, victim = 1. */
function scene(kx: number, ky: number, vx: number, vy: number): World {
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  w.players[0].x = kx; w.players[0].y = ky; w.players[0].grounded = true;
  w.players[1].x = vx; w.players[1].y = vy; w.players[1].grounded = true;
  return w;
}
const mask = (w: World, b = fakeBullet(0, false)) => computeKillMask(w, 0, 1, b);

// ---- 1. Table shape ------------------------------------------------------
check('8 objectives, ids 0..7 in order', OBJECTIVES.length === 8 && OBJECTIVES.every((o, i) => o.id === i));

// ---- 2. Quadrants (victim position), exactly one bit ----------------------
{
  const W2 = WORLD_W / 2, H2 = WORLD_H / 2;
  const pts: [number, number, number][] = [[100, 100, 0], [W2 + 100, 100, 1], [100, H2 + 100, 2], [W2 + 100, H2 + 100, 3]];
  for (const [x, y, q] of pts) {
    // killer far away (2 quadrants apart is not needed: only the victim position counts)
    const m = mask(scene(x, y, x, y));
    check(`zone ${q}: victim in quadrant ${q} sets only bit ${q} of the zone bits`, ((m >> 0) & 15) === bit(q), `mask=0b${m.toString(2).padStart(8, '0')}`);
  }
}

// ---- 3. Airborne (killer) --------------------------------------------------
{
  const w = scene(200, 500, 800, 500);
  check('airborne: grounded killer does not satisfy bit 4', (mask(w) & bit(4)) === 0);
  w.players[0].grounded = false;
  check('airborne: jumping killer satisfies bit 4', (mask(w) & bit(4)) !== 0);
  w.players[0].grounded = true; w.players[1].grounded = false;
  check('airborne: victim in the air does NOT count (killer only)', (mask(w) & bit(4)) === 0);
}

// ---- 4. Close range --------------------------------------------------------
{
  const near = scene(500, 500, 500 + CLOSE_RANGE - 1, 500);
  const far = scene(500, 500, 500 + CLOSE_RANGE + 1, 500);
  check(`close range: ${CLOSE_RANGE - 1} px sets bit 5`, (mask(near) & bit(5)) !== 0);
  check(`close range: ${CLOSE_RANGE + 1} px does not`, (mask(far) & bit(5)) === 0);
}

// ---- 5. Bounced bullet -----------------------------------------------------
{
  const w = scene(200, 500, 800, 500);
  check('bounced: straight bullet does not set bit 6', (mask(w, fakeBullet(0, false)) & bit(6)) === 0);
  check('bounced: bounced bullet sets bit 6', (mask(w, fakeBullet(0, true)) & bit(6)) !== 0);
}

// ---- 6. After block --------------------------------------------------------
{
  const w = scene(200, 500, 800, 500);
  w.players[0].sinceBlock = 99;
  check('after block: no recent block, bit 7 clear', (mask(w) & bit(7)) === 0);
  w.players[0].sinceBlock = AFTER_BLOCK_WINDOW - 0.1;
  check('after block: block ended just inside the window sets bit 7', (mask(w) & bit(7)) !== 0);
  w.players[0].sinceBlock = AFTER_BLOCK_WINDOW + 0.1;
  check('after block: just outside the window clears bit 7', (mask(w) & bit(7)) === 0);
}

// ---- 7. Suicide and edge deaths give mask 0 --------------------------------
{
  const w = scene(200, 500, 200, 500);
  w.players[0].grounded = false;
  check('own-bullet suicide: mask 0', computeKillMask(w, 0, 0, fakeBullet(0, true)) === 0);
  check('no bullet (edge death): mask 0', computeKillMask(w, 0, 1) === 0);
}

// ---- 8. End to end through step(): the fact is recorded by the sim ---------
{
  // Killer shoots a 1-hp victim from the air, 6 tiles away, straight line.
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  for (let i = 0; i < 20; i++) step(w, [inp(), inp()]);
  w.round = 3;
  const [a, b] = w.players;
  a.x = 400; a.y = 300; a.grounded = false; a.vy = 0; a.sinceBlock = 99;
  b.x = 400 + 6 * TILE; b.y = 300; b.grounded = false; b.vy = 0; b.hp = 1; // the victim hangs in the air too (hp 1)
  b.y = 300;
  let ticks = 0;
  for (; ticks < 40 && w.killFacts.length === 0; ticks++) {
    // hold both fighters still in the air (no gravity drift) so the straight shot lands
    a.y = 300; a.vy = 0; b.y = 300; b.vy = 0;
    step(w, [inp({ fire: true, aim: -0.02 }), inp()]);
  }
  const f = w.killFacts[0];
  check('sim records exactly one kill fact on a bullet kill', w.killFacts.length === 1 && !!f, `facts=${w.killFacts.length}`);
  if (f) {
    check('fact: round, killer, victim, tick are stamped', f.round === 3 && f.killer === 0 && f.victim === 1 && f.tick === Math.round(w.time / DT) - 1, JSON.stringify(f));
    check('fact: airborne bit set, bounced/block bits clear', (f.mask & bit(4)) !== 0 && (f.mask & (bit(6) | bit(7))) === 0, `mask=0b${f.mask.toString(2).padStart(8, '0')}`);
    check('fact: mask fits in 8 bits', f.mask >= 0 && f.mask <= 255);
  }
  // Edge death: a fact with mask 0.
  const e = makeWorld(parseMap('Open', [...Array.from({ length: 16 }, () => row('')), row('A.......................B'), row('')]), [baseStats(), baseStats()]);
  e.players[0].hp = 10; e.players[0].x = 12 + 2; e.players[0].y = 300; e.players[0].vx = -700; e.players[0].grounded = false;
  for (let i = 0; i < 5 && e.killFacts.length === 0; i++) step(e, [inp(), inp()]);
  check('edge death records a fact with mask 0, killer = opponent', e.killFacts.length === 1 && e.killFacts[0].mask === 0 && e.killFacts[0].killer === 1 && e.killFacts[0].victim === 0);
}

// ---- 9. Determinism: same seeds -> identical facts ------------------------
function fightFacts(map: (typeof MAPS)[number], seed: number, bounces = 0): { facts: World['killFacts']; ticks: number } {
  const st = () => ({ ...baseStats(), bounces });
  const w = makeWorld(map, [st(), st()]);
  const bots = [new Bot(0, seed * 2 + 1, BOT_PRESETS.normal), new Bot(1, seed * 2 + 2, BOT_PRESETS.normal)];
  let i = 0;
  for (; i < 60 * 60 && w.players[0].alive && w.players[1].alive; i++) step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
  return { facts: w.killFacts, ticks: i };
}
{
  const a = JSON.stringify(fightFacts(MAPS[0], 7).facts);
  const b = JSON.stringify(fightFacts(MAPS[0], 7).facts);
  check('deterministic: same seed gives identical kill facts', a === b && a.length > 2, a);
}

// ---- 10. Bot-vs-bot histogram ----------------------------------------------
function histogram(label: string, bounces: number, fights: number): void {
  const maps = [...MAPS, ...ROUNDS_MAPS.map((m) => m.map)];
  const hits = new Array(8).fill(0);
  let kills = 0, scoring = 0, ticks = 0, multi = 0, zero = 0, timeouts = 0;
  for (let i = 0; i < fights; i++) {
    const r = fightFacts(maps[i % maps.length], 100 + i, bounces);
    ticks += r.ticks;
    if (r.facts.length === 0) { timeouts++; continue; }
    for (const f of r.facts) {
      kills++;
      if (f.mask === 0) zero++;
      let n = 0;
      for (let k = 0; k < 8; k++) if (f.mask & (1 << k)) { hits[k]++; n++; }
      if (n > 0) scoring++;
      if (n > 1) multi++;
    }
  }
  console.log(`\nHistogram: ${label} -- ${fights} fights over ${maps.length} maps, ${ticks} ticks, ${kills} kills (${timeouts} timeouts)`);
  console.log('id  objective        hits   rate');
  for (const o of OBJECTIVES) console.log(`${o.id}   ${o.name.padEnd(15)} ${String(hits[o.id]).padStart(5)}  ${(100 * hits[o.id] / Math.max(1, kills)).toFixed(1).padStart(5)}%`);
  console.log(`kills with mask 0: ${zero}; kills with >=1 bit: ${scoring}; with >=2 bits: ${multi}`);
  // Achievability: each objective reachable (>0 hits) and not trivial (<80%).
  for (const o of OBJECTIVES) {
    if (label.includes('base') && o.id === 6) continue; // no bounce card in the base build: 0 expected
    check(`${label}: objective ${o.id} ${o.name} is achievable and not trivial`, hits[o.id] > 0 && hits[o.id] / Math.max(1, kills) < 0.8, `${hits[o.id]}/${kills}`);
  }
}
histogram('base build (no cards)', 0, 400);
histogram('1 bounce card', 1, 400);
console.log('\nGUN.damage', GUN.damage);

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) throw new Error(`${failed} kill-fact checks failed`);
