// Tests for moving parts and hazards (research/16): loose crates, pushing, punching, stacking, platforms, crushers,
// conveyors, crumbling blocks, lasers, saws, spike balls, barrels, crate rain, determinism.
// Run: npx tsx scripts/props-test.ts
import { COLS, DT, ITEM, MOVE, PROP, TILE, WORLD_W, baseStats } from '../src/sim/constants';
import { K, MapRules, PropDef, parseMap, symProps } from '../src/sim/map';
import { GLASS_BRIDGE, TWIN_ROTORS } from '../src/sim/maps-props';
import { bfs } from '../src/sim/nav';
import { dangerAt } from '../src/sim/props';
import { IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
const EMPTY = '................................';
function map(bottom: string[], rules: Partial<MapRules> = {}, props: PropDef[] = []) {
  const rows = [...Array(18 - bottom.length).fill(EMPTY), ...bottom];
  return parseMap('t', rows, rules, props);
}
function run(w: World, frames: number, inp: Partial<PlayerInput> = {}, foe: Partial<PlayerInput> = {}): void {
  for (let i = 0; i < frames; i++) step(w, [{ ...IDLE_INPUT, ...inp }, { ...IDLE_INPUT, ...foe }]);
}
const W = () => [baseStats(), baseStats()] as [ReturnType<typeof baseStats>, ReturnType<typeof baseStats>];
const FLOOR = '#'.repeat(32);
const row = (s: Record<number, string>) => [...EMPTY].map((ch, i) => s[i] ?? ch).join('');

// Crate settles on the floor and stays put.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 8: 'o' }), EMPTY, EMPTY, FLOOR]), W());
  run(w, 120);
  const b = w.props.bodies[0];
  check('crate: falls and rests on the floor', Math.abs(b.y + b.hh - 17 * TILE) < 1.2 && Math.abs(b.vx) < 1 && Math.abs(b.vy) < 1, `bottom ${(b.y + b.hh).toFixed(1)}`);
}

// Walking into a crate pushes it; the walk is slower than a free run.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 6: 'o' }), FLOOR]), W());
  run(w, 30);
  const b = w.props.bodies[0];
  const x0 = b.x;
  w.players[0].x = 4 * TILE;
  run(w, 60, { mx: 1 });
  const p = w.players[0];
  check('crate: walking pushes it', b.x - x0 > 60, `moved ${(b.x - x0).toFixed(0)} px`);
  check('crate: push is slower than a run', Math.abs(p.vx) < 300, `vx ${p.vx.toFixed(0)}`);
  check('crate: fighter never ends inside the crate', Math.abs(p.x - b.x) >= 12 + b.hw - 0.6, `gap ${(Math.abs(p.x - b.x) - 12 - b.hw).toFixed(2)}`);
}

// A punch launches a crate far; a fast crate hurts a fighter.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 6: 'o' }), FLOOR]), W());
  run(w, 30);
  const b = w.props.bodies[0];
  w.players[0].x = b.x - b.hw - 12 - 10;
  w.players[1].x = b.x + 260;
  const hp0 = w.players[1].hp;
  const x0 = b.x;
  run(w, 2, { fire: true, aim: 0 });
  run(w, 50);
  check('crate: a punch launches it', b.x - x0 > 120 || !b.alive, `moved ${(b.x - x0).toFixed(0)} px`);
  check('crate: a flying crate hurts the foe', w.players[1].hp < hp0, `hp ${hp0} -> ${w.players[1].hp}`);
}

// Stack of 3 crates stays stacked; a fighter can stand on top.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 10: 'o' }), row({ 10: 'o' }), row({ 10: 'o' }), FLOOR]), W());
  run(w, 180);
  const ys = w.props.bodies.map((b) => b.y).sort((a, c) => a - c);
  check('stack: 3 crates rest on each other', Math.abs(ys[0] - 14.5 * TILE) < 2 && Math.abs(ys[2] - 16.5 * TILE) < 2, ys.map((y) => y.toFixed(1)).join(','));
  const p = w.players[0];
  p.x = 10.5 * TILE;
  p.y = 12 * TILE;
  run(w, 60);
  check('stack: fighter stands on the top crate', p.grounded && Math.abs(p.y + p.hh - 14 * TILE) < 2, `feet ${(p.y + p.hh).toFixed(1)}`);
}

// Moving platform carries a fighter standing on it.
{
  const pl: PropDef = { t: 'platform', c: 6, r: 12, w: 3, path: { dx: 10, dy: 0, period: 4 } };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [pl]), W());
  const p = w.players[0];
  p.x = 7.5 * TILE;
  p.y = 12 * TILE - p.hh - 2;
  run(w, 10);
  const x0 = p.x;
  run(w, 100);
  check('platform: carries the rider', p.x - x0 > 150 && p.grounded, `moved ${(p.x - x0).toFixed(0)} px, y ${(p.y + p.hh).toFixed(1)}`);
}

// Crusher squeezes a fighter against the floor: damage, and the fighter ends outside every solid.
{
  const cr: PropDef = { t: 'crusher', c: 8, r: 10, w: 3, h: 2, path: { dx: 0, dy: 5, period: 2 } };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [cr]), W());
  const p = w.players[0];
  p.x = 9.5 * TILE;
  const hp0 = p.hp;
  run(w, 90);
  const k = w.props.bodies[0];
  const inside = Math.abs(p.x - k.x) < 12 + k.hw - 0.5 && Math.abs(p.y - k.y) < p.hh + k.hh - 0.5;
  check('crusher: damages a trapped fighter', p.hp < hp0 || !p.alive, `hp ${hp0} -> ${p.hp}`);
  check('crusher: fighter is not left inside it', !inside);
}

// A side crusher drives a fighter into the screen edge: never left inside the crusher (review P1, Gauntlet).
{
  const cr: PropDef = { t: 'crusher', c: 6, r: 12, w: 2, h: 5, path: { dx: -6, dy: 0, period: 4 } };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [cr]), W());
  const p = w.players[0];
  p.x = 1.2 * TILE;
  let inside = 0;
  for (let i = 0; i < 240; i++) {
    step(w, [IDLE_INPUT, IDLE_INPUT]);
    const k = w.props.bodies[0];
    if (p.alive && Math.abs(p.x - k.x) < 12 + k.hw - 0.5 && Math.abs(p.y - k.y) < p.hh + k.hh - 0.5) inside++;
  }
  check('crusher at the screen edge: fighter never inside it', inside === 0, `${inside} ticks inside, alive ${p.alive}, hp ${p.hp}`);
}

// Conveyor carries a standing fighter.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), '>>>>>>>>>>>>>>>>################'], {}, []), W());
  const p = w.players[0];
  run(w, 10);
  const x0 = p.x;
  run(w, 60);
  check('conveyor: carries right', p.x - x0 > 120, `moved ${(p.x - x0).toFixed(0)} px`);
}

// Crumbling block: falls after a step, comes back later.
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 10: 'u' }), EMPTY, EMPTY, FLOOR]), W());
  const p = w.players[0];
  p.x = 10.5 * TILE;
  p.y = 14 * TILE - p.hh - 4;
  const i = 14 * 32 + 10;
  run(w, 20);
  const shaking = w.map.solid[i] === 1;
  run(w, 50);
  check('crumble: shakes then falls', shaking && w.map.solid[i] === 0, `solid ${w.map.solid[i]}`);
  p.x = 20 * TILE;
  run(w, Math.ceil(7 / DT));
  check('crumble: returns later', w.map.solid[i] === 1);
}

// Laser: hurts when on; a crate in front is cover.
{
  const lz: PropDef = { t: 'laser', c: 0, r: 16, dir: 'right', period: 2, on: 1 };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [lz]), W());
  const p = w.players[0];
  p.x = 10 * TILE;
  const hp0 = p.hp;
  run(w, 70);
  check('laser: hits when on', p.hp < hp0, `hp ${hp0} -> ${p.hp}`);
  const w2 = makeWorld(map([row({ 1: 'A', 5: 'o', 30: 'B' }), FLOOR], {}, [lz]), W());
  w2.players[0].x = 10 * TILE;
  const h2 = w2.players[0].hp;
  run(w2, 70);
  check('laser: a crate blocks the beam', w2.players[0].hp === h2, `hp ${h2} -> ${w2.players[0].hp}`);
}

// Saw and spike ball hurt and launch.
{
  const saw: PropDef = { t: 'saw', c: 10, r: 15.6 };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [saw]), W());
  const p = w.players[0];
  p.x = 7 * TILE;
  const hp0 = p.hp;
  run(w, 60, { mx: 1 });
  check('saw: hurts', p.hp < hp0, `hp ${hp0} -> ${p.hp}`);
  const ball: PropDef = { t: 'ball', c: 12, r: 10, len: 5.5, amp: 0.9, period: 2.4 };
  const w2 = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [ball]), W());
  w2.players[0].x = 12.5 * TILE;
  const h2 = w2.players[0].hp;
  run(w2, 160);
  check('ball: hurts', w2.players[0].hp < h2, `hp ${h2} -> ${w2.players[0].hp}`);
}

// Barrel: a punch lights it, the blast hurts and chains to the next barrel.
{
  const w = makeWorld(map([row({ 1: 'A', 8: 'e', 11: 'e', 30: 'B' }), FLOOR]), W());
  run(w, 20);
  const p = w.players[0];
  p.x = 8.5 * TILE - 15 - 12 - 10;
  const foe = w.players[1];
  foe.x = 13 * TILE;
  const hp0 = foe.hp;
  let blasts = 0;
  for (let i = 0; i < 2; i++) step(w, [{ ...IDLE_INPUT, fire: true, aim: 0 }, IDLE_INPUT]);
  for (let i = 0; i < 120; i++) blasts += step(w, [{ ...IDLE_INPUT, mx: -1 }, IDLE_INPUT]).filter((e) => e.t === 'explode').length;
  check('barrel: punch lights, chain of 2 blasts', blasts === 2, `blasts ${blasts}`);
  check('barrel: blast hurts the foe', foe.hp < hp0, `hp ${hp0} -> ${foe.hp}`);
}

// Crate rain and determinism with many bodies.
{
  const mk = () => makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], { rain: { delay: 0.5, interval: 0.4, barrel: 0.2 } }), W(), 7);
  const a = mk();
  const b = mk();
  const inp: PlayerInput = { ...IDLE_INPUT, mx: 1, fire: true, aim: 0 };
  for (let i = 0; i < 900; i++) {
    const x = { ...inp, jumpPressed: i % 50 === 0, jumpHeld: i % 50 < 10 };
    step(a, [x, IDLE_INPUT]);
    step(b, [x, IDLE_INPUT]);
  }
  check('rain: crates fall from the sky', a.props.bodies.length >= 8, `bodies ${a.props.bodies.length}`);
  const sig = (w: World) => JSON.stringify([w.players.map((p) => [p.x, p.y, p.hp]), w.props.bodies.map((x) => [x.id, x.x, x.y])]);
  check('determinism: two runs match', sig(a) === sig(b));
  const stuck = a.props.bodies.filter((x) => a.props.bodies.some((y) => y !== x && Math.abs(x.x - y.x) < x.hw + y.hw - 1 && Math.abs(x.y - y.y) < x.hh + y.hh - 1));
  check('rain: no bodies overlap', stuck.length === 0, `${stuck.length}`);
}

// A slab hit occurs at its wide face, not only at the pendulum centre.
{
  const slab: PropDef = { t: 'slab', c: 10, r: 8, len: 7, amp: 0.6, period: 5 };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [slab]), W());
  const p = w.players[0];
  p.x = 10.5 * TILE + 55;
  run(w, 1);
  check('slab: wide face damages and launches along the swing', p.hp < p.stats.maxHp && p.vx > 0 && p.vy < 0);
}

// Keep both fighters in contact to test cooldown independently of their knockback.
{
  const bar: PropDef = { t: 'bar', c: 10, r: 13, len: 7, speed: Math.PI / 2, angle: Math.PI / 2 };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [bar]), W());
  const pin = () => w.players.forEach((p, i) => { p.x = 10.5 * TILE + (i === 0 ? 12 : -12); p.y = 13.5 * TILE; p.vx = p.vy = 0; });
  pin();
  run(w, 1);
  const [a, b] = w.players;
  check('bar: both fighters take damage and launch away', a.hp < a.stats.maxHp && b.hp < b.stats.maxHp && a.vx > 0 && b.vx < 0);
  const hp = a.hp;
  for (let i = 0; i < 10; i++) { pin(); run(w, 1); }
  check('bar: repeat contact respects cooldown', hp < a.stats.maxHp && a.hp === hp);
  for (let i = 0; i < 31; i++) { pin(); run(w, 1); }
  check('bar: contact damages again after cooldown', a.hp < hp);
}

for (const armed of [true, false]) {
  const template = map([row({ 1: 'A', 30: 'B' }), row({ 7: 'G' }), FLOOR]);
  const w = makeWorld(template, W());
  const i = 16 * 32 + 7;
  const p = w.players[0];
  p.x = 7 * TILE - 50;
  p.y = 17 * TILE - p.hh;
  p.weapon = armed ? 'pistol' : null;
  const ev: SimEvent[] = [];
  for (let f = 0; f < 440; f++) ev.push(...step(w, [{ ...IDLE_INPUT, fire: f === 0, aim: 0.35 }, IDLE_INPUT]));
  const tiles = ev.filter((e): e is Extract<SimEvent, { t: 'tile' }> => e.t === 'tile' && e.c === 7 && e.r === 16);
  check(`glass: one ${armed ? 'bullet' : 'punch'} breaks it for the fight`,
    template.solid[i] === 1 && w.map.solid[i] === 0 && tiles.length === 1 && !tiles[0].solid && tiles[0].hp === 0 && tiles[0].k === K.GLASS);
}

{
  const m = parseMap(GLASS_BRIDGE.name, GLASS_BRIDGE.rows);
  for (let i = 0; i < m.kind.length; i++) if (m.kind[i] === K.GLASS) m.solid[i] = 0;
  const [a, b] = m.spawns.map(({ x, y }) => [Math.floor(x / TILE), Math.floor(y / TILE)]);
  check('glass: bots can route across the bridge with every pane gone', bfs(m, a[0], a[1], b[0], b[1]) !== null);
}

{
  const props = symProps([
    { t: 'slab', c: 10, r: 8, len: 7, amp: 0.6, period: 5 },
    { t: 'bar', c: 4, r: 10, len: 7, speed: Math.PI / 2, angle: Math.PI / 2 },
  ]);
  const layout = map([row({ 1: 'A', 30: 'B' }), row({ 7: 'G' }), FLOOR], {}, props);
  const replay = () => {
    const w = makeWorld(layout, W(), 38);
    const [a, b] = w.players;
    a.x = 7 * TILE - 50;
    a.y = 17 * TILE - a.hh;
    b.x = 21.5 * TILE;
    const timeline = [];
    let mirrored = true;
    let shattered = false;
    let slabHit = false;
    for (let f = 0; f < 180; f++) {
      const ev = step(w, [{ ...IDLE_INPUT, aim: 0.35, fire: f === 0, mx: f > 9 ? 1 : 0 }, IDLE_INPUT]);
      const [s0, s1] = w.props.slabs;
      const [b0, b1] = w.props.bars;
      mirrored &&= Math.abs(s0.x + s1.x - WORLD_W) < 1e-9 && s0.y === s1.y &&
        b0.x + b1.x === WORLD_W && Math.abs(b0.angle + b1.angle - Math.PI) < 1e-9;
      shattered ||= ev.some((e) => e.t === 'tile' && e.k === K.GLASS && !e.solid);
      slabHit ||= ev.some((e) => e.t === 'hazard' && e.src === 'slab');
      timeline.push([ev, a.x, a.y, b.x, b.y, s0.x, s0.y, b0.angle, w.map.solid[16 * COLS + 7]]);
    }
    return { timeline, mirrored, shattered, slabHit };
  };
  const a = replay(), b = replay();
  check('determinism: glass, slabs and bars replay tick for tick', a.shattered && a.slabHit && JSON.stringify(a) === JSON.stringify(b));
  check('hazards: paired trajectories stay mirrored', a.mirrored);
  const w = makeWorld(layout, W());
  check('bot: danger sees the slab and the bar, not the safe lane', dangerAt(w, 420, 620, 32) !== null &&
    dangerAt(w, 180, 530, 32) !== null && dangerAt(w, WORLD_W / 2, 620, 32) === null);
}

// The rotor deck has elevated routes and safe spawn bays.
{
  const m = parseMap(TWIN_ROTORS.name, TWIN_ROTORS.rows, TWIN_ROTORS.rules, TWIN_ROTORS.props);
  const w = makeWorld(m, W());
  const levels = new Set<number>();
  m.kind.forEach((k, i) => { if (Math.floor(i / COLS) < 15 && (k === K.SOFT || k === K.SOLID)) levels.add(Math.floor(i / COLS)); });
  run(w, 240);
  check('Twin Rotors: elevated routes, cover and safe mirrored spawn bays', levels.size >= 2 && m.bodies.length >= 2 &&
    w.props.bars.length === 2 && w.players.every(p => p.hp === p.stats.maxHp) && w.players[0].x + w.players[1].x === WORLD_W);
}

{
  const pl: PropDef = { t: 'platform', c: 6, r: 12, w: 3, path: { dx: 10, dy: 2, period: 4 } };
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), FLOOR], {}, [pl]), W());
  run(w, 30);
  const k = w.props.bodies[0];
  const gun = { id: 99, kind: 'pistol' as const, x: k.x, y: k.y - k.hh - ITEM.halfH, vy: 0, landed: true, expiresAt: 12 };
  w.guns.push(gun);
  run(w, 1);
  check('carry: a gun moves once with its moving platform', Math.abs(gun.x - k.x) < 1e-9 && gun.y === k.y - k.hh - ITEM.halfH);
}
{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), '>>>>>>>>>>>>>>>>################']), W());
  const p = w.players[0];
  run(w, 30);
  const gun = { id: 99, kind: 'pistol' as const, x: 9.5 * TILE, y: 17 * TILE - ITEM.halfH, vy: 0, landed: true, expiresAt: 12 };
  w.guns.push(gun);
  const [x, gx] = [p.x, gun.x];
  run(w, 1);
  check('carry: a conveyor moves an idle fighter every supported tick', p.grounded && Math.abs(p.x - x - PROP.belt * DT) < 1e-9, `dx ${(p.x - x).toFixed(3)}`);
  check('carry: a conveyor moves a lying gun once', Math.abs(gun.x - gx - PROP.belt * DT) < 1e-9, `dx ${(gun.x - gx).toFixed(3)}`);
}

for (const src of ['crush', 'box', 'blast'] as const) {
  const contact = (block: boolean) => {
    const cr: PropDef = { t: 'crusher', c: 8, r: 10, w: 3, h: 2, path: { dx: 0, dy: 5, period: 2 } };
    const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 7: src === 'blast' ? 'e' : 'o' }), FLOOR], {}, src === 'crush' ? [cr] : []), W());
    const p = w.players[0];
    if (src === 'crush') p.x = 9.5 * TILE;
    else if (src === 'blast') {
      w.props.bodies[0].fuse = DT / 2;
      p.x = w.props.bodies[0].x + TILE;
    } else {
      w.props.bodies[0].vx = 900;
      p.x = w.props.bodies[0].x + w.props.bodies[0].hw + MOVE.hw + 2;
      p.y = 17 * TILE - p.hh;
    }
    for (let f = 0; f < 90; f++) {
      const ev = step(w, [{ ...IDLE_INPUT, block: block && f === contactFrame }, IDLE_INPUT]);
      const hit = ev.find(e => e.t === 'hazard' && e.src === src);
      if (hit?.t === 'hazard') return { f, hit };
    }
  };
  let contactFrame = -1;
  const first = contact(false);
  contactFrame = first?.f ?? -1;
  const guarded = contact(true);
  check(`first-contact block: ${src}`, !!first && first.hit.dmg > 0 && guarded?.f === first.f && guarded.hit.blocked && guarded.hit.dmg === 0);
}

{
  const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 8: 'o', 9: 'o', 10: '#' }), FLOOR]), W());
  const [a, b] = w.props.bodies;
  b.x = 10 * TILE - b.hw;
  a.x = b.x - b.hw - a.hw;
  const p = w.players[0];
  p.x = a.x - a.hw - MOVE.hw - 0.3;
  p.y = 17 * TILE - p.hh;
  p.vx = 150;
  const initial = [p.x, a.x, b.x];
  run(w, 1, { mx: 0.4 });
  check('push: a rejected crate chain commits no movement', [p.x, a.x, b.x].every((x, i) => x === initial[i]));
}

{
  const make = () => {
    const w = makeWorld(map([row({ 1: 'A', 30: 'B' }), row({ 7: 'o', 8: 'o', 23: 'o', 24: 'o' }), FLOOR]), W());
    const [a, b, c, d] = w.props.bodies;
    a.vx = 600;
    d.vx = -600;
    return { w, pairs: [[a, d], [b, c]] };
  };
  const a = make(), b = make();
  let mirrored = true, isolated = true;
  for (let i = 0; i < 4; i++) {
    run(a.w, 1);
    run(b.w, 1);
    mirrored &&= a.pairs.every(([l, r]) => Math.abs(l.x + r.x - WORLD_W) < 1e-9 && l.vx === -r.vx);
    isolated &&= JSON.stringify(a.w.props) === JSON.stringify(b.w.props);
  }
  check('contacts: equal-height mirrored pairs stay mirrored', mirrored);
  check('contacts: interleaved worlds match tick for tick', isolated);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
