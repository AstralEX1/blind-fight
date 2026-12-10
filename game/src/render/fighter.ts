import Phaser from 'phaser';
import { BLOCK, GUN, MOVE } from '../sim/constants';
import { MapData, solidAt } from '../sim/map';
import { Player } from '../sim/world';
import { drawAlienBack, drawAlienFront } from './alien/alien';
import { Skin, skinById } from './alien/skins';
import { CosmeticFx, Look } from './alien/cosmetics';
import { artFx, drawHatPiece } from './alien/cosmetics-art';
import { ALIEN_DIM, DIM, Dims, PT, Rig, armOf, legOf } from './stickman/rig';

// Stick Fight style fighter: an active ragdoll (stickman/rig.ts) whose points are pulled by damped
// springs toward a procedural pose computed here. Client-only visual layer: the pelvis is
// spring-locked to the sim position (hard clamp MAX_DRIFT), gameplay never reads anything from here.
// After die() the springs switch off and the same points fall as a ragdoll (no pop).
// Two looks share the rig and the pose code: the stickman (no skin) and a Kenney-style alien
// (`skin` set, alien/alien.ts) with its own body plan ALIEN_DIM.

// ---- tuning constants -------------------------------------------------------------------------
export const TUNE = {
  hipFactor: 0.97, // standing hip height / full leg length
  bendToHip: 0.62, // how much one unit of knee bend shortens the hip height
  runLean: 0.0006, // lean (rad) per px/s of speed (video: 0-15 deg; the owner wants it visible)
  accLean: 0.00003, // lean (rad) per px/s^2 of acceleration (stop = lean back)
  maxLean: 0.38,
  stepDist: 12, // a foot restarts when it is this far from its ideal spot (scaled with H 46 -> 64)
  stepLead: 0.05, // s of velocity the foot lands ahead of the hip
  stepTime: 0.055,
  stepLift: 7,
  maxDrift: 16, // px, hard clamp of the pelvis to the sim anchor
  recoilChest: 1.4, recoilHead: 1.9, recoilHand: 2, recoilPush: 0.8,
  hitImpulse: 460,
  flipKick: 22, // rad/s of arm-flip velocity per standard shot (peak ~85 deg at ~0.15 s, back in ~0.45 s)
};

interface Foot { x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; t: number; planted: boolean; }

/** Damped spring on a scalar (semi-implicit Euler). */
export class Spring {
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
  rig!: Rig;
  dim: Dims = DIM;
  skin: Skin | null = null;
  feet: [Foot, Foot];
  bend = new Spring(30, 0.4); // knee flex: 0 straight, 1 deep crouch, <0 stretched
  kick = new Spring(28, 0.35); // gun arm pushed back along the aim (px)
  flip = new Spring(8, 0.4); // gun arm swings up and back after a shot (rad; research/09: revolver ~130 deg in 0.1 s, back in 0.5 s)
  pushX = new Spring(16, 0.45); // whole body shove (px), clamped by MAX_DRIFT
  pushY = new Spring(16, 0.45);
  flash = 0;
  face: 1 | -1 = 1;
  twoHand = false; // heavy weapon: the off hand reaches the fore-grip
  dead = false;
  /** Face expression timers and accessory sway (alien skins, alien/alien.ts). */
  hurtT = 0;
  blinkT = 0;
  sway = new Spring(13, 0.16);
  /** Cosmetics (hat, face, back; render/alien/cosmetics.ts). Visual only: nothing in the sim reads them. */
  look: Look | null = null;
  cfx = new CosmeticFx();
  /** false in the character builder preview: no HP bar, ammo dots or crown. */
  showHud = true;
  airUp = false;
  map: MapData | null = null;
  gunDir = 0;
  time = 0;
  private nextBlink = 2 + Math.random() * 2;
  private prevVx = 0;
  private prevVy = 0;
  private accel = 0;
  private landT = 0;
  private landBend = 0;
  private needSnap = true;

  constructor(public color: number, public dark: number, x: number, y: number, skin: Skin | null = null) {
    const mk = (ox: number): Foot => ({ x: x + ox, y: y + MOVE.hh, fromX: x, fromY: y, toX: x, toY: y, t: 1, planted: true });
    this.feet = [mk(-7), mk(7)];
    this.setSkin(skin);
  }

  /** Switches the look and the body plan; the rig is rebuilt and snapped on the next update. */
  setSkin(skin: Skin | null): void {
    this.skin = skin;
    this.dim = skin ? ALIEN_DIM : DIM;
    this.rig = new Rig(this.dim);
    this.needSnap = true;
    this.dead = false;
  }

  /** Sets the whole look: the body skin and the cosmetics. */
  setLook(look: Look): void {
    this.look = look;
    const sk = skinById(look.skin) ?? null;
    if (sk !== this.skin) this.setSkin(sk);
    this.cfx.piece = null;
  }

  reset(x: number, y: number): void {
    this.cfx.reset();
    for (const [i, f] of this.feet.entries()) { f.x = x + (i ? 7 : -7); f.y = y + MOVE.hh; f.t = 1; f.planted = true; }
    this.bend.x = this.bend.v = 0;
    this.kick.x = this.kick.v = 0;
    this.flip.x = this.flip.v = 0;
    this.pushX.x = this.pushX.v = this.pushY.x = this.pushY.v = 0;
    this.flash = 0;
    this.dead = false;
    this.needSnap = true;
    this.landT = 0;
    this.accel = 0;
    this.prevVx = 0;
    this.prevVy = 0;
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
    this.kick.x = Math.min(11, this.kick.x + r * 0.04);
    this.flip.v += TUNE.flipKick * clamp(r / 160, 0.75, 2); // arm flips up (measured 130 deg; 85 deg kept so the aim stays readable)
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
    this.hurtT = 0.45;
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
    // The hat leaves the head as its own small rigid piece (Stick Fight style).
    const lh = this.cfx.lastHat;
    if (this.look && this.look.hat !== 'none' && lh) {
      const hd = this.rig.pts[PT.HEAD];
      const pop = 300 + Math.random() * 140;
      this.cfx.piece = {
        x: lh.x, y: lh.y, vx: hd.vx + lh.ux * pop + (Math.random() - 0.5) * 140, vy: hd.vy + lh.uy * pop - 60,
        a: Math.atan2(lh.ux, -lh.uy), av: (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 9), id: this.look.hat, f: lh.f, k: lh.k, still: false,
      };
    }
  }

  /** Drawn gun angle: the aim, rotated up and back by the recoil flip. */
  gunAng(): number { return this.gunDir - this.face * clamp(this.flip.x, -0.5, 2.2); }

  /** Visual muzzle position (front end of the gun block), for muzzle flash alignment. */
  muzzle(): { x: number; y: number } {
    const h = this.rig.pts[PT.HAND_A];
    const l = this.dim.gun - 3;
    const a = this.gunAng();
    return { x: h.x + Math.cos(a) * l, y: h.y + Math.sin(a) * l };
  }

  // ---- simulation -----------------------------------------------------------------------------

  update(p: Player, map: MapData, dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.map = map;
    this.flash = Math.max(0, this.flash - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.blinkT = Math.max(0, this.blinkT - dt);
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blinkT = 0.1; this.nextBlink = 2.2 + Math.random() * 2.8; }
    const hd = this.rig.pts[PT.HEAD];
    this.sway.step(clamp(-(hd.vx - (this.dead ? 0 : p.vx)) * 0.0035, -0.9, 0.9), dt);
    this.airUp = !p.grounded && p.vy < -150;
    this.cfx.step(dt, hd.vx - (this.dead ? 0 : p.vx), hd.vy - (this.dead ? 0 : p.vy), this.dead ? 0 : p.vx, this.dead ? 0 : p.vy, this.face, this.airUp || (!p.grounded && !this.dead));
    if (this.dead) { this.rig.step(map, dt); this.cfx.stepPiece(dt, (x, y) => solidAt(map, x, y)); return; }

    // Facing with hysteresis so the body does not flicker when aiming straight up or down.
    const c = Math.cos(p.aim);
    if (c > 0.12) this.face = 1;
    else if (c < -0.12) this.face = -1;
    this.gunDir = p.aim;

    // Alien: a sudden hitbox velocity change (jump, landing, edge bounce) carries the body with it.
    // Without this the big helmet on its long neck lags ~25 px at take-off and the head flops sideways.
    const dvx = p.vx - this.prevVx;
    const dvy = p.vy - this.prevVy;
    this.prevVy = p.vy;
    if (this.skin && (Math.abs(dvx) > 300 || Math.abs(dvy) > 300)) {
      for (const q of this.rig.pts) {
        if (Math.abs(dvx) > 300) q.vx += dvx * 0.85;
        if (Math.abs(dvy) > 300) q.vy += dvy * 0.85;
      }
    }
    const a = dvx / dt;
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
    this.flip.step(0, dt);
    this.pushX.step(0, dt);
    this.pushY.step(0, dt);

    this.updateFeet(p, map, dt);
    this.setTargets(p);
    const anchor = this.anchor(p);
    if (this.needSnap) {
      // Targets of child points depend on the parent's current position: settle the chain first (no pop at spawn).
      for (let i = 0; i < 3; i++) { this.rig.snap(); this.setTargets(p); }
      this.rig.snap();
      this.needSnap = false;
      return;
    }
    this.rig.step(map, dt, { x: anchor.x, y: anchor.y, maxDrift: TUNE.maxDrift });
  }

  private hipH(): number {
    return legOf(this.dim) * TUNE.hipFactor * (1 - clamp(this.bend.x, -0.2, 1.15) * TUNE.bendToHip);
  }

  private anchor(p: Player): { x: number; y: number } {
    return { x: p.x + this.pushX.x, y: p.y + p.hh - this.hipH() + this.pushY.x };
  }

  private updateFeet(p: Player, map: MapData, dt: number): void {
    const spread = 6 + clamp(this.bend.x, 0, 1) * 4;
    if (!p.grounded) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        const side = i === 0 ? -1 : 1;
        const front = side === this.face; // rising: front knee up, back leg trails; falling: legs reach down
        const rise = p.vy < 0;
        f.x = p.x + (rise ? (front ? this.face * 7 : -this.face * 12) : side * 6) - p.vx * 0.012;
        f.y = p.y + p.hh - (rise && front ? 10 : 0);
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
    // Alien bean body: the air tuck does not hunch it forward (it read as a dive); the ground crouch still does.
    const hunch = this.skin && !p.grounded ? 0.12 : 0.6;
    const lean = clamp(p.vx * TUNE.runLean + this.accel * TUNE.accLean + f * (0.06 + hunch * crouch) + (p.grounded ? 0 : p.vy * 0.00006 * f), -TUNE.maxLean, TUNE.maxLean);
    const pel = P[PT.PELVIS];
    const breathe = 1 + 0.025 * Math.sin(this.time * 2.4);
    set(PT.PELVIS, an.x, an.y, 46, 0.85);
    const D = this.dim;
    const ARM = armOf(D);
    const cx = pel.x + Math.sin(lean) * D.torso * breathe;
    const cy = pel.y - Math.cos(lean) * D.torso * breathe;
    set(PT.CHEST, cx, cy, 30, 0.5);
    const ch = P[PT.CHEST];
    const headAng = lean * 0.55 + f * 0.2 + (p.grounded ? 0 : (p.vy < 0 ? -0.05 : 0.1) * f);
    // The alien head is a big helmet on a long lever (neck 18.5): a stiffer, better damped spring keeps it from flopping.
    set(PT.HEAD, ch.x + Math.sin(headAng) * D.neck, ch.y - Math.cos(headAng) * D.neck, this.skin ? 34 : 22, this.skin ? 0.55 : 0.3);

    // Gun arm: hand on the aim ray; heavy weapon pulls the grip hand back and the off hand to the fore-grip.
    const reach = (this.twoHand ? 14 : ARM * 0.9) - this.kick.x;
    const ga = this.gunAng();
    set(PT.HAND_A, ch.x + Math.cos(ga) * reach, ch.y + Math.sin(ga) * reach, 36, 0.55);
    const ha = P[PT.HAND_A];
    const eA = ik2(ch.x, ch.y, ha.x, ha.y, D.upper, D.lower, f as 1 | -1);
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
    const eB = ik2(ch.x, ch.y, hb.x, hb.y, D.upper, D.lower, f as 1 | -1);
    set(PT.ELB_B, eB.x, eB.y, 22, 0.45);

    // Legs: feet follow the gait targets, knees follow IK from the real hip and foot.
    const fl = P[PT.FOOT_L];
    const fr = P[PT.FOOT_R];
    const planted = p.grounded;
    set(PT.FOOT_L, fL.x, fL.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    set(PT.FOOT_R, fR.x, fR.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    const kL = ik2(pel.x, pel.y, fl.x, fl.y, D.thigh, D.shin, (f === 1 ? -1 : 1));
    const kR = ik2(pel.x, pel.y, fr.x, fr.y, D.thigh, D.shin, (f === 1 ? -1 : 1));
    set(PT.KNEE_L, kL.x, kL.y, 28, 0.5);
    set(PT.KNEE_R, kR.x, kR.y, 28, 0.5);
  }

  // ---- drawing --------------------------------------------------------------------------------

  /**
   * `leader`: this player has more round wins (gold crown, research/08 item 12).
   * Look: Stick Fight strokes (research/08 1.1-1.3); HP bar, ammo dots from ROUNDS (items 7, 13).
   */
  draw(g: Phaser.GameObjects.Graphics, p: Player, time: number, leader = false): void {
    const P = this.rig.pts;
    const white = this.flash > 0;
    const col = white ? 0xffffff : this.color;
    const gunCol = white ? 0xffffff : 0x080818; // Stick Fight pistol: flat dark navy block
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

    // Block shield ring (anchored to the hitbox, not the wobbling body); sized to cover the 64 px body.
    if (!this.dead && p.blockT > 0) {
      const a = p.blockT / BLOCK.duration;
      const r = MOVE.hh + 8 + (1 - a) * 12;
      g.lineStyle(4, 0xffffff, 0.9 * a);
      g.strokeCircle(p.x, p.y, r);
      g.fillStyle(0xffffff, 0.12 * a);
      g.fillCircle(p.x, p.y, r);
    }

    if (this.skin) drawAlienBack(g, this, this.skin);
    else {
      poly(PT.PELVIS, PT.KNEE_L, PT.FOOT_L);
      poly(PT.PELVIS, PT.KNEE_R, PT.FOOT_R);
      poly(PT.PELVIS, PT.CHEST);
      poly(PT.CHEST, PT.ELB_B, PT.HAND_B);
      // Neck + head
      poly(PT.CHEST, PT.HEAD);
      g.fillStyle(col, 1);
      g.fillCircle(P[PT.HEAD].x, P[PT.HEAD].y, DIM.head);
      // Gun arm, then the gun block over the hand (the hand sits inside the block, no hand disc).
      poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
    }
    const h = P[PT.HAND_A];
    const ang = this.dead ? Math.atan2(h.y - P[PT.ELB_A].y, h.x - P[PT.ELB_A].x) : this.gunAng();
    const gx = Math.cos(ang);
    const gy = Math.sin(ang);
    let gl = this.dim.gun - 3;
    if (this.dead && this.map) while (gl > 2 && solidAt(this.map, h.x + gx * gl, h.y + gy * gl)) gl -= 2; // dropped gun stays out of the floor
    g.lineStyle(7, gunCol, 1); // 13 x 7 block: 3 px behind the hand, 10 px ahead
    g.lineBetween(h.x - gx * 3, h.y - gy * 3, h.x + gx * gl, h.y + gy * gl);
    if (this.skin) drawAlienFront(g, this, this.skin); // alien hand wraps the grip
    if (this.dead) {
      if (this.cfx.piece) drawHatPiece(g, this.cfx.piece, false, artFx(this.cfx, this.cfx.piece.f, false));
      return;
    }
    if (!this.showHud) return;

    // Leader crown on the head (gold #f8c828, ~11 px wide, 2 px above the head).
    if (leader) {
      const hx = P[PT.HEAD].x;
      const top = P[PT.HEAD].y - this.dim.head - 2;
      g.fillStyle(0xf8c828, 1);
      g.fillRect(hx - 5.5, top - 3, 11, 3);
      g.fillTriangle(hx - 5.5, top - 3, hx - 2.5, top - 3, hx - 5.5, top - 8);
      g.fillTriangle(hx - 2, top - 3, hx + 2, top - 3, hx, top - 9);
      g.fillTriangle(hx + 2.5, top - 3, hx + 5.5, top - 3, hx + 5.5, top - 8);
    }

    // ROUNDS HP bar above the head: lime fill, dark olive rim, shrinks from the right.
    const bw = 48;
    const bh = 5;
    const bx = p.x - bw / 2;
    const by = p.y - p.hh - 12 - bh - (leader ? 8 : 0);
    const frac = Math.max(0, Math.min(1, p.hp / p.stats.maxHp));
    g.fillStyle(0x33490b, 1);
    g.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    g.fillStyle(0x9fca21, 1);
    g.fillRect(bx, by, bw * frac, bh);

    // Ammo: yellow dots (#f2b620, d 4, pitch 10) in a level row just above the gun hand; reload refills them in order.
    const max = p.stats.ammo;
    const cx0 = h.x;
    // Alien helmets sit right above the gun hand: keep the row above the helmet so it never covers the face.
    const cy0 = this.skin ? Math.min(h.y - 10, P[PT.HEAD].y - this.dim.head - 5) : h.y - 10;
    const loaded = p.reloadT > 0 ? Math.floor((1 - p.reloadT / (GUN.reload * p.stats.reloadMul)) * max) : p.ammo;
    for (let i = 0; i < max; i++) {
      const o = (i - (max - 1) / 2) * 10;
      g.fillStyle(0xf2b620, i < loaded ? 1 : 0.22);
      g.fillCircle(cx0 + o, cy0, 2);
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