// Map checks for every world map (research/13): layout rules, mechanic rules, bot fights, determinism.
// Run: npx --yes tsx scripts/maps-check.ts   (filter: npx tsx scripts/maps-check.ts Glacier Forge)
import { Bot, BOT_PRESETS, jumpRows } from '../src/sim/bot';
import { COLS, DT, MECH, MOVE, ROWS, TILE, baseStats } from '../src/sim/constants';
import { K, MapData, kindSolid, mirrorKind } from '../src/sim/map';
import { WORLDS } from '../src/sim/worlds';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';

// ROUNDS / Stick Fight ports keep their original low gaps (crouch spots); the head room rule covers our own maps.
const PORTS = new Set(ROUNDS_MAPS.map((e) => e.map.name));
import { makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

const ARGV: string[] = (globalThis as unknown as { process?: { argv: string[] } }).process?.argv ?? [];
const ONLY = ARGV.slice(2).map((s) => s.toLowerCase());

/** Solidity grid for one phase state (0 red active, 1 green active); `broken` removes every crate. */
function solidGrid(m: MapData, phase: 0 | 1, broken = false): Uint8Array {
  const g = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < g.length; i++) {
    const k = m.kind[i];
    g[i] = kindSolid(k) || (k === K.PHASE_G && phase === 1) ? 1 : 0;
    if (k === K.PHASE_R && phase === 1) g[i] = 0;
    if (k === K.CRATE && broken) g[i] = 0;
  }
  return g;
}

function mk(m: MapData, g: Uint8Array) {
  const solid = (c: number, r: number) => (c < 0 || c >= COLS ? true : r < 0 ? false : r >= ROWS ? true : g[r * COLS + c] === 1);
  const kind = (c: number, r: number) => (c < 0 || c >= COLS || r < 0 || r >= ROWS ? K.EMPTY : m.kind[r * COLS + c]);
  /** Standing spots: empty, not spikes, and solid or soft below (r + 1 inside the grid). */
  const spots: [number, number][] = [];
  for (let r = 0; r < ROWS - 1; r++)
    for (let c = 0; c < COLS; c++)
      if (!solid(c, r) && kind(c, r) !== K.SPIKES && kind(c, r) !== K.SOFT && (solid(c, r + 1) || kind(c, r + 1) === K.SOFT)) spots.push([c, r]);
  return { solid, kind, spots };
}

/** Rough reachability from spawn A: jumps, drops, wall climbs, springs. */
function reachable(m: MapData, g: Uint8Array): { b: boolean; missed: number } {
  const { solid, kind, spots } = mk(m, g);
  const up0 = jumpRows(m);
  const reach0 = Math.round(5 / Math.sqrt(m.rules.gravity)); // columns crossed during an up-jump
  const key = (c: number, r: number) => r * COLS + c;
  const set = new Set(spots.map(([c, r]) => key(c, r)));
  const a = [Math.floor(m.spawns[0].x / TILE), Math.floor(m.spawns[0].y / TILE)];
  const b = [Math.floor(m.spawns[1].x / TILE), Math.floor(m.spawns[1].y / TILE)];
  const seen = new Set([key(a[0], a[1])]);
  const stack = [a];
  while (stack.length) {
    const [c, r] = stack.pop()!;
    const spring = kind(c, r + 1) === K.SPRING;
    const upMax = spring ? 9 : up0; // spring launch ~10 rows (MECH.spring)
    const reach = spring ? reach0 + 1 : reach0;
    const next: [number, number][] = [];
    for (const [c2, r2] of spots) {
      const up = r - r2;
      if (up > upMax) continue;
      if (Math.abs(c2 - c) <= reach + Math.max(0, -up)) next.push([c2, r2]);
    }
    for (const dc of [-1, 1]) {
      const wc = c + dc;
      if (wc < 0 || wc >= COLS || !solid(wc, r)) continue;
      let rr = r;
      while (rr >= 0 && solid(wc, rr)) rr--;
      if (rr >= 0 && set.has(key(wc, rr))) next.push([wc, rr]);
    }
    for (const [c2, r2] of next) if (!seen.has(key(c2, r2))) { seen.add(key(c2, r2)); stack.push([c2, r2]); }
  }
  return { b: seen.has(key(b[0], b[1])), missed: spots.length - seen.size };
}

const boxFree = (m: MapData, x: number, y: number, hh: number) => {
  for (let r = Math.floor((y - hh + 0.01) / TILE); r <= Math.floor((y + hh - 0.01) / TILE); r++)
    for (let c = Math.floor((x - MOVE.hw + 0.01) / TILE); c <= Math.floor((x + MOVE.hw - 0.01) / TILE); c++)
      if (r >= 0 && r < ROWS && c >= 0 && c < COLS && m.solid[r * COLS + c]) return false;
  return true;
};

const names = new Set<string>();
const all: MapData[] = [];
for (const w of WORLDS) {
  check(`world ${w.name}: >= 4 maps`, w.maps.length >= 4, `${w.maps.length} maps`);
  for (const m of w.maps) {
    check(`${m.name}: unique name`, !names.has(m.name.toLowerCase()));
    names.add(m.name.toLowerCase());
    if (ONLY.length && !ONLY.includes(m.name.toLowerCase())) continue;
    all.push(m);
    let sym = true;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (m.kind[r * COLS + c] !== mirrorKind(m.kind[r * COLS + COLS - 1 - c])) sym = false;
    check(`${m.name}: mirror-symmetric (cell kinds)`, sym);
    const g0 = solidGrid(m, 0);
    const { solid, kind } = mk(m, g0);
    const onGround = m.spawns.every((s) => {
      const c = Math.floor(s.x / TILE);
      const r = Math.floor(s.y / TILE) + 1;
      return solid(c, r) || kind(c, r) === K.SOFT;
    });
    check(`${m.name}: spawns stand on ground`, onGround);
    const hasPhase = m.kind.some((k) => k === K.PHASE_R || k === K.PHASE_G);
    for (const ph of hasPhase ? ([0, 1] as const) : ([0] as const)) {
      const g = solidGrid(m, ph);
      const s = mk(m, g);
      const tight = s.spots.filter(([c, r]) => r > 0 && s.solid(c, r - 1));
      const tag = hasPhase ? ` [${ph ? 'green' : 'red'} phase]` : '';
      if (!PORTS.has(m.name)) check(`${m.name}: head room >= 2 rows${tag}`, tight.length === 0, tight.slice(0, 4).map(([c, r]) => `(${c},${r})`).join(' '));
    }
    const reach = hasPhase ? [reachable(m, solidGrid(m, 0)), reachable(m, solidGrid(m, 1))] : [reachable(m, g0)];
    check(`${m.name}: B reachable from A`, reach.some((x) => x.b), reach.map((x) => `${x.missed} spots missed`).join(' / '));
    if (m.kind.some((k) => k === K.CRATE)) {
      check(`${m.name}: B reachable from A with every crate broken`, reachable(m, solidGrid(m, 0, true)).b);
    }
    // A spring launch (same apex in any gravity: MECH.spring * sqrt(g) against MOVE.gravity * g) must not carry the
    // head into the damaging top edge.
    const apex = (MECH.spring * MECH.spring) / (2 * MOVE.gravity);
    const highSprings: string[] = [];
    for (let i = 0; i < m.kind.length; i++) {
      if (m.kind[i] !== K.SPRING) continue;
      const r = Math.floor(i / COLS);
      if (r * TILE - apex - 2 * MOVE.hh <= 0) highSprings.push(`(${i % COLS},${r})`);
    }
    if (m.kind.some((k) => k === K.SPRING)) check(`${m.name}: spring launch stays below the top edge`, highSprings.length === 0, highSprings.join(' '));
    if (m.rules.lava) {
      const top = m.rules.lava.topRow;
      const safe = mk(m, g0).spots.filter(([, r]) => r + 1 <= top - 1);
      const left = safe.filter(([c]) => c < COLS / 2).length;
      check(`${m.name}: dry ground above the lava (row < ${top - 1})`, left >= 3, `${safe.length} safe spots`);
    }
  }
}

// Bot fights on every map: >= 5 of 6 end by a death within 60 s.
{
  const bad: string[] = [];
  const slow: string[] = [];
  let worst = 0;
  for (const m of all) {
    const w0 = makeWorld(m, [baseStats(), baseStats()]);
    for (const p of w0.players) if (!boxFree(m, p.x, p.y, MOVE.hh)) bad.push(`${m.name}#${p.id}`);
    let ended = 0;
    for (let s = 0; s < 6; s++) {
      const w = makeWorld(m, [baseStats(), baseStats()]);
      const bots = [new Bot(0, 900 + s * 2, BOT_PRESETS.normal), new Bot(1, 901 + s * 2, BOT_PRESETS.normal)];
      let i = 0;
      for (; i < 60 * 60 && w.players[0].alive && w.players[1].alive; i++) step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
      if (!(w.players[0].alive && w.players[1].alive)) ended++;
      worst = Math.max(worst, i / 60);
    }
    if (ended < 5) slow.push(`${m.name} ${ended}/6`);
  }
  check('every map: spawns fit the standing hitbox', bad.length === 0, bad.join(' '));
  check('every map: bot fights end by a death within 60 s', slow.length === 0, slow.length ? slow.join(', ') : `${all.length} maps, slowest ${worst.toFixed(1)} s`);
}

// Determinism: the same fight twice gives the same state, and the template map is not changed by a fight.
{
  const diff: string[] = [];
  for (const m of all) {
    const before = m.solid.join('');
    const run = () => {
      const w = makeWorld(m, [baseStats(), baseStats()]);
      const bots = [new Bot(0, 7, BOT_PRESETS.hard), new Bot(1, 8, BOT_PRESETS.hard)];
      for (let i = 0; i < 60 * 20; i++) step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
      const p = w.players;
      return `${p[0].x.toFixed(3)},${p[0].y.toFixed(3)},${p[0].hp},${p[1].x.toFixed(3)},${p[1].y.toFixed(3)},${p[1].hp},${w.map.solid.join('')},${w.crateHp.join('')},${w.lavaY},${w.bullets.length}`;
    };
    if (run() !== run()) diff.push(`${m.name} (replay)`);
    if (m.solid.join('') !== before) diff.push(`${m.name} (template changed)`);
  }
  check('every map: deterministic replay, template untouched', diff.length === 0, diff.join(', '));
}

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) throw new Error(`${failed} map checks failed`);
