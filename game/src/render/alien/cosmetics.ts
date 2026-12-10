import { SKINS, Skin, skinById } from './skins';

// Cosmetics: strictly visual. A Look = a skin (body) + one hat + one face item + one back item.
// No stat, no hitbox, no sim input reads any of this. Art is in cosmetics-art.ts (drawn by code, Kenney flat style).

export interface Look { skin: string; hat: string; face: string; back: string; }
export interface CosItem { id: string; name: string; }

export const HATS: CosItem[] = [
  { id: 'none', name: 'No hat' },
  { id: 'cap', name: 'Red cap' }, { id: 'cap2', name: 'Teal cap' },
  { id: 'beanie', name: 'Beanie' }, { id: 'beanie2', name: 'Pink beanie' },
  { id: 'tophat', name: 'Top hat' }, { id: 'cowboy', name: 'Cowboy' },
  { id: 'wizard', name: 'Wizard' }, { id: 'crown', name: 'Crown' },
  { id: 'party', name: 'Party' }, { id: 'propeller', name: 'Propeller' },
  { id: 'chef', name: 'Chef' }, { id: 'pirate', name: 'Pirate' },
  { id: 'santa', name: 'Santa' }, { id: 'viking', name: 'Viking' },
  { id: 'hardhat', name: 'Hard hat' }, { id: 'halo', name: 'Halo' },
  { id: 'cat', name: 'Cat ears' }, { id: 'bunny', name: 'Bunny' },
  { id: 'fez', name: 'Fez' }, { id: 'sprout', name: 'Sprout' },
  { id: 'duck', name: 'Duck' }, { id: 'mushroom', name: 'Mushroom' },
  { id: 'cone', name: 'Cone' }, { id: 'headset', name: 'Headset' },
];

export const FACES: CosItem[] = [
  { id: 'none', name: 'Bare' },
  { id: 'glasses', name: 'Glasses' }, { id: 'shades', name: 'Shades' },
  { id: 'hearts', name: 'Hearts' }, { id: 'threed', name: '3D' },
  { id: 'visor', name: 'Visor' }, { id: 'monocle', name: 'Monocle' },
  { id: 'eyepatch', name: 'Eyepatch' }, { id: 'mask', name: 'Mask' },
  { id: 'mustache', name: 'Mustache' }, { id: 'nose', name: 'Clown nose' },
  { id: 'headband', name: 'Headband' },
];

export const BACKS: CosItem[] = [
  { id: 'none', name: 'Nothing' },
  { id: 'cape', name: 'Cape' }, { id: 'backpack', name: 'Backpack' },
  { id: 'jetpack', name: 'Jetpack' }, { id: 'angel', name: 'Wings' },
  { id: 'bat', name: 'Bat wings' }, { id: 'shell', name: 'Shell' },
];

const has = (list: CosItem[], id: unknown): id is string => typeof id === 'string' && list.some((x) => x.id === id);

// ---- storage ------------------------------------------------------------------------------------

const KEY = 'sealed.look.v1';

export function validLook(o: unknown): Look | null {
  const l = o as Partial<Look> | null;
  if (!l || typeof l !== 'object') return null;
  if (!skinById(l.skin) || !has(HATS, l.hat) || !has(FACES, l.face) || !has(BACKS, l.back)) return null;
  return { skin: l.skin as string, hat: l.hat, face: l.face, back: l.back };
}

/** The look the player saved in the builder, or null (never opened it / storage blocked). */
export function loadStoredLook(): Look | null {
  try { return validLook(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return null; }
}

export function saveLook(l: Look): void {
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* private mode: the look just is not kept */ }
}

// ---- random -------------------------------------------------------------------------------------

const pick = <T,>(a: T[], rnd: () => number): T => a[Math.floor(rnd() * a.length) % a.length];
const some = (list: CosItem[], chanceNone: number, rnd: () => number): string => (rnd() < chanceNone ? 'none' : pick(list.slice(1), rnd).id);

/** A random look. `skinPool` limits the body (the bot must differ from the player). */
export function randomLook(rnd: () => number = Math.random, skinPool: Skin[] = SKINS): Look {
  return { skin: pick(skinPool, rnd).id, hat: some(HATS, 0.12, rnd), face: some(FACES, 0.45, rnd), back: some(BACKS, 0.55, rnd) };
}

function accentDist(a: Skin, b: Skin): number {
  const d = (s: number) => [(s >> 16) & 255, (s >> 8) & 255, s & 255];
  const x = d(a.accent); const y = d(b.accent);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** Random look for the bot: another body whose team colour is clearly not the player's. */
export function botLookFor(player: Look, rnd: () => number = Math.random): Look {
  const mine = skinById(player.skin);
  const pool = SKINS.filter((s) => s.id !== player.skin && (!mine || accentDist(s, mine) > 150));
  return randomLook(rnd, pool.length ? pool : SKINS.filter((s) => s.id !== player.skin));
}

// ---- motion of the loose parts -------------------------------------------------------------------

class Sp {
  x = 0; v = 0;
  constructor(public w: number, public z: number) {}
  step(target: number, dt: number): void {
    this.v += (this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v) * dt;
    this.x += this.v * dt;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A hat that left the head after a kill: a small rigid piece with gravity and tile bounce. */
export interface HatPiece { x: number; y: number; vx: number; vy: number; a: number; av: number; id: string; f: 1 | -1; k: number; still: boolean; }

/** Spring state of the loose cosmetic parts (tassel, ears, cape). Visual only. */
export class CosmeticFx {
  /** Dangling parts: screen-space sideways swing, about -0.9..0.9. Same signal as the antenna. */
  swing = new Sp(12, 0.14);
  /** Hat lift: the hat jumps a little when the head drops. In hat units (1 unit = 1.36 px at the alien size). */
  bob = new Sp(16, 0.22);
  /** Cape and wings streaming back: 0 hangs, 1 flies flat; negative = pushed forward. */
  trail = new Sp(8, 0.32);
  /** Cape hem and wings lifted by a fall (+) or pressed by a jump (-). */
  lift = new Sp(8, 0.3);
  t = 0;
  flap = 0;
  piece: HatPiece | null = null;
  /** Where the hat sat at the last draw (the renderer writes it; die() uses it to launch the hat piece). */
  lastHat: { x: number; y: number; ux: number; uy: number; k: number; f: 1 | -1 } | null = null;

  /** relVx/relVy: head velocity relative to the player (px/s); vx/vy: the player's velocity. */
  step(dt: number, relVx: number, relVy: number, vx: number, vy: number, face: number, air: boolean): void {
    this.t += dt;
    this.swing.step(clamp(-relVx * 0.0035 - vx * 0.0008, -0.9, 0.9), dt);
    this.bob.step(clamp(-relVy * 0.004, -2.5, 2.5), dt);
    this.trail.step(clamp(vx * face * 0.0036, -0.5, 1.15), dt);
    this.lift.step(clamp(vy * 0.0007, -0.7, 0.9), dt);
    this.flap += dt * (air ? 15 : 2.4);
  }

  reset(): void {
    this.swing.x = this.swing.v = this.bob.x = this.bob.v = this.trail.x = this.trail.v = this.lift.x = this.lift.v = 0;
    this.piece = null;
  }

  /** Falls the hat piece one step. `solid(x, y)` is the tile test of the current map. */
  stepPiece(dt: number, solid: (x: number, y: number) => boolean): void {
    const h = this.piece;
    if (!h || h.still) return;
    const g = 1900; const rad = 5 * h.k;
    h.vy += g * dt;
    h.a += h.av * dt;
    const nx = h.x + h.vx * dt;
    if (solid(nx + Math.sign(h.vx) * rad, h.y)) { h.vx *= -0.4; h.av *= 0.7; } else h.x = nx;
    const ny = h.y + h.vy * dt;
    if (solid(h.x, ny + Math.sign(h.vy || 1) * rad)) {
      if (h.vy > 0) { h.vx *= 0.7; h.av *= 0.6; }
      h.vy *= -0.38;
      if (Math.abs(h.vy) < 90) { h.vy = 0; h.av *= 0.85; if (Math.abs(h.vx) < 14) { h.vx = 0; h.still = Math.abs(h.av) < 0.5; } }
    } else h.y = ny;
    h.vx *= 1 - Math.min(1, dt * 0.35);
  }
}
