import { BLOCK, DT, EDGE, GUN, ITEM, MECH, MOVE, PUNCH, Stats, WORLD_H, WORLD_W, baseStats } from './constants';
import { COLS, ROWS, TILE } from './constants';
import { K, MapData, cloneMap, kindAt, lineOfSight, solidAt } from './map';
import { hopDistances, standable } from './nav';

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
  /** Soft platforms are ignored while > 0 (Down pressed on a soft platform). */
  dropT: number;
  /** Launched by a spring: the jump-cut does not apply until the fall starts. */
  launched: boolean;
  /** Holds a gun. False at spawn: fire input punches instead of shooting. */
  armed: boolean;
  /** Seconds until the punch lands (0 = no swing in progress). */
  punchT: number;
  /** Aim of the swing in progress. */
  punchDir: number;
}

/** A gun lying on the floor or falling toward it. */
export interface GunItem {
  id: number;
  x: number;
  y: number;
  vy: number;
  landed: boolean;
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
  /** A map cell changed: a crate cracked or broke, or a phase block switched. */
  | { t: 'tile'; c: number; r: number; k: number; solid: boolean; hp: number }
  | { t: 'spring'; p: 0 | 1; x: number; y: number }
  | { t: 'hazard'; p: 0 | 1; x: number; y: number; dmg: number; blocked: boolean }
  | { t: 'empty'; p: 0 | 1 }
  /** Swing start (dir = radians). */
  | { t: 'punch'; p: 0 | 1; x: number; y: number; dir: number }
  /** A punch landed (p = victim). */
  | { t: 'punchHit'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number; dmg: number }
  | { t: 'gunSpawn'; id: number; x: number; y: number }
  | { t: 'pickup'; p: 0 | 1; x: number; y: number };

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom';

export interface World {
  /** Per-fight copy of the arena (own `solid` array: crates break, phase blocks switch). */
  map: MapData;
  players: [Player, Player];
  bullets: Bullet[];
  nextBulletId: number;
  time: number;
  /** Hit points of crate cells (index = r * COLS + c). */
  crateHp: Uint8Array;
  /** Indices of phase cells (red and green). */
  phaseCells: number[];
  /** Active phase set: 0 red, 1 green. */
  phase: 0 | 1;
  /** Top of the damaging bottom zone: WORLD_H, or the rising lava surface. */
  lavaY: number;
  /** Gun items (falling or on the floor). */
  guns: GunItem[];
  nextGunId: number;
  /** Time of the next gun drop. */
  nextGunT: number;
  /** Seeded stream for drops (mulberry32 state), so a round is reproducible from its seed. */
  rngState: number;
  /** Hop distances from both spawns, filled at the first drop. */
  reach: [Int16Array, Int16Array] | null;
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
    dropT: 0, launched: false,
    armed: false, punchT: 0, punchDir: 0,
  };
}

export function makeWorld(template: MapData, stats: [Stats, Stats], seed = 1): World {
  const map = cloneMap(template);
  const crateHp = new Uint8Array(COLS * ROWS);
  const phaseCells: number[] = [];
  for (let i = 0; i < map.kind.length; i++) {
    if (map.kind[i] === K.CRATE) crateHp[i] = MECH.crateHp;
    if (map.kind[i] === K.PHASE_R || map.kind[i] === K.PHASE_G) phaseCells.push(i);
  }
  return {
    map,
    players: [
      makePlayer(0, map.spawns[0].x, spawnY(map.spawns[0].y), stats[0]),
      makePlayer(1, map.spawns[1].x, spawnY(map.spawns[1].y), stats[1]),
    ],
    bullets: [],
    nextBulletId: 1,
    time: 0,
    crateHp,
    phaseCells,
    phase: 0,
    lavaY: WORLD_H,
    guns: [],
    nextGunId: 1,
    nextGunT: ITEM.firstDelay,
    rngState: seed >>> 0,
    reach: null,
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

/** Columns under the hitbox. */
function cols(x: number): [number, number] {
  return [Math.floor((x - HW + 0.01) / TILE), Math.floor((x + HW - 0.01) / TILE)];
}

/** Top y of a soft platform that feet moving from `feet` to `nf` (downward) land on, or -1. */
function softCross(map: MapData, x: number, feet: number, nf: number): number {
  const r = Math.floor(nf / TILE);
  const top = r * TILE;
  if (!(feet <= top + 0.01 && nf > top)) return -1;
  const [c0, c1] = cols(x);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return top;
  return -1;
}

/** Standing exactly on a soft platform top (and not dropping through). */
function onSoft(map: MapData, p: Player): boolean {
  if (p.dropT > 0) return false;
  const feet = p.y + p.hh;
  const r = Math.round(feet / TILE);
  if (Math.abs(feet - r * TILE) > 0.5) return false;
  const [c0, c1] = cols(p.x);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return true;
  return false;
}

/** Kinds of the solid cells right under the feet. */
function groundKinds(map: MapData, p: Player): number[] {
  const r = Math.floor((p.y + p.hh + 1) / TILE);
  const [c0, c1] = cols(p.x);
  const out: number[] = [];
  for (let c = c0; c <= c1; c++) if (r >= 0 && r < ROWS && c >= 0 && c < COLS && map.solid[r * COLS + c]) out.push(map.kind[r * COLS + c]);
  return out;
}

/** Moves along one axis in small steps and stops at the first solid contact (or a soft platform top when falling). */
function moveAxis(map: MapData, p: Player, dx: number, dy: number): boolean {
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist === 0) return false;
  const steps = Math.max(1, Math.ceil(dist / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (sy > 0 && p.dropT <= 0) {
      const top = softCross(map, p.x, p.y + p.hh, p.y + p.hh + sy);
      if (top >= 0) {
        p.y = top - p.hh;
        return true;
      }
    }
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

function kill(w: World, p: Player, by: 0 | 1, vx: number, vy: number, ev: SimEvent[]): void {
  p.hp = 0;
  p.alive = false;
  p.deadAt = w.time;
  ev.push({ t: 'death', p: p.id, by, x: p.x, y: p.y, vx, vy });
}

function edgeCheck(w: World, p: Player, ev: SimEvent[]): void {
  if (p.edgeCd > 0) {
    // Cooldown: no damage, but the screen still holds the fighter (else a fall or a knock in this window leaves it).
    if (p.x - HW < 0) { p.x = HW; p.vx = Math.max(p.vx, 0); }
    else if (p.x + HW > WORLD_W) { p.x = WORLD_W - HW; p.vx = Math.min(p.vx, 0); }
    if (p.y + p.hh > WORLD_H) { p.y = WORLD_H - p.hh; p.vy = Math.min(p.vy, 0); }
    else if (p.y - p.hh < 0) { p.y = p.hh; p.vy = Math.max(p.vy, 0); }
    return;
  }
  let side: EdgeSide | null = null;
  if (p.x - HW < 0) side = 'left';
  else if (p.x + HW > WORLD_W) side = 'right';
  else if (p.y + p.hh > w.lavaY) side = 'bottom';
  else if (p.y - p.hh < 0) side = 'top';
  if (!side) return;
  const bounce = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  const table = bounce ? EDGE.bounce : EDGE.push;
  // Put the fighter back inside and launch it (vertical launches keep their height in low gravity).
  const g = Math.sqrt(w.map.rules.gravity);
  if (side === 'left') { p.x = HW; p.vx = table.side; }
  else if (side === 'right') { p.x = WORLD_W - HW; p.vx = -table.side; }
  // Bottom: back inside the screen only (risen lava never moves a fighter into a block); the launch lifts it out.
  else if (side === 'bottom') { p.y = Math.min(p.y, WORLD_H - p.hh); p.vy = -table.bottom * g; }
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
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev);
}

/** Spikes: touching the lower part of a spike cell hurts and launches up; a block turns it into a free bounce. */
function spikeCheck(w: World, p: Player, ev: SimEvent[]): void {
  if (p.edgeCd > 0) return;
  const [c0, c1] = cols(p.x);
  const r0 = Math.floor((p.y - p.hh + 0.01) / TILE);
  const r1 = Math.floor((p.y + p.hh - 0.01) / TILE);
  const feet = p.y + p.hh;
  let hit = false;
  let sx = 0;
  for (let r = r0; r <= r1 && !hit; r++) {
    for (let c = c0; c <= c1; c++) {
      if (kindAt(w.map, c, r) !== K.SPIKES) continue;
      if (feet > r * TILE + TILE * (1 - MECH.spikeDepth) && p.y - p.hh < (r + 1) * TILE) {
        hit = true;
        sx = p.x - (c * TILE + TILE / 2);
        break;
      }
    }
  }
  if (!hit) return;
  const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  const g = Math.sqrt(w.map.rules.gravity);
  p.vy = -MECH.spikeLaunch * g * (blocked ? 1.25 : 1);
  p.vx += (Math.sign(sx) || (p.id === 0 ? 1 : -1)) * 120;
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = EDGE.lock * 0.5;
  const dmg = blocked ? 0 : MECH.spikeDamage;
  p.hp -= dmg;
  ev.push({ t: 'hazard', p: p.id, x: p.x, y: feet, dmg, blocked });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev);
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
  p.dropT = Math.max(0, p.dropT - DT);
  const gm = map.rules.gravity;
  if (inp.block && p.blockCd <= 0) {
    p.blockT = BLOCK.duration;
    p.blockCd = BLOCK.cooldown;
    ev.push({ t: 'block', p: p.id, x: p.x, y: p.y });
  }
  p.sinceBlock = p.blockT > 0 ? 0 : p.sinceBlock + DT;

  // Down on a soft platform (and no solid ground under the feet): drop through it instead of crouching.
  if (inp.crouch && p.grounded && !p.crouching && onSoft(map, p) && groundKinds(map, p).length === 0) {
    p.dropT = MECH.softDrop;
    p.grounded = false;
    p.coyote = 0;
  }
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
  const target = Math.max(-1, Math.min(1, inp.mx)) * MOVE.run * s.speedMul;
  // Ice: low grip when every solid cell under the feet is ice.
  const under = p.grounded ? groundKinds(map, p) : [];
  const ice = under.length > 0 && under.every((k) => k === K.ICE);
  const acc = p.grounded ? MOVE.accGround * (ice ? MECH.iceAccMul : 1) : MOVE.accAir;
  if (p.lockT > 0) {
    // Right after an edge bounce the input is ignored briefly.
  } else if (Math.abs(inp.mx) > 0.05) {
    const d = target - p.vx;
    p.vx += Math.sign(d) * Math.min(Math.abs(d), acc * DT);
  } else if (p.grounded) {
    p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), MOVE.friction * (ice ? MECH.iceFrictionMul : 1) * DT);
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
    }
  }
  // Variable jump height: releasing the button cuts the rise (not while climbing a wall).
  if (p.vy >= 0) p.launched = false;
  if (p.prevJumpHeld && !inp.jumpHeld && p.vy < 0 && p.wallDir === 0 && !p.launched) p.vy *= MOVE.jumpCut;
  p.prevJumpHeld = inp.jumpHeld;

  // Gravity, wall stick, air crouch
  const fastFall = !p.grounded && inp.crouch && p.vy > 0;
  p.vy += MOVE.gravity * gm * (p.vy > 0 ? MOVE.fallMul : 1) * (fastFall ? MOVE.crouchFall : 1) * DT;
  const pushingWall = !p.grounded && p.wallDir !== 0 && Math.sign(inp.mx) === p.wallDir;
  if (pushingWall && p.vy > MOVE.wallSlide) p.vy = MOVE.wallSlide;
  const maxFall = fastFall ? MOVE.maxFallCrouch : MOVE.maxFall;
  if (p.vy > maxFall) p.vy = maxFall;

  // Integrate with collision
  const fallSpeed = p.vy;
  if (moveAxis(map, p, p.vx * DT, 0)) p.vx = 0;
  const wasGrounded = p.grounded;
  if (moveAxis(map, p, 0, p.vy * DT)) {
    const landed = p.vy > 0;
    p.vy = 0;
    if (landed) {
      p.grounded = true;
      if (groundKinds(map, p).includes(K.SPRING)) {
        // Spring: launch up (same height in any gravity), the stored jump comes back.
        p.vy = -MECH.spring * Math.sqrt(gm);
        p.grounded = false;
        p.coyote = 0;
        p.launched = true;
        p.jumpsLeft = maxJumps;
        ev.push({ t: 'spring', p: p.id, x: p.x, y: p.y + p.hh });
      } else if (!wasGrounded) ev.push({ t: 'land', p: p.id, x: p.x, y: p.y + p.hh, speed: fallSpeed });
    }
  } else {
    p.grounded = overlapsSolid(map, p.x, p.y + 1, p.hh) || onSoft(map, p);
  }

  // Screen edges and lava: damage + push back (or bounce with a block). No instant death.
  edgeCheck(w, p, ev);
  if (!p.alive) return;
  spikeCheck(w, p, ev);
  if (!p.alive) return;

  // Reload: only when the magazine is empty.
  if (p.reloadT > 0) {
    p.reloadT -= DT;
    if (p.reloadT <= 0) {
      p.ammo = s.ammo;
      ev.push({ t: 'reload', p: p.id });
    }
  }

  // Punch swing in progress: the hit frame.
  if (p.punchT > 0) {
    p.punchT -= DT;
    if (p.punchT <= 0) punchLand(w, p, ev);
  }

  // Touch a gun item: armed with a full magazine.
  if (!p.armed) pickUp(w, p, ev);

  // Fire: a shot with a gun, a punch without.
  if (inp.fire && !p.armed) {
    if (p.cooldown <= 0 && p.punchT <= 0) punchStart(p, ev);
  } else if (inp.fire && p.cooldown <= 0) {
    if (p.ammo > 0 && p.reloadT <= 0) {
      fire(w, p, ev);
    } else if (p.sinceShot > 0.25) {
      ev.push({ t: 'empty', p: p.id });
      p.sinceShot = 0;
      p.cooldown = 0.25;
    }
  }
}

function sy(p: Player): number {
  return p.y + GUN.shoulderY * (p.hh / MOVE.hh);
}

function punchStart(p: Player, ev: SimEvent[]): void {
  p.cooldown = PUNCH.cooldown;
  p.punchT = PUNCH.windup;
  p.punchDir = p.aim;
  p.vx += Math.cos(p.aim) * PUNCH.lunge;
  ev.push({ t: 'punch', p: p.id, x: p.x, y: sy(p), dir: p.aim });
}

function punchLand(w: World, p: Player, ev: SimEvent[]): void {
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (!foe.alive) return;
  const ox = p.x;
  const oy = sy(p);
  const cx = Math.cos(p.punchDir);
  const cy = Math.sin(p.punchDir);
  const fx = ox + cx * PUNCH.reach;
  const fy = oy + cy * PUNCH.reach;
  if (capsuleDist(foe, fx, fy) > HW + PUNCH.radius) return;
  if (!lineOfSight(w.map, ox, oy, foe.x, Math.max(foe.y - foe.hh + 4, Math.min(foe.y + foe.hh - 4, oy)))) return; // a wall between
  if (foe.blockT > 0) {
    p.vx -= cx * 240; // stopped dead and bounced off the block
    ev.push({ t: 'blocked', p: foe.id, x: fx, y: fy });
    return;
  }
  const dmg = PUNCH.damage * p.stats.damageMul;
  foe.hp -= dmg;
  foe.vx += cx * PUNCH.knock * p.stats.knockMul;
  foe.vy = cy * PUNCH.knock * 0.4 - PUNCH.lift;
  foe.grounded = false;
  foe.lockT = Math.max(foe.lockT, PUNCH.stun);
  foe.punchT = 0; // a hit interrupts the foe's swing
  ev.push({ t: 'punchHit', p: foe.id, by: p.id, x: fx, y: fy, vx: cx, vy: cy, dmg });
  if (foe.hp <= 0) kill(w, foe, p.id, cx * 900 + foe.vx * 0.3, cy * 900 - 300, ev);
}

function pickUp(w: World, p: Player, ev: SimEvent[]): void {
  for (let i = 0; i < w.guns.length; i++) {
    const g = w.guns[i];
    if (capsuleDist(p, g.x, g.y) > HW + ITEM.pickupR) continue;
    w.guns.splice(i, 1);
    p.armed = true;
    p.ammo = p.stats.ammo;
    p.reloadT = 0;
    p.cooldown = Math.max(p.cooldown, 0.15);
    ev.push({ t: 'pickup', p: p.id, x: g.x, y: g.y });
    return;
  }
}

function rand(w: World): number {
  w.rngState = (w.rngState + 0x6d2b79f5) >>> 0;
  let t = w.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Columns where a drop lands on a standable cell that a fighter can reach; the first drop favours equal walking distance. */
function dropSpots(w: World, first: boolean): number[] {
  if (!w.reach) {
    // From the spawn markers (a fighter may be mid-air or hanging on a wall at the moment of the drop).
    const reach = (i: 0 | 1) => hopDistances(w.map, Math.floor(w.map.spawns[i].x / TILE), Math.floor(w.map.spawns[i].y / TILE));
    w.reach = [reach(0), reach(1)];
  }
  const [d0, d1] = w.reach;
  const spots: { c: number; gap: number }[] = [];
  for (let c = 1; c < COLS - 1; c++) {
    let r = 0;
    while (r < ROWS && !(w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT)) r++;
    r--; // the standing cell above the first floor under the sky
    if (r < 1 || !standable(w.map, c, r)) continue;
    if (r * TILE + TILE > w.lavaY - TILE) continue;
    const a = d0[r * COLS + c];
    const b = d1[r * COLS + c];
    if (a < 0 && b < 0) continue;
    spots.push({ c, gap: first ? Math.abs((a < 0 ? 99 : a) - (b < 0 ? 99 : b)) : 0 });
  }
  if (first) spots.sort((x, y) => x.gap - y.gap);
  const keep = first ? Math.max(1, Math.ceil(spots.length * (1 - ITEM.duel))) : spots.length;
  return spots.slice(0, keep).map((s) => s.c);
}

function stepGuns(w: World, ev: SimEvent[]): void {
  // Drops: the first one early, then one every ITEM.interval while fewer than ITEM.cap lie on the floor.
  if (w.time >= w.nextGunT && w.guns.length < ITEM.cap) {
    const first = w.nextGunId === 1;
    const spots = dropSpots(w, first);
    if (spots.length) {
      const c = spots[Math.floor(rand(w) * spots.length)];
      const g: GunItem = { id: w.nextGunId++, x: c * TILE + TILE / 2, y: ITEM.spawnY, vy: 0, landed: false };
      w.guns.push(g);
      ev.push({ t: 'gunSpawn', id: g.id, x: g.x, y: g.y });
    }
    w.nextGunT = w.time + (spots.length ? ITEM.interval : 1);
  } else if (w.time >= w.nextGunT) w.nextGunT = w.time + 1;
  const gm = w.map.rules.gravity;
  w.guns = w.guns.filter((g) => {
    const c = Math.floor(g.x / TILE);
    const supported = (r: number) => r >= 0 && r < ROWS && (w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT);
    if (g.landed) {
      if (supported(Math.floor((g.y + ITEM.halfH + 1) / TILE))) return g.y + ITEM.halfH < w.lavaY;
      g.landed = false;
    }
    g.vy = Math.min(ITEM.maxFall, g.vy + ITEM.gravity * gm * DT);
    const b0 = g.y + ITEM.halfH;
    const b1 = b0 + g.vy * DT;
    const r = Math.floor(b1 / TILE);
    if (supported(r) && b0 <= r * TILE + 0.01 && b1 >= r * TILE) {
      g.y = r * TILE - ITEM.halfH;
      g.vy = 0;
      g.landed = true;
    } else g.y += g.vy * DT;
    return g.y < WORLD_H && g.y + ITEM.halfH < w.lavaY + 1;
  });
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
  ev.push({ t: 'shot', p: p.id, x: mx, y: my, a: p.aim, recoil: k });
}

function stepBullets(w: World, ev: SimEvent[]): void {
  const map = w.map;
  const keep: Bullet[] = [];
  for (const b of w.bullets) {
    b.life -= DT;
    b.vy += GUN.bulletGravity * map.rules.gravity * DT;
    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil((speed * DT) / 6));
    let dead = b.life <= 0;
    for (let i = 0; i < steps && !dead; i++) {
      const nx = b.x + (b.vx * DT) / steps;
      const ny = b.y + (b.vy * DT) / steps;
      if (solidAt(map, nx, ny)) {
        // Which axis did we cross? (before a crate can break)
        const hitX = solidAt(map, nx, b.y);
        const hitY = solidAt(map, b.x, ny);
        damageCrate(w, nx, ny, ev);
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
        if (capsuleDist(p, b.x, b.y) <= HW + GUN.bulletR) {
          if (p.blockT > 0) {
            reflect(w, p, b, ev);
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
    dy = shooter.y - 0.5 * GUN.bulletGravity * w.map.rules.gravity * t * t - p.y;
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
  while (t < 80 && capsuleDist(p, p.x + dx * t, p.y + dy * t) <= HW + GUN.bulletR + 2) t += 2;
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
    kill(w, p, b.owner, dirX * 900 + p.vx * 0.3, dirY * 900 - 300, ev);
  }
}

/** A bullet hit the solid cell at (x, y): a crate there loses one hit point and breaks at zero. */
function damageCrate(w: World, x: number, y: number, ev: SimEvent[]): void {
  const c = Math.floor(x / TILE);
  const r = Math.floor(y / TILE);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
  const i = r * COLS + c;
  if (w.map.kind[i] !== K.CRATE || !w.map.solid[i] || w.crateHp[i] === 0) return;
  w.crateHp[i]--;
  if (w.crateHp[i] === 0) w.map.solid[i] = 0;
  ev.push({ t: 'tile', c, r, k: K.CRATE, solid: w.crateHp[i] > 0, hp: w.crateHp[i] });
}

/** Does a player's hitbox overlap cell i? */
function playerInCell(w: World, i: number): boolean {
  const c = i % COLS;
  const r = (i - c) / COLS;
  for (const p of w.players) {
    if (!p.alive) continue;
    if (p.x + HW > c * TILE && p.x - HW < (c + 1) * TILE && p.y + p.hh > r * TILE && p.y - p.hh < (r + 1) * TILE) return true;
  }
  return false;
}

/** Phase blocks and rising lava: everything here is a function of World.time (deterministic). */
function stepMap(w: World, ev: SimEvent[]): void {
  const rules = w.map.rules;
  if (w.phaseCells.length) {
    w.phase = (Math.floor(w.time / rules.phasePeriod) % 2) as 0 | 1;
    for (const i of w.phaseCells) {
      const k = w.map.kind[i];
      const want = (k === K.PHASE_R) === (w.phase === 0);
      const has = w.map.solid[i] === 1;
      // A block turns solid only when no fighter stands in it (it waits instead of trapping anyone).
      if (want === has || (want && playerInCell(w, i))) continue;
      w.map.solid[i] = want ? 1 : 0;
      const c = i % COLS;
      ev.push({ t: 'tile', c, r: (i - c) / COLS, k, solid: want, hp: 0 });
    }
  }
  if (rules.lava && w.time > rules.lava.delay) {
    w.lavaY = Math.max(rules.lava.topRow * TILE, WORLD_H - (w.time - rules.lava.delay) * rules.lava.speed);
  }
}

/** Advances the world by one fixed step (DT) and returns the events of that step. */
export function step(w: World, inputs: [PlayerInput, PlayerInput]): SimEvent[] {
  const ev: SimEvent[] = [];
  stepMap(w, ev);
  stepPlayer(w, w.players[0], inputs[0], ev);
  stepPlayer(w, w.players[1], inputs[1], ev);
  stepGuns(w, ev);
  stepBullets(w, ev);
  w.time += DT;
  return ev;
}
