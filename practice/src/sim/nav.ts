import { COLS, MOVE, ROWS, TILE } from './constants';
import { K, MapData, kindAt, lineOfSight, tileSolid } from './map';

// ---- navigation: BFS over standable tiles, used only when the foe is out of sight ----
/** Rows one jump climbs and columns it crosses, for the map's gravity (3 and 4 at normal gravity). */
export function jumpRows(m: MapData): number {
  return Math.floor((MOVE.jump * MOVE.jump) / (2 * MOVE.gravity * m.rules.gravity) / TILE);
}
function reachCols(m: MapData): number {
  return Math.round(4 / Math.sqrt(m.rules.gravity));
}
// A cell (c, r) is standable when it and the cell above are empty (64 px headroom), it has no spikes,
// and the cell below is solid or a soft platform.
export function standable(m: MapData, c: number, r: number): boolean {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
  if (kindAt(m, c, r) === K.SPIKES) return false;
  return !tileSolid(m, c, r) && !tileSolid(m, c, r - 1) && (tileSolid(m, c, r + 1) || kindAt(m, c, r + 1) === K.SOFT);
}
/** First standable cell at or below (c, r): where something falling in that column lands. */
export function landing(m: MapData, c: number, r: number): number {
  for (let y = Math.max(0, r); y < ROWS; y++) if (standable(m, c, y)) return y;
  return -1;
}
export const cellX = (c: number) => c * TILE + TILE / 2;
export const cellFeet = (r: number) => (r + 1) * TILE;
/** Rough reach test between two standable cells: jump up to 3 rows, fall any height, clear arc. */
function canReach(m: MapData, c0: number, r0: number, c1: number, r1: number): boolean {
  const dc = c1 - c0;
  const dr = r1 - r0;
  if (dr < -jumpRows(m) || Math.abs(dc) > reachCols(m)) return false;
  const apex = Math.min(r0, r1) - (dr < 0 ? 1 : 0);
  for (let r = apex - 1; r <= r0; r++) if (tileSolid(m, c0, r)) return false; // headroom over the take-off
  for (let r = apex - 1; r <= r1; r++) if (tileSolid(m, c1, r)) return false; // drop shaft over the landing
  const y = cellFeet(apex) - TILE / 2;
  return lineOfSight(m, cellX(c0), y, cellX(c1), y) && lineOfSight(m, cellX(c0), y - TILE * 0.6, cellX(c1), y - TILE * 0.6);
}
export function bfs(m: MapData, c0: number, r0: number, c1: number, r1: number): { c: number; r: number }[] | null {
  const key = (c: number, r: number) => r * COLS + c;
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  const q = [key(c0, r0)];
  prev[q[0]] = q[0];
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    const c = k % COLS;
    const r = (k - c) / COLS;
    if (c === c1 && r === r1) {
      const path: { c: number; r: number }[] = [];
      for (let x = k; ; x = prev[x]) { path.unshift({ c: x % COLS, r: Math.floor(x / COLS) }); if (prev[x] === x) break; }
      return path;
    }
    const up = jumpRows(m);
    const reach = reachCols(m);
    for (let dc = -reach; dc <= reach; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = new Set<number>();
      for (let dr = -up; dr <= 0; dr++) cand.add(r + dr);
      const low = landing(m, nc, r + 1);
      if (low >= 0) cand.add(low);
      for (const nr of cand) {
        if (!standable(m, nc, nr)) continue;
        const nk = key(nc, nr);
        if (prev[nk] !== -1 || !canReach(m, c, r, nc, nr)) continue;
        prev[nk] = k;
        q.push(nk);
      }
    }
  }
  return null;
}

// hopDistances costs ~18 ms (measured, Node 22) and runs inside step() at the first gun drop and after a crate
// breaks. On the PvP server that stalls every room's tick, so results are memoized on everything they read
// (gravity, start cell, solid and kind grids). Pure cache: same inputs, same output; callers only read the array.
const hopMemo = new Map<string, Int16Array>();
function hopKey(m: MapData, c0: number, r0: number): string {
  return `${m.rules.gravity}|${c0}|${r0}|${String.fromCharCode(...m.solid)}|${String.fromCharCode(...m.kind)}`;
}

/** Distance (in jump hops) from cell (c0, r0) to every cell it can reach; -1 = unreachable. Index = r * COLS + c. */
export function hopDistances(m: MapData, c0: number, r0: number): Int16Array {
  const key = hopKey(m, c0, r0);
  const hit = hopMemo.get(key);
  if (hit) return hit;
  const out = hopDistancesRaw(m, c0, r0);
  if (hopMemo.size >= 256) hopMemo.delete(hopMemo.keys().next().value!);
  hopMemo.set(key, out);
  return out;
}

function hopDistancesRaw(m: MapData, c0: number, r0: number): Int16Array {
  const dist = new Int16Array(COLS * ROWS).fill(-1);
  const q = [r0 * COLS + c0];
  dist[q[0]] = 0;
  const up = jumpRows(m);
  const reach = Math.max(1, Math.round(4 / Math.sqrt(m.rules.gravity)));
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    const c = k % COLS;
    const r = (k - c) / COLS;
    for (let dc = -reach; dc <= reach; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = new Set<number>();
      for (let dr = -up; dr <= 0; dr++) cand.add(r + dr);
      const low = landing(m, nc, r + 1);
      if (low >= 0) cand.add(low);
      for (const nr of cand) {
        if (!standable(m, nc, nr)) continue;
        const nk = nr * COLS + nc;
        if (dist[nk] !== -1 || !canReach(m, c, r, nc, nr)) continue;
        dist[nk] = dist[k] + 1;
        q.push(nk);
      }
    }
  }
  return dist;
}
