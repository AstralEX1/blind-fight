import { DT, GUN, MOVE, WEAPONS, isMeleeWeapon, type WeaponId } from './constants';
import { lineOfSight, solidAt } from './map';
import { blastAt, bodyAtPoint } from './props';
import { activeStarter, equipStarter, reloadDuration } from './starters';
import { capsuleDist, rand, type Bullet, type Player, type SimEvent, type World } from './world';
import type { Stats } from './constants';
import { isS6Kind, spawnS6 } from './s6-weapons';
import { deployTurret } from './turret';

const featured = new Map<string, WeaponId>([
  ['Bookends','shotgun'], ['Footprints','chainsaw'], ['Turnstile','uzi'],
  ['High Five','hammer'], ['Trapdoor Derby','swordShield'],
]);
export function firstDrop(name: string): WeaponId { return featured.get(name) ?? 'pistol'; }

const kinds = Object.keys(WEAPONS) as WeaponId[];
const melee = kinds.filter(isMeleeWeapon);
const ranged = kinds.filter(k => !isMeleeWeapon(k));
const total = (list: readonly WeaponId[]) => list.reduce((sum, k) => sum + WEAPONS[k].weight, 0);
const meleeWeight = total(melee), rangedWeight = total(ranged);
/** Chance of one weapon in a standard drop: half the drops are melee, half ranged; weights split each half. */
export function dropChance(k: WeaponId): number {
  return 0.5 * WEAPONS[k].weight / (isMeleeWeapon(k) ? meleeWeight : rangedWeight);
}
/** One draw from the world RNG (the stream position stays the same as before the class split). */
export function rollWeapon(w: World): WeaponId {
  const r = rand(w);
  const list = r < 0.5 ? melee : ranged;
  let left = (r < 0.5 ? r * 2 : (r - 0.5) * 2) * total(list);
  for (const k of list) if ((left -= WEAPONS[k].weight) < 0) return k;
  return list[list.length - 1];
}

export function shoulderY(p: Player): number { return p.y + GUN.shoulderY * p.hh / MOVE.hh; }

export function fireWeapon(w: World, p: Player, weapon: WeaponId, ev: SimEvent[], shotAim = p.aim): void {
  const a = WEAPONS[weapon];
  if (!a.projectile) return;
  if (a.projectile === 'turret') {
    // Deploy: the turret is placed at the feet (a new one replaces the old). Nothing is thrown when empty.
    deployTurret(w, p);
    p.ammo--;
    p.cooldown = a.cooldown;
    p.sinceShot = 0;
    ev.push({ t: 'shot', p: p.id, weapon, x: p.x, y: shoulderY(p), a: shotAim, recoil: 0 });
    if (p.ammo === 0) { p.weapon = null; p.spinT = 0; equipStarter(p); }
    return;
  }
  if (a.projectile === 'flail' || a.projectile === 'storm' || a.projectile === 'minion') {
    // S6 casts: one world object (or a pair of minions), no recoil, no extra-shot fan.
    spawnS6(w, p, weapon, shotAim);
    p.ammo--;
    p.cooldown = a.cooldown;
    p.sinceShot = 0;
    ev.push({ t: 'shot', p: p.id, weapon, x: p.x, y: shoulderY(p), a: shotAim, recoil: 0 });
    if (p.ammo === 0) tossWeapon(w, p, weapon, ev);
    return;
  }
  const starter = p.weapon === weapon ? activeStarter(p) : undefined;
  const c = Math.cos(shotAim), s = Math.sin(shotAim), y = shoulderY(p);
  const recoilC = Math.cos(p.aim), recoilS = Math.sin(p.aim);
  let mx = p.x + c * a.muzzle, my = y + s * a.muzzle;
  if (!lineOfSight(w.map, p.x, y, mx, my) || solidAt(w.map, mx, my)) { mx = p.x; my = y; }
  // Never skip a point-blank target or cover between the shoulder and the muzzle.
  const foe = w.players[1 - p.id];
  for (let d = 0; d <= a.muzzle; d += GUN.bulletR) {
    const x = p.x + c * d, py = y + s * d;
    if (bodyAtPoint(w, x, py) || (foe.alive && capsuleDist(foe, x, py) <= MOVE.hw + GUN.bulletR)) {
      mx = p.x; my = y; break;
    }
  }
  const speed = a.speed * p.stats.bulletSpeedMul;
  const base = a.pellets ?? 1;
  const count = base + p.stats.extraShots;
  // Extra shots widen the fan by spreadDeg in total.
  const fan = (a.spread ?? 0) + (p.stats.extraShots > 0 ? (p.stats.spreadDeg * Math.PI) / 360 : 0);
  const shotId = w.nextBulletId;
  for (let i = 0; i < count; i++) {
    const spread = fan;
    const off = count > 1 ? (2 * i / (count - 1) - 1) * spread : spread ? (rand(w, 'shotRngState') * 2 - 1) * spread : 0;
    const ang = shotAim + off;
    const b: Bullet = {
      id: w.nextBulletId++, shotId, owner: p.id, kind: a.projectile, weapon, x: mx, y: my,
      vx: Math.cos(ang) * speed + p.vx * (a.inherit ?? 0), vy: Math.sin(ang) * speed + p.vy * (a.inherit ?? 0),
      gravity: a.gravity * p.stats.bulletGravityMul, bounces: p.stats.bounces, bounced: false, life: a.life,
      ...bulletMods(p.stats, a.projectile === 'bullet' || a.projectile === 'pellet'),
      damage: Math.min(weapon === 'sniper' ? 90 : Infinity, (starter?.damage ?? a.damage) * p.stats.damageMul),
      knock: (starter?.knock ?? a.knock) * p.stats.knockMul,
    };
    w.bullets.push(b);
  }
  p.ammo--;
  p.cooldown = starter?.cooldown ?? a.cooldown;
  p.sinceShot = 0;
  // The pistol and its pair reload forever in standard fights; other items are thrown away when empty.
  const handgun = weapon === 'pistol' || weapon === 'akimbo';
  const rechargeable = !!starter || (handgun && !p.stats.starter);
  if (rechargeable && p.ammo === 0) p.reloadT = reloadDuration(p);
  const k = (handgun && p.grounded ? a.recoil * 0.35 : a.recoil) * p.stats.recoilMul;
  if (weapon === 'minigun') {
    const backward = -(p.vx * recoilC + p.vy * recoilS);
    const push = Math.min(k, Math.max(0, 650 - backward));
    p.vx -= recoilC * push;
    // Cap the thrust added by the weapon, not jumps or external knockback.
    const ceilingSpeed = Math.max(0, p.y - p.hh - 4) * 5; // not in sources: chosen; taper thrust near the ceiling
    const thrustCap = -Math.min(150 * w.map.rules.gravity, ceilingSpeed);
    p.vy -= recoilS > 0 ? Math.min(recoilS * push, Math.max(0, p.vy - thrustCap)) : recoilS * push;
    if (p.vy < 0) p.grounded = false;
  } else {
    p.vx -= recoilC * k;
    if (handgun) {
      if (!p.grounded) p.vy -= recoilS * k * 0.6;
    } else {
      p.vy -= recoilS * k;
      if (p.vy < 0 || (weapon === 'shotgun' && recoilS >= 0)) p.grounded = false;
      if (weapon === 'shotgun' || weapon === 'sniper') p.lockT = Math.max(p.lockT, 0.15);
    }
  }
  ev.push({ t: 'shot', p: p.id, weapon, x: mx, y: my, a: shotAim, recoil: k });
  if (!rechargeable && p.ammo === 0) tossWeapon(w, p, weapon, ev, shotId);
}

/** Per-bullet card effects fixed at the shot. `shaped` = ordinary bullets and pellets (rockets, grenades and thrown guns keep the base shape). */
export function bulletMods(s: Stats, shaped: boolean): Pick<Bullet, 'reflected' | 'r' | 'age' | 'growRate' | 'growCap' | 'burnDps' | 'burnTime' | 'slowMul' | 'slowTime' | 'drill' | 'boomR' | 'boomDmg'> {
  return {
    reflected: false, age: 0,
    r: GUN.bulletR * (shaped ? s.bulletScale : 1),
    growRate: shaped ? s.growRate : 0, growCap: s.growCap,
    burnDps: shaped ? s.burnDps : 0, burnTime: shaped ? s.burnTime : 0,
    slowMul: s.slowMul, slowTime: shaped ? s.slowTime : 0,
    drill: shaped && s.drill,
    boomR: shaped ? s.explodeR : 0, boomDmg: s.explodeDmg,
  };
}

export function tossWeapon(w: World, p: Player, weapon: WeaponId, ev: SimEvent[], shotId?: number): void {
  const a = p.aim, c = Math.cos(a), s = Math.sin(a);
  const x = p.x, y = shoulderY(p);
  // not in sources: chosen (thrown empty weapon is visible and slower than the live shot).
  const speed = 640 * p.stats.bulletSpeedMul;
  w.bullets.push({ id: w.nextBulletId++, shotId, owner: p.id, kind: 'thrown', weapon, x, y,
    vx: c * speed, vy: s * speed - 75, gravity: MOVE.gravity, life: 1.5,
    damage: 10, knock: 420 * p.stats.knockMul, bounces: 0, bounced: false, ...bulletMods(p.stats, false) });
  p.weapon = null;
  p.spinT = 0;
  equipStarter(p);
  ev.push({ t: 'throw', p: p.id, weapon, x, y, a });
}

export function projectileBlast(w: World, b: Bullet, ev: SimEvent[]): void {
  const a = WEAPONS[b.kind === 'grenade' ? 'grenade' : 'rocket'];
  blastAt(w, b.x, b.y, a.blast!, b.owner, ev, b.damage / a.damage, b.knock / a.knock, false, true);
}

/** Grenades bounce until the same fixed timer expires, even when they meet a body. */
export function stepGrenade(w: World, b: Bullet, ev: SimEvent[]): boolean {
  if (b.life <= 1e-9) { projectileBlast(w, b, ev); return false; }
  const count = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 6));
  const dt = DT / count;
  const bounce = WEAPONS.grenade.bounce!;
  const solid = (x: number, y: number) => solidAt(w.map, x, y) || bodyAtPoint(w, x, y) !== null;
  for (let i = 0; i < count; i++) {
    const nx = b.x + b.vx * dt;
    if (solid(nx, b.y)) b.vx *= -bounce;
    else b.x = nx;
    const ny = b.y + b.vy * dt;
    if (solid(b.x, ny)) {
      b.vy *= -bounce;
      b.vx *= 0.85; // not in sources: chosen (floor contact bleeds roll speed)
    } else b.y = ny;
  }
  return true;
}

/** A blade covers a capsule along the swing; test the projectile's next fixed step too. */
export function bladeMeets(w: World, p: Player, b: Bullet, x: number, y: number, cx: number, cy: number): boolean {
  if ((b.owner === p.id && !b.bounced) || b.kind === 'grenade' || b.kind === 'thrown' || isS6Kind(b.kind)) return false;
  const reach = activeStarter(p)?.reach ?? WEAPONS.sword.reach!;
  const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 6));
  for (let i = 0; i <= n; i++) {
    const bx = b.x + b.vx * DT * i / n, by = b.y + b.vy * DT * i / n;
    const along = (bx - x) * cx + (by - y) * cy;
    if (along < 0) continue;
    const d = Math.min(along, reach);
    // not in sources: chosen (width of the blade's sweep).
    if (Math.hypot(bx - x - d * cx, by - y - d * cy) <= 20 && lineOfSight(w.map, x, y, bx, by)) return true;
  }
  return false;
}
