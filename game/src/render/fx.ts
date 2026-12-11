import Phaser from 'phaser';
import { MapData, solidAt } from '../sim/map';
import { ITEM, WORLD_H, WORLD_W } from '../sim/constants';
import type { Bullet } from '../sim/world';
import { ATLAS, F, FrameName, ORIGIN, ensureAtlas } from './fx/atlas';
import { PICK } from './pickups';

// Stick Fight + ROUNDS emissive FX (research/14a, 14b, 15-vfx-plan.md), built to stay cheap:
// - particles are a struct-of-arrays pool (typed arrays, swap-remove, no per-frame allocation);
// - every particle, bullet, flash and bubble is a pooled Image from one atlas (few batched draw calls);
// - three display layers: normal (flat shapes), additive (halo bloom, glows) and top (dark smoke over the fire);
// - paint that lands on a tile is stamped once into a RenderTexture (decals are never redrawn);
// - every emissive gets a coloured additive halo sprite under/around it (14d 3.1: +0.2 ms).

export type Kind = 'dot' | 'spark' | 'ring' | 'puff' | 'smoke' | 'halo' | 'glow' | 'shell' | 'star' | 'arc' | 'chunk'
  | 'lump' | 'cap' | 'shard' | 'edisc' | 'muz' | 'dash' | 'glow2' | 'glowo';
const K_DOT = 0, K_SPARK = 1, K_RING = 2, K_PUFF = 3, K_SMOKE = 4, K_HALO = 5, K_GLOW = 6, K_SHELL = 7, K_STAR = 8, K_ARC = 9, K_CHUNK = 10,
  K_LUMP = 11, K_CAP = 12, K_SHARD = 13, K_EDISC = 14, K_MUZ = 15, K_DASH = 16, K_GLOW2 = 17, K_GLOWO = 18;
const KIND_ID: Record<Kind, number> = {
  dot: K_DOT, spark: K_SPARK, ring: K_RING, puff: K_PUFF, smoke: K_SMOKE, halo: K_HALO, glow: K_GLOW, shell: K_SHELL, star: K_STAR, arc: K_ARC, chunk: K_CHUNK,
  lump: K_LUMP, cap: K_CAP, shard: K_SHARD, edisc: K_EDISC, muz: K_MUZ, dash: K_DASH, glow2: K_GLOW2, glowo: K_GLOWO,
};
/** Draw pass inside the normal layer: 0 under (halo discs), 1 default, 2 over (shards). */
const ZPASS = new Uint8Array(24).fill(1);
ZPASS[K_EDISC] = 0; ZPASS[K_SHARD] = 2;

const FL_PAINT = 1, FL_ADD = 2, FL_BOUNCE = 4, FL_TOP = 32; // bits 3-4: lump variant
const L_N = 0, L_A = 1, L_T = 2; // display layers: normal, additive, top (dark smoke over everything)
const LUMPF = [F.lump0, F.lump1, F.lump2];

export interface ParticleSpec {
  x: number; y: number; vx?: number; vy?: number;
  life?: number; size?: number; color?: number;
  drag?: number; grav?: number; kind?: Kind;
  /** Paint particles stick to tiles and become decals. */
  paint?: boolean;
  /** Draw with additive blending (glows). */
  add?: boolean;
  /** Draw above everything (dark smoke blobs over the fire). */
  top?: boolean;
  rot?: number; vrot?: number;
  /** Kind specific: ring Y/X aspect (0.5 = flat), glow strength, disc alpha, lump grow time (0..1 of life), capsule thickness px. */
  asp?: number;
  bounce?: boolean;
  /** Seconds before the particle starts (stays hidden). */
  delay?: number;
}

export interface BurstOpts {
  color: number; speed: number; spread?: number; dir?: number; size?: number;
  life?: number; grav?: number; drag?: number; kind?: Kind; paint?: boolean; add?: boolean; bounce?: boolean; delay?: number;
}

/** What the scene gives Fx about a fighter (shield bubble follows it). */
export interface BodyInfo { x: number; y: number; blockT: number; alive: boolean }

const MAX = 1400; // particle pool size (all kinds)
const DECAL_RES = 1.5; // decal texture px per world unit: 1920x1080, the canvas resolution (world 1280x720 x 1.5)
const STAMP = { tint: 0xffffff, alpha: 1, rotation: 0, scaleX: 1, scaleY: 1 };

const rnd = Math.random;

/** Blend two 0xRRGGBB colours (t = 0 -> a, 1 -> b). No allocation. */
export function mix(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t;
  const g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t;
  const bl = (a & 255) * (1 - t) + (b & 255) * t;
  return ((r | 0) << 16) | ((g | 0) << 8) | (bl | 0);
}

/** Push a colour away from grey (ROUNDS bullets are saturated; the player colours are pastel). */
export function vivid(c: number, k = 1.6): number {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  const m = (r + g + b) / 3;
  const R = Math.max(0, Math.min(255, m + (r - m) * k));
  const G = Math.max(0, Math.min(255, m + (g - m) * k));
  const B = Math.max(0, Math.min(255, m + (b - m) * k));
  return ((R | 0) << 16) | ((G | 0) << 8) | (B | 0);
}

const FIRE = 0xf6f674; // Stick Fight fireball (14a 1)
const FIRE_EDGE = 0xecb845;
const HALO_ORANGE = 0xe8a020;
const SMOKE = 0x4b2524; // dark smoke blobs drawn over the fire
const EMBER = 0xd39d05;
const SHIELD_R = 46; // bubble radius (ROUNDS 1.3x blob)

export class Fx {
  // ---- particle pool (struct of arrays) ----
  count = 0;
  private x = new Float32Array(MAX);
  private y = new Float32Array(MAX);
  private vx = new Float32Array(MAX);
  private vy = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private max = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private drag = new Float32Array(MAX);
  private grav = new Float32Array(MAX);
  private rot = new Float32Array(MAX);
  private vrot = new Float32Array(MAX);
  private asp = new Float32Array(MAX);
  private dly = new Float32Array(MAX);
  private color = new Uint32Array(MAX);
  private kind = new Uint8Array(MAX);
  private flags = new Uint8Array(MAX);

  // ---- muzzle flashes (one slot per player) ----
  private flT = new Float32Array(2);
  private flMax = new Float32Array(2);
  private flA = new Float32Array(2);
  private flS = new Float32Array(2);
  private shPop = new Float32Array(2); // shield pop-in overshoot timer
  /** Drawn barrel tip of player p (set by the scene). */
  muzzleOf: ((p: 0 | 1) => { x: number; y: number }) | null = null;
  /** Player colour (PALETTE.p[p].main), set by the scene: bullets, flashes and the shield use it. */
  colorOf: ((p: 0 | 1) => number) | null = null;
  /** Fighter state (set by the scene): the shield bubble follows the body while blockT > 0. */
  bodyOf: ((p: 0 | 1) => BodyInfo) | null = null;
  /** Dynamic light hook (set by the scene to render/light.ts): radius px (world units), intensity 0..1+, life s. */
  onLight: ((x: number, y: number, radius: number, color: number, intensity: number, life: number) => void) | null = null;
  /** Screen shockwave hook (render/light.ts post filter): strength 0..1. */
  onShock: ((x: number, y: number, strength: number) => void) | null = null;

  // ---- bullet tracers: first seen point per bullet id (reset on bounce) ----
  private tracer = new Map<number, { x: number; y: number; n: number; f: number }>();
  private frameNo = 0;

  // ---- display ----
  private scene: Phaser.Scene | null = null;
  private decalRT: Phaser.GameObjects.RenderTexture | null = null;
  private layers: Phaser.GameObjects.Container[] = [];
  private pool: Phaser.GameObjects.Image[][] = [[], [], []];
  private frames: string[][] = [[], [], []];
  private used = [0, 0, 0];
  private prev = [0, 0, 0];
  decalCount = 0;

  constructor(private map: () => MapData) {}

  /**
   * Create the display objects. `decalsAbove`: decals sit right above this object (tiles);
   * `partsAbove`: particles, tracers and flashes sit right above this object (fighters).
   */
  mount(scene: Phaser.Scene, decalsAbove: Phaser.GameObjects.GameObject, partsAbove: Phaser.GameObjects.GameObject): void {
    this.scene = scene;
    ensureAtlas(scene);
    const rt = scene.add.renderTexture(0, 0, WORLD_W * DECAL_RES, WORLD_H * DECAL_RES);
    rt.setOrigin(0, 0).setScale(1 / DECAL_RES);
    rt.setRenderMode('all');
    rt.setVisible(false); // shown on the first splat: an empty full-screen texture costs a draw for nothing
    this.decalRT = rt;
    this.layers = [scene.add.container(0, 0), scene.add.container(0, 0), scene.add.container(0, 0)];
    const list = scene.children;
    list.moveTo(rt, list.getIndex(decalsAbove) + 1);
    list.moveTo(this.layers[L_N], list.getIndex(partsAbove) + 1);
    list.moveTo(this.layers[L_A], list.getIndex(this.layers[L_N]) + 1);
    list.moveTo(this.layers[L_T], list.getIndex(this.layers[L_A]) + 1);
  }

  private pc(p: 0 | 1): number {
    return this.colorOf ? this.colorOf(p) : p === 0 ? 0xea726d : 0x6cb1d4;
  }

  /** Light spill into the scene (render/light.ts). */
  light(x: number, y: number, radius: number, color: number, intensity: number, life: number): void {
    if (this.onLight) this.onLight(x, y, radius, color, intensity, life);
  }

  // ---------------- spawning ----------------

  add(p: ParticleSpec): void {
    let i = this.count;
    if (i >= MAX) {
      // Pool full: overwrite a random old slot (cheaper than shifting, and spreads the loss).
      i = (rnd() * MAX) | 0;
    } else this.count++;
    const life = p.life ?? 0.4;
    this.x[i] = p.x; this.y[i] = p.y;
    this.vx[i] = p.vx ?? 0; this.vy[i] = p.vy ?? 0;
    this.life[i] = life; this.max[i] = life;
    this.size[i] = p.size ?? 4;
    this.drag[i] = p.drag ?? 4;
    this.grav[i] = p.grav ?? 0;
    this.rot[i] = p.rot ?? 0;
    this.vrot[i] = p.vrot ?? 0;
    this.asp[i] = p.asp ?? 1;
    this.dly[i] = p.delay ?? 0;
    this.color[i] = p.color ?? 0xffffff;
    this.kind[i] = KIND_ID[p.kind ?? 'dot'];
    this.flags[i] = (p.paint ? FL_PAINT : 0) | (p.add ? FL_ADD : 0) | (p.bounce ? FL_BOUNCE : 0) | (p.top ? FL_TOP : 0) | (((rnd() * 3) | 0) << 3);
  }

  burst(x: number, y: number, n: number, o: BurstOpts): void {
    const spread = o.spread ?? Math.PI * 2;
    const dir = o.dir ?? 0;
    const k = KIND_ID[o.kind ?? 'dot'];
    const fl = (o.paint ? FL_PAINT : 0) | (o.add ? FL_ADD : 0) | (o.bounce ? FL_BOUNCE : 0);
    const spin = k === K_CHUNK || k === K_SHARD;
    for (let j = 0; j < n; j++) {
      let i = this.count;
      if (i >= MAX) i = (rnd() * MAX) | 0; else this.count++;
      const a = dir + (rnd() - 0.5) * spread;
      const s = o.speed * (0.35 + rnd() * 0.65);
      const life = (o.life ?? 0.45) * (0.6 + rnd() * 0.6);
      this.x[i] = x; this.y[i] = y;
      this.vx[i] = Math.cos(a) * s; this.vy[i] = Math.sin(a) * s;
      this.life[i] = life; this.max[i] = life;
      this.size[i] = (o.size ?? 4) * (0.6 + rnd() * 0.7);
      this.drag[i] = o.drag ?? 4;
      this.grav[i] = o.grav ?? 0;
      this.rot[i] = rnd() * 6.283; this.vrot[i] = spin ? (rnd() - 0.5) * 30 : 0;
      this.asp[i] = 1;
      this.dly[i] = o.delay ?? 0;
      this.color[i] = o.color;
      this.kind[i] = k;
      this.flags[i] = fl | (((rnd() * 3) | 0) << 3);
    }
  }

  ring(x: number, y: number, color: number, size: number, life = 0.25, asp = 1): void {
    this.add({ x, y, color, size, life, kind: 'ring', drag: 0, asp });
  }

  /** Flat translucent disc that grows and fades (Stick Fight explosion halo, research/08 item 15). */
  halo(x: number, y: number, color: number, size: number, life = 0.2): void {
    this.add({ x, y, color, size, life, kind: 'halo', drag: 0 });
  }

  glow(x: number, y: number, color: number, size: number, life = 0.12, strength = 1): void {
    this.add({ x, y, color, size, life, kind: 'glow', drag: 0, add: true, asp: strength });
  }

  /** Wide soft halo bloom (additive). */
  bloom(x: number, y: number, color: number, size: number, life = 0.15, strength = 1): void {
    this.add({ x, y, color, size, life, kind: 'glow2', drag: 0, add: true, asp: strength });
  }

  star(x: number, y: number, color: number, size: number, life = 0.09): void {
    this.add({ x, y, color, size, life, kind: 'star', drag: 0, rot: rnd() * 0.8 - 0.4, add: true });
  }

  /** White dust puffs (Stick Fight feet dust, research/09): n puffs spread along `dir`. */
  puffs(x: number, y: number, n: number, dir: number, spread: number, speed: number, size = 5, color = 0xffffff): void {
    for (let j = 0; j < n; j++) {
      const a = dir + (rnd() - 0.5) * spread;
      const s = speed * (0.5 + rnd() * 0.5);
      this.add({ x: x + (rnd() - 0.5) * 6, y: y + (rnd() - 0.5) * 3, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 15, size: size * (0.7 + rnd() * 0.6), life: 0.32 + rnd() * 0.2, color, kind: 'puff', drag: 6, grav: -40 });
    }
  }

  /** ROUNDS dashed shockwave ring (14b 9): grows fast, 10 dashes, spins. */
  shockRing(x: number, y: number, color: number, radius: number, life = 0.4): void {
    this.add({ x, y, color, size: radius, life, kind: 'dash', drag: 0, add: true, vrot: (rnd() < 0.5 ? -1 : 1) * 1.6, rot: rnd() * 6, asp: 0.6 });
  }

  // ---------------- event recipes (research/14 mapping table) ----------------

  /** Gun shot: glued flash + bloom, a lumpy blob that detaches and flies with the bullet (SF), sparks, smoke, shell. */
  shot(p: 0 | 1, mx: number, my: number, a: number, recoil: number): void {
    const heavy = recoil >= 300;
    const col = vivid(this.pc(p));
    this.flT[p] = heavy ? 0.1 : 0.075;
    this.flMax[p] = this.flT[p];
    this.flA[p] = a;
    this.flS[p] = heavy ? 1.5 : 1;
    const ca = Math.cos(a), sa = Math.sin(a);
    // Sparks: hot yellow and shooter colour, additive (ROUNDS 14b 3).
    this.burst(mx + ca * 6, my + sa * 6, heavy ? 7 : 4, { color: 0xffd23a, speed: heavy ? 900 : 700, dir: a, spread: heavy ? 0.6 : 0.4, size: 1.6, life: 0.12, drag: 6, kind: 'spark', add: true });
    this.burst(mx + ca * 6, my + sa * 6, 3, { color: mix(col, 0xffffff, 0.35), speed: 520, dir: a, spread: 0.9, size: 1.4, life: 0.2, drag: 5, kind: 'spark', add: true });
    // Residual thin streaks around the shooter.
    this.burst(mx + ca * 4, my + sa * 4, 3, { color: 0xffffff, speed: 300, dir: a, spread: 1.2, size: 1, life: 0.22, drag: 4, kind: 'spark', add: true });
    // SF: the muzzle blob detaches and travels with the bullet for 3 frames; soft halo rides with it.
    const bs = heavy ? 56 : 44;
    this.add({ x: mx + ca * 10, y: my + sa * 10, vx: ca * 1250, vy: sa * 1250, size: bs, life: 0.055, color: mix(col, 0xf3fb08, 0.6), kind: 'muz', drag: 0, rot: a });
    this.add({ x: mx + ca * 14, y: my + sa * 14, vx: ca * 1250, vy: sa * 1250, size: bs * 0.9, life: 0.07, color: col, kind: 'glow2', drag: 0, add: true, asp: 0.8 });
    this.add({ x: mx + ca * 8, y: my + sa * 8, vx: ca * 60, vy: sa * 60 - 25, size: heavy ? 9 : 6, life: 0.4, color: 0xc9ccd6, kind: 'smoke', drag: 3 });
    this.light(mx + ca * 16, my + sa * 16, heavy ? 130 : 95, col, heavy ? 0.7 : 0.5, 0.1);
    // Shell: up and back over the hand, spinning; bounces once on tiles (Stick Fight pump gun: red shell).
    const back = ca >= 0 ? -1 : 1;
    this.add({
      x: mx - ca * 14, y: my - sa * 14 - 2, vx: back * (60 + rnd() * 80), vy: -(220 + rnd() * 120),
      size: heavy ? 6 : 4.5, life: 1.4, color: heavy ? 0xd8423a : 0xf2c14e, kind: 'shell', drag: 0.4, grav: 1500,
      rot: rnd() * 6, vrot: back * (14 + rnd() * 10), bounce: true,
    });
  }

  /** Bullet hits a wall: sparks along the normal, dust, chips, glow in the shooter colour, small light. */
  impact(x: number, y: number, nx: number, ny: number, ownerColor: number): void {
    const a = Math.atan2(ny, nx);
    this.burst(x, y, 7, { color: 0xffe08a, speed: 560, dir: a, spread: 1.9, size: 1.8, life: 0.18, drag: 5, kind: 'spark', add: true });
    this.burst(x, y, 4, { color: mix(ownerColor, 0xffffff, 0.45), speed: 360, dir: a, spread: 2.2, size: 1.5, life: 0.22, drag: 5, kind: 'spark', add: true });
    this.burst(x, y, 4, { color: 0x3a3a46, speed: 260, dir: a, spread: 1.7, size: 2.4, life: 0.5, grav: 1300, drag: 1, kind: 'shard', bounce: true });
    this.puffs(x + nx * 4, y + ny * 4, 3, a, 1.3, 46, 4.5, 0xe8e8ee);
    this.glow(x, y, 0xffd34a, 18, 0.09);
    this.bloom(x, y, ownerColor, 42, 0.18, 0.9);
    this.star(x, y, 0xffffff, 15, 0.07);
    this.light(x, y, 75, ownerColor, 0.4, 0.14);
  }

  bounce(x: number, y: number, nx: number, ny: number): void {
    this.burst(x, y, 5, { color: 0xffe08a, speed: 480, dir: Math.atan2(ny, nx), spread: 1.6, size: 1.6, life: 0.14, drag: 5, kind: 'spark', add: true });
    this.glow(x, y, 0xffd34a, 14, 0.08);
    this.bloom(x, y, 0xffd34a, 30, 0.12, 0.7);
  }

  /** Bullet hits a body: ROUNDS white hit halo + streaks, victim-colour paint that sticks (chunky blobs). */
  hit(x: number, y: number, vx: number, vy: number, victim: number): void {
    const a = Math.atan2(vy, vx);
    this.burst(x, y, 14, { color: victim, speed: 700, dir: a, spread: 1.2, size: 2.6, life: 0.9, grav: 1300, drag: 1.2, paint: true });
    this.burst(x, y, 5, { color: victim, speed: 330, dir: a, spread: 2.4, size: 5.5, life: 0.9, grav: 1300, drag: 1.5, paint: true });
    this.burst(x, y, 3, { color: victim, speed: 190, dir: a, spread: 2.8, size: 8, life: 0.9, grav: 1300, drag: 1.5, paint: true });
    // ROUNDS: a white disc with strong bloom for 2-4 frames, a white streak along the shot, yellow sparks.
    this.glow(x, y, 0xffffff, 42, 0.1);
    this.bloom(x, y, 0xffffff, 74, 0.13, 0.9);
    this.add({ x, y, size: 11, life: 0.05, color: 0xffffff, kind: 'dot', drag: 0, add: true });
    this.burst(x, y, 2, { color: 0xffffff, speed: 1100, dir: a, spread: 0.18, size: 3, life: 0.12, drag: 4, kind: 'spark', add: true });
    this.burst(x, y, 8, { color: 0xffe08a, speed: 640, dir: a, spread: 1.4, size: 1.8, life: 0.16, drag: 5, kind: 'spark', add: true });
    this.star(x, y, 0xffffff, 22, 0.08);
    this.light(x, y, 115, mix(victim, 0xffffff, 0.55), 0.75, 0.16);
  }

  /** Fist swing: white crescent arc in front of the puncher (research/09 Melee row). */
  punch(x: number, y: number, dir: number, color: number): void {
    const ca = Math.cos(dir), sa = Math.sin(dir);
    const cx = x + ca * 22, cy = y + sa * 22;
    this.add({ x: cx, y: cy, vx: ca * 90, vy: sa * 90, size: 26, life: 0.12, color, kind: 'arc', drag: 8, rot: dir, add: true });
    this.add({ x: cx + ca * 3, y: cy + sa * 3, vx: ca * 110, vy: sa * 110, size: 23, life: 0.1, color: 0xffffff, kind: 'arc', drag: 8, rot: dir, add: true });
    for (let j = -1; j <= 1; j += 2) {
      this.add({ x: cx - sa * j * 12, y: cy + ca * j * 12, vx: ca * 700, vy: sa * 700, size: 1.2, life: 0.07, color: 0xffffff, kind: 'spark', drag: 10, add: true });
    }
  }

  /** Punch lands: shockwave ring, star, streaks, victim-colour paint, dust. */
  punchHit(x: number, y: number, vx: number, vy: number, victim: number): void {
    const a = Math.atan2(vy, vx);
    this.ring(x, y, 0xdde2ea, 42, 0.18);
    this.star(x, y, 0xffffff, 24, 0.1);
    this.glow(x, y, 0xffffff, 34, 0.09);
    this.bloom(x, y, 0xffffff, 64, 0.12, 0.8);
    this.burst(x, y, 6, { color: 0xffffff, speed: 560, dir: a, spread: 2.2, size: 1.8, life: 0.14, drag: 5, kind: 'spark', add: true });
    this.burst(x, y, 8, { color: victim, speed: 440, dir: a, spread: 1.5, size: 2.8, life: 0.8, grav: 1300, drag: 1.4, paint: true });
    this.burst(x, y, 3, { color: victim, speed: 220, dir: a, spread: 2.6, size: 6, life: 0.8, grav: 1300, drag: 1.4, paint: true });
    this.puffs(x, y, 2, a + Math.PI, 1.5, 60, 4);
    this.light(x, y, 100, mix(victim, 0xffffff, 0.5), 0.6, 0.15);
  }

  /** Death: paint burst (sticks) and the layered SF/ROUNDS fireball in the victim's tint. */
  death(x: number, y: number, vx: number, vy: number, victim: number): void {
    const sp = Math.hypot(vx, vy);
    const a = Math.atan2(vy, vx);
    const spread = sp > 200 ? 2.4 : Math.PI * 2;
    this.burst(x, y, 30, { color: victim, speed: 900, dir: a, spread, size: 2.8, life: 1.1, grav: 1300, drag: 1, paint: true });
    this.burst(x, y, 9, { color: victim, speed: 380, size: 6, life: 1.1, grav: 1300, drag: 1.4, paint: true });
    this.explosion(x, y, 54, victim);
  }

  /**
   * Stick Fight / ROUNDS layered blast. `radius` = peak fireball radius in world px (a fighter is 64 px tall; deaths use ~54).
   * Layers (14a 1, 14b 5): 1-frame ignition flash, flat lumpy fireball #F6F674 with lobes, translucent halo disc, capsule
   * spikes (some detach), dark smoke blobs drawn over the fire, embers, victim-colour shards, additive glow outside the
   * flame, strong light spill + screen shockwave.
   */
  explosion(x: number, y: number, radius: number, color: number): void {
    const R = radius;
    const body = mix(FIRE, color, 0.12);
    const edge = mix(FIRE_EDGE, color, 0.1);
    const hot = 0xfff7a8;
    // 0. Ignition: one or two frames of white-yellow bloom (ROUNDS), no full-screen flash.
    this.add({ x, y, size: R * 2.2, life: 0.045, color: hot, kind: 'glow', drag: 0, add: true, asp: 0.9 });
    this.add({ x, y, size: R * 3.6, life: 0.07, color: hot, kind: 'glow2', drag: 0, add: true, asp: 0.7 });
    // 1. Fireball: one big flat lump + lobes with a hard edge.
    this.add({ x, y, size: R * 1.05, life: 0.9, color: body, kind: 'lump', drag: 0, rot: rnd() * 6.28, vrot: (rnd() - 0.5) * 0.6, asp: 0.14 });
    for (let j = 0; j < 5; j++) {
      const a = rnd() * 6.283;
      const d = R * (0.25 + rnd() * 0.35);
      const s = 30 + rnd() * 70;
      this.add({
        x: x + Math.cos(a) * d, y: y + Math.sin(a) * d - R * 0.08, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 20,
        size: R * (0.5 + rnd() * 0.3), life: 0.55 + rnd() * 0.3, color: j % 2 ? edge : body, kind: 'lump', drag: 3,
        rot: rnd() * 6.28, vrot: (rnd() - 0.5) * 1.2, asp: 0.18, delay: rnd() * 0.05,
      });
    }
    // 2. Halo disc: flat translucent orange, concentric, appears a few frames later.
    this.add({ x, y, size: R * 1.3, life: 0.8, color: mix(HALO_ORANGE, color, 0.2), kind: 'edisc', drag: 0, asp: 0.34, delay: 0.06 });
    // 3. Capsule spikes (6-8) radiating from the centre, then 4 more that detach and fly out with a round head.
    const n = 7;
    const a0 = rnd() * 6.283;
    for (let j = 0; j < n; j++) {
      const a = a0 + (j / n) * 6.283 + (rnd() - 0.5) * 0.5;
      this.add({
        x: x + Math.cos(a) * R * 0.2, y: y + Math.sin(a) * R * 0.2, size: R * (1.5 + rnd() * 1.1), life: 0.5 + rnd() * 0.2,
        color: j % 3 ? body : edge, kind: 'cap', drag: 0, rot: a, asp: R * (0.3 + rnd() * 0.15), delay: 0.02 + rnd() * 0.03,
      });
    }
    for (let j = 0; j < 4; j++) {
      const a = rnd() * 6.283;
      this.add({
        x: x + Math.cos(a) * R * 0.6, y: y + Math.sin(a) * R * 0.6, vx: Math.cos(a) * R * 5, vy: Math.sin(a) * R * 5 - 30,
        size: R * (0.9 + rnd() * 0.6), life: 0.4 + rnd() * 0.15, color: body, kind: 'cap', drag: 2.4, rot: a, asp: R * (0.26 + rnd() * 0.1), delay: 0.12 + rnd() * 0.06,
      });
    }
    // 4. Dark smoke blobs on top of the flame: start as holes, then cover ~40% of it.
    for (let j = 0; j < 5; j++) {
      const a = rnd() * 6.283;
      const d = R * (0.05 + rnd() * 0.5);
      const s = 18 + rnd() * 40;
      this.add({
        x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 16,
        size: R * (0.5 + rnd() * 0.3), life: 1.05 + rnd() * 0.25, color: mix(SMOKE, 0x000000, rnd() * 0.3), kind: 'lump', top: true, drag: 1.6,
        rot: rnd() * 6.28, vrot: (rnd() - 0.5) * 0.5, asp: 0.3, delay: 0.05 + rnd() * 0.05,
      });
    }
    // 5. Embers: tiny flat dots drifting up.
    for (let j = 0; j < 26; j++) {
      const a = rnd() * 6.283;
      const s = 40 + rnd() * 160;
      this.add({
        x: x + Math.cos(a) * R * 0.5 * rnd(), y: y + Math.sin(a) * R * 0.5 * rnd(), vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40,
        size: 1.5 + rnd() * 2.2, life: 0.7 + rnd() * 0.8, color: EMBER, kind: 'dot', drag: 1.3, grav: -30, delay: 0.06 + rnd() * 0.08,
      });
    }
    // 6. Victim-colour shards (ROUNDS 14b 5 layer 5).
    this.burst(x, y, 7, { color: color, speed: 620, size: 8, life: 1.1, grav: 1300, drag: 0.9, kind: 'shard', bounce: true });
    // 7. Soft glow outside the flame + hot halo bloom under it (additive).
    this.add({ x, y, size: R * 2.7, life: 0.6, color: mix(0xffa828, color, 0.2), kind: 'glowo', drag: 0, add: true, asp: 0.6 });
    this.add({ x, y, size: R * 2.3, life: 0.3, color: mix(0xffd860, color, 0.15), kind: 'glow2', drag: 0, add: true, asp: 0.28 });
    // 8. Light spill (props only, ~0.4 s ramp) and the screen shockwave.
    this.light(x, y, R * 7, mix(0xffe060, color, 0.25), 1, 0.65);
    this.light(x, y, R * 3.2, 0xfff4c8, 1.2, 0.12);
    if (this.onShock) this.onShock(x, y, Math.min(1, R / 70));
    if (R >= 64) this.shockRing(x, y, mix(color, 0xffffff, 0.4), R * 2.6, 0.4);
  }

  jump(x: number, y: number, kind: 'ground' | 'air' | 'wall', wallSide = 0): void {
    if (kind === 'air') {
      this.ring(x, y + 4, 0xffffff, 18, 0.2, 0.45);
      this.puffs(x, y, 2, Math.PI / 2, 1.6, 50, 3.5);
    } else if (kind === 'wall') {
      this.puffs(x, y, 3, wallSide >= 0 ? 0 : Math.PI, 1.2, 90, 6);
    } else {
      this.puffs(x - 5, y, 2, Math.PI, 0.7, 90, 6);
      this.puffs(x + 5, y, 2, 0, 0.7, 90, 6);
    }
  }

  land(x: number, y: number, speed: number): void {
    if (speed > 500) {
      this.puffs(x - 5, y, 2, Math.PI, 0.5, 140, 6.5);
      this.puffs(x + 5, y, 2, 0, 0.5, 140, 6.5);
    } else if (speed > 260) {
      this.puffs(x - 4, y, 1, Math.PI, 0.4, 80, 5);
      this.puffs(x + 4, y, 1, 0, 0.4, 80, 5);
    }
  }

  pickup(x: number, y: number, color: number): void {
    this.ring(x, y, 0xffffff, 26, 0.2);
    this.bloom(x, y, mix(color, 0xffe9a0, 0.5), 70, 0.25, 0.9);
    for (let j = 0; j < 5; j++) {
      const a = rnd() * 6.283;
      this.add({ x: x + Math.cos(a) * 8, y: y + Math.sin(a) * 8, vx: Math.cos(a) * 120, vy: Math.sin(a) * 120 - 60, size: 7, life: 0.3, color: j % 2 ? color : 0xffffff, kind: 'star', drag: 4, rot: rnd(), add: true });
    }
    this.puffs(x, y + 10, 2, -Math.PI / 2, 2, 50, 4);
    this.light(x, y, 90, mix(color, 0xffe9a0, 0.5), 0.6, 0.25);
  }

  gunSpawn(x: number, y: number): void {
    this.glow(x, y, 0xffe9a0, 34, 0.35);
    this.bloom(x, y, 0xfbbf21, 110, 0.45, 0.9);
    this.ring(x, y, 0xffffff, 30, 0.3);
    for (let j = 0; j < 6; j++) {
      const a = rnd() * 6.283;
      this.add({ x, y, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, size: 6 + rnd() * 4, life: 0.35, color: 0xfff3c0, kind: 'star', drag: 5, rot: rnd(), add: true });
    }
    this.light(x, y, 120, 0xfbbf21, 0.7, 0.4);
  }

  /** Shield bubble pops in (the bubble itself is drawn each frame from bodyOf while blockT > 0). */
  block(p: 0 | 1, x: number, y: number): void {
    this.shPop[p] = 0.14;
    const c = mix(this.pc(p), 0xffffff, 0.8);
    this.light(x, y, 110, c, 0.5, 0.2);
    if (!this.bodyOf) this.ring(x, y, 0xffffff, SHIELD_R * 2, 0.4);
  }

  /** A shot hit the shield: 4-6 white rays on the ring, a star, light. (x, y) = the bullet. */
  blocked(p: 0 | 1, x: number, y: number): void {
    let a = 0;
    if (this.bodyOf) { const b = this.bodyOf(p); a = Math.atan2(y - b.y, x - b.x); }
    this.burst(x, y, 6, { color: 0xffffff, speed: 760, dir: a, spread: 2.6, size: 2.6, life: 0.2, drag: 5, kind: 'spark', add: true });
    this.burst(x, y, 4, { color: 0xffe08a, speed: 420, dir: a, spread: 3, size: 1.6, life: 0.16, drag: 5, kind: 'spark', add: true });
    this.star(x, y, 0xffffff, 24, 0.1);
    this.glow(x, y, 0xffffff, 36, 0.1);
    this.bloom(x, y, 0xffffff, 66, 0.14, 0.8);
    this.light(x, y, 90, 0xffffff, 0.6, 0.15);
  }

  /** Screen-edge KO hit: paint burst, ring, light, small shockwave. */
  edge(x: number, y: number, color: number): void {
    this.burst(x, y, 14, { color, speed: 520, size: 3, life: 0.8, grav: 1200, drag: 1.2, paint: true });
    this.ring(x, y, 0xffffff, 40, 0.25);
    this.glow(x, y, 0xffffff, 44, 0.12);
    this.light(x, y, 130, mix(color, 0xffffff, 0.5), 0.8, 0.25);
    if (this.onShock) this.onShock(x, y, 0.4);
  }

  edgeBounce(x: number, y: number): void {
    this.ring(x, y, 0xffffff, 60, 0.3);
    this.burst(x, y, 10, { color: 0xffffff, speed: 700, size: 1.8, life: 0.2, drag: 4, kind: 'spark', add: true });
    this.bloom(x, y, 0xffffff, 80, 0.2, 0.8);
    this.light(x, y, 110, 0xffffff, 0.6, 0.2);
  }

  /** Hazard touch (spikes, lava): paint or white sparks upward. */
  hazard(x: number, y: number, color: number, blocked: boolean): void {
    if (blocked) {
      this.burst(x, y, 8, { color: 0xffffff, speed: 520, dir: -Math.PI / 2, spread: 1.4, size: 1.8, life: 0.16, drag: 5, kind: 'spark', add: true });
      this.bloom(x, y, 0xffffff, 50, 0.12, 0.7);
    } else {
      this.burst(x, y, 14, { color, speed: 420, dir: -Math.PI / 2, spread: 1.4, size: 3, life: 0.8, grav: 1200, drag: 1.4, paint: true });
      this.bloom(x, y, mix(color, 0xffffff, 0.4), 60, 0.14, 0.8);
      this.light(x, y, 80, color, 0.5, 0.15);
    }
  }

  /** Crate pieces: flat wood shards that tumble and bounce + white/tan dots + dust; paint in a broken cell is erased. */
  crate(x: number, y: number, broke: boolean, half: number): void {
    const n = broke ? 11 : 4;
    for (let j = 0; j < n; j++) {
      const a = rnd() * 6.283;
      const s = (broke ? 220 : 130) + rnd() * (broke ? 320 : 150);
      this.add({
        x: x + (rnd() - 0.5) * half, y: y + (rnd() - 0.5) * half, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 120, size: (broke ? 7 : 5) + rnd() * 6,
        life: 0.9 + rnd() * 0.5, color: j % 3 === 0 ? 0xb97a3e : j % 3 === 1 ? 0x9a6531 : 0x7a4c24, kind: 'shard', drag: 0.8, grav: 1500,
        rot: rnd() * 6.28, vrot: (rnd() - 0.5) * 36, bounce: true,
      });
    }
    this.burst(x, y, broke ? 22 : 6, { color: 0xe0d2b8, speed: broke ? 300 : 190, size: 2.2, life: 0.5, drag: 3, kind: 'dot' });
    this.puffs(x, y, broke ? 5 : 2, -Math.PI / 2, Math.PI * 2, broke ? 120 : 60, broke ? 8 : 5, 0xe0d2b8);
    if (broke) this.eraseDecals(x - half, y - half, half * 2, half * 2);
  }

  /** Platform / tile break (SF shatter): flat shards in the tile colour + a cloud of white dots. Ready for later use. */
  shatter(x: number, y: number, w: number, h: number, color: number): void {
    for (let j = 0; j < 12; j++) {
      const a = rnd() * 6.283;
      const s = 140 + rnd() * 340;
      this.add({
        x: x + (rnd() - 0.5) * w, y: y + (rnd() - 0.5) * h, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 100, size: 8 + rnd() * 12,
        life: 1.2 + rnd() * 0.6, color: mix(color, 0xffffff, rnd() * 0.2), kind: 'shard', drag: 0.7, grav: 1400, rot: rnd() * 6.28, vrot: (rnd() - 0.5) * 24, bounce: true,
      });
    }
    this.burst(x, y, 40, { color: 0xffffff, speed: 260, size: 2.4, life: 0.8, drag: 2.5, kind: 'dot', grav: -20 });
    this.eraseDecals(x - w / 2, y - h / 2, w, h);
  }

  eraseDecals(x: number, y: number, w: number, h: number): void {
    this.decalRT?.clear(x * DECAL_RES, y * DECAL_RES, w * DECAL_RES, h * DECAL_RES);
  }

  // ---------------- simulation ----------------

  update(dt: number): void {
    for (let p = 0; p < 2; p++) {
      if (this.flT[p] > 0) this.flT[p] -= dt;
      if (this.shPop[p] > 0) this.shPop[p] -= dt;
    }
    if (dt <= 0) return;
    const map = this.map();
    const X = this.x, Y = this.y, VX = this.vx, VY = this.vy, L = this.life, FLG = this.flags, DLY = this.dly;
    let i = 0;
    while (i < this.count) {
      if (DLY[i] > 0) { DLY[i] -= dt; i++; continue; }
      L[i] -= dt;
      const x = X[i], y = Y[i];
      if (L[i] <= 0 || y > WORLD_H + 80 || x < -80 || x > WORLD_W + 80) { this.kill(i); continue; }
      VY[i] += this.grav[i] * dt;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      VX[i] *= d;
      VY[i] *= d;
      const nx = x + VX[i] * dt;
      const ny = y + VY[i] * dt;
      const f = FLG[i];
      if ((f & (FL_PAINT | FL_BOUNCE)) && solidAt(map, nx, ny)) {
        if (f & FL_PAINT) { this.splat(i, x, y, nx, ny, map); this.kill(i); continue; }
        if (solidAt(map, x, ny)) { VY[i] = Math.abs(VY[i]) < 60 ? 0 : -VY[i] * 0.35; VX[i] *= 0.55; this.vrot[i] *= 0.5; }
        else { VX[i] = -VX[i] * 0.4; }
        this.rot[i] += this.vrot[i] * dt;
        i++;
        continue;
      }
      X[i] = nx;
      Y[i] = ny;
      if (this.vrot[i] !== 0) this.rot[i] += this.vrot[i] * dt;
      i++;
    }
  }

  /** Stamp one paint splat (a flat lumpy blob) into the decal texture, stretched along the surface it hit. */
  private splat(i: number, x: number, y: number, nx: number, ny: number, map: MapData): void {
    const rt = this.decalRT;
    if (!rt) return;
    const r = this.size[i] * (0.9 + rnd() * 0.7);
    const sp = Math.hypot(this.vx[i], this.vy[i]);
    const floor = solidAt(map, x, ny); // vertical move blocked: floor or ceiling
    const smear = 1 + Math.min(1.1, sp / 650);
    const dot = r / 22; // lump frame mean radius ~22
    STAMP.tint = this.color[i];
    STAMP.alpha = 0.95;
    STAMP.rotation = (floor ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.5;
    STAMP.scaleX = dot * smear * DECAL_RES;
    STAMP.scaleY = dot * 0.85 * DECAL_RES;
    // Splat centre sits on the surface (half inside the tile, like paint on the face of it).
    const sx = floor ? x : nx, sy = floor ? ny : y;
    if (!rt.visible) rt.setVisible(true);
    rt.stamp(ATLAS, LUMPF[(rnd() * 3) | 0], sx * DECAL_RES, sy * DECAL_RES, STAMP);
    // One or two tiny satellite specks.
    if (r > 2.2) {
      STAMP.scaleX = STAMP.scaleY = (r / 15) * 0.35 * DECAL_RES;
      STAMP.rotation = 0;
      const ox = floor ? (rnd() - 0.5) * r * 5 : (rnd() - 0.5) * r * 1.5;
      const oy = floor ? (rnd() - 0.5) * r * 1.2 : (rnd() - 0.5) * r * 5;
      rt.stamp(ATLAS, F.dot, (sx + ox) * DECAL_RES, (sy + oy) * DECAL_RES, STAMP);
    }
    this.decalCount++;
  }

  private kill(i: number): void {
    const j = --this.count;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j];
    this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.life[i] = this.life[j]; this.max[i] = this.max[j];
    this.size[i] = this.size[j]; this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j];
    this.rot[i] = this.rot[j]; this.vrot[i] = this.vrot[j]; this.asp[i] = this.asp[j]; this.dly[i] = this.dly[j];
    this.color[i] = this.color[j]; this.kind[i] = this.kind[j]; this.flags[i] = this.flags[j];
  }

  clear(): void {
    this.count = 0;
    this.flT.fill(0);
    this.shPop.fill(0);
    this.tracer.clear();
    this.decalRT?.clear();
    this.decalRT?.setVisible(false);
    this.decalCount = 0;
  }

  // ---------------- drawing ----------------

  private img(layer: number, frame: FrameName): Phaser.GameObjects.Image {
    const pool = this.pool[layer];
    const frames = this.frames[layer];
    const n = this.used[layer]++;
    let im = pool[n];
    if (!im) {
      im = new Phaser.GameObjects.Image(this.scene!, 0, 0, ATLAS, frame);
      if (layer === L_A) im.setBlendMode(Phaser.BlendModes.ADD);
      this.layers[layer].add(im);
      pool[n] = im;
      frames[n] = '';
    }
    if (frames[n] !== frame) {
      im.setFrame(frame);
      const o = ORIGIN[frame];
      im.setOrigin(o ? o[0] : 0.5, o ? o[1] : 0.5);
      frames[n] = frame;
    }
    if (n >= this.prev[layer]) im.visible = true;
    return im;
  }

  private put(layer: number, frame: FrameName, x: number, y: number, rot: number, sx: number, sy: number, color: number, alpha: number): void {
    const im = this.img(layer, frame);
    im.x = x; im.y = y;
    im.rotation = rot;
    im.scaleX = sx; im.scaleY = sy;
    im.tint = color;
    im.alpha = alpha;
  }

  /** Draw particles, bullets, flashes, shield bubbles and gun drops. `offY`: map scroll offset (camera rig). */
  render(bullets: readonly Bullet[], offY: number): void {
    if (this.layers.length < 3 || !this.decalRT) return;
    this.frameNo++;
    for (let l = 0; l < 3; l++) { this.layers[l].y = offY; this.used[l] = 0; }
    this.decalRT.y = offY;

    // Particles: three passes over the pool (halo discs under, everything else, shards over); dark smoke goes to the top layer.
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < this.count; i++) {
        const k = this.kind[i];
        if (ZPASS[k] !== pass || this.dly[i] > 0) continue;
        const t = this.life[i] / this.max[i];
        const age = 1 - t;
        const fl = this.flags[i];
        const layer = (fl & FL_TOP) ? L_T : (fl & FL_ADD) ? L_A : L_N;
        const s = this.size[i];
        const c = this.color[i];
        const x = this.x[i], y = this.y[i];
        switch (k) {
          case K_DOT: {
            const r = s * Math.min(1, t * 2.5) / 15;
            if (fl & FL_PAINT) {
              // Chunky flat paint: a lumpy blob stretched a little along its flight.
              const vx = this.vx[i], vy = this.vy[i];
              const st = 1 + Math.min(0.8, Math.sqrt(vx * vx + vy * vy) * 0.0014);
              const rl = r * 15 / 22;
              this.put(layer, LUMPF[(fl >> 3) & 3], x, y, Math.atan2(vy, vx), rl * st, rl / Math.sqrt(st), c, 1);
            } else this.put(layer, F.dot, x, y, 0, r, r, c, 1);
            break;
          }
          case K_SPARK: {
            const vx = this.vx[i], vy = this.vy[i];
            const len = Math.min(44, 4 + Math.sqrt(vx * vx + vy * vy) * 0.04);
            this.put(layer, F.streak, x, y, Math.atan2(vy, vx), len / 64, (s * t + 0.7) / 5.6, c, 1);
            break;
          }
          case K_RING: {
            const e = 1 - (1 - age) * (1 - age); // ease-out
            const r = s * (0.35 + 0.65 * e) / 29;
            this.put(layer, F.ring, x, y, 0, r, r * this.asp[i], c, 0.9 * t);
            break;
          }
          case K_PUFF: {
            const r = s * (0.7 + 0.5 * age) * (t < 0.45 ? t / 0.45 : 1) / 15;
            this.put(layer, F.dot, x, y, 0, r, r, c, 0.95);
            break;
          }
          case K_SMOKE: {
            const r = s * (1 + 1.4 * age) / 16;
            this.put(layer, F.soft, x, y, 0, r, r, c, 0.5 * t);
            break;
          }
          case K_HALO: {
            const r = s * (1.3 - 0.6 * t) / 15;
            this.put(layer, F.dot, x, y, 0, r, r, c, 0.45 * t);
            break;
          }
          case K_GLOW: {
            const r = s * (0.8 + 0.5 * age) / 32;
            this.put(layer, F.glow, x, y, 0, r, r, c, t * this.asp[i]);
            break;
          }
          case K_GLOW2: {
            const r = s * (0.8 + 0.4 * age) / 32;
            this.put(layer, F.glow2, x, y, 0, r, r, c, t * this.asp[i]);
            break;
          }
          case K_GLOWO: {
            const e = 1 - (1 - age) * (1 - age);
            const r = s * (0.45 + 0.55 * e) / 32;
            this.put(layer, F.glowo, x, y, 0, r, r, c, Math.min(1, age * 8) * Math.min(1, t * 1.6) * this.asp[i]);
            break;
          }
          case K_SHELL: {
            const sc = s / 6;
            this.put(layer, F.rect, x, y, this.rot[i], sc, sc * 0.5, c, Math.min(1, t * 4));
            break;
          }
          case K_STAR: {
            const r = s * (t > 0.6 ? 0.6 + (1 - t) : t / 0.6 * 1.0) / 31;
            this.put(layer, F.star, x, y, this.rot[i], r, r, c, Math.min(1, t * 2));
            break;
          }
          case K_ARC: {
            const r = s * (0.85 + 0.35 * age) / 30;
            this.put(layer, F.arc, x, y, this.rot[i], r * 0.75, r * 1.15, c, t < 0.5 ? t * 2 : 1);
            break;
          }
          case K_LUMP: {
            // Flat lumpy blob: eases out to full size, fireballs shrink in the second half, smoke keeps swelling and fades.
            const g = this.asp[i];
            const e = age < g ? 1 - (1 - age / g) * (1 - age / g) : 1;
            let r: number, a: number;
            if (fl & FL_TOP) { r = s * e * (1 + 0.25 * age) / 24; a = Math.min(1, t * 3.5); } else {
              const q = age > 0.4 ? (age - 0.4) / 0.6 : 0;
              r = s * e * (1 - 0.5 * q * q) / 24; a = Math.min(1, t * 5);
            }
            this.put(layer, LUMPF[(fl >> 3) & 3], x, y, this.rot[i], r, r, c, a);
            break;
          }
          case K_CAP: {
            // Flame spike: grows out of its base, holds, then thins away.
            const e = age < 0.22 ? 1 - (1 - age / 0.22) * (1 - age / 0.22) : 1;
            const q = age > 0.5 ? (age - 0.5) / 0.5 : 0;
            const len = s * e * (1 - 0.3 * q) / 58;
            const th = this.asp[i] * (1 - 0.85 * q * q) / 20;
            this.put(layer, F.cap, x, y, this.rot[i], len, th, c, Math.min(1, t * 6));
            break;
          }
          case K_SHARD: {
            const sc = s / 16;
            this.put(layer, F.shard, x, y, this.rot[i], sc, sc, c, Math.min(1, t * 3));
            break;
          }
          case K_EDISC: {
            const e = 1 - (1 - age) * (1 - age);
            const r = s * (0.7 + 0.4 * e) / 15;
            this.put(layer, F.dot, x, y, 0, r, r, c, this.asp[i] * Math.min(1, t * 3) * Math.min(1, age * 14));
            break;
          }
          case K_MUZ: {
            // SF muzzle blob: hard flat lump, stretches a little, shrinks out in 3 frames.
            const sc = s / 64;
            this.put(layer, F.muzzle, x, y, this.rot[i], sc * (0.75 + 0.35 * age) * (0.6 + 0.4 * t), sc * (0.8 + 0.2 * t), c, 1);
            break;
          }
          case K_DASH: {
            const e = 1 - (1 - age) * (1 - age) * (1 - age);
            const r = s * (0.2 + 0.8 * e) / 58;
            this.put(layer, F.ringd, x, y, this.rot[i], r, r, c, this.asp[i] * t);
            break;
          }
          default: { // K_CHUNK
            const sc = s / 6;
            this.put(layer, F.rect, x, y, this.rot[i], sc, sc, c, Math.min(1, t * 3));
          }
        }
      }
    }

    // Bullets (ROUNDS comet 14b 2 + SF tracer 14a 3a): halo bloom, thin tracer, comet tail, head ring and white core in the shooter colour.
    const fno = this.frameNo;
    for (let j = 0; j < bullets.length; j++) {
      const b = bullets[j];
      let tr = this.tracer.get(b.id);
      if (!tr) { tr = { x: b.x, y: b.y, n: b.bounces, f: fno }; this.tracer.set(b.id, tr); }
      if (tr.n !== b.bounces) { tr.x = b.x; tr.y = b.y; tr.n = b.bounces; }
      tr.f = fno;
      const ang = Math.atan2(b.vy, b.vx);
      const col = vivid(this.pc(b.owner)); // saturated, so the stacked additive layers do not burn to white
      const hot = mix(col, 0xffffff, 0.8);
      const dx = b.x - tr.x, dy = b.y - tr.y;
      const hist = Math.sqrt(dx * dx + dy * dy);
      const len = Math.min(46, hist);
      this.put(L_A, F.glow2, b.x, b.y, 0, 0.95, 0.95, col, 0.42); // halo bloom, r ~30
      this.put(L_A, F.glow, b.x, b.y, 0, 0.5, 0.5, col, 0.6); // tight bloom, r ~16
      if (len > 1) this.put(L_A, F.streak, b.x, b.y, ang, len / 60, 1.2, col, 0.7); // SF tracer
      const tail = 0.45 + 0.55 * Math.min(1, hist / 40);
      this.put(L_N, F.comet, b.x, b.y, ang, 0.64 * tail, 0.64, col, 1); // comet: flat colour, round head, tapering tail
      this.put(L_N, F.dot, b.x, b.y, ang, 3.9 / 15, 3.3 / 15, hot, 1); // near-white core
    }
    if (this.tracer.size > bullets.length) for (const [id, tr] of this.tracer) if (tr.f !== fno) this.tracer.delete(id);

    // Muzzle flashes, glued to the drawn barrel (follows the recoiling hand): bloom + cone + white core (ROUNDS flare, SF yellow).
    if (this.muzzleOf) {
      for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) {
        if (this.flT[p] <= 0) continue;
        const m = this.muzzleOf(p);
        const t = this.flT[p] / this.flMax[p];
        const sc = this.flS[p] * (0.85 + rnd() * 0.35) * (0.6 + 0.4 * t);
        const a = this.flA[p];
        const col = vivid(this.pc(p));
        this.put(L_A, F.glow2, m.x, m.y, 0, 1.1 * sc, 1.1 * sc, mix(col, 0xffc040, 0.4), 0.85 * t);
        this.put(L_A, F.cone, m.x, m.y, a, 0.8 * sc, 0.68 * sc, mix(col, 0xffc800, 0.55), 1);
        this.put(L_A, F.cone, m.x, m.y, a, 0.5 * sc, 0.36 * sc, 0xffffff, t);
        this.put(L_N, F.dot, m.x, m.y, 0, 0.34 * sc, 0.34 * sc, 0xfffbe8, t);
      }
    }

    // Shield bubbles (ROUNDS 14b 6): white ring 1.3x the body, haze, wide bloom; pops in with a small overshoot.
    if (this.bodyOf) {
      for (let p = 0 as 0 | 1; p < 2; p = (p + 1) as 0 | 1) {
        const bd = this.bodyOf(p);
        if (!bd.alive || bd.blockT <= 0) continue;
        const fade = Math.min(1, bd.blockT / 0.1);
        const pop = this.shPop[p] > 0 ? 1 + 0.3 * (this.shPop[p] / 0.14) : 1;
        const R = SHIELD_R * pop;
        const c = mix(this.pc(p), 0xffffff, 0.8);
        this.put(L_A, F.glow2, bd.x, bd.y, 0, R * 2.1 / 32, R * 2.1 / 32, c, 0.22 * fade);
        this.put(L_A, F.dot, bd.x, bd.y, 0, (R - 2) / 15, (R - 2) / 15, c, 0.09 * fade);
        this.put(L_A, F.ring2, bd.x, bd.y, 0, R / 29, R / 29, 0xffffff, fade);
      }
    }

    // Weapon drops (pickups.ts holds the box; this is its glow, core and falling trail).
    this.drawGuns();

    // Hide images left over from the previous frame.
    for (let l = 0; l < 3; l++) {
      const pool = this.pool[l];
      for (let n = this.used[l]; n < this.prev[l]; n++) pool[n].visible = false;
      this.prev[l] = this.used[l];
    }
  }

  private drawGuns(): void {
    const w = PICK.w;
    if (!w) return;
    const time = PICK.t;
    for (let j = 0; j < w.guns.length; j++) {
      const it = w.guns[j];
      const pulse = 0.5 + 0.5 * Math.sin(time * 5 + it.id);
      const bob = it.landed ? Math.sin(time * 3 + it.id) * 2 - 6 : 0;
      const x = it.x, y = it.y + bob;
      const gold = 0xfbbf21;
      this.put(L_A, F.glow2, x, y, 0, (ITEM.halfW + 30 + pulse * 6) / 32, (ITEM.halfW + 30 + pulse * 6) / 32, gold, 0.5 + 0.25 * pulse);
      this.put(L_A, F.glow, x + ITEM.halfW - 3.5, y - ITEM.halfH + 3.5, 0, 0.5, 0.5, 0xffffff, 0.5 + 0.5 * pulse); // muzzle core
      if (!it.landed) {
        // Falling: a bright comet trail above, so the drop is seen from afar.
        this.put(L_A, F.streak, x, y - 6, Math.PI / 2, 120 / 60, 2.2, gold, 0.75);
        this.put(L_A, F.streak, x, y - 6, Math.PI / 2, 70 / 60, 0.9, 0xffffff, 0.8);
        if ((this.frameNo & 3) === 0) {
          this.add({ x: x + (rnd() - 0.5) * 16, y: y - 20 - rnd() * 50, vx: (rnd() - 0.5) * 20, vy: 30 + rnd() * 40, size: 1.8, life: 0.4, color: 0xfff3c0, kind: 'dot', drag: 1, add: true });
        }
      } else if ((this.frameNo & 15) === (it.id & 15)) {
        this.add({ x: x + (rnd() - 0.5) * 26, y: y + 4, vx: (rnd() - 0.5) * 12, vy: -(22 + rnd() * 26), size: 1.7, life: 0.9, color: 0xffe9a0, kind: 'dot', drag: 0.6, add: true });
      }
    }
  }
}
