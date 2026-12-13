import { COLS, ROWS, TILE } from './constants';

// One arena for the visual prototype. '#' = solid tile, '.' = empty.
// 'A' / 'B' = spawn points (empty tiles). The top row is open sky.
const ARENA_1 = [
  '................................',
  '#..............................#',
  '#..............................#',
  '#..............................#',
  '#..............................#',
  '#...######............######...#',
  '#..............................#',
  '#..............................#',
  '#...........########...........#',
  '#..............................#',
  '#..............................#',
  '#.######..................######.#',
  '#..............................#',
  '#..............................#',
  '#.......A.......##.......B.....#',
  '####..........######..........####',
  '################################',
  '################################',
];

/** Cell kinds (MapData.kind). Solid-type kinds block players and bullets; SOFT and SPIKES do not. */
export const K = {
  EMPTY: 0,
  SOLID: 1,
  ICE: 2, // solid, low grip
  SOFT: 3, // one-way platform: pass up through it, Down drops through, bullets pass
  CRATE: 4, // solid, breaks after CRATE_HP bullet hits
  PHASE_R: 5, // solid while the red set is active
  PHASE_G: 6, // solid while the green set is active
  SPRING: 7, // solid, launches up on landing
  SPIKES: 8, // not solid, hurts on touch
  BELT_L: 9, // solid conveyor, carries what stands on it to the left
  BELT_R: 10, // solid conveyor, carries to the right
  CRUMBLE: 11, // solid; shakes when stood on, falls, comes back later
  GLASS: 12, // solid until one bullet or punch breaks it
} as const;

/** Mirror partner of a cell kind (conveyors flip direction). */
export function mirrorKind(k: number): number {
  return k === K.BELT_L ? K.BELT_R : k === K.BELT_R ? K.BELT_L : k;
}

// ---- moving parts and hazards (research/16). Coordinates are in tiles; sim/props.ts turns them into bodies. ----

/** Smooth ping-pong between the start and start + (dx, dy) tiles; one full cycle takes `period` s. */
export interface Path { dx: number; dy: number; period: number; phase?: number }
/** Circle around the start point: radius in tiles, dir +1 / -1. */
export interface Orbit { rad: number; period: number; phase?: number; dir?: 1 | -1 }

/** Loose bodies placed by map letters: o crate, O big crate (2x2), l long crate (run), e barrel. */
export interface BodyDef { kind: 'crate' | 'big' | 'long' | 'barrel'; c: number; r: number; w: number; h: number }

export type PropDef =
  /** Kinematic platform: top-left cell (c, r), w tiles wide, h tiles high (default 0.5). */
  | { t: 'platform'; c: number; r: number; w: number; h?: number; path: Path }
  /** Kinematic block that hurts what it squeezes against a solid. */
  | { t: 'crusher'; c: number; r: number; w: number; h: number; path: Path }
  /** Laser emitter in cell (c, r): beam toward `dir`; on for `on` s at the end of every `period` s cycle. */
  | { t: 'laser'; c: number; r: number; dir: 'left' | 'right' | 'up' | 'down'; period: number; on: number; offset?: number; path?: Path }
  /** Saw blade centred on cell (c, r) (fractions allowed), radius in px. */
  | { t: 'saw'; c: number; r: number; radius?: number; path?: Path; orbit?: Orbit }
  /** Spike ball on a chain: anchor at cell centre (c, r), chain len tiles, swing amp rad. */
  | { t: 'ball'; c: number; r: number; len: number; amp: number; period: number; phase?: number; radius?: number }
  /** Spiked slab on a chain: the same swing coordinates as a spike ball. */
  | { t: 'slab'; c: number; r: number; len: number; amp: number; period: number; phase?: number }
  /** Sweeper: pivot at cell centre, full length in tiles, angle in rad, signed speed in rad/s. */
  | { t: 'bar'; c: number; r: number; len: number; speed: number; angle: number };

/** Mirror of a prop around the vertical centre line of the 32-column grid. */
export function mirrorProp(p: PropDef): PropDef {
  const mp = (path?: Path): Path | undefined => (path ? { ...path, dx: -path.dx } : undefined);
  switch (p.t) {
    case 'platform':
    case 'crusher':
      return { ...p, c: COLS - p.c - p.w, path: mp(p.path)! };
    case 'laser':
      return { ...p, c: COLS - 1 - p.c, dir: p.dir === 'left' ? 'right' : p.dir === 'right' ? 'left' : p.dir, path: mp(p.path) };
    case 'saw':
      return { ...p, c: COLS - 1 - p.c, path: mp(p.path), orbit: p.orbit ? { ...p.orbit, dir: (-(p.orbit.dir ?? 1)) as 1 | -1, phase: 0.5 - (p.orbit.phase ?? 0) } : undefined };
    case 'ball':
    case 'slab':
      return { ...p, c: COLS - 1 - p.c, amp: -p.amp };
    case 'bar':
      return { ...p, c: COLS - 1 - p.c, angle: Math.PI - p.angle, speed: -p.speed };
  }
}

/** A prop and its mirror image (a full-width map written as a left half). */
export function symProps(props: PropDef[]): PropDef[] {
  return props.flatMap((p) => [p, mirrorProp(p)]);
}

/** ASCII legend. Any other character is empty for the sim (the renderer may draw it as decoration). */
const CHAR_KIND: Record<string, number> = {
  '#': K.SOLID, i: K.ICE, '=': K.SOFT, c: K.CRATE, r: K.PHASE_R, n: K.PHASE_G, '^': K.SPRING, x: K.SPIKES,
  '<': K.BELT_L, '>': K.BELT_R, u: K.CRUMBLE, G: K.GLASS,
};

/** Per-map rules (set from the map's world). */
export interface MapRules {
  /** Gravity multiplier for players and bullets (1 = normal). */
  gravity: number;
  /** Seconds between red/green phase swaps. */
  phasePeriod: number;
  /** Rising lava: starts after `delay` s of fight, rises `speed` px/s, stops at the top of row `topRow`. */
  lava: null | { delay: number; speed: number; topRow: number };
  /** Crate rain: after `delay` s a crate drops from the sky every `interval` s; `barrel` = share of barrels. */
  rain: null | { delay: number; interval: number; barrel: number };
  /** Fighters leave the arena and fall out instead of bouncing off screen edges. */
  fallOut: boolean;
}

export const DEFAULT_RULES: MapRules = { gravity: 1, phasePeriod: 4, lava: null, rain: null, fallOut: false };

export interface MapData {
  name: string;
  /** Current solidity (players + bullets). The template's array is the initial state; makeWorld clones it per fight. */
  solid: Uint8Array; // COLS * ROWS
  /** Cell kinds (K.*), never changes during a fight. */
  kind: Uint8Array; // COLS * ROWS
  spawns: [{ x: number; y: number }, { x: number; y: number }];
  /** Normalised ASCII rows (COLS wide). The renderer reads decoration characters from here. */
  rows: string[];
  rules: MapRules;
  /** Loose bodies from the map letters (o O l e). */
  bodies: BodyDef[];
  /** Moving parts and hazards. */
  props: PropDef[];
}

/** Initial solidity of a cell kind (phase red starts active). */
export function kindSolid(k: number): boolean {
  return k === K.SOLID || k === K.ICE || k === K.CRATE || k === K.PHASE_R || k === K.SPRING || k === K.BELT_L || k === K.BELT_R || k === K.CRUMBLE || k === K.GLASS;
}

/** Groups body letters into bodies: 'O' 2x2 blocks, 'l' horizontal runs (2-4), 'o' and 'e' single cells. */
function parseBodies(lines: string[]): BodyDef[] {
  const out: BodyDef[] = [];
  const used = new Set<number>();
  const at = (c: number, r: number) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? lines[r][c] : '.');
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const ch = at(c, r);
      if (used.has(r * COLS + c)) continue;
      if (ch === 'o') out.push({ kind: 'crate', c, r, w: 1, h: 1 });
      else if (ch === 'e') out.push({ kind: 'barrel', c, r, w: 1, h: 1 });
      else if (ch === 'O' && at(c + 1, r) === 'O' && at(c, r + 1) === 'O' && at(c + 1, r + 1) === 'O') {
        out.push({ kind: 'big', c, r, w: 2, h: 2 });
        for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]]) used.add((r + dr) * COLS + c + dc);
      } else if (ch === 'l') {
        let w = 1;
        while (w < 4 && at(c + w, r) === 'l') w++;
        for (let k = 0; k < w; k++) used.add(r * COLS + c + k);
        out.push(w === 1 ? { kind: 'crate', c, r, w: 1, h: 1 } : { kind: 'long', c, r, w, h: 1 });
      }
    }
  }
  return out;
}

export function parseMap(name: string, rows: string[], rules: Partial<MapRules> = {}, props: PropDef[] = []): MapData {
  const solid = new Uint8Array(COLS * ROWS);
  const kind = new Uint8Array(COLS * ROWS);
  const spawns: { x: number; y: number }[] = [];
  const lines: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    // Rows with a wrong width are normalised: cut or padded with '.'.
    const line = (rows[r] ?? '').slice(0, COLS).padEnd(COLS, '.');
    lines.push(line);
    for (let c = 0; c < COLS; c++) {
      const ch = line[c];
      const k = CHAR_KIND[ch] ?? K.EMPTY;
      kind[r * COLS + c] = k;
      if (kindSolid(k)) solid[r * COLS + c] = 1;
      if (ch === 'A') spawns[0] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
      if (ch === 'B') spawns[1] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
    }
  }
  if (!spawns[0] || !spawns[1]) throw new Error(`map ${name}: spawns A and B are required`);
  return { name, solid, kind, spawns: [spawns[0], spawns[1]], rows: lines, rules: { ...DEFAULT_RULES, ...rules }, bodies: parseBodies(lines), props };
}

/** Same layout with other rules (a map reused in another world). */
export function withRules(m: MapData, rules: Partial<MapRules>): MapData {
  return { ...m, solid: m.solid.slice(), rules: { ...m.rules, ...rules } };
}

/** Per-fight copy: own `solid` array (crates break, phase blocks switch); kinds, rows and rules are shared read-only. */
export function cloneMap(m: MapData): MapData {
  return { ...m, solid: m.solid.slice() };
}

export function kindAt(map: MapData, c: number, r: number): number {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return K.EMPTY;
  return map.kind[r * COLS + c];
}

export const MAPS: MapData[] = [parseMap('Arena', fixWidths(ARENA_1))];

/** Keeps the ASCII art readable: rows longer than COLS are trimmed symmetrically. */
function fixWidths(rows: string[]): string[] {
  return rows.map((row) => {
    if (row.length <= COLS) return row.padEnd(COLS, '.');
    const extra = row.length - COLS;
    const left = Math.floor(extra / 2);
    return row.slice(left, left + COLS);
  });
}

export function solidAt(map: MapData, px: number, py: number): boolean {
  const c = Math.floor(px / TILE);
  const r = Math.floor(py / TILE);
  if (c < 0 || c >= COLS) return true; // side walls beyond the grid
  if (r < 0) return false; // open sky
  if (r >= ROWS) return true;
  return map.solid[r * COLS + c] === 1;
}

export function tileSolid(map: MapData, c: number, r: number): boolean {
  if (c < 0 || c >= COLS) return true;
  if (r < 0) return false;
  if (r >= ROWS) return true;
  return map.solid[r * COLS + c] === 1;
}

/** Line-of-sight test by stepping along the segment. */
export function lineOfSight(map: MapData, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.ceil(len / 10);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (solidAt(map, x0 + dx * t, y0 + dy * t)) return false;
  }
  return true;
}