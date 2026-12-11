import { GUN, TILE, WEAPONS, WORLD_W } from './constants';
import { K, kindAt, solidAt } from './map';
import { shoulderY } from './weapons';
import type { Bullet, Player, World } from './world';

/** Lowest-time direct arc, accounting for muzzle offset, movement, and the live fuse. */
export function grenadeAim(w: World, me: Player, foe: Player, lead: number): number | null {
  const a = WEAPONS.grenade;
  const speed = a.speed * me.stats.bulletSpeedMul;
  const g = a.gravity * w.map.rules.gravity;
  const x0 = foe.x - me.x, y0 = foe.y - shoulderY(me);
  const vx = foe.vx * lead - me.vx * a.inherit!;
  const vy = foe.vy * lead - me.vy * a.inherit!;
  const x = (t: number) => x0 + vx * t;
  const y = (t: number) => y0 + vy * t - 0.5 * g * t * t;
  const miss = (t: number) => Math.hypot(x(t), y(t)) - (a.muzzle + speed * t);
  if (miss(0) <= 0) return Math.atan2(y0, x0);
  const samples = 80; // not in sources: chosen
  for (let i = 1; i <= samples; i++) {
    let hi = a.life * i / samples;
    if (miss(hi) > 0) continue;
    let lo = a.life * (i - 1) / samples;
    for (let j = 0; j < 10; j++) {
      const t = (lo + hi) / 2;
      if (miss(t) > 0) lo = t; else hi = t;
    }
    return Math.atan2(y(hi), x(hi));
  }
  return null;
}

export function weaponAim(w: World, me: Player, foe: Player, lead: number, error: number): number {
  const a = WEAPONS[me.weapon!];
  const speed = a.speed * me.stats.bulletSpeedMul;
  const g = a.gravity * w.map.rules.gravity;
  const t = Math.hypot(foe.x - me.x, foe.y - me.y) / speed;
  const x = foe.x - me.x + foe.vx * t * lead - me.vx * t * (a.inherit ?? 0);
  const y = foe.y - shoulderY(me) + foe.vy * t * lead * 0.5 - me.vy * t * (a.inherit ?? 0);

  const flight = Math.max(0, Math.abs(x) - a.muzzle) / (speed || GUN.bulletSpeed);
  return Math.atan2(y - 0.5 * g * flight * flight, x) + error;
}

/** Recoil into a wall is fine. A nearby drop to the void or screen edge is not. */
export function safeRecoil(w: World, me: Player, aim: number): boolean {
  if (!me.weapon || WEAPONS[me.weapon].recoil === 0) return true;
  const c = Math.cos(aim), s = Math.sin(aim);
  const k = me.weapon === 'minigun' ? 650 : WEAPONS[me.weapon].recoil;
  // Look ahead to the sustained push for the minigun and include air momentum.
  const dx = -c * 3 * TILE + (me.grounded ? 0 : me.vx * 0.12); // not in sources: chosen
  const dy = -s * k * 0.14 + (me.grounded ? 0 : me.vy * 0.12);
  if (dy < 0 && me.y + dy < 34) return false;
  if (Math.abs(dx) < 6) return true;
  const feet = me.y + me.hh;
  const steps = Math.ceil(Math.abs(dx) / (TILE / 2));
  for (let i = 1; i <= steps; i++) {
    const x = me.x + dx * i / steps;
    const y0 = Math.max(0, feet + Math.min(0, dy) * i / steps);
    if (x < 34 || x > WORLD_W - 34) return false;
    if (solidAt(w.map, x, me.y + dy * i / steps)) return true;
    let floor = false;
    for (let y = y0 + 2; y < Math.min(w.lavaY, feet + TILE * 5); y += TILE) {
      if (solidAt(w.map, x, y) || kindAt(w.map, Math.floor(x / TILE), Math.floor(y / TILE)) === K.SOFT) { floor = true; break; }
    }
    if (!floor) return false;
  }
  return true;
}

export function explosiveThreat(me: Player, b: Bullet): boolean {
  // not in sources: chosen (predict the incoming rocket; leave the resting grenade before it bursts).
  if (b.kind === 'grenade') return b.life < 0.75 && Math.hypot(me.x - b.x, me.y - b.y) < 145;
  if (b.kind !== 'rocket') return false;
  const dx = me.x - b.x, dy = me.y - b.y;
  const t = Math.max(0, Math.min(0.28, (dx * b.vx + dy * b.vy) / Math.max(1, b.vx ** 2 + b.vy ** 2)));
  return Math.hypot(dx - b.vx * t, dy - b.vy * t) < 105 && (b.owner !== me.id || t === 0);
}
