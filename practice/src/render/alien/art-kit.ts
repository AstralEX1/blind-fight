import { Gfx } from './gfx';
import { CosmeticFx, TINTS } from './cosmetics';

// Hats, face items and back items, drawn by code in the Kenney flat style: 3 tones, no outlines.
// Coordinates are in "alien units": 1 unit = helmet radius / 12.5 (k px). +x = toward the facing side, +y = up the body axis.
// Hat origin: the top of the helmet glass. Face origin: the helmet centre. Back origin: the middle of the torso.

export type V = { x: number; y: number };
export type Pt = [number, number];

/** What moves the loose parts (from CosmeticFx), already turned into the local (facing) frame. */
export interface ArtFx {
  sw: number; // dangle toward the facing side, about -0.9..0.9
  tr: number; // streaming backward (cape, wings), -0.5..1.15
  lift: number; // hem lifted by a fall
  t: number; // time (s)
  flap: number; // wing phase (rad)
  air: boolean;
}

export const WHITE = 0xffffff;
export const DARK = 0x23263a;

/** Turns the spring state into the local (facing) frame used by the art functions. */
export function artFx(c: CosmeticFx | undefined, face: number, air: boolean): ArtFx {
  if (!c) return { sw: 0, tr: 0, lift: 0, t: 0, flap: 0, air };
  return { sw: c.swing.x * face, tr: c.trail.x, lift: c.lift.x, t: c.t, flap: c.flap, air };
}

/** Drawing frame: origin, up vector, facing, size. Every shape is given in local units. */
export class Pen {
  readonly rx: number; readonly ry: number;
  constructor(public g: Gfx, public ox: number, public oy: number, public ux: number, public uy: number, public f: number, public k: number, public white: boolean, public tint = 0, public sx = 1, public sy = 1) {
    this.rx = -uy * f; this.ry = ux * f;
  }
  P(x: number, y: number): V { return { x: this.ox + (this.rx * x * this.sx + this.ux * y * this.sy) * this.k, y: this.oy + (this.ry * x * this.sx + this.uy * y * this.sy) * this.k }; }
  private baseHue = -9;
  /** Colour of the item swatch (Look.tint): the first saturated colour drawn takes the swatch hue, the others keep their hue offset. */
  c(col: number): number {
    if (this.white) return WHITE;
    if (!this.tint) return col;
    const t = TINTS[this.tint];
    const r = ((col >> 16) & 255) / 255; const g = ((col >> 8) & 255) / 255; const b = (col & 255) / 255;
    const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const l = (mx + mn) / 2; const d = mx - mn;
    if (t.mono) {
      // black / white variant: keep the light-dark steps, drop the hue
      const v = t.mono === 'dark' ? 0.1 + l * 0.34 : 0.62 + l * 0.38;
      const c8 = Math.round(Math.min(1, v) * 255);
      return (c8 << 16) | (c8 << 8) | c8;
    }
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (s < 0.3 || l > 0.93 || l < 0.1) return col; // greys, white and the dark outline tones stay
    const h0 = ((mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360;
    if (this.baseHue === -9) this.baseHue = h0;
    const h = (h0 - this.baseHue + t.hue + 720) % 360;
    // hsl -> rgb
    const cc = (1 - Math.abs(2 * l - 1)) * Math.min(1, s * 1.05); const x = cc * (1 - Math.abs(((h / 60) % 2) - 1)); const m = l - cc / 2;
    const [rr, gg, bb] = h < 60 ? [cc, x, 0] : h < 120 ? [x, cc, 0] : h < 180 ? [0, cc, x] : h < 240 ? [0, x, cc] : h < 300 ? [x, 0, cc] : [cc, 0, x];
    return (Math.round((rr + m) * 255) << 16) | (Math.round((gg + m) * 255) << 8) | Math.round((bb + m) * 255);
  }
  poly(col: number, pts: Pt[], a = 1): void {
    const g = this.g;
    g.fillStyle(this.c(col), a);
    g.beginPath();
    pts.forEach(([x, y], i) => { const q = this.P(x, y); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
    g.closePath();
    g.fillPath();
  }
  disc(col: number, x: number, y: number, r: number, a = 1): void {
    const q = this.P(x, y);
    this.g.fillStyle(this.c(col), a);
    this.g.fillCircle(q.x, q.y, r * this.k);
  }
  tri(col: number, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, a = 1): void {
    this.poly(col, [[x0, y0], [x1, y1], [x2, y2]], a);
  }
  /** Capsule with two end radii. */
  cap(col: number, x0: number, y0: number, r0: number, x1: number, y1: number, r1: number, a = 1): void {
    this.disc(col, x0, y0, r0, a);
    this.disc(col, x1, y1, r1, a);
    const dx = x1 - x0; const dy = y1 - y0; const d = Math.hypot(dx, dy);
    if (d < 1e-4) return;
    const nx = -dy / d; const ny = dx / d;
    this.poly(col, [[x0 + nx * r0, y0 + ny * r0], [x1 + nx * r1, y1 + ny * r1], [x1 - nx * r1, y1 - ny * r1], [x0 - nx * r0, y0 - ny * r0]], a);
  }
  /** Chain of capsules through points [x, y, r]. */
  chain(col: number, pts: [number, number, number][], a = 1): void {
    for (let i = 0; i + 1 < pts.length; i++) this.cap(col, pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], a);
  }
  line(col: number, w: number, pts: Pt[], a = 1): void {
    const g = this.g;
    g.lineStyle(w * this.k, this.c(col), a);
    g.beginPath();
    pts.forEach(([x, y], i) => { const q = this.P(x, y); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
    g.strokePath();
  }
  ring(col: number, x: number, y: number, r: number, w: number, a = 1): void {
    const q = this.P(x, y);
    this.g.lineStyle(w * this.k, this.c(col), a);
    this.g.strokeCircle(q.x, q.y, r * this.k);
  }
  ell(col: number, cx: number, cy: number, rx: number, ry: number, a = 1, rot = 0, n = 14): void {
    const pts: Pt[] = [];
    const cr = Math.cos(rot); const sr = Math.sin(rot);
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const ex = Math.cos(t) * rx; const ey = Math.sin(t) * ry;
      pts.push([cx + ex * cr - ey * sr, cy + ex * sr + ey * cr]);
    }
    this.poly(col, pts, a);
  }
}

/** Height of the glass dome surface at x (units), relative to the top of the helmet. */
export const dm = (x: number): number => -(12.5 - Math.sqrt(Math.max(0, 156.25 - x * x)));

/** Cap-like crown: bottom hugs the dome, top is an ellipse of height h. */
export function crown(p: Pen, col: number, w: number, h: number, yOff = 0): void {
  const n = 10; const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff]); }
  for (let i = 0; i <= n; i++) { const x = w - (2 * w * i) / n; pts.push([x, yOff + h * Math.sqrt(Math.max(0, 1 - (x / w) * (x / w)))]); }
  p.poly(col, pts);
}

/** Horizontal band that follows the dome (bottom at yOff, height h). */
export function band(p: Pen, col: number, w: number, yOff: number, h: number, a = 1): void {
  const n = 8; const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff]); }
  for (let i = n; i >= 0; i--) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff + h]); }
  p.poly(col, pts, a);
}

/** A cone from a base (half width w at y0) to a tip at (tx, y1); the axis bends with `bend` (units at the tip). */
export function cone(p: Pen, col: number, w: number, y0: number, tx: number, y1: number, bend: number, t0 = 0, t1 = 1, n = 9): void {
  const left: Pt[] = []; const right: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const cx = tx * t + bend * t * t;
    const cy = y0 + (y1 - y0) * t;
    const hw = w * (1 - t);
    left.push([cx - hw, cy]); right.push([cx + hw, cy]);
  }
  p.poly(col, [...left, ...right.reverse()]);
}

/** Rotates local points around (cx, cy). */
export const rot = (pts: Pt[], cx: number, cy: number, a: number): Pt[] => pts.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]);

/** Eye boxes of a skin (units from the helmet centre, y up): where face items sit. */
export interface EyeBox { y: number; l: number; r: number; }
export type FaceFn = (p: Pen, e: EyeBox, f: ArtFx, s: import('./skins').Skin) => void;
export type HatFn = (p: Pen, f: ArtFx) => void;
export type BackFn = (p: Pen, f: ArtFx) => void;
export type HandFn = (p: Pen, f: ArtFx, back: boolean) => void;

/** Small idle wobble that never stops (units): soft parts keep moving a little. */
export const wob = (f: ArtFx, i: number, amp: number, speed = 3.4): number => Math.sin(f.t * speed + i * 0.8) * amp;

/** A soft tail: capsules along a curve from (x0, y0). `curl` bends it up; the swing and the trail move it. */
export function tail(p: Pen, f: ArtFx, col: number, x0: number, y0: number, len: number, r0: number, r1: number, curl: number, n = 8, tipCol = -1): void {
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ang = curl * t + wob(f, i, 0.12 * t) - f.sw * 0.5 * t - f.tr * 0.35 * t;
    pts.push([0, 0, r0 + (r1 - r0) * t]);
    const prev = pts[i - 1];
    if (i === 0) { pts[0][0] = x0; pts[0][1] = y0; } else { pts[i][0] = prev[0] - Math.cos(ang) * (len / n); pts[i][1] = prev[1] + Math.sin(ang) * (len / n); }
  }
  p.chain(col, pts);
  if (tipCol >= 0) { const q = pts[n]; p.disc(tipCol, q[0], q[1], q[2] * 1.05); const q2 = pts[n - 1]; p.cap(tipCol, q2[0], q2[1], q2[2] * 1.05, q[0], q[1], q[2] * 1.05); }
}
