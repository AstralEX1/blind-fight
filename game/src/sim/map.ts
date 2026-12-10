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

export interface MapData {
  name: string;
  solid: Uint8Array; // COLS * ROWS
  spawns: [{ x: number; y: number }, { x: number; y: number }];
}

export function parseMap(name: string, rows: string[]): MapData {
  const solid = new Uint8Array(COLS * ROWS);
  const spawns: { x: number; y: number }[] = [];
  for (let r = 0; r < ROWS; r++) {
    // Rows with a wrong width are normalised: cut or padded with '.'.
    const line = (rows[r] ?? '').slice(0, COLS).padEnd(COLS, '.');
    for (let c = 0; c < COLS; c++) {
      const ch = line[c];
      if (ch === '#') solid[r * COLS + c] = 1;
      if (ch === 'A') spawns[0] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
      if (ch === 'B') spawns[1] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
    }
  }
  if (!spawns[0] || !spawns[1]) throw new Error(`map ${name}: spawns A and B are required`);
  return { name, solid, spawns: [spawns[0], spawns[1]] };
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
