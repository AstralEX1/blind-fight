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
} as const;

/** ASCII legend. Any other character is empty for the sim (the renderer may draw it as decoration). */
const CHAR_KIND: Record<string, number> = {
  '#': K.SOLID, i: K.ICE, '=': K.SOFT, c: K.CRATE, r: K.PHASE_R, n: K.PHASE_G, '^': K.SPRING, x: K.SPIKES,
};

/** Per-map rules (set from the map's world). */
export interface MapRules {
  /** Gravity multiplier for players and bullets (1 = normal). */
  gravity: number;
  /** Seconds between red/green phase swaps. */
  phasePeriod: number;
  /** Rising lava: starts after `delay` s of fight, rises `speed` px/s, stops at the top of row `topRow`. */
  lava: null | { delay: number; speed: number; topRow: number };
}

export const DEFAULT_RULES: MapRules = { gravity: 1, phasePeriod: 4, lava: null };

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
}

/** Initial solidity of a cell kind (phase red starts active). */
export function kindSolid(k: number): boolean {
  return k === K.SOLID || k === K.ICE || k === K.CRATE || k === K.PHASE_R || k === K.SPRING;
}

export function parseMap(name: string, rows: string[], rules: Partial<MapRules> = {}): MapData {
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
  return { name, solid, kind, spawns: [spawns[0], spawns[1]], rows: lines, rules: { ...DEFAULT_RULES, ...rules } };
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
