import Phaser from 'phaser';
import { MOVE } from '../sim/constants';
import { MapData, solidAt } from '../sim/map';

// Client-only verlet ragdoll for deaths (research/04 §2.1 step 5; verlet-js core, MIT).

interface Pt { x: number; y: number; px: number; py: number; r: number; }
interface Stick { a: number; b: number; len: number; }

const G = 1800;
const ITER = 5;

export class Ragdoll {
  pts: Pt[] = [];
  sticks: Stick[] = [];
  age = 0;

  constructor(public color: number, public dark: number, x: number, y: number, vx: number, vy: number) {
    const R = MOVE.radius;
    // 0 body, 1 hipL, 2 hipR, 3 kneeL, 4 kneeR, 5 footL, 6 footR, 7 hand
    const layout: [number, number, number][] = [
      [0, 0, R], [-5, R * 0.55, 1], [5, R * 0.55, 1], [-6, R * 0.55 + 13, 2], [6, R * 0.55 + 13, 2],
      [-6, R * 0.55 + 26, 2.5], [6, R * 0.55 + 26, 2.5], [R + 14, 0, 5],
    ];
    const dt = 1 / 60;
    for (const [ox, oy, r] of layout) {
      // Random spin per point so every death looks different.
      const jx = (Math.random() - 0.5) * 260;
      const jy = (Math.random() - 0.5) * 260;
      this.pts.push({ x: x + ox, y: y + oy, px: x + ox - (vx + jx) * dt, py: y + oy - (vy + jy) * dt, r });
    }
    const link = (a: number, b: number) => {
      const pa = this.pts[a];
      const pb = this.pts[b];
      this.sticks.push({ a, b, len: Math.hypot(pa.x - pb.x, pa.y - pb.y) });
    };
    link(0, 1); link(0, 2); link(1, 2); link(1, 3); link(3, 5); link(2, 4); link(4, 6); link(0, 7);
  }

  update(map: MapData, dt: number): void {
    this.age += dt;
    for (const p of this.pts) {
      const vx = (p.x - p.px) * 0.995;
      const vy = (p.y - p.py) * 0.995;
      p.px = p.x;
      p.py = p.y;
      p.x += vx;
      p.y += vy + G * dt * dt;
    }
    for (let k = 0; k < ITER; k++) {
      for (const s of this.sticks) {
        const a = this.pts[s.a];
        const b = this.pts[s.b];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1e-6;
        // The heavy body moves less than the limbs.
        const wa = s.a === 0 ? 0.2 : 0.5;
        const wb = s.b === 0 ? 0.2 : 0.5;
        const diff = (d - s.len) / d;
        a.x += dx * diff * wa; a.y += dy * diff * wa;
        b.x -= dx * diff * wb; b.y -= dy * diff * wb;
      }
      for (const p of this.pts) collide(map, p);
    }
  }

  draw(g: Phaser.GameObjects.Graphics): void {
    const P = this.pts;
    g.lineStyle(4, this.dark, 1);
    const seg = (a: number, b: number) => g.lineBetween(P[a].x, P[a].y, P[b].x, P[b].y);
    seg(1, 3); seg(3, 5); seg(2, 4); seg(4, 6);
    g.lineStyle(7, this.dark, 1);
    const h = P[7];
    const b = P[0];
    const a = Math.atan2(h.y - b.y, h.x - b.x);
    g.lineBetween(h.x - Math.cos(a) * 4, h.y - Math.sin(a) * 4, h.x + Math.cos(a) * 18, h.y + Math.sin(a) * 18);
    g.fillStyle(this.color, 1);
    g.fillCircle(h.x, h.y, 5);
    g.fillCircle(b.x, b.y, MOVE.radius);
    // Dead eyes: two small crosses
    g.lineStyle(2, this.dark, 1);
    for (const ox of [-5, 5]) {
      g.lineBetween(b.x + ox - 2.5, b.y - 4.5, b.x + ox + 2.5, b.y + 0.5);
      g.lineBetween(b.x + ox + 2.5, b.y - 4.5, b.x + ox - 2.5, b.y + 0.5);
    }
  }
}

function collide(map: MapData, p: Pt): void {
  // If the point (with its radius) overlaps a solid tile, push it out through the nearest free face.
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
    // Candidate exits from the overlapped tile, only into free neighbours.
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
    p.x = o.x;
    p.y = o.y;
    if (o.axis === 'y') {
      p.py = p.y + vy * 0.35; // bounce a little
      p.px = p.x - vx * 0.75; // ground friction
    } else {
      p.px = p.x + vx * 0.4;
      p.py = p.y - vy * 0.9;
    }
  }
}
