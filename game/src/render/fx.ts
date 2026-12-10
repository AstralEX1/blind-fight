import { MapData, solidAt } from '../sim/map';

export interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number;
  size: number; color: number;
  drag: number; grav: number;
  kind: 'dot' | 'spark' | 'ring' | 'smoke' | 'halo';
  /** Paint particles stick to walls and become decals. */
  paint: boolean;
}

export interface Decal { x: number; y: number; r: number; color: number; }

const MAX_PARTICLES = 900;
const MAX_DECALS = 420;

export class Fx {
  parts: Particle[] = [];
  decals: Decal[] = [];
  constructor(private map: () => MapData) {}

  add(p: Partial<Particle> & { x: number; y: number }): void {
    if (this.parts.length >= MAX_PARTICLES) this.parts.shift();
    const life = p.life ?? 0.4;
    this.parts.push({
      vx: 0, vy: 0, size: 4, color: 0xffffff, drag: 4, grav: 0,
      kind: 'dot', paint: false, max: life, ...p, life,
    });
  }

  burst(x: number, y: number, n: number, opts: {
    color: number; speed: number; spread?: number; dir?: number; size?: number;
    life?: number; grav?: number; drag?: number; kind?: Particle['kind']; paint?: boolean;
  }): void {
    const spread = opts.spread ?? Math.PI * 2;
    const dir = opts.dir ?? 0;
    for (let i = 0; i < n; i++) {
      const a = dir + (Math.random() - 0.5) * spread;
      const s = opts.speed * (0.35 + Math.random() * 0.65);
      this.add({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        color: opts.color, size: (opts.size ?? 4) * (0.6 + Math.random() * 0.7),
        life: (opts.life ?? 0.45) * (0.6 + Math.random() * 0.6),
        grav: opts.grav ?? 0, drag: opts.drag ?? 4, kind: opts.kind ?? 'dot', paint: opts.paint ?? false,
      });
    }
  }

  ring(x: number, y: number, color: number, size: number, life = 0.25): void {
    this.add({ x, y, color, size, life, kind: 'ring', drag: 0 });
  }

  /** Flat translucent disc that grows and fades (Stick Fight explosion halo, research/08 item 15). */
  halo(x: number, y: number, color: number, size: number, life = 0.2): void {
    this.add({ x, y, color, size, life, kind: 'halo', drag: 0 });
  }

  update(dt: number): void {
    const map = this.map();
    const keep: Particle[] = [];
    for (const p of this.parts) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += p.grav * dt;
      const d = Math.max(0, 1 - p.drag * dt);
      p.vx *= d;
      p.vy *= d;
      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      if (p.paint && solidAt(map, nx, ny)) {
        if (this.decals.length >= MAX_DECALS) this.decals.shift();
        this.decals.push({ x: p.x, y: p.y, r: p.size * (0.7 + Math.random() * 0.6), color: p.color });
        continue;
      }
      p.x = nx;
      p.y = ny;
      keep.push(p);
    }
    this.parts = keep;
  }

  clear(): void {
    this.parts = [];
    this.decals = [];
  }
}

/** Trauma-based screen shake (Squirrel Eiserloh, GDC 2016): offset = max * trauma^2 * noise. */
export class Shake {
  trauma = 0;
  x = 0;
  y = 0;
  rot = 0;
  private t = 0;
  add(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }
  update(dt: number): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    this.x = 22 * s * noise(this.t * 31, 1);
    this.y = 22 * s * noise(this.t * 31, 2);
    this.rot = 0.035 * s * noise(this.t * 31, 3);
  }
}

function noise(t: number, seed: number): number {
  return Math.sin(t * 1.7 + seed * 13.1) * 0.6 + Math.sin(t * 2.9 + seed * 7.3) * 0.4;
}
