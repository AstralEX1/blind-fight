import { Gfx } from './gfx';
import { CosmeticFx, HatPiece } from './cosmetics';
import { Skin } from './skins';

// Hats, face items and back items, drawn by code in the Kenney flat style: 3 tones, no outlines.
// Coordinates are in "alien units": 1 unit = helmet radius / 12.5 (k px). +x = toward the facing side, +y = up the body axis.
// Hat origin: the top of the helmet glass. Face origin: the helmet centre. Back origin: the middle of the torso.

type V = { x: number; y: number };
type Pt = [number, number];

/** What moves the loose parts (from CosmeticFx), already turned into the local (facing) frame. */
export interface ArtFx {
  sw: number; // dangle toward the facing side, about -0.9..0.9
  tr: number; // streaming backward (cape, wings), -0.5..1.15
  lift: number; // hem lifted by a fall
  t: number; // time (s)
  flap: number; // wing phase (rad)
  air: boolean;
}

const WHITE = 0xffffff;
const DARK = 0x23263a;

/** Turns the spring state into the local (facing) frame used by the art functions. */
export function artFx(c: CosmeticFx | undefined, face: number, air: boolean): ArtFx {
  if (!c) return { sw: 0, tr: 0, lift: 0, t: 0, flap: 0, air };
  return { sw: c.swing.x * face, tr: c.trail.x, lift: c.lift.x, t: c.t, flap: c.flap, air };
}

/** Drawing frame: origin, up vector, facing, size. Every shape is given in local units. */
export class Pen {
  readonly rx: number; readonly ry: number;
  constructor(public g: Gfx, public ox: number, public oy: number, public ux: number, public uy: number, public f: number, public k: number, public white: boolean) {
    this.rx = -uy * f; this.ry = ux * f;
  }
  P(x: number, y: number): V { return { x: this.ox + (this.rx * x + this.ux * y) * this.k, y: this.oy + (this.ry * x + this.uy * y) * this.k }; }
  c(col: number): number { return this.white ? WHITE : col; }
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
const dm = (x: number): number => -(12.5 - Math.sqrt(Math.max(0, 156.25 - x * x)));

/** Cap-like crown: bottom hugs the dome, top is an ellipse of height h. */
function crown(p: Pen, col: number, w: number, h: number, yOff = 0): void {
  const n = 10; const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff]); }
  for (let i = 0; i <= n; i++) { const x = w - (2 * w * i) / n; pts.push([x, yOff + h * Math.sqrt(Math.max(0, 1 - (x / w) * (x / w)))]); }
  p.poly(col, pts);
}

/** Horizontal band that follows the dome (bottom at yOff, height h). */
function band(p: Pen, col: number, w: number, yOff: number, h: number, a = 1): void {
  const n = 8; const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff]); }
  for (let i = n; i >= 0; i--) { const x = -w + (2 * w * i) / n; pts.push([x, dm(x) + yOff + h]); }
  p.poly(col, pts, a);
}

/** A cone from a base (half width w at y0) to a tip at (tx, y1); the axis bends with `bend` (units at the tip). */
function cone(p: Pen, col: number, w: number, y0: number, tx: number, y1: number, bend: number, t0 = 0, t1 = 1, n = 9): void {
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

type HatFn = (p: Pen, f: ArtFx) => void;

const capHat = (main: number, shade: number, light: number): HatFn => (p) => {
  crown(p, main, 9.8, 9.4, -0.6);
  p.ell(light, -2.6, 5.4, 3.2, 2, 0.28, 0.5);
  p.line(shade, 0.5, [[0, 8.5], [0.4, 0.3]], 0.55);
  p.disc(shade, 0, 8.9, 1.1);
  p.chain(shade, [[4.4, 1.2, 1], [9, 0.4, 1.3], [14.2, -2.6, 1.5]]);
};

const beanieHat = (main: number, shade: number, light: number, pom: number): HatFn => (p, f) => {
  crown(p, main, 10.4, 10.2, -0.9);
  p.ell(light, -3, 6.6, 3.2, 2.2, 0.25, 0.5);
  band(p, shade, 10.4, -0.9, 3.6);
  for (const x of [-7, -3.5, 0, 3.5, 7]) p.line(light, 0.55, [[x, dm(x) - 0.4], [x, dm(x) + 2.4]], 0.35);
  const sx = f.sw * 4.2;
  p.cap(shade, 0, 9.4, 0.8, sx * 0.55, 11.4, 0.8);
  p.disc(pom, sx, 12.4 - Math.abs(f.sw) * 0.8, 3);
  p.disc(WHITE, sx - 0.9, 13.3 - Math.abs(f.sw) * 0.8, 1, 0.3);
};

const HAT_ART: Record<string, HatFn> = {
  cap: capHat(0xe5483f, 0x9c2a28, 0xff8a78),
  cap2: capHat(0x2fb7b0, 0x1c7a78, 0x86e8dc),
  beanie: beanieHat(0xffc83a, 0xe08a1a, 0xffe58a, 0xff6f91),
  beanie2: beanieHat(0xff7fb0, 0xc94a82, 0xffb8d4, 0xffe066),

  tophat: (p) => {
    p.chain(0x23263a, [[-10.8, -0.6, 1.3], [10.8, -0.6, 1.3]]);
    p.poly(0x30344d, [[-6.8, -0.6], [6.8, -0.6], [6.2, 12.2], [-6.2, 12.2]]);
    p.poly(0x484d6c, [[-6.8, -0.6], [-4.6, -0.6], [-4.2, 12.2], [-6.2, 12.2]], 0.7);
    p.poly(0xe5483f, [[-6.7, 0.9], [6.7, 0.9], [6.55, 4.3], [-6.55, 4.3]]);
    p.ell(0x23263a, 0, 12.2, 6.2, 1.7);
  },
  cowboy: (p) => {
    const brim: [number, number, number][] = [];
    for (let i = 0; i <= 10; i++) { const x = -15.5 + i * 3.1; brim.push([x, -1.6 + 0.032 * x * x - 0.6, 1.25]); }
    p.chain(0x8a5a30, brim);
    p.poly(0xb5804a, [[-7, -1.4], [7, -1.4], [6, 9.6], [2.6, 8.2], [-2.6, 8.2], [-6, 9.6]]);
    p.poly(0xd7a46a, [[-7, -1.4], [-4.8, -1.4], [-4.2, 9.2], [-6, 9.6]], 0.55);
    p.poly(0x6e4624, [[-6.95, -0.8], [6.95, -0.8], [6.7, 1.9], [-6.7, 1.9]]);
    p.disc(0xffd24a, 0, 0.55, 0.8);
  },
  wizard: (p, f) => {
    p.chain(0x4e3391, [[-11.6, -0.4, 1.3], [11.6, -0.4, 1.3]]);
    cone(p, 0x7a52c9, 8.2, -0.4, 1.2, 19, f.sw * 9 + 3);
    cone(p, 0x9a74e6, 8.2, -0.4, 1.2, 19, f.sw * 9 + 3, 0, 0.55, 5);
    p.poly(0xffd24a, [[-8.3, -0.4], [8.3, -0.4], [7.2, 2.4], [-7.2, 2.4]]);
    const star = (x: number, y: number, r: number) => { p.disc(0xffe58a, x, y, r); };
    star(-2.2, 6.6, 0.95); star(1.9 + f.sw, 11.2, 0.8); star(-0.4 + f.sw * 2, 15, 0.6);
  },
  crown: (p) => {
    p.poly(0xe9a419, [[-7.8, -2.6], [7.8, -2.6], [8.4, 8.6], [4.2, 4.4], [0, 10.4], [-4.2, 4.4], [-8.4, 8.6]]);
    p.poly(0xffd24a, [[-7.8, -2.6], [-5.2, -2.6], [-5.2, 5.6], [-8.4, 8.6]], 0.55);
    p.poly(0xffc933, [[-7.7, -1.8], [7.7, -1.8], [7.9, 1.2], [-7.9, 1.2]]);
    p.disc(0xe5483f, 0, -0.3, 1.2); p.disc(0x2f8fe5, -4.4, -0.3, 0.9); p.disc(0x3fcf6b, 4.4, -0.3, 0.9);
    p.disc(0xffffff, 0, 10.4, 0.9); p.disc(0xffffff, -8.4, 8.6, 0.8); p.disc(0xffffff, 8.4, 8.6, 0.8);
  },
  party: (p, f) => {
    cone(p, 0xff5fa2, 6.6, -0.8, 0.4, 16.5, f.sw * 4);
    for (const [a, b] of [[0.18, 0.34], [0.5, 0.64], [0.78, 0.88]]) cone(p, 0xffd84a, 6.6, -0.8, 0.4, 16.5, f.sw * 4, a, b, 3);
    p.chain(0xc23a77, [[-6.8, -0.9, 1], [6.8, -0.9, 1]]);
    const tipX = 0.4 + f.sw * 4;
    p.disc(0x6fe3ff, tipX, 17.2, 2.1); p.disc(WHITE, tipX - 0.6, 17.8, 0.7, 0.45);
  },
  propeller: (p, f) => {
    crown(p, 0xe5483f, 9.2, 7.6, -0.6);
    p.poly(0x2f8fe5, [[0, 7], [9.2, dm(9.2) - 0.6], [4.6, dm(4.6) - 0.6], [0, 0], [0, 0]]);
    p.poly(0xffd24a, [[0, 7], [-9.2, dm(-9.2) - 0.6], [-4.6, dm(-4.6) - 0.6], [0, 0]]);
    p.cap(0x8a8fa3, 0, 6.8, 0.7, 0, 9.6, 0.7);
    const ph = f.t * 20;
    const w1 = 10 * Math.cos(ph); const w2 = 10 * Math.sin(ph + 0.9);
    p.cap(0xff8a4a, -w2, 9.9, 0.8, w2, 9.9, 0.8);
    p.cap(0xffd24a, -w1, 10.4, 0.8, w1, 10.4, 0.8);
    p.disc(0x23263a, 0, 10.2, 1.2);
  },
  chef: (p) => {
    p.poly(0xe3e6f1, [[-6.8, -0.6], [6.8, -0.6], [6.4, 4.6], [-6.4, 4.6]]);
    p.disc(WHITE, -5.2, 8.4, 5); p.disc(WHITE, 5.2, 8.4, 5); p.disc(WHITE, 0, 10.6, 5.6);
    p.poly(WHITE, [[-6.4, 4], [6.4, 4], [6.6, 8], [-6.6, 8]]);
    p.disc(0xdfe3ee, -5.4, 6.8, 2.6, 0.55); p.disc(0xdfe3ee, 3.4, 10.6, 3.2, 0.4);
    p.line(0xc8cddd, 0.5, [[-6.4, 3.2], [6.4, 3.2]], 0.8);
  },
  pirate: (p) => {
    p.poly(0x2a2d3c, [[-15.4, 3.6], [-9.6, -1.4], [9.6, -1.4], [15.4, 3.6], [10.4, 9.8], [0, 5.8], [-10.4, 9.8]]);
    p.poly(0x424760, [[-15.4, 3.6], [-9.6, -1.4], [-5, -1.4], [-9, 4.6], [-10.4, 9.8]], 0.7);
    p.line(0xe8c77c, 0.8, [[-15, 3.8], [-9.6, -1], [9.6, -1], [15, 3.8]], 0.95);
    p.disc(WHITE, 0.4, 3.2, 1.9);
    p.disc(DARK, -0.4, 3.5, 0.5); p.disc(DARK, 1.2, 3.5, 0.5);
    p.line(WHITE, 0.55, [[-2.6, 1.2], [3.4, 5.2]], 0.9); p.line(WHITE, 0.55, [[3.4, 1.2], [-2.6, 5.2]], 0.9);
  },
  santa: (p, f) => {
    crown(p, 0xe5483f, 10.2, 9, -0.8);
    p.ell(0xff8a78, -3.2, 5.2, 3, 2, 0.3, 0.5);
    const tip: Pt = [-9.4 + f.sw * 3, 9.2 - Math.abs(f.sw) * 2];
    p.chain(0xe5483f, [[0, 7.6, 3.4], [-5.2, 11.6, 2.8], [tip[0], tip[1], 2.2]]);
    p.disc(WHITE, tip[0], tip[1] - 0.4, 2.7);
    band(p, WHITE, 10.8, -1.2, 3.4);
    p.disc(0xdfe3ee, -3, dm(-3) + 0.4, 0.9, 0.5); p.disc(0xdfe3ee, 4, dm(4) + 0.9, 1, 0.5);
  },
  viking: (p) => {
    for (const s of [-1, 1]) {
      p.chain(0xf2e6c8, [[s * 9.4, -1.8, 2.1], [s * 12.6, 0.8, 1.9], [s * 14.2, 4.4, 1.5], [s * 14.5, 8.6, 0.7]]);
      p.chain(0xd8c8a2, [[s * 9.4, -2.4, 1.2], [s * 12.9, 0.2, 1.1]], 0.7);
    }
    crown(p, 0xa9b2c2, 10.3, 8.2, -0.6);
    p.ell(0xd6dde8, -3, 4.8, 3.2, 2, 0.5, 0.5);
    band(p, 0x6d7688, 10.3, -0.6, 2.6);
    for (const x of [-7, -2.4, 2.4, 7]) p.disc(0xd6dde8, x, dm(x) + 0.7, 0.55);
    p.poly(0x6d7688, [[0.7, 8], [-0.7, 8], [-0.9, 2.6], [0.9, 2.6]], 0.8);
  },
  hardhat: (p) => {
    crown(p, 0xffc400, 10.2, 8.8, -0.6);
    p.poly(0xffe066, [[-1.5, dm(-1.5) - 0.6], [1.5, dm(1.5) - 0.6], [1.1, 8.2], [-1.1, 8.2]], 0.9);
    p.ell(0xfff0a0, -4.8, 5, 2.6, 1.8, 0.45, 0.5);
    p.chain(0xd89a00, [[-10.4, -0.8, 1.2], [14.2, -2.4, 1.4]]);
    p.disc(0xfff3b0, 7.2, 3.8, 1.4); p.ring(0xd89a00, 7.2, 3.8, 1.4, 0.5);
  },
  halo: (p, f) => {
    const y = 15.8 + Math.sin(f.t * 3) * 0.7;
    const x = f.sw * 1.6;
    p.ell(0xffe066, x, y, 7.2, 2.2, 0.2, 0, 16);
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      p.disc(0xffc933, x + Math.cos(t) * 6.4, y + Math.sin(t) * 1.8, 0.95);
    }
    p.ell(0xfff3b0, x, y + 0.2, 6.4, 1.5, 0.12, 0, 16);
  },
  cat: (p) => {
    for (const s of [-1, 1]) {
      p.tri(0x3a3d4f, s * 8.6, -0.2, s * 3.2, 1.2, s * 7.4, 11);
      p.tri(0xff9ec1, s * 7.3, 1.4, s * 4.4, 2.2, s * 6.8, 8);
    }
    p.line(0x3a3d4f, 1.1, [[-9.6, dm(-9.6) + 0.6], [-5, dm(-5) + 1.4], [0, 1.4], [5, dm(5) + 1.4], [9.6, dm(9.6) + 0.6]]);
  },
  bunny: (p, f) => {
    for (const s of [-1, 1]) {
      const sw = f.sw * (s > 0 ? 1 : 0.8);
      const m: Pt = [s * 3.4 + sw * 2.4, 11]; const t: Pt = [s * 3.4 + sw * 8.5 + s * 1.4, 19.4 - Math.abs(sw) * 2];
      p.chain(0xf3effc, [[s * 3.4, 0.6, 2.4], [m[0], m[1], 2.3], [t[0], t[1], 1.8]]);
      p.chain(0xffa6c8, [[s * 3.4, 1.6, 1.15], [m[0], m[1], 1.1], [t[0], t[1] - 0.6, 0.8]]);
    }
  },
  fez: (p, f) => {
    p.poly(0xd9423f, [[-6.5, -0.8], [6.5, -0.8], [4.8, 8.8], [-4.8, 8.8]]);
    p.poly(0xff7a6e, [[-6.5, -0.8], [-4.6, -0.8], [-3.4, 8.8], [-4.8, 8.8]], 0.7);
    p.ell(0xa92a2a, 0, 8.8, 4.8, 1.3);
    p.chain(0xffd24a, [[1.6, 8.8, 0.5], [3.4 + f.sw * 2.4, 5.2, 0.5], [4.4 + f.sw * 5.6, 0.9, 0.6]]);
    p.disc(0xffc933, 4.4 + f.sw * 5.6, 0.2, 1.2);
  },
  sprout: (p, f) => {
    const s = f.sw * 2.2;
    p.chain(0x3a8d3c, [[0, 0.6, 0.8], [s * 0.5, 4, 0.8], [s, 7, 0.7]]);
    const leaf = (sd: number, c1: number, c2: number) => {
      p.poly(c1, [[s, 7], [s + sd * 3, 9.8 + f.sw * 0.8 * sd], [s + sd * 7.6, 9.6 - f.sw * 1.6 * sd], [s + sd * 5.8, 6.2 - f.sw * 1.8 * sd], [s + sd * 2, 6]]);
      p.line(c2, 0.5, [[s, 7], [s + sd * 6.2, 8.4 - f.sw * 1.6 * sd]], 0.6);
    };
    leaf(-1, 0x59c25a, 0x3a8d3c); leaf(1, 0x8ee58a, 0x3a8d3c);
  },
  duck: (p, f) => {
    const b = Math.abs(f.sw) * 0.5;
    p.ell(0xffd21f, -0.4, 5.4, 7.2, 5.2);
    p.ell(0xe8a800, -2.6, 4.2, 3.6, 2.4, 0.9, -0.3);
    p.disc(0xffd21f, 3.8, 11.4 - b, 3.9);
    p.disc(0xfff08a, 3, 12.5 - b, 1.3, 0.55);
    p.tri(0xff8a2a, 6.8, 11.8 - b, 10.4, 10.9 - b, 6.8, 10);
    p.disc(DARK, 4.9, 12.2 - b, 0.65);
    p.tri(0xe8a800, -7.2, 7.4, -9.8, 9.4, -6.6, 4.8);
  },
  mushroom: (p) => {
    crown(p, 0xe5484d, 11.4, 9.6, -1);
    band(p, 0xf2e6c8, 11.4, -1, 1.7);
    p.disc(WHITE, -4.4, 5.4, 2.1); p.disc(WHITE, 3.6, 7.2, 1.7); p.disc(WHITE, 6.6, 2.8, 1.3); p.disc(WHITE, -0.4, 2.4, 1.1);
    p.ell(0xff8a8e, -5, 7.2, 2.2, 1.3, 0.32, 0.5);
  },
  cone: (p, f) => {
    p.chain(0xc9560c, [[-8.4, -0.6, 1], [8.4, -0.6, 1]]);
    cone(p, 0xff7a1c, 7, -0.6, 0.5, 17.4, f.sw * 2.4);
    cone(p, WHITE, 7, -0.6, 0.5, 17.4, f.sw * 2.4, 0.3, 0.46, 3);
    cone(p, WHITE, 7, -0.6, 0.5, 17.4, f.sw * 2.4, 0.62, 0.75, 3);
    cone(p, 0xffa05a, 7, -0.6, 0.5, 17.4, f.sw * 2.4, 0, 0.12, 2);
  },
  headset: (p) => {
    const arc = (r: number, w: number, col: number) => {
      const pts: Pt[] = [];
      for (let i = 0; i <= 12; i++) { const th = -1.38 + (2.76 * i) / 12; pts.push([Math.sin(th) * r, -12.5 + Math.cos(th) * r]); }
      p.line(col, w, pts);
    };
    arc(13.6, 1.5, 0x30344d);
    arc(13.6, 0.5, 0x6b7194);
    for (const s of [-1, 1]) {
      const x = s * 12.4; const y = -12.5 + Math.cos(1.28) * 12.8 - 0.2;
      p.ell(0x30344d, x, y, 2.6, 4.1);
      p.ell(0x4be3ff, x + s * 0.5, y, 1.5, 3, 1);
    }
  },
};

export function drawHatArt(p: Pen, id: string, f: ArtFx): void {
  HAT_ART[id]?.(p, f);
}

/** Draws a hat that came off (rigid piece). */
export function drawHatPiece(g: Gfx, h: HatPiece, white: boolean, fx: ArtFx): void {
  const up: V = { x: Math.sin(h.a), y: -Math.cos(h.a) };
  drawHatArt(new Pen(g, h.x, h.y, up.x, up.y, h.f, h.k, white), h.id, fx);
}

// ---- face items ------------------------------------------------------------------------------------

/** Where the eyes are on a skin (units from the helmet centre, y up). */
function eyes(s: Skin): { y: number; l: number; r: number } {
  const ex = 2.2;
  const y = s.eyes === 'frog' ? 6.4 : s.eyes === 'angry' ? -0.8 : s.eyes === 'visor' ? 0.3 : s.eyes === 'led' ? -0.2 : s.eyes === 'four' ? 0.1 : -0.5;
  return { y, l: s.eyes === 'cyclops' ? ex - 2.6 : ex - 3.4, r: s.eyes === 'cyclops' ? ex + 2.6 : ex + 3.4 };
}

type FaceFn = (p: Pen, e: { y: number; l: number; r: number }, f: ArtFx, s: Skin) => void;

function heart(p: Pen, col: number, cx: number, cy: number, sc: number): void {
  const pts: Pt[] = [];
  for (let i = 0; i < 20; i++) {
    const t = (i / 20) * Math.PI * 2;
    pts.push([cx + (16 * Math.sin(t) ** 3 / 16) * sc, cy + ((13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16) * sc + sc * 0.1]);
  }
  p.poly(col, pts);
}

const FACE_ART: Record<string, FaceFn> = {
  glasses: (p, e) => {
    for (const x of [e.l, e.r]) { p.disc(0xdfeaff, x, e.y, 3.2, 0.3); p.ring(0x23263a, x, e.y, 3.2, 0.95); }
    p.line(0x23263a, 0.8, [[e.l + 3.2, e.y + 0.3], [e.r - 3.2, e.y + 0.3]]);
    p.line(0x23263a, 0.8, [[e.l - 3.1, e.y + 0.6], [e.l - 7, e.y + 0.9]]);
  },
  shades: (p, e) => {
    for (const x of [e.l, e.r]) { p.disc(0x15171f, x, e.y - 0.1, 3.5, 0.95); p.tri(WHITE, x - 2.3, e.y + 1.8, x - 0.6, e.y + 2.5, x - 2.5, e.y - 0.2, 0.25); }
    p.cap(0x15171f, e.l + 2.5, e.y + 0.8, 0.5, e.r - 2.5, e.y + 0.8, 0.5);
    p.line(0x15171f, 0.9, [[e.l - 3.4, e.y + 1], [e.l - 7.2, e.y + 1.4]]);
  },
  hearts: (p, e) => {
    for (const x of [e.l, e.r]) { heart(p, 0xff4f9a, x, e.y - 0.2, 4); p.disc(WHITE, x - 1.4, e.y + 1.6, 0.7, 0.7); }
    p.line(0xc2306f, 0.7, [[e.l + 2.8, e.y + 0.8], [e.r - 2.8, e.y + 0.8]]);
  },
  threed: (p, e) => {
    p.poly(0xf4f1e6, [[e.l - 4.4, e.y + 3.2], [e.r + 4.4, e.y + 3.2], [e.r + 4.4, e.y - 3.4], [e.l - 4.4, e.y - 3.4]]);
    p.poly(0xe5483f, [[e.l - 3.1, e.y + 2], [e.l + 3.1, e.y + 2], [e.l + 3.1, e.y - 2.2], [e.l - 3.1, e.y - 2.2]]);
    p.poly(0x35c7e8, [[e.r - 3.1, e.y + 2], [e.r + 3.1, e.y + 2], [e.r + 3.1, e.y - 2.2], [e.r - 3.1, e.y - 2.2]]);
  },
  visor: (p, e) => {
    p.cap(0x4be3ff, e.l - 2.6, e.y, 2.6, e.r + 2.6, e.y, 2.6, 0.3);
    p.cap(0x1fb8d8, e.l - 2.2, e.y, 2.1, e.r + 2.2, e.y, 2.1, 0.82);
    p.cap(WHITE, e.l - 0.6, e.y + 1, 0.55, e.l + 4, e.y + 1, 0.4, 0.55);
  },
  monocle: (p, e) => {
    p.disc(0xdfeaff, e.r, e.y, 3.3, 0.28);
    p.ring(0xffc933, e.r, e.y, 3.3, 0.95);
    p.line(0xffc933, 0.5, [[e.r + 2.4, e.y - 2.4], [e.r + 3.8, e.y - 6], [e.r + 2.2, e.y - 9.4]], 0.9);
  },
  eyepatch: (p, e) => {
    p.line(0x23263a, 0.8, [[e.r - 2.6, e.y + 2.4], [-5, e.y + 6.8], [-10.4, e.y + 3.2]]);
    p.line(0x23263a, 0.8, [[e.r + 2.6, e.y + 1.8], [10.4, e.y + 3.6]]);
    p.ell(0x23263a, e.r, e.y, 3.6, 3.2);
    p.ell(0x3a3f5c, e.r - 0.9, e.y + 0.9, 1.4, 0.9, 0.5, 0.5);
  },
  mask: (p, e) => {
    p.poly(0x23263a, [[e.l - 6.4, e.y + 2.4], [e.l - 1.5, e.y + 3.8], [(e.l + e.r) / 2, e.y + 2.4], [e.r + 1.5, e.y + 3.8], [e.r + 5.6, e.y + 2.2], [e.r + 5.6, e.y - 3.2], [e.r + 1.5, e.y - 3.6], [(e.l + e.r) / 2, e.y - 2.4], [e.l - 1.5, e.y - 3.6], [e.l - 6.4, e.y - 3.2]]);
    for (const x of [e.l, e.r]) { p.ell(WHITE, x, e.y - 0.2, 2.5, 2.1); p.disc(DARK, x + 0.5, e.y - 0.2, 1.1); }
  },
  mustache: (p) => {
    const cx = 1.9; const y = -3.5;
    for (const s of [-1, 1]) p.chain(0x5a3416, [[cx, y, 0.9], [cx + s * 2.4, y - 0.4, 1.15], [cx + s * 4.8, y + 0.6, 0.85], [cx + s * 5.6, y + 2.1, 0.55]]);
    p.disc(0x7a4a22, cx - 1.4, y + 0.2, 0.5, 0.7);
  },
  nose: (p) => {
    p.disc(0xe5283a, 3, -2.1, 2.1); p.disc(WHITE, 2.4, -1.4, 0.65, 0.65);
  },
  headband: (p, _e, f) => {
    p.poly(0xe5483f, [[-11, 4.4], [-5, 4.3], [0, 4], [6, 4.2], [11, 4.6], [11, 7.6], [6, 7.2], [0, 6.9], [-5, 7.1], [-11, 7.6]]);
    p.poly(0xb02a2a, [[-11, 4.4], [11, 4.6], [11, 5.3], [-11, 5.2]], 0.6);
    p.disc(0xffffff, 3.4, 5.8, 1.3, 0.9);
    const tail = (dy: number, w: number) => p.chain(0xe5483f, [[-10.4, 6 + dy, 1], [-13 + f.sw * 1.5, 4.8 + dy, 1], [-15.6 + f.sw * 4.6, 3 + dy - Math.abs(f.sw) * 1.4, 0.8], [-17 + f.sw * 6.4, 1.2 + dy - Math.abs(f.sw) * 2.4, w]]);
    tail(0.4, 0.5); tail(-1.4, 0.45);
  },
};

export function drawFaceArt(p: Pen, id: string, f: ArtFx, s: Skin): void {
  FACE_ART[id]?.(p, eyes(s), f, s);
}

// ---- back items ------------------------------------------------------------------------------------

type BackFn = (p: Pen, f: ArtFx) => void;

/** Rotates local points around (cx, cy). */
const rot = (pts: Pt[], cx: number, cy: number, a: number): Pt[] => pts.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]);

const BACK_ART: Record<string, BackFn> = {
  cape: (p, f) => {
    const t = f.tr; const l = f.lift;
    const hem = (x: number, y: number, ph: number): Pt => [x - t * 7 + Math.sin(f.t * 5 + ph) * (0.5 + t * 1.1), y + l * 3 + Math.cos(f.t * 4.2 + ph) * 0.4];
    const shape: Pt[] = [[-4.5, 6.6], [3, 7], hem(-1.6, -10.8, 0.4), hem(-5.8, -11.6, 1.5), hem(-9.8, -10.6, 2.6), hem(-13.6 - t * 1.4, -9, 3.5)];
    p.poly(0xd63a4a, shape);
    p.poly(0xa42538, [shape[0], shape[1], shape[2], [(shape[3][0] + shape[4][0]) / 2, (shape[3][1] + shape[4][1]) / 2 + 3.4], shape[5], [-9.4, 4.8]], 0.55);
    p.line(0xffd24a, 0.8, [shape[2], shape[3], shape[4], shape[5]], 0.95);
    p.disc(0xffd24a, -5, 6.2, 1.3);
  },
  backpack: (p, f) => {
    const l = f.lift * 0.8;
    p.chain(0x8a5a30, [[-11.2, -3.6 + l, 4.2], [-11.2, 4.4 + l, 4.2]]);
    p.poly(0xb5804a, [[-14.6, 2.6 + l], [-7, 2.6 + l], [-7.2, 8.4 + l], [-13.4, 8.4 + l]]);
    p.poly(0xd7a46a, [[-14.6, 2.6 + l], [-14.0, 2.6 + l], [-13.4, 8.4 + l]], 0.0);
    p.chain(0x6e4624, [[-12.6, -3.2 + l, 1.7], [-12.6, 0.4 + l, 1.7]]);
    p.disc(0xffd24a, -11, 3.2 + l, 0.7);
    p.chain(0xe5483f, [[-15.4, -1.8 + l, 0.5], [-15.4, 3.4 + l, 0.5]], 0.0);
  },
  jetpack: (p, f) => {
    const l = f.lift * 0.6;
    for (const [x, c] of [[-12.2, 0xaab3c2], [-9.4, 0x8791a3]] as [number, number][]) {
      p.chain(c, [[x, -4.2 + l, 2.1], [x, 4.6 + l, 2.1]]);
      p.poly(0xe5483f, [[x - 2.1, 0.6 + l], [x + 2.1, 0.6 + l], [x + 2.1, 2 + l], [x - 2.1, 2 + l]]);
      const len = (f.air ? 6.5 : 3) + Math.sin(f.t * 47 + x) * 1.2 + Math.abs(f.lift) * 3;
      p.tri(0xff8a2a, x - 1.7, -6.2 + l, x + 1.7, -6.2 + l, x, -6.2 + l - len);
      p.tri(0xffe066, x - 0.95, -6.2 + l, x + 0.95, -6.2 + l, x, -6.2 + l - len * 0.6);
    }
  },
  angel: (p, f) => {
    const flap = Math.sin(f.flap) * (f.air ? 0.42 : 0.07) + f.tr * 0.3;
    for (let i = 0; i < 4; i++) {
      const th = 0.55 + i * 0.4 + flap * (1 + i * 0.1);
      const L = 17.5 - i * 2.4;
      const tx = -6.4 - Math.sin(th) * L; const ty = 4.6 + Math.cos(th) * L - i * 0.2;
      p.chain(i < 2 ? WHITE : 0xdde3f2, [[-6.4, 4.6, 3.2], [tx, ty, 2.5 - i * 0.2]]);
    }
    p.chain(0xeef1fb, [[-6.6, 5, 2.6], [-10.8, 9, 2.4]], 0.9);
  },
  bat: (p, f) => {
    const a = Math.sin(f.flap) * (f.air ? 0.4 : 0.06) + f.tr * 0.25;
    const pts: Pt[] = rot([[-6.6, 4.4], [-12.4, 12.4], [-12.6, 8], [-18.4, 9.4], [-15.4, 2.8], [-19.6, -1.2], [-13.6, -0.4], [-13.8, -6.8], [-8.4, -2]], -6.6, 4.4, a);
    p.poly(0x6b3fa0, pts);
    p.poly(0x8a5ac2, [pts[0], pts[1], pts[2], pts[8]], 0.7);
    for (const i of [1, 3, 5, 7]) p.line(0x4a2a78, 0.55, [pts[0], pts[i]], 0.8);
  },
  shell: (p, f) => {
    const l = f.lift * 0.5;
    p.ell(0x3f8f3f, -10.6, -0.4 + l, 7.4, 9.6);
    p.ell(0x59b45a, -11, 0.2 + l, 5.6, 7.6);
    for (const [x, y] of [[-11.2, 2.8], [-11.2, -2.6], [-9.4, 0.2]] as Pt[]) p.ell(0x3f8f3f, x, y + l, 2.2, 2, 0.55);
    p.ell(0xa6ec9a, -13, 4.4 + l, 2, 1.2, 0.35, 0.8);
  },
};

export function drawBackArt(p: Pen, id: string, f: ArtFx): void {
  BACK_ART[id]?.(p, f);
}
