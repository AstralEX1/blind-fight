// Run from game/: ./node_modules/.bin/tsx scripts/playmaps-test.ts
// Exercise the normal D5 rotation and the live simulation, not copies of the five layouts.
import { rng } from '../src/sim/bot';
import { FACT_BIT } from '../src/sim/carddata';
import { baseStats, COLS, DT, MOVE, PROP, ROWS, TILE, WORLD_H, WORLD_W } from '../src/sim/constants';
import { playBattle } from '../src/sim/fight-runner';
import { K, kindAt, type MapData } from '../src/sim/map';
import { bfs, cellX } from '../src/sim/nav';
import { bodyHit, tilesHit } from '../src/sim/props';
import { IDLE_INPUT as idle, makeWorld, step, type Player, type PlayerInput, type World } from '../src/sim/world';
import { nextWorld, pickMap, subSeed, WORLDS, worldOfMap, type WorldDef } from '../src/sim/worlds';

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

const d5 = [
  ['grass', ['Meadow', 'Church', 'Haystacks', 'Mushroom Hill']],
  ['jungle', ['Canopy', 'Ladder', 'Lianas', 'Sinkhole']],
  ['frost', ['Hollow', 'Snow', 'Crystals', 'Whiteout', 'Drift']],
  ['canyon', ['Depot', 'Sandbridge', 'Stacks', 'Dynamite', 'Quarry']],
  ['factory', ['Assembly', 'Lifts', 'Laser Hall', 'Press', 'Twin Rotors']],
  ['skyfall', ['Hailstorm', 'Crumble', 'Powder', 'Collapse', 'Glass Bridge', 'Rimfall', 'Skycut']],
  ['castle', ['Pendulum', 'Sawmill', 'Drawbridge', 'Gauntlet', 'Chain Sweep']],
  ['switch', ['Rooms', 'Pistons', 'Relay', 'Loopback', 'Crossfire']],
  ['volcano', ['Pit', 'Castle 2', 'Caldera', 'Forge']],
  ['orbit', ['Balance', 'Station', 'Singularity', 'Binary', 'Wormhole']],
] as const;
const draws = [
  [51, { 4: '32012', 5: '43012', 7: '64023' }],
  [913, { 4: '30302', 5: '40302', 7: '51503' }],
  [727, { 4: '30120', 5: '40120', 7: '50131' }],
] as const;
const featured = ['Bookends', 'Footprints', 'Trapdoor Derby', 'High Five', 'Turnstile'];
const all = WORLDS.flatMap(w => w.maps);
const seats = [0, 1] as const;
type Seat = typeof seats[number];
const col = (x: number) => Math.floor(x / TILE);
const feet = (p: Player) => p.y + p.hh;
const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
const at = (w: World, p: Player) => `${w.map.name} P${p.id} at ${p.x.toFixed(1)},${feet(p).toFixed(1)} (feet)`;

function clear(w: World, p: Player) {
  check(p.alive && p.x >= MOVE.hw && p.x <= WORLD_W - MOVE.hw && p.y >= p.hh && feet(p) <= WORLD_H,
    `${at(w, p)}: unsafe position`);
  check(!tilesHit(w.map, p.x, p.y, MOVE.hw, p.hh) && !bodyHit(w, p.x, p.y, MOVE.hw, p.hh), `${at(w, p)}: embedded`);
}

// Keep the original slots, including the two D5 open maps. Check both seat assignments.
check(WORLDS.length === d5.length && all.length === 49, 'D5 needs ten worlds and 49 slots');
check(new Set(all.map(m => m.name.toLowerCase())).size === all.length, 'duplicate arena name');
check(new Set(all.map(m => m.kind.join(','))).size === all.length, 'duplicate collision layout');
for (const [i, [id, slots]] of d5.entries()) {
  const w = WORLDS[i];
  check(w.id === id && w.maps.length === slots.length, `${id}: expected ${slots.length} slots at world ${i}`);
  for (const [seed, expected] of draws) {
    let last = w.maps[0];
    let order = '';
    for (let n = 1; n <= 5; n++) {
      last = pickMap(w, last, rng(subSeed(seed, 2, n)));
      order += w.maps.indexOf(last);
    }
    check(order === expected[slots.length], `${id} seed ${seed}: ${order} != ${expected[slots.length]}`);
  }
  for (const [slot, map] of w.maps.entries()) {
    check(worldOfMap(map.name) === w, `${map.name}: wrong world lookup`);
    const old = slots[slot];
    if (old === 'Rimfall' || old === 'Skycut') check(map.name === old && map.rules.fallOut, `lost ${old}`);
    for (const side of seats) {
      const sim = makeWorld(map, [baseStats(), baseStats()], 51, side);
      for (const p of sim.players) clear(sim, p);
      for (let tick = 0; tick < 1 / DT; tick++) {
        step(sim, [idle, idle]);
        for (const p of sim.players) {
          clear(sim, p);
          check(p.grounded && p.hp === p.stats.maxHp, `${at(sim, p)}: unsafe idle spawn at tick ${tick}`);
        }
      }
    }
  }
}

// Six rounds, two battles per round. No map flags, hand-picked pools or forced draws.
const seen = new Set<MapData>();
for (let seed = 1; seed <= 128; seed++) {
  let current: WorldDef | null = null;
  const visited = new Set<string>();
  for (let r = 0; r < 6; r++) {
    current = nextWorld(current, visited, rng(subSeed(seed, 1, r)));
    visited.add(current.id);
    const first = pickMap(current, null, rng(subSeed(seed, 2, 2 * r + 1)));
    const second = pickMap(current, first, rng(subSeed(seed, 2, 2 * r + 2)));
    check(first === current.maps[0] && first !== second, `${current.id}: invalid opening pair`);
    seen.add(first);
    seen.add(second);
  }
}
check(all.every(m => seen.has(m)), `unreachable: ${all.filter(m => !seen.has(m)).map(m => m.name)}`);
console.log(`PASS ${seen.size} D5 layouts, ${WORLDS.length * draws.length} seeded sequences, both spawn orders, six-round rotation`);

const missing = featured.filter(name => ![...seen].some(m => m.name === name));
const teachers = WORLDS.map(w => pickMap(w, null, () => 0.41).name);
const wrong = d5.flatMap(([id, slots], i) => {
  const want = id === 'switch' ? 'Turnstile' : slots[0];
  return teachers[i] === want ? [] : [`${id}: expected ${want}, got ${teachers[i]}`];
});
check(!missing.length && !wrong.length, `arena roster: ${wrong.join('; ')}; missing from rotation: ${missing.join(', ')}`);
for (const [i, w] of WORLDS.entries()) {
  for (const [n, m] of w.maps.entries()) {
    check(m.name === d5[i][1][n] || featured.includes(m.name), `${w.id}: unrelated slot change at ${n}: ${m.name}`);
  }
}

function fresh(name: string) {
  const map = all.find(m => m.name === name);
  check(map, `missing arena: ${name}`);
  const w = makeWorld(map, [baseStats(), baseStats()], 51);
  w.nextGunT = Infinity; // Isolate terrain from pickups. Bot smoke below uses normal drops.
  return w;
}
function drive(w: World, seat: Seat, input: Partial<PlayerInput> = {}) {
  const action = { ...idle, ...input };
  return step(w, seat === 0 ? [action, idle] : [idle, action]);
}
function stand(w: World, seat: Seat, x: number, top: number) {
  const p = w.players[seat];
  Object.assign(p, { x, y: top - p.hh, vx: 0, vy: 0, grounded: true });
  clear(w, p);
  return p;
}
function flatFloor(m: MapData, left: number, right: number) {
  for (let r = 1; r < ROWS; r++) {
    const cells = m.kind.slice(r * COLS + left, r * COLS + right + 1);
    if (cells.every(k => k === K.SOLID)) return r * TILE;
  }
  throw new Error(`${m.name}: no permanent floor across columns ${left}..${right}`);
}
function walk(w: World, seat: Seat, x: number, top: number) {
  const p = w.players[seat];
  for (let i = 0; i < 5 / DT && !near(p.x, x); i++) {
    // Keep the approach input above the 0.05 movement dead zone until we reach the target.
    drive(w, seat, { mx: Math.max(-1, Math.min(1, (x - p.x) / (TILE / 2))) });
    clear(w, p);
    check(p.grounded && near(feet(p), top), `${at(w, p)}: interrupted lower route`);
  }
  check(near(p.x, x), `${at(w, p)}: cannot walk to ${x}`);
}
function worldKO(w: World, victim: Seat, credited: boolean) {
  const k = w.kills[0];
  check(w.kills.length === 1 && k.cause === 'world' && k.victim === victim && k.killer === 1 - victim,
    `${w.map.name}: expected one world KO of P${victim}`);
  check(k.selfOut === !credited && (credited ? !!(k.mask & (1 << FACT_BIT.WORLD)) : k.mask === 0),
    `${w.map.name}: wrong credit ${JSON.stringify(k)}`);
}

// D5 had one row of headroom on the inside ends of these two Rimfall ledges.
{
  const w = fresh('Rimfall');
  for (const side of seats) {
    const c = side ? 25 : 6;
    check(kindAt(w.map, c, 6) === K.SOLID, `Rimfall: lost landing at ${c},6`);
    stand(w, side, cellX(c), 6 * TILE);
  }
}

// Bookends: run into an intact end, break only the panes in the way, then leave through that opening.
for (const side of seats) for (const credited of [false, true]) {
  const w = fresh('Bookends');
  const p = w.players[side], dir = side ? 1 : -1, foe = side ? 0 : 1;
  const top = feet(p), row = top / TILE;
  const glass = [...w.map.kind.keys()].filter(i => w.map.kind[i] === K.GLASS && (i % COLS < COLS / 2) === !side);
  const c = glass[0] % COLS, face = (c + (side ? 0 : 1)) * TILE;
  check(w.map.rules.fallOut && glass.length && glass.every(i => i % COLS === c), `Bookends ${side}: need one thin glass end`);
  check([row - 1, row - 2].every(r => kindAt(w.map, c, r) === K.GLASS), `Bookends ${side}: incomplete barrier`);
  check((side ? COLS - 1 - c : c) < 4 && (face - p.x) * dir >= TILE, `Bookends ${side}: glass not outside safe pad`);
  check(row < ROWS - 1 && kindAt(w.map, col(p.x), row) === K.SOLID && top === feet(w.players[foe]), 'Bookends: raised pads');
  for (let i = 0; i < 2 / DT; i++) drive(w, side, { mx: dir });
  check(p.alive && p.grounded && near(p.x + dir * MOVE.hw, face) && near(feet(p), top), `${at(w, p)}: intact glass did not stop run`);
  for (const [r, angle] of [[row - 2, 0], [row - 1, 0.8]]) {
    const index = r * COLS + c;
    check(w.map.solid[index], `Bookends: missing pane before hit at ${c},${r}`);
    const before = glass.filter(i => w.map.solid[i]).length;
    for (let i = 0; i < 24; i++) drive(w, side, { fire: i === 0, aim: side ? angle : Math.PI - angle });
    check(!w.map.solid[index] && glass.filter(i => w.map.solid[i]).length === before - 1, `Bookends: one pane per hit at ${c},${r}`);
  }
  check(!w.kills.length && w.players.every(q => q.sinceFoeHit === Infinity), 'Bookends: breaking glass awarded contact');
  if (credited) {
    stand(w, foe, p.x - dir * 1.5 * TILE, top);
    for (let i = 0; i < 10; i++) drive(w, foe, { fire: i === 0, aim: side ? 0 : Math.PI });
    check(p.sinceFoeHit < 1, 'Bookends: setup failed to land an opponent hit');
  }
  for (let i = 0; i < 2 / DT && p.alive; i++) drive(w, side, { mx: dir });
  check(side ? p.x - MOVE.hw > WORLD_W : p.x + MOVE.hw < 0, `${at(w, p)}: no lateral exit through breach`);
  worldKO(w, side, credited);
}
for (const age of [3 - DT, 3]) {
  const w = fresh('Bookends');
  Object.assign(w.players[0], { y: WORLD_H + MOVE.hh - 1, vy: 200, sinceFoeHit: age });
  step(w, [idle, idle]); // The sim advances the hit clock before it checks the exit.
  worldKO(w, 0, age < 3);
}
{
  const w = fresh('Bookends');
  for (const p of w.players) Object.assign(p, { y: WORLD_H + p.hh - 1, vy: 200 });
  step(w, [idle, idle]);
  check(w.kills.length === 2 && new Set(w.kills.map(k => k.victim)).size === 2 && w.kills.every(k => k.selfOut && !k.mask),
    'Bookends: simultaneous unassisted exits');
}

// Footprints: the upper route must climb and cross; walking beneath it must not activate the stairs.
{
  const w = fresh('Footprints');
  const steps = w.props.crumbleCells;
  const floor = flatFloor(w.map, col(w.players[0].x), col(w.players[1].x));
  walk(w, 0, w.players[1].x, floor);
  check(steps.every(i => !w.props.crumble[i]), 'Footprints: lower route shook the steps');
  const ends = seats.map(side => {
    const half = steps.filter(i => (i % COLS < COLS / 2) === !side);
    const high = half[0], low = half.at(-1)!;
    check(Math.floor(high / COLS) < Math.floor(low / COLS) && (side ? high % COLS < low % COLS : high % COLS > low % COLS),
      `Footprints ${side}: no ascending staircase`);
    return [low % COLS, Math.floor(low / COLS) - 1] as const;
  });
  const route = bfs(w.map, ...ends[0], ...ends[1]);
  check(route && route.every(s => (s.r + 1) * TILE < floor), 'Footprints: no upper crossing independent of floor');
}
// The path finder approximates a jump. Run the actual crossing from each spawn as well.
for (const side of seats) {
  const w = fresh('Footprints');
  const p = w.players[side];
  step(w, [idle, idle]);
  for (const [c, r] of [[6, 12], [10, 10], [14, 8], [17, 8], [21, 10], [25, 12], [29, 15]]) {
    const target = cellX(side ? COLS - 1 - c : c);
    for (let f = 0; f < 1 / DT; f++) {
      drive(w, side, { jumpPressed: f === 0, jumpHeld: true, mx: Math.max(-1, Math.min(1, (target - p.x) / (TILE / 2))) });
      clear(w, p);
      if (p.grounded) break;
    }
    check(p.grounded && near(feet(p), r * TILE) && Math.abs(p.x - target) < 2 * TILE, `${at(w, p)}: missed upper route to ${target},${r}`);
  }
  check(p.hp === p.stats.maxHp && w.props.crumbleCells.some(i => !w.map.solid[i]), 'Footprints: crossing did not drop steps safely');
}
for (const side of seats) {
  const w = fresh('Footprints');
  const i = w.props.crumbleCells.find(j => (j % COLS < COLS / 2) === !side)!;
  const x = cellX(i % COLS), top = Math.floor(i / COLS) * TILE, other = side ? 0 : 1;
  const floor = flatFloor(w.map, col(w.players[0].x), col(w.players[1].x));
  stand(w, side, x, top);
  stand(w, other, x, floor).hp = 1;
  step(w, [idle, idle]);
  check(w.props.crumble[i] > 0 && w.map.solid[i] && !w.kills.length, 'Footprints: missing warning before collapse');
  for (let f = 0; f < (PROP.crumbleShake + 0.1) / DT && w.map.solid[i]; f++) step(w, [idle, idle]);
  check(!w.map.solid[i] && w.props.bodies.some(b => b.kind === 'debris' && near(b.x, x) && b.by === -1), 'Footprints: no neutral falling step');
  for (let f = 0; f < 1 / DT && !w.kills.length; f++) step(w, [idle, idle]);
  worldKO(w, other, false);
  for (let f = 0; f < (PROP.crumbleBack + 1) / DT; f++) step(w, [idle, idle]);
  check(w.map.solid[i] && near(feet(w.players[side]), floor), 'Footprints: step did not reset above safe floor');
}

// Trapdoor Derby: drop through each hatch, then take either exit without teleporting or removing tiles.
for (const side of seats) for (const exit of seats) {
  const w = fresh('Trapdoor Derby');
  const hatches = w.map.rows.flatMap((row, r) => [...row.matchAll(/=+/g)].map(m => ({ x: (m.index! + m[0].length / 2) * TILE, top: r * TILE })));
  check(hatches.length === 2 && hatches[0].x < WORLD_W / 2 && hatches[1].x > WORLD_W / 2, 'Trapdoor Derby: need two separate hatches');
  const a = hatches[side], b = hatches[exit];
  const p = stand(w, side, a.x, a.top);
  step(w, [idle, idle]);
  check(p.grounded && near(feet(p), a.top), 'Trapdoor Derby: hatch does not support fighter');
  drive(w, side, { crouch: true });
  check(p.dropT > 0 && !p.grounded, 'Trapdoor Derby: Down did not release fighter');
  for (let f = 0; f < 1 / DT && !p.grounded; f++) step(w, [idle, idle]);
  const floor = flatFloor(w.map, col(hatches[0].x), col(hatches[1].x));
  check(p.grounded && near(feet(p), floor) && floor - a.top >= 2 * TILE, `${at(w, p)}: no lower corridor`);
  walk(w, side, b.x, floor);
  let above = false;
  for (let f = 0; f < 1.5 / DT; f++) {
    drive(w, side, { jumpPressed: f === 0 || (f === 19 && !above), jumpHeld: true });
    above ||= feet(p) < b.top;
    if (above && p.grounded) break;
  }
  check(above && p.grounded && near(feet(p), b.top) && Math.abs(p.x - b.x) < TILE / 2, `Trapdoor Derby: blocked route ${side} -> ${exit}`);
}

// High Five: track both riders for a whole cycle, not just two nominal path declarations.
{
  const w = fresh('High Five');
  const lifts = w.props.bodies.filter(b => b.kind === 'platform').sort((a, b) => a.x - b.x);
  check(lifts.length === 2 && !w.props.bodies.some(b => b.kind === 'crusher'), 'High Five: need two non-crushing lifts');
  const floor = flatFloor(w.map, col(w.players[0].x), col(w.players[1].x));
  const period = Math.max(...lifts.map(b => b.path!.period));
  check(period > 0 && period <= 60, 'High Five: no full cycle during a battle');
  for (const s of seats) stand(w, s, lifts[s].x, lifts[s].y - lifts[s].hh);
  const xs = [[], []] as number[][], ys = [[], []] as number[][];
  let nearest = Infinity, farthest = 0;
  for (let f = 0; f < period / DT; f++) {
    step(w, [idle, idle]);
    const gap = lifts[1].x - lifts[1].hw - lifts[0].x - lifts[0].hw;
    nearest = Math.min(nearest, gap);
    farthest = Math.max(farthest, gap);
    for (const s of seats) {
      const b = lifts[s], p = w.players[s];
      xs[s].push(b.x);
      ys[s].push(b.y);
      check(b.y + b.hh + 2 * MOVE.hh <= floor && !tilesHit(w.map, b.x, b.y, b.hw, b.hh), `High Five ${s}: obstructed lift or unsafe floor`);
      clear(w, p);
      check(p.grounded && near(p.x, b.x) && near(feet(p), b.y - b.hh) && p.hp === p.stats.maxHp, `${at(w, p)}: lost or hurt rider`);
    }
  }
  check(nearest >= 0 && nearest <= 4 * TILE && farthest - nearest >= 2 * TILE, 'High Five: lifts collide or never approach');
  for (const s of seats) {
    const crossing = fresh('High Five');
    walk(crossing, s, crossing.players[s ? 0 : 1].x, floor);
    check(crossing.players[s].hp === crossing.players[s].stats.maxHp, 'High Five: unsafe floor crossing');
    check([xs[s], ys[s]].every(a => Math.max(...a) - Math.min(...a) >= TILE), `High Five ${s}: lift does not move diagonally`);
    const sim = fresh('High Five');
    const lift = sim.props.bodies.find(b => b.id === lifts[s].id)!;
    const low = ys[s].indexOf(Math.max(...ys[s]));
    for (let i = 0; i <= low; i++) step(sim, [idle, idle]);
    const dir = s ? -1 : 1;
    const p = stand(sim, s, lift.x - dir * (lift.hw + TILE), floor);
    let boarded = false;
    for (let f = 0; f < 1.5 / DT; f++) {
      const above = feet(p) < lift.y - lift.hh;
      drive(sim, s, { jumpPressed: f === 0 || (f === 19 && !above), jumpHeld: true, mx: above ? dir : 0 });
      if (p.grounded && near(feet(p), lift.y - lift.hh) && Math.abs(p.x - lift.x) < lift.hw + MOVE.hw) { boarded = true; break; }
    }
    check(boarded && p.hp === p.stats.maxHp, `High Five ${s}: cannot board from courtyard`);

    // At closest approach a rider can jump across, not just ride back down.
    const leap = fresh('High Five');
    const from = leap.props.bodies.find(b => b.id === lifts[s].id)!;
    const to = leap.props.bodies.find(b => b.id === lifts[1 - s].id)!;
    const rider = stand(leap, s, from.x, from.y - from.hh);
    for (let f = 0; f < period / (2 * DT); f++) step(leap, [idle, idle]);
    for (let f = 0; f < 1.5 / DT; f++) {
      drive(leap, s, { mx: dir, jumpPressed: f === 0, jumpHeld: true });
      clear(leap, rider);
      if (rider.grounded) break;
    }
    check(rider.grounded && near(feet(rider), to.y - to.hh) && Math.abs(rider.x - to.x) <= to.hw,
      `High Five ${s}: missed opposite lift`);
  }
}

// Turnstile: identify the actual cross, then test both swaps with and without an occupant.
{
  const w = fresh('Turnstile');
  const mid = COLS / 2;
  const hub = w.map.rows.findIndex((_, r) => kindAt(w.map, mid, r) === K.SOLID &&
    [K.PHASE_R, K.PHASE_G].some(k => kindAt(w.map, mid - 2, r) === k && kindAt(w.map, mid + 1, r) === k));
  check(hub > 0 && kindAt(w.map, mid - 1, hub) === K.SOLID, 'Turnstile: no permanent center hub with bridge arms');
  const arm = kindAt(w.map, mid + 1, hub), stem = arm === K.PHASE_R ? K.PHASE_G : K.PHASE_R;
  for (const c of [mid - 1, mid]) {
    check(kindAt(w.map, c, hub - 1) === stem && kindAt(w.map, c, hub + 1) === stem, 'Turnstile: missing alternating divider');
  }
  const period = w.map.rules.phasePeriod;
  check(period === 4, 'Turnstile: changed D5 phase timing');
  // Cross under the hub from each spawn while the divider closes and again as it opens.
  for (const s of seats) for (const swap of [period, 2 * period]) {
    const sim = fresh('Turnstile');
    const floor = flatFloor(sim.map, col(sim.players[0].x), col(sim.players[1].x));
    for (let f = 0; f < (swap - 1.5) / DT; f++) step(sim, [idle, idle]);
    walk(sim, s, sim.players[1 - s].x, floor);
    check(sim.time > swap && sim.players[s].hp === sim.players[s].stats.maxHp, 'Turnstile: unsafe underpass');
  }
  // A first drop left on the hub can otherwise end up inside the new divider.
  for (const [seed] of draws) {
    const sim = makeWorld(w.map, [baseStats(), baseStats()], seed);
    for (let f = 0; f < (period * 2 + 0.5) / DT; f++) {
      step(sim, [idle, idle]);
      for (const g of sim.guns) check(!tilesHit(sim.map, g.x, g.y, 1, 1), `Turnstile: seed ${seed} buried drop at ${g.x},${g.y}`);
    }
    check(sim.nextGunId > 1, `Turnstile: no drop with seed ${seed}`);
  }
  for (const phase of [0, 1, 0] as const) {
    if (w.phase !== phase) for (let f = 0; f < period / DT + 3 && w.phase !== phase; f++) step(w, [idle, idle]);
    check(w.phase === phase && w.phaseCells.every(i => !!w.map.solid[i] === (w.map.kind[i] === (phase ? K.PHASE_G : K.PHASE_R))),
      `Turnstile: wrong collision grid in phase ${phase}`);
  }
  for (const s of seats) for (const entering of [arm, stem]) {
    const sim = fresh('Turnstile');
    const swap = entering === K.PHASE_G ? period : 2 * period;
    for (let f = 0; f < swap / DT + 2 && sim.time < swap; f++) step(sim, [idle, idle]);
    const dir = s ? 1 : -1, c = (s ? mid : mid - 1) + (entering === arm ? dir : 0);
    const r = entering === arm ? hub : hub - 1, i = r * COLS + c;
    check(!sim.map.solid[i], 'Turnstile: target already closed');
    const p = stand(sim, s, cellX(c), (r + 1) * TILE);
    step(sim, [idle, idle]);
    check(!sim.map.solid[i] && sim.map.solid[hub * COLS + mid], 'Turnstile: swap trapped occupant or removed hub');
    let escaped = false;
    for (let f = 0; f < 1.5 / DT; f++) {
      drive(sim, s, { mx: dir });
      clear(sim, p);
      if ((p.x - cellX(c)) * dir >= 2 * TILE && p.grounded && kindAt(sim.map, col(p.x), Math.round(feet(p) / TILE)) === K.SOLID) {
        escaped = true;
        break;
      }
    }
    check(escaped && sim.map.solid[i] && p.sinceFoeHit === Infinity && !sim.kills.length, `Turnstile ${s}: no safe escape or delayed closure`);
  }
}

for (const name of featured) {
  const map = all.find(m => m.name === name)!;
  const before = map.solid.slice();
  const results = draws.map(([seed], i) => playBattle(map, [baseStats(), baseStats()], seed, ['normal', 'normal'], i + 1));
  const ended = results.filter(b => b.records.length).length;
  check(ended >= 2, `${name}: too many bot timeouts (${ended}/${results.length} ended by KO)`);
  check(map.solid.every((v, i) => v === before[i]), `${name}: bot battle changed shared terrain`);
  console.log(`PASS ${name}: ${ended}/${results.length} bot battles ended by KO within 60 s`);
}
console.log('PASS PlayMaps: roster, glass exits, crumble, hatches, lift paths and phase escapes');
