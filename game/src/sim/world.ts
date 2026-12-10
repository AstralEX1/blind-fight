import { BLOCK, DT, EDGE, FxKind, GUN, MOVE, Stats, WORLD_H, WORLD_W, baseStats } from './constants';
import { COLS, ROWS, TILE } from './constants';
import { MapData, solidAt } from './map';
import { KillCause, KillFact, makeKillFact } from './killfacts';

export interface PlayerInput {
  /** -1..1 horizontal move */
  mx: number;
  jumpHeld: boolean;
  jumpPressed: boolean;
  /** aim angle in radians */
  aim: number;
  fire: boolean;
  /** ROUNDS block: reflects bullets back at the shooter for ~0.5 s, then a cooldown. */
  block: boolean;
  /** S / Down: squash the hitbox on the ground, fall faster in the air. */
  crouch: boolean;
}

export const IDLE_INPUT: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: 0, fire: false, block: false, crouch: false };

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
  /** Stored jumps (ROUNDS: one; restored by floor or wall contact). */
  jumpsLeft: number;
  /** Half height of the hitbox (MOVE.radius standing, MOVE.crouchHalf crouched). */
  hh: number;
  crouching: boolean;
  wallRestoreT: number;
  edgeCd: number;
  sinceBlock: number;
  deadAt: number;
  prevJumpHeld: boolean;
  aim: number;
  ammo: number;
  reloadT: number;
  cooldown: number;
  sinceShot: number;
  lockT: number;
  blockT: number;
  blockCd: number;
  alive: boolean;
  /** Burn status (opponent's Burn card): seconds left, damage per second, who set it. */
  burnT: number;
  burnDps: number;
  burnBy: 0 | 1;
  /** Freeze status: seconds left and move speed multiplier. */
  slowT: number;
  slowMul: number;
  /** The 'countered' fx was already sent this fight. */
  counteredFx: boolean;
  /** Phoenix: revives left this fight, and seconds of invulnerability after a revive. */
  revivesLeft: number;
  invulnT: number;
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
  radius: number;
  gravMul: number;
  explodeR: number;
  explodeDmg: number;
  /** Seconds since the shot (Grow card). */
  age: number;
  growRate: number;
  growCap: number;
  burnDps: number;
  burnTime: number;
  slowMul: number;
  slowTime: number;
  /** Fired as the last round of the magazine (kill fact id 9, Last Bullet). */
  lastInMag: boolean;
  drill: boolean;
  bounceDmgMul: number;
}

export type SimEvent =
  | { t: 'shot'; p: 0 | 1; x: number; y: number; a: number; recoil: number }
  | { t: 'hit'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number; dmg: number }
  | { t: 'bounce'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'impact'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'jump'; p: 0 | 1; x: number; y: number; kind: 'ground' | 'air' | 'wall' }
  | { t: 'land'; p: 0 | 1; x: number; y: number; speed: number }
  | { t: 'death'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number }
  | { t: 'reload'; p: 0 | 1 }
  | { t: 'block'; p: 0 | 1; x: number; y: number }
  | { t: 'blocked'; p: 0 | 1; x: number; y: number }
  | { t: 'reflect'; p: 0 | 1; x: number; y: number }
  | { t: 'edge'; p: 0 | 1; side: EdgeSide; x: number; y: number; dmg: number }
  | { t: 'edgeBounce'; p: 0 | 1; side: EdgeSide; x: number; y: number }
  | { t: 'empty'; p: 0 | 1 }
  | { t: 'fx'; p: 0 | 1; kind: FxKind; x: number; y: number };

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom';

export interface World {
  map: MapData;
  players: [Player, Player];
  bullets: Bullet[];
  nextBulletId: number;
  time: number;
  /** Round number stamped on kill facts; the match layer sets it. */
  round: number;
  /** Public kill facts, one per death, in order (see killfacts.ts). */
  killFacts: KillFact[];
}

export function makePlayer(id: 0 | 1, x: number, y: number, stats: Stats = baseStats()): Player {
  return {
    id, x, y, vx: 0, vy: 0,
    hp: stats.maxHp, stats,
    grounded: false, wallDir: 0, coyote: 0, buffer: 0,
    jumpsLeft: 1 + stats.airJumps, hh: MOVE.hh, crouching: false, wallRestoreT: 0, edgeCd: 0, sinceBlock: 99, deadAt: -1, prevJumpHeld: false,
    aim: id === 0 ? 0 : Math.PI,
    ammo: stats.ammo, reloadT: 0, cooldown: 0, sinceShot: 99,
    lockT: 0, blockT: 0, blockCd: 0,
    alive: true,
    burnT: 0, burnDps: 0, burnBy: id === 0 ? 1 : 0, slowT: 0, slowMul: 1, counteredFx: false,
    revivesLeft: stats.revive, invulnT: 0,
  };
}

export function makeWorld(map: MapData, stats: [Stats, Stats]): World {
  return {
    map,
    players: [
      makePlayer(0, map.spawns[0].x, spawnY(map.spawns[0].y), stats[0]),
      makePlayer(1, map.spawns[1].x, spawnY(map.spawns[1].y), stats[1]),
    ],
    bullets: [],
    nextBulletId: 1,
    time: 0,
    round: 0,
    killFacts: [],
  };
}

const HW = MOVE.hw;

/** Spawn markers sit at the centre of a tile; the fighter stands on the bottom edge of that tile. */
function spawnY(tileCenterY: number): number {
  return tileCenterY + TILE / 2 - MOVE.hh;
}

/** Distance from a point to the vertical axis segment of the capsule (the core of the hitbox). */
export function capsuleDist(p: Player, x: number, y: number): number {
  const half = Math.max(0, p.hh - HW);
  const cy = Math.max(p.y - half, Math.min(p.y + half, y));
  return Math.hypot(x - p.x, y - cy);
}

/** Player collision: only the tile grid is solid. The 4 screen edges are not walls (see edge rules). */
/** Box (2*HW wide, 2*hh tall, centred on x,y) against the tile grid. Cells outside the grid are not solid. */
function overlapsSolid(map: MapData, x: number, y: number, hh: number): boolean {
  const e = 0.01;
  const c0 = Math.floor((x - HW + e) / TILE);
  const c1 = Math.floor((x + HW - e) / TILE);
  const r0 = Math.floor((y - hh + e) / TILE);
  const r1 = Math.floor((y + hh - e) / TILE);
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= ROWS) continue;
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= COLS) continue;
      if (map.solid[r * COLS + c] === 1) return true;
    }
  }
  return false;
}

/** Moves along one axis in small steps and stops at the first solid contact. */
function moveAxis(map: MapData, p: Player, dx: number, dy: number): boolean {
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist === 0) return false;
  const steps = Math.max(1, Math.ceil(dist / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (overlapsSolid(map, p.x + sx, p.y + sy, p.hh)) {
      // Slide to contact with 1 px resolution.
      for (let k = 0; k < 4; k++) {
        const fx = Math.sign(sx);
        const fy = Math.sign(sy);
        if (overlapsSolid(map, p.x + fx, p.y + fy, p.hh)) break;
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

/** Who won a fight: the survivor, or the one who died later when both are dead. */
export function winnerOf(w: World): 0 | 1 {
  const [a, b] = w.players;
  if (a.alive !== b.alive) return a.alive ? 0 : 1;
  return a.deadAt > b.deadAt ? 0 : 1;
}

function kill(w: World, p: Player, by: 0 | 1, vx: number, vy: number, ev: SimEvent[], bullet?: Bullet, cause?: KillCause): void {
  if (p.revivesLeft > 0) {
    // Phoenix: no death, no kill fact.
    p.revivesLeft--;
    p.hp = p.stats.maxHp * p.stats.reviveHp;
    p.invulnT = p.stats.reviveInvuln;
    p.burnT = 0;
    ev.push({ t: 'fx', p: p.id, kind: 'phoenix', x: p.x, y: p.y });
    return;
  }
  p.hp = 0;
  p.alive = false;
  p.deadAt = w.time;
  w.killFacts.push(makeKillFact(w, by, p.id, bullet, cause));
  ev.push({ t: 'death', p: p.id, by, x: p.x, y: p.y, vx, vy });
}

function edgeCheck(w: World, p: Player, ev: SimEvent[]): void {
  if (p.edgeCd > 0) return;
  let side: EdgeSide | null = null;
  if (p.x - HW < 0) side = 'left';
  else if (p.x + HW > WORLD_W) side = 'right';
  else if (p.y + p.hh > WORLD_H) side = 'bottom';
  else if (p.y - p.hh < 0) side = 'top';
  if (!side) return;
  const bounce = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  const table = bounce ? EDGE.bounce : EDGE.push;
  // Put the fighter back inside and launch it.
  if (side === 'left') { p.x = HW; p.vx = table.side; }
  else if (side === 'right') { p.x = WORLD_W - HW; p.vx = -table.side; }
  else if (side === 'bottom') { p.y = WORLD_H - p.hh; p.vy = -table.bottom; }
  else { p.y = p.hh; p.vy = table.top; }
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = bounce ? EDGE.lock : EDGE.lock * 0.5;
  if (bounce) {
    ev.push({ t: 'edgeBounce', p: p.id, side, x: p.x, y: p.y });
    return;
  }
  p.hp -= EDGE.damage;
  ev.push({ t: 'edge', p: p.id, side, x: p.x, y: p.y, dmg: EDGE.damage });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, undefined, 'edge');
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
  p.lockT = Math.max(0, p.lockT - DT);
  p.blockT = Math.max(0, p.blockT - DT);
  p.blockCd = Math.max(0, p.blockCd - DT);
  p.wallRestoreT = Math.max(0, p.wallRestoreT - DT);
  p.edgeCd = Math.max(0, p.edgeCd - DT);
  p.slowT = Math.max(0, p.slowT - DT);
  p.invulnT = Math.max(0, p.invulnT - DT);
  if (p.burnT > 0) {
    p.burnT = Math.max(0, p.burnT - DT);
    dealDamage(w, p, p.burnBy, p.burnDps * DT, p.x, p.y, ev, false);
    if (p.hp <= 0) {
      kill(w, p, p.burnBy, p.vx, p.vy, ev, undefined, 'bullet'); // a burn kill has no bullet: mask 0
      return;
    }
  }
  if (inp.block && p.blockCd <= 0) {
    p.blockT = BLOCK.duration;
    p.blockCd = BLOCK.cooldown;
    ev.push({ t: 'block', p: p.id, x: p.x, y: p.y });
    if (s.shockR > 0) shockwave(w, p, ev);
    if (s.teleport > 0) teleport(w, p, ev);
  }
  p.sinceBlock = p.blockT > 0 ? 0 : p.sinceBlock + DT;

  // Crouch: half-height hitbox on the ground (feet stay put); stand up only if there is room.
  const dh = MOVE.hh - MOVE.crouchHalf;
  if (inp.crouch && p.grounded && !p.crouching) {
    p.crouching = true;
    p.hh = MOVE.crouchHalf;
    p.y += dh;
  } else if (p.crouching && !(inp.crouch && p.grounded)) {
    if (!overlapsSolid(map, p.x, p.y - dh, MOVE.hh)) {
      p.crouching = false;
      p.hh = MOVE.hh;
      p.y -= dh;
    }
  }

  // Horizontal
  const target = Math.max(-1, Math.min(1, inp.mx)) * MOVE.run * s.speedMul * (p.slowT > 0 ? p.slowMul : 1);
  const acc = p.grounded ? MOVE.accGround : MOVE.accAir;
  if (p.lockT > 0) {
    // Right after an edge bounce the input is ignored briefly.
  } else if (Math.abs(inp.mx) > 0.05) {
    const d = target - p.vx;
    p.vx += Math.sign(d) * Math.min(Math.abs(d), acc * DT);
  } else if (p.grounded) {
    p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), MOVE.friction * DT);
  } else {
    p.vx *= 0.995;
  }

  // Wall contact
  p.wallDir = 0;
  if (overlapsSolid(map, p.x - 2, p.y, p.hh)) p.wallDir = -1;
  else if (overlapsSolid(map, p.x + 2, p.y, p.hh)) p.wallDir = 1;

  // One stored jump: floor contact restores it; wall contact restores it after a short delay.
  const maxJumps = 1 + s.airJumps;
  if (p.grounded) p.jumpsLeft = maxJumps;
  else if (p.wallDir !== 0 && p.wallRestoreT <= 0) p.jumpsLeft = maxJumps;

  if (p.buffer > 0 && p.jumpsLeft > 0) {
    if (p.coyote > 0) {
      p.vy = -MOVE.jump;
      p.coyote = 0;
      p.buffer = 0;
      p.grounded = false;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: 'jump', p: p.id, x: p.x, y: p.y + p.hh, kind: 'ground' });
    } else if (p.wallDir !== 0 && inp.jumpPressed) {
      // Wall climb: upward impulse, stays on the wall when holding toward it. Needs a fresh press, so rhythmic taps beat mashing.
      const toward = Math.sign(inp.mx) === p.wallDir;
      p.vy = -MOVE.wallClimb;
      p.vx = toward ? p.wallDir * MOVE.wallStick : -p.wallDir * MOVE.wallPush;
      p.buffer = 0;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: 'jump', p: p.id, x: p.x + p.wallDir * HW, y: p.y, kind: 'wall' });
    } else if (p.wallDir === 0) {
      // The stored jump used in mid-air (walked off a ledge) or an extra jump from a card.
      // Not at a wall: there a buffered press waits for a fresh press (else mashing gets the full jump impulse).
      p.vy = -MOVE.jump;
      p.jumpsLeft--;
      p.buffer = 0;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: 'jump', p: p.id, x: p.x, y: p.y + p.hh, kind: 'air' });
      if (s.airJumps > 0) ev.push({ t: 'fx', p: p.id, kind: 'double_jump', x: p.x, y: p.y + p.hh });
    }
  }
  // Variable jump height: releasing the button cuts the rise (not while climbing a wall).
  if (p.prevJumpHeld && !inp.jumpHeld && p.vy < 0 && p.wallDir === 0) p.vy *= MOVE.jumpCut;
  p.prevJumpHeld = inp.jumpHeld;

  // Gravity, wall stick, air crouch
  const fastFall = !p.grounded && inp.crouch && p.vy > 0;
  p.vy += MOVE.gravity * (p.vy > 0 ? MOVE.fallMul : 1) * (fastFall ? MOVE.crouchFall : 1) * DT;
  const pushingWall = !p.grounded && p.wallDir !== 0 && Math.sign(inp.mx) === p.wallDir;
  if (pushingWall && p.vy > MOVE.wallSlide) p.vy = MOVE.wallSlide;
  const maxFall = fastFall ? MOVE.maxFallCrouch : MOVE.maxFall;
  if (p.vy > maxFall) p.vy = maxFall;

  // Integrate with collision
  const fallSpeed = p.vy;
  if (moveAxis(map, p, p.vx * DT, 0)) p.vx = 0;
  const wasGrounded = p.grounded;
  if (moveAxis(map, p, 0, p.vy * DT)) {
    if (p.vy > 0) {
      p.grounded = true;
      if (!wasGrounded) ev.push({ t: 'land', p: p.id, x: p.x, y: p.y + p.hh, speed: fallSpeed });
    }
    p.vy = 0;
  } else {
    p.grounded = overlapsSolid(map, p.x, p.y + 1, p.hh);
  }

  // Screen edges: damage + push back (or bounce with a block). No instant death.
  edgeCheck(w, p, ev);
  if (!p.alive) return;

  // Reload: only when the magazine is empty.
  if (p.reloadT > 0) {
    p.reloadT -= DT;
    if (p.reloadT <= 0) {
      p.ammo = s.ammo;
      ev.push({ t: 'reload', p: p.id });
    }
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

const SHOT_FX: [string, FxKind][] = [
  ['fireball', 'fireball'], ['seeds', 'seeds'], ['grow', 'grow'],
  ['big_shot', 'big_shot'], ['railgun', 'railgun'], ['buckshot', 'buckshot'], ['spray', 'spray'],
  ['barrage', 'barrage'], ['drill', 'drill'], ['homing', 'homing'],
];

/** Shockwave (block): a foe within shockR px is pushed away. */
function shockwave(w: World, p: Player, ev: SimEvent[]): void {
  const foe = w.players[p.id === 0 ? 1 : 0];
  ev.push({ t: 'fx', p: p.id, kind: 'shockwave', x: p.x, y: p.y });
  if (!foe.alive) return;
  const dx = foe.x - p.x;
  if (Math.hypot(dx, foe.y - p.y) > p.stats.shockR) return;
  foe.vx += (Math.sign(dx) || (p.id === 0 ? 1 : -1)) * p.stats.shockPushX;
  foe.vy -= p.stats.shockPushY;
  foe.grounded = false;
}

/** Teleport (block): jump forward (aim direction, horizontal) until a wall or the screen edge. */
function teleport(w: World, p: Player, ev: SimEvent[]): void {
  const dir = Math.cos(p.aim) >= 0 ? 1 : -1;
  const x0 = p.x;
  for (let d = 8; d <= p.stats.teleport; d += 8) {
    const nx = x0 + dir * d;
    if (nx < HW || nx > WORLD_W - HW || overlapsSolid(w.map, nx, p.y, p.hh)) break;
    p.x = nx;
  }
  if (p.x !== x0) ev.push({ t: 'fx', p: p.id, kind: 'teleport', x: p.x, y: p.y });
}

function fire(w: World, p: Player, ev: SimEvent[]): void {
  const s = p.stats;
  const cx = Math.cos(p.aim);
  const cy = Math.sin(p.aim);
  const sy = p.y + GUN.shoulderY * (p.hh / MOVE.hh); // the drawn shoulder drops when crouching
  let mx = p.x + cx * GUN.muzzle;
  let my = sy + cy * GUN.muzzle;
  if (solidAt(w.map, mx, my)) {
    mx = p.x;
    my = sy;
  }
  const speed = GUN.bulletSpeed * s.bulletSpeedMul;
  const n = Math.max(1, Math.round(s.shots));
  const spread = (s.spreadDeg * Math.PI) / 180;
  const lastInMag = p.ammo === 1;
  for (let i = 0; i < n; i++) {
    const a = n > 1 ? p.aim + (i / (n - 1) - 0.5) * spread : p.aim;
    w.bullets.push({
      id: w.nextBulletId++,
      owner: p.id,
      x: mx, y: my,
      vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
      bounces: s.bounces,
      bounced: false,
      life: GUN.life,
      damage: GUN.damage * s.damageMul,
      knock: GUN.knock * s.knockMul,
      radius: GUN.bulletR * s.bulletScale,
      gravMul: s.bulletGravityMul,
      explodeR: s.explodeR,
      explodeDmg: s.explodeDmg,
      age: 0,
      growRate: s.growRate,
      growCap: s.growCap,
      burnDps: s.burnDps,
      burnTime: s.burnTime,
      slowMul: s.slowMul,
      slowTime: s.slowTime,
      lastInMag,
      drill: s.drill,
      bounceDmgMul: s.bounceDmgMul,
    });
  }
  p.ammo--;
  p.cooldown = GUN.cooldown * s.cooldownMul;
  p.sinceShot = 0;
  if (p.ammo <= 0) p.reloadT = GUN.reload * s.reloadMul;
  // Recoil: a small push against the aim direction, stronger in the air.
  const k = p.grounded ? GUN.recoilAir * 0.35 : GUN.recoilAir;
  p.vx -= cx * k;
  if (!p.grounded) p.vy -= cy * k * 0.6;
  ev.push({ t: 'shot', p: p.id, x: mx, y: my, a: p.aim, recoil: k });
  for (const [card, kind] of SHOT_FX) if (s.cards.includes(card)) ev.push({ t: 'fx', p: p.id, kind, x: mx, y: my });
}

function stepBullets(w: World, ev: SimEvent[]): void {
  const map = w.map;
  const keep: Bullet[] = [];
  for (const b of w.bullets) {
    b.life -= DT;
    b.age += DT;
    b.vy += GUN.bulletGravity * b.gravMul * DT;
    const turn = w.players[b.owner].stats.homing;
    if (turn > 0) {
      // Homing: rotate the velocity toward the foe by at most `turn` rad/s.
      const foe = w.players[b.owner === 0 ? 1 : 0];
      if (foe.alive) {
        const sp = Math.hypot(b.vx, b.vy);
        const cur = Math.atan2(b.vy, b.vx);
        let d = Math.atan2(foe.y - b.y, foe.x - b.x) - cur;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        const a = cur + Math.max(-turn * DT, Math.min(turn * DT, d));
        b.vx = Math.cos(a) * sp;
        b.vy = Math.sin(a) * sp;
      }
    }
    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil((speed * DT) / 6));
    let dead = b.life <= 0;
    for (let i = 0; i < steps && !dead; i++) {
      const nx = b.x + (b.vx * DT) / steps;
      const ny = b.y + (b.vy * DT) / steps;
      if (!b.drill && solidAt(map, nx, ny)) {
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
          b.damage *= b.bounceDmgMul;
          ev.push({ t: 'bounce', x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
          const oc = w.players[b.owner].stats.cards;
          if (oc.includes('bounce')) ev.push({ t: 'fx', p: b.owner, kind: 'bounce', x: b.x, y: b.y });
          if (oc.includes('bouncy')) ev.push({ t: 'fx', p: b.owner, kind: 'bouncy', x: b.x, y: b.y });
          if (b.bounceDmgMul > 1) ev.push({ t: 'fx', p: b.owner, kind: 'trickster', x: b.x, y: b.y });
        } else {
          ev.push({ t: 'impact', x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
          explode(w, b, ev);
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
        if (capsuleDist(p, b.x, b.y) <= HW * p.stats.bodyScale + b.radius * growOf(b)) {
          if (p.blockT > 0) {
            reflect(w, p, b, ev);
            break;
          }
          hitPlayer(w, p, b, ev);
          explode(w, b, ev);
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

/** Block: the bullet flies back toward its shooter, now owned by the blocker; the block lasts longer. */
function reflect(w: World, p: Player, b: Bullet, ev: SimEvent[]): void {
  const shooter = w.players[b.owner];
  const speed = Math.hypot(b.vx, b.vy) || GUN.bulletSpeed;
  let dx = -b.vx;
  let dy = -b.vy;
  if (shooter.alive && shooter.id !== p.id) {
    // Aim at the shooter, lifted a little to cancel the drop over the flight time.
    const t = Math.hypot(shooter.x - p.x, shooter.y - p.y) / speed;
    dx = shooter.x - p.x;
    dy = shooter.y - 0.5 * GUN.bulletGravity * t * t - p.y;
  }
  const d = Math.hypot(dx, dy) || 1;
  dx /= d;
  dy /= d;
  b.owner = p.id;
  b.vx = dx * speed;
  b.vy = dy * speed;
  b.bounced = false;
  b.life = Math.max(b.life, 1);
  // Move the bullet just outside the blocker so it does not hit again.
  let t = HW;
  while (t < 80 && capsuleDist(p, p.x + dx * t, p.y + dy * t) <= HW + b.radius + 2) t += 2;
  const ox = p.x + dx * t;
  const oy = p.y + dy * t;
  if (!solidAt(w.map, ox, oy)) {
    b.x = ox;
    b.y = oy;
  }
  p.blockT += BLOCK.extend;
  ev.push({ t: 'blocked', p: p.id, x: b.x, y: b.y });
  ev.push({ t: 'reflect', p: p.id, x: b.x, y: b.y });
}

/** Grow card: bullet size and damage multiplier from its flight time. */
function growOf(b: Bullet): number {
  return b.growRate > 0 ? Math.min(b.growCap, 1 + b.growRate * b.age) : 1;
}

/**
 * The single damage path for bullets, explosions and burn (edge damage does not use it).
 * Applies the counter rule (the attacker's outMul) and the attacker's Leech. Returns the damage dealt.
 */
function dealDamage(w: World, p: Player, by: 0 | 1, raw: number, x: number, y: number, ev: SimEvent[], showFx = true): number {
  const a = w.players[by];
  if (p.invulnT > 0 && by !== p.id) return 0; // Phoenix revive window
  let dmg = raw;
  if (by !== p.id && a.stats.outMul !== 1) {
    dmg *= a.stats.outMul;
    if (!a.counteredFx) {
      a.counteredFx = true;
      ev.push({ t: 'fx', p: by, kind: 'countered', x, y });
    }
  }
  p.hp -= dmg;
  if (by !== p.id && a.alive && a.stats.leech > 0) {
    a.hp += Math.max(0, Math.min(a.stats.maxHp - a.hp, dmg * a.stats.leech));
    // The leech beam shows on every hit, also at full HP (the player always sees the card work).
    if (showFx) ev.push({ t: 'fx', p: by, kind: 'leech', x: p.x, y: p.y });
  }
  return dmg;
}

function hitPlayer(w: World, p: Player, b: Bullet, ev: SimEvent[]): void {
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const dirX = b.vx / sp;
  const dirY = b.vy / sp;
  const dmg = dealDamage(w, p, b.owner, b.damage * growOf(b), b.x, b.y, ev);
  p.vx += dirX * b.knock;
  p.vy += dirY * b.knock * 0.6 - 140;
  p.grounded = false;
  ev.push({ t: 'hit', p: p.id, by: b.owner, x: b.x, y: b.y, vx: dirX, vy: dirY, dmg });
  const foe = b.owner !== p.id;
  if (foe && p.stats.cards.includes('huge')) ev.push({ t: 'fx', p: p.id, kind: 'huge', x: b.x, y: b.y });
  if (foe && w.players[b.owner].stats.cards.includes('wave')) ev.push({ t: 'fx', p: b.owner, kind: 'wave', x: b.x, y: b.y });
  if (p.hp <= 0) {
    kill(w, p, b.owner, dirX * 900 + p.vx * 0.3, dirY * 900 - 300, ev, b);
    return;
  }
  if (foe && b.burnDps > 0) {
    p.burnT = b.burnTime;
    p.burnDps = b.burnDps;
    p.burnBy = b.owner;
    ev.push({ t: 'fx', p: b.owner, kind: 'burn', x: p.x, y: p.y });
  }
  if (foe && b.slowTime > 0) {
    p.slowT = b.slowTime;
    p.slowMul = b.slowMul;
    ev.push({ t: 'fx', p: b.owner, kind: 'freeze', x: p.x, y: p.y });
  }
}

/** Explosion at the end of a bullet: every living player except the owner in range takes explodeDmg. */
function explode(w: World, b: Bullet, ev: SimEvent[]): void {
  if (b.explodeR <= 0) return;
  ev.push({ t: 'fx', p: b.owner, kind: 'boom', x: b.x, y: b.y });
  for (const p of w.players) {
    if (!p.alive || p.id === b.owner) continue;
    if (capsuleDist(p, b.x, b.y) > b.explodeR) continue;
    const dmg = dealDamage(w, p, b.owner, b.explodeDmg, b.x, b.y, ev);
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    const d = Math.hypot(dx, dy) || 1;
    ev.push({ t: 'hit', p: p.id, by: b.owner, x: b.x, y: b.y, vx: dx / d, vy: dy / d, dmg });
    if (p.hp <= 0) kill(w, p, b.owner, (dx / d) * 900, (dy / d) * 900 - 300, ev, b);
  }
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
