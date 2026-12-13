import Phaser from 'phaser';
import { BLOCK, GUN, MOVE, PUNCH, WEAPONS, magazine, type WeaponId } from '../sim/constants';
import { drawSight, drawWeapon, drawWeaponPop, WEAPON_ART } from './weapons';
import { MapData, solidAt } from '../sim/map';
import { Player } from '../sim/world';
import { Skin, skinById } from './alien/skins';
import { CosmeticFx, Look } from './alien/cosmetics';
import { artFx, drawHatPiece } from './alien/cosmetics-art';
import { DIM, Dims, PT, Rig, armOf, legOf } from './stickman/rig';
import { drawBackItem, drawHeadDetails, drawHandItem, drawOutfit } from './stickman/cosmetics';

// Stick Fight style fighter: an active ragdoll (stickman/rig.ts) whose points are pulled by damped
// springs toward a procedural pose computed here. Client-only visual layer: the pelvis is
// spring-locked to the sim position (hard clamp MAX_DRIFT), gameplay never reads anything from here.
// After die() the springs switch off and the same points fall as a ragdoll (no pop).
// Every look uses the same stickman rig. A Skin is retained as visual metadata and team colour only.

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
  hitFlash: 0.04, // s of full-white body after a hit (2-3 frames at 60 Hz; ROUNDS/SF: a blink, not a glow)
  flinchKick: 7.5, // rad/s of upper-body lean velocity per hit, along the hit direction
  jumpStretch: 5.5, // squash spring velocity at take-off (peak stretch ~ +0.17)
  landSquash: 0.3, // squash per 1000 px/s of landing speed (clamped 0.08..0.3)
  hpHold: 0.42, // s the white damage chunk waits before it drains
  hpDrain: 1.5, // bar fractions per second the chunk drains at
  bobKick: 95, // px/s of downward hip velocity when a running foot plants
  deathSpin: 7, // rad/s of tumble at a kill (scaled by the hit speed)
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

/** Result of ik2: one shared object, read it before the next call (zero allocation per frame). */
const IK = { x: 0, y: 0 };

export function ik2(hx: number, hy: number, tx: number, ty: number, a: number, b: number, bend: 1 | -1) {
  const dx = tx - hx;
  const dy = ty - hy;
  let d = Math.hypot(dx, dy);
  d = Math.min(Math.max(d, Math.abs(a - b) + 0.01), a + b - 0.01);
  const base = Math.atan2(dy, dx);
  const cosA = (a * a + d * d - b * b) / (2 * a * d);
  const ang = base + bend * Math.acos(Math.max(-1, Math.min(1, cosA)));
  IK.x = hx + Math.cos(ang) * a;
  IK.y = hy + Math.sin(ang) * a;
  return IK;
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
  /** Squash (<0) / stretch (>0) of the drawn body about its pivot (fraction of height); render only. */
  sq = new Spring(20, 0.3);
  /** Upper-body lean (rad) kicked by hits and shots; adds to the speed lean. */
  flinch = new Spring(15, 0.3);
  flash = 0;
  face: 1 | -1 = 1;
  twoHand = false; // heavy weapon: the off hand reaches the fore-grip
  dead = false;
  /** Face expression timers and accessory sway. */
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
  private pumpT = 0;
  private weaponPop: WeaponId = 'pistol';
  private weaponPopT = 0;
  private weaponText: Phaser.GameObjects.Text | null = null;
  time = 0;
  /** Fist swing: seconds since the 'punch' event (99 = none), its aim, and which hand throws it (alternates). */
  punchAge = 99;
  punchDir = 0;
  punchHand: 0 | 1 = 0;
  /** Wall-slide pose weight 0..1 (smoothed) and the side of the wall. */
  wallK = 0;
  wallSide = 1;
  /** Drawn width factor of the body (1 / sqrt of the squash). */
  sx = 1;
  /** Overrides the name tag (default: 'YOU' for player 0, the skin name for the bot). */
  nameTag: string | null = null;
  // HP bar state: the green fill is the real HP, the white chunk is the damage taken that drains after a hold.
  private hpTrail = -1;
  private hpFrac = 1;
  private hpHold = 0;
  private barKick = 0;
  private crownT = 0;
  private nameT: Phaser.GameObjects.Text | null = null;
  private nameKey = '';
  private nameW = 0;
  private ammoT: Phaser.GameObjects.Text | null = null;
  private ammoKey = '';
  private cooldownT: Phaser.GameObjects.Text | null = null;
  private cooldownKey = '';
  // Squash transform of the drawn points (applied in draw, undone after it).
  private xfOn = false;
  private xfSx = 1;
  private xfSy = 1;
  private xfX = 0;
  private xfY = 0;
  private pivK = 1;
  private landSq = 0;
  private breathPh = Math.random() * 6.28;
  private saved = new Float64Array(22);
  private nextBlink = 2 + Math.random() * 2;
  private prevVx = 0;
  private accel = 0;
  private landT = 0;
  private landBend = 0;
  private needSnap = true;

  constructor(public color: number, public dark: number, x: number, y: number, skin: Skin | null = null) {
    const mk = (ox: number): Foot => ({ x: x + ox, y: y + MOVE.hh, fromX: x, fromY: y, toX: x, toY: y, t: 1, planted: true });
    this.feet = [mk(-7), mk(7)];
    this.setSkin(skin);
  }

  /** Switches cosmetic skin metadata; all looks keep the original stickman body plan. */
  setSkin(skin: Skin | null): void {
    this.skin = skin;
    this.dim = DIM;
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
    this.sq.x = this.sq.v = 0;
    this.flinch.x = this.flinch.v = 0;
    this.wallK = 0;
    this.sx = 1;
    this.xfOn = false;
    this.hpTrail = -1;
    this.hpHold = 0;
    this.barKick = 0;
    this.landSq = 0;
    this.punchAge = 99;
    this.pumpT = this.weaponPopT = 0;
    this.weaponText?.setVisible(false);
    this.dead = false;
    this.needSnap = true;
    this.landT = 0;
    this.accel = 0;
    this.prevVx = 0;
    this.rig.dead = false;
  }

  // ---- events ---------------------------------------------------------------------------------

  /** Swing start ('punch' event): the fist shoots out along `dir`, the body leans into it. */
  onPunch(dir = this.gunDir): void {
    if (this.dead) return;
    this.punchAge = 0;
    this.punchDir = dir;
    this.punchHand = this.punchHand === 0 ? 1 : 0;
    const dx = Math.cos(dir);
    const dy = Math.sin(dir);
    const P = this.rig;
    P.impulse(PT.CHEST, dx * 260, dy * 120);
    P.impulse(PT.HEAD, dx * 200, dy * 80);
    this.pushX.v += dx * 90;
  }

  /** `recoil` is the 'shot' event field (px/s of kick); heavy weapons pass more. */
  onPickup(kind: WeaponId): void {
    this.weaponPop = kind;
    this.weaponPopT = 0.8;
  }

  onShot(recoil = 160, aim = this.gunDir, kind: WeaponId = 'pistol'): void {
    if (this.dead) return;
    const dx = Math.cos(aim);
    const dy = Math.sin(aim);
    const r = Math.max(0, recoil);
    if (kind === 'shotgun') {
      this.pumpT = 0.15;
      const pel = this.rig.pts[PT.PELVIS];
      const spin = (Math.sign(dx) || this.face) * -10; // not in sources: chosen
      for (const q of this.rig.pts) {
        q.vx += -dx * r - spin * (q.y - pel.y);
        q.vy += -dy * r + spin * (q.x - pel.x);
      }
    }
    this.kick.v += -r * 0.35; // hand snaps back, springs forward
    this.kick.x = Math.min(11, this.kick.x + r * 0.04);
    this.flip.v += TUNE.flipKick * clamp(r / 160, 0, 2.4); // not in sources: chosen (small automatic kicks, readable heavy kick)
    const P = this.rig;
    P.impulse(PT.CHEST, -dx * r * TUNE.recoilChest, -dy * r * TUNE.recoilChest);
    P.impulse(PT.HEAD, -dx * r * TUNE.recoilHead, -dy * r * TUNE.recoilHead - r * 0.2);
    P.impulse(PT.HAND_A, -dx * r * TUNE.recoilHand, -dy * r * TUNE.recoilHand);
    P.impulse(PT.HAND_B, -dx * r * TUNE.recoilHand * 0.6, -dy * r * TUNE.recoilHand * 0.6);
    this.pushX.v += -dx * r * TUNE.recoilPush;
    this.pushY.v += -dy * r * TUNE.recoilPush * 0.5;
    this.bend.v += r * 0.012; // knees give a little
    // The upper body rocks back against the shot, the whole body squishes a hair (Stick Fight revolver: 10-20 deg back lean).
    this.flinch.v -= dx * clamp(r / 160, 0.7, 2) * 2.6;
    this.sq.v -= clamp(r / 160, 0.7, 2) * 0.9;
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
      // Flinch: the upper body whips along the hit, the body squashes against it (white flash below).
      this.flinch.v += ux * TUNE.flinchKick;
      this.sq.v -= 2.4 + Math.abs(uy) * 1.2;
    }
    this.flash = TUNE.hitFlash;
    this.hurtT = 0.45;
    this.barKick = 1;
    this.hpHold = TUNE.hpHold;
  }

  /** Fallback when the caller has no hit position. */
  onHit(): void {
    this.hit(this.rig.pts[PT.CHEST].x, this.rig.pts[PT.CHEST].y, -this.face, -0.2);
  }

  onLand(speed: number): void {
    this.landBend = clamp(speed / 1500, 0.2, 0.6);
    this.landT = 0.17; // squash holds ~0.17 s, then recovers (research/09)
    this.bend.v += this.landBend * 14;
    // Impact squash: instant on contact, held with the crouch, then it springs back past rest (small overshoot).
    const a = clamp(speed / 1000 * TUNE.landSquash, 0.08, 0.3);
    this.landSq = a * 0.6;
    this.sq.x = Math.min(this.sq.x, -a);
    this.sq.v = 0;
    this.flinch.v += (Math.random() - 0.5) * 0.8;
  }

  onJump(): void {
    // Stick Fight: no wind-up, the legs tuck at once (research/09 jump section). The body stretches up at take-off.
    this.bend.v += 7;
    this.landT = 0;
    this.landSq = 0;
    this.sq.x = Math.max(this.sq.x, 0);
    this.sq.v += TUNE.jumpStretch;
  }

  /** Motors off; keeps the current pose and velocities, adds the killing hit's momentum. */
  die(vx: number, vy: number): void {
    if (this.dead) return;
    this.dead = true;
    // Fling: the body tumbles in the direction of the killing hit (spin ~ hit speed) and hops up a little so it
    // clears the floor before the ragdoll settles. One white frame pair marks the kill (the hit flash already ran).
    const sp = Math.hypot(vx, vy);
    const dirX = Math.abs(vx) > 40 ? Math.sign(vx) : this.face * -1;
    const spin = dirX * TUNE.deathSpin * clamp(sp / 700, 0.55, 1.5) * (0.85 + Math.random() * 0.3);
    this.rig.kill(vx, vy - clamp(sp * 0.18, 120, 320), spin);
    this.flash = TUNE.hitFlash * 1.5;
    this.hpHold = TUNE.hpHold;
    this.barKick = 1;
    this.sq.x = this.sq.v = 0;
    this.sx = 1;
    // The hat leaves the head as its own small rigid piece (Stick Fight style).
    const lh = this.cfx.lastHat;
    if (this.look && this.look.hat !== 'none' && lh) {
      const hd = this.rig.pts[PT.HEAD];
      const pop = 300 + Math.random() * 140;
      this.cfx.piece = {
        x: lh.x, y: lh.y, vx: hd.vx + lh.ux * pop + (Math.random() - 0.5) * 140, vy: hd.vy + lh.uy * pop - 60,
        a: Math.atan2(lh.ux, -lh.uy), av: (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 9), id: this.look.hat, f: lh.f, k: lh.k, still: false, tint: this.look.tint?.hat ?? 0,
      };
    }
  }

  /** Drawn gun angle: the aim, rotated up and back by the recoil flip. */
  gunAng(): number { return this.gunDir - this.face * clamp(this.flip.x, -0.5, 2.2); }

  private swordAngle(): number {
    const t = this.punchAge;
    const arc = t < 0.08 ? -0.95 * (1 - t / 0.08) : t < 0.18 ? Math.sin((t - 0.08) * Math.PI / 0.1) * 0.7 : 0;
    return arc * this.face; // not in sources: chosen
  }

  /** Visual muzzle position (front end of the gun block), for muzzle flash alignment. */
  muzzle(kind: WeaponId = 'pistol'): { x: number; y: number } {
    const h = this.rig.pts[PT.HAND_A];
    const l = WEAPON_ART[kind].tip;
    const a = this.gunAng();
    const x = h.x + Math.cos(a) * l;
    const y = h.y + Math.sin(a) * l;
    // The body is drawn squashed about (xfX, xfY): the flash must come out of the drawn barrel.
    if (this.xfOn) return { x: this.xfX + (x - this.xfX) * this.xfSx, y: this.xfY + (y - this.xfY) * this.xfSy };
    return { x, y };
  }

  // ---- simulation -----------------------------------------------------------------------------

  update(p: Player, map: MapData, dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.punchAge += dt;
    this.pumpT = Math.max(0, this.pumpT - dt);
    this.weaponPopT = Math.max(0, this.weaponPopT - dt);
    this.map = map;
    this.flash = Math.max(0, this.flash - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.blinkT = Math.max(0, this.blinkT - dt);
    this.nextBlink -= dt;
    // Blink: a short lid close; one in five is a double blink.
    if (this.nextBlink <= 0) { this.blinkT = 0.09; this.nextBlink = Math.random() < 0.2 ? 0.22 : 2.2 + Math.random() * 2.8; }
    this.crownT += dt;
    this.barKick = Math.max(0, this.barKick - dt * 5);
    // HP bar: the white chunk (damage taken) holds, then drains to the real value; healing / a new round snaps it.
    const frac = clamp(p.hp / p.stats.maxHp, 0, 1);
    if (this.hpTrail < 0 || frac > this.hpTrail) this.hpTrail = frac;
    if (frac < this.hpFrac - 1e-4 && this.hpHold < TUNE.hpHold * 0.5) this.hpHold = TUNE.hpHold;
    this.hpFrac = frac;
    if (this.hpTrail > frac) {
      if (this.hpHold > 0) this.hpHold -= dt;
      else this.hpTrail = Math.max(frac, this.hpTrail - (TUNE.hpDrain + (this.hpTrail - frac) * 2) * dt);
    }
    const hd = this.rig.pts[PT.HEAD];
    this.sway.step(clamp(-(hd.vx - (this.dead ? 0 : p.vx)) * 0.0035, -0.9, 0.9), dt);
    this.airUp = !p.grounded && p.vy < -150;
    this.cfx.step(dt, hd.vx - (this.dead ? 0 : p.vx), hd.vy - (this.dead ? 0 : p.vy), this.dead ? 0 : p.vx, this.dead ? 0 : p.vy, this.face, this.airUp || (!p.grounded && !this.dead));
    if (this.dead) { this.xfOn = false; this.rig.step(map, dt); this.cfx.stepPiece(dt, (x, y) => solidAt(map, x, y)); return; }

    // Facing with hysteresis so the body does not flicker when aiming straight up or down.
    const c = Math.cos(p.aim);
    if (c > 0.12) this.face = 1;
    else if (c < -0.12) this.face = -1;
    this.gunDir = p.aim;

    const dvx = p.vx - this.prevVx;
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
    this.flinch.step(0, dt);
    this.flinch.x = clamp(this.flinch.x, -0.6, 0.6);

    // Squash / stretch target: held crouch after a landing, speed stretch in the air, breathing when idle.
    let sqT: number;
    if (!p.grounded) sqT = clamp(Math.abs(p.vy) / 1500, 0, 1) * 0.12;
    else if (this.landT > 0) sqT = -this.landSq;
    else sqT = moving ? 0 : Math.sin(this.time * 2.7 + this.breathPh) * 0.014;
    this.sq.step(sqT, dt);
    this.sq.x = clamp(this.sq.x, -0.34, 0.26);
    // Wall slide: weight follows wall contact in the air (not while still rising fast off the wall).
    const onWall = !p.grounded && p.wallDir !== 0 && p.vy > -260;
    if (onWall) this.wallSide = p.wallDir;
    this.wallK += ((onWall ? 1 : 0) - this.wallK) * (1 - Math.exp(-dt * 20));
    // Transform of the drawn points: scale about the soles on the ground, about the hips in the air.
    this.pivK += ((p.grounded ? 1 : 0) - this.pivK) * (1 - Math.exp(-dt * 24));
    this.xfSy = 1 + this.sq.x;
    this.xfSx = 1 - this.sq.x * 0.6;
    this.sx = this.xfSx;
    this.xfX = p.x;
    this.xfY = p.y + p.hh * this.pivK;
    this.xfOn = Math.abs(this.sq.x) > 0.004;

    if (this.pumpT > 0 && p.lockT > 0 && !this.needSnap) {
      this.xfOn = false;
      for (const q of this.rig.pts) { q.k = q.c = 0; q.g = MOVE.gravity; }
      const a = this.anchor(p);
      this.rig.step(map, dt, { x: a.x, y: a.y, maxDrift: TUNE.maxDrift });
      return;
    }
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
        if (this.wallK > 0.01) {
          // Wall slide: both soles press the wall, one a little higher with the knee out (ROUNDS blob hugging the wall).
          const wd = this.wallSide;
          const wx = p.x + wd * (MOVE.hw + 1);
          const wy = p.y + p.hh - (i === 0 ? 2 : 15);
          f.x += (wx - f.x) * this.wallK;
          f.y += (wy - f.y) * this.wallK;
        }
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
        // The sole lands: the hips dip (run bob, Stick Fight +-3 px at one stride per 0.175 s).
        if (f.t >= 1) this.pushY.v += TUNE.bobKick * clamp(Math.abs(p.vx) / 260, 0.3, 1);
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
    const an = this.anchor(p);
    const bend = clamp(this.bend.x, -0.2, 1.15);
    const crouch = clamp(bend, 0, 1);
    const set = (i: number, tx: number, ty: number, w: number, z: number) => {
      const q = P[i];
      q.tx = tx; q.ty = ty; q.k = w * w; q.c = 2 * z * w;
      q.tvx = p.vx; q.tvy = p.vy;
    };
    // Lean follows speed and acceleration (a stop leans back), crouch hunches forward.
    const hunch = 0.6;
    // Flinch lean (hits, shots) adds on top; against a wall the body leans away from it.
    const lean = clamp(p.vx * TUNE.runLean + this.accel * TUNE.accLean + f * (0.06 + hunch * crouch) + (p.grounded ? 0 : p.vy * 0.00006 * f) + this.flinch.x - this.wallSide * 0.2 * this.wallK, -TUNE.maxLean - 0.2, TUNE.maxLean + 0.2);
    const pel = P[PT.PELVIS];
    const breathe = 1 + 0.035 * Math.sin(this.time * 2.7 + this.breathPh) * (moving(p) ? 0.3 : 1);
    set(PT.PELVIS, an.x, an.y, 46, 0.85);
    const D = this.dim;
    const ARM = armOf(D);
    const cx = pel.x + Math.sin(lean) * D.torso * breathe;
    const cy = pel.y - Math.cos(lean) * D.torso * breathe;
    set(PT.CHEST, cx, cy, 30, 0.5);
    const ch = P[PT.CHEST];
    const headAng = lean * 0.55 + f * 0.2 + (p.grounded ? 0 : (p.vy < 0 ? -0.05 : 0.1) * f);
    set(PT.HEAD, ch.x + Math.sin(headAng) * D.neck, ch.y - Math.cos(headAng) * D.neck, 22, 0.3);

    if (!p.weapon) {
      this.setFistTargets(set, ch, f, ARM, crouch);
      this.setLegTargets(p.grounded, set, pel, f);
      return;
    }
    const heavy = this.twoHand || p.weapon === 'minigun' || p.weapon === 'shotgun' || p.weapon === 'sniper' || p.weapon === 'rocket';
    const swing = p.weapon === 'sword' ? this.swordAngle() : 0;
    // Gun arm: hand on the aim ray; heavy weapon pulls the grip hand back and the off hand to the fore-grip.
    const reach = (heavy ? 14 : ARM * 0.9) - this.kick.x;
    const ga = this.gunAng() + swing;
    set(PT.HAND_A, ch.x + Math.cos(ga) * reach, ch.y + Math.sin(ga) * reach, 36, 0.55);
    const ha = P[PT.HAND_A];
    const eA = ik2(ch.x, ch.y, ha.x, ha.y, D.upper, D.lower, f as 1 | -1);
    set(PT.ELB_A, eA.x, eA.y, 26, 0.5);

    // Off arm: swings against the legs while running, raised in the air, fore-grip with two hands.
    const fL = this.feet[0];
    const fR = this.feet[1];
    let bx: number; let by: number;
    if (heavy) {
      const r2 = ARM * 0.95 - this.kick.x * 0.7;
      bx = ch.x + Math.cos(ga) * r2; by = ch.y + Math.sin(ga) * r2 + 1.5;
    } else {
      let ang: number; // from straight down, + toward +x
      if (!p.grounded) ang = -f * (p.vy < 0 ? 2.5 : 1.9);
      else ang = clamp((fL.x - fR.x) * 0.06, -1.1, 1.1) * (moving(p) ? 1 : 0.2) - f * (0.12 + 0.5 * crouch) + Math.sin(this.time * 1.7) * 0.05;
      const len = ARM * 0.93;
      bx = ch.x + Math.sin(ang) * len; by = ch.y + Math.cos(ang) * len;
      if (this.wallK > 0.01) { // wall slide: the free hand reaches up the wall
        bx += (ch.x + this.wallSide * len * 0.5 - bx) * this.wallK;
        by += (ch.y - len * 0.85 - by) * this.wallK;
      }
    }
    set(PT.HAND_B, bx, by, 24, 0.35);
    const hb = P[PT.HAND_B];
    const eB = ik2(ch.x, ch.y, hb.x, hb.y, D.upper, D.lower, f as 1 | -1);
    set(PT.ELB_B, eB.x, eB.y, 22, 0.45);

    this.setLegTargets(p.grounded, set, pel, f);
  }

  /** Unarmed arms: both fists in a boxing guard; a swing throws one fist along the aim and pulls it back. */
  private setFistTargets(set: (i: number, tx: number, ty: number, w: number, z: number) => void, ch: { x: number; y: number }, f: number, ARM: number, crouch: number): void {
    const P = this.rig.pts;
    const D = this.dim;
    const age = this.punchAge;
    const out = age < 0.08 ? age / 0.08 : Math.max(0, 1 - (age - 0.08) / 0.24); // 0 guard .. 1 arm straight
    const bob = Math.sin(this.time * 5) * 1.5;
    for (const h of [0, 1] as const) {
      const hand = h === 0 ? PT.HAND_A : PT.HAND_B;
      const elb = h === 0 ? PT.ELB_A : PT.ELB_B;
      // Guard: front fist up by the chin, rear fist lower; the hunch of a crouch pulls them in.
      const gx = ch.x + f * ARM * (h === 0 ? 0.62 : 0.42);
      const gy = ch.y + ARM * ((h === 0 ? 0.0 : 0.22) + 0.18 * crouch) + bob * (h === 0 ? 1 : -1);
      let tx = gx;
      let ty = gy;
      let w = 30;
      if (h === 1 && this.wallK > 0.01) { // wall slide: the rear fist reaches up the wall
        tx += (ch.x + this.wallSide * ARM * 0.5 - tx) * this.wallK;
        ty += (ch.y - ARM * 0.85 - ty) * this.wallK;
      }
      if (this.punchHand === h && out > 0 && !this.dead) {
        const l = ARM * 0.98 * out;
        const ex = ch.x + Math.cos(this.punchDir) * l;
        const ey = ch.y + Math.sin(this.punchDir) * l;
        tx = gx + (ex - gx) * out;
        ty = gy + (ey - gy) * out;
        w = 60;
      }
      set(hand, tx, ty, w, 0.6);
      const q = P[hand];
      const e = ik2(ch.x, ch.y, q.x, q.y, D.upper, D.lower, f as 1 | -1);
      set(elb, e.x, e.y, 26, 0.5);
    }
  }

  private setLegTargets(grounded: boolean, set: (i: number, tx: number, ty: number, w: number, z: number) => void, pel: { x: number; y: number }, f: number): void {
    const P = this.rig.pts;
    const D = this.dim;
    const fL = this.feet[0];
    const fR = this.feet[1];
    // Legs: feet follow the gait targets, knees follow IK from the real hip and foot.
    const fl = P[PT.FOOT_L];
    const fr = P[PT.FOOT_R];
    const planted = grounded;
    set(PT.FOOT_L, fL.x, fL.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    set(PT.FOOT_R, fR.x, fR.y, planted ? 52 : 26, planted ? 0.8 : 0.4);
    const kb = (f === 1 ? -1 : 1) as 1 | -1;
    const kL = ik2(pel.x, pel.y, fl.x, fl.y, D.thigh, D.shin, kb);
    set(PT.KNEE_L, kL.x, kL.y, 28, 0.5);
    const kR = ik2(pel.x, pel.y, fr.x, fr.y, D.thigh, D.shin, kb);
    set(PT.KNEE_R, kR.x, kR.y, 28, 0.5);
  }

  // ---- drawing --------------------------------------------------------------------------------

  /**
   * `leader`: this player has more round wins (gold crown, research/08 item 12).
   * Look: Stick Fight strokes (research/08 1.1-1.3); HP bar, ammo dots from ROUNDS (items 7, 13).
   */
  draw(g: Phaser.GameObjects.Graphics, p: Player, time: number, leader = false): void {
    // Squash / stretch: the rig points are scaled about the pivot for the duration of the draw, then restored
    // (zero allocation; the rig itself and the sim never see the transform).
    const on = this.xfOn && !this.dead;
    const P = this.rig.pts;
    const S = this.saved;
    if (on) {
      const sx = this.xfSx; const sy = this.xfSy; const ox = this.xfX; const oy = this.xfY;
      for (let i = 0; i < P.length; i++) {
        const q = P[i];
        S[i * 2] = q.x; S[i * 2 + 1] = q.y;
        q.x = ox + (q.x - ox) * sx;
        q.y = oy + (q.y - oy) * sy;
      }
    }
    if (this.dead) this.hideName();
    this.drawBody(g, p, time, leader);
    this.weaponText = drawWeaponPop(g, p, this.weaponPop, this.weaponPopT, this.weaponText);
    if (on) for (let i = 0; i < P.length; i++) { P[i].x = S[i * 2]; P[i].y = S[i * 2 + 1]; }
  }

  private drawBody(g: Phaser.GameObjects.Graphics, p: Player, time: number, leader: boolean): void {
    const P = this.rig.pts;
    const white = this.flash > 0;
    const col = white ? 0xffffff : this.color;
    const w = this.dim.line;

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

    drawBackItem(g, this);
    poly(PT.PELVIS, PT.KNEE_L, PT.FOOT_L);
    poly(PT.PELVIS, PT.KNEE_R, PT.FOOT_R);
    poly(PT.CHEST, PT.ELB_B, PT.HAND_B);
    poly(PT.PELVIS, PT.CHEST);
    drawOutfit(g, this);
    poly(PT.CHEST, PT.HEAD);
    g.fillStyle(col, 1);
    g.fillCircle(P[PT.HEAD].x, P[PT.HEAD].y, this.dim.head);
    g.lineStyle(0.8, this.dark, 0.8);
    g.strokeCircle(P[PT.HEAD].x, P[PT.HEAD].y, this.dim.head);
    drawHeadDetails(g, this);

    const h = P[PT.HAND_A];
    if (!p.weapon) {
      poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
      const fr = this.dim.line * 0.62;
      g.fillStyle(col, 1);
      g.fillCircle(h.x, h.y, fr);
      g.fillCircle(P[PT.HAND_B].x, P[PT.HAND_B].y, fr);
      drawHandItem(g, this, PT.HAND_B, PT.ELB_B, true);
      drawHandItem(g, this, PT.HAND_A, PT.ELB_A, false);
      if (this.dead) {
        if (this.cfx.piece) drawHatPiece(g, this.cfx.piece, false, artFx(this.cfx, this.cfx.piece.f, false));
        return;
      }
      this.drawBars(g, p, leader, false);
      return;
    }
    poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
    drawHandItem(g, this, PT.HAND_B, PT.ELB_B, true);
    const limp = this.dead || (this.pumpT > 0 && p.lockT > 0);
    const ang = limp ? Math.atan2(h.y - P[PT.ELB_A].y, h.x - P[PT.ELB_A].x)
      : this.gunAng() + (p.weapon === 'sword' ? this.swordAngle() : 0);
    drawWeapon(g, p.weapon, h.x, h.y, ang, 1, this.face, white);
    if (p.weapon === 'sniper' && p.alive && this.map) {
      const tip = WEAPON_ART.sniper.tip;
      drawSight(g, this.map, h.x + Math.cos(ang) * tip, h.y + Math.sin(ang) * tip, p.aim);
    }
    drawHandItem(g, this, PT.HAND_A, PT.ELB_A, false);
    if (this.dead) {
      if (this.cfx.piece) drawHatPiece(g, this.cfx.piece, false, artFx(this.cfx, this.cfx.piece.f, false));
      return;
    }
    this.drawBars(g, p, leader, true);
    void time;
  }

  /** Name, HP, magazine/reload, and attack readiness. */
  private drawBars(g: Phaser.GameObjects.Graphics, p: Player, leader: boolean, armed: boolean): void {
    const P = this.rig.pts;
    if (!this.showHud) { this.hideName(); return; }

    // ROUNDS HP bar above the head: lime fill, dark olive rim, shrinks from the right. Damage shows as a white
    // chunk that holds for a moment, then drains to the green edge; a hit makes the bar pop and shake for a few frames.
    const bw = 48;
    const bh0 = 5;
    const kick = this.barKick;
    const bh = bh0 + kick * 1.5;
    const bx = p.x - bw / 2 + (kick > 0.3 ? Math.sin(this.time * 90) * 1.4 * kick : 0);
    const hudScale = this.hudScale(g);
    const hasAmmo = armed && !!p.weapon;
    const actionTail = (hasAmmo ? 27 : 17) * hudScale;
    const headTop = P[PT.HEAD].y - this.dim.head;
    const hatPad = this.look?.hat && this.look.hat !== 'none' ? 13 : 0;
    const by = Math.min(p.y - p.hh - 12 - actionTail, headTop - hatPad - 6 * hudScale - actionTail);
    const frac = Math.max(0, Math.min(1, p.hp / p.stats.maxHp));
    const trail = Math.max(frac, this.hpTrail);
    g.fillStyle(0x33490b, 1);
    g.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
    g.fillStyle(0x182204, 1); // empty track
    g.fillRect(bx, by, bw, bh);
    if (trail > frac) {
      g.fillStyle(0xffffff, 1);
      g.fillRect(bx + bw * frac, by, bw * (trail - frac), bh);
    }
    g.fillStyle(kick > 0.6 ? 0xe9ff9a : 0x9fca21, 1);
    g.fillRect(bx, by, bw * frac, bh);
    if (frac > 0) { // soft top highlight on the fill
      g.fillStyle(0xd2ee6c, 0.5);
      g.fillRect(bx, by, bw * frac, bh * 0.38);
    }

    // Name tag above the bar (ROUNDS: white small caps), the gold crown of the round leader beside it.
    this.drawTag(g, p, p.x, by - 9, leader);

    const barW = 42 * hudScale;
    const barH = 5 * hudScale;
    const trackX = p.x - barW / 2;
    if (hasAmmo && p.weapon) {
      const ammoY = by + 10 * hudScale;
      const max = Math.max(1, magazine(p.weapon, p.stats));
      const reloadDuration = Math.max(0.01, GUN.reload * p.stats.reloadMul);
      const reloading = p.reloadT > 0;
      const reloadProgress = clamp(1 - p.reloadT / reloadDuration, 0, 1);
      const loaded = reloading ? Math.floor(reloadProgress * max) : clamp(p.ammo, 0, max);
      const ratio = reloading ? reloadProgress : clamp(p.ammo / max, 0, 1);
      const color = WEAPON_ART[p.weapon].color;
      g.fillStyle(0x111522, 0.96);
      g.fillRect(trackX, ammoY, barW, barH);
      if (max > 8) {
        g.fillStyle(color, 1);
        g.fillRect(trackX + hudScale, ammoY + hudScale, (barW - 2 * hudScale) * ratio, 2 * hudScale);
      } else {
        const step = barW / max;
        const radius = Math.min(1.45 * hudScale, step * 0.27, barH * 0.35);
        for (let i = 0; i < max; i++) {
          g.fillStyle(color, i < loaded ? 1 : 0.28);
          g.fillCircle(trackX + step * (i + 0.5), ammoY + barH / 2, radius);
        }
        if (reloading) {
          g.fillStyle(0xffd24a, 0.95);
          g.fillRect(trackX + hudScale, ammoY + barH - hudScale, (barW - 2 * hudScale) * reloadProgress, hudScale);
        }
      }
      this.drawStatusText(g, 'ammo', reloading ? 'RELOAD' : 'AMMO', trackX - 2 * hudScale, ammoY + barH / 2, color, hudScale);
    } else {
      this.ammoT?.setVisible(false);
    }

    const cooldownY = by + (hasAmmo ? 18 : 10) * hudScale;
    const cooldown = p.weapon ? WEAPONS[p.weapon].cooldown : PUNCH.cooldown;
    const ready = 1 - clamp(p.cooldown / Math.max(0.01, cooldown), 0, 1);
    const actionColor = p.weapon ? WEAPON_ART[p.weapon].color : this.color;
    g.fillStyle(0x111522, 0.96);
    g.fillRect(trackX, cooldownY, barW, barH);
    g.fillStyle(actionColor, 1);
    g.fillRect(trackX + hudScale, cooldownY + hudScale, (barW - 2 * hudScale) * ready, 2 * hudScale);
    this.drawStatusText(g, 'cooldown', ready > 0.98 ? 'READY' : 'ATK', trackX - 2 * hudScale, cooldownY + barH / 2, actionColor, hudScale);
  }

  // ---- name tag + crown -------------------------------------------------------------------------

  private nameString(p: Player): string {
    if (this.nameTag) return this.nameTag;
    if (p.id === 0) return 'YOU';
    return this.skin ? this.skin.name.toUpperCase() : 'BOT';
  }

  private hideName(): void {
    if (this.nameT && this.nameT.visible) this.nameT.setVisible(false);
    this.ammoT?.setVisible(false);
    this.cooldownT?.setVisible(false);
  }

  private hudScale(g: Phaser.GameObjects.Graphics): number {
    const canvas = g.scene.sys.game.canvas;
    const cssWidth = canvas.getBoundingClientRect().width;
    const zoom = g.scene.cameras.main.zoom;
    if (!cssWidth || !canvas.width || !zoom) return 1;
    return clamp(1 / (cssWidth / canvas.width * zoom), 1, 2.6);
  }

  private drawStatusText(g: Phaser.GameObjects.Graphics, kind: 'ammo' | 'cooldown', text: string, right: number, cy: number, color: number, scale: number): void {
    const sc = g.scene;
    let t = kind === 'ammo' ? this.ammoT : this.cooldownT;
    if (!t || !t.active || t.scene !== sc) {
      t = sc.add.text(0, 0, '', { fontFamily: 'Rubik, system-ui, sans-serif', fontSize: '9px', fontStyle: '800', color: '#ffffff', stroke: '#0a1020', strokeThickness: 2 });
      t.setOrigin(1, 0.5).setResolution(3);
      sc.children.moveAbove(t, g);
      if (kind === 'ammo') this.ammoT = t;
      else this.cooldownT = t;
    }
    const key = `${text}:${color}`;
    if (kind === 'ammo') {
      if (key !== this.ammoKey) { t.setText(text); t.setColor('#' + mixHex(color, 0xffffff, 0.48).toString(16).padStart(6, '0')); this.ammoKey = key; }
    } else if (key !== this.cooldownKey) {
      t.setText(text); t.setColor('#' + mixHex(color, 0xffffff, 0.48).toString(16).padStart(6, '0')); this.cooldownKey = key;
    }
    t.setScale(scale).setPosition(right, cy + g.y).setAlpha(g.alpha).setVisible(g.visible);
  }

  /**
   * Name in the fighter's colour with a dark outline (Stick Fight S13 / ROUNDS R6), one pooled Text per fighter that
   * only re-renders when the string or colour changes. The leader's gold crown sits beside it (small, bobbing,
   * with a glint every few seconds) instead of on the head, where hats and the helmet would cover it.
   */
  private drawTag(g: Phaser.GameObjects.Graphics, p: Player, cx: number, cy: number, leader: boolean): void {
    const sc = g.scene;
    let t = this.nameT;
    if (!t || !t.active || t.scene !== sc) {
      t = sc.add.text(0, 0, '', { fontFamily: 'Rubik, system-ui, sans-serif', fontSize: '12px', fontStyle: '800', color: '#ffffff', stroke: '#0a1020', strokeThickness: 3 });
      t.setOrigin(0.5, 0.5).setResolution(3);
      sc.children.moveAbove(t, g);
      this.nameT = t;
      this.nameKey = '';
      if (typeof document !== 'undefined' && document.fonts) void document.fonts.load('800 12px Rubik').then(() => { this.nameKey = ''; });
    }
    const str = this.nameString(p);
    const key = str + this.color;
    if (key !== this.nameKey) {
      this.nameKey = key;
      t.setText(str);
      t.setColor('#' + mixHex(this.color, 0xffffff, 0.45).toString(16).padStart(6, '0'));
      this.nameW = t.width;
    }
    const cw = leader ? 14 : 0; // crown cell width incl. gap
    const total = this.nameW + cw;
    const tx = cx - total / 2 + cw + this.nameW / 2;
    t.setPosition(tx, cy + g.y);
    t.setAlpha(g.alpha);
    t.setVisible(g.visible);
    if (!leader) return;

    // Crown (gold #f8c828): band, three points with round tips, a red gem, darker underside; bobs and glints.
    const kx = cx - total / 2 + 5.5;
    const ky = cy + 5 + Math.sin(this.crownT * 3.2) * 0.8;
    g.fillStyle(0x7a5410, 0.55); // underside shadow
    g.fillRect(kx - 5.5, ky - 0.5, 11, 1.5);
    g.fillStyle(0xf8c828, 1);
    g.fillRect(kx - 5.5, ky - 3.5, 11, 3.5);
    g.fillTriangle(kx - 5.5, ky - 3.5, kx - 2, ky - 3.5, kx - 5.5, ky - 9);
    g.fillTriangle(kx - 2.6, ky - 3.5, kx + 2.6, ky - 3.5, kx, ky - 10);
    g.fillTriangle(kx + 2, ky - 3.5, kx + 5.5, ky - 3.5, kx + 5.5, ky - 9);
    g.fillStyle(0xffe680, 1);
    g.fillCircle(kx - 5.5, ky - 9, 1.1);
    g.fillCircle(kx, ky - 10, 1.2);
    g.fillCircle(kx + 5.5, ky - 9, 1.1);
    g.fillStyle(0xd0342c, 1);
    g.fillCircle(kx, ky - 1.8, 1.1);
    const gl = (this.crownT % 3.1) / 0.3; // 0..1 during the first 0.3 s of every 3.1 s
    if (gl < 1) {
      const r = Math.sin(gl * Math.PI) * 3.2;
      g.fillStyle(0xffffff, 0.95);
      g.fillTriangle(kx + 2 - r, ky - 6, kx + 2 + r, ky - 6, kx + 2, ky - 6 - r * 1.3);
      g.fillTriangle(kx + 2 - r, ky - 6, kx + 2 + r, ky - 6, kx + 2, ky - 6 + r * 1.3);
    }
  }
}

/** Linear mix of two 0xRRGGBB colours without allocation (t = 0 -> a, 1 -> b). */
function mixHex(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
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