import { MapData, solidAt } from '../../sim/map';

// Active-ragdoll rig: 11 point masses joined by distance constraints (position-based dynamics).
// Alive: every point is pulled by a damped spring toward a procedural target pose (fighter.ts), so the
// body wobbles, lags and overshoots by itself. Dead: springs off, same points keep their velocity,
// gravity + tile collision take over (no pop, no second object). Client-only; never touches the sim.

export const PT = {
  PELVIS: 0, CHEST: 1, HEAD: 2,
  ELB_A: 3, HAND_A: 4, // gun arm
  ELB_B: 5, HAND_B: 6, // off arm
  KNEE_L: 7, FOOT_L: 8, KNEE_R: 9, FOOT_R: 10,
} as const;
export const N_PT = 11;

/** Body plan of a rig, in px. `rPelvis`..`rFoot` are disc radii for the dead-mode tile collision. */
export interface Dims {
  head: number; neck: number; torso: number;
  upper: number; lower: number; thigh: number; shin: number;
  line: number; gun: number;
  rPelvis: number; rChest: number; rJoint: number; rEnd: number;
}

/**
 * Stickman body dimensions in px. H = 64 px standing (Stick Fight: 63-67 px on a 1280 basis, research/08 1.1),
 * matching the sim hitbox (MOVE.hh * 2). Ratios from research/09: torso 0.39 H, leg 0.43 H (thigh = shin),
 * arm 0.40 H, line 4 px (0.06 H), head disc 0.19 H, no neck. Check: 26.8 hip + 25 torso + 6.4 + 6.2 head = 64.4.
 */
export const DIM: Dims = {
  head: 6.2, // head radius (disc 12.4 px = 0.19 H; research/08 measured 12.7)
  neck: 6.4, // chest (shoulder point) -> head centre: the disc sits right on top of the torso line
  torso: 25,
  upper: 12.8, // upper arm
  lower: 12.8,
  thigh: 13.8,
  shin: 13.8,
  line: 4, // limb thickness (research/08: 4.0 at 1280)
  gun: 13, // pistol block length (research/08 1.3: 13 x 7 at 1280)
  rPelvis: 4, rChest: 3.5, rJoint: 2.4, rEnd: 3,
};

/**
 * Kenney "Platformer Art Extended" alien body plan (research/11): one bean body, a big glass helmet
 * around the head, short thick limbs. H = 64 px like the stickman and the sim hitbox:
 * 17.5 hip + 11 torso + 18.5 neck + 17 helmet radius = 64. Kenney's helmet is ~0.7 H wide; 0.53 H here
 * keeps it close to the 24 px hitbox. The chest point is the shoulder line just below the helmet; the
 * head point is the helmet centre (head = helmet radius, used for dead-mode collision).
 */
export const ALIEN_DIM: Dims = {
  head: 17,
  neck: 18.5,
  torso: 11,
  upper: 8,
  lower: 8.4,
  thigh: 9,
  shin: 9,
  line: 6.4,
  gun: 13,
  rPelvis: 10, rChest: 9, rJoint: 3.2, rEnd: 3.6,
};

export const LEG = DIM.thigh + DIM.shin;
export const ARM = DIM.upper + DIM.lower;
export const legOf = (d: Dims) => d.thigh + d.shin;
export const armOf = (d: Dims) => d.upper + d.lower;

export interface Pt {
  x: number; y: number; px: number; py: number; vx: number; vy: number;
  w: number; // inverse mass for constraint solving
  r: number; // collision radius (dead mode)
  tx: number; ty: number; // spring target
  tvx: number; tvy: number; // velocity of the target frame (the player); damping works on the velocity relative to it
  k: number; c: number; // spring stiffness (omega^2) and damping (2 zeta omega)
  g: number; // gravity while alive
}

interface Anchor { x: number; y: number; maxDrift: number; floor?: number; }
interface Bone { a: number; b: number; len: number; }

function bonesOf(d: Dims): Bone[] {
  return [
    { a: PT.PELVIS, b: PT.CHEST, len: d.torso },
    { a: PT.CHEST, b: PT.HEAD, len: d.neck },
    { a: PT.CHEST, b: PT.ELB_A, len: d.upper }, { a: PT.ELB_A, b: PT.HAND_A, len: d.lower },
    { a: PT.CHEST, b: PT.ELB_B, len: d.upper }, { a: PT.ELB_B, b: PT.HAND_B, len: d.lower },
    { a: PT.PELVIS, b: PT.KNEE_L, len: d.thigh }, { a: PT.KNEE_L, b: PT.FOOT_L, len: d.shin },
    { a: PT.PELVIS, b: PT.KNEE_R, len: d.thigh }, { a: PT.KNEE_R, b: PT.FOOT_R, len: d.shin },
  ];
}

const W = [0.22, 0.6, 1.1, 1, 1, 1, 1, 1, 1, 1, 1];
const radiiOf = (d: Dims) => [d.rPelvis, d.rChest, d.head, d.rJoint, d.rEnd, d.rJoint, d.rEnd, d.rJoint, d.rEnd, d.rJoint, d.rEnd];

export const DEAD = { gravity: 1900, drag: 0.35, iter: 6 };

export class Rig {
  pts: Pt[] = [];
  dead = false;
  private bones: Bone[];
  /** Substep length (s). 120 Hz keeps the springs stable and cheap for 11 points. */
  static H = 1 / 120;

  constructor(public dim: Dims = DIM) {
    this.bones = bonesOf(dim);
    const R = radiiOf(dim);
    for (let i = 0; i < N_PT; i++) {
      this.pts.push({ x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, w: W[i], r: R[i], tx: 0, ty: 0, tvx: 0, tvy: 0, k: 0, c: 0, g: 0 });
    }
  }

  /** Snap every point to its target and zero velocities (spawn / reset). */
  snap(): void {
    this.dead = false;
    for (const p of this.pts) { p.x = p.px = p.tx; p.y = p.py = p.ty; p.vx = p.vy = 0; }
  }

  impulse(i: number, vx: number, vy: number): void {
    const p = this.pts[i];
    p.vx += vx; p.vy += vy;
  }

  nearest(x: number, y: number): number {
    let best = 0; let bd = Infinity;
    for (let i = 0; i < N_PT; i++) {
      const d = (this.pts[i].x - x) ** 2 + (this.pts[i].y - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Motors off: from now on gravity, drag, tile collision. */
  kill(vx: number, vy: number, spin = 0): void {
    this.dead = true;
    const sp = Math.hypot(vx, vy);
    const cap = sp > 1500 ? 1500 / sp : 1;
    // Tumble: `spin` rad/s about the body centre (+ = clockwise on screen); every point gets its tangential speed.
    const cx = this.pts[PT.CHEST].x * 0.6 + this.pts[PT.PELVIS].x * 0.4;
    const cy = this.pts[PT.CHEST].y * 0.6 + this.pts[PT.PELVIS].y * 0.4;
    for (const p of this.pts) {
      p.k = 0; p.c = 0; p.g = 0;
      p.vx += vx * cap + (Math.random() - 0.5) * 220 - spin * (p.y - cy);
      p.vy += vy * cap + (Math.random() - 0.5) * 220 + spin * (p.x - cx);
    }
    // Hit body part gets the biggest share: the hips lag, the head and arms whip.
    this.pts[PT.HEAD].vx += (Math.random() - 0.5) * 300;
    this.pts[PT.PELVIS].vx *= 0.8;
    this.pts[PT.PELVIS].vy *= 0.8;
  }

  /** Advance by dt seconds with fixed substeps. `anchor` (alive only): pelvis may not drift farther than maxDrift. */
  step(map: MapData, dt: number, anchor?: Anchor): void {
    const n = Math.min(8, Math.max(1, Math.round(dt / Rig.H)));
    const h = dt / n;
    for (let s = 0; s < n; s++) this.sub(map, h, anchor);
  }

  private sub(map: MapData, h: number, anchor?: Anchor): void {
    const P = this.pts;
    const dead = this.dead;
    for (const p of P) {
      let ax = p.k * (p.tx - p.x) - p.c * (p.vx - p.tvx);
      let ay = p.k * (p.ty - p.y) - p.c * (p.vy - p.tvy) + p.g;
      if (dead) { ax -= DEAD.drag * p.vx; ay += DEAD.gravity - DEAD.drag * p.vy; }
      p.vx += ax * h; p.vy += ay * h;
      p.px = p.x; p.py = p.y;
      p.x += p.vx * h; p.y += p.vy * h;
    }
    const iter = dead ? DEAD.iter : anchor?.floor !== undefined ? 5 : 3;
    for (let it = 0; it < iter; it++) {
      for (const b of this.bones) {
        const a = P[b.a]; const c = P[b.b];
        const dx = c.x - a.x; const dy = c.y - a.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        const wsum = a.w + c.w;
        const f = (d - b.len) / d / wsum;
        a.x += dx * f * a.w; a.y += dy * f * a.w;
        c.x -= dx * f * c.w; c.y -= dy * f * c.w;
      }
      if (dead) for (const p of P) collide(map, p);
      else if (anchor?.floor !== undefined) {
        // Plant against the supporting surface, including moving and one-way platforms.
        P[PT.FOOT_L].y = Math.min(P[PT.FOOT_L].y, anchor.floor);
        P[PT.FOOT_R].y = Math.min(P[PT.FOOT_R].y, anchor.floor);
      }
    }
    if (anchor && !dead) {
      const p = P[PT.PELVIS];
      const dx = p.x - anchor.x; const dy = p.y - anchor.y;
      const d = Math.hypot(dx, dy);
      if (d > anchor.maxDrift) {
        // A correction belongs to the whole body. Moving only the pelvis stretches
        // all three attached bones and injects a second impulse on the next tick.
        const f = anchor.maxDrift / d - 1;
        for (const q of P) {
          q.x += dx * f; q.px += dx * f;
          q.y += dy * f; q.py += dy * f;
        }
      }
    }
    for (const p of P) {
      p.vx = (p.x - p.px) / h;
      p.vy = (p.y - p.py) / h;
    }
  }
}

/** Push a disc out of the tile grid and bleed energy: a little bounce, ground friction. Works on px/py (verlet). */
function collide(map: MapData, p: Pt): void {
  const T = 40;
  for (let pass = 0; pass < 2; pass++) {
    const probes: [number, number][] = [[0, p.r], [0, -p.r], [p.r, 0], [-p.r, 0], [0, 0]];
    let hit: [number, number] | null = null;
    for (const [ox, oy] of probes) if (solidAt(map, p.x + ox, p.y + oy)) { hit = [ox, oy]; break; }
    if (!hit) return;
    const cx = Math.floor((p.x + hit[0]) / T);
    const cy = Math.floor((p.y + hit[1]) / T);
    const vx = p.x - p.px;
    const vy = p.y - p.py;
    const opts: { d: number; x: number; y: number; axis: 'x' | 'y' }[] = [];
    const top = cy * T - p.r - 0.01;
    const bottom = (cy + 1) * T + p.r + 0.01;
    const left = cx * T - p.r - 0.01;
    const right = (cx + 1) * T + p.r + 0.01;
    if (!solidAt(map, p.x, cy * T - 1)) opts.push({ d: Math.abs(p.y - top), x: p.x, y: top, axis: 'y' });
    if (!solidAt(map, p.x, (cy + 1) * T + 1)) opts.push({ d: Math.abs(bottom - p.y), x: p.x, y: bottom, axis: 'y' });
    if (!solidAt(map, cx * T - 1, p.y)) opts.push({ d: Math.abs(p.x - left), x: left, y: p.y, axis: 'x' });
    if (!solidAt(map, (cx + 1) * T + 1, p.y)) opts.push({ d: Math.abs(right - p.x), x: right, y: p.y, axis: 'x' });
    if (!opts.length) { p.y = top; p.py = p.y; continue; }
    opts.sort((a, b) => a.d - b.d);
    const o = opts[0];
    p.x = o.x; p.y = o.y;
    if (o.axis === 'y') {
      p.py = p.y + vy * 0.3; // restitution
      p.px = p.x - vx * 0.93; // ground friction
    } else {
      p.px = p.x + vx * 0.4;
      p.py = p.y - vy * 0.9;
    }
  }
}