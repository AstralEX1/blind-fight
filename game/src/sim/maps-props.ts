// Moving-part maps (research/16): DESERT DEPOT, FACTORY, SKYFALL, CASTLE KEEP.
// Every map is a left half (16 columns); mirror() builds the right half, symProps() mirrors the props.
// A prop on the centre line (c = 15.5) is listed once. Each world teaches its idea on its first map and adds one
// twist per map after it. Not in sources: chosen (layouts, paths, periods; checked by maps-check and bot fights).
//
// Legend: # solid, = soft, < > conveyor, u crumbling block, o crate, O big crate (2x2), l long crate run, e barrel,
// A / B spawn. Props: platform, crusher, laser, saw, ball (sim/map.ts PropDef).
import { MapRules, PropDef, symProps } from './map';
import { mirror } from './maps-kenney';

export interface PropLayout { name: string; rows: string[]; props?: PropDef[]; rules?: Partial<MapRules> }

function half(name: string, rows: string[], props: PropDef[] = [], centre: PropDef[] = [], rules?: Partial<MapRules>): PropLayout {
  if (rows.length !== 18 || rows.some((r) => r.length !== 16)) throw new Error(`maps-props: ${name} must be 18 rows of 16`);
  return { name, rows: mirror(rows), props: [...symProps(props), ...centre], rules };
}

const E = '................';
const F = '################';

// ---------------------------------------------------------------- DESERT DEPOT: crates move

/** Teach: a crate tower to push over, single crates to kick, a long crate on the high bar. */
export const DEPOT = half('Depot', [
  E, E, E, E, E, E, E, E,
  '..........ll....',
  '..........######',
  E, E,
  '...####..o......',
  '.........o......',
  '.A.....o.o......',
  F, F, F,
]);

/** Twist: long crates lie over the pits as lids; kick one away and the pit opens. */
export const SANDBRIDGE = half('Sandbridge', [
  E, E, E, E, E, E, E,
  '..........######',
  '....oo..........',
  '....ooo.........',
  '...#####........',
  E, E,
  '..............OO',
  '.A....llll....OO',
  '#######..#######',
  '#######..#######',
  '#######..#######',
]);

/** Twist: tall towers of big crates; push the top one onto the foe. */
export const STACKS = half('Stacks', [
  E, E, E, E, E, E, E, E, E,
  '..............##',
  '......o.........',
  '.....OO....oo...',
  '.....OO...####..',
  '..OO.......o....',
  '.AOO.......o....',
  F, F, F,
]);

/** Twist: explosive barrels. A punch or a shot lights the fuse; barrels chain. */
export const DYNAMITE = half('Dynamite', [
  E, E, E, E, E, E, E, E,
  '...........e....',
  '..........######',
  E,
  '....e...........',
  '...#####........',
  '............o...',
  '.A......e...oe..',
  F, F, F,
]);

// ---------------------------------------------------------------- FACTORY: the floor moves

/** Teach: conveyors carry fighters and crates outward into the side pits. */
export const ASSEMBLY = half('Assembly', [
  E, E, E, E, E, E, E, E, E,
  '.............###',
  E,
  '..........o.....',
  '.........>>>>...',
  E,
  '.A..........o...',
  '###....<<<<<<<<<',
  '###....#########',
  '###....#########',
]);

/** Board from either flank. The diagonal lifts leave room to run underneath at their lowest point. */
export const HIGH_FIVE = half('High Five', [
  E, E, E, E, E, E, E, E,
  '..###...........',
  E, E, E, E, E,
  '...A............',
  F, F, F,
], [
  { t: 'platform', c: 5, r: 12.6, w: 4, path: { dx: 6, dy: -4, period: 6 } },
]);

/** Twist: lasers sweep each floor; crates are cover. */
export const LASER_HALL = half('Laser Hall', [
  E, E, E, E, E, E, E, E,
  '..........o.....',
  '......##########',
  E,
  '...o............',
  '##########......',
  E,
  '.A.....o....o...',
  F, F, F,
], [
  { t: 'laser', c: 0, r: 14, dir: 'right', period: 4.5, on: 1.1 },
  { t: 'laser', c: 0, r: 11, dir: 'right', period: 4.5, on: 1.1, offset: 2.25 },
  { t: 'laser', c: 11, r: 0, dir: 'down', period: 3.5, on: 0.9, path: { dx: 3, dy: 0, period: 7 } },
]);

/** Twist: crushers stamp the floor; conveyors feed you under them. */
export const PRESS = half('Press', [
  E, E, E, E, E, E, E, E, E,
  '.............###',
  E, E,
  '.........###....',
  E,
  '.A..............',
  '########<<<<<<##',
  F, F,
], [
  { t: 'crusher', c: 5, r: 1, w: 3, h: 2, path: { dx: 0, dy: 12, period: 3.2 } },
]);

// ---------------------------------------------------------------- SKYFALL: everything falls

/** Teach: crates rain from the sky; the floor has open sides. */
export const HAILSTORM = half('Hailstorm', [
  E, E, E, E, E, E, E, E, E,
  '...........#####',
  E, E,
  '...####.........',
  E,
  '...A............',
  '..##############',
  '..##############',
  '..##############',
], [], [], { rain: { delay: 3, interval: 1.4, barrel: 0 } });

/** Stairs over a clear courtyard. The central steps fall far enough to threaten the lower lane. */
export const FOOTPRINTS = half('Footprints', [
  E, E, E, E, E, E, E, E,
  '.............uuu',
  E,
  '.........uuu....',
  E,
  '.....uuu........',
  E,
  '..A.............',
  F, F, F,
]);

/** A single raised deck. Each end is one pane deep, with a clear run to the void after a breach. */
export const BOOKENDS = half('Bookends', [
  E, E, E, E, E, E, E, E, E, E, E,
  '.G..............',
  '.G....A.........',
  '.###############',
  '....####........',
  E, E, E,
], [], [], { fallOut: true });

/** Twist: barrels fall with the crates. */
export const POWDER = half('Powder', [
  E, E, E, E, E, E, E, E, E,
  '............####',
  E, E,
  '....#####.......',
  E,
  '.A..............',
  '##############..',
  '##############..',
  '##############..',
], [], [], { rain: { delay: 3, interval: 1.5, barrel: 0.3 } });

/** Test: crumbling floor, crate rain and a moving platform at once. */
export const COLLAPSE = half('Collapse', [
  E, E, E, E, E, E, E, E, E,
  '...........#####',
  E, E,
  '...uuuu.........',
  E,
  '.A..............',
  '####uuuuuuuuuuuu',
  '####............',
  '####............',
], [
  { t: 'platform', c: 2, r: 6, w: 3, path: { dx: 5, dy: 0, period: 6 } },
], [], { rain: { delay: 6, interval: 2.2, barrel: 0.2 } });

// ---------------------------------------------------------------- CASTLE KEEP: the castle fights back

/** Teach: one spike ball swings over the centre bridge. */
export const PENDULUM = half('Pendulum', [
  E, E, E, E, E, E, E, E, E,
  '..........######',
  E, E,
  '....####........',
  E,
  '.A..............',
  F, F, F,
], [], [
  { t: 'ball', c: 15.5, r: 1, len: 6.6, amp: 1.0, period: 3.2 },
]);

/** Twist: saws run on floor rails and circle the upper shelves. */
export const SAWMILL = half('Sawmill', [
  E, E, E, E, E, E, E, E, E,
  '............####',
  E, E,
  '.....#####......',
  E,
  '.A..............',
  '##############..',
  '##############..',
  '##############..',
], [
  { t: 'saw', c: 4, r: 14.7, path: { dx: 7, dy: 0, period: 5 } },
  { t: 'saw', c: 9, r: 6.5, orbit: { rad: 2, period: 4 } },
]);

/** Twist: the bridge crumbles over the void while spike balls swing across it. */
export const DRAWBRIDGE = half('Drawbridge', [
  E, E, E, E, E, E, E, E, E,
  '..####..........',
  E,
  '.A..............',
  '#######uuuuuuuuu',
  '#######.........',
  '#######.........',
  '#######.........',
  '#######.........',
  '#######.........',
], [
  { t: 'ball', c: 11, r: 2, len: 7.6, amp: 0.75, period: 2.8 },
]);

/** Test: walls close in from both sides and push you toward the swinging ball. */
export const GAUNTLET = half('Gauntlet', [
  E, E, E, E, E, E, E, E, E,
  '.........###....',
  E, E,
  '............####',
  E,
  '...A............',
  F, F, F,
], [
  { t: 'crusher', c: 0, r: 10, w: 2, h: 5, path: { dx: 6, dy: 0, period: 7 } },
], [
  { t: 'ball', c: 15.5, r: 2, len: 7.6, amp: 0.9, period: 3 },
]);

/** Belt lanes feed the rotors; side steps lead to an overhead bypass. */
export const TWIN_ROTORS = half('Twin Rotors', [
  E, E, E, E, E, E,
  '...o............',
  '...=====........',
  '.............===',
  E, E,
  '..#####.........',
  E, E,
  '...A.o..........',
  '..#####>>>>>>###', // not in sources: chosen (side steps, overhead route and inward belt)
  '..##############',
  E,
], [
  { t: 'bar', c: 10, r: 10.75, len: 7, speed: Math.PI / 2, angle: Math.PI / 2 }, // not in sources: chosen (constant 90°/s; starts vertical)
]);

/** Mirrored slabs on chains: wait for the low sweep to rise, or jump past it. */
export const CHAIN_SWEEP = half('Chain Sweep', [
  E, E, E, E, E, E, E, E, E, E, E, E, E, E,
  '..A.............',
  F, F, F,
], [
  { t: 'slab', c: 9, r: 4.5, len: 9.5, amp: 0.5, period: 5, phase: 0.75 }, // not in sources: chosen (starts raised and outward)
]);

/** Glass spans two pits. The stone centre island leaves two jumpable gaps even with all the glass gone. */
export const GLASS_BRIDGE = half('Glass Bridge', [
  E, E, E, E, E, E, E, E, E, E, E,
  '......A.........',
  '############GGG#',
  '############...#',
  '############....',
  '##########......',
  '##########......',
  '##########......',
]);
