import Phaser from 'phaser';
import { BLOCK, MOVE } from '../sim/constants';
import { MapData, solidAt } from '../sim/map';
import { Player } from '../sim/world';

// ROUNDS-style fighter: round body with a face, two procedural legs, a floating hand with the gun
// on the aim ray (research/04 §1.1, §2.1). Everything is drawn in code; no sprites.

const R = MOVE.radius;
const THIGH = 13;
const SHIN = 13;
const HIP_Y = R * 0.55;
const STEP_DIST = 22;
const STEP_TIME = 0.09;
const GUN_RADIUS = R + 14;

interface Foot { x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; t: number; planted: boolean; }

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

export class FighterView {
  feet: [Foot, Foot];
  squash = 1; // 1 = round; <1 squashed; >1 stretched
  squashV = 0;
  kick = 0; // gun recoil offset (px)
  flash = 0; // white flash timer
  lean = 0;
  leanV = 0;
  blink = 0;

  constructor(public color: number, public dark: number, x: number, y: number) {
    const mk = (ox: number): Foot => ({ x: x + ox, y: y + R + 10, fromX: x, fromY: y, toX: x, toY: y, t: 1, planted: true });
    this.feet = [mk(-6), mk(6)];
  }

  reset(x: number, y: number): void {
    for (const [i, f] of this.feet.entries()) {
      f.x = x + (i ? 6 : -6);
      f.y = y + R + 10;
      f.t = 1;
      f.planted = true;
    }
    this.squash = 1;
    this.squashV = 0;
    this.kick = 0;
    this.flash = 0;
  }

  onShot(): void { this.kick = 9; }
  onHit(): void { this.flash = 0.06; this.squash = 0.8; }
  onLand(speed: number): void { this.squash = Math.max(0.72, 1 - speed / 3000); }
  onJump(): void { this.squash = 1.18; }

  update(p: Player, map: MapData, dt: number): void {
    // Squash spring (underdamped, so it wobbles once).
    const k = 420;
    const c = 2 * 0.45 * Math.sqrt(k);
    this.squashV += (k * (1 - this.squash) - c * this.squashV) * dt;
    this.squash += this.squashV * dt;
    // Lean spring follows horizontal speed.
    const leanTarget = Math.max(-0.35, Math.min(0.35, p.vx * 0.0007));
    this.leanV += (400 * (leanTarget - this.lean) - 2 * 0.55 * 20 * this.leanV) * dt;
    this.lean += this.leanV * dt;
    this.kick = Math.max(0, this.kick - dt * 90);
    this.flash = Math.max(0, this.flash - dt);
    this.blink -= dt;
    if (this.blink < -3 - Math.random() * 3) this.blink = 0.1;

    // Feet: planted on the ground with step targets; tucked in the air.
    if (!p.grounded) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        const side = i === 0 ? -1 : 1;
        const tuck = p.vy < 0 ? 6 : 12;
        const tx = p.x + side * 7 - p.vx * 0.012;
        const ty = p.y + HIP_Y + tuck + Math.min(10, Math.abs(p.vy) * 0.004);
        f.x += (tx - f.x) * Math.min(1, dt * 22);
        f.y += (ty - f.y) * Math.min(1, dt * 22);
        f.planted = false;
        f.t = 1;
      }
      return;
    }
    let stepping = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (!f.planted) {
        // Just landed: put the foot straight on the ground.
        const side = i === 0 ? -1 : 1;
        f.x = p.x + side * 7;
        f.y = groundY(map, f.x, p.y);
        f.planted = true;
      }
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / STEP_TIME);
        const e = f.t;
        f.x = f.fromX + (f.toX - f.fromX) * e;
        f.y = f.fromY + (f.toY - f.fromY) * e - Math.sin(Math.PI * e) * 9;
        stepping = true;
      }
    }
    if (!stepping) {
      let best = -1;
      let bestD = STEP_DIST;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const ideal = p.x + side * 7 + p.vx * 0.07;
        const d = Math.abs(this.feet[i].x - ideal) + Math.abs(this.feet[i].y - groundY(map, ideal, p.y));
        if (d > bestD) { bestD = d; best = i; }
      }
      if (best >= 0) {
        const f = this.feet[best];
        const side = best === 0 ? -1 : 1;
        f.fromX = f.x; f.fromY = f.y;
        f.toX = p.x + side * 7 + p.vx * 0.11;
        f.toY = groundY(map, f.toX, p.y);
        f.t = 0;
      }
    }
  }

  draw(g: Phaser.GameObjects.Graphics, p: Player, time: number): void {
    const x = p.x;
    const y = p.y;
    const sq = this.squash;
    const sx = 1 / Math.sqrt(Math.max(0.5, sq));
    const sy = sq;
    const white = this.flash > 0;
    const body = white ? 0xffffff : this.color;
    const line = white ? 0xffffff : this.dark;
    const face = Math.cos(p.aim) >= 0 ? 1 : -1;

    // Legs
    g.lineStyle(4, line, 1);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const hx = x + (i === 0 ? -5 : 5) + Math.sin(this.lean) * 4;
      const hy = y + HIP_Y * sy;
      const knee = ik2(hx, hy, f.x, f.y, THIGH, SHIN, face === 1 ? -1 : 1);
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(knee.x, knee.y);
      g.lineTo(f.x, f.y);
      g.strokePath();
      g.fillStyle(line, 1);
      g.fillCircle(f.x, f.y, 2.5);
    }

    // Block shield ring
    if (p.blockT > 0) {
      const a = p.blockT / BLOCK.duration;
      g.lineStyle(4, 0xffffff, 0.9 * a);
      g.strokeCircle(x, y, R + 10 + (1 - a) * 10);
      g.fillStyle(0xffffff, 0.12 * a);
      g.fillCircle(x, y, R + 10 + (1 - a) * 10);
    }

    // Body
    g.fillStyle(body, 1);
    g.fillEllipse(x, y, R * 2 * sx, R * 2 * sy);

    // Face: two eyes looking toward the aim
    if (!white) {
      const ex = Math.cos(p.aim) * 5;
      const ey = Math.sin(p.aim) * 4 - 2;
      const eh = this.blink > 0 ? 1.2 : 4.2;
      g.fillStyle(this.dark, 1);
      g.fillEllipse(x + ex - 4.5, y + ey, 3.6, eh);
      g.fillEllipse(x + ex + 4.5, y + ey, 3.6, eh);
    }

    // Floating hand + gun on the aim ray
    const ca = Math.cos(p.aim);
    const sa = Math.sin(p.aim);
    const gr = GUN_RADIUS - this.kick;
    const hx = x + ca * gr;
    const hy = y + sa * gr;
    const len = 18;
    g.lineStyle(7, line, 1);
    g.lineBetween(hx - ca * 4, hy - sa * 4, hx + ca * len, hy + sa * len);
    g.fillStyle(body, 1);
    g.fillCircle(hx, hy, 5);

    // Ammo pips under the body, reload arc while reloading
    const ammo = p.ammo;
    const max = p.stats.ammo;
    const py = y - R - 12;
    if (p.reloadT > 0) {
      const t = 1 - p.reloadT / (1.6 * p.stats.reloadMul);
      g.lineStyle(3, 0xffffff, 0.8);
      g.beginPath();
      g.arc(x, py, 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, t)));
      g.strokePath();
    } else {
      for (let i = 0; i < max; i++) {
        const px = x + (i - (max - 1) / 2) * 8;
        g.fillStyle(i < ammo ? 0xffffff : 0xffffff, i < ammo ? 0.95 : 0.18);
        g.fillCircle(px, py, 2.6);
      }
    }
    void time;
  }
}

function groundY(map: MapData, x: number, y: number): number {
  for (let d = 0; d < 80; d += 2) {
    if (solidAt(map, x, y + d)) return y + d;
  }
  return y + R + 10;
}