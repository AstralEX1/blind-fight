import Phaser from 'phaser';
import { Dims, PT, Pt } from '../stickman/rig';
import { Skin, mix } from './skins';
import { CosmeticFx, Look } from './cosmetics';
import { Pen, artFx, drawBackArt, drawBodyArt, drawFaceArt, drawHandArt, drawHatArt, drawMouthArt } from './cosmetics-art';
import type { Slot } from './cosmetics';

// Kenney-style alien drawn on the active-ragdoll rig (research/11-kenney-aliens.md).
// Look (copied from "Platformer Art Extended Enemies", CC0): one bean-shaped body from the hips to the
// top of the head, a bean whose rounded top is the head,
// dark-shade face features, light spots on the belly, short thick limbs, no outlines.
// Rig mapping: pelvis = bottom of the bean, chest = shoulder line, head point = helmet centre.
// The bean follows a quadratic curve pelvis -> chest -> head, so the springy rig bends it like jelly.
// All face sizes scale with the helmet radius (k = R / 12.5, the radius the face was designed at).

type G = Phaser.GameObjects.Graphics;
type V = { x: number; y: number };

/** The fields of FighterView this renderer reads. */
export interface AlienPose {
  rig: { pts: Pt[] };
  dim: Dims;
  face: 1 | -1;
  flash: number;
  dead: boolean;
  gunDir: number;
  time: number;
  hurtT: number;
  blinkT: number;
  sway: { x: number };
  airUp: boolean;
  /** Body width factor from the squash / stretch (1 = rest). */
  sx?: number;
  /** Cosmetics (hat, face item, back item) and the spring state of their loose parts. Visual only. */
  look?: Look | null;
  cfx?: CosmeticFx;
}

const WHITE = 0xffffff;
const BLUSH = 0xff8fb1;

/** Local frame: +lx toward the facing side, +ly down along the body axis. */
class Frame {
  rx: number; ry: number;
  constructor(public ox: number, public oy: number, public ux: number, public uy: number, public f: number) {
    this.rx = -uy * f; this.ry = ux * f;
  }
  p(lx: number, ly: number): V {
    return { x: this.ox + this.rx * lx - this.ux * ly, y: this.oy + this.ry * lx - this.uy * ly };
  }
  /** World direction -> local (lx, ly). */
  local(dx: number, dy: number): V {
    return { x: dx * this.rx + dy * this.ry, y: -(dx * this.ux + dy * this.uy) };
  }
}

function unit(dx: number, dy: number, fx = 0, fy = -1): V {
  const d = Math.hypot(dx, dy);
  return d > 1e-4 ? { x: dx / d, y: dy / d } : { x: fx, y: fy };
}

/** Filled capsule with different end radii (fill style must be set). */
function capsule(g: G, a: V, ra: number, b: V, rb: number): void {
  g.fillCircle(a.x, a.y, ra);
  g.fillCircle(b.x, b.y, rb);
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d < 1e-3) return;
  const nx = -(b.y - a.y) / d;
  const ny = (b.x - a.x) / d;
  // Convex quad as two triangles: no earcut triangulation per frame (render optimisation, same pixels).
  const x0 = a.x + nx * ra; const y0 = a.y + ny * ra; const x1 = b.x + nx * rb; const y1 = b.y + ny * rb;
  const x2 = b.x - nx * rb; const y2 = b.y - ny * rb; const x3 = a.x - nx * ra; const y3 = a.y - ny * ra;
  g.fillTriangle(x0, y0, x1, y1, x2, y2);
  g.fillTriangle(x0, y0, x2, y2, x3, y3);
}

/** Convex polygon as a triangle fan (fill style must be set). Cheaper than fillPoly: Phaser runs earcut on every path. */
function fillConvex(g: G, pts: V[]): void {
  for (let i = 1; i + 1 < pts.length; i++) g.fillTriangle(pts[0].x, pts[0].y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
}

/** Filled polygon (fill style must be set). Phaser's fillPoints wants Vector2 objects; plain points are enough here. */
function fillPoly(g: G, pts: V[]): void {
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  g.closePath();
  g.fillPath();
}

/** Arc points in a local frame (angles in the frame: 0 = +lx, PI/2 = down). */
function arc(F: Frame, cx: number, cy: number, r: number, a0: number, a1: number, n = 10): V[] {
  const out: V[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    out.push(F.p(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  return out;
}

function stroke(g: G, pts: V[], w: number, col: number, alpha = 1): void {
  g.lineStyle(w, col, alpha);
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  g.strokePath();
}

function disc(g: G, p: V, r: number, col: number, alpha = 1): void {
  g.fillStyle(col, alpha);
  g.fillCircle(p.x, p.y, r);
}

/** Point on a circle around the helmet centre; th = 0 is straight up the body axis, + toward screen-right of the axis. */
function polar(H: V, up: V, th: number, r: number): V {
  const rx = -up.y; const ry = up.x;
  return { x: H.x + (up.x * Math.cos(th) + rx * Math.sin(th)) * r, y: H.y + (up.y * Math.cos(th) + ry * Math.sin(th)) * r };
}

/**
 * Draws everything behind the gun: legs, off arm, body, face, helmet, gun arm.
 * The caller then draws the gun and calls drawAlienFront (the gun hand on the grip).
 */
export function drawAlienBack(g: G, v: AlienPose, s: Skin): void {
  const P = v.rig.pts;
  const D = v.dim;
  const R = D.head;
  const k = R / 12.5;
  const white = v.flash > 0;
  const body = white ? WHITE : s.body;
  const back = white ? WHITE : mix(s.body, s.dark, 0.28);
  // Squash / stretch (fighter.ts): the body width follows, the helmet stays round.
  const wd = 1 + ((v.sx ?? 1) - 1) * 0.7;
  const limbR = D.line / 2 * wd;

  const pel = P[PT.PELVIS]; const ch = P[PT.CHEST]; const hd = P[PT.HEAD];
  const upL = unit(ch.x - pel.x, ch.y - pel.y);
  const up = unit(hd.x - ch.x, hd.y - ch.y, upL.x, upL.y);

  // ---- cosmetics (visual only): back item behind everything ----
  const look = v.look;
  const afx = artFx(v.cfx, v.face, v.airUp);
  const pen = (slot: Slot, o: V, u: V): Pen => new Pen(g, o.x, o.y, u.x, u.y, v.face, k, white, look?.tint?.[slot] ?? 0);
  if (look && look.back !== 'none') drawBackArt(pen('back', { x: (pel.x + ch.x) / 2, y: (pel.y + ch.y) / 2 }, upL), look.back, afx);

  // ---- legs: thick, a rounded boot pointing forward ----
  const foot = (knee: Pt, ft: Pt, col: number) => {
    g.fillStyle(col, 1);
    const fp = { x: ft.x, y: ft.y - limbR * 0.9 };
    capsule(g, pel, limbR * 1.05, knee, limbR);
    capsule(g, knee, limbR, fp, limbR * 0.95);
    const dir = v.dead ? unit(fp.x - knee.x, fp.y - knee.y) : { x: v.face, y: 0 };
    const toe = v.dead ? { x: fp.x + dir.y * v.face * 2.6 * k, y: fp.y - dir.x * v.face * 2.6 * k } : { x: fp.x + v.face * 2.6 * k, y: fp.y + 0.3 };
    capsule(g, { x: fp.x - (toe.x - fp.x) * 0.35, y: fp.y - (toe.y - fp.y) * 0.35 }, limbR * 1.05, toe, limbR * 0.95);
  };
  // The leg whose foot is behind (relative to the facing) is drawn first and shaded.
  const lBehind = (P[PT.FOOT_L].x - P[PT.FOOT_R].x) * v.face < 0;
  if (lBehind) { foot(P[PT.KNEE_L], P[PT.FOOT_L], back); foot(P[PT.KNEE_R], P[PT.FOOT_R], body); }
  else { foot(P[PT.KNEE_R], P[PT.FOOT_R], back); foot(P[PT.KNEE_L], P[PT.FOOT_L], body); }

  // ---- off arm, behind the body ----
  g.fillStyle(back, 1);
  capsule(g, ch, limbR * 0.9, P[PT.ELB_B], limbR * 0.85);
  capsule(g, P[PT.ELB_B], limbR * 0.85, P[PT.HAND_B], limbR * 1.05);
  if (look && look.hands !== 'none') drawHandArt(pen('hands', P[PT.HAND_B], unit(P[PT.HAND_B].x - P[PT.ELB_B].x, P[PT.HAND_B].y - P[PT.ELB_B].y)), look.hands, afx, true);

  // ---- helmet accessories that sit behind the ring (horns, ears) ----
  const hasX = (e: Skin['extra'][number]) => s.extra.includes(e);
  if (hasX('horns') && !(look && look.hat !== 'none')) { // a hat replaces horns and ears
    // Two short devil horns on the helmet, curving up and out (the outer edge bulges).
    g.fillStyle(white ? WHITE : s.dark, 1);
    const sw = v.sway.x * 0.15;
    for (const sd of [-1, 1]) {
      const a = polar(hd, up, sd * 0.32, R * 0.96); const b = polar(hd, up, sd * 0.86, R * 0.96);
      const outer = polar(hd, up, sd * 0.78 + sw, R * 1.28);
      const tip = polar(hd, up, sd * 0.52 + sw, R * 1.6);
      fillPoly(g, [a, b, outer, tip]);
    }
  }
  if (hasX('ears') && !(look && look.hat !== 'none')) {
    for (const sd of [-1, 1]) {
      const sw = v.sway.x * 0.25;
      const a = polar(hd, up, sd * 0.3, R * 0.95); const b = polar(hd, up, sd * 0.98, R * 0.95);
      const tip = polar(hd, up, sd * 0.62 + sw, R * 1.6);
      g.fillStyle(body, 1); g.fillTriangle(a.x, a.y, b.x, b.y, tip.x, tip.y);
      const a2 = polar(hd, up, sd * 0.45, R * 1.02); const b2 = polar(hd, up, sd * 0.82, R * 1.02);
      const t2 = polar(hd, up, sd * 0.63 + sw, R * 1.4);
      g.fillStyle(white ? WHITE : mix(s.light, BLUSH, 0.45), 1); g.fillTriangle(a2.x, a2.y, b2.x, b2.y, t2.x, t2.y);
    }
  }

  // ---- bean body: quadratic curve bottom -> (chest) -> top of the head, tapering slightly ----
  const bot = { x: pel.x + upL.x * 0.3 * R, y: pel.y + upL.y * 0.3 * R }; // bean bottom ~10 px above the feet
  const top = { x: hd.x + up.x * 0.1 * R, y: hd.y + up.y * 0.1 * R }; // the head is the rounded top of the bean
  const rb = 0.7 * R * wd; const rt = 0.88 * R * (1 + (wd - 1) * 0.4);
  g.fillStyle(body, 1);
  const N = 8;
  let prev: V | null = null; let prevR = rb;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const q = { x: (1 - t) * (1 - t) * bot.x + 2 * (1 - t) * t * ch.x + t * t * top.x, y: (1 - t) * (1 - t) * bot.y + 2 * (1 - t) * t * ch.y + t * t * top.y };
    const r = rb + (rt - rb) * t;
    if (prev) capsule(g, prev, prevR, q, r);
    prev = q; prevR = r;
  }

  // ---- body pattern (lower body frame at the pelvis) ----
  const L = new Frame(pel.x, pel.y, upL.x, upL.y, v.face);
  const pat = white ? WHITE : s.light;
  if (hasX('belly')) { g.fillStyle(pat, 1); capsule(g, L.p(2.4 * k, -4.6 * k), 3.6 * k, L.p(2.4 * k, 2.6 * k), 3.8 * k); }
  if (hasX('spots')) {
    disc(g, L.p(-3.2 * k, -1.4 * k), 2.2 * k, pat, 0.9);
    disc(g, L.p(2.6 * k, 2.2 * k), 1.5 * k, pat, 0.9);
    disc(g, L.p(-0.6 * k, 4.6 * k), 1.1 * k, pat, 0.9);
  }
  if (hasX('stripes') && !white) {
    g.fillStyle(s.dark, 0.38);
    for (const y of [-4 * k, 1.4 * k]) capsule(g, L.p(-7.6 * k, y), 1.2 * k, L.p(7.6 * k, y), 1.2 * k);
  }
  if (hasX('bolts')) {
    for (const q of [L.p(-4.2 * k, -2.4 * k), L.p(3.2 * k, 2.4 * k)]) { disc(g, q, 1.7 * k, pat); disc(g, q, 0.65 * k, s.dark); }
  }

  // ---- outfit (scarf, tie, belt ...) on the torso, then the face and its items ----
  if (look && look.body !== 'none') drawBodyArt(pen('body', ch, upL), look.body, afx);
  const F = new Frame(hd.x, hd.y, up.x, up.y, v.face);
  drawFace(g, v, s, F, k);
  if (look && look.mouth !== 'none') drawMouthArt(pen('mouth', hd, up), look.mouth, afx, s);
  if (look && look.face !== 'none') drawFaceArt(pen('face', hd, up), look.face, afx, s);

  // ---- hat on top of the head (after a kill the hat is a separate piece, drawn by the caller) ----
  const hat = look && look.hat !== 'none' ? look.hat : null;
  if (hat && v.cfx) {
    const lift = v.cfx.bob.x * k;
    const o = { x: hd.x + up.x * (R * 0.98 - 0.6 * k + lift), y: hd.y + up.y * (R * 0.98 - 0.6 * k + lift) };
    v.cfx.lastHat = { x: o.x, y: o.y, ux: up.x, uy: up.y, k, f: v.face };
    if (!v.cfx.piece) drawHatArt(pen('hat', o, up), hat, afx);
  } else if (v.cfx) v.cfx.lastHat = null;

  // ---- antenna on top of the helmet: springs against head motion (a hat replaces it) ----
  if (hasX('antenna') && !hat) {
    const base = polar(hd, up, 0, R * 0.9);
    const tip = polar(hd, up, v.sway.x, R + 0.62 * R);
    stroke(g, [base, { x: (base.x + tip.x) / 2 + up.y * v.sway.x * 1.5, y: (base.y + tip.y) / 2 }, tip], 1.5 * k, white ? WHITE : 0x8a8a8a);
    const gl = s.glow ?? s.accent;
    disc(g, tip, 3.6 * k, gl, v.dead ? 0 : 0.28 + 0.12 * Math.sin(v.time * 7));
    disc(g, tip, 2 * k, v.dead ? 0x8a8a8a : gl);
  }

  // ---- gun arm (the gun and the hand on the grip come after) ----
  g.fillStyle(body, 1);
  capsule(g, ch, limbR * 0.9, P[PT.ELB_A], limbR * 0.85);
  capsule(g, P[PT.ELB_A], limbR * 0.85, P[PT.HAND_A], limbR * 0.9);
}

/** Gun hand over the gun grip. */
export function drawAlienFront(g: G, v: AlienPose, s: Skin): void {
  const h = v.rig.pts[PT.HAND_A];
  disc(g, h, v.dim.line / 2 * 1.1, v.flash > 0 ? WHITE : s.body);
  const look = v.look;
  if (look && look.hands !== 'none') {
    const e = v.rig.pts[PT.ELB_A]; const d = unit(h.x - e.x, h.y - e.y);
    drawHandArt(new Pen(g, h.x, h.y, d.x, d.y, v.face, v.dim.head / 12.5, v.flash > 0, look.tint?.hands ?? 0), look.hands, artFx(v.cfx, v.face, v.airUp), false);
  }
}

type Mood = 'dead' | 'hurt' | 'blink' | 'up' | 'idle';

function drawFace(g: G, v: AlienPose, s: Skin, F: Frame, k: number): void {
  const dark = s.dark;
  const mood: Mood = v.dead ? 'dead' : v.hurtT > 0 ? 'hurt' : v.blinkT > 0 ? 'blink' : v.airUp ? 'up' : 'idle';
  const ex = 2.2 * k; // the face turns a little toward the facing side (3/4 view)
  const look = F.local(Math.cos(v.gunDir), Math.sin(v.gunDir));
  const pairX = [ex - 3.4 * k, ex + 3.4 * k];

  const xEye = (x: number, y: number, r: number) => {
    stroke(g, [F.p(x - r, y - r), F.p(x + r, y + r)], 1.1 * k, dark);
    stroke(g, [F.p(x - r, y + r), F.p(x + r, y - r)], 1.1 * k, dark);
  };
  const closed = (x: number, y: number, r: number) => stroke(g, [F.p(x - r, y), F.p(x + r, y)], 1.1 * k, dark);
  const squeeze = (x: number, y: number, sd: number) => stroke(g, [F.p(x - sd * 1.4 * k, y - 1.5 * k), F.p(x + sd * 1.2 * k, y), F.p(x - sd * 1.4 * k, y + 1.5 * k)], 1.1 * k, dark);

  // ---- eyes ----
  switch (s.eyes) {
    case 'two': case 'angry': case 'tall': case 'sleepy': {
      const y = s.eyes === 'angry' ? 0.8 * k : 0.5 * k;
      pairX.forEach((x, i) => {
        if (mood === 'dead') return xEye(x, y, 1.5 * k);
        if (mood === 'hurt') return squeeze(x, y, i === 0 ? 1 : -1);
        if (mood === 'blink') return closed(x, y, 1.9 * k);
        if (s.eyes === 'tall') { g.fillStyle(dark, 1); capsule(g, F.p(x, y - 1.4 * k), 1.5 * k, F.p(x, y + 1.3 * k), 1.5 * k); disc(g, F.p(x + look.x * 0.5 * k - 0.4 * k, y - 1.5 * k), 0.6 * k, WHITE, 0.9); return; }
        if (s.eyes === 'sleepy') {
          g.fillStyle(dark, 1); fillConvex(g, arc(F, x, y, 2 * k, 0, Math.PI, 8));
          stroke(g, [F.p(x - 2.3 * k, y), F.p(x + 2.3 * k, y)], 0.9 * k, dark);
          return;
        }
        disc(g, F.p(x + look.x * 0.35 * k, y + look.y * 0.35 * k), (s.eyes === 'angry' ? 1.8 : 1.9) * k, dark);
      });
      if (s.eyes === 'angry' && mood !== 'dead') {
        stroke(g, [F.p(ex - 1.3 * k, -1.5 * k), F.p(ex - 5.4 * k, -3.6 * k)], 1.3 * k, dark);
        stroke(g, [F.p(ex + 1.3 * k, -1.5 * k), F.p(ex + 5.4 * k, -3.6 * k)], 1.3 * k, dark);
      }
      break;
    }
    case 'cyclops': {
      if (mood === 'dead') { xEye(ex, 0, 2.2 * k); break; }
      if (mood === 'blink' || mood === 'hurt') { closed(ex, 0.3 * k, 3 * k); break; }
      disc(g, F.p(ex, 0), 3.3 * k, WHITE);
      disc(g, F.p(ex + look.x * 0.8 * k, look.y * 0.8 * k), 2.1 * k, dark);
      break;
    }
    case 'visor': {
      g.fillStyle(mix(dark, s.body, 0.2), 1);
      capsule(g, F.p(ex - 5 * k, -0.3 * k), 1.8 * k, F.p(ex + 5 * k, -0.3 * k), 1.8 * k);
      if (mood === 'dead') { xEye(ex - 2.6 * k, -0.3 * k, 1 * k); xEye(ex + 2.6 * k, -0.3 * k, 1 * k); }
      else disc(g, F.p(ex - 2.6 * k + look.x * 1.2 * k, -0.9 * k), 0.7 * k, WHITE, 0.55);
      break;
    }
    case 'three': {
      const pts: [number, number][] = [[ex - 3 * k, 1 * k], [ex, -1.6 * k], [ex + 3 * k, 1 * k]];
      for (const [x, y] of pts) {
        if (mood === 'dead') xEye(x, y, 0.9 * k);
        else if (mood === 'blink' || mood === 'hurt') closed(x, y, 1.2 * k);
        else disc(g, F.p(x, y), 1.15 * k, dark);
      }
      break;
    }
    case 'four': {
      const pts: [number, number, number][] = [[ex - 2.1 * k, -1.3 * k, 1.35 * k], [ex + 2.1 * k, -1.3 * k, 1.35 * k], [ex - 4.7 * k, 1 * k, 1.05 * k], [ex + 4.7 * k, 1 * k, 1.05 * k]];
      for (const [x, y, r] of pts) {
        if (mood === 'dead') xEye(x, y, r * 0.8);
        else if (mood === 'blink' || mood === 'hurt') closed(x, y, r);
        else disc(g, F.p(x, y), r, dark);
      }
      break;
    }
    case 'led': {
      const glow = v.dead || mood === 'blink' ? dark : (s.glow ?? s.accent);
      pairX.forEach((x) => {
        if (mood === 'dead') return xEye(x, 0.2 * k, 1.4 * k);
        if (mood === 'hurt') return closed(x, 0.4 * k, 1.8 * k);
        if (glow !== dark) disc(g, F.p(x, 0.2 * k), 2.8 * k, glow, 0.22);
        g.fillStyle(glow, 1);
        capsule(g, F.p(x - 1.2 * k, 0.2 * k), 1.25 * k, F.p(x + 1.2 * k, 0.2 * k), 1.25 * k);
      });
      break;
    }
    case 'frog': {
      [ex - 3.7 * k, ex + 3.7 * k].forEach((x) => {
        const y = -6.4 * k;
        if (mood === 'dead') { disc(g, F.p(x, y), 2.6 * k, WHITE); xEye(x, y, 1.2 * k); return; }
        if (mood === 'blink' || mood === 'hurt') { disc(g, F.p(x, y), 2.6 * k, mix(s.body, s.dark, 0.15)); closed(x, y + 0.4 * k, 2 * k); return; }
        disc(g, F.p(x, y), 2.6 * k, WHITE);
        disc(g, F.p(x + look.x * 1 * k, y + look.y * 1 * k), 1.4 * k, dark);
      });
      break;
    }
  }

  // ---- cheeks, freckles, whiskers ----
  const has = (e: Skin['extra'][number]) => s.extra.includes(e);
  if (has('cheeks')) for (const x of [ex - 5 * k, ex + 5 * k]) disc(g, F.p(x, 2.9 * k), 1.6 * k, BLUSH, 0.55);
  if (has('freckles')) {
    for (const x0 of [ex - 5 * k, ex + 5 * k]) for (const [dx, dy] of [[-0.8, 0], [0.7, 0.3], [0, 1.3]]) disc(g, F.p(x0 + dx * k, 2.4 * k + dy * k), 0.5 * k, dark, 0.5);
  }
  if (has('whiskers')) {
    for (const sd of [-1, 1]) {
      stroke(g, [F.p(ex + sd * 3.6 * k, 3.4 * k), F.p(ex + sd * 8.6 * k, 2.4 * k)], 0.7 * k, dark, 0.65);
      stroke(g, [F.p(ex + sd * 3.6 * k, 4.3 * k), F.p(ex + sd * 8.6 * k, 5.2 * k)], 0.7 * k, dark, 0.65);
    }
  }

  // ---- mouth ----
  const mx = ex * 0.85;
  const keep = s.mouth === 'grille' || s.mouth === 'tentacles' || s.mouth === 'fangs';
  let m: string = s.mouth;
  if (mood === 'dead') m = 'o';
  else if (mood === 'hurt') m = keep ? s.mouth : 'frown';
  else if (mood === 'up' && !keep) m = 'o';
  switch (m) {
    case 'smile': stroke(g, arc(F, mx, 2 * k, 2.5 * k, 0.45, Math.PI - 0.45), 1.2 * k, dark); break;
    case 'flat': stroke(g, [F.p(mx - 2 * k, 4.4 * k), F.p(mx + 2 * k, 4.4 * k)], 1.1 * k, dark); break;
    case 'frown': stroke(g, arc(F, mx, 6.4 * k, 2.4 * k, Math.PI + 0.5, 2 * Math.PI - 0.5), 1.2 * k, dark); break;
    case 'o': disc(g, F.p(mx, 4.6 * k), (mood === 'dead' ? 1.1 : 1.35) * k, dark); break;
    case 'w':
      stroke(g, arc(F, mx - 1.25 * k, 3.4 * k, 1.25 * k, 0, Math.PI, 6), 1 * k, dark);
      stroke(g, arc(F, mx + 1.25 * k, 3.4 * k, 1.25 * k, 0, Math.PI, 6), 1 * k, dark);
      break;
    case 'grin':
      g.fillStyle(dark, 1); fillConvex(g, arc(F, mx, 3 * k, 2.7 * k, 0, Math.PI, 10));
      disc(g, F.p(mx + 0.6 * k, 4.7 * k), 1 * k, 0xff7a9a);
      break;
    case 'fangs': {
      g.fillStyle(dark, 1); fillConvex(g, arc(F, mx, 2.7 * k, 2.8 * k, 0, Math.PI, 10));
      g.fillStyle(WHITE, 1);
      for (const sd of [-1, 1]) {
        const a = F.p(mx + sd * 1.9 * k, 2.6 * k); const b = F.p(mx + sd * 0.7 * k, 2.6 * k); const c = F.p(mx + sd * 1.3 * k, 4.2 * k);
        g.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);
      }
      break;
    }
    case 'grille':
      g.fillStyle(dark, 1); capsule(g, F.p(mx - 3 * k, 4.4 * k), 1.6 * k, F.p(mx + 3 * k, 4.4 * k), 1.6 * k);
      for (const dx of [-1.6, 0, 1.6]) stroke(g, [F.p(mx + dx * k, 3.3 * k), F.p(mx + dx * k, 5.5 * k)], 0.6 * k, s.light);
      break;
    case 'tentacles':
      for (const i of [-1, 0, 1]) {
        const pts: V[] = [];
        for (let j = 0; j <= 4; j++) {
          const t = j / 4;
          pts.push(F.p(mx + i * 1.7 * k + Math.sin(v.time * 6 + i * 1.7 + t * 3) * 0.8 * k * t, 3.3 * k + t * (mood === 'hurt' ? 2.4 : 3.6) * k));
        }
        stroke(g, pts, 1.2 * k, dark);
      }
      break;
  }
}