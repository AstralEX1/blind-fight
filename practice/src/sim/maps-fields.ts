// Maps with field mechanics (research/17-map-variety.md): teleporter gates, black holes, wind gusts; plus the two
// Grasslands maps (Haystacks: loose bodies from sim/props.ts; Mushroom Hill: springs).
// Each layout is the LEFT half (16 columns); mirror() builds the right half. setFields registers the fields by map
// name (sim/fields.ts); worlds.ts puts the layouts into world pools. Every map stays reachable from A to B on static
// tiles alone (gates are shortcuts, not the only way), so the bot path search needs no change.
import { mirror } from './maps-kenney';
import { WIND, hgate, mirrorGate, setFields, vgate, well } from './fields';

type Layout = { name: string; rows: string[] };
function fresh(name: string, half: string[]): Layout {
  return { name, rows: mirror(half) };
}

// ---------- SWITCHWORKS: gates ----------

// Loopback (TowerFall screen wrap, Duck Game teleporters): walk off the side ledge on the left, come in on the right
// moving the same way; fall into the centre pit, drop from the sky onto the centre deck. Shots wrap too.
// The pit has a green phase bridge: it is open only every other 4 s.
export const LOOPBACK = fresh('Loopback', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '.....####.......',
  '................',
  '................',
  '#####.......####',
  '................',
  '................',
  '.......###......',
  '.......###......',
  '.A.....###......',
  '#############nnn',
  '#############...',
  '#############...',
]);
{
  const side = vgate(1, 6, 3, 0.2); // x = 48: the centre crosses it before the body touches the screen edge
  setFields('Loopback', {
    gates: [
      { a: side, b: mirrorGate(side) },
      // Pit gate at y = 640: a falling fighter crosses it before its feet reach the bottom edge (y 720).
      // Sky gate at y = 80: below the HUD chip; a fighter that comes out falls onto the centre deck.
      { a: hgate(13, 16, 6), b: hgate(13, 2, 6) },
    ],
  });
}

// Crossfire: a wall splits the arena. Each side has a low door and a high door at the wall; the low door opens at the
// foe's high door and the high door at the foe's low door. Walk or shoot through, or climb over the wall.
export const CROSSFIRE = fresh('Crossfire', [
  '................',
  '................',
  '................',
  '................',
  '...............#',
  '............##.#',
  '...............#',
  '...............#',
  '...........#####',
  '......###......#',
  '...............#',
  '...............#',
  '..####.........#',
  '...............#',
  '.A.............#',
  '################',
  '################',
  '################',
]);
{
  const low = vgate(14, 12, 3); // x = 580, rows 12-14: floor height
  const high = vgate(14, 5, 3); // x = 580, rows 5-7: deck height (floor stand height maps onto deck stand height)
  setFields('Crossfire', {
    gates: [
      { a: low, b: mirrorGate(high) },
      { a: mirrorGate(low), b: high },
    ],
  });
}

// ---------- ORBIT: black holes and a vertical wrap (low gravity) ----------

// Singularity (ROUNDS map packs "Black Hole" / SkyVault "Singularity Core"): one black hole in the middle pulls
// fighters and bends bullets; shots aimed straight across are swallowed, shots past it curve.
export const SINGULARITY = fresh('Singularity', [
  '................',
  '................',
  '................',
  '................',
  '.........####...',
  '................',
  '................',
  '..###...........',
  '................',
  '................',
  '................',
  '.........####...',
  '................',
  '................',
  '.A..............',
  '#######.......##',
  '#######.......##',
  '#######.........',
]);
setFields('Singularity', { wells: [well(16, 7.5)] });

// Binary: two black holes circle the centre deck (one turn per 10 s, always opposite). Jumping to the deck crosses
// their orbit: time it.
export const BINARY = fresh('Binary', [
  '................',
  '................',
  '................',
  '................',
  '...####.........',
  '................',
  '................',
  '................',
  '.............###',
  '................',
  '..######........',
  '................',
  '................',
  '................',
  '.A..............',
  '#######.........',
  '#######.........',
  '#######.........',
]);
setFields('Binary', {
  wells: [
    well(16, 8, { r: 240, period: 10, phase: -Math.PI / 2 }), // starts at the top
    well(16, 8, { r: 240, period: 10, phase: Math.PI / 2 }), // starts at the bottom
  ],
});

// Wormhole: the void loops. Fall through the bottom, drop out of the top (bullets too). One way only: in low gravity a
// jump from the centre block reaches the top gate, and a two-way gate turned every jump into a top-bottom-top loop
// (bot fights stalled, research/17 review). A jump into the top meets the normal top edge.
export const WORMHOLE = fresh('Wormhole', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '.............###',
  '................',
  '................',
  '....###.........',
  '................',
  '................',
  '..........###...',
  '................',
  '................',
  '.A..............',
  '#####...........',
  '#####...........',
  '#####...........',
]);
// Top gate at y = 80 (below the HUD chip), bottom gate at y = 640.
setFields('Wormhole', { gates: [{ a: hgate(5, 16, 22), b: hgate(5, 2, 22), oneWay: true }] });

// ---------- GRASSLANDS: one plain map of each kind, plus two first-world toys ----------

// Haystacks (Stick Fight's first maps have loose boxes everywhere): hay bales lie on the shelves and a stack stands in
// the middle. Push them, stand on them, knock them into the foe or off the edge.
export const HAYSTACKS = fresh('Haystacks', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...........oo...',
  '..........######',
  '................',
  '..o.............',
  '..#####.........',
  '............o..O',
  '.A.........oo..O',
  '################',
  '################',
  '################',
]);

// Mushroom Hill: a spring mushroom at each pit lip launches you ~11 rows up, past the high ledges. The centre is a pit.
// Every ledge is also reachable by normal jumps (3 rows or less), except the high ledges (spring or wall climb).
export const MUSHROOM_HILL = fresh('Mushroom Hill', [
  '................',
  '................',
  '................',
  '................',
  '.....####.......',
  '................',
  '................',
  '..............##',
  '................',
  '................',
  '..........###...',
  '................',
  '..####..........',
  '................',
  '.A..............',
  '#########^......',
  '##########......',
  '##########......',
]);

// ---------- FROST: wind gusts ----------

// Whiteout: gusts blow across an icy floor with two pits; the centre pillars give shelter.
export const WHITEOUT = fresh('Whiteout', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...........#####',
  '................',
  '................',
  '..#####.........',
  '................',
  '................',
  '..........##....',
  '..........##....',
  '.A........##....',
  '#######...######',
  '#######...######',
  '#######...######',
]);
setFields('Whiteout', { wind: WIND });

// Drift: small ice floes over the void; the gust pushes you from floe to floe (or off the map).
export const DRIFT = fresh('Drift', [
  '................',
  '................',
  '................',
  '................',
  '..............##',
  '................',
  '................',
  '..........###...',
  '................',
  '................',
  '...###..........',
  '................',
  '................',
  '........###.....',
  '.A..............',
  '####...........#',
  '####...........#',
  '................',
]);
setFields('Drift', { wind: WIND });

// ---------- JUNGLE: a vertical wrap through the canopy ----------

// Sinkhole: the floor has a hole in the middle; fall in and you drop out of the canopy above the opposite ledge.
// Soft ledges (jump up through, Down to drop).
export const SINKHOLE = fresh('Sinkhole', [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '...======.......',
  '................',
  '................',
  '..........======',
  '................',
  '...====.........',
  '................',
  '................',
  '.A......##......',
  '############....',
  '############....',
  '############....',
]);
// Two gates in the hole (left half and right half); each opens high above the opposite side's top ledge.
{
  const hole = hgate(12, 16, 4); // x 480-640, y 640
  const sky = hgate(23, 1, 4); // x 920-1080, above the right top ledge (cols 23-28)
  setFields('Sinkhole', {
    gates: [
      { a: hole, b: sky },
      { a: mirrorGate(hole), b: mirrorGate(sky) },
    ],
  });
}
