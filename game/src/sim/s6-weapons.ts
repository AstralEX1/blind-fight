// S6 weapons (context/10-build/league/weapons-proposal.md): world objects modelled as Bullet kinds.
// The netcode snapshot already copies w.bullets, so these need no new world arrays.
// All timings: first pass, not in sources: chosen. Balance waits for Alex.
import { DT, MOVE, S6, WEAPONS, WORLD_H, WORLD_W, type ProjectileKind, type WeaponId } from './constants';
import { lineOfSight, solidAt } from './map';
import { bodyAtPoint } from './props';
import { shoulderY } from './weapons';
import { bulletMods } from './weapons';
import { capsuleDist, healLeech, kill, type Bullet, type Player, type SimEvent, type World } from './world';
import type { KillCause } from './killfacts';
import { hurtTurret, stepTurret, turretTouches } from './turret';

const S6_KINDS = new Set<ProjectileKind>(['pouch', 'cloud', 'storm', 'flail', 'minion', 'turret']);
export function isS6Kind(k: ProjectileKind): boolean { return S6_KINDS.has(k); }

const reach = (p: Player, extra: number) => MOVE.hw * p.stats.bodyScale + extra;
const foeOf = (w: World, owner: 0 | 1) => w.players[owner === 0 ? 1 : 0];

/** Any hit wastes a Mender's Charm channel (heals have no armour). */
export function breakChannel(p: Player): void {
  if (p.punchT > 0 && p.weapon && WEAPONS[p.weapon].heal) p.punchT = 0;
}

/** The wielder moves slower while their flail whirls. */
export function whirlSlow(w: World, p: Player): number {
  for (const b of w.bullets) if (b.kind === 'flail' && b.owner === p.id) return S6.flailMoveMul;
  return 1;
}

/** Damage from an S6 world object (cloud burn uses the existing burn path instead). */
function strike(w: World, p: Player, owner: 0 | 1, dmg: number, kx: number, ky: number, x: number, y: number, cause: KillCause, ev: SimEvent[]): void {
  p.hp -= dmg;
  if (owner !== p.id) p.sinceFoeHit = 0;
  healLeech(w, owner, p.id, dmg);
  p.vx += kx * p.stats.knockTakenMul;
  p.vy += ky * p.stats.knockTakenMul;
  if (ky < 0) p.grounded = false;
  breakChannel(p);
  const n = Math.hypot(kx, ky) || 1;
  ev.push({ t: 'hit', p: p.id, by: owner, x, y, vx: kx / n, vy: ky / n, dmg });
  if (p.hp <= 0) kill(w, p, owner, kx + p.vx * 0.3, ky - 300, ev, { cause });
}

function base(w: World, p: Player, kind: ProjectileKind, weapon: WeaponId, x: number, y: number, life: number): Bullet {
  const a = WEAPONS[weapon];
  return {
    id: w.nextBulletId++, owner: p.id, kind, weapon, x, y, vx: 0, vy: 0, gravity: 0, bounces: 0, bounced: false, life,
    ...bulletMods(p.stats, false),
    damage: a.damage * p.stats.damageMul, knock: a.knock * p.stats.knockMul,
  };
}

/** Floor point for a Storm Staff column: along the aim up to S6.stormReach, then straight down. */
export function stormPoint(w: World, p: Player, aim: number): { x: number; y: number } {
  const c = Math.cos(aim), s = Math.sin(aim);
  const y0 = shoulderY(p);
  let x = p.x, y = y0;
  for (let d = 4; d <= S6.stormReach; d += 4) {
    const nx = p.x + c * d, ny = y0 + s * d;
    if (nx < 4 || nx > WORLD_W - 4 || solidAt(w.map, nx, ny)) break;
    x = nx; y = ny;
  }
  while (y < WORLD_H && !solidAt(w.map, x, y + 1)) y += 1;
  return { x, y: Math.min(y, WORLD_H) };
}

/** Flail, Storm Staff and Summoner Staff casts (the Venom pouch is an ordinary fired projectile). */
export function spawnS6(w: World, p: Player, weapon: WeaponId, aim: number): void {
  const a = WEAPONS[weapon];
  if (a.projectile === 'flail') {
    w.bullets = w.bullets.filter(b => !(b.kind === 'flail' && b.owner === p.id));
    const dir = Math.cos(aim) >= 0 ? 1 : -1;
    const b = base(w, p, 'flail', weapon, p.x, shoulderY(p), a.life);
    b.a0 = aim; b.dir = dir; b.r = S6.flailBall; b.hitT = 0;
    b.x = p.x + Math.cos(aim) * S6.flailR; b.y = shoulderY(p) + Math.sin(aim) * S6.flailR * 0.75;
    w.bullets.push(b);
  } else if (a.projectile === 'storm') {
    // One live column per owner: a new cast replaces the old one.
    w.bullets = w.bullets.filter(b => !(b.kind === 'storm' && b.owner === p.id));
    const q = stormPoint(w, p, aim);
    const b = base(w, p, 'storm', weapon, q.x, q.y, a.life);
    b.r = S6.stormHalfW;
    w.bullets.push(b);
  } else if (a.projectile === 'minion') {
    // At most two minions per owner: the new pair replaces the old one.
    w.bullets = w.bullets.filter(b => !(b.kind === 'minion' && b.owner === p.id));
    const foe = foeOf(w, p.id);
    const toward = Math.sign(foe.x - p.x) || (p.id === 0 ? 1 : -1);
    const feet = p.y + p.hh - S6.minionHalfH;
    for (let i = 0; i < 2; i++) {
      let x = p.x - toward * S6.minionGap * i;
      if (solidAt(w.map, x, feet)) x = p.x;
      const b = base(w, p, 'minion', weapon, x, feet, a.life);
      b.gravity = a.gravity; b.r = S6.minionHalfW; b.hitT = 0;
      w.bullets.push(b);
    }
  }
}

/** Advances one S6 object. Returns false when it is gone. Life and age were already advanced. */
export function stepS6(w: World, b: Bullet, ev: SimEvent[]): boolean {
  switch (b.kind) {
    case 'pouch': return stepPouch(w, b, ev);
    case 'cloud': return stepCloud(w, b);
    case 'storm': return stepStorm(w, b, ev);
    case 'flail': return stepFlail(w, b, ev);
    case 'minion': return stepMinion(w, b, ev);
    case 'turret': return stepTurret(w, b, ev);
    default: return true;
  }
}

/** The pouch turns into a lingering poison cloud where it stops. */
function burst(b: Bullet): void {
  b.kind = 'cloud';
  b.vx = b.vy = 0;
  b.gravity = 0;
  b.age = 0;
  b.life = S6.cloudLife;
  b.r = S6.cloudR;
}

function stepPouch(w: World, b: Bullet, ev: SimEvent[]): boolean {
  if (b.life <= 0) { burst(b); return true; }
  const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 6));
  for (let i = 0; i < n; i++) {
    const nx = b.x + b.vx * DT / n, ny = b.y + b.vy * DT / n;
    if (nx < -40 || nx > WORLD_W + 40 || ny > WORLD_H + 40) return false;
    if (solidAt(w.map, nx, ny) || bodyAtPoint(w, nx, ny)) { burst(b); return true; }
    b.x = nx; b.y = ny;
    for (const p of w.players) {
      if (!p.alive || (p.id === b.owner && !b.bounced)) continue;
      if (capsuleDist(p, b.x, b.y) > reach(p, S6.pouchR)) continue;
      // A block stops the splash on the body, not the gas.
      if (p.blockT <= 0) {
        const sp = Math.hypot(b.vx, b.vy) || 1;
        strike(w, p, b.owner, b.damage, b.vx / sp * b.knock, -80, b.x, b.y, 'gun', ev);
      } else ev.push({ t: 'blocked', p: p.id, x: b.x, y: b.y });
      burst(b);
      return true;
    }
  }
  return true;
}

/** Poison cloud: rivals inside keep burning (existing burn effect), the owner is immune. */
function stepCloud(w: World, b: Bullet): boolean {
  if (b.life <= 0) return false;
  for (const p of w.players) {
    if (!p.alive || p.id === b.owner) continue;
    if (capsuleDist(p, b.x, b.y) > reach(p, b.r)) continue;
    p.burnDps = p.burnT > 0 ? Math.max(p.burnDps, S6.cloudBurnDps) : S6.cloudBurnDps;
    p.burnT = Math.max(p.burnT, S6.cloudBurnHold);
    p.burnBy = b.owner;
    p.sinceFoeHit = 0;
  }
  return true;
}

export function stormActive(b: Bullet): boolean { return b.kind === 'storm' && b.age + 1e-9 >= S6.stormWarn; }
function inColumn(b: Bullet, x: number, y: number, pad: number): boolean {
  return Math.abs(x - b.x) <= S6.stormHalfW + pad && y <= b.y + pad && y >= b.y - S6.stormH - pad;
}

function stepStorm(w: World, b: Bullet, ev: SimEvent[]): boolean {
  if (b.life <= 0) return false;
  if (!stormActive(b)) return true;
  const t = b.age - S6.stormWarn, t0 = t - DT;
  const tick = t0 < -1e-9 || Math.floor(t / S6.stormTick + 1e-6) !== Math.floor(t0 / S6.stormTick + 1e-6);
  if (!tick) return true;
  const foe = foeOf(w, b.owner);
  if (!foe.alive || foe.blockT > 0) return true;
  // Capsule against the column: horizontal overlap and vertical overlap of the body.
  if (Math.abs(foe.x - b.x) > S6.stormHalfW + MOVE.hw * foe.stats.bodyScale) return true;
  if (foe.y + foe.hh < b.y - S6.stormH || foe.y - foe.hh > b.y) return true;
  foe.slowT = S6.stormSlowTime;
  foe.slowMul = S6.stormSlow;
  const away = Math.sign(foe.x - b.x) || (b.owner === 0 ? 1 : -1);
  strike(w, foe, b.owner, b.damage, away * b.knock, -60, b.x, foe.y, 'gun', ev);
  return true;
}

function stepFlail(w: World, b: Bullet, ev: SimEvent[]): boolean {
  const owner = w.players[b.owner];
  if (b.life <= 0 || !owner.alive) return false;
  const a = (b.a0 ?? 0) + (b.dir ?? 1) * S6.flailSpin * b.age;
  b.vx = b.vy = 0;
  b.x = owner.x + Math.cos(a) * S6.flailR;
  b.y = shoulderY(owner) + Math.sin(a) * S6.flailR * 0.75;
  slayMinions(w, b.owner, b.x, b.y, b.r, ev);
  const foe = foeOf(w, b.owner);
  if (!foe.alive || (b.hitT ?? 0) > b.age + 1e-9) return true;
  if (capsuleDist(foe, b.x, b.y) > reach(foe, b.r)) return true;
  b.hitT = b.age + S6.flailHitGap;
  if (foe.blockT > 0) { ev.push({ t: 'blocked', p: foe.id, x: b.x, y: b.y }); return true; }
  const dx = foe.x - owner.x, dy = foe.y - owner.y, d = Math.hypot(dx, dy) || 1;
  strike(w, foe, b.owner, b.damage, dx / d * b.knock, Math.min(0, dy / d * b.knock) - 200, b.x, b.y, 'melee', ev);
  return true;
}

function minionSolid(w: World, x: number, y: number): boolean {
  return solidAt(w.map, x, y) || bodyAtPoint(w, x, y) !== null;
}

function stepMinion(w: World, b: Bullet, ev: SimEvent[]): boolean {
  const gone = () => { ev.push({ t: 'decoyHit', owner: b.owner, by: b.owner, x: b.x, y: b.y }); return false; };
  if (b.life <= 0 || !w.players[b.owner].alive) return gone();
  if (b.y > Math.min(WORLD_H, w.lavaY) || b.x < -20 || b.x > WORLD_W + 20) return false;
  const foe = foeOf(w, b.owner);
  const hw = S6.minionHalfW, hh = S6.minionHalfH;
  const grounded = minionSolid(w, b.x - hw + 1, b.y + hh + 1) || minionSolid(w, b.x + hw - 1, b.y + hh + 1);
  const paused = (b.hitT ?? 0) > b.age + 1e-9;
  const dx = foe.x - b.x;
  const speed = WEAPONS.summoner.speed;
  b.vx = paused || !foe.alive || Math.abs(dx) < 6 ? 0 : Math.sign(dx) * speed;
  // Horizontal: stop at a wall and hop over a one-tile step.
  if (b.vx !== 0) {
    const nx = b.x + b.vx * DT, edge = nx + Math.sign(b.vx) * hw;
    if (minionSolid(w, edge, b.y - hh + 2) || minionSolid(w, edge, b.y + hh - 2)) {
      if (grounded) b.vy = -S6.minionHop;
    } else b.x = nx;
  }
  // Vertical (gravity was applied by stepBullets).
  const ny = b.y + b.vy * DT;
  if (b.vy > 0 && (minionSolid(w, b.x - hw + 1, ny + hh) || minionSolid(w, b.x + hw - 1, ny + hh))) {
    b.vy = 0;
  } else if (b.vy < 0 && (minionSolid(w, b.x - hw + 1, ny - hh) || minionSolid(w, b.x + hw - 1, ny - hh))) {
    b.vy = 0;
  } else b.y = ny;
  if (!foe.alive || paused) return true;
  if (capsuleDist(foe, b.x, b.y) > reach(foe, hw)) return true;
  if (foe.blockT > 0) {
    ev.push({ t: 'blocked', p: foe.id, x: b.x, y: b.y });
    return gone();
  }
  b.hitT = b.age + S6.minionPause;
  strike(w, foe, b.owner, b.damage, Math.sign(dx || 1) * b.knock, -160, b.x, b.y, 'gun', ev);
  return true;
}

/** A melee swing or a flail ball destroys rival minions and turrets it touches. */
export function slayMinions(w: World, by: 0 | 1, x: number, y: number, r: number, ev: SimEvent[]): void {
  for (const m of w.bullets) {
    if (m.kind === 'turret' && m.owner !== by && m.life > 0 && (m.hp ?? 1) > 0 && turretTouches(m, x, y, r)
      && lineOfSight(w.map, w.players[by].x, w.players[by].y, m.x, m.y)) { // no breaking it through a wall
      hurtTurret(m, Infinity);
      ev.push({ t: 'turretHit', owner: m.owner, by, x: m.x, y: m.y });
      continue;
    }
    if (m.kind !== 'minion' || m.owner === by || m.life <= 0) continue;
    if (Math.abs(m.x - x) > S6.minionHalfW + r || Math.abs(m.y - y) > S6.minionHalfH + r) continue;
    m.life = -1;
    ev.push({ t: 'decoyHit', owner: m.owner, by, x: m.x, y: m.y });
  }
}

/** Ordinary shots: a rival's active storm column eats them, a rival minion trades with them, a rival turret takes a hit. */
export function s6Intercepts(w: World, b: Bullet, ev: SimEvent[]): boolean {
  for (const o of w.bullets) {
    if (o.owner === b.owner || o === b) continue;
    if (o.kind === 'turret' && o.life > 0 && (o.hp ?? 1) > 0 && turretTouches(o, b.x, b.y, b.r)) {
      hurtTurret(o, 1);
      ev.push({ t: 'turretHit', owner: o.owner, by: b.owner, x: b.x, y: b.y });
      return true;
    }
    if (stormActive(o) && o.life > 0 && inColumn(o, b.x, b.y, b.r)) {
      ev.push({ t: 'impact', x: b.x, y: b.y, nx: 0, ny: -1, owner: b.owner });
      return true;
    }
    if (o.kind === 'minion' && o.life > 0 && Math.abs(o.x - b.x) <= S6.minionHalfW + b.r && Math.abs(o.y - b.y) <= S6.minionHalfH + b.r) {
      o.life = -1;
      ev.push({ t: 'decoyHit', owner: o.owner, by: b.owner, x: o.x, y: o.y });
      return true;
    }
  }
  return false;
}
