import Phaser from 'phaser';
import { BLOCK } from '../sim/constants';
import { MapData, solidAt } from '../sim/map';
import { Player } from '../sim/world';
import { ARM, DIM, LEG, PT, Rig } from './stickman/rig';

// Stick Fight style fighter: an active ragdoll (stickman/rig.ts) whose points are pulled by damped
// springs toward a procedural pose computed here. Client-only visual layer: the pelvis is
// spring-locked to the sim position (hard clamp MAX_DRIFT), gameplay never reads anything from here.
// After die() the springs switch off and the same points fall as a ragdoll (no pop).

// ---- tuning constants -------------------------------------------------------------------------
export const TUNE = {
  hipFactor: 0.97, // standing hip height / full leg length
  bendToHip: 0.62, // how much one unit of knee bend shortens the hip height
  runLean: 0.0006, // lean (rad) per px/s of speed (video: 0-15 deg; the owner wants it visible)
  accLean: 0.00003, // lean (rad) per px/s^2 of acceleration (stop = lean back)
  maxLean: 0.38,
  stepDist: 9, // a foot restarts when it is this far from its ideal spot
  stepLead: 0.05, // s of velocity the foot lands ahead of the hip
  stepTime: 0.055,
  stepLift: 5,
  maxDrift: 12, // px, hard clamp of the pelvis to the sim anchor
  recoilChest: 1.4, recoilHead: 1.9, recoilHand: 2, recoilPush: 0.8,
  hitImpulse: 460,
};

interface Foot { x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; t: number; planted: boolean; }

/** Damped spring on a scalar (semi-implicit Euler). */
class Spring {
  x = 0; v = 0;
  constructor(public w: number, public z: number) {}
  step(target: number, dt: number): void {
    this.v += (this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v) * dt;
    this.x += this.v * dt;
  }
}

export function ik2(hx: number, hy: number, tx: number, ty: number, a: number, b: number, bend: 1 | -1) {
  const dx = tx - hx;
  const dy = ty - hy;
  let d = Math.hypot(dx, dy);
  d = Math.min(Math.max(d, Math.abs(a - b) + 0.01), a + b - 0.01);
  const base = Math.atan2(dy, dx);
  const cosA = (a * a + d * d - b * b) / (2 * a * d);
  const ang = base + bend * Math.acos(Math.max(-1, Math.min(1, cosA)));
  return { x: hx + Math.cos(ang) * a, y: hy + Math.sin(ang) * a };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export class FighterView {
  rig = new Rig();
  feet: [Foot, Foot];
  bend = new Spring(30, 0.4); // knee flex: 0 straight, 1 deep crouch, <0 stretched
  kick = new Spring(28, 0.35); // gun arm pushed back along the aim (px)
  pushX = new Spring(16, 0.45); // whole body shove (px), clamped by MAX_DRIFT
  pushY = new Spring(16, 0.45);
  flash = 0;
  face: 1 | -1 = 1;
  twoHand = false; // heavy weapon: the off hand reaches the fore-grip
  dead = false;
  private prevVx = 0;
  private accel = 0;
  private map: MapData | null = null;
  private landT = 0;
  private landBend = 0;
  private needSnap = true;
  private gunDir = 0;
  private time = 0;

  constructor(public color: number, public dark: number, x: number, y: number) {
    const mk = (ox: number): Foot => ({ x: x + ox, y: y + 18, fromX: x, fromY: y, toX: x, toY: y, t: 1, planted: true });
    this.feet = [mk(-5), mk(5)];
  }

  reset(x: number, y: number): void {
    for (const [i, f] of this.feet.entries()) { f.x = x + (i ? 5 : -5); f.y = y + 18; f.t = 1; f.planted = true; }
    this.bend.x = this.bend.v = 0;
    this.kick.x = this.kick.v = 0;
    this.pushX.x = this.pushX.v = this.pushY.x = this.pushY.v = 0;
    this.flash = 0;
    this.dead = false;
    this.needSnap = true;
    this.landT = 0;
    this.accel = 0;
    this.prevVx = 0;
    this.rig.dead = false;
  }

  // ---- events ---------------------------------------------------------------------------------

  /** `recoil` is the 'shot' event field (px/s of kick); heavy weapons pass more. */
  onShot(recoil = 160, aim = this.gunDir): void {
    if (this.dead) return;
    const dx = Math.cos(aim);
    const dy = Math.sin(aim);
    const r = Math.max(60, recoil);
    this.kick.v += -r * 0.35; // hand snaps back, springs forward
    this.kick.x = Math.min(8, this.kick.x + r * 0.03);
    const P = this.rig;
    P.impulse(PT.CHEST, -dx * r * TUNE.recoilChest, -dy * r * TUNE.recoilChest);
    P.impulse(PT.HEAD, -dx * r * TUNE.recoilHead, -dy * r * TUNE.recoilHead - r * 0.2);
    P.impulse(PT.HAND_A, -dx * r * TUNE.recoilHand, -dy * r * TUNE.recoilHand);
    P.impulse(PT.HAND_B, -dx * r * TUNE.recoilHand * 0.6, -dy * r * TUNE.recoilHand * 0.6);
    this.pushX.v += -dx * r * TUNE.recoilPush;
    this.pushY.v += -dy * r * TUNE.recoilPush * 0.5;
    this.bend.v += r * 0.012; // knees give a little
  }

  /** Bullet hit: impulse on the body part nearest to (x, y), flinch, white flash. */
  hit(x: number, y: number, dirX: number, dirY: number): void {
    const l = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / l;
    const uy = dirY / l;
    const i = this.rig.nearest(x, y);
    const R = this.rig;
    R.impulse(i, ux * TUNE.hitImpulse, uy * TUNE.hitImpulse);
    if (!this.dead) {
      R.impulse(PT.CHEST, ux * TUNE.hitImpulse * 0.55, uy * TUNE.hitImpulse * 0.55);
      R.impulse(PT.HEAD, ux * TUNE.hitImpulse * 0.7, uy * TUNE.hitImpulse * 0.7 - 80);
      R.impulse(PT.HAND_A, ux * 200, uy * 200);
      R.impulse(PT.HAND_B, ux * 260, uy * 260);
      this.pushX.v += ux * 150;
      this.bend.v += 5;
    }
    this.flash = 0.07;
  }

  /** Fallback when the caller has no hit position. */
  onHit(): void {
    this.hit(this.rig.pts[PT.CHEST].x, this.rig.pts[PT.CHEST].y, -this.face, -0.2);
  }

  onLand(speed: number): void {
    this.landBend = clamp(speed / 1500, 0.2, 0.6);
    this.landT = 0.17; // squash holds ~0.17 s, then recovers (research/09)
    this.bend.v += this.landBend * 14;
  }

  onJump(): void {
    // Stick Fight: no wind-up, the legs tuck at once (research/09 jump section).
    this.bend.v += 7;
    this.landT = 0;
  }

  /** Motors off; keeps the current pose and velocities, adds the killing hit's momentum. */
  die(vx: number, vy: number): void {
    if (this.dead) return;
    this.dead = true;
    this.rig.kill(vx, vy);
  }

  /** Visual muzzle position (gun tip), for muzzle flash alignment. */
  muzzle(): { x: number; y: number } {
    const h = this.rig.pts[PT.HAND_A];
    const l = DIM.gun - 2;
    return { x: h.x + Math.cos(this.gunDir) * l, y: h.y + Math.sin(this.gunDir) * l };
  }

  // ---- simulation -----------------------------------------------------------------------------

  update(p: Player, map: MapData, dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.map = map;
    this.flash = Math.max(0, this.flash - dt);
    if (this.dead) { this.rig.step(map, dt); return; }

    // Facing with hysteresis so the body does not flicker when aiming straight up or down.
    const c = Math.cos(p.aim);
    if (c > 0.12) this.face = 1;
    else if (c < -0.12) this.face = -1;
    this.gunDir = p.aim;

    const a = (p.vx - this.prevVx) / dt;
    this.prevVx = p.vx;
    this.accel += (clamp(a, -9000, 9000) - this.accel) * (1 - Math.exp(-dt * 22));

    // Scalars.
    const moving = Math.abs(p.vx) > 70;
    this.landT = Math.max(0, this.landT - dt);
    let bendT = 0;
    if (p.grounded) bendT = p.crouching ? 0.95 : this.landT > 0 ? this.landBend : moving ? 0.1 : 0;
    else bendT = p.vy < 0 ? 0.55 : 0.06;
    this.bend.step(bendT, dt);
    this.bend.x = clamp(this.bend.x, -0.2, 1.15);
    this.kick.step(0, dt);
    this.pushX.step(0, dt);
    this.pushY.step(0, dt);

    this.updateFeet(p, map, dt);
    this.setTargets(p);
    const anchor = this.anchor(p);
    if (this.needSnap) { this.rig.snap(); this.needSnap = false; return; }
    this.rig.step(map, dt, { x: anchor.x, y: anchor.y, maxDrift: TUNE.maxDrift });
  }

  private hipH(): number {
    return LEG * TUNE.hipFactor * (1 - clamp(this.bend.x, -0.2, 1.15) * TUNE.bendToHip);
  }

  private anchor(p: Player): { x: number; y: number } {
    return { x: p.x + this.pushX.x, y: p.y + p.hh - this.hipH() + this.pushY.x };
  }

  private updateFeet(p: Player, map: MapData, dt: number): void {
    const spread = 4.5 + clamp(this.bend.x, 0, 1) * 3;
    if (!p.grounded) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        const side = i === 0 ? -1 : 1;
        const front = side === this.face; // rising: front knee up, back leg trails; falling: legs reach down
        const rise = p.vy < 0;
        f.x = p.x + (rise ? (front ? this.face * 5 : -this.face * 9) : side * 4) - p.vx * 0.01;
        f.y = p.y + p.hh - (rise && front ? 7 : 0);
        f.planted = false;
        f.t = 1;
      }
      return;
    }
    let stepping = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const side = i === 0 ? -1 : 1;
      if (!f.planted) {
        f.x = p.x + side * spread;
        f.y = groundY(map, f.x, p.y, p.hh);
        f.planted = true;
        f.t = 1;
      }
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / TUNE.stepTime);
        const e = f.t;
        f.x = f.fromX + (f.toX - f.fromX) * e;
        f.y = f.fromY + (f.toY - f.fromY) * e - Math.sin(Math.PI * e) * TUNE.stepLift * clamp(Math.abs(p.vx) / 260, 0.35, 1);
        stepping = true;
      }
    }
    if (!stepping) {
      let best = -1;
      let bestD = TUNE.stepDist;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const ideal = p.x + side * spread + p.vx * 0.03;
        const d = Math.abs(this.feet[i].x - ideal);
        if (d > bestD) { bestD = d; best = i; }
      }
      if (best >= 0) {
        const f = this.feet[best];
        const side = best === 0 ? -1 : 1;
        f.fromX = f.x; f.fromY = f.y;
        f.toX = p.x + side * spread + p.vx * TUNE.stepLead;
        f.toY = groundY(map, f.toX, p.y, p.hh);
        f.t = 0;
      }
    }
  }

  /** Writes the spring targets (world space) and gains of every point. */
  private setTargets(p: Player): void {
    const P = this.rig.pts;
    const f = this.face;
    const ca = Math.cos(p.aim);
    const sa = Math.sin(p.aim);
    const an = this.anchor(p);
    const bend = clamp(this.bend.x, -0.2, 1.15);
    const crouch = clamp(bend, 0, 1);
    const set = (i: number, tx: number, ty: number, w: number, z: number) => {
      const q = P[i];
      q.tx = tx; q.ty = ty; q.k = w * w; q.c = 2 * z * w;
      q.tvx = p.vx; q.tvy = p.vy;
    };
    // Lean follows speed and acceleration (a stop leans back), crouch hunches forward.
    const lean = clamp(p.vx * TUNE.runLean + this.accel * TUNE.accLean + f * (0.06 + 0.6 * crouch) + (p.grounded ? 0 : p.vy * 0.00006 * f), -TUNE.maxLean, TUNE.maxLean);
    const pel = P[PT.PELVIS];
    const breathe = 1 + 0.025 * Math.sin(this.time * 2.4);
    set(PT.PELVIS, an.x, an.y, 46, 0.85);
    const cx = pel.x + Math.sin(lean) * DIM.torso * breathe;
    const cy = pel.y - Math.cos(lean) * DIM.torso * breathe;
    set(PT.CHEST, cx, cy, 30, 0.5);
    const ch = P[PT.CHEST];
    const headAng = lean * 0.55 + f * 0.2 + (p.grounded ? 0 : (p.vy < 0 ? -0.05 : 0.1) * f);
    set(PT.HEAD, ch.x + Math.sin(headAng) * DIM.neck, ch.y - Math.cos(headAng) * DIM.neck, 22, 0.3);

    // Gun arm: hand on the aim ray; heavy weapon pulls the grip hand back and the off hand to the fore-grip.
    const reach = (this.twoHand ? 10 : ARM * 0.9) - this.kick.x;
    set(PT.HAND_A, ch.x + ca * reach, ch.y + sa * reach, 36, 0.55);
    const ha = P[PT.HAND_A];
    const eA = ik2(ch.x, ch.y, ha.x, ha.y, DIM.upper, DIM.lower, f as 1 | -1);
    set(PT.ELB_A, eA.x, eA.y, 26, 0.5);

    // Off arm: swings against the legs while running, raised in the air, fore-grip with two hands.
    const fL = this.feet[0];
    const fR = this.feet[1];
    let bx: number; let by: number;
    if (this.twoHand) {
      const r2 = ARM * 0.95 - this.kick.x * 0.7;
      bx = ch.x + ca * r2; by = ch.y + sa * r2 + 1.5;
    } else {
      let ang: number; // from straight down, + toward +x
      if (!p.grounded) ang = -f * (p.vy < 0 ? 2.5 : 1.9);
      else ang = clamp((fL.x - fR.x) * 0.06, -1.1, 1.1) * (moving(p) ? 1 : 0.2) - f * (0.12 + 0.5 * crouch) + Math.sin(this.time * 1.7) * 0.05;
      const len = ARM * 0.93;
      bx = ch.x + Math.sin(ang) * len; by = ch.y + Math.cos(ang) * len;
    }
    set(PT.HAND_B, bx, by, 24, 0.35);
    const hb = P[PT.HAND_B];
    const eB = ik2(ch.x, ch.y, hb.x, hb.y, DIM.upper, DIM.lower, f as 1 | -1);
    set(PT.ELB_B, eB.x, eB.y, 22, 0.45);

    // Legs: feet follow the gait targets, knees follow IK from the real hip and foot.
    const fl = P[PT.FOOT_L];
    const fr = P[PT.FOOT_R];
    const planted = p.grounded;
    set(PT.FOOT_L, fL.x, fL.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    set(PT.FOOT_R, fR.x, fR.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    const kL = ik2(pel.x, pel.y, fl.x, fl.y, DIM.thigh, DIM.shin, (f === 1 ? -1 : 1));
    const kR = ik2(pel.x, pel.y, fr.x, fr.y, DIM.thigh, DIM.shin, (f === 1 ? -1 : 1));
    set(PT.KNEE_L, kL.x, kL.y, 28, 0.5);
    set(PT.KNEE_R, kR.x, kR.y, 28, 0.5);
  }

  // ---- drawing --------------------------------------------------------------------------------

  draw(g: Phaser.GameObjects.Graphics, p: Player, time: number): void {
    const P = this.rig.pts;
    const white = this.flash > 0;
    const col = white ? 0xffffff : this.color;
    const gunCol = white ? 0xffffff : 0xcfd3e4;
    const w = DIM.line;

    const poly = (...idx: number[]) => {
      g.lineStyle(w, col, 1);
      g.beginPath();
      g.moveTo(P[idx[0]].x, P[idx[0]].y);
      for (let i = 1; i < idx.length; i++) g.lineTo(P[idx[i]].x, P[idx[i]].y);
      g.strokePath();
      g.fillStyle(col, 1);
      for (const i of idx) g.fillCircle(P[i].x, P[i].y, w / 2);
    };

    // Block shield ring (anchored to the hitbox, not the wobbling body)
    if (!this.dead && p.blockT > 0) {
      const a = p.blockT / BLOCK.duration;
      g.lineStyle(4, 0xffffff, 0.9 * a);
      g.strokeCircle(p.x, p.y, 28 + (1 - a) * 10);
      g.fillStyle(0xffffff, 0.12 * a);
      g.fillCircle(p.x, p.y, 28 + (1 - a) * 10);
    }

    poly(PT.PELVIS, PT.KNEE_L, PT.FOOT_L);
    poly(PT.PELVIS, PT.KNEE_R, PT.FOOT_R);
    poly(PT.PELVIS, PT.CHEST);
    poly(PT.CHEST, PT.ELB_B, PT.HAND_B);
    // Neck + head
    poly(PT.CHEST, PT.HEAD);
    g.fillStyle(col, 1);
    g.fillCircle(P[PT.HEAD].x, P[PT.HEAD].y, DIM.head);
    // Gun arm and gun on top
    poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
    const h = P[PT.HAND_A];
    const ang = this.dead ? Math.atan2(h.y - P[PT.ELB_A].y, h.x - P[PT.ELB_A].x) : this.gunDir;
    const gx = Math.cos(ang);
    const gy = Math.sin(ang);
    let gl = DIM.gun;
    if (this.dead && this.map) while (gl > 3 && solidAt(this.map, h.x + gx * gl, h.y + gy * gl)) gl -= 2; // dropped gun stays out of the floor
    g.lineStyle(5, gunCol, 1);
    g.lineBetween(h.x - gx * 3, h.y - gy * 3, h.x + gx * gl, h.y + gy * gl);
    const side = Math.cos(ang) >= 0 ? 1 : -1; // grip hangs below the barrel
    g.lineStyle(3, gunCol, 1);
    g.lineBetween(h.x - gx, h.y - gy, h.x - gx * 2 - gy * side * 5, h.y - gy * 2 + gx * side * 5);
    if (this.dead) return;
    // Ammo pips above the head, reload arc while reloading (anchored to the hitbox)
    const ammo = p.ammo;
    const max = p.stats.ammo;
    const py = p.y - p.hh - 22;
    const px0 = p.x;
    if (p.reloadT > 0) {
      const t = 1 - p.reloadT / (1.6 * p.stats.reloadMul);
      g.lineStyle(3, 0xffffff, 0.8);
      g.beginPath();
      g.arc(px0, py, 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, t)));
      g.strokePath();
    } else {
      for (let i = 0; i < max; i++) {
        const px = px0 + (i - (max - 1) / 2) * 8;
        g.fillStyle(0xffffff, i < ammo ? 0.95 : 0.18);
        g.fillCircle(px, py, 2.6);
      }
    }
    void time;
  }
}

function moving(p: Player): boolean {
  return Math.abs(p.vx) > 70;
}

function groundY(map: MapData, x: number, y: number, hh: number): number {
  for (let d = 0; d < 80; d += 2) {
    if (solidAt(map, x, y + d)) return y + d;
  }
  return y + hh;
}
