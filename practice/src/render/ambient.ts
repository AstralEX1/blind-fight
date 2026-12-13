import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../sim/constants';
import type { Ambient } from './kenney';
import { ensureEmissiveTextures } from './backdrop';
import { reduceShakeEnabled } from './camera';

// World ambient particles (render only, not part of the sim): snow, embers, fireflies, dust, motes, specks, stars.
// Two depth layers per world: a far one (small, dim, slow) behind the tiles and a near one (bigger, brighter, faster)
// in front of them. Not in sources: chosen (counts, speeds and colours, checked by eye on screenshots).
// Pooled images (no Graphics), no per-frame allocation.

interface P { x: number; y: number; vx: number; vy: number; s: number; ph: number; c: number; a: number; z: 0 | 1; sx: number; sy: number }

const FAR_MAX = 64;
const NEAR_MAX = 48;

interface Cfg { far: number; near: number; glow: boolean }
const CFG: Record<Ambient, Cfg> = {
  none: { far: 0, near: 0, glow: false },
  snow: { far: 44, near: 26, glow: false },
  embers: { far: 16, near: 26, glow: true },
  fireflies: { far: 8, near: 14, glow: true },
  dust: { far: 14, near: 12, glow: false },
  motes: { far: 14, near: 10, glow: true },
  specks: { far: 16, near: 10, glow: false },
  stars: { far: 14, near: 10, glow: true },
};

export class AmbientFx {
  private parts: P[] = [];
  private n = 0;
  private nFar = 0;
  private kind: Ambient = 'none';
  private t = 0;
  private farLayer: Phaser.GameObjects.Container;
  private nearLayer: Phaser.GameObjects.Container;
  private dots: Phaser.GameObjects.Image[] = [];
  private glows: Phaser.GameObjects.Image[] = [];
  private farDots: Phaser.GameObjects.Image[] = [];
  private farGlows: Phaser.GameObjects.Image[] = [];

  /** `g`: the scene's ambient Graphics; the near layer sits right above it, the far layer behind the map layer; both follow its y offset. */
  constructor(private g: Phaser.GameObjects.Graphics) {
    const scene = g.scene;
    ensureEmissiveTextures(scene);
    this.nearLayer = scene.add.container(0, 0);
    this.farLayer = scene.add.container(0, 0);
    const list = scene.children;
    const gi = list.getIndex(g);
    list.moveTo(this.nearLayer, gi + 1);
    // Display list at build time: bg, gBg, mapLayer, gMap, gAmb. The far layer goes right behind the map layer.
    const behind = list.getAt(gi - 2);
    list.moveTo(this.farLayer, behind && behind !== this.nearLayer && behind.type === 'Container' ? gi - 2 : gi);
    const mk = (parent: Phaser.GameObjects.Container, dots: Phaser.GameObjects.Image[], glows: Phaser.GameObjects.Image[], max: number) => {
      for (let i = 0; i < max; i++) {
        glows.push(new Phaser.GameObjects.Image(scene, 0, 0, 'e_glow').setBlendMode(Phaser.BlendModes.ADD).setVisible(false));
        dots.push(new Phaser.GameObjects.Image(scene, 0, 0, 'e_dot').setVisible(false));
      }
      parent.add(glows);
      parent.add(dots);
    };
    mk(this.farLayer, this.farDots, this.farGlows, FAR_MAX);
    mk(this.nearLayer, this.dots, this.glows, NEAR_MAX);
    for (let i = 0; i < FAR_MAX + NEAR_MAX; i++) this.parts.push({ x: 0, y: 0, vx: 0, vy: 0, s: 1, ph: 0, c: 0xffffff, a: 1, z: 0, sx: 1, sy: 1 });
  }

  set(kind: Ambient | undefined): void {
    this.kind = kind ?? 'none';
    const cfg = CFG[this.kind];
    this.nFar = Math.min(FAR_MAX, cfg.far);
    const nNear = Math.min(NEAR_MAX, cfg.near);
    this.n = this.nFar + nNear;
    const reduced = reduceShakeEnabled();
    this.farLayer.visible = this.nFar > 0 && !reduced;
    this.nearLayer.visible = nNear > 0 && !reduced;
    for (let i = 0; i < FAR_MAX; i++) {
      const on = i < this.nFar;
      this.farDots[i].visible = on;
      this.farGlows[i].visible = on && cfg.glow;
      if (on) this.spawn(this.parts[i], true, 0);
    }
    for (let i = 0; i < NEAR_MAX; i++) {
      const on = i < nNear;
      this.dots[i].visible = on;
      this.glows[i].visible = on && cfg.glow;
      if (on) this.spawn(this.parts[this.nFar + i], true, 1);
    }
  }

  private spawn(p: P, anywhere: boolean, z: 0 | 1): void {
    const r = Math.random;
    const x = r() * WORLD_W;
    const f = z === 0;
    p.ph = r() * 6;
    p.z = z;
    p.sx = p.sy = 1;
    switch (this.kind) {
      case 'snow':
        p.x = x; p.y = anywhere ? r() * WORLD_H : -10;
        p.vx = -8 + r() * 16; p.vy = f ? 16 + r() * 18 : 55 + r() * 50;
        p.s = f ? 1 + r() * 0.8 : 2.4 + r() * 2.2; p.c = f ? 0xb8d4ff : 0xffffff; p.a = f ? 0.4 : 0.85; break;
      case 'embers':
        p.x = x; p.y = anywhere ? r() * WORLD_H : WORLD_H + 10;
        p.vx = -8 + r() * 16; p.vy = f ? -(22 + r() * 24) : -(55 + r() * 70);
        p.s = f ? 1 + r() * 0.8 : 1.8 + r() * 1.6; p.c = r() < 0.5 ? 0xffb347 : 0xff6a2a; p.a = f ? 0.55 : 1; break;
      case 'fireflies':
        p.x = x; p.y = 120 + r() * (WORLD_H - 220); p.vx = (r() - 0.5) * 10; p.vy = (r() - 0.5) * 10;
        p.s = f ? 1.4 + r() : 2.4 + r() * 1.2; p.c = r() < 0.2 ? 0xff9ae6 : 0xe4ff7a; p.a = f ? 0.55 : 1; break;
      case 'motes':
        // Stick Fight: yellow motes about 3x6 px, drifting up slowly.
        p.x = x; p.y = anywhere ? r() * WORLD_H : WORLD_H + 6; p.vx = 4 + r() * 8; p.vy = -(f ? 5 + r() * 6 : 10 + r() * 12);
        p.s = f ? 1 : 1.6; p.sx = 0.5; p.sy = 1; p.c = 0xf6e27a; p.a = f ? 0.4 : 0.75; break;
      case 'specks':
        p.x = x; p.y = anywhere ? r() * WORLD_H : -8; p.vx = (r() - 0.5) * 10; p.vy = f ? 6 + r() * 8 : 14 + r() * 16;
        p.s = f ? 1 : 1.7; p.c = 0x9fc4e8; p.a = f ? 0.3 : 0.55; break;
      case 'stars':
        p.x = x; p.y = r() * WORLD_H; p.vx = f ? 4 : 9; p.vy = (r() - 0.5) * 3;
        p.s = f ? 1.2 : 2; p.c = f ? 0xb9a6ff : 0xe0d8ff; p.a = f ? 0.4 : 0.7; break;
      default: // dust
        p.x = anywhere ? x : -10; p.y = r() * WORLD_H; p.vx = f ? 10 + r() * 14 : 40 + r() * 50; p.vy = -4 + r() * 8;
        p.s = f ? 0.9 + r() * 0.6 : 1.6 + r() * 1.4; p.c = 0xf2c590; p.a = f ? 0.3 : 0.4;
    }
  }

  update(dt: number): void {
    if (!this.n) return;
    const reduced = reduceShakeEnabled();
    this.farLayer.visible = this.nFar > 0 && !reduced;
    this.nearLayer.visible = this.n > this.nFar && !reduced;
    if (reduced) return;
    this.nearLayer.y = this.farLayer.y = this.g.y;
    this.t += dt;
    const t = this.t;
    const kind = this.kind;
    const glow = CFG[kind].glow;
    for (let i = 0; i < this.n; i++) {
      const p = this.parts[i];
      if (kind === 'fireflies') {
        p.vx += Math.cos(t * 0.7 + p.ph * 3) * 30 * dt;
        p.vy += Math.sin(t * 0.9 + p.ph * 2) * 30 * dt;
        p.vx *= 0.99;
        p.vy *= 0.99;
      }
      let sway = 0;
      if (kind === 'snow') sway = Math.sin(t * 1.5 + p.ph) * (p.z ? 18 : 8);
      else if (kind === 'embers') sway = Math.sin(t * 2.2 + p.ph * 3) * (p.z ? 16 : 7);
      else if (kind === 'motes') sway = Math.sin(t * 0.8 + p.ph) * 5;
      p.x += (p.vx + sway) * dt;
      p.y += p.vy * dt;
      const out = p.y > WORLD_H + 20 || p.y < -20 || p.x < -20 || p.x > WORLD_W + 20;
      if (out) {
        if (kind === 'fireflies') { p.x = Phaser.Math.Clamp(p.x, 10, WORLD_W - 10); p.y = Phaser.Math.Clamp(p.y, 60, WORLD_H - 60); p.vx = -p.vx; p.vy = -p.vy; }
        else this.spawn(p, false, p.z);
      }
      let a = p.a;
      if (kind === 'embers') a *= (0.45 + 0.55 * Math.sin(t * 9 + p.ph * 5) * 0.5 + 0.275) * (0.35 + 0.65 * Math.min(1, p.y / WORLD_H + 0.2));
      else if (kind === 'fireflies') a *= Math.max(0.05, Math.sin(t * (p.z ? 2 : 1.4) + p.ph) * 0.5 + 0.5);
      else if (kind === 'stars') a *= 0.55 + 0.45 * Math.sin(t * 1.6 + p.ph * 4);
      const d = p.z ? this.dots[i - this.nFar] : this.farDots[i];
      d.x = p.x; d.y = p.y; d.scaleX = p.s * p.sx / 15; d.scaleY = p.s * p.sy / 15 * (kind === 'motes' ? 2 : 1); d.tint = p.c; d.alpha = a;
      if (glow) {
        const gl = p.z ? this.glows[i - this.nFar] : this.farGlows[i];
        gl.x = p.x; gl.y = p.y; gl.scaleX = gl.scaleY = (p.s * (kind === 'embers' ? 6 : 5)) / 32; gl.tint = p.c; gl.alpha = a * (p.z ? 0.45 : 0.3);
      }
    }
  }
}
