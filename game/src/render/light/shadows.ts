import { COLS, ROWS, TILE, WORLD_H, WORLD_W } from '../../sim/constants';
import { K, MapData } from '../../sim/map';

// ROUNDS point-light shadows (research/14b section 1): every solid block throws a long soft shadow away from one fixed
// light near the top. Baked once per map into a canvas that is MULTIPLIED over the backdrop (under the tiles), so
// overlaps do not stack (the canvas uses 'darken') and the result is a flat two-level mask like the original.

export type Rect = [number, number, number, number]; // x, y, w, h (world units)

/** Shadow length from a block (world px); the baked gradient reaches white at SHADOW_LEN + 60 from the block centre. */
export const SHADOW_LEN = 520;

/**
 * Does cell i cast a baked shadow? Every currently solid cell (solid, ice, belts, crates, crumble blocks while they
 * stand, any new breakable kind) except the phase blocks (they swap every few seconds) and springs (small pads).
 * Reads the live `solid` array, so a fallen crumble block or a broken crate stops casting after a rebake.
 */
export function castsShadow(map: MapData, i: number): boolean {
  if (!map.solid[i]) return false;
  const k = map.kind[i];
  return k !== K.PHASE_R && k !== K.PHASE_G && k !== K.SPRING;
}

/** Writes the casting mask of `map` into `out` (COLS * ROWS); returns true when it differs from what `out` held. */
export function castMask(map: MapData, out: Uint8Array): boolean {
  let changed = false;
  for (let i = 0; i < COLS * ROWS; i++) {
    const v = castsShadow(map, i) ? 1 : 0;
    if (out[i] !== v) { out[i] = v; changed = true; }
  }
  return changed;
}

/** Shadow-casting cells merged into rectangles (rows first, then equal runs stacked). */
export function solidRects(map: MapData): Rect[] {
  const runs: { c0: number; c1: number; r0: number; r1: number }[] = [];
  const open: Map<number, { c0: number; c1: number; r0: number; r1: number }> = new Map();
  for (let r = 0; r < ROWS; r++) {
    const next: typeof open = new Map();
    let c = 0;
    while (c < COLS) {
      if (!castsShadow(map, r * COLS + c)) { c++; continue; }
      const c0 = c;
      while (c < COLS && castsShadow(map, r * COLS + c)) c++;
      const key = c0 * 64 + (c - 1);
      const prev = open.get(key);
      if (prev) { prev.r1 = r; next.set(key, prev); } else {
        const run = { c0, c1: c - 1, r0: r, r1: r };
        runs.push(run);
        next.set(key, run);
      }
    }
    open.clear();
    for (const [k, v] of next) open.set(k, v);
  }
  return runs.map((u) => [u.c0 * TILE, u.r0 * TILE, (u.c1 - u.c0 + 1) * TILE, (u.r1 - u.r0 + 1) * TILE]);
}

function hull(p: [number, number][]): [number, number][] {
  p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  const up: [number, number][] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

/** Shadow volume of a rect for a point light: hull of the rect and the rect pushed `len` away from the light. */
export function shadowHull(r: Rect, L: [number, number], len: number): [number, number][] {
  const pts: [number, number][] = [];
  for (const [cx, cy] of [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0], r[1] + r[3]], [r[0] + r[2], r[1] + r[3]]]) {
    pts.push([cx, cy]);
    const dx = cx - L[0], dy = cy - L[1], d = Math.hypot(dx, dy) || 1;
    pts.push([cx + (dx / d) * len, cy + (dy / d) * len]);
  }
  return hull(pts);
}

const css = (c: number): string => `rgb(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255})`;

/** Deterministic hash 0..1 of a string (map name), so a map always gets the same light position. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** The map's fixed light: near the top, off screen. Shared by shafts, baked and character shadows. */
export function lightPos(map: MapData): [number, number] {
  const h = hash01(map.name);
  return [WORLD_W * (0.32 + 0.4 * h), -300 - 120 * hash01(map.name + 'y')];
}

let scratchCv: HTMLCanvasElement | null = null;

/**
 * Draws the shadow mask into `ctx` (a 1/SCALE canvas): white = lit, `dark` = full shadow.
 * All hulls go to a scratch canvas without a filter and the soft edge is one blur on the final copy: a `filter: blur`
 * per hull made the browser run one GPU blur pass per hull at upload time (25-290 ms per map on the main thread).
 */
export function paintShadows(ctx: CanvasRenderingContext2D, map: MapData, dark: number, scale: number): void {
  const w = WORLD_W * scale, h = WORLD_H * scale;
  // Margin so the blur sees the shadows that continue past the canvas edge (as the per-hull blur did).
  const pad = 12;
  if (!scratchCv) scratchCv = document.createElement('canvas');
  if (scratchCv.width !== w + pad * 2 || scratchCv.height !== h + pad * 2) { scratchCv.width = w + pad * 2; scratchCv.height = h + pad * 2; }
  const sc = scratchCv.getContext('2d')!;
  drawHulls(sc, map, dark, scale, pad);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  if ('filter' in ctx) (ctx as CanvasRenderingContext2D & { filter: string }).filter = `blur(${Math.round(5 * scale + 1)}px)`;
  ctx.drawImage(scratchCv, -pad, -pad);
  if ('filter' in ctx) (ctx as CanvasRenderingContext2D & { filter: string }).filter = 'none';
}

function drawHulls(ctx: CanvasRenderingContext2D, map: MapData, dark: number, scale: number, pad: number): void {
  const w = WORLD_W * scale + pad * 2, h = WORLD_H * scale + pad * 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.setTransform(scale, 0, 0, scale, pad, pad);
  const L = lightPos(map);
  const LEN = SHADOW_LEN;
  // 'darken' keeps the per-channel minimum: overlapping shadows stay one level (ROUNDS flat mask).
  ctx.globalCompositeOperation = 'darken';
  const colDark = css(dark);
  for (const r of solidRects(map)) {
    // Floor and side walls only throw shadows off screen.
    if (r[1] + r[3] >= WORLD_H - 1 && r[2] >= WORLD_W * 0.9) continue;
    if (r[0] <= 0 || r[0] + r[2] >= WORLD_W) {
      if (r[2] <= TILE * 2 && r[3] >= WORLD_H * 0.5) continue;
    }
    const hl = shadowHull(r, L, LEN);
    const cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2;
    let dx = cx - L[0], dy = cy - L[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const g = ctx.createLinearGradient(cx, cy, cx + dx * (LEN + 60), cy + dy * (LEN + 60));
    g.addColorStop(0, colDark);
    g.addColorStop(0.7, css(mix(dark, 0xffffff, 0.55)));
    g.addColorStop(1, '#fff');
    ctx.fillStyle = g;
    ctx.beginPath();
    hl.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

export function mix(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
