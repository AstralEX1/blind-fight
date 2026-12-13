// Tests for the field mechanics (research/17): teleporter gates, black holes, wind gusts.
// Each test puts a fighter or a bullet on a world map and drives it with fixed inputs.
// Run: npx tsx scripts/fields-test.ts
import { DT, GUN, MOVE, TILE, WORLD_W, baseStats } from '../src/sim/constants';
import { MapData } from '../src/sim/map';
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { FIELD, WIND, fieldsOf, hgate, setFields, windAt } from '../src/sim/fields';
import { WORLDS } from '../src/sim/worlds';
import { Bullet, IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
function mapNamed(name: string): MapData {
  for (const w of WORLDS) for (const m of w.maps) if (m.name === name) return m;
  throw new Error(`no map ${name}`);
}
function world(name: string): World {
  const w = makeWorld(mapNamed(name), [baseStats(), baseStats()]);
  w.guns = [];
  w.nextGunT = 1e9; // no gun drops during a test
  return w;
}
function run(w: World, frames: number, inp: Partial<PlayerInput> = {}): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < frames; i++) all.push(...step(w, [{ ...IDLE_INPUT, ...inp }, IDLE_INPUT]));
  return all;
}
function park(w: World): void {
  // Foe far away on its spawn, out of the way.
  const f = w.players[1];
  f.vx = f.vy = 0;
}
function bullet(w: World, x: number, y: number, vx: number, vy: number): Bullet {
  const b: Bullet = { id: w.nextBulletId++, kind: 'bullet', weapon: 'pistol', gravity: 0, owner: 1, x, y, vx, vy, bounces: 0, bounced: false, life: 3, damage: 1, knock: 0 };
  w.bullets.push(b);
  return b;
}

// ---- gates ----
// Loopback: walk left on the left ledge into the side gate, come out on the right ledge still moving left.
{
  const w = world('Loopback');
  park(w);
  const p = w.players[0];
  p.x = 3 * TILE;
  p.y = 9 * TILE - p.hh;
  /** Steps with input until the fighter goes through a gate (max 90 frames); returns the events. */
  const until = (inp: Partial<PlayerInput>) => {
    const ev: SimEvent[] = [];
    for (let i = 0; i < 90; i++) {
      const e = step(w, [{ ...IDLE_INPUT, ...inp }, IDLE_INPUT]);
      ev.push(...e);
      if (e.some((x) => x.t === 'gate' && x.who === 0)) break;
    }
    return ev;
  };
  const ev = until({ mx: -1 });
  check('gate: a fighter walking left through the side gate comes out on the right', ev.some((e) => e.t === 'gate') && p.x > WORLD_W - 2 * TILE, `x=${p.x.toFixed(0)}`);
  run(w, 10, { mx: -1 });
  check('gate: the fighter keeps moving left on the right ledge, no edge damage', p.vx < 0 && p.grounded && p.hp === p.stats.maxHp && !ev.some((e) => e.t === 'edge'), `vx=${p.vx.toFixed(0)} hp=${p.hp}`);
  // And back: walk right through the right gate.
  const ev2 = until({ mx: 1 });
  check('gate: walking back right through the same gate returns to the left ledge', ev2.some((e) => e.t === 'gate' && e.who === 0) && p.x < 2 * TILE, `x=${p.x.toFixed(0)}`);
}
// Loopback: a bullet fired left through the side gate comes out on the right, same speed.
{
  const w = world('Loopback');
  const b = bullet(w, 80, 8 * TILE, -GUN.bulletSpeed, 0);
  run(w, 3);
  check('gate: a bullet through the side gate wraps to the right side, speed kept', b.x > WORLD_W - 3 * TILE && Math.abs(b.vx + GUN.bulletSpeed) < 30, `x=${b.x.toFixed(0)} vx=${b.vx.toFixed(0)}`);
}
// Loopback: fall into the open pit (red phase: bridge off) and drop from the sky onto the centre deck.
{
  const w = world('Loopback');
  park(w);
  const p = w.players[0];
  p.x = 16 * TILE - 20;
  p.y = 14 * TILE;
  p.vy = 300;
  let hitTop = false;
  const ev: SimEvent[] = [];
  for (let i = 0; i < 120; i++) {
    ev.push(...step(w, [IDLE_INPUT, IDLE_INPUT]));
    if (p.y < 3 * TILE) hitTop = true;
  }
  check('gate: a fighter falling into the pit comes out of the sky gate', hitTop && ev.some((e) => e.t === 'gate' && e.who === 0));
  check('gate: ...and lands on the centre deck without damage', p.grounded && Math.abs(p.y + p.hh - 9 * TILE) < 2 && p.hp === p.stats.maxHp, `y=${p.y.toFixed(0)} hp=${p.hp}`);
}
// Crossfire: floor-level door at the wall leads to the foe's high deck; the deck door leads back to the floor.
{
  const w = world('Crossfire');
  park(w);
  const p = w.players[0];
  p.x = 12 * TILE;
  p.y = 15 * TILE - p.hh;
  const ev = run(w, 40, { mx: 1 });
  const onDeck = Math.abs(p.y + p.hh - 8 * TILE) < 2 && p.x > 17 * TILE;
  check('gate: Crossfire low door (moving right) comes out on the foe\'s high deck', ev.some((e) => e.t === 'gate') && onDeck, `x=${p.x.toFixed(0)} feet=${(p.y + p.hh).toFixed(0)}`);
  const ev2 = run(w, 40, { mx: -1 });
  check('gate: Crossfire high door (moving left) returns to the floor on the left', ev2.some((e) => e.t === 'gate') && Math.abs(p.y + p.hh - 15 * TILE) < 2 && p.x < 15 * TILE, `x=${p.x.toFixed(0)} feet=${(p.y + p.hh).toFixed(0)}`);
}
// Wormhole (one-way): fall through the bottom gate, drop out of the top gate onto a shelf; a jump into the top does not wrap.
{
  const w = world('Wormhole');
  park(w);
  const p = w.players[0];
  p.x = 11 * TILE + 20; // over the shelf at row 11 (cols 10-12)
  p.y = 14 * TILE;
  p.vy = 300;
  const ev = run(w, 100);
  check('gate: Wormhole: a fall through the bottom gate drops out of the top onto the shelf', ev.some((e) => e.t === 'gate' && e.who === 0) && p.grounded && Math.abs(p.y + p.hh - 11 * TILE) < 2 && p.hp === p.stats.maxHp, `feet=${(p.y + p.hh).toFixed(0)} hp=${p.hp}`);
  const w2 = world('Wormhole');
  park(w2);
  const q = w2.players[0];
  q.x = 11 * TILE + 20;
  q.y = 3 * TILE;
  q.vy = -500;
  const ev2 = run(w2, 10);
  check('gate: Wormhole: a jump up through the top gate does not wrap (one way)', !ev2.some((e) => e.t === 'gate') && q.y < 6 * TILE, `y=${q.y.toFixed(0)}`);
}
// Review finding 2: a gate 8 px from the top edge; one fast step moves the body past the edge and the centre past the
// gate. The gate must win (no edge damage, speed kept). Test copy of Wormhole with its top gate at the old y = 40.
{
  const m = { ...mapNamed('Wormhole'), name: 'GateEdgeTest' };
  setFields('GateEdgeTest', { gates: [{ a: hgate(5, 16, 22), b: hgate(5, 1, 22) }] });
  const w = makeWorld(m, [baseStats(), baseStats()]);
  w.guns = [];
  w.nextGunT = 1e9;
  const p = w.players[0];
  p.x = 640;
  p.y = 44;
  p.vy = -770;
  const ev = run(w, 1);
  check('gate: a gate near the top edge wraps a fast fighter before the edge hurts it', ev.some((e) => e.t === 'gate' && e.who === 0) && !ev.some((e) => e.t === 'edge') && p.hp === p.stats.maxHp && p.vy < 0, `hp=${p.hp} vy=${p.vy.toFixed(0)} y=${p.y.toFixed(0)}`);
}
// Review finding 1: on Loopback (seed 7) the first gun drop falls past the sky gate and lands; it is not lost.
{
  const w = makeWorld(mapNamed('Loopback'), [baseStats(), baseStats()], 7);
  let spawned = 0;
  for (let i = 0; i < 60 * 6; i++) spawned += step(w, [IDLE_INPUT, IDLE_INPUT]).filter((e) => e.t === 'gunSpawn').length;
  check('gate: Loopback gun drops land (none falls out through the sky gate)', spawned >= 1 && w.guns.length === spawned && w.guns.every((g) => g.landed), `spawned=${spawned} left=${w.guns.length}`);
}

// ---- black holes ----
// Singularity: a bullet fired past the hole curves toward it; a bullet aimed at the core is absorbed.
{
  const m = mapNamed('Singularity');
  const h = fieldsOf(m)!.wells[0];
  const w = world('Singularity');
  const past = bullet(w, h.x - 280, h.y - 90, GUN.bulletSpeed, 0); // row 5: open air above the hole
  const at = bullet(w, h.x - 250, h.y, GUN.bulletSpeed, 0);
  const ev = run(w, 14);
  const g = mapNamed('Singularity').rules.gravity * GUN.bulletGravity * 14 * DT; // what gravity alone adds
  check('black hole: a bullet passing above it is bent down toward it', past.vy > g + 300, `vy=${past.vy.toFixed(0)} (gravity alone ${g.toFixed(0)})`);
  check('black hole: a bullet aimed at the core is absorbed', !w.bullets.includes(at) && ev.some((e) => e.t === 'gate' && e.who === -3));
}
// Singularity: a fighter that touches the core takes damage once (edge cooldown) and is thrown out.
{
  const m = mapNamed('Singularity');
  const h = fieldsOf(m)!.wells[0];
  const w = world('Singularity');
  park(w);
  const p = w.players[0];
  p.x = h.x;
  p.y = h.y + 10;
  p.vx = p.vy = 0;
  const ev = run(w, 20);
  const hits = ev.filter((e) => e.t === 'hazard' && e.p === 0);
  check('black hole: core contact hurts once and launches the fighter away', hits.length === 1 && p.hp === p.stats.maxHp - FIELD.wellDamage && Math.hypot(p.x - h.x, p.y - h.y) > 120, `hits=${hits.length} hp=${p.hp} d=${Math.hypot(p.x - h.x, p.y - h.y).toFixed(0)}`);
}
// Singularity: a fighter hanging in the air near the hole is pulled toward it.
{
  const m = mapNamed('Singularity');
  const h = fieldsOf(m)!.wells[0];
  const w = world('Singularity');
  park(w);
  const p = w.players[0];
  p.x = h.x - 150;
  p.y = h.y;
  p.vx = p.vy = 0;
  run(w, 1);
  check('black hole: pull speeds a fighter toward the hole', p.vx > 5, `vx=${p.vx.toFixed(1)}`);
}
// Binary: the holes move along their orbit and stay opposite.
{
  const f = fieldsOf(mapNamed('Binary'))!;
  check('black hole: Binary has 2 orbiting holes', f.wells.length === 2 && f.wells.every((h) => !!h.orbit));
}

// ---- wind ----
{
  const t1 = WIND.calm + WIND.warn + 1; // middle of the first gust
  const t2 = t1 + WIND.calm + WIND.warn + WIND.gust; // middle of the second gust
  check('wind: first gust blows right, the next one left', windAt(WIND, t1).dir === 1 && windAt(WIND, t1).s === 1 && windAt(WIND, t2).dir === -1);
  check('wind: calm between gusts', windAt(WIND, 1).s === 0);
  const w = world('Whiteout');
  park(w);
  const p = w.players[0];
  p.x = 3 * TILE;
  p.y = 15 * TILE - p.hh;
  run(w, 30);
  const x0 = p.x;
  w.time = t1 - 0.5;
  run(w, 30);
  check('wind: a standing fighter is carried with the gust', p.x - x0 > WIND.ground * 0.5 * 0.8, `dx=${(p.x - x0).toFixed(1)}`);
  // Shelter: right behind the centre pillar (pillar at cols 20-21, gust blows left -> shelter on its left side).
  const w2 = world('Whiteout');
  park(w2);
  const q = w2.players[0];
  q.x = 19 * TILE + 20;
  q.y = 15 * TILE - q.hh;
  run(w2, 30);
  const qx = q.x;
  w2.time = t2 - 0.5;
  run(w2, 30);
  check('wind: a wall upwind shelters the fighter', Math.abs(q.x - qx) < 2, `dx=${(q.x - qx).toFixed(1)}`);
  const w3 = world('Whiteout');
  w3.time = t1 - 0.5;
  const b = bullet(w3, 100, 200, 600, 0);
  run(w3, 30);
  check('wind: a gust pushes bullets', b.vx > 600 + WIND.bullet * 0.3, `vx=${b.vx.toFixed(0)}`);
}

// ---- determinism and bots ----
{
  const names = ['Loopback', 'Crossfire', 'Singularity', 'Binary', 'Wormhole', 'Whiteout', 'Drift', 'Sinkhole'];
  const bad: string[] = [];
  for (const n of names) {
    const hash = () => {
      const w = makeWorld(mapNamed(n), [baseStats(), baseStats()], 5);
      const bots = [new Bot(0, 11, BOT_PRESETS.hard), new Bot(1, 12, BOT_PRESETS.hard)];
      let gates = 0;
      for (let i = 0; i < 60 * 25; i++) gates += step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]).filter((e) => e.t === 'gate').length;
      const s = w.players.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.hp},${p.alive}`).join('|') + `|${w.bullets.length}|${gates}`;
      return s;
    };
    const a = hash();
    const b = hash();
    if (a !== b) bad.push(n);
  }
  check('determinism: same fight twice gives the same state on every field map', bad.length === 0, bad.join(' '));
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
if (failed) (globalThis as unknown as { process: { exit(n: number): void } }).process.exit(1);
