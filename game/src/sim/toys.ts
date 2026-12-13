import { COLS, DT, MOVE, ROWS, TILE, type ProjectileKind, type ToyFlight, type WeaponId } from './constants';
import { fieldsOf, wellAt } from './fields';
import { K, kindAt, lineOfSight } from './map';
import { standable } from './nav';
import { bodyHit, dangerAt } from './props';
import type { Bullet, Player, SimEvent, World } from './world';

// The first item is fixed. Never consume another random number for its kind.
const featured = new Map<string, WeaponId>([
  ['Bookends', 'puff'], ['Footprints', 'hopstar'], ['Turnstile', 'loop'],
  ['High Five', 'mitt'], ['Trapdoor Derby', 'jelly'],
]);
export function firstDrop(name: string): WeaponId { return featured.get(name) ?? 'pistol'; }

export function toyFlight(kind: ProjectileKind): kind is ToyFlight {
  return kind === 'jelly' || kind === 'loop' || kind === 'puff' || kind === 'hopstar';
}

// Use the existing public age and reflection flags. A natural turn is not a bounce.
const turnAt = 0.42;
export function returning(b: Bullet): boolean {
  return b.kind === 'loop' && !b.reflected && b.age >= turnAt;
}

export function advanceToy(b: Bullet): void {
  if (returning(b) && b.age - DT < turnAt) {
    b.vx = -b.vx;
    b.vy = -b.vy;
  }
}

const stampLift = 930;
const stampRise = stampLift * stampLift / (2 * MOVE.gravity);

/** A fixed floor with standing room. Never leave a spot on a hazard or a moving support. */
function safeFloor(w: World, c: number, r: number): boolean {
  if (c < 0 || c >= COLS || r < 3 || r >= ROWS || r * TILE >= w.lavaY) return false;
  const k = kindAt(w.map, c, r);
  if (k !== K.SOFT && k !== K.SOLID && k !== K.ICE) return false;
  if (!standable(w.map, c, r - 1)) return false;
  const x = (c + 0.5) * TILE, y = r * TILE - MOVE.hh;
  if (bodyHit(w, x, y, TILE / 2, MOVE.hh)) return false;
  // A fighter landing at either lip overlaps the next column. Check the entire
  // rise, up to the first solid ceiling, both on placement and before launch.
  let top = Math.max(0, y - MOVE.hh - stampRise);
  for (let row = r - 1; row >= Math.floor(top / TILE); row--) {
    if (w.map.solid[row * COLS + c]) { top = (row + 1) * TILE; break; }
    for (let col = c - 1; col <= c + 1; col++) {
      if (kindAt(w.map, col, row) === K.SPIKES) return false;
    }
    if (dangerAt(w, x, (row + 0.5) * TILE, TILE / 2, TILE / 2)) return false;
  }
  for (const well of fieldsOf(w.map)?.wells ?? []) {
    const h = wellAt(well, w.time);
    const dx = Math.max(0, Math.abs(h.x - x) - TILE / 2);
    const dy = Math.max(0, top - h.y, h.y - r * TILE);
    if (Math.hypot(dx, dy) <= h.core + MOVE.hw) return false;
  }
  return true;
}

/** Stamp in front, or underfoot when the next tile is unsafe. Never stamp through cover. */
export function stampSpot(w: World, p: Player): { x: number; y: number } | null {
  const feet = p.y + p.hh;
  const start = Math.ceil((feet - 0.01) / TILE);
  const forward = Math.cos(p.aim) >= 0 ? 1 : -1;
  for (const offset of [forward, 0]) {
    const c = Math.floor(p.x / TILE) + offset;
    if (c < 0 || c >= COLS) continue;
    const x = (c + 0.5) * TILE;
    for (let r = start; r <= start + 2 && r < ROWS; r++) {
      if (!w.map.solid[r * COLS + c] && kindAt(w.map, c, r) !== K.SOFT) continue;
      const y = r * TILE;
      if (safeFloor(w, c, r) && lineOfSight(w.map, p.x, p.y, x, y - 2)) return { x, y };
      break;
    }
  }
  return null;
}

/** A pad occupies a public projectile slot, but only a landing can activate it. */
export function keepStamp(w: World, b: Bullet): boolean {
  return b.life > 0 && safeFloor(w, Math.floor(b.x / TILE), Math.round(b.y / TILE));
}

export function landOnStamp(w: World, p: Player, events: SimEvent[]): void {
  const b = w.bullets.find(q => q.kind === 'jelly');
  if (!b || Math.abs(p.y + p.hh - b.y) > 1 || Math.abs(p.x - b.x) > TILE / 2) return;
  if (b.life <= DT || !keepStamp(w, b)) return;
  b.life = 0; // consume before the second fighter moves; stepBullets removes the slot
  const headroom = Math.max(0, p.y - p.hh - 4);
  p.vy = -Math.min(stampLift, Math.sqrt(2 * MOVE.gravity * headroom)) * Math.sqrt(w.map.rules.gravity);
  p.grounded = false;
  p.coyote = 0;
  p.launched = true;
  p.jumpsLeft = 1 + p.stats.airJumps;
  events.push({ t: 'spring', p: p.id, x: b.x, y: b.y });
}

export function catchDisc(p: Player, b: Bullet): void {
  const speed = Math.hypot(b.vx, b.vy) || 1;
  p.vx += b.vx / speed * 175;
  p.vy = Math.min(p.vy, -155);
  p.grounded = false;
}

/** Like Shockwave, only real contact can credit a later arena exit. The lift itself has no damage. */
export function puffLift(p: Player, b: Bullet, ev: SimEvent[]): void {
  const speed = Math.hypot(b.vx, b.vy) || 1;
  p.vx += b.vx / speed * b.knock * p.stats.knockTakenMul;
  p.vy = Math.min(p.vy, -660 * p.stats.knockTakenMul);
  p.grounded = false;
  p.launched = true;
  if (b.owner !== p.id) p.sinceFoeHit = 0;
  ev.push({ t: 'spring', p: p.id, x: b.x, y: b.y });
}
