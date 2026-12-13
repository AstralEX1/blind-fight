import { finishById } from '../../loot/finishes';
import { SKINS, Skin, skinById } from './skins';

// Cosmetics: strictly visual. A Look = a skin (body) + one item per slot (hat, eyes-wear, mouth-wear, outfit, back, hands)
// + a colour swatch per slot. No stat, no hitbox, no sim input reads any of this.
// Art is in cosmetics-art.ts and art-*.ts (drawn by code, Kenney flat style).

export type Slot = 'hat' | 'face' | 'mouth' | 'body' | 'back' | 'hands';
export const SLOTS: Slot[] = ['hat', 'face', 'mouth', 'body', 'back', 'hands'];

export interface Look {
  /** Set by the league profile or room. Deliberately ignored by validLook and randomLook. */
  solarCrown?: boolean;
  /** Universal visual finish, separate from the simulation and seasonal outfit. */
  finish?: string;
  skin: string; hat: string; face: string; mouth: string; body: string; back: string; hands: string;
  /** Swatch index (TINTS) per slot; 0 = the item's own colours. */
  tint: Record<Slot, number>;
}

export interface CosItem {
  id: string; name: string;
  /** Big head silhouette (random never pairs it with a second head item). */
  big?: boolean;
  /** Loud shape or colour: random picks at most one loud item per look. */
  loud?: boolean;
}

/** Colour swatches. hue = the target hue of the item's first saturated colour; the other colours shift with it (3-tone kept). */
export interface Tint { id: string; name: string; hue: number; css: string; mono?: 'dark' | 'light'; }
export const TINTS: Tint[] = [
  { id: 'own', name: 'Original', hue: -1, css: '' },
  { id: 'red', name: 'Red', hue: 4, css: '#e5483f' },
  { id: 'orange', name: 'Orange', hue: 28, css: '#ff8a2a' },
  { id: 'yellow', name: 'Yellow', hue: 48, css: '#ffc933' },
  { id: 'green', name: 'Green', hue: 128, css: '#3fcf6b' },
  { id: 'cyan', name: 'Cyan', hue: 180, css: '#35c7e8' },
  { id: 'blue', name: 'Blue', hue: 218, css: '#3f7de8' },
  { id: 'purple', name: 'Purple', hue: 268, css: '#8a5ac2' },
  { id: 'pink', name: 'Pink', hue: 328, css: '#ff6fae' },
  { id: 'black', name: 'Black', hue: -2, css: '#2a2d3c', mono: 'dark' },
  { id: 'white', name: 'White', hue: -3, css: '#f2f4fb', mono: 'light' },
];

export const HATS: CosItem[] = [
  { id: 'none', name: 'No hat' },
  { id: 'cap', name: 'Cap' }, { id: 'beanie', name: 'Beanie' }, { id: 'tophat', name: 'Top hat' }, { id: 'cowboy', name: 'Cowboy', big: true },
  { id: 'wizard', name: 'Wizard', big: true, loud: true }, { id: 'crown', name: 'Crown' }, { id: 'party', name: 'Party', loud: true },
  { id: 'propeller', name: 'Propeller', loud: true }, { id: 'chef', name: 'Chef', big: true }, { id: 'pirate', name: 'Pirate', big: true },
  { id: 'santa', name: 'Santa' }, { id: 'viking', name: 'Viking', big: true }, { id: 'hardhat', name: 'Hard hat' },
  { id: 'halo', name: 'Halo' }, { id: 'cat', name: 'Cat ears' }, { id: 'bunny', name: 'Bunny', loud: true },
  { id: 'fez', name: 'Fez' }, { id: 'sprout', name: 'Sprout' }, { id: 'duck', name: 'Duck', loud: true },
  { id: 'mushroom', name: 'Mushroom', big: true }, { id: 'cone', name: 'Cone', loud: true }, { id: 'headset', name: 'Headset' },
  { id: 'mohawk', name: 'Mohawk', loud: true }, { id: 'afro', name: 'Afro', big: true }, { id: 'spiky', name: 'Spiky hair' },
  { id: 'pigtails', name: 'Pigtails' }, { id: 'topknot', name: 'Top knot' }, { id: 'knight', name: 'Knight', big: true },
  { id: 'grad', name: 'Graduate' }, { id: 'beret', name: 'Beret' }, { id: 'sombrero', name: 'Sombrero', big: true },
  { id: 'witch', name: 'Witch', big: true }, { id: 'antlers', name: 'Antlers', loud: true }, { id: 'unicorn', name: 'Unicorn', loud: true },
  { id: 'devil', name: 'Devil horns' }, { id: 'flowers', name: 'Flowers' }, { id: 'phones', name: 'Headphones' },
  { id: 'ribbon', name: 'Ribbon' }, { id: 'tiara', name: 'Tiara' }, { id: 'sailor', name: 'Sailor' }, { id: 'police', name: 'Police' },
  { id: 'straw', name: 'Straw hat', big: true }, { id: 'bucket', name: 'Bucket hat' }, { id: 'ushanka', name: 'Ushanka', big: true },
];

export const FACES: CosItem[] = [
  { id: 'none', name: 'Bare' },
  { id: 'glasses', name: 'Glasses' }, { id: 'shades', name: 'Shades' }, { id: 'hearts', name: 'Hearts', loud: true },
  { id: 'threed', name: '3D' }, { id: 'visor', name: 'Visor' }, { id: 'monocle', name: 'Monocle' },
  { id: 'eyepatch', name: 'Eyepatch' }, { id: 'mask', name: 'Mask' }, { id: 'headband', name: 'Headband' },
  { id: 'goggles', name: 'Goggles', big: true }, { id: 'scouter', name: 'Scouter' }, { id: 'round', name: 'Round specs' },
  { id: 'nerd', name: 'Nerd specs' }, { id: 'facepaint', name: 'Face paint' }, { id: 'warpaint', name: 'War paint' },
  { id: 'blush', name: 'Blush' }, { id: 'scar', name: 'Scar' }, { id: 'bandage', name: 'Bandage' },
];

export const MOUTHS: CosItem[] = [
  { id: 'none', name: 'Bare' },
  { id: 'mustache', name: 'Mustache' }, { id: 'handlebar', name: 'Handlebar' }, { id: 'beard', name: 'Beard', big: true },
  { id: 'goatee', name: 'Goatee' }, { id: 'bandana', name: 'Bandana' }, { id: 'ninja', name: 'Ninja wrap' },
  { id: 'surgical', name: 'Face mask' }, { id: 'tongue', name: 'Tongue' }, { id: 'nose', name: 'Clown nose', loud: true },
  { id: 'cigar', name: 'Cigar' }, { id: 'lips', name: 'Lips' }, { id: 'vamp', name: 'Fangs' },
];

export const BODIES: CosItem[] = [
  { id: 'none', name: 'Nothing' },
  { id: 'scarf', name: 'Scarf' }, { id: 'tie', name: 'Tie' }, { id: 'bowtie', name: 'Bow tie' }, { id: 'belt', name: 'Belt' },
  { id: 'armor', name: 'Armor' }, { id: 'shirt', name: 'Striped shirt' }, { id: 'apron', name: 'Apron' }, { id: 'medal', name: 'Medal' },
  { id: 'pearls', name: 'Necklace' }, { id: 'sash', name: 'Sash' }, { id: 'bandolier', name: 'Bandolier' }, { id: 'overalls', name: 'Overalls' },
];

export const BACKS: CosItem[] = [
  { id: 'none', name: 'Nothing' },
  { id: 'cape', name: 'Cape' }, { id: 'backpack', name: 'Backpack' }, { id: 'jetpack', name: 'Jetpack', loud: true },
  { id: 'angel', name: 'Wings', big: true }, { id: 'bat', name: 'Bat wings', big: true }, { id: 'shell', name: 'Shell' },
  { id: 'sword', name: 'Sword' }, { id: 'cattail', name: 'Cat tail' }, { id: 'devtail', name: 'Devil tail' }, { id: 'fox', name: 'Fox tail' },
  { id: 'quiver', name: 'Quiver' }, { id: 'guitar', name: 'Guitar' }, { id: 'balloon', name: 'Balloons', loud: true },
  { id: 'fairy', name: 'Fairy wings', big: true, loud: true }, { id: 'dragon', name: 'Dragon wings', big: true }, { id: 'flag', name: 'Flag' },
  { id: 'umbrella', name: 'Umbrella', loud: true }, { id: 'plates', name: 'Spikes' },
];

export const HANDS: CosItem[] = [
  { id: 'none', name: 'Bare' },
  { id: 'boxing', name: 'Boxing' }, { id: 'gloves', name: 'Gloves' }, { id: 'mitts', name: 'Mitts' }, { id: 'bands', name: 'Wristbands' },
  { id: 'bracelet', name: 'Bracelets' }, { id: 'claws', name: 'Claws' }, { id: 'gauntlet', name: 'Gauntlets' }, { id: 'paws', name: 'Paws' },
];

export const ITEMS: Record<Slot, CosItem[]> = { hat: HATS, face: FACES, mouth: MOUTHS, body: BODIES, back: BACKS, hands: HANDS };

const has = (list: CosItem[], id: unknown): id is string => typeof id === 'string' && list.some((x) => x.id === id);

export function noTints(): Record<Slot, number> { return { hat: 0, face: 0, mouth: 0, body: 0, back: 0, hands: 0 }; }

// ---- storage ------------------------------------------------------------------------------------

const KEY = 'sealed.look.v1';

/** Checks a look (also an older one that has fewer slots); returns it complete, or null. */
export function validLook(o: unknown): Look | null {
  const l = o as Partial<Look> | null;
  if (!l || typeof l !== 'object') return null;
  if (!skinById(l.skin) || !has(HATS, l.hat) || !has(FACES, l.face) || !has(BACKS, l.back)) return null;
  const pickOr = (list: CosItem[], v: unknown): string => (has(list, v) ? v : 'none');
  const tint = noTints();
  for (const s of SLOTS) { const t = (l.tint as Partial<Record<Slot, number>> | undefined)?.[s]; if (typeof t === 'number' && t >= 0 && t < TINTS.length) tint[s] = t | 0; }
  return {
    skin: l.skin as string, finish: finishById(l.finish)?.id ?? 'none', hat: l.hat, face: l.face, back: l.back,
    mouth: pickOr(MOUTHS, l.mouth), body: pickOr(BODIES, l.body), hands: pickOr(HANDS, l.hands), tint,
  };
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

function hueOf(c: number): number {
  const r = ((c >> 16) & 255) / 255; const g = ((c >> 8) & 255) / 255; const b = (c & 255) / 255;
  const mx = Math.max(r, g, b); const d = mx - Math.min(r, g, b);
  if (d < 0.04) return -1;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const hueGap = (a: number, b: number): number => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/**
 * A random look that looks designed: 2-4 accessories at most, one loud item, one big head item,
 * and a colour theme (all tinted items share one swatch that does not blend into the body, or all keep their own colours).
 * `skinPool` limits the body (the bot must differ from the player).
 */
export function randomLook(rnd: () => number = Math.random, skinPool: Skin[] = SKINS, allowed?: (slot: Slot, id: string) => boolean): Look {
  const skin = pick(skinPool, rnd);
  const look: Look = { skin: skin.id, hat: 'none', face: 'none', mouth: 'none', body: 'none', back: 'none', hands: 'none', tint: noTints() };

  // How many slots to fill, and which: the hat is the most visible, so it comes first.
  const n = 2 + Math.floor(rnd() * 3); // 2..4
  const order: Slot[] = ['hat', ...(['face', 'body', 'back', 'mouth', 'hands'] as Slot[]).sort(() => rnd() - 0.5)];
  const slots = (rnd() < 0.88 ? order : order.slice(1))
    .filter(s => !allowed || ITEMS[s].some(it => it.id !== 'none' && allowed(s, it.id))).slice(0, n);

  let loud = false; let bigHead = false;
  for (const s of slots) {
    const choices = ITEMS[s].slice(1).filter(it => !allowed || allowed(s, it.id));
    for (let tries = 0; tries < 6; tries++) {
      const it = pick(choices, rnd);
      if (it.loud && loud) continue;
      if (it.big && bigHead && (s === 'hat' || s === 'face' || s === 'mouth')) continue;
      if (it.loud) loud = true;
      if (it.big && (s === 'hat' || s === 'face' || s === 'mouth')) bigHead = true;
      look[s] = it.id;
      break;
    }
  }
  // Goggles and a hat both sit on the forehead: keep one.
  if (look.face === 'goggles' && look.hat !== 'none') look.face = 'none';

  // Colour theme: 55% one shared swatch, 45% the items' own colours.
  if (rnd() < 0.55) {
    const bh = hueOf(skin.accent);
    const ok = TINTS.map((t, i) => ({ t, i })).filter(({ t, i }) => i > 0 && (t.mono || bh < 0 || hueGap(t.hue, bh) > 55));
    const theme = pick(ok, rnd).i;
    for (const s of SLOTS) if (look[s] !== 'none') look.tint[s] = theme;
  }
  return look;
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
export interface HatPiece { x: number; y: number; vx: number; vy: number; a: number; av: number; id: string; f: 1 | -1; k: number; still: boolean; tint: number; }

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
