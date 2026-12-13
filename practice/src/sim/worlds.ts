import { MapData, MapRules, PropDef, parseMap } from './map';
import { KENNEY_MAPS, mirror } from './maps-kenney';
import { ROUNDS_MAPS } from './maps-rounds';
import * as MP from './maps-props';
import * as MF from './maps-fields';

// Worlds (research/13-biomes-level-design.md): a match walks through worlds like Stick Fight's level series.
// Each world has its own look (theme), one new mechanic and a pool of maps. Inside a world every fight is on a
// random map of its pool; after each round the match moves on to a random world of the next tier.
// Map legend (sim): '#' solid, 'i' ice, '=' soft platform, 'c' crate, 'r'/'n' red/green phase block,
// '^' spring, 'x' spikes, 'A'/'B' spawns. Render-only decoration: 'p' plant, 'f' fence, 'v' vine, 'g' gem.

/** Visual theme of a world; render/kenney.ts maps it to tiles, background and effects. */
export type ThemeId = 'grass' | 'jungle' | 'frost' | 'canyon' | 'steel' | 'lava' | 'space' | 'factory' | 'castle' | 'sky';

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

type Layout = { name: string; rows: string[]; props?: PropDef[]; rules?: Partial<MapRules> };

// ---------- new maps (left half; mirror() builds the right half) ----------

// Both hatches open onto the same corridor. One jump clears the deck from below.
const TRAPDOOR_DERBY = fresh('Trapdoor Derby', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '............p...',
  '...........#####',
  '....p...........',
  '..####......v...',
  '...v........v...',
  '...A............',
  '#######====#####',
  '####............',
  '####............',
  '################',
  '################',
  '################',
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

// Open-edge arenas: sparse platforms over the void. Fighters can leave any screen edge and fall out.
const RIMFALL = { ...fresh('Rimfall', [
  '................',
  '................',
  '................',
  '................',
  '.......###......',
  '................',
  '...####.........',
  '................',
  '........####....',
  '................',
  '................',
  '........########',
  '..A.............',
  '..######........',
  '................',
  '................',
  '................',
  '................',
]), rules: { fallOut: true } };

const SKYCUT = { ...fresh('Skycut', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '..........###...',
  '................',
  '...####.........',
  '................',
  '........########',
  '................',
  '..A.............',
  '..######........',
  '................',
  '................',
  '................',
  '................',
  '................',
]), rules: { fallOut: true } };

// The fixed cap catches drops above the green divider. Leave two rows clear above the hub and below the divider.
const TURNSTILE = fresh('Turnstile', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...............#',
  '...............n',
  '...###.........n',
  '..........rrrrr#',
  '...............n',
  '......###......n',
  '................',
  '...A............',
  '################',
  '################',
  '################',
]);

const WORLD_DATA: { id: string; name: string; tier: number; theme: ThemeId; line: string; rules: Partial<MapRules>; maps: Layout[] }[] = [
  {
    id: 'grass', name: 'GRASSLANDS', tier: 1, theme: 'grass',
    line: 'Jump, climb walls, shoot. Screen edges hurt.',
    rules: {},
    // research/17: one plain map of each kind (Valley, Bridge, Woods 2, Towers ~ Meadow; Castle ~ Church), plus loose
    // hay bales (Haystacks) and spring mushrooms (Mushroom Hill).
    maps: [reuse('Meadow'), reuse('Church'), MF.HAYSTACKS, MF.MUSHROOM_HILL],
  },
  {
    id: 'jungle', name: 'TWILIGHT JUNGLE', tier: 2, theme: 'jungle',
    line: 'Wooden ledges: jump up through them, press Down to drop.',
    rules: {},
    // research/17: Fortress, Treehouse ~ Canopy / Lianas (removed); Sinkhole adds a gate wrap through the canopy.
    maps: [reuse('Canopy', softThin), TRAPDOOR_DERBY, LIANAS, MF.SINKHOLE],
  },
  {
    id: 'frost', name: 'FROST', tier: 2, theme: 'frost',
    line: 'Ice: you slide. Wind gusts push you around.',
    rules: {},
    // research/17: Isles, Glacier ~ Snow (floes), Pillars plain (removed); Whiteout and Drift have wind gusts.
    maps: [...['Hollow', 'Snow', 'Crystals'].map((n) => reuse(n, iceTops)), { name: MF.WHITEOUT.name, rows: iceTops(MF.WHITEOUT.rows) }, { name: MF.DRIFT.name, rows: iceTops(MF.DRIFT.rows) }],
  },
  {
    // Was CANYON (static crates). research/16: crates are now loose bodies.
    id: 'canyon', name: 'DESERT DEPOT', tier: 2, theme: 'canyon',
    line: 'Crates move: walk to push, punch to launch. Fast crates hurt.',
    rules: {},
    maps: [MP.DEPOT, MP.SANDBRIDGE, MP.STACKS, MP.DYNAMITE, QUARRY],
  },
  {
    id: 'factory', name: 'FACTORY', tier: 3, theme: 'factory',
    line: 'Conveyors carry you. Lasers blink red, then fire.',
    rules: {},
    maps: [MP.ASSEMBLY, MP.HIGH_FIVE, MP.LASER_HALL, MP.PRESS, MP.TWIN_ROTORS],
  },
  {
    id: 'skyfall', name: 'SKYFALL', tier: 3, theme: 'sky',
    line: 'Crates fall from the sky. Shaking blocks drop.',
    rules: {},
    maps: [MP.HAILSTORM, MP.FOOTPRINTS, MP.POWDER, MP.COLLAPSE, MP.BOOKENDS, RIMFALL, SKYCUT],
  },
  {
    id: 'castle', name: 'CASTLE KEEP', tier: 4, theme: 'castle',
    line: 'Spike balls swing, saws cut, walls crush.',
    rules: {},
    maps: [MP.PENDULUM, MP.SAWMILL, MP.DRAWBRIDGE, MP.GAUNTLET, MP.CHAIN_SWEEP],
  },
  {
    id: 'switch', name: 'SWITCHWORKS', tier: 3, theme: 'steel',
    line: 'Red and green blocks swap every 4 s. Gates link far walls.',
    rules: { phasePeriod: 4 }, // not in sources: chosen
    // research/17: Circuit ~ Pistons (removed); Loopback and Crossfire have teleporter gates.
    maps: [TURNSTILE, PISTONS, RELAY, MF.LOOPBACK, MF.CROSSFIRE],
  },
  {
    id: 'volcano', name: 'VOLCANO', tier: 4, theme: 'lava',
    line: 'The lava rises. Get high. Spikes hurt.',
    rules: { lava: { delay: 8, speed: 16, topRow: 11 } }, // not in sources: chosen (lava stops ~20 s into a fight)
    maps: [reuse('Pit'), reuse('Castle 2'), CALDERA, FORGE],
  },
  {
    id: 'orbit', name: 'ORBIT', tier: 4, theme: 'space',
    line: 'Low gravity. Black holes pull you and bend bullets.',
    rules: { gravity: 0.5 }, // not in sources: chosen (Bopl Battle space maps have low gravity)
    // research/17: Moons, Satellites ~ Station (removed); black holes and a vertical wrap.
    maps: [reuse('Balance'), STATION, MF.SINGULARITY, MF.BINARY, MF.WORMHOLE],
  },
];

export const WORLDS: WorldDef[] = WORLD_DATA.map((w) => ({
  id: w.id, name: w.name, tier: w.tier, theme: w.theme, line: w.line, rules: w.rules,
  maps: w.maps.map((l) => parseMap(l.name, l.rows, { ...w.rules, ...l.rules }, l.props)),
}));

/** World of a map (by map name). */
export function worldOfMap(name: string): WorldDef | undefined {
  return WORLDS.find((w) => w.maps.some((m) => m.name === name));
}

/**
 * Next world after a round (deterministic for a given rng): a random unvisited world of the next higher tier;
 * after the top tier, the lowest tier with unvisited worlds; when every world was visited, any world except the
 * current one.
 */
export function nextWorld(current: WorldDef | null, visited: Set<string>, rnd: () => number, pool: WorldDef[] = WORLDS): WorldDef {
  const open = pool.filter((w) => !visited.has(w.id));
  let cand: WorldDef[];
  // Progression: each round climbs one tier (a new mechanic every round); after the top tier, the lowest tier
  // that still has unvisited worlds.
  const up = open.filter((w) => w.tier > (current?.tier ?? 0));
  if (up.length) {
    const tier = Math.min(...up.map((w) => w.tier));
    cand = up.filter((w) => w.tier === tier);
  } else if (open.length) {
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

/** Fresh openings for solo kits. Decisions use their own streams, independent
 * of map picks and drops. A replay of the same practice seed stays identical. */
export function practiceBotSeed(seed: number, battle: number, seat: 0 | 1): number {
  return subSeed(seed, 21 + seat, battle);
}

/**
 * Map of a world: the first battle in a world plays its first map (it teaches the world's idea); later battles
 * a random map, not the same as `last` when the pool has more than one.
 */
export function pickMap(world: WorldDef, last: MapData | null, rnd: () => number): MapData {
  if (!last || !world.maps.some((m) => m.name === last.name)) {
    rnd();
    return world.maps[0];
  }
  const pool = world.maps.length > 1 ? world.maps.filter((m) => m.name !== last?.name) : world.maps;
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}