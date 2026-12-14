import Phaser from 'phaser';
import { BLOCK, DT, MOVE, WEAPONS, magazine, type WeaponId } from '../sim/constants';
import { attackCooldown, reloadDuration } from '../sim/starters';
import { drawPhalanxShield, drawSight, drawWeapon, drawWeaponPop, WEAPON_ART } from './weapons';
import { MapData, solidAt } from '../sim/map';
import type { Player } from '../sim/world';
import { Skin, skinById } from './alien/skins';
import { CosmeticFx, Look } from './alien/cosmetics';
import { artFx, drawHatPiece } from './alien/cosmetics-art';
import { DIM, Dims, PT, Rig, armOf, legOf } from './stickman/rig';
import { BodyMotion } from './stickman/motion';
import { drawBackItem, drawHeadDetails, drawHandItem, drawOutfit } from './stickman/cosmetics';
import { reduceShakeEnabled } from './camera';

// Stick Fight style fighter: an active ragdoll (stickman/rig.ts) whose points are pulled by damped
// springs toward a procedural pose computed here. Client-only visual layer: the pelvis is
// spring-locked to the sim position (hard clamp MAX_DRIFT), gameplay never reads anything from here.
// After die() the springs switch off and the same points fall as a ragdoll (no pop).
// Every look uses the same stickman rig. A Skin is retained as visual metadata and team colour only.

const ITEM_CLEARANCE: Partial<Record<WeaponId, number>> = { chainsaw: 18, hammer: 21, swordShield: 21, club: 16, axe: 26, halberd: 26, crossbow: 22, summoner: 16, storm: 12 };
/** Pair guns are drawn as two single guns, one in each hand. */
const PAIR_BASE: Partial<Record<WeaponId, WeaponId>> = { akimbo: 'pistol', akimboUzi: 'uzi' };
const swings = (id: WeaponId) => id === 'sword' || id === 'swordShield' || id === 'hammer' || id === 'club' || id === 'axe' || id === 'halberd';

// ---- tuning constants -------------------------------------------------------------------------
export const TUNE = {
  hipFactor: 0.97, // standing hip height / full leg length
  bendToHip: 0.62, // how much one unit of knee bend shortens the hip height
  runLean: 0.0006, // lean (rad) per px/s of speed (video: 0-15 deg; the owner wants it visible)
  accLean: 0.00003, // lean (rad) per px/s^2 of acceleration (stop = lean back)
  maxLean: 0.38,
  maxDrift: 16, // px, hard clamp of the pelvis to the sim anchor
  recoilChest: 1.4, recoilHead: 1.9, recoilHand: 2, recoilPush: 0.8,
  hitImpulse: 460,
  flipKick: 22, // rad/s of arm-flip velocity per standard shot (peak ~85 deg at ~0.15 s, back in ~0.45 s)
  hitFlash: 0.04, // s of full-white body after a hit (2-3 frames at 60 Hz; ROUNDS/SF: a blink, not a glow)
  flinchKick: 7.5, // rad/s of upper-body lean velocity per hit, along the hit direction
  jumpStretch: 5.5, // squash spring velocity at take-off (peak stretch ~ +0.17)
  recovery: 0.17, // s from landing to a relaxed stance
  landSquash: 0.3, // squash per 1000 px/s of landing speed (clamped 0.08..0.3)
  hpHold: 0.42, // s the white damage chunk waits before it drains
  hpDrain: 1.5, // bar fractions per second the chunk drains at
  deathSpin: 7, // rad/s of tumble at a kill (scaled by the hit speed)
};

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
  private readonly motion = new BodyMotion();
  private rootX = 0;
  private floorY = 0;
  private frameVx = 0;
  private frameVy = 0;
  bend = new Spring(28, 0.62); // knee flex: 0 straight, 1 deep crouch, <0 stretched
  kick = new Spring(28, 0.35); // gun arm pushed back along the aim (px)
  flip = new Spring(8, 0.4); // gun arm swings up and back after a shot (rad; research/09: revolver ~130 deg in 0.1 s, back in 0.5 s)
  pushX = new Spring(16, 0.45); // whole body shove (px), clamped by MAX_DRIFT
  pushY = new Spring(16, 0.45);
  /** Squash (<0) / stretch (>0) of the drawn body about its pivot (fraction of height); render only. */
  sq = new Spring(23, 0.55);
  /** Upper-body lean (rad) kicked by hits and shots; adds to the speed lean. */
  flinch = new Spring(16, 0.46);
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
  /** Pair guns: the last shot came from the off hand. */
  private offHand = false;
  private weaponPopT = 0;
  private weaponText: Phaser.GameObjects.Text | null = null;
  time = 0;
  /** Fist swing: seconds since the 'punch' event (99 = none), its aim, and which hand throws it (alternates). */
  punchAge = 99;
  punchDir = 0;
  punchHand: 0 | 1 = 0;
  /** Wind-up (s) of the current heavy swing, 0 for a normal swing. Mirrors WEAPONS[kind].windup. */
  private heavyWind = 0;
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
  private readonly tag = {
    paired: false, x: 0, y: 0, scale: 1, localSeat: 0, left: true, below: false,
    reserve: 0, tail: 0, headTop: 0, pickupY: 0,
  };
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
    this.rootX = x;
    this.floorY = y + MOVE.hh;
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
    this.tag.left = true;
    this.tag.below = false;
    this.cfx.reset();
    this.rootX = x;
    this.floorY = y + MOVE.hh;
    this.sway.x = this.sway.v = 0;
    this.pivK = 1;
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
  onPunch(dir = this.gunDir, weapon: WeaponId | null = null): void {
    if (this.dead) return;
    this.punchAge = 0;
    this.punchDir = dir;
    this.punchHand = this.punchHand === 0 ? 1 : 0;
    const dx = Math.cos(dir);
    const dy = Math.sin(dir);
    const P = this.rig;
    this.heavyWind = weapon && WEAPONS[weapon].armour ? WEAPONS[weapon].windup ?? 0 : 0;
    if (this.heavyWind > 0) {
      // Telegraph: lean back and lift before the slam. The forward lunge follows at the hit frame (step).
      P.impulse(PT.CHEST, -dx * 140, -110);
      P.impulse(PT.HEAD, -dx * 120, -90);
      this.pushX.v -= dx * 30;
      return;
    }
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

  /** True from a heavy swing's start until shortly after its hit frame (render cue only). */
  get heavySwing(): boolean { return this.heavyWind > 0 && this.punchAge < this.heavyWind + 0.2; }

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
    this.landT = TUNE.recovery;
    this.bend.v += this.landBend * 14;
    // Change momentum on contact, not the visible height. A buffered jump can interrupt recovery.
    this.landSq = clamp(speed / 1000 * TUNE.landSquash, 0.08, 0.3);
    this.sq.v = Math.min(0, this.sq.v) - this.landSq * 13;
    this.flinch.v += this.motion.drift * 0.9;
  }

  onJump(): void {
    // Stick Fight: no wind-up, the legs tuck at once (research/09 jump section). The body stretches up at take-off.
    this.bend.v += 7;
    this.landT = 0;
    this.landSq = 0;
    this.sq.v = Math.max(0, this.sq.v) + TUNE.jumpStretch;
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
    // Keep the impact silhouette as the motors let go. Its scale relaxes with the hips.
    this.sq.v = 0;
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
    const W = this.heavyWind;
    if (W > 0) {
      // Heavy swing: raise the head up and back over the wind-up, slam through in 0.06 s, then settle.
      const k = clamp(t / W, 0, 1);
      const arc = t < W ? -1.9 * k * k * (3 - 2 * k)
        : t < W + 0.06 ? -1.9 + 2.8 * (t - W) / 0.06
        : t < W + 0.2 ? 0.9 * (1 - (t - W - 0.06) / 0.14) : 0;
      return arc * this.face; // not in sources: chosen
    }
    const arc = t < 0.08 ? -0.95 * (1 - t / 0.08) : t < 0.18 ? Math.sin((t - 0.08) * Math.PI / 0.1) * 0.7 : 0;
    return arc * this.face; // not in sources: chosen
  }

  private twoHanded(kind: WeaponId): boolean {
    return this.twoHand || kind === 'chainsaw' || kind === 'hammer' || kind === 'club' || kind === 'axe' || kind === 'storm' || kind === 'summoner' || kind === 'halberd' || kind === 'crossbow' || kind === 'm4' || kind === 'turret' || kind === 'minigun' || kind === 'shotgun' || kind === 'sniper' || kind === 'rocket';
  }

  /** Pair guns alternate hands; call once per shot before `muzzle`. */
  nextHand(kind: WeaponId): void {
    this.offHand = PAIR_BASE[kind] ? !this.offHand : false;
  }

  /** Visual muzzle position (front end of the gun block), for muzzle flash alignment. */
  muzzle(kind: WeaponId = 'pistol'): { x: number; y: number } {
    const h = this.rig.pts[this.offHand && PAIR_BASE[kind] ? PT.HAND_B : PT.HAND_A];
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
    dt = Math.min(dt, Rig.H * 8);
    this.pumpT = Math.max(0, this.pumpT - dt);
    this.weaponPopT = Math.max(0, this.weaponPopT - dt);
    this.map = map;
    this.flash = Math.max(0, this.flash - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.blinkT = Math.max(0, this.blinkT - dt);
    this.nextBlink -= dt;
    // Blink: a short lid close; one in five is a double blink.
    if (this.nextBlink <= 0) { this.blinkT = 0.09; this.nextBlink = Math.random() < 0.2 ? 0.22 : 2.2 + Math.random() * 2.8; }
    const quiet = reduceShakeEnabled();
    if (!quiet) this.crownT += dt;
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
    // The physics clock can deliver several ticks together. Update the pose and its
    // springs at the solver's cadence, moving the root through the intervening positions.
    const n = Math.min(8, Math.max(1, Math.ceil(dt / Rig.H - 1e-6)));
    const h = dt / n;
    const x0 = this.needSnap ? p.x : this.rootX;
    const y0 = this.needSnap ? p.y + p.hh : this.floorY;
    // Render and simulation clocks drift in and out of phase. Follow velocity between
    // ticks and relax the residual, bounded by one tick. Stationary feet stay anchored.
    const carry = this.needSnap ? 0 : Math.exp(-dt * 24);
    const limitX = Math.abs(p.vx) * DT, limitY = Math.abs(p.vy) * DT;
    const dx = p.x - x0, dy = p.y + p.hh - y0;
    const travelX = dx + carry * clamp(p.vx * dt - dx, -limitX, limitX);
    const travelY = dy + carry * clamp(p.vy * dt - dy, -limitY, limitY);
    this.frameVx = clamp(travelX / dt, -1600, 1600);
    this.frameVy = clamp(travelY / dt, -1600, 1600);
    const a = clamp((p.vx - this.prevVx) / dt, -9000, 9000);
    this.prevVx = p.vx;
    for (let i = 1; i <= n; i++) {
      this.rootX = x0 + travelX * (i / n);
      this.floorY = y0 + travelY * (i / n);
      this.time += h;
      const before = this.punchAge;
      this.punchAge += h;
      if (this.heavyWind > 0 && before < this.heavyWind && this.punchAge >= this.heavyWind && !this.dead) {
        const dx = Math.cos(this.punchDir), dy = Math.sin(this.punchDir);
        this.rig.impulse(PT.CHEST, dx * 320, dy * 140 + 60);
        this.rig.impulse(PT.HEAD, dx * 240, dy * 100 + 50);
        this.pushX.v += dx * 110;
      }
      const hd = this.rig.pts[PT.HEAD];
      const vx = this.dead ? 0 : p.vx, vy = this.dead ? 0 : p.vy;
      this.sway.step(clamp(-(hd.vx - vx) * 0.0035, -0.9, 0.9), h);
      this.airUp = !p.grounded && p.vy < -150;
      this.cfx.step(h, hd.vx - vx, hd.vy - vy, vx, vy, this.face, !p.grounded && !this.dead);
      if (this.dead) {
        const hips = this.rig.pts[PT.PELVIS];
        const x = hips.x, y = hips.y;
        this.rig.step(map, h);
        if (this.xfOn) {
          this.xfX += hips.x - x;
          this.xfY += hips.y - y;
          this.sq.step(0, h);
          this.scalePose();
        }
        this.cfx.stepPiece(h, (x, y) => solidAt(map, x, y));
      } else {
        this.accel += (a - this.accel) * (1 - Math.exp(-h * 22));
        this.pose(p, map, h, quiet);
      }
    }
  }

  private pose(p: Player, map: MapData, dt: number, quiet: boolean): void {
    // Facing with hysteresis so the body does not flicker when aiming straight up or down.
    // Follow the assisted strike through contact, even when the cursor points away.
    const aim = this.punchAge < .18 + this.heavyWind && (!p.weapon || !WEAPONS[p.weapon].projectile) ? this.punchDir : p.aim;
    const c = Math.cos(aim);
    if (c > 0.12) this.face = 1;
    else if (c < -0.12) this.face = -1;
    this.gunDir = aim;

    const m = this.motion;
    const onWall = !p.grounded && p.wallDir !== 0 && p.vy > -260;
    if (onWall) this.wallSide = p.wallDir;
    this.wallK += ((onWall ? 1 : 0) - this.wallK) * (1 - Math.exp(-dt * 20));
    m.step(p, this.face, clamp(this.bend.x, 0, 1), this.wallK, this.wallSide,
      this.time, this.breathPh, dt, this.needSnap, quiet);

    this.landT = Math.max(0, this.landT - dt);
    const recovery = this.landT / TUNE.recovery;
    const groundBend = p.crouching ? 0.95 : 0.2 * m.run + this.landBend * recovery;
    const bendT = groundBend + (0.06 + 0.46 * m.rise - groundBend) * m.air;
    this.bend.step(bendT, dt);
    this.bend.x = clamp(this.bend.x, -0.2, 1.15);
    this.kick.step(0, dt);
    this.flip.step(0, dt);
    this.pushX.step(0, dt);
    this.pushY.step(0, dt);
    this.flinch.step(0, dt);
    this.flinch.x = clamp(this.flinch.x, -0.6, 0.6);

    const stretch = clamp(Math.abs(p.vy) / 1500, 0, 1) * 0.1;
    const sqT = m.air * stretch + (1 - m.air) * (m.breath * 0.016 - this.landSq * recovery);
    this.sq.step(sqT, dt);
    this.sq.x = clamp(this.sq.x, -0.3, 0.23);
    // Transform of the drawn points: scale about the soles on the ground, about the hips in the air.
    this.pivK += ((p.grounded ? 1 : 0) - this.pivK) * (1 - Math.exp(-dt * 24));
    this.scalePose();
    this.xfX = this.rootX;
    this.xfY = this.floorY - p.hh * (1 - this.pivK);

    if (this.pumpT > 0 && p.lockT > 0 && !this.needSnap) {
      this.xfOn = false;
      for (const q of this.rig.pts) { q.k = q.c = 0; q.g = MOVE.gravity; }
      const a = this.anchor();
      this.rig.step(map, dt, { x: a.x, y: a.y, maxDrift: TUNE.maxDrift });
      return;
    }
    this.setTargets(p, this.needSnap ? 0 : dt);
    const anchor = this.anchor();
    if (this.needSnap) {
      // Targets of child points depend on the parent's current position: settle the chain first (no pop at spawn).
      for (let i = 0; i < 3; i++) { this.rig.snap(); this.setTargets(p, 0); }
      this.rig.snap();
      this.needSnap = false;
      return;
    }
    this.rig.step(map, dt, { x: anchor.x, y: anchor.y, maxDrift: TUNE.maxDrift,
      floor: p.grounded ? this.floorY : undefined });
  }

  private scalePose(): void {
    const stretch = this.sq.x * this.motion.strength;
    this.xfSy = 1 + stretch;
    this.xfSx = this.sx = 1 - stretch * 0.6;
    this.xfOn = Math.abs(stretch) > 0.0001;
  }

  private hipH(): number {
    return legOf(this.dim) * TUNE.hipFactor * (1 - clamp(this.bend.x, -0.2, 1.15) * TUNE.bendToHip);
  }

  private anchor(): { x: number; y: number } {
    return { x: this.rootX + this.pushX.x, y: this.floorY - this.hipH() + this.pushY.x + this.motion.bob };
  }

  /** Writes the spring targets (world space) and gains of every point. */
  private setTargets(p: Player, dt: number): void {
    const P = this.rig.pts;
    const f = this.face;
    const an = this.anchor();
    const m = this.motion;
    const bend = clamp(this.bend.x, -0.2, 1.15);
    const crouch = clamp(bend, 0, 1);
    const set = (i: number, tx: number, ty: number, w: number, z: number) => {
      const q = P[i];
      q.tx = tx; q.ty = ty; q.k = w * w; q.c = 2 * z * w;
      q.tvx = this.frameVx; q.tvy = this.frameVy; q.g = 0;
    };
    // Lean follows speed and acceleration (a stop leans back), crouch hunches forward.
    const hunch = 0.6;
    // Flinch lean (hits, shots) adds on top; against a wall the body leans away from it.
    const lean = clamp(p.vx * TUNE.runLean + this.accel * TUNE.accLean + m.turn * (0.06 + hunch * crouch)
      + m.air * p.vy * 0.00006 * m.turn + this.flinch.x + m.roll - this.wallSide * 0.2 * this.wallK,
      -TUNE.maxLean - 0.2, TUNE.maxLean + 0.2);
    const pel = P[PT.PELVIS];
    const breathe = 1 + 0.035 * m.breath;
    set(PT.PELVIS, an.x - this.frameVx * dt, an.y - this.frameVy * dt, 46, 0.85);
    const D = this.dim;
    const ARM = armOf(D);
    const cx = pel.x + Math.sin(lean) * D.torso * breathe;
    const cy = pel.y - Math.cos(lean) * D.torso * breathe;
    set(PT.CHEST, cx, cy, 30, 0.5);
    const ch = P[PT.CHEST];
    const headAng = lean * 0.55 + m.turn * (0.2 + m.air * (0.1 - m.rise * 0.15)) - m.roll * 0.7;
    set(PT.HEAD, ch.x + Math.sin(headAng) * D.neck, ch.y - Math.cos(headAng) * D.neck, 40, 0.65);
    // The short neck inherits some shoulder velocity so a take-off cannot flip the face down.
    const head = P[PT.HEAD];
    head.tvx += (ch.vx - head.tvx) * 0.35;
    head.tvy += (ch.vy - head.tvy) * 0.35;

    if (!p.weapon) {
      this.setFistTargets(set, ch, ARM, crouch);
      this.setLegTargets(dt, set, pel, f);
      return;
    }
    const heavy = this.twoHanded(p.weapon);
    const swing = swings(p.weapon) ? this.swordAngle() : 0;
    // Bring a raised prop around the face on the shoulder arc. Keep both hands on the same
    // prop axis. The displayed angle, simulation and hitboxes stay unchanged.
    const reach = (heavy ? 14 : ARM * 0.9) - this.kick.x;
    const ga = this.gunAng() + swing;
    const up = Math.max(0, -Math.sin(this.gunDir));
    const shoulder = ga + f * (heavy ? 1.08 : 0.61) * up * up * up;
    const gripX = ch.x + Math.cos(shoulder) * reach;
    const gripY = ch.y + Math.sin(shoulder) * reach;
    set(PT.HAND_A, gripX, gripY, 36, 0.55);
    const ha = P[PT.HAND_A];
    const eA = ik2(ch.x, ch.y, ha.x, ha.y, D.upper, D.lower, f as 1 | -1);
    set(PT.ELB_A, eA.x, eA.y, 26, 0.5);

    // Off arm: swings against the legs while running, raised in the air, fore-grip with two hands.
    let bx: number; let by: number;
    if (PAIR_BASE[p.weapon]) {
      // Pair guns: the off hand points the second gun along the aim, clearly lower and a little behind.
      const sh = shoulder + f * 0.5;
      const offReach = reach * 0.86 - (this.offHand ? this.kick.x * 0.5 : 0);
      bx = ch.x + Math.cos(sh) * offReach; by = ch.y + Math.sin(sh) * offReach + 5;
    } else if (heavy) {
      const gap = ARM * 0.95 - this.kick.x * 0.7 - reach;
      bx = gripX + Math.cos(ga) * gap; by = gripY + Math.sin(ga) * gap + 1.5;
    } else {
      const stride = -m.swing * m.strength * 0.95 - m.turn * (0.22 + 0.5 * crouch);
      const afloat = -m.turn * (1.8 + m.rise * 0.65);
      const ang = stride + (afloat - stride) * m.air + m.drift * (0.1 + m.air * 0.42);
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

    this.setLegTargets(dt, set, pel, f);
  }

  /** Unarmed arms: both fists in a boxing guard; a swing throws one fist along the aim and pulls it back. */
  private setFistTargets(set: (i: number, tx: number, ty: number, w: number, z: number) => void, ch: { x: number; y: number }, ARM: number, crouch: number): void {
    const D = this.dim;
    const age = this.punchAge;
    const t = age < 0.08 ? age / 0.08 : Math.max(0, 1 - (age - 0.08) / 0.24);
    const out = t * t * (3 - 2 * t);
    const m = this.motion;
    const bob = m.breath * 1.5 + m.drift;
    for (const h of [0, 1] as const) {
      const hand = h === 0 ? PT.HAND_A : PT.HAND_B;
      const elb = h === 0 ? PT.ELB_A : PT.ELB_B;
      // Guard: front fist up by the chin, rear fist lower; the hunch of a crouch pulls them in.
      const sign = h === 0 ? 1 : -1;
      const swing = sign * m.swing * m.strength;
      const reach = h === 0 ? 0.69 + m.run * 0.04 : 0.29 - m.run * 0.49;
      const guardX = m.turn * reach + swing * (h === 0 ? 0.19 : 0.53);
      const guardY = (h === 0 ? -0.04 : 0.34) + 0.15 * crouch - swing * 0.15 * m.turn;
      // The trailing arm sweeps back for balance. Route changes of side below the chin.
      const airX = m.turn * (h === 0 ? 0.85 : -0.84);
      const airY = h === 0 ? 0.08 - 0.3 * m.rise : 0.18 - 0.62 * m.rise + m.drift * 0.28;
      const gx = ch.x + ARM * (guardX + (airX - guardX) * m.air) + sign * m.drift * 2;
      const gy = ch.y + ARM * (guardY + (airY - guardY) * m.air + 0.45 * (1 - m.turn * m.turn)) + bob * sign;
      let tx = gx;
      let ty = gy;
      let w = 33;
      if (h === 1 && this.wallK > 0.01) { // wall slide: the rear fist reaches up the wall
        tx += (ch.x + this.wallSide * ARM * 0.5 - tx) * this.wallK;
        ty += (ch.y - ARM * 0.85 - ty) * this.wallK;
      }
      if (this.punchHand === h && out > 0 && !this.dead) {
        const l = ARM * 0.98;
        const ex = ch.x + Math.cos(this.punchDir) * l;
        const ey = ch.y + Math.sin(this.punchDir) * l;
        tx = gx + (ex - gx) * out;
        ty = gy + (ey - gy) * out;
        w = 60;
      }
      set(hand, tx, ty, w, 0.6);
      // Follow the intended hand arc, not the previous side of the torso. Near the
      // centre line the elbow folds down instead of choosing between opposite IK bends.
      const dx = tx - ch.x;
      const e = ik2(ch.x, ch.y, tx, ty, D.upper, D.lower, dx >= 0 ? 1 : -1);
      const fold = clamp(Math.abs(dx) / D.upper, 0, 1);
      set(elb, ch.x + (e.x - ch.x) * fold, ch.y + D.upper + (e.y - ch.y - D.upper) * fold, 32, 0.66);
    }
  }

  private setLegTargets(dt: number, set: (i: number, tx: number, ty: number, w: number, z: number) => void, pel: { x: number; y: number }, f: number): void {
    const P = this.rig.pts;
    const D = this.dim;
    const fl = P[PT.FOOT_L];
    const fr = P[PT.FOOT_R];
    const support = 1 - this.motion.air;
    for (let i = 0; i < 2; i++) {
      const id = i ? PT.FOOT_R : PT.FOOT_L;
      const q = this.motion.feet[i];
      set(id, this.rootX + q.x - this.frameVx * dt, this.floorY + q.y - this.frameVy * dt,
        30 + 28 * support, 0.52 + 0.34 * support);
      P[id].tvx += q.vx * (0.3 + 0.55 * support);
      P[id].tvy += q.vy * (0.3 + 0.55 * support);
    }
    const kb = (f === 1 ? -1 : 1) as 1 | -1;
    const kL = ik2(pel.x, pel.y, fl.x, fl.y, D.thigh, D.shin, kb);
    set(PT.KNEE_L, kL.x, kL.y, 28, 0.5);
    const kR = ik2(pel.x, pel.y, fr.x, fr.y, D.thigh, D.shin, kb);
    set(PT.KNEE_R, kR.x, kR.y, 28, 0.5);
  }

  // ---- drawing --------------------------------------------------------------------------------

  /** Measure the full stack before drawing either fighter. The top fallback can make two
   * vertically distant players share a label row, even when their hitboxes are far apart. */
  private planTag(p: Player, scale: number, top: number, bottom: number): void {
    const tag = this.tag;
    const head = this.rig.pts[PT.HEAD].y;
    const headY = this.xfOn && !this.dead ? this.xfY + (head - this.xfY) * this.xfSy : head;
    const hatPad = this.look?.hat && this.look.hat !== 'none' ? 13 : 0;
    tag.headTop = headY - this.dim.head - hatPad;
    tag.scale = scale;
    tag.tail = (p.weapon ? 25 : 14) * scale;
    tag.reserve = (this.weaponPopT > 0 ? 55 : 22) * scale;
    // Leave room for a raised prop. Use the aim pose so a recoil spring never shakes the readout.
    // The shield initially expands to 1.3 × 46 world units. Its bright ring is drawn
    // after the fighter, so neither the gauge above nor a pickup below may touch it.
    const shield = p.blockT > 0 ? 60 : 0;
    let highest = Math.min(tag.headTop, p.y - shield);
    if (p.weapon) {
      const reach = this.twoHanded(p.weapon) ? 14 : armOf(this.dim) * 0.9;
      const up = Math.max(0, -Math.sin(this.gunDir));
      const lift = up * (reach + WEAPON_ART[p.weapon].tip);
      const radius = ITEM_CLEARANCE[p.weapon] ?? 0;
      const profile = radius * Math.abs(Math.cos(this.gunDir));
      highest = Math.min(highest, p.y - p.hh + 6 - lift - profile);
      // In midair the body stretches away from its simulation anchor. Leave the label
      // above the broad end of the weapon, even when the hands lag behind a change of aim.
      if (radius) {
        const hand = this.rig.pts[PT.HAND_A].y;
        const edge = hand - up * WEAPON_ART[p.weapon].center - radius;
        highest = Math.min(highest, this.xfOn ? this.xfY + (edge - this.xfY) * this.xfSy : edge);
      }
    }
    const above = Math.min(p.y - p.hh - 12, highest - 6 * scale) - tag.tail;
    // Keep enough clearance for the guide line, with hysteresis against bobbing on the threshold.
    tag.below = above - tag.reserve < top + (tag.below ? 16 : 9) * scale;
    tag.y = clamp(tag.below ? p.y + Math.max(p.hh, shield) + tag.reserve + 10 * scale : above,
      top + tag.reserve, bottom - tag.tail);
  }

  /** Lay out both labels in the same camera space, using the displayed (including predicted) poses.
   * The centre of a tag follows its player except where the two tags would cover each other or clip. */
  static drawPair(g: Phaser.GameObjects.Graphics, views: [FighterView, FighterView],
    p0: Player, p1: Player, time: number, leader: number, me: 0 | 1): void {
    const a = views[0].tag, b = views[1].tag;
    const cam = g.scene.cameras.main;
    const scale = views[0].hudScale(g);
    const half = cam.width / (2 * cam.zoom);
    const anchor = cam.scrollX + cam.width / 2;
    const left = anchor - half + 47 * scale;
    const right = anchor + half - 47 * scale;
    a.paired = b.paired = true;
    a.localSeat = b.localSeat = me;
    const top = cam.scrollY + cam.height * (1 - 1 / cam.zoom) / 2 - g.y;
    const bottom = top + cam.height / cam.zoom;
    views[0].planTag(p0, scale, top, bottom);
    views[1].planTag(p1, scale, top, bottom);
    a.x = clamp(p0.x, left, right);
    b.x = clamp(p1.x, left, right);
    // Keep the ordering through tiny crossovers during a grapple. Release smoothly when
    // one fighter jumps away. Include the transient pickup ribbon in the clearance.
    if (Math.abs(p1.x - p0.x) > 10 * scale) a.left = p0.x < p1.x;
    if (p0.alive && p1.alive) {
      const start = Math.max(Math.min(a.y - a.reserve, p0.y - p0.hh), Math.min(b.y - b.reserve, p1.y - p1.hh));
      const end = Math.min(Math.max(a.y + a.tail, p0.y + p0.hh), Math.max(b.y + b.tail, p1.y + p1.hh));
      const gap = 95 * scale * clamp((end - start + 40 * scale) / (30 * scale), 0, 1);
      if (Math.abs(a.x - b.x) < gap) {
        const mid = clamp((a.x + b.x) / 2, left + gap / 2, right - gap / 2);
        a.x = mid + (a.left ? -gap / 2 : gap / 2);
        b.x = mid + (a.left ? gap / 2 : -gap / 2);
      }
    }
    views[0].draw(g, p0, time, leader === 0);
    views[1].draw(g, p1, time, leader === 1);
    a.paired = b.paired = false;
  }

  /**
   * `leader`: this player has more round wins (gold crown, research/08 item 12).
   * Look: Stick Fight strokes (research/08 1.1-1.3); HP bar, ammo dots from ROUNDS (items 7, 13).
   */
  draw(g: Phaser.GameObjects.Graphics, p: Player, time: number, leader = false): void {
    if (this.showHud && !this.tag.paired) {
      this.tag.localSeat = 0;
      this.tag.x = p.x;
      this.planTag(p, this.hudScale(g), -Infinity, Infinity);
    }
    // Squash / stretch: the rig points are scaled about the pivot for the duration of the draw, then restored
    // (zero allocation; the rig itself and the sim never see the transform).
    const on = this.xfOn;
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
    if (this.tag.paired && this.weaponText?.visible) {
      const t = this.weaponText;
      // A pickup announces itself above the name, never in the middle of the HP or ammo row.
      const pop = reduceShakeEnabled() ? 1 : t.scaleX;
      t.setScale(this.tag.scale * Math.min(pop, 86 / Math.max(1, t.width)));
      t.setPosition(this.tag.x + g.x, this.tag.pickupY + g.y);
    }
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
    const h = P[PT.HAND_A];
    if (!p.weapon) {
      this.drawFace(g, col);
      poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
      const fr = this.dim.line * 0.62;
      g.fillStyle(col, 1);
      g.fillCircle(h.x, h.y, fr);
      g.fillCircle(P[PT.HAND_B].x, P[PT.HAND_B].y, fr);
    } else {
      const limp = this.dead || (this.pumpT > 0 && p.lockT > 0);
      const ang = limp ? Math.atan2(h.y - P[PT.ELB_A].y, h.x - P[PT.ELB_A].x)
        : this.gunAng() + (swings(p.weapon) ? this.swordAngle() : 0);
      // motion: chainsaw chain phase; crossbow 1 = reloading (no bolt on the rail); flail 1 = the ball is out whirling.
      const motion = p.weapon === 'crossbow' ? (p.cooldown > 0.15 ? 1 : 0)
        : p.weapon === 'flail' ? (p.sinceShot < WEAPONS.flail.life ? 1 : 0)
        : this.punchAge < .16 ? this.punchAge : 0;
      if (p.weapon === 'phalanx') {
        // The round shield rides on the off hand, in front of the body.
        const o = P[PT.HAND_B];
        drawPhalanxShield(g, o.x + this.face * 4, o.y, 1, white);
      }
      const pairBase = PAIR_BASE[p.weapon];
      if (pairBase && !limp) {
        // The second gun sits in the off hand, drawn behind the main one.
        const o = P[PT.HAND_B];
        drawWeapon(g, pairBase, o.x, o.y, ang, 1, this.face, white, this.look?.finish, motion, true);
        g.fillStyle(col, 1);
        g.fillCircle(o.x, o.y, w * 0.67);
      }
      drawWeapon(g, pairBase ?? p.weapon, h.x, h.y, ang, 1, this.face, white, this.look?.finish, motion, true);
      if (!limp && this.heavyWind > 0 && this.punchAge < this.heavyWind) {
        // Wind-up cue: a ring closes on the hammer head and lands on the hit frame.
        const k = this.punchAge / this.heavyWind;
        const head = WEAPON_ART[p.weapon].tip - 13;
        const hx = h.x + Math.cos(ang) * head, hy = h.y + Math.sin(ang) * head;
        g.lineStyle(2.5, WEAPON_ART[p.weapon].color, 0.35 + 0.55 * k);
        g.strokeCircle(hx, hy, 30 - 16 * k);
        if (k > 0.7) { g.fillStyle(0xffffff, (k - 0.7) * 1.4); g.fillCircle(hx, hy, 7); }
      }
      if (p.weapon === 'sniper' && p.alive && this.map) {
        const tip = WEAPON_ART.sniper.tip;
        drawSight(g, this.map, h.x + Math.cos(ang) * tip, h.y + Math.sin(ang) * tip, p.aim);
      }
      poly(PT.CHEST, PT.ELB_A, PT.HAND_A);
      g.fillCircle(h.x, h.y, w * 0.72);
      if (this.twoHanded(p.weapon)) g.fillCircle(P[PT.HAND_B].x, P[PT.HAND_B].y, w * 0.67);
    }
    drawHandItem(g, this, PT.HAND_B, PT.ELB_B, true);
    drawHandItem(g, this, PT.HAND_A, PT.ELB_A, false);
    // Keep faces and cosmetics readable when a long held item swings across the head.
    if (p.weapon) this.drawFace(g, col);
    if (this.dead) {
      if (this.cfx.piece) drawHatPiece(g, this.cfx.piece, false, artFx(this.cfx, this.cfx.piece.f, false), this.look?.solarCrown);
      return;
    }
    this.drawBars(g, p, leader);
    void time;
  }

  private drawFace(g: Phaser.GameObjects.Graphics, col: number): void {
    const head = this.rig.pts[PT.HEAD];
    g.fillStyle(col, 1);
    g.fillCircle(head.x, head.y, this.dim.head);
    g.lineStyle(0.8, this.dark, 0.8);
    g.strokeCircle(head.x, head.y, this.dim.head);
    drawHeadDetails(g, this);
  }

  /** Name, HP, magazine/reload, and attack readiness. */
  private drawBars(g: Phaser.GameObjects.Graphics, p: Player, leader: boolean): void {
    if (!this.showHud) { this.hideName(); return; }

    const { scale: hudScale, x: cx, headTop, tail: actionTail, below, reserve } = this.tag;
    const quiet = reduceShakeEnabled();
    const shift = clamp(Math.abs(cx - p.x) / (40 * hudScale), 0, 1);
    const by = this.tag.y - (below ? 0 : 9 * hudScale * shift);
    this.tag.pickupY = by - (quiet ? 35 : 33 + (1 - this.weaponPopT / 0.8) * 5) * hudScale;
    if (shift > 0.15) {
      const y0 = below ? by - reserve : by + actionTail;
      const y1 = below ? p.y + p.hh + 4 : headTop - 3;
      const x0 = cx + clamp(p.x - cx, -16 * hudScale, 16 * hudScale);
      g.lineStyle(2.8 * hudScale, 0x101220, shift * 0.7);
      g.lineBetween(x0, y0, p.x, y1);
      g.lineStyle(1.3 * hudScale, this.color, shift);
      g.lineBetween(x0, y0, p.x, y1);
    }
    this.drawTag(g, p, cx, by - 11 * hudScale, leader, hudScale);
    // Keep the two resources visually different. Health is a continuous gauge with a
    // delayed damage trail. Charges are discrete gold marks with an exact count.
    const hp = clamp(p.hp / p.stats.maxHp, 0, 1);
    const kick = quiet ? 0 : this.barKick;
    const life = hp <= 0.25 ? 0xff5668 : hp <= 0.5 ? 0xffa554 : 0x75ec9e;
    const ink = 0x101126;
    g.save().translateCanvas(cx, by).scaleCanvas(hudScale, hudScale);
    g.fillStyle(ink, 0.97);
    g.fillRoundedRect(-33, -2, 66, p.weapon ? 23 : 11, 4);
    g.fillStyle(0x42405a, 1);
    g.fillRect(-18, 1, 48, 5);
    if (this.hpTrail > hp) {
      g.fillStyle(0xfff8e5, 1);
      g.fillRect(-18 + 48 * hp, 1, 48 * (this.hpTrail - hp), 5);
    }
    g.fillStyle(kick > 0.5 ? 0xfff8e5 : life, 1);
    g.fillRect(-18, 1, 48 * hp, 5);
    g.fillStyle(0xffffff, 0.35);
    g.fillRect(-18, 1, 48 * hp, 1.4);
    g.fillStyle(ink, 0.45);
    for (let x = -6; x < 30; x += 12) g.fillRect(x, 1, 1, 5);
    // A heart stays recognizable even at low health, when both gauges are warm colours.
    g.fillStyle(0xff647b, 1);
    g.fillCircle(-27.4, 2, 2.6);
    g.fillCircle(-23.6, 2, 2.6);
    g.fillTriangle(-29.8, 3, -21.2, 3, -25.5, 7.5);

    const reloading = p.reloadT > 0;
    if (p.weapon) {
      const max = Math.max(1, magazine(p.weapon, p.stats));
      if (reloading) {
        const progress = clamp(1 - p.reloadT / Math.max(0.01, reloadDuration(p)), 0, 1);
        g.fillStyle(0x404462, 1);
        g.fillRect(-29, 11, 42, 6);
        g.fillStyle(0x7deaff, 1);
        g.fillRect(-29, 11, 42 * progress, 6);
      } else {
        // Large magazines group charges into twelve columns. Never round a partly filled
        // column up to a full one, and never draw hundreds of marks on the shared Graphics.
        const n = Math.min(12, max);
        const loaded = n * clamp(p.ammo / max, 0, 1);
        const step = 43 / n;
        for (let i = 0; i < n; i++) {
          const x = -29 + step * i;
          g.fillStyle(0x494762, 1);
          g.fillRect(x, 11, step - 1.4, 6);
          if (loaded <= i) continue;
          g.fillStyle(0xffd657, 1);
          g.fillRect(x, 11, (step - 1.4) * Math.min(1, loaded - i), 6);
        }
      }
      this.drawCount(g, p.ammo, cx + 22.5 * hudScale, by + 14 * hudScale, hudScale, reloading);
    } else this.ammoT?.setVisible(false);

    // The slim sweep vanishes as soon as another attack is ready. Fists never get an ammo row.
    if (p.cooldown > 0 && !reloading) {
      const ready = 1 - clamp(p.cooldown / Math.max(0.01, attackCooldown(p)), 0, 1);
      const y = p.weapon ? 20 : 9;
      g.fillStyle(ink, 1);
      g.fillRect(-28, y - 1, 56, 5);
      g.fillStyle(0x464662, 1);
      g.fillRect(-27, y, 54, 2.5);
      g.fillStyle(0x9befff, 1);
      g.fillRect(-27, y, 54 * ready, 2.5);
    }
    g.restore();
  }

  // ---- name tag + crown -------------------------------------------------------------------------

  private nameString(p: Player): string {
    if (this.nameTag) return this.nameTag;
    if (p.id === this.tag.localSeat) return 'YOU';
    return this.skin ? this.skin.name.toUpperCase() : 'BOT';
  }

  private hideName(): void {
    if (this.nameT && this.nameT.visible) this.nameT.setVisible(false);
    this.ammoT?.setVisible(false);
  }

  private hudScale(g: Phaser.GameObjects.Graphics): number {
    const canvas = g.scene.sys.game.canvas;
    const cssWidth = canvas.getBoundingClientRect().width;
    const zoom = g.scene.cameras.main.zoom;
    if (!cssWidth || !canvas.width || !zoom) return 1;
    // A narrow landscape phone can leave only 336 CSS pixels between its thumb controls.
    // Counter-scale the gauge there too, retaining >9 px type with the normal arena zoom.
    return clamp(1 / (cssWidth / canvas.width * zoom), 1, 3.7);
  }

  private drawCount(g: Phaser.GameObjects.Graphics, ammo: number, x: number, y: number, scale: number, reloading: boolean): void {
    const sc = g.scene;
    let t = this.ammoT;
    if (!t || !t.active || t.scene !== sc) {
      t = sc.add.text(0, 0, '', { fontFamily: 'Rubik, system-ui, sans-serif', fontSize: '10px', fontStyle: '900' });
      t.setOrigin(0.5).setResolution(3);
      sc.children.moveAbove(t, g);
      this.ammoT = t;
      this.ammoKey = '';
    }
    const key = String(ammo) + (reloading ? 'r' : '');
    if (key !== this.ammoKey) {
      this.ammoKey = key;
      t.setText(String(ammo)).setColor(reloading ? '#7deaff' : '#ffe78e');
    }
    t.setScale(scale * Math.min(1, 17 / Math.max(1, t.width))).setPosition(x, y + g.y).setAlpha(g.alpha).setVisible(g.visible);
  }

  /**
   * Name in the fighter's colour with a dark outline (Stick Fight S13 / ROUNDS R6), one pooled Text per fighter that
   * only re-renders when the string or colour changes. The leader's gold crown sits beside it (small, bobbing,
   * with a glint every few seconds) instead of on the head, where hats and the helmet would cover it.
   */
  private drawTag(g: Phaser.GameObjects.Graphics, p: Player, cx: number, cy: number, leader: boolean, scale: number): void {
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
    const total = (this.nameW + cw) * scale;
    const tx = cx + cw * scale / 2;
    t.setScale(scale).setPosition(tx, cy + g.y);
    t.setAlpha(g.alpha);
    t.setVisible(g.visible);
    if (!leader) return;

    // Crown (gold #f8c828): band, three points with round tips, a red gem, darker underside; bobs and glints.
    g.save().translateCanvas(cx - total / 2, cy).scaleCanvas(scale, scale);
    const kx = 5.5;
    const ky = 5 + Math.sin(this.crownT * 3.2) * 0.8;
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
    g.restore();
  }
}

/** Linear mix of two 0xRRGGBB colours without allocation (t = 0 -> a, 1 -> b). */
function mixHex(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
