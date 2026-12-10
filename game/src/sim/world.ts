import { BLOCK, DT, GUN, MOVE, Stats, WORLD_H, WORLD_W, baseStats } from './constants';
import { MapData, solidAt } from './map';

export interface PlayerInput {
  /** -1..1 horizontal move */
  mx: number;
  jumpHeld: boolean;
  jumpPressed: boolean;
  /** aim angle in radians */
  aim: number;
  fire: boolean;
  /** ROUNDS block (shield): destroys bullets for a short window, then a cooldown. */
  block: boolean;
}

export const IDLE_INPUT: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: 0, fire: false, block: false };

export interface Player {
  id: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  stats: Stats;
  grounded: boolean;
  wallDir: -1 | 0 | 1;
  coyote: number;
  buffer: number;
  airJumpsLeft: number;
  prevJumpHeld: boolean;
  aim: number;
  ammo: number;
  reloadT: number;
  cooldown: number;
  sinceShot: number;
  wallLockT: number;
  blockT: number;
  blockCd: number;
  alive: boolean;
}

export interface Bullet {
  id: number;
  owner: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
  bounced: boolean;
  life: number;
  damage: number;
  knock: number;
}

export type SimEvent =
  | { t: 'shot'; p: 0 | 1; x: number; y: number; a: number }
  | { t: 'hit'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number; dmg: number }
  | { t: 'bounce'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'impact'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'jump'; p: 0 | 1; x: number; y: number; kind: 'ground' | 'air' | 'wall' }
  | { t: 'land'; p: 0 | 1; x: number; y: number; speed: number }
  | { t: 'death'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number }
  | { t: 'reload'; p: 0 | 1 }
  | { t: 'block'; p: 0 | 1; x: number; y: number }
  | { t: 'blocked'; p: 0 | 1; x: number; y: number }
  | { t: 'empty'; p: 0 | 1 };

export interface World {
  map: MapData;
  players: [Player, Player];
  bullets: Bullet[];
  nextBulletId: number;
  time: number;
}

export function makePlayer(id: 0 | 1, x: number, y: number, stats: Stats = baseStats()): Player {
  return {
    id, x, y, vx: 0, vy: 0,
    hp: stats.maxHp, stats,
    grounded: false, wallDir: 0, coyote: 0, buffer: 0,
    airJumpsLeft: stats.airJumps, prevJumpHeld: false,
    aim: id === 0 ? 0 : Math.PI,
    ammo: stats.ammo, reloadT: 0, cooldown: 0, sinceShot: 99,
    wallLockT: 0, blockT: 0, blockCd: 0,
    alive: true,
  };
}

export function makeWorld(map: MapData, stats: [Stats, Stats]): World {
  return {
    map,
    players: [
      makePlayer(0, map.spawns[0].x, map.spawns[0].y, stats[0]),
      makePlayer(1, map.spawns[1].x, map.spawns[1].y, stats[1]),
    ],
    bullets: [],
    nextBulletId: 1,
    time: 0,
  };
}

const R = MOVE.radius;

function overlapsSolid(map: MapData, x: number, y: number): boolean {
  const e = 0.01;
  return (
    solidAt(map, x - R + e, y - R + e) ||
    solidAt(map, x + R - e, y - R + e) ||
    solidAt(map, x - R + e, y + R - e) ||
    solidAt(map, x + R - e, y + R - e) ||
    solidAt(map, x, y + R - e) ||
    solidAt(map, x, y - R + e)
  );
}

/** Moves along one axis in small steps and stops at the first solid contact. */
function moveAxis(map: MapData, p: Player, dx: number, dy: number): boolean {
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist === 0) return false;
  const steps = Math.max(1, Math.ceil(dist / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (overlapsSolid(map, p.x + sx, p.y + sy)) {
      // Slide to contact with 1 px resolution.
      for (let k = 0; k < 4; k++) {
        const fx = Math.sign(sx);
        const fy = Math.sign(sy);
        if (overlapsSolid(map, p.x + fx, p.y + fy)) break;
        p.x += fx;
        p.y += fy;
      }
      return true;
    }
    p.x += sx;
    p.y += sy;
  }
  return false;
}

function stepPlayer(w: World, p: Player, inp: PlayerInput, ev: SimEvent[]): void {
  if (!p.alive) return;
  const s = p.stats;
  const map = w.map;

  // Timers
  p.cooldown = Math.max(0, p.cooldown - DT);
  p.sinceShot += DT;
  p.coyote = p.grounded ? MOVE.coyote : Math.max(0, p.coyote - DT);
  p.buffer = inp.jumpPressed ? MOVE.buffer : Math.max(0, p.buffer - DT);
  p.aim = inp.aim;
  p.wallLockT = Math.max(0, p.wallLockT - DT);
  p.blockT = Math.max(0, p.blockT - DT);
  p.blockCd = Math.max(0, p.blockCd - DT);
  if (inp.block && p.blockCd <= 0) {
    p.blockT = BLOCK.duration;
    p.blockCd = BLOCK.cooldown;
    ev.push({ t: 'block', p: p.id, x: p.x, y: p.y });
  }

  // Horizontal
  const target = Math.max(-1, Math.min(1, inp.mx)) * MOVE.run * s.speedMul;
  const acc = p.grounded ? MOVE.accGround : MOVE.accAir;
  if (p.wallLockT > 0) {
    // Right after a wall jump the input is ignored briefly (Celeste WallJumpForceTime).
  } else if (Math.abs(inp.mx) > 0.05) {
    const d = target - p.vx;
    p.vx += Math.sign(d) * Math.min(Math.abs(d), acc * DT);
  } else if (p.grounded) {
    p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), MOVE.friction * DT);
  } else {
    p.vx *= 0.995;
  }

  // Wall contact (airborne only)
  p.wallDir = 0;
  if (!p.grounded) {
    if (overlapsSolid(map, p.x - 2, p.y)) p.wallDir = -1;
    else if (overlapsSolid(map, p.x + 2, p.y)) p.wallDir = 1;
  }

  // Jumps: ground (with coyote time), wall, air
  if (p.buffer > 0) {
    if (p.coyote > 0) {
      p.vy = -MOVE.jump;
      p.coyote = 0;
      p.buffer = 0;
      p.grounded = false;
      ev.push({ t: 'jump', p: p.id, x: p.x, y: p.y + R, kind: 'ground' });
    } else if (p.wallDir !== 0) {
      p.vy = -MOVE.wallJumpY;
      p.vx = -p.wallDir * MOVE.wallJumpX;
      p.wallLockT = MOVE.wallLock;
      p.buffer = 0;
      ev.push({ t: 'jump', p: p.id, x: p.x + p.wallDir * R, y: p.y, kind: 'wall' });
    } else if (p.airJumpsLeft > 0 && inp.jumpPressed) {
      p.vy = -MOVE.airJump;
      p.airJumpsLeft--;
      p.buffer = 0;
      ev.push({ t: 'jump', p: p.id, x: p.x, y: p.y + R, kind: 'air' });
    }
  }
  // Variable jump height: releasing the button cuts the rise.
  if (p.prevJumpHeld && !inp.jumpHeld && p.vy < 0) p.vy *= MOVE.jumpCut;
  p.prevJumpHeld = inp.jumpHeld;

  // Gravity and wall slide
  p.vy += MOVE.gravity * (p.vy > 0 ? MOVE.fallMul : 1) * DT;
  const pushingWall = p.wallDir !== 0 && Math.sign(inp.mx) === p.wallDir;
  if (pushingWall && p.vy > MOVE.wallSlide) p.vy = MOVE.wallSlide;
  if (p.vy > MOVE.maxFall) p.vy = MOVE.maxFall;

  // Integrate with collision
  const fallSpeed = p.vy;
  if (moveAxis(map, p, p.vx * DT, 0)) p.vx = 0;
  const wasGrounded = p.grounded;
  if (moveAxis(map, p, 0, p.vy * DT)) {
    if (p.vy > 0) {
      p.grounded = true;
      p.airJumpsLeft = s.airJumps;
      if (!wasGrounded) ev.push({ t: 'land', p: p.id, x: p.x, y: p.y + R, speed: fallSpeed });
    }
    p.vy = 0;
  } else {
    p.grounded = overlapsSolid(map, p.x, p.y + 1);
    if (p.grounded && !wasGrounded) p.airJumpsLeft = s.airJumps;
  }

  // Fell out of the world (open gaps): instant death below the map.
  if (p.y > WORLD_H + 80) {
    p.hp = 0;
    p.alive = false;
    ev.push({ t: 'death', p: p.id, by: p.id === 0 ? 1 : 0, x: p.x, y: WORLD_H, vx: 0, vy: -600 });
    return;
  }
  if (p.y < -400) p.y = -400;
  p.x = Math.max(R, Math.min(WORLD_W - R, p.x));

  // Reload
  if (p.reloadT > 0) {
    p.reloadT -= DT;
    if (p.reloadT <= 0) {
      p.ammo = s.ammo;
      ev.push({ t: 'reload', p: p.id });
    }
  } else if (p.ammo < s.ammo && p.sinceShot > GUN.idleReload * s.reloadMul) {
    p.ammo = s.ammo;
    ev.push({ t: 'reload', p: p.id });
  }

  // Fire
  if (inp.fire && p.cooldown <= 0) {
    if (p.ammo > 0 && p.reloadT <= 0) {
      fire(w, p, ev);
    } else if (p.sinceShot > 0.25) {
      ev.push({ t: 'empty', p: p.id });
      p.sinceShot = 0;
      p.cooldown = 0.25;
    }
  }
}

function fire(w: World, p: Player, ev: SimEvent[]): void {
  const s = p.stats;
  const cx = Math.cos(p.aim);
  const cy = Math.sin(p.aim);
  let mx = p.x + cx * GUN.muzzle;
  let my = p.y + cy * GUN.muzzle;
  if (solidAt(w.map, mx, my)) {
    mx = p.x;
    my = p.y;
  }
  const speed = GUN.bulletSpeed * s.bulletSpeedMul;
  w.bullets.push({
    id: w.nextBulletId++,
    owner: p.id,
    x: mx, y: my,
    vx: cx * speed, vy: cy * speed,
    bounces: s.bounces,
    bounced: false,
    life: GUN.life,
    damage: GUN.damage * s.damageMul,
    knock: GUN.knock * s.knockMul,
  });
  p.ammo--;
  p.cooldown = GUN.cooldown;
  p.sinceShot = 0;
  if (p.ammo <= 0) p.reloadT = GUN.reload * s.reloadMul;
  // Recoil: a small push against the aim direction, stronger in the air.
  const k = p.grounded ? GUN.recoilAir * 0.35 : GUN.recoilAir;
  p.vx -= cx * k;
  if (!p.grounded) p.vy -= cy * k * 0.6;
  ev.push({ t: 'shot', p: p.id, x: mx, y: my, a: p.aim });
}

function stepBullets(w: World, ev: SimEvent[]): void {
  const map = w.map;
  const keep: Bullet[] = [];
  for (const b of w.bullets) {
    b.life -= DT;
    b.vy += GUN.bulletGravity * DT;
    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil((speed * DT) / 6));
    let dead = b.life <= 0;
    for (let i = 0; i < steps && !dead; i++) {
      const nx = b.x + (b.vx * DT) / steps;
      const ny = b.y + (b.vy * DT) / steps;
      if (solidAt(map, nx, ny)) {
        // Which axis did we cross?
        const hitX = solidAt(map, nx, b.y);
        const hitY = solidAt(map, b.x, ny);
        let nX = 0;
        let nY = 0;
        if (hitX) nX = -Math.sign(b.vx);
        if (hitY) nY = -Math.sign(b.vy);
        if (!hitX && !hitY) {
          nX = -Math.sign(b.vx);
          nY = -Math.sign(b.vy);
        }
        if (b.bounces > 0) {
          if (nX !== 0) b.vx = -b.vx * 0.92;
          if (nY !== 0) b.vy = -b.vy * 0.92;
          b.bounces--;
          b.bounced = true;
          ev.push({ t: 'bounce', x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
        } else {
          ev.push({ t: 'impact', x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
          dead = true;
        }
        continue;
      }
      b.x = nx;
      b.y = ny;
      // Player hits. Own bullets hurt only after a bounce (ROUNDS rule).
      for (const p of w.players) {
        if (!p.alive) continue;
        if (p.id === b.owner && !b.bounced) continue;
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        if (dx * dx + dy * dy <= (R + GUN.bulletR) ** 2) {
          if (p.blockT > 0) {
            ev.push({ t: 'blocked', p: p.id, x: b.x, y: b.y });
            dead = true;
            break;
          }
          hitPlayer(w, p, b, ev);
          dead = true;
          break;
        }
      }
    }
    if (b.x < -100 || b.x > WORLD_W + 100 || b.y > WORLD_H + 100 || b.y < -800) dead = true;
    if (!dead) keep.push(b);
  }
  w.bullets = keep;
}

function hitPlayer(w: World, p: Player, b: Bullet, ev: SimEvent[]): void {
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const dirX = b.vx / sp;
  const dirY = b.vy / sp;
  p.hp -= b.damage;
  p.vx += dirX * b.knock;
  p.vy += dirY * b.knock * 0.6 - 140;
  p.grounded = false;
  ev.push({ t: 'hit', p: p.id, by: b.owner, x: b.x, y: b.y, vx: dirX, vy: dirY, dmg: b.damage });
  if (p.hp <= 0) {
    p.hp = 0;
    p.alive = false;
    ev.push({ t: 'death', p: p.id, by: b.owner, x: p.x, y: p.y, vx: dirX * 900 + p.vx * 0.3, vy: dirY * 900 - 300 });
  }
  void w;
}

/** Advances the world by one fixed step (DT) and returns the events of that step. */
export function step(w: World, inputs: [PlayerInput, PlayerInput]): SimEvent[] {
  const ev: SimEvent[] = [];
  stepPlayer(w, w.players[0], inputs[0], ev);
  stepPlayer(w, w.players[1], inputs[1], ev);
  stepBullets(w, ev);
  w.time += DT;
  return ev;
}
