import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../sim/constants';
import type { Ambient } from './kenney';

// World ambient particles (render only, not part of the sim): snow, embers, fireflies, dust.
// Not in sources: chosen (counts, speeds and colours, checked by eye).

interface P { x: number; y: number; vx: number; vy: number; s: number; ph: number; c: number }

export class AmbientFx {
  private parts: P[] = [];
  private kind: Ambient = 'none';
  private t = 0;

  constructor(private g: Phaser.GameObjects.Graphics) {}

  set(kind: Ambient | undefined): void {
    this.kind = kind ?? 'none';
    this.parts = [];
    const n = { none: 0, stars: 0, snow: 80, embers: 46, fireflies: 16, dust: 26 }[this.kind];
    for (let i = 0; i < n; i++) this.parts.push(this.spawn(true));
  }

  private spawn(anywhere: boolean): P {
    const r = Math.random;
    const x = r() * WORLD_W;
    switch (this.kind) {
      case 'snow':
        return { x, y: anywhere ? r() * WORLD_H : -10, vx: -10 + r() * 20, vy: 35 + r() * 45, s: 1.4 + r() * 2.2, ph: r() * 6, c: 0xffffff };
      case 'embers':
        return { x, y: anywhere ? r() * WORLD_H : WORLD_H + 10, vx: -8 + r() * 16, vy: -(40 + r() * 70), s: 1.2 + r() * 1.8, ph: r() * 6, c: r() < 0.5 ? 0xffb347 : 0xff6a2a };
      case 'fireflies':
        return { x, y: 120 + r() * (WORLD_H - 220), vx: 0, vy: 0, s: 2 + r() * 1.5, ph: r() * 6, c: 0xfff3a0 };
      default:
        return { x: anywhere ? x : -10, y: r() * WORLD_H, vx: 25 + r() * 40, vy: -4 + r() * 8, s: 1 + r() * 1.6, ph: r() * 6, c: 0xf2dcb0 };
    }
  }

  update(dt: number): void {
    const g = this.g;
    g.clear();
    if (!this.parts.length) return;
    this.t += dt;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      if (this.kind === 'fireflies') {
        p.vx += Math.cos(this.t * 0.7 + p.ph * 3) * 30 * dt;
        p.vy += Math.sin(this.t * 0.9 + p.ph * 2) * 30 * dt;
        p.vx *= 0.99;
        p.vy *= 0.99;
      }
      p.x += (p.vx + (this.kind === 'snow' ? Math.sin(this.t * 1.5 + p.ph) * 18 : 0)) * dt;
      p.y += p.vy * dt;
      const out = p.y > WORLD_H + 20 || p.y < -20 || p.x < -20 || p.x > WORLD_W + 20;
      if (out) {
        if (this.kind === 'fireflies') { p.x = Phaser.Math.Clamp(p.x, 10, WORLD_W - 10); p.y = Phaser.Math.Clamp(p.y, 60, WORLD_H - 60); p.vx = -p.vx; p.vy = -p.vy; }
        else this.parts[i] = this.spawn(false);
        continue;
      }
      let a = 0.8;
      if (this.kind === 'embers') a = 0.5 + 0.5 * Math.sin(this.t * 9 + p.ph * 5);
      if (this.kind === 'fireflies') a = 0.35 + 0.65 * Math.max(0, Math.sin(this.t * 2 + p.ph));
      if (this.kind === 'dust') a = 0.35;
      if (this.kind === 'fireflies' || this.kind === 'embers') {
        g.fillStyle(p.c, a * 0.25);
        g.fillCircle(p.x, p.y, p.s * 3);
      }
      g.fillStyle(p.c, a);
      g.fillCircle(p.x, p.y, p.s);
    }
  }
}
