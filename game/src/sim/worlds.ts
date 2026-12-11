import { MapData, MapRules, parseMap } from './map';
import { KENNEY_MAPS, mirror } from './maps-kenney';
import { ROUNDS_MAPS } from './maps-rounds';

// Worlds (research/13-biomes-level-design.md): a match walks through worlds like Stick Fight's level series.
// Each world has its own look (theme), one new mechanic and a pool of maps. Inside a world every fight is on a
// random map of its pool; after each round the match moves on to a random world of the next tier.
// Map legend (sim): '#' solid, 'i' ice, '=' soft platform, 'c' crate, 'r'/'n' red/green phase block,
// '^' spring, 'x' spikes, 'A'/'B' spawns. Render-only decoration: 'p' plant, 'f' fence, 'v' vine, 'g' gem.

/** Visual theme of a world; render/kenney.ts maps it to tiles, background and effects. */
export type ThemeId = 'grass' | 'jungle' | 'frost' | 'canyon' | 'steel' | 'lava' | 'space';

export interface WorldDef {
  id: string;
  name: string;
  /** 1 = always first; higher tiers come later. */
  tier: number;
  theme: ThemeId;
  /** One line for the world banner: what is new here. */
  line: string;
  rules: Partial<MapRules>;
  maps: MapData[];
}

const SOLIDISH = new Set(['#', 'i', 'c', 'r', 'n', '^']);

/** Thin floating platforms ('#' with no solid cell above or below) become soft platforms. */
function softThin(rows: string[]): string[] {
  const at = (c: number, r: number) => (r >= 0 && r < rows.length ? rows[r][c] : '.');
  return rows.map((row, r) =>
    [...row].map((ch, c) => (ch === '#' && !SOLIDISH.has(at(c, r - 1)) && !SOLIDISH.has(at(c, r + 1)) && r < rows.length - 1 ? '=' : ch)).join(''),
  );
}

/** Every top surface ('#' with an open cell above) becomes ice. */
function iceTops(rows: string[]): string[] {
  return rows.map((row, r) => [...row].map((ch, c) => (ch === '#' && (r === 0 || !SOLIDISH.has(rows[r - 1][c])) ? 'i' : ch)).join(''));
}

/** Sets single cells: [col, row, char]. Use symmetric pairs on full-width maps. */
function put(rows: string[], cells: [number, number, string][]): string[] {
  const out = rows.map((r) => [...r]);
  for (const [c, r, ch] of cells) out[r][c] = ch;
  return out.map((r) => r.join(''));
}

/** Both halves of a full-width (32 column) map: [c, r, ch] and its mirror [31 - c, r, ch]. */
function sym(cells: [number, number, string][]): [number, number, string][] {
  return cells.flatMap(([c, r, ch]) => [[c, r, ch], [31 - c, r, ch]] as [number, number, string][]);
}

const byName = new Map<string, MapData>();
for (const e of KENNEY_MAPS) byName.set(e.map.name, e.map);
for (const e of ROUNDS_MAPS) byName.set(e.map.name, e.map);
function base(name: string): MapData {
  const m = byName.get(name);
  if (!m) throw new Error(`worlds: no map ${name}`);
  return m;
}
/** An existing layout, optionally transformed, with the world's rules applied by makeWorlds. */
function reuse(name: string, fn: (rows: string[]) => string[] = (r) => r): { name: string; rows: string[] } {
  return { name, rows: fn(base(name).rows) };
}
function fresh(name: string, half: string[]): { name: string; rows: string[] } {
  return { name, rows: mirror(half) };
}

type Layout = { name: string; rows: string[] };

// ---------- new maps (left half; mirror() builds the right half) ----------

// Jungle: stacked soft platforms over a centre pit (jump up through them, Down to drop).
const TREEHOUSE = fresh('Treehouse', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '..........p.....',
  '.........=======',
  '.........v......',
  '................',
  '..=====.........',
  '...v............',
  '................',
  '.......=====....',
  '........v.......',
  '.A..p...........',
  '#####.......====',
  '#####...........',
  '#####...........',
]);

// Jungle: a solid trunk on each side with soft branches; a soft rope bridge over the middle.
const LIANAS = fresh('Lianas', [
  '................',
  '................',
  '................',
  '................',
  '......p.........',
  '...=====........',
  '....v...........',
  '....v.....======',
  '................',
  '........##......',
  '..====..##......',
  '........##......',
  '........##==....',
  '................',
  '.A..p...........',
  '######.....=====',
  '######..........',
  '######..........',
]);

// Frost: long icy floor that ends at two pits; a high icy bridge.
const GLACIER = fresh('Glacier', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '..........######',
  '................',
  '................',
  '..####..........',
  '..####..........',
  '................',
  '.......####.....',
  '................',
  '.A..............',
  '######....######',
  '######....######',
  '######....######',
].map((r, i) => (i === 6 || i === 9 || i === 12 || i === 15 ? r.replace(/#/g, 'i') : r)));

// Canyon: the centre floor is a crate bridge over a pit (shoot it away); crate cover on the floor.
const MESA = fresh('Mesa', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '............####',
  '................',
  '................',
  '....####........',
  '...c.........c..',
  '.A.c.........c..',
  '########....cccc',
  '########........',
  '########........',
]);

// Canyon: crate columns split the floor; break through or climb over.
const QUARRY = fresh('Quarry', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '.............###',
  '................',
  '................',
  '........####....',
  '................',
  '................',
  '..####......c...',
  '............c...',
  '.A..........c...',
  '#####...########',
  '#####...########',
  '#####...########',
]);

// Switchworks: red and green platforms swap every few seconds; a spring pillar over each pit.
const CIRCUIT = fresh('Circuit', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...........nnnnn',
  '................',
  '................',
  '...rrrr.........',
  '................',
  '................',
  '........nnnn....',
  '................',
  '.A..............',
  '#####...^...####',
  '#####...#.......',
  '#####...#.......',
]);

// Switchworks: the centre floor is red (it vanishes in the green phase); springs next to it.
const PISTONS = fresh('Pistons', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '......####......',
  '................',
  '................',
  '..rrr.....nnnnnn',
  '................',
  '................',
  '.....nnn........',
  '................',
  '.A..............',
  '########rrrr^###',
  '########....####',
  '########....####',
]);

// Switchworks: phase walls are cover that blinks; springs lift you to the high ledges.
const RELAY = fresh('Relay', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '............####',
  '................',
  '................',
  '..####..........',
  '................',
  '..........n.....',
  '..........n.....',
  '.......r..n.....',
  '.A.....r..n.....',
  '#####^##########',
  '################',
  '################',
]);

// Volcano: lava rises to the middle; spikes guard the centre floor; the high bridge stays dry.
const CALDERA = fresh('Caldera', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '.........#######',
  '................',
  '................',
  '...#####........',
  '................',
  '................',
  '.........###....',
  '................',
  '.A..............',
  '######...xx#####',
  '######..########',
  '################',
]);

// Volcano: no centre floor; climb the stepping stones before the lava comes up.
const FORGE = fresh('Forge', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '............####',
  '................',
  '................',
  '.###.....###....',
  '.###............',
  '................',
  '......###.......',
  '................',
  '.A..............',
  '#####xx.........',
  '#######.........',
  '#######.........',
]);

// Orbit (low gravity): small moons, no floor in the middle.
const MOONS = fresh('Moons', [
  '................',
  '................',
  '................',
  '..............##',
  '................',
  '................',
  '......###.......',
  '......###.......',
  '................',
  '................',
  '................',
  '..####.....###..',
  '..####..........',
  '................',
  '.A..............',
  '####............',
  '####............',
  '................',
]);

// Orbit: satellites at many heights around a wide centre deck.
const SATELLITES = fresh('Satellites', [
  '................',
  '................',
  '................',
  '................',
  '....##..........',
  '................',
  '................',
  '..........####..',
  '................',
  '................',
  '.....#..........',
  '................',
  '................',
  '..........######',
  '.A..............',
  '###.............',
  '###.............',
  '................',
]);

// Orbit: a station with a high deck and docking arms.
const STATION = fresh('Station', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '...........#####',
  '................',
  '................',
  '................',
  '...#####........',
  '................',
  '................',
  '................',
  '...........##...',
  '.A..............',
  '#######.........',
  '#######.........',
  '#######.........',
]);

// ---------- existing maps adapted to a mechanic ----------

// Steps: a two-high crate stack in the centre and a crate bridge over each pit.
const STEPS_C = reuse('Steps', (r) => put(r, sym([[13, 14, 'c'], [13, 13, 'c'], [8, 15, 'c'], [9, 15, 'c']])));
// Arch: two-high crate stacks (a standing fighter is 1.6 tiles tall) on the floor shelves.
const ARCH_C = reuse('Arch', (r) => put(r, sym([[3, 14, 'c'], [3, 13, 'c'], [14, 14, 'c'], [14, 13, 'c']])));
// Pyramid: crates on the top of the pyramid and on the side shelves.
const PYRAMID_C = reuse('Pyramid', (r) => put(r, sym([[13, 11, 'c'], [7, 10, 'c']])));
// Rooms: the centre pillar and the centre block are phase blocks.
const ROOMS_P = reuse('Rooms', (r) =>
  put(r, [
    ...sym([[15, 4, 'r'], [15, 5, 'r'], [15, 6, 'r'], [15, 7, 'r'], [14, 13, 'n'], [15, 13, 'n'], [14, 14, 'n'], [15, 14, 'n']]),
  ]),
);

const WORLD_DATA: { id: string; name: string; tier: number; theme: ThemeId; line: string; rules: Partial<MapRules>; maps: Layout[] }[] = [
  {
    id: 'grass', name: 'GRASSLANDS', tier: 1, theme: 'grass',
    line: 'Jump, climb walls, shoot. Screen edges hurt.',
    rules: {},
    maps: ['Meadow', 'Towers', 'Valley', 'Bridge', 'Castle', 'Woods 2', 'Church'].map((n) => reuse(n)),
  },
  {
    id: 'jungle', name: 'TWILIGHT JUNGLE', tier: 2, theme: 'jungle',
    line: 'Wooden ledges: jump up through them, press Down to drop.',
    rules: {},
    maps: [reuse('Canopy', softThin), reuse('Ladder', softThin), reuse('Fortress', softThin), TREEHOUSE, LIANAS],
  },
  {
    id: 'frost', name: 'FROST', tier: 2, theme: 'frost',
    line: 'Ice: you slide. Stop early.',
    rules: {},
    maps: [...['Isles', 'Pillars', 'Hollow', 'Snow', 'Crystals'].map((n) => reuse(n, iceTops)), GLACIER],
  },
  {
    id: 'canyon', name: 'CANYON', tier: 2, theme: 'canyon',
    line: 'Crates: cover that breaks after 2 hits.',
    rules: {},
    maps: [STEPS_C, ARCH_C, PYRAMID_C, MESA, QUARRY],
  },
  {
    id: 'switch', name: 'SWITCHWORKS', tier: 3, theme: 'steel',
    line: 'Red and green blocks swap every 4 s. Springs launch you.',
    rules: { phasePeriod: 4 }, // not in sources: chosen
    maps: [ROOMS_P, CIRCUIT, PISTONS, RELAY],
  },
  {
    id: 'volcano', name: 'VOLCANO', tier: 3, theme: 'lava',
    line: 'The lava rises. Get high. Spikes hurt.',
    rules: { lava: { delay: 8, speed: 16, topRow: 11 } }, // not in sources: chosen (lava stops ~20 s into a fight)
    maps: [reuse('Pit'), reuse('Castle 2'), CALDERA, FORGE],
  },
  {
    id: 'orbit', name: 'ORBIT', tier: 3, theme: 'space',
    line: 'Low gravity: you jump higher, bullets fly farther.',
    rules: { gravity: 0.5 }, // not in sources: chosen (Bopl Battle space maps have low gravity)
    maps: [reuse('Balance'), MOONS, SATELLITES, STATION],
  },
];

export const WORLDS: WorldDef[] = WORLD_DATA.map((w) => ({
  id: w.id, name: w.name, tier: w.tier, theme: w.theme, line: w.line, rules: w.rules,
  maps: w.maps.map((l) => parseMap(l.name, l.rows, w.rules)),
}));

/** World of a map (by map name). */
export function worldOfMap(name: string): WorldDef | undefined {
  return WORLDS.find((w) => w.maps.some((m) => m.name === name));
}

/**
 * Next world after a round (deterministic for a given rng): a random unvisited world of the lowest tier that
 * still has unvisited worlds; when every world was visited, any world except the current one.
 */
export function nextWorld(current: WorldDef | null, visited: Set<string>, rnd: () => number, pool: WorldDef[] = WORLDS): WorldDef {
  const open = pool.filter((w) => !visited.has(w.id));
  let cand: WorldDef[];
  if (open.length) {
    const tier = Math.min(...open.map((w) => w.tier));
    cand = open.filter((w) => w.tier === tier);
  } else {
    cand = pool.filter((w) => w.id !== current?.id);
    if (!cand.length) cand = pool;
  }
  return cand[Math.floor(rnd() * cand.length) % cand.length];
}

/**
 * Seed of one draw stream derived from the match seed: worlds use (seed, 1, round), maps use (seed, 2, fight).
 * Pure, so a replay or a reconnecting client gets the same world and map order from the match seed alone, and
 * the order does not depend on how many numbers other streams used.
 */
export function subSeed(seed: number, stream: number, n: number): number {
  let h = (seed ^ Math.imul(stream, 0x9e3779b1) ^ Math.imul(n + 1, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Random map of a world, not the same as `last` when the pool has more than one. */
export function pickMap(world: WorldDef, last: MapData | null, rnd: () => number): MapData {
  const pool = world.maps.length > 1 ? world.maps.filter((m) => m.name !== last?.name) : world.maps;
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}
