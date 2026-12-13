import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../sim/constants';
import { reduceShakeEnabled } from './camera';
import type { ThemeId } from '../sim/worlds';
import {
  BALLOONS, BALLOON_H, BALLOON_PIVOT, BALLOON_W, CABIN_SIZE, MILLS, SAIL_SIZE, cabinX, cabinY, paintBalloon,
  paintCabin, paintLandmark, paintSails, palm, turret,
} from './landmarks';

// Backdrop art (render only). Stick Fight / ROUNDS mood: every world is one dark hue family with one accent,
// 2-3 receding silhouette layers with haze between them, hard-edged translucent discs, drifting fog noise, stars.
// Not in sources: chosen (colours, counts, parallax factors, checked by eye on screenshots).
// All textures are canvas, generated once per world at half resolution (shown at scale 2); the per-frame work is a
// few position / alpha writes (parallax, fog drift, twinkle, glow pulse), no allocation.

export type LayerKind = 'hills' | 'peaks' | 'pillars' | 'girders' | 'mesas' | 'trees' | 'rocks';

export interface LayerSpec {
  kind: LayerKind;
  color: number;
  /** Baseline (average ridge height) as a fraction of the world height, from the top. */
  base: number;
  /** Ridge variation as a fraction of the world height. */
  amp: number;
  seed: number;
  /** Strength of the top light (0..1). */
  lit?: number;
  /** Lamps on top of the pillars: glow colour. */
  lamps?: number;
}

export interface BackdropSpec {
  id: ThemeId;
  sky: [number, number];
  haze: number;
  accent: number;
  far?: LayerSpec;
  mid?: LayerSpec;
  near?: LayerSpec;
  /** Sun or moon: position as fractions of the world, radius in px, hard edge or soft glow only. */
  orb?: { x: number; y: number; r: number; color: number; hard: boolean; a: number };
  extra?: 'aurora' | 'planet' | 'nebula';
  stars: number; // faint stars baked into the sky
  twinkle: number; // brighter stars that blink
  discs: number; // hard-edged translucent depth discs
  fog: { tint: number; a: number };
  /** Additive pulsing light patches: vents on the horizon (lava) or lamps (see LayerSpec.lamps). */
  vents?: number;
}

export const BACKDROPS: Record<string, BackdropSpec> = {
  grass: {
    id: 'grass', sky: [0x0a2136, 0x34847d], haze: 0x4fa79a, accent: 0xffd66b,
    far: { kind: 'hills', color: 0x1c4f52, base: 0.62, amp: 0.1, seed: 11, lit: 0.5 },
    mid: { kind: 'hills', color: 0x123a40, base: 0.74, amp: 0.09, seed: 23, lit: 0.45 },
    near: { kind: 'hills', color: 0x0c2a30, base: 0.9, amp: 0.05, seed: 37, lit: 0.3 },
    orb: { x: 0.8, y: 0.2, r: 60, color: 0xffe9a0, hard: true, a: 0.65 },
    stars: 36, twinkle: 0, discs: 3, fog: { tint: 0x9fe0cf, a: 0.1 },
  },
  jungle: {
    id: 'jungle', sky: [0x211441, 0x553f8f], haze: 0x7a5ec0, accent: 0xd8ff7a,
    far: { kind: 'trees', color: 0x382969, base: 0.44, amp: 0.1, seed: 5, lit: 0.28 },
    mid: { kind: 'trees', color: 0x211642, base: 0.53, amp: 0.12, seed: 9, lit: 0.22 },
    near: { kind: 'hills', color: 0x180f38, base: 0.92, amp: 0.05, seed: 17, lit: 0.3 },
    orb: { x: 0.24, y: 0.22, r: 76, color: 0xe2bbff, hard: true, a: 0.52 },
    stars: 30, twinkle: 0, discs: 3, fog: { tint: 0xb59cf0, a: 0.12 },
  },
  frost: {
    id: 'frost', sky: [0x0a182d, 0x264a72], haze: 0x5a92c8, accent: 0x6dffd6,
    far: { kind: 'peaks', color: 0x30557f, base: 0.6, amp: 0.2, seed: 3, lit: 0.55 },
    mid: { kind: 'peaks', color: 0x1a3a5e, base: 0.74, amp: 0.15, seed: 8, lit: 0.5 },
    near: { kind: 'hills', color: 0x12294a, base: 0.92, amp: 0.05, seed: 14, lit: 0.4 },
    orb: { x: 0.74, y: 0.2, r: 36, color: 0xe4f4ff, hard: true, a: 0.45 },
    extra: 'aurora', stars: 60, twinkle: 8, discs: 2, fog: { tint: 0xb8dcff, a: 0.13 },
  },
  canyon: {
    id: 'canyon', sky: [0x24162b, 0xb7644b], haze: 0x9e5d5f, accent: 0xffa24a,
    far: { kind: 'mesas', color: 0x3b2634, base: 0.62, amp: 0.1, seed: 4, lit: 0.4 },
    mid: { kind: 'mesas', color: 0x2a1b2a, base: 0.76, amp: 0.1, seed: 12, lit: 0.35 },
    near: { kind: 'hills', color: 0x1c1220, base: 0.93, amp: 0.04, seed: 19, lit: 0.3 },
    orb: { x: 0.76, y: 0.35, r: 106, color: 0xffb064, hard: true, a: 0.53 },
    stars: 24, twinkle: 0, discs: 2, fog: { tint: 0xe8a070, a: 0.1 },
  },
  steel: {
    id: 'steel', sky: [0x0e202f, 0x416372], haze: 0x5d7488, accent: 0x6dff8a,
    far: { kind: 'girders', color: 0x2d3b4b, base: 0.54, amp: 0.2, seed: 6, lit: 0.45 },
    mid: { kind: 'girders', color: 0x1b2631, base: 0.58, amp: 0.2, seed: 13, lit: 0.4, lamps: 0x6dff8a },
    near: { kind: 'hills', color: 0x111922, base: 0.94, amp: 0.03, seed: 21, lit: 0.2 },
    stars: 0, twinkle: 0, discs: 3, fog: { tint: 0x9fb4c8, a: 0.12 },
  },
  lava: {
    id: 'lava', sky: [0x180913, 0x552124], haze: 0x913429, accent: 0xff7a2a,
    far: { kind: 'peaks', color: 0x2e1a1d, base: 0.58, amp: 0.2, seed: 2, lit: 0.45 },
    mid: { kind: 'peaks', color: 0x1f1214, base: 0.74, amp: 0.15, seed: 7, lit: 0.4 },
    near: { kind: 'hills', color: 0x150a0c, base: 0.93, amp: 0.04, seed: 15, lit: 0.3 },
    orb: { x: 0.5, y: 1.0, r: 520, color: 0xff6a22, hard: false, a: 0.3 },
    stars: 0, twinkle: 0, discs: 2, fog: { tint: 0xff8a58, a: 0.1 }, vents: 6,
  },
  space: {
    id: 'space', sky: [0x04051a, 0x171340], haze: 0x4a3c9a, accent: 0xb9a6ff,
    mid: { kind: 'rocks', color: 0x16123a, base: 0.5, amp: 0.4, seed: 31, lit: 0.55 },
    near: { kind: 'hills', color: 0x0b0a24, base: 0.95, amp: 0.03, seed: 41, lit: 0.2 },
    extra: 'nebula', stars: 80, twinkle: 18, discs: 2, fog: { tint: 0x8a78e0, a: 0.07 },
  },
  // Moving-part worlds (research/16). Factory: amber work lamps on dark girders; castle: cold moonlit towers;
  // sky: a bright dusk above the clouds (things fall out of it).
  factory: {
    id: 'factory', sky: [0x271627, 0x814b31], haze: 0x8a6a48, accent: 0xffb838,
    far: { kind: 'girders', color: 0x3a2c22, base: 0.57, amp: 0.22, seed: 61, lit: 0.45 },
    mid: { kind: 'pillars', color: 0x261d17, base: 0.61, amp: 0.2, seed: 67, lit: 0.4, lamps: 0xffb838 },
    near: { kind: 'hills', color: 0x17110d, base: 0.95, amp: 0.02, seed: 71, lit: 0.2 },
    stars: 0, twinkle: 0, discs: 3, fog: { tint: 0xd8a870, a: 0.12 }, vents: 4,
  },
  castle: {
    id: 'castle', sky: [0x0a0c1c, 0x2a2f52], haze: 0x5a6296, accent: 0xa8c4ff,
    far: { kind: 'pillars', color: 0x262b4c, base: 0.49, amp: 0.25, seed: 81, lit: 0.3 },
    mid: { kind: 'pillars', color: 0x181c36, base: 0.58, amp: 0.22, seed: 87, lit: 0.3, lamps: 0xffc070 },
    near: { kind: 'hills', color: 0x0e1124, base: 0.94, amp: 0.03, seed: 93, lit: 0.3 },
    orb: { x: 0.78, y: 0.2, r: 79, color: 0xeef2ff, hard: true, a: 0.58 },
    stars: 50, twinkle: 10, discs: 2, fog: { tint: 0xaab8ff, a: 0.12 },
  },
  sky: {
    id: 'sky', sky: [0x202b59, 0xab6270], haze: 0xe79a8a, accent: 0xffe08a,
    far: { kind: 'hills', color: 0xc97a7a, base: 0.78, amp: 0.05, seed: 101, lit: 0.7 },
    mid: { kind: 'hills', color: 0xa65e72, base: 0.88, amp: 0.05, seed: 107, lit: 0.6 },
    near: { kind: 'hills', color: 0x7a4462, base: 0.97, amp: 0.03, seed: 113, lit: 0.5 },
    orb: { x: 0.34, y: 0.435, r: 89, color: 0xffbf7e, hard: true, a: 0.5 },
    stars: 14, twinkle: 4, discs: 4, fog: { tint: 0xffe0c8, a: 0.16 },
  },
};

// ---------- helpers ----------

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function css(c: number, a = 1): string {
  return `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
}

function mix(a: number, b: number, t: number): number {
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return (r << 16) | (g << 8) | bl;
}

const PAD_X = 80;
const PAD_Y = 40;
const TW = WORLD_W + PAD_X * 2; // texture size in world units
const TH = WORLD_H + PAD_Y * 2;
const RES = 0.5; // texture pixels per world unit

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number): { ctx: CanvasRenderingContext2D; refresh: () => void } | null {
  if (scene.textures.exists(key)) return null;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return null;
  return { ctx: tex.getContext(), refresh: () => tex.refresh() };
}

/** Context drawing in world units (x -PAD_X..WORLD_W+PAD_X, y -PAD_Y..WORLD_H+PAD_Y). */
function worldCtx(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(RES, 0, 0, RES, PAD_X * RES, PAD_Y * RES);
}

const FOG_SIZE = 256;

/** Shared textures: soft glow, dot, horizontally tileable fog noise. */
export function ensureEmissiveTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists('e_glow')) {
    const t = canvasTex(scene, 'e_glow', 64, 64);
    if (t) {
      const g = t.ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.6, 'rgba(255,255,255,0.14)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      t.ctx.fillStyle = g;
      t.ctx.fillRect(0, 0, 64, 64);
      t.refresh();
    }
  }
  if (!scene.textures.exists('e_dot')) {
    const t = canvasTex(scene, 'e_dot', 32, 32);
    if (t) {
      const g = t.ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.7, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      t.ctx.fillStyle = g;
      t.ctx.fillRect(0, 0, 32, 32);
      t.refresh();
    }
  }
  if (!scene.textures.exists('e_fog')) {
    const t = canvasTex(scene, 'e_fog', FOG_SIZE, FOG_SIZE);
    if (t) {
      const N = FOG_SIZE;
      const rnd = mulberry32(1234);
      const octs = [4, 8, 16, 32];
      const lat = octs.map((n) => {
        const a = new Float32Array(n * n);
        for (let i = 0; i < a.length; i++) a[i] = rnd();
        return a;
      });
      const img = t.ctx.createImageData(N, N);
      for (let y = 0; y < N; y++) {
        // The texture covers one cloud bank vertically. Feather both ends so even
        // a bright sky never shows the rectangular edge of a moving TileSprite.
        const edge = Math.min(1, Math.min(y, N - 1 - y) / (N * 0.3));
        const envelope = edge * edge * (3 - 2 * edge);
        for (let x = 0; x < N; x++) {
          let v = 0;
          let amp = 0.5;
          let norm = 0;
          for (let o = 0; o < octs.length; o++) {
            const n = octs[o];
            const fx = (x / N) * n;
            const fy = (y / N) * n;
            const x0 = Math.floor(fx);
            const y0 = Math.floor(fy);
            let tx = fx - x0;
            let ty = fy - y0;
            tx = tx * tx * (3 - 2 * tx);
            ty = ty * ty * (3 - 2 * ty);
            const a = lat[o];
            const x1 = (x0 + 1) % n;
            const y1 = (y0 + 1) % n;
            const top = a[y0 * n + x0] * (1 - tx) + a[y0 * n + x1] * tx;
            const bot = a[y1 * n + x0] * (1 - tx) + a[y1 * n + x1] * tx;
            v += amp * (top * (1 - ty) + bot * ty);
            norm += amp;
            amp *= 0.5;
          }
          v /= norm;
          const al = Math.pow(Math.max(0, Math.min(1, (v - 0.38) * 2.6)), 1.3);
          const i = (y * N + x) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
          img.data[i + 3] = Math.round(al * envelope * 255);
        }
      }
      t.ctx.putImageData(img, 0, 0);
      t.refresh();
    }
  }
}

// ---------- sky ----------

function drawSky(ctx: CanvasRenderingContext2D, sp: BackdropSpec): void {
  const rnd = mulberry32(sp.sky[0] ^ 0x51ed);
  worldCtx(ctx);
  const g = ctx.createLinearGradient(0, -PAD_Y, 0, WORLD_H + PAD_Y);
  g.addColorStop(0, css(sp.sky[0]));
  g.addColorStop(1, css(sp.sky[1]));
  ctx.fillStyle = g;
  ctx.fillRect(-PAD_X, -PAD_Y, TW, TH);

  // Hard-edged translucent depth discs (Stick Fight): a lighter and a darker one, big and soft in value.
  for (let i = 0; i < sp.discs; i++) {
    const r = 120 + rnd() * 220;
    const x = rnd() * WORLD_W;
    const y = WORLD_H * (0.15 + rnd() * 0.5);
    ctx.fillStyle = css(i % 2 ? sp.sky[0] : mix(sp.sky[1], sp.haze, 0.5), i % 2 ? 0.09 : 0.055);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  if (sp.extra === 'nebula') {
    ctx.globalCompositeOperation = 'lighter';
    const cols = [0x3b1d8a, 0x1b3a8f, 0x6a2a8f, 0x1b5a8f];
    for (let i = 0; i < 6; i++) {
      const x = rnd() * WORLD_W;
      const y = WORLD_H * (0.1 + rnd() * 0.7);
      const r = 220 + rnd() * 260;
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, css(cols[i % cols.length], 0.35));
      rg.addColorStop(1, css(cols[i % cols.length], 0));
      ctx.fillStyle = rg;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  if (sp.orb) {
    const o = sp.orb;
    const x = o.x * WORLD_W;
    const y = o.y * WORLD_H;
    ctx.globalCompositeOperation = 'lighter';
    const rg = ctx.createRadialGradient(x, y, 0, x, y, o.r * (o.hard ? 3.2 : 1));
    rg.addColorStop(0, css(o.color, o.hard ? o.a * 0.55 : o.a));
    rg.addColorStop(1, css(o.color, 0));
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, y, o.r * (o.hard ? 3.2 : 1), 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    if (o.hard) {
      ctx.fillStyle = css(o.color, o.a);
      ctx.beginPath(); ctx.arc(x, y, o.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  if (sp.extra === 'aurora') {
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) {
      const col = k === 1 ? 0x7a8cff : sp.accent;
      const y0 = WORLD_H * (0.12 + k * 0.07);
      const ph = rnd() * 6;
      for (let x = -PAD_X; x < WORLD_W + PAD_X; x += 5) {
        const top = y0 + Math.sin(x * 0.006 + ph) * 38 + Math.sin(x * 0.017 + ph * 2) * 12;
        const len = 150 + Math.sin(x * 0.01 + ph * 3) * 50;
        const a = 0.17 * (0.6 + 0.4 * Math.sin(x * 0.02 + ph));
        const lg = ctx.createLinearGradient(0, top, 0, top + len);
        lg.addColorStop(0, css(col, a * 0.3));
        lg.addColorStop(0.15, css(col, a));
        lg.addColorStop(1, css(col, 0));
        ctx.fillStyle = lg;
        ctx.fillRect(x, top, 5, len);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // Faint stars (about 66 per screen on the starry worlds), two sizes.
  for (let i = 0; i < sp.stars; i++) {
    const big = rnd() < 0.2;
    const s = big ? 2.4 : 1.4;
    ctx.fillStyle = css(0xffffff, (big ? 0.55 : 0.3) + rnd() * 0.3);
    const x = rnd() * WORLD_W;
    const y = rnd() * WORLD_H * (sp.extra === 'nebula' ? 0.95 : 0.5);
    ctx.fillRect(x, y, s, s);
  }
  paintLandmark(ctx, sp.id);
}

/** Adds fine noise to hide the 8-bit bands of the dark gradients. */
function dither(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let s = 0x9e3779b9;
  for (let i = 0; i < d.length; i += 4) {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d);
    const n = ((s >>> 28) & 3) - 1.5;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

// ---------- silhouette layers ----------

interface Anchor { x: number; y: number }

function drawLayer(ctx: CanvasRenderingContext2D, L: LayerSpec, sp: BackdropSpec): Anchor[] {
  const rnd = mulberry32(L.seed * 7919);
  const anchors: Anchor[] = [];
  worldCtx(ctx);
  const W0 = -PAD_X;
  const W1 = WORLD_W + PAD_X;
  const yb = L.base * WORLD_H;
  const A = L.amp * WORLD_H;
  const bottom = WORLD_H + PAD_Y;

  // Mist behind the silhouettes: rises from the ridge line.
  const mist = ctx.createLinearGradient(0, yb - A - 140, 0, bottom);
  mist.addColorStop(0, css(sp.haze, 0));
  mist.addColorStop(0.6, css(sp.haze, 0.28));
  mist.addColorStop(1, css(sp.haze, 0.06));
  ctx.fillStyle = mist;
  ctx.fillRect(W0, yb - A - 140, TW, bottom - yb + A + 140);

  ctx.fillStyle = css(L.color);
  const shade = css(0x000000, 0.2);
  const lit = css(mix(L.color, 0xffffff, 0.35), 0.1);

  const ridgeY = (x: number): number => {
    // Sum of sines with a per-layer phase; hills and peaks share it, peaks add a zigzag.
    const p = L.seed;
    return yb + (Math.sin(x * 0.0042 + p) * 0.55 + Math.sin(x * 0.0113 + p * 2.3) * 0.3 + Math.sin(x * 0.027 + p * 5.1) * 0.15) * A;
  };

  switch (L.kind) {
    case 'hills': {
      ctx.beginPath(); ctx.moveTo(W0, bottom);
      for (let x = W0; x <= W1; x += 10) ctx.lineTo(x, ridgeY(x));
      ctx.lineTo(W1, bottom); ctx.closePath(); ctx.fill();
      break;
    }
    case 'peaks': {
      const pts: Anchor[] = [];
      let x = W0 - 40;
      let up = true;
      while (x < W1 + 80) {
        const y = up ? yb - A * (0.35 + rnd() * 0.75) : yb + A * (0.1 + rnd() * 0.5);
        pts.push({ x, y });
        x += (up ? 60 : 50) + rnd() * 90;
        up = !up;
      }
      ctx.beginPath(); ctx.moveTo(W0 - 40, bottom);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.lineTo(W1 + 80, bottom); ctx.closePath(); ctx.fill();
      // Faceted low-poly shading: the right face of every peak is darker, a left sliver is lighter.
      for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i];
        if (p.y > yb - A * 0.2) continue;
        const l = pts[i - 1];
        const r = pts[i + 1];
        ctx.fillStyle = shade;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(r.x, r.y); ctx.lineTo(p.x - (p.x - r.x) * 0.02, Math.max(l.y, r.y) + 20); ctx.closePath(); ctx.fill();
        ctx.fillStyle = lit;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(l.x, l.y); ctx.lineTo(p.x + (l.x - p.x) * 0.3, Math.max(l.y, r.y) + 10); ctx.closePath(); ctx.fill();
        if (sp.id === 'frost') {
          const cap = Math.min(36, (l.y - p.y) * 0.33, (r.y - p.y) * 0.33);
          const left = p.x + (l.x - p.x) * cap / (l.y - p.y);
          const right = p.x + (r.x - p.x) * cap / (r.y - p.y);
          ctx.fillStyle = css(0x97caff, 0.28);
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(right, p.y + cap);
          ctx.lineTo(p.x, p.y + cap * 0.61); ctx.lineTo(p.x - 5, p.y + cap * 0.82);
          ctx.lineTo(left, p.y + cap); ctx.closePath(); ctx.fill();
        }
      }
      break;
    }
    case 'mesas': {
      let x = W0 - 60;
      while (x < W1) {
        const w = 120 + rnd() * 160;
        const top = yb - A * (0.4 + rnd() * 0.9);
        ctx.fillStyle = css(L.color);
        ctx.beginPath(); ctx.moveTo(x - 25, bottom); ctx.lineTo(x, top + 24);
        ctx.lineTo(x + 8, top); ctx.lineTo(x + w - 13, top); ctx.lineTo(x + w, top + 15);
        ctx.lineTo(x + w + 32, bottom); ctx.closePath(); ctx.fill();
        // second tier
        const w2 = w * (0.4 + rnd() * 0.25);
        const top2 = top - 24 - rnd() * 26;
        const x2 = x + (w - w2) * (0.2 + rnd() * 0.6);
        ctx.beginPath(); ctx.moveTo(x2 - 7, top + 2); ctx.lineTo(x2 + 9, top2);
        ctx.lineTo(x2 + w2 - 10, top2); ctx.lineTo(x2 + w2 + 8, top + 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = shade;
        ctx.fillRect(x + w * 0.72, top, w * 0.2, bottom - top);
        ctx.fillRect(x2 + w2 * 0.7, top2, w2 * 0.17, top - top2);
        x += w - 10 + rnd() * 70;
      }
      break;
    }
    case 'pillars':
    case 'girders': {
      const pts: { x: number; w: number; top: number }[] = [];
      let x = W0 + rnd() * 40;
      while (x < W1) {
        const w = 26 + rnd() * 44;
        const top = L.kind === 'girders' ? yb - A * (0.5 + rnd() * 0.5) : yb - A * (0.2 + rnd() * 1.0);
        pts.push({ x, w, top });
        x += w + 70 + rnd() * 130;
      }
      ctx.fillStyle = css(L.color);
      for (const [index, p] of pts.entries()) {
        ctx.fillRect(p.x, p.top, p.w, bottom - p.top);
        ctx.fillRect(p.x - 5, p.top, p.w + 10, 9); // cap
        if (sp.id === 'castle') turret(ctx, p.x, p.top, p.w, css(L.color), L === sp.far || index % 2 === 0);
        ctx.fillStyle = shade; ctx.fillRect(p.x + p.w * 0.66, p.top + 9, p.w * 0.34, bottom - p.top); ctx.fillStyle = css(L.color);
        if (L.lamps) anchors.push({ x: p.x + p.w / 2, y: p.top + 14 });
      }
      if (sp.id === 'castle' && L === sp.far) {
        // Recessed archways keep the sky visible between the watchtowers.
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1];
          const x0 = a.x + a.w, x1 = b.x;
          const y = Math.max(a.top, b.top) + 60;
          ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.lineTo(x1, y + 112);
          ctx.bezierCurveTo(x1, y - 5, x0, y - 5, x0, y + 112);
          ctx.closePath(); ctx.fill();
          for (let x = x0 + 5; x < x1 - 12; x += 23) ctx.fillRect(x, y - 10, 12, 12);
        }
      }
      if (L.kind === 'girders') {
        // Cross beams and braces between neighbours.
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const y0 = Math.max(a.top, b.top) + 50 + rnd() * 80;
          const y1 = y0 + 70 + rnd() * 60;
          ctx.fillStyle = css(L.color);
          ctx.fillRect(a.x + a.w, y0, b.x - a.x - a.w, 9);
          ctx.fillRect(a.x + a.w, y1, b.x - a.x - a.w, 9);
          ctx.strokeStyle = css(L.color); ctx.lineWidth = 6;
          ctx.beginPath(); ctx.moveTo(a.x + a.w, y0 + 9); ctx.lineTo(b.x, y1); ctx.stroke();
        }
      }
      break;
    }
    case 'trees': {
      for (let x = W0 + rnd() * 60; x < W1; x += 125 + rnd() * 146) {
        const y = yb + (rnd() - 0.5) * A * 1.6;
        palm(ctx, x, y, 0.78 + rnd() * 0.4, css(L.color), rnd() < 0.5 ? 1 : -1);
      }
      if (L === sp.mid) {
        palm(ctx, 29, 158, 1.45, css(L.color), 1);
        palm(ctx, 1184, 168, 1.29, css(L.color), -1);
      }
      break;
    }
    case 'rocks': {
      // Floating asteroids: noisy discs at several sizes.
      for (let i = 0; i < 9; i++) {
        const cx = rnd() * WORLD_W;
        const cy = yb + (rnd() - 0.5) * A * 2;
        const r = 16 + rnd() * 48;
        const n = 8;
        ctx.fillStyle = css(L.color);
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const rr = r * (0.7 + rnd() * 0.45);
          if (k === 0) ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          else ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = lit;
        ctx.beginPath(); ctx.arc(cx - r * 0.25, cy - r * 0.3, r * 0.5, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
  }

  // Top light and haze, only where there is silhouette.
  ctx.globalCompositeOperation = 'source-atop';
  const lt = L.lit ?? 0.4;
  const tl = ctx.createLinearGradient(0, yb - A - 60, 0, yb + A * 0.6 + 40);
  tl.addColorStop(0, css(mix(L.color, sp.accent, 0.35), lt * 0.55));
  tl.addColorStop(1, css(L.color, 0));
  ctx.fillStyle = tl;
  ctx.fillRect(W0 - 40, -PAD_Y, TW + 120, TH);
  const hz = ctx.createLinearGradient(0, yb - A * 0.3, 0, bottom);
  hz.addColorStop(0, css(sp.haze, 0));
  hz.addColorStop(1, css(sp.haze, 0.38));
  ctx.fillStyle = hz;
  ctx.fillRect(W0 - 40, -PAD_Y, TW + 120, TH);
  ctx.globalCompositeOperation = 'source-over';
  return anchors;
}

// ---------- scene objects ----------

interface Par { o: Phaser.GameObjects.GameObject & { x: number; y: number }; x: number; y: number; f: number }
interface Pulse { o: Phaser.GameObjects.Image; a: number; amp: number; speed: number; ph: number }
interface Twinkle { o: Phaser.GameObjects.Image; a: number; speed: number; ph: number }
interface Drift { s: Phaser.GameObjects.TileSprite; vx: number }

interface Live {
  scene: Phaser.Scene;
  layer: Phaser.GameObjects.Container;
  fn: (time: number, delta: number) => void;
}
let live: Live | null = null;
const ANCHORS: Record<string, Anchor[]> = {}; // lamp positions per generated layer texture (survive a rebuild)

function stop(): void {
  if (!live) return;
  live.scene.events.off(Phaser.Scenes.Events.UPDATE, live.fn);
  live.layer.off(Phaser.GameObjects.Events.DESTROY, stop);
  live = null;
}

/** Creates (once) the canvas texture of one backdrop part ('sky', 'far', 'mid', 'near'): the expensive step, 20-140 ms. */
function ensureBackdropTex(scene: Phaser.Scene, sp: BackdropSpec, n: string): void {
  const key = `bd_${sp.id}_${n}`;
  const px = Math.round(RES * TW);
  const py = Math.round(RES * TH);
  if (n === 'sky') {
    const sky = canvasTex(scene, key, px, py);
    if (sky) { drawSky(sky.ctx, sp); dither(sky.ctx, px, py); sky.refresh(); }
    if (sp.id === 'grass') {
      const sails = canvasTex(scene, 'bd_mill_sails', SAIL_SIZE, SAIL_SIZE);
      if (sails) { paintSails(sails.ctx); sails.refresh(); }
    } else if (sp.id === 'frost') {
      const cabin = canvasTex(scene, 'bd_cabin', CABIN_SIZE, CABIN_SIZE);
      if (cabin) { paintCabin(cabin.ctx); cabin.refresh(); }
    } else if (sp.id === 'sky') {
      const balloon = canvasTex(scene, 'bd_balloon', BALLOON_W, BALLOON_H);
      if (balloon) { paintBalloon(balloon.ctx); balloon.refresh(); }
    }
    return;
  }
  const L = sp[n as 'far' | 'mid' | 'near'];
  if (!L) return;
  const t = canvasTex(scene, key, px, py);
  if (t) { ANCHORS[key] = drawLayer(t.ctx, L, sp); t.refresh(); }
}

const PARTS = ['sky', 'far', 'mid', 'near'];

/**
 * Builds the backdrop textures one part per call, so the 20-140 ms of canvas drawing and upload per part is spread over
 * idle moments (menu, card pick) instead of landing on the first round of a world. `first` is built before the rest.
 * Returns false when every part of every world exists.
 */
export function warmBackdropStep(scene: Phaser.Scene, first?: string): boolean {
  const ids = Object.keys(BACKDROPS);
  if (!scene.textures.exists('e_fog')) { ensureEmissiveTextures(scene); return true; }
  if (first && BACKDROPS[first]) ids.unshift(first);
  for (const id of ids) {
    const sp = BACKDROPS[id];
    for (const n of PARTS) {
      if (n !== 'sky' && !sp[n as 'far' | 'mid' | 'near']) continue;
      if (scene.textures.exists(`bd_${id}_${n}`)) continue;
      ensureBackdropTex(scene, sp, n);
      return true;
    }
  }
  return false;
}

/** Builds the backdrop of one world into `layer` and starts its per-frame animation (parallax, fog drift, twinkle, pulse). */
export function buildBackdrop(scene: Phaser.Scene, layer: Phaser.GameObjects.Container, sp: BackdropSpec): void {
  stop();
  ensureEmissiveTextures(scene);
  const key = (n: string) => `bd_${sp.id}_${n}`;

  ensureBackdropTex(scene, sp, 'sky');
  const layers: [string, LayerSpec | undefined][] = [['far', sp.far], ['mid', sp.mid], ['near', sp.near]];
  const lampAnchors: Record<string, Anchor[]> = {};
  for (const [n, L] of layers) {
    if (!L) continue;
    ensureBackdropTex(scene, sp, n);
    lampAnchors[n] = ANCHORS[key(n)] ?? [];
  }

  const par: Par[] = [];
  const pulses: Pulse[] = [];
  const twinkles: Twinkle[] = [];
  const drifts: Drift[] = [];
  const add = <T extends Phaser.GameObjects.GameObject & { x: number; y: number }>(o: T, f: number): T => {
    layer.add(o);
    par.push({ o, x: o.x, y: o.y, f });
    return o;
  };
  const glow = (x: number, y: number, r: number, color: number, a: number, f: number, amp = 0.3, speed = 1, sx = 1, sy = 1) => {
    const g = scene.add.image(x, y, 'e_glow').setBlendMode(Phaser.BlendModes.ADD).setTint(color).setAlpha(a);
    g.setScale((r / 32) * sx, (r / 32) * sy);
    layer.add(g);
    par.push({ o: g, x, y, f });
    pulses.push({ o: g, a, amp, speed, ph: x * 0.013 });
    return g;
  };

  // Sky first, then far -> near. The image covers the world plus the parallax margin.
  const img = (k: string) => scene.add.image(-PAD_X, -PAD_Y, k).setOrigin(0).setScale(1 / RES);
  add(img(key('sky')), 0.02);
  const mills = sp.id === 'grass' ? MILLS.map(m => add(scene.add.image(m.x, m.y, 'bd_mill_sails')
    .setScale(m.size).setRotation(m.angle), 0.02)) : [];
  const balloons = sp.id === 'sky' ? BALLOONS.map(b => add(scene.add.image(b.x, b.y, 'bd_balloon')
    .setOrigin(0.5, BALLOON_PIVOT / BALLOON_H).setScale(b.size), 0.04)) : [];
  const cabins = sp.id === 'frost' ? [0.29, 0.74].map(offset => {
    const car = scene.add.image(cabinX(offset), cabinY(offset), 'bd_cabin').setOrigin(0.5, 0);
    layer.add(car);
    return { car, offset };
  }) : [];

  // Fog sheets: tileable noise, drifting slowly; one far (behind the mid layer), one near (in front of it).
  const fog = (a: number, scale: number, vx: number, y: number, h: number) => {
    const s = scene.add.tileSprite(-PAD_X, y, TW, h, 'e_fog').setOrigin(0).setTint(sp.fog.tint).setAlpha(a);
    s.setTileScale(scale, h / FOG_SIZE);
    s.tilePositionX = (sp.sky[0] + drifts.length * 93) % FOG_SIZE;
    layer.add(s);
    par.push({ o: s, x: s.x, y: s.y, f: 0.1 });
    drifts.push({ s, vx });
    return s;
  };

  // Brighter twinkling stars (two sizes), a few pulses of light on top of the sky.
  const rs = mulberry32(sp.sky[1]);
  for (let i = 0; i < sp.twinkle; i++) {
    const big = i % 3 === 0;
    const s = scene.add.image(rs() * WORLD_W, rs() * WORLD_H * (sp.extra === 'nebula' ? 0.92 : 0.5), 'e_dot')
      .setScale(big ? 0.17 : 0.09).setTint(big ? 0xdfe6ff : 0xffffff).setAlpha(0.6);
    add(s, 0.05);
    twinkles.push({ o: s, a: big ? 0.9 : 0.6, speed: 0.8 + rs() * 2, ph: rs() * 6 });
  }

  if (sp.far) { add(img(key('far')), 0.05); }
  fog(sp.fog.a * 0.7, 3.2, 6, WORLD_H * 0.35, WORLD_H * 0.6);
  if (sp.mid) {
    add(img(key('mid')), 0.1);
    if (sp.mid.lamps) {
      for (const p of lampAnchors['mid'] ?? []) {
        glow(p.x, p.y + 6, 52, sp.mid.lamps, 0.4, 0.1, 0.25, 0.6 + (p.x % 7) * 0.1);
        glow(p.x, p.y + 4, 11, 0xffffff, 0.68, 0.1, 0.1, 1.2);
      }
    }
  }
  if (sp.vents) {
    for (let i = 0; i < sp.vents; i++) {
      const x = ((i + 0.5) / sp.vents) * WORLD_W + (rs() - 0.5) * 120;
      glow(x, WORLD_H * 0.92, 60, sp.accent, 0.25, 0.1, 0.4, 0.5 + rs() * 0.6, 2.4, 0.7);
    }
  }
  fog(sp.fog.a, 4.5, -10, WORLD_H * 0.5, WORLD_H * 0.55);
  if (sp.near) add(img(key('near')), 0.18);
  // A thin low mist along the ground line.
  fog(sp.fog.a * 1.2, 5, 14, WORLD_H * 0.78, WORLD_H * 0.3);

  const cam = scene.cameras.main;
  const t0 = { t: 0 };
  const fn = (_time: number, delta: number): void => {
    if (reduceShakeEnabled()) return;
    const dt = Math.min(delta, 100) / 1000;
    t0.t += dt;
    const t = t0.t;
    for (let i = 0; i < mills.length; i++) mills[i].rotation += dt * (0.13 + i * 0.06);
    // Parallax: layers shift with the camera's offset from the arena centre (far layers less).
    const cx = cam.scrollX + cam.width / 2 - WORLD_W / 2;
    const cy = cam.scrollY + cam.height / 2 - WORLD_H / 2;
    for (let i = 0; i < cabins.length; i++) {
      const { car, offset } = cabins[i];
      const u = (offset + t / 120) % 1;
      car.x = cabinX(u) + cx * 0.02;
      car.y = cabinY(u) + cy * 0.01;
    }
    for (let i = 0; i < par.length; i++) {
      const p = par[i];
      p.o.x = p.x + cx * p.f;
      p.o.y = p.y + cy * p.f * 0.5;
    }
    // Offset the three balloons from their parallax anchors, without accumulating drift.
    for (let i = 0; i < balloons.length; i++) {
      const phase = t * (0.36 + i * 0.047) + i * 2.35;
      balloons[i].y += Math.sin(phase) * (9 - i * 2);
      balloons[i].rotation = Math.sin(phase * 0.7) * 0.035;
    }
    for (let i = 0; i < drifts.length; i++) {
      const d = drifts[i];
      d.s.tilePositionX += d.vx * dt;
    }
    for (let i = 0; i < twinkles.length; i++) {
      const w = twinkles[i];
      w.o.alpha = w.a * (0.45 + 0.55 * Math.max(0, Math.sin(t * w.speed + w.ph)));
    }
    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      p.o.alpha = p.a * (1 - p.amp + p.amp * (0.5 + 0.5 * Math.sin(t * p.speed * 2 + p.ph)));
    }
  };
  scene.events.on(Phaser.Scenes.Events.UPDATE, fn);
  live = { scene, layer, fn };
  layer.once(Phaser.GameObjects.Events.DESTROY, stop);
}

export function stopBackdrop(): void {
  stop();
}
