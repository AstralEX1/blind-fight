// Deployable turret: a world object modelled as a Bullet of kind 'turret' (the netcode snapshot copies bullets).
// It stands where it lands and fires ordinary bullets at the rival while it can see them.
// All values: first pass, not in sources: chosen (TURRET in constants.ts).
import { COLS, DT, ITEM, ROWS, TILE, TURRET, WEAPONS, WORLD_H, WORLD_W, baseStats } from './constants';
import { K, kindAt, lineOfSight, solidAt } from './map';
import { bodyAtPoint } from './props';
import { bulletMods } from './weapons';
import { rand, type Bullet, type Player, type SimEvent, type World } from './world';

const solid = (w: World, x: number, y: number) => solidAt(w.map, x, y) || bodyAtPoint(w, x, y) !== null;
/** Turret shots ignore cards: neither their bonuses nor their penalties apply (it is placed equipment). */
const PLAIN = bulletMods(baseStats(), false);
/** A solid tile or a one-way ledge in the turret's column at row r (the same rule as loose gear). */
const supported = (w: World, c: number, r: number) => r >= 0 && r < ROWS && c >= 0 && c < COLS && (w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT);

/** Barrel pivot of a standing turret. */
export function turretHead(b: Bullet): { x: number; y: number } {
  return { x: b.x, y: b.y + TURRET.headY };
}

/** Places the owner's turret in front of their feet. A new turret replaces the old one. */
export function deployTurret(w: World, p: Player): void {
  w.bullets = w.bullets.filter(b => !(b.kind === 'turret' && b.owner === p.id));
  const a = WEAPONS.turret;
  const dir = Math.cos(p.aim) >= 0 ? 1 : -1;
  const y = p.y + p.hh - TURRET.halfH;
  let x = Math.max(TURRET.halfW + 2, Math.min(WORLD_W - TURRET.halfW - 2, p.x + dir * TURRET.ahead));
  // Do not place it inside a wall or a crate: fall back to the owner's own column.
  if (solid(w, x + dir * TURRET.halfW, y) || solid(w, x, y)) x = p.x;
  w.bullets.push({
    id: w.nextBulletId++, owner: p.id, kind: 'turret', weapon: 'turret', x, y, vx: 0, vy: 0,
    gravity: a.gravity, bounces: 0, bounced: false, life: a.life,
    ...PLAIN,
    r: TURRET.halfW, damage: a.damage, knock: a.knock,
    a0: dir > 0 ? 0 : Math.PI, dir, hitT: Infinity, hp: TURRET.hp, landed: false,
  });
}

/** Falls to the floor, turns toward the rival and fires while it has a clear line. Returns false when gone. */
export function stepTurret(w: World, b: Bullet, ev: SimEvent[]): boolean {
  const owner = w.players[b.owner];
  if (b.life <= 0 || !owner.alive || (b.hp ?? 1) <= 0) {
    ev.push({ t: 'turretBreak', owner: b.owner, x: b.x, y: b.y });
    return false;
  }
  // Lava reaches the barrel: the turret is gone (it never fires from under the surface).
  if (b.y + TURRET.headY >= w.lavaY) { ev.push({ t: 'turretBreak', owner: b.owner, x: b.x, y: b.y }); return false; }
  if (b.y > WORLD_H + TURRET.halfH || b.x < -20 || b.x > WORLD_W + 20) return false;
  // Vertical only (stepBullets added gravity to vy). Lands like loose gear: tiles, one-way ledges and bodies.
  const hh = TURRET.halfH, col = Math.floor(b.x / TILE);
  if (b.landed) {
    const under = bodyAtPoint(w, b.x, b.y + hh + 1);
    if (under && Math.abs(under.y - under.hh - (b.y + hh)) < 2.5) { b.y = under.y - under.hh - hh; b.vy = 0; }
    else if (supported(w, col, Math.floor((b.y + hh + 1) / TILE))) b.vy = 0;
    else b.landed = false;
  }
  if (!b.landed) {
    b.vy = Math.min(ITEM.maxFall, b.vy);
    const b0 = b.y + hh, b1 = b0 + b.vy * DT, r = Math.floor(b1 / TILE);
    const top = bodyAtPoint(w, b.x, b1);
    if (b.vy >= 0 && top && b0 <= top.y - top.hh + 2) { b.y = top.y - top.hh - hh; b.landed = true; }
    else if (b.vy >= 0 && supported(w, col, r) && b0 <= r * TILE + 0.01 && b1 >= r * TILE) { b.y = r * TILE - hh; b.landed = true; }
    else if (b.vy < 0 && solid(w, b.x, b.y - hh + b.vy * DT)) b.vy = 0;
    else b.y += b.vy * DT;
    if (b.landed) { b.vy = 0; b.hitT = b.age + TURRET.warm; } // warm-up counts from landing
  }
  if (!b.landed) return true; // never fires in the air

  const foe = w.players[b.owner === 0 ? 1 : 0];
  if (!foe.alive) return true;
  const h = turretHead(b);
  const dx = foe.x - h.x, dy = foe.y - h.y, dist = Math.hypot(dx, dy);
  if (dist > TURRET.range || !lineOfSight(w.map, h.x, h.y, foe.x, foe.y)) return true;
  const a = WEAPONS.turret;
  const lead = dist / a.speed * 0.5;
  const aim = Math.atan2(foe.y + foe.vy * lead * 0.3 - h.y, foe.x + foe.vx * lead - h.x);
  b.a0 = aim;
  b.dir = Math.cos(aim) >= 0 ? 1 : -1;
  if (b.age + 1e-9 < (b.hitT ?? 0)) return true;
  b.hitT = b.age + TURRET.interval;
  const shot = aim + (rand(w, 'shotRngState') * 2 - 1) * TURRET.spread;
  const c = Math.cos(shot), s = Math.sin(shot);
  const mx = h.x + c * 14, my = h.y + s * 14;
  if (solidAt(w.map, mx, my)) return true;
  w.bullets.push({
    id: w.nextBulletId++, owner: b.owner, kind: 'bullet', weapon: 'turret', x: mx, y: my,
    vx: c * a.speed, vy: s * a.speed, gravity: 0, bounces: 0, bounced: false, life: 1.2,
    ...PLAIN,
    damage: b.damage, knock: b.knock,
  });
  ev.push({ t: 'turretShot', owner: b.owner, x: mx, y: my, a: shot });
  return true;
}

/** A rival shot or swing that touches the turret. `hits` = damage in turret hit points. */
export function hurtTurret(t: Bullet, hits: number): void {
  t.hp = Math.max(0, (t.hp ?? TURRET.hp) - hits);
  if (t.hp <= 0) t.life = Math.min(t.life, 0);
}

export function turretTouches(t: Bullet, x: number, y: number, r: number): boolean {
  return Math.abs(t.x - x) <= TURRET.halfW + r && Math.abs(t.y - y) <= TURRET.halfH + r;
}
