import { BLOCK, DT, EDGE, GUN, ITEM, MECH, MOVE, PUNCH, Stats, WORLD_H, WORLD_W, baseStats } from './constants';
import { COLS, ROWS, TILE } from './constants';
import { K, MapData, cloneMap, kindAt, lineOfSight, solidAt, tileSolid } from './map';
import { softAimAngle } from './aim-assist';
import { hopDistances, standable } from './nav';
import { Body, BodyKind, HazardSrc, blastAt, PropState, bodyAtPoint, bodyHit, bulletHitsBody, emptyProps, initProps, playerHazards, punchBody, stepProps, tryWalkPush } from './props';
import { PROP } from './constants';
import { fieldsPre, gatePlayer, stepFields } from './fields';
import { PAIRS, S6, WEAPONS, magazine, type ProjectileKind, type WeaponId } from './constants';
import { bladeMeets, firstDrop, fireWeapon, projectileBlast, rollWeapon, shoulderY, stepGrenade, tossWeapon } from './weapons';

import { LOAN_SECONDS, activeStarter, attackCooldown, canCollect, chargeDue, equipStarter, indoorDrops, practiceDrop, practiceDropInterval, reloadDuration } from './starters';
import { makeKillRecord, snapshotFacts, type KillRecord, type KillSrc } from './killfacts';
import { breakChannel, isS6Kind, s6Intercepts, slayMinions, stepS6, whirlSlow } from './s6-weapons';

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
  /** Stored jumps (ground jump + air jumps; restored by floor or wall contact). */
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
  /** Null means bare hands. Only local practice kits have charge and loan state. */
  weapon: WeaponId | null;
  usingStarter?: boolean;
  boosted?: boolean;
  loanT?: number;
  prevFire: boolean;
  spinT: number;
  /** Seconds until the punch lands (0 = no swing in progress). */
  punchT: number;
  /** Aim of the swing in progress. */
  punchDir: number;
  /** True only when this swing started with local aim assistance. */
  punchAssist: boolean;
  airTime: number;
  wallSliding: boolean;
  sinceFoeHit: number;
  factSnap: ReturnType<typeof snapshotFacts>;
  /** Phoenix: revives left this fight, invulnerable seconds left and the HP held during them. */
  revivesLeft: number;
  invulnT: number;
  invulnHp: number;
  /** Burn (damage per second, seconds left, who set it) and Freeze (speed multiplier, seconds left). */
  burnDps: number;
  burnT: number;
  burnBy: 0 | 1;
  slowMul: number;
  slowT: number;
  /** Quick Shield movement slow (separate from Freeze so both can apply at once). */
  blockSlowMul: number;
  blockSlowT: number;
}

/** One public hologram that follows its owner and absorbs one direct incoming projectile hit. */
export interface Decoy {
  owner: 0 | 1;
  x: number;
  y: number;
  life: number;
  bodyScale: number;
  hh: number;
}

/** A gun lying on the floor or falling toward it. */
export interface GunItem {
  id: number;
  kind: WeaponId | 'boost' | 'health';
  /** Seats already standing over this pickup with another item on loan. */
  waitForExit?: number;
  x: number;
  y: number;
  vy: number;
  landed: boolean;
  expiresAt: number;
}

export interface Bullet {
  id: number;
  shotId?: number;
  blockCredit?: number;
  kind: ProjectileKind;
  weapon: WeaponId;
  gravity: number;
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
  /** A block or a sword reflected it (REBOUND kill fact). `bounced` is reset by a reflect, this is not. */
  reflected: boolean;
  /** Hit radius (px) and flight time (s). */
  r: number;
  age: number;
  /** Card effects fixed at the shot (see Stats). */
  growRate: number;
  growCap: number;
  burnDps: number;
  burnTime: number;
  slowMul: number;
  slowTime: number;
  drill: boolean;
  boomR: number;
  boomDmg: number;
  /** S6 world objects: age (s) before the next allowed hit (flail, minion). */
  hitT?: number;
  /** Flail: start angle (rad) and spin direction (+1/-1). Turret: barrel angle and facing. */
  a0?: number;
  dir?: number;
  /** Turret: rival hits left before it breaks. */
  hp?: number;
  /** Turret: resting on a tile, a one-way ledge or a body. */
  landed?: boolean;
}

export type SimEvent =
  | { t:'guard'; p:0|1; x:number; y:number }
  | { t: 'shot'; p: 0 | 1; x: number; y: number; a: number; recoil: number; weapon: WeaponId }
  | { t: 'throw'; p: 0 | 1; x: number; y: number; a: number; weapon: WeaponId }
  | { t: 'hit'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number; dmg: number }
  | { t: 'bounce'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'impact'; x: number; y: number; nx: number; ny: number; owner: 0 | 1 }
  | { t: 'jump'; p: 0 | 1; x: number; y: number; kind: 'ground' | 'air' | 'wall' }
  | { t: 'land'; p: 0 | 1; x: number; y: number; speed: number }
  | { t: 'death'; p: 0 | 1; by: 0 | 1; selfOut: boolean; x: number; y: number; vx: number; vy: number }
  | { t: 'reload'; p: 0 | 1 }
  | { t: 'block'; p: 0 | 1; x: number; y: number }
  | { t: 'blocked'; p: 0 | 1; x: number; y: number }
  | { t: 'decoyHit'; owner: 0 | 1; by: 0 | 1; x: number; y: number }
  | { t: 'turretShot'; owner: 0 | 1; x: number; y: number; a: number }
  | { t: 'turretHit'; owner: 0 | 1; by: 0 | 1; x: number; y: number }
  | { t: 'turretBreak'; owner: 0 | 1; x: number; y: number }
  | { t: 'reflect'; p: 0 | 1; x: number; y: number }
  | { t: 'edge'; p: 0 | 1; side: EdgeSide; x: number; y: number; dmg: number }
  | { t: 'edgeBounce'; p: 0 | 1; side: EdgeSide; x: number; y: number }
  /** A map cell changed: a crate cracked or broke, or a phase block switched. */
  | { t: 'tile'; c: number; r: number; k: number; solid: boolean; hp: number }
  | { t: 'spring'; p: 0 | 1; x: number; y: number }
  | { t: 'hazard'; p: 0 | 1; x: number; y: number; dmg: number; blocked: boolean; src?: HazardSrc }
  /** A loose or moving body: punched, bumped, landed hard, broke, was cut, burned or fell out of the world. */
  | { t: 'body'; id: number; kind: BodyKind; x: number; y: number; what: 'punch' | 'bump' | 'land' | 'break' | 'cut' | 'burn' | 'out'; speed: number }
  /** A barrel was lit (blast after PROP.fuse s). */
  | { t: 'fuse'; id: number; x: number; y: number }
  | { t: 'explode'; x: number; y: number; r: number }
  /** A laser beam switched on (i = index in w.props.lasers). */
  | { t: 'laser'; i: number; x: number; y: number; on: boolean }
  | { t: 'empty'; p: 0 | 1 }
  /** Phoenix: a fighter came back instead of dying. */
  | { t: 'revive'; p: 0 | 1; x: number; y: number }
  /** Block abilities (Shockwave, Blink). */
  | { t: 'ability'; p: 0 | 1; kind: 'shockwave' | 'teleport'; x: number; y: number }
  /** Swing start (dir = radians). */
  | { t: 'punch'; p: 0 | 1; x: number; y: number; dir: number; weapon: WeaponId | null }
  /** A punch landed (p = victim). */
  | { t: 'punchHit'; p: 0 | 1; by: 0 | 1; x: number; y: number; vx: number; vy: number; dmg: number }
  | { t: 'gunSpawn'; id: number; x: number; y: number }
  | { t: 'gunExpire'; x: number; y: number; weapon: GunItem['kind'] }
  | { t: 'heal'; p: 0 | 1; x: number; y: number; amount: number }
  | { t: 'boost'; p: 0 | 1; x: number; y: number }
  | { t: 'pickup'; p: 0 | 1; x: number; y: number; weapon: WeaponId }
  /** Field mechanics (sim/fields.ts): who = fighter 0/1, -1 bullet, -2 gun went through a gate; -3 a black hole ate a bullet. */
  | { t: 'gate'; who: number; x: number; y: number; x2: number; y2: number };

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom';

export interface World {
  /** Per-fight copy of the arena (own `solid` array: crates break, phase blocks switch). */
  map: MapData;
  players: [Player, Player];
  bullets: Bullet[];
  decoys: Decoy[];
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
  /** Fixed per fight: breaks a same-tick double KO (winnerOf). */
  tieSeed: number;
  shotRngState: number;
  pickupRngState: number;
  /** Hop distances from both spawns, filled at the first drop. */
  reach: [Int16Array, Int16Array] | null;
  /** Loose bodies, moving parts and hazards (sim/props.ts). */
  props: PropState;
  /** Public kill records of this fight, in order (sim/killfacts.ts). A Phoenix revive makes none. */
  kills: KillRecord[];
}

export function makePlayer(id: 0 | 1, x: number, y: number, stats: Stats = baseStats()): Player {
  const p: Player = {
    id, x, y, vx: 0, vy: 0,
    hp: stats.maxHp, stats,
    grounded: false, wallDir: 0, coyote: 0, buffer: 0,
    jumpsLeft: 1 + stats.airJumps, hh: MOVE.hh, crouching: false, wallRestoreT: 0, edgeCd: 0, sinceBlock: 99, deadAt: -1, prevJumpHeld: false,
    aim: id === 0 ? 0 : Math.PI,
    ammo: magazine('pistol', stats), reloadT: 0, cooldown: 0, sinceShot: 99,
    lockT: 0, blockT: 0, blockCd: 0,
    alive: true,
    dropT: 0, launched: false,
    weapon: null, prevFire: false, spinT: 0, punchT: 0, punchDir: 0, punchAssist: false,
    airTime: 0, wallSliding: false, sinceFoeHit: Infinity,
    factSnap: { x, y, air: false, blocked: false, barelyHurt: true }, revivesLeft: stats.revive, invulnT: 0, invulnHp: 0,
    burnDps: 0, burnT: 0, burnBy: id, slowMul: 1, slowT: 0, blockSlowMul: 1, blockSlowT: 0,
  };
  if (stats.starter) {
    p.boosted = false;
    equipStarter(p);
  }
  return p;
}

export function makeWorld(template: MapData, stats: [Stats, Stats], seed = 1, firstSpawn: 0 | 1 = 0): World {
  const map = cloneMap(template);
  const crateHp = new Uint8Array(COLS * ROWS);
  const phaseCells: number[] = [];
  for (let i = 0; i < map.kind.length; i++) {
    if (map.kind[i] === K.CRATE) crateHp[i] = MECH.crateHp;
    if (map.kind[i] === K.PHASE_R || map.kind[i] === K.PHASE_G) phaseCells.push(i);
  }
  if (firstSpawn === 1) map.spawns = [map.spawns[1], map.spawns[0]];
  const w: World = {
    map,
    players: [
      makePlayer(0, map.spawns[0].x, spawnY(map.spawns[0].y), stats[0]),
      makePlayer(1, map.spawns[1].x, spawnY(map.spawns[1].y), stats[1]),
    ],
    bullets: [],
    decoys: [],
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
    tieSeed: seed >>> 0,
    shotRngState: (seed ^ 0x9e3779b9) >>> 0,
    pickupRngState: (seed ^ 0x85ebca6b) >>> 0,
    reach: null,
    props: emptyProps(),
    kills: [],
  };
  initProps(w);
  if (firstSpawn === 1) { w.players[0].aim = Math.PI; w.players[1].aim = 0; }
  return w;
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

/** A body the fighter box at (x, y) runs into, ignoring bodies it already overlaps at its current spot (no trap). */
function bodyBlock(w: World, p: Player, x: number, y: number, pusher?: Body): Body | null {
  const b = bodyHit(w, x, y, HW, p.hh, undefined, pusher);
  if (!b) return null;
  if (bodyHit(w, p.x, p.y, HW, p.hh, undefined, pusher) === b) {
    // Already inside this one: only the moves that do not go deeper are blocked by other bodies.
    const ex = bodyHit(w, x, y, HW, p.hh, b, pusher);
    return ex && bodyHit(w, p.x, p.y, HW, p.hh, undefined, pusher) !== ex ? ex : null;
  }
  return b;
}

/** Moves along one axis in small steps and stops at the first solid contact (or a soft platform top when falling). */
export function moveAxis(w: World, p: Player, dx: number, dy: number, pusher?: Body, onPush?: (mass: number) => void): boolean {
  const map = w.map;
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
        if (overlapsSolid(map, p.x + fx, p.y + fy, p.hh) || bodyBlock(w, p, p.x + fx, p.y + fy, pusher)) break;
        p.x += fx;
        p.y += fy;
      }
      return true;
    }
    const b = bodyBlock(w, p, p.x + sx, p.y + sy, pusher);
    if (b) {
      // A body moving the fighter never pushes others. Do not slide into a rejected walking push.
      if (sy === 0 && b.dyn && !pusher && p.alive) {
        if (!tryWalkPush(w, b, sx, p, () => !bodyBlock(w, p, p.x + sx, p.y))) return true;
        onPush?.(b.mass);
        p.x += sx;
        continue;
      }
      for (let k = 0; k < 4; k++) {
        const fx = Math.sign(sx);
        const fy = Math.sign(sy);
        if (overlapsSolid(map, p.x + fx, p.y + fy, p.hh) || bodyBlock(w, p, p.x + fx, p.y + fy, pusher)) break;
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

/** Loose or moving body right under the feet. */
function groundBody(w: World, p: Player): Body | null {
  const b = bodyHit(w, p.x, p.y + 1, HW, p.hh);
  return b && b.y - b.hh >= p.y + p.hh - 1.5 ? b : null;
}

/** Who won a fight: the survivor, or the one who died later when both are dead. */
export function winnerOf(w: World): 0 | 1 {
  const [a, b] = w.players;
  if (a.alive !== b.alive) return a.alive ? 0 : 1;
  if (a.deadAt !== b.deadAt) return a.deadAt > b.deadAt ? 0 : 1;
  // Same-tick double KO: a seeded coin (pure hash of the fight seed), never the seat.
  let t = (w.tieSeed ^ 0x2545f491) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) & 1 ? 1 : 0;
}

export function kill(w: World, p: Player, by: -1 | 0 | 1, vx: number, vy: number, ev: SimEvent[], src: KillSrc): void {
  if (!p.alive) return; // a fighter killed earlier this tick still steps: one death, one record
  if (p.invulnT > 0) { p.hp = p.invulnHp; return; } // Phoenix window: damage cannot kill
  if (p.revivesLeft > 0) {
    // Phoenix: not a death, so no kill record.
    p.revivesLeft--;
    p.hp = p.stats.maxHp * p.stats.reviveHp;
    p.invulnHp = p.hp;
    p.invulnT = p.stats.reviveInvuln;
    p.burnT = 0;
    ev.push({ t: 'revive', p: p.id, x: p.x, y: p.y });
    return;
  }
  const record = makeKillRecord(w, by, p.id, src);
  w.kills.push(record);
  p.hp = 0;
  p.alive = false;
  p.deadAt = w.time;
  ev.push({ t: 'death', p: p.id, by: record.killer, selfOut: record.selfOut, x: p.x, y: p.y, vx, vy });
}

function edgeCheck(w: World, p: Player, ev: SimEvent[]): void {
  if (w.map.rules.fallOut) {
    const out = p.x + HW < 0 || p.x - HW > WORLD_W || p.y + p.hh < 0 || p.y - p.hh > WORLD_H;
    if (out) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: 'world' });
    return;
  }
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
  const dmg = p.stats.maxHp * EDGE.damageFraction;
  p.hp -= dmg;
  ev.push({ t: 'edge', p: p.id, side, x: p.x, y: p.y, dmg });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: 'world' });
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
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: 'world' });
}

function stepBlock(w: World, p: Player, inp: PlayerInput, ev: SimEvent[]): void {
  if (!p.alive) return;
  p.blockT = Math.max(0, p.blockT - DT);
  p.blockCd = Math.max(0, p.blockCd - DT);
  if (inp.block && p.blockCd <= 0) {
    p.blockT = BLOCK.duration;
    p.blockCd = BLOCK.cooldown * p.stats.blockCdMul;
    ev.push({ t: 'block', p: p.id, x: p.x, y: p.y });
    onBlockCards(w, p, ev);
  }
  p.sinceBlock = p.blockT > 0 ? 0 : p.sinceBlock + DT;
}

function stepPlayer(w: World, p: Player, inp: PlayerInput, ev: SimEvent[], deferSwing: boolean): void {
  if (!p.alive && p.deadAt !== w.time) return; // a fighter killed this tick still finishes it (seat-neutral trades)
  const s = p.stats;
  const map = w.map;
  const x0 = p.x; // research/17: start of the step, for gate crossings (gatePlayer, before the edge check)
  const y0 = p.y;

  // Timers
  p.cooldown = Math.max(0, p.cooldown - DT);
  p.sinceShot += DT;
  p.coyote = p.grounded ? MOVE.coyote : Math.max(0, p.coyote - DT);
  p.buffer = inp.jumpPressed ? MOVE.buffer : Math.max(0, p.buffer - DT);
  p.aim = inp.aim;
  p.lockT = Math.max(0, p.lockT - DT);
  p.wallRestoreT = Math.max(0, p.wallRestoreT - DT);
  p.edgeCd = Math.max(0, p.edgeCd - DT);
  p.dropT = Math.max(0, p.dropT - DT);
  p.slowT = Math.max(0, p.slowT - DT);
  p.blockSlowT = Math.max(0, p.blockSlowT - DT);
  const gm = map.rules.gravity;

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
    if (!overlapsSolid(map, p.x, p.y - dh, MOVE.hh) && !bodyBlock(w, p, p.x, p.y - dh - (MOVE.hh - p.hh))) {
      p.crouching = false;
      p.hh = MOVE.hh;
      p.y -= dh;
    }
  }

  // Horizontal
  const slow = (inp.fire && p.weapon ? WEAPONS[p.weapon].slow ?? 1 : 1)
    * (p.punchT > 0 && p.weapon ? WEAPONS[p.weapon].swingSlow ?? 1 : 1) * whirlSlow(w, p);
  const gatling = p.weapon === 'minigun' && inp.fire && p.spinT + 1e-9 >= WEAPONS.minigun.spin!;
  const target = Math.max(-1, Math.min(1, inp.mx)) * MOVE.run * s.speedMul * slow * (activeStarter(p)?.run ?? 1)
    * (p.slowT > 0 ? p.slowMul : 1) * (p.blockSlowT > 0 ? p.blockSlowMul : 1);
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
    const drag = gatling ? 0.15 : 1; // not in sources: chosen (recoil carries between shots)
    p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), MOVE.friction * drag * (ice ? MECH.iceFrictionMul : 1) * DT);
  } else {
    p.vx *= 0.995;
  }

  // Wall contact
  p.wallDir = 0;
  if (overlapsSolid(map, p.x - 2, p.y, p.hh)) p.wallDir = -1;
  else if (overlapsSolid(map, p.x + 2, p.y, p.hh)) p.wallDir = 1;

  // Stored jumps (ground jump + air jumps): floor contact restores them; wall contact restores them after a short delay.
  const maxJumps = 1 + s.airJumps;
  if (p.grounded) p.jumpsLeft = maxJumps;
  else if (p.wallDir !== 0 && p.wallRestoreT <= 0) p.jumpsLeft = maxJumps;

  if (p.buffer > 0 && p.jumpsLeft > 0) {
    if (p.coyote > 0) {
      p.vy = -MOVE.jump * s.jumpMul;
      p.coyote = 0;
      p.buffer = 0;
      p.grounded = false;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: 'jump', p: p.id, x: p.x, y: p.y + p.hh, kind: 'ground' });
    } else if (p.wallDir !== 0 && inp.jumpPressed && p.wallRestoreT <= 0) {
      // Wall climb: upward impulse, stays on the wall when holding toward it. Needs a fresh press, so rhythmic taps beat mashing.
      // One climb per restore window, however many jumps are stored (the air jump must not double the climb rate).
      const toward = Math.sign(inp.mx) === p.wallDir;
      p.vy = -MOVE.wallClimb * s.jumpMul;
      p.vx = toward ? p.wallDir * MOVE.wallStick : -p.wallDir * MOVE.wallPush;
      p.buffer = 0;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: 'jump', p: p.id, x: p.x + p.wallDir * HW, y: p.y, kind: 'wall' });
    } else if (p.wallDir === 0) {
      // Double jump (base air jump), the stored ground jump used in mid-air (walked off a ledge), or an extra jump from a card.
      // Not at a wall: there a buffered press waits for a fresh press (else mashing gets the full jump impulse).
      p.vy = -MOVE.jump * s.jumpMul;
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
  const thrust = gatling && !p.grounded ? 1 - 0.63 * Math.max(0, Math.sin(p.aim)) : 1; // not in sources: chosen (downward burst can lift at full spin)
  p.vy += MOVE.gravity * gm * (p.vy > 0 ? MOVE.fallMul : 1) * (fastFall ? MOVE.crouchFall : 1) * thrust * DT;
  const pushingWall = !p.grounded && p.wallDir !== 0 && Math.sign(inp.mx) === p.wallDir;
  if (pushingWall && p.vy > MOVE.wallSlide) p.vy = MOVE.wallSlide;
  const maxFall = fastFall ? MOVE.maxFallCrouch : MOVE.maxFall;
  if (p.vy > maxFall) p.vy = maxFall;

  // Integrate with collision
  const fallSpeed = p.vy;
  // Conveyors and moving bodies under the feet carry the fighter.
  if (p.grounded) {
    const gk = groundKinds(map, p);
    const belt = gk.reduce((a, k) => a + (k === K.BELT_R ? 1 : k === K.BELT_L ? -1 : 0), 0);
    if (belt) moveAxis(w, p, Math.sign(belt) * PROP.belt * DT, 0);
    const gb = groundBody(w, p);
    if (gb && gb.dyn && Math.abs(gb.vx) > 1) moveAxis(w, p, gb.vx * DT, 0);
  }
  let pushedMass = 0;
  if (moveAxis(w, p, p.vx * DT, 0, undefined, (m) => { pushedMass = Math.max(pushedMass, m); })) p.vx = 0;
  if (pushedMass > 0) {
    // Pushing a body: the walk slows down (heavier bodies more).
    const cap = PROP.pushSpeed / Math.sqrt(pushedMass);
    if (Math.abs(p.vx) > cap) p.vx = Math.sign(p.vx) * cap;
  }
  const wasGrounded = p.grounded;
  if (moveAxis(w, p, 0, p.vy * DT)) {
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
    p.grounded = overlapsSolid(map, p.x, p.y + 1, p.hh) || onSoft(map, p) || !!groundBody(w, p);
  }

  // The one-pixel grounding probe can register a landing without a collision event.

  p.wallSliding = pushingWall && !p.grounded && p.vy >= MOVE.wallSlide;
  p.airTime = p.grounded || p.wallSliding ? 0 : p.airTime + DT;

  // Killed earlier this tick: no edge or hazard checks, but a swing that lands this tick still lands (seat-neutral trade).
  if (!p.alive) {
    if (p.punchT > 0) {
      p.punchT = Math.max(0, p.punchT - DT);
      if (p.punchT === 0) punchLand(w, p, ev);
    }
    return;
  }

  // Gates first (research/17): a gate near a screen edge wraps the fighter before the edge can hurt it.
  gatePlayer(w, p, x0, y0, ev);
  // Screen edges and lava: damage + push back (or bounce with a block). No instant death.
  edgeCheck(w, p, ev);
  if (!p.alive) return;
  spikeCheck(w, p, ev);
  if (!p.alive) return;
  playerHazards(w, p, ev);
  if (!p.alive) return;
  if (p.burnT > 0) {
    // Burn: damage over time; a burn kill counts as a gunshot (no cause bit) credited to the one who lit it.
    p.burnT = Math.max(0, p.burnT - DT);
    p.hp -= p.burnDps * DT;
    if (p.burnBy !== p.id) p.sinceFoeHit = 0;
    if (p.hp <= 0) { kill(w, p, p.burnBy, p.vx, p.vy, ev, { cause: 'gun' }); return; }
  }

  // Reload: only when the magazine is empty.
  if (p.reloadT > 0) {
    p.reloadT -= DT;
    if (p.reloadT <= 0) {
      p.ammo = magazine(p.weapon ?? 'pistol', s);
      ev.push({ t: 'reload', p: p.id });
    }
  }

  if (!deferSwing) {
    if (swingDue(p)) punchLand(w,p,ev);
    finishGear(w,p,ev);
  }
}

function swingDue(p: Player): boolean {
  if (p.punchT <= 0) return false;
  p.punchT = Math.max(0,p.punchT-DT);
  return p.punchT === 0;
}

// A strike uses the item it started with, even on the last swing of a loan.
function finishGear(w: World, p: Player, ev: SimEvent[]): void {
  if (p.punchT === 0 && p.weapon && WEAPONS[p.weapon].projectile === null && p.ammo === 0) {
    if (!p.usingStarter) tossWeapon(w, p, p.weapon, ev);
    else if (p.reloadT <= 0) p.reloadT = reloadDuration(p);
  }
  // A borrowed melee item finishes its final swing before the kit returns.
  if (p.loanT !== undefined && !p.usingStarter) {
    p.loanT = Math.max(0, p.loanT - DT);
    if (p.loanT < 1e-9 && p.punchT === 0) equipStarter(p);
  }
}

/** In kit practice both fighters finish movement before either can push the other.
 * Freeze which swings are due, allow same-tick trades, then heal the survivors.
 * Classic replays keep the original per-player timing. */
function resolveKitSwings(w: World, ev: SimEvent[]): void {
  const [a,b] = w.players;
  const dueA = a.alive && swingDue(a);
  const dueB = b.alive && swingDue(b);
  const hitA = dueA && punchLand(w,a,ev,true);
  const hitB = dueB && punchLand(w,b,ev,true);
  if (hitA) healLeech(w,a.id,b.id,hitA);
  if (hitB) healLeech(w,b.id,a.id,hitB);
  if (a.alive) finishGear(w,a,ev);
  if (b.alive) finishGear(w,b,ev);
}

/** Active upgrades that fire when the block starts: Shockwave, Blink, Overcharge. */
function onBlockCards(w: World, p: Player, ev: SimEvent[]): void {
  const s = p.stats;
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (s.decoyTime > 0) {
    const direction = Math.sign(foe.x - p.x) || (p.id === 0 ? 1 : -1);
    const decoy: Decoy = {
      owner: p.id, x: p.x + direction * 48, y: p.y, life: s.decoyTime,
      bodyScale: s.bodyScale, hh: p.hh,
    };
    const previous = w.decoys.findIndex((d) => d.owner === p.id);
    if (previous >= 0) w.decoys[previous] = decoy;
    else w.decoys.push(decoy);
  }
  if (s.blockInvuln > 0) {
    p.invulnHp = p.hp;
    p.invulnT = Math.max(p.invulnT, s.blockInvuln);
  }
  if (s.blockSlowTime > 0) {
    p.blockSlowMul = s.blockSlowMul;
    p.blockSlowT = Math.max(p.blockSlowT, s.blockSlowTime);
  }
  if (s.shockR > 0) {
    ev.push({ t: 'ability', p: p.id, kind: 'shockwave', x: p.x, y: p.y });
    const dx = foe.x - p.x;
    if (foe.alive && Math.hypot(dx, foe.y - p.y) <= s.shockR) {
      foe.vx += (Math.sign(dx) || (p.id === 0 ? 1 : -1)) * s.shockPushX;
      foe.vy -= s.shockPushY;
      foe.sinceFoeHit = 0;
      foe.grounded = false;
    }
  }
  if (s.teleport > 0) {
    // Jump forward along the aim until a wall, the screen edge or the foe's body is in the way.
    const cx = Math.cos(p.aim), cy = Math.sin(p.aim);
    const x0 = p.x, y0 = p.y;
    for (let d = 8; d <= s.teleport; d += 8) {
      const nx = x0 + cx * d, ny = y0 + cy * d;
      if (nx < HW || nx > WORLD_W - HW || ny < p.hh || ny > WORLD_H - p.hh || overlapsSolid(w.map, nx, ny, p.hh)) break;
      if (foe.alive && Math.abs(nx - foe.x) < 2 * HW && Math.abs(ny - foe.y) < p.hh + foe.hh) break;
      p.x = nx;
      p.y = ny;
    }
    if (p.x !== x0 || p.y !== y0) ev.push({ t: 'ability', p: p.id, kind: 'teleport', x: p.x, y: p.y });
  }
  if (s.onBlockRefill) {
    p.ammo = p.usingStarter && !p.weapon ? 0 : magazine(p.weapon ?? 'pistol', s);
    p.reloadT = 0;
  }
}

/** Leech: the dealer heals a share of the damage dealt to the foe. */
export function healLeech(w: World, by: -1 | 0 | 1, victim: 0 | 1, dmg: number): void {
  if (by < 0 || by === victim || dmg <= 0) return;
  const a = w.players[by as 0 | 1];
  if (!a.alive || a.stats.leech <= 0) return;
  a.hp = Math.min(a.stats.maxHp, a.hp + dmg * a.stats.leech);
}

function segmentIntersectsAabb(x0: number, y0: number, x1: number, y1: number, minX: number, minY: number, maxX: number, maxY: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const clip = (start: number, delta: number, min: number, max: number): boolean => {
    if (Math.abs(delta) < 1e-9) return start >= min && start <= max;
    let a = (min - start) / delta;
    let z = (max - start) / delta;
    if (a > z) [a, z] = [z, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, z);
    return t0 <= t1;
  };
  return clip(x0, x1 - x0, minX, maxX) && clip(y0, y1 - y0, minY, maxY);
}

function segmentHitsBody(x0: number, y0: number, x1: number, y1: number, b: Body, radius: number): boolean {
  return segmentIntersectsAabb(x0, y0, x1, y1,
    b.x - b.hw - radius, b.y - b.hh - radius, b.x + b.hw + radius, b.y + b.hh + radius);
}

function bodyBlocksPath(w: World, x0: number, y0: number, x1: number, y1: number, radius: number): boolean {
  return w.props.bodies.some((b) => b.alive && segmentHitsBody(x0, y0, x1, y1, b, radius));
}

function tileBlocksPath(w: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const minCol = Math.floor(Math.min(x0, x1) / TILE);
  const maxCol = Math.floor(Math.max(x0, x1) / TILE);
  const minRow = Math.floor(Math.min(y0, y1) / TILE);
  const maxRow = Math.floor(Math.max(y0, y1) / TILE);
  for (let col = minCol; col <= maxCol; col++) {
    for (let row = minRow; row <= maxRow; row++) {
      if (tileSolid(w.map, col, row) && segmentIntersectsAabb(
        x0, y0, x1, y1, col * TILE, row * TILE, (col + 1) * TILE, (row + 1) * TILE,
      )) return true;
    }
  }
  return false;
}

function shotPathBlocked(w: World, x0: number, y0: number, angle: number, distance: number): boolean {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const nx = -dy * GUN.bulletR;
  const ny = dx * GUN.bulletR;
  for (const side of [-1, 0, 1]) {
    if (!lineOfSight(w.map, x0 + nx * side, y0 + ny * side,
      x0 + dx * distance + nx * side, y0 + dy * distance + ny * side)) return true;
  }
  return bodyBlocksPath(w, x0, y0, x0 + dx * distance, y0 + dy * distance, GUN.bulletR);
}

function meleePathBlocked(w: World, x0: number, y0: number, x1: number, y1: number, radius = PUNCH.radius): boolean {
  return tileBlocksPath(w, x0, y0, x1, y1) || bodyBlocksPath(w, x0, y0, x1, y1, radius);
}

/** A lunge can move its tip past the foe during wind-up. Test the part
 * of the swing in front of the fighter, without extending its maximum reach. */
function swingDistance(foe: Player, x: number, y: number, dx: number, dy: number, reach: number): number {
  const along = (foe.x - x) * dx + (foe.y - y) * dy;
  // A fast lunge can pass the centre of a point-blank target before contact.
  if (along <= 0) return capsuleDist(foe, x, y) <= HW + PUNCH.radius ? 0 : reach;
  if (along >= reach) return reach;
  return capsuleDist(foe, x + along * dx, y + along * dy) <= HW + PUNCH.radius ? along : reach;
}

function meleeAim(w: World, p: Player): number | null {
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (!foe.alive) return null;
  const ox = p.x;
  const oy = shoulderY(p);
  const angle = Math.atan2(foe.y - oy, foe.x - ox);
  const spec = p.weapon ? WEAPONS[p.weapon] : null;
  const starter = activeStarter(p);
  const maxReach = starter?.reach ?? (spec?.reach ?? PUNCH.reach) * (p.stats.meleeReachMul ?? 1);
  const reach = Math.min(maxReach, Math.hypot(foe.x - ox, foe.y - oy));
  const radius = spec?.meleeRadius ?? PUNCH.radius;
  const fx = ox + Math.cos(angle) * reach;
  const fy = oy + Math.sin(angle) * reach;
  if (capsuleDist(foe, fx, fy) > HW + radius) return null;
  // Keep the full swing clear of cover even if the target is right beside us.
  const path = starter ? reach : maxReach;
  if (meleePathBlocked(w, ox, oy, ox + Math.cos(angle) * path, oy + Math.sin(angle) * path, radius)) return null;
  return angle;
}

const AIM_ASSIST_GUNS = new Set<WeaponId>(['pistol', 'shotgun', 'sniper', 'uzi', 'akimbo', 'akimboUzi', 'm4']);

function gunAim(w: World, p: Player, weapon: WeaponId): number {
  if (!AIM_ASSIST_GUNS.has(weapon)) return p.aim;
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (!foe.alive) return p.aim;
  const ox = p.x;
  const oy = shoulderY(p);
  const dx = foe.x - ox;
  const dy = foe.y - oy;
  const distance = Math.hypot(dx, dy);
  const targetAngle = Math.atan2(dy, dx);
  if (shotPathBlocked(w, ox, oy, targetAngle, distance)) return p.aim;
  const candidate = softAimAngle(p.aim, targetAngle);
  if (candidate === p.aim || shotPathBlocked(w, ox, oy, candidate, distance)) return p.aim;
  return candidate;
}

function stepAttack(w: World, p: Player, inp: PlayerInput, ev: SimEvent[], aimAssist = false): void {
  if (!p.alive && p.deadAt !== w.time) return;
  const pressed = inp.fire && !p.prevFire;
  p.prevFire = inp.fire;
  const weapon = p.weapon;
  if (!weapon) {
    if (inp.fire && p.cooldown <= 1e-9 && p.punchT === 0) {
      const assistedAim = meleeAim(w, p);
      punchStart(p, ev, assistedAim ?? p.aim, assistedAim !== null);
    }
    return;
  }
  const a = WEAPONS[weapon];
  p.spinT = a.spin && inp.fire ? Math.min(a.spin, p.spinT + DT) : 0;
  // All weapons repeat on hold. Releasing during pickup, reload or spin-up
  // cancels the next shot instead of leaving an attack queued.
  if (!inp.fire || p.cooldown > 1e-9 || p.spinT + 1e-9 < (a.spin ?? 0)) return;
  if (p.ammo > 0 && p.reloadT <= 0) {
    if (a.projectile === null) {
      const assistedAim = meleeAim(w, p);
      punchStart(p, ev, assistedAim ?? p.aim, assistedAim !== null);
    } else fireWeapon(w, p, weapon, ev, aimAssist ? gunAim(w, p, weapon) : p.aim);
  } else if (p.sinceShot > 0.25 && pressed) {
    ev.push({ t: 'empty', p: p.id });
    p.sinceShot = 0;
  }
}

function punchStart(p: Player, ev: SimEvent[], swingAim = p.aim, assisted = false): void {
  const weapon = p.weapon;
  const spec = weapon ? WEAPONS[weapon] : null;
  p.cooldown = attackCooldown(p);
  if (spec) p.ammo--;
  p.punchT = spec?.windup ?? PUNCH.windup;
  p.punchDir = swingAim;
  p.punchAssist = assisted;
  const dash = activeStarter(p)?.dash ?? spec?.dash ?? PUNCH.lunge;
  p.vx += Math.cos(swingAim) * dash;
  if (weapon === 'spear') {
    p.vy += Math.sin(swingAim) * dash * 0.55;
    p.grounded = false;
  }
  ev.push({ t: 'punch', p: p.id, x: p.x, y: shoulderY(p), dir: swingAim, weapon });
}

function punchLand(w: World, p: Player, ev: SimEvent[], simultaneous = false): number | undefined {
  const assisted = p.punchAssist;
  p.punchAssist = false;
  const foe = w.players[p.id === 0 ? 1 : 0];
  const ox = p.x;
  const oy = shoulderY(p);
  const cx = Math.cos(p.punchDir);
  const cy = Math.sin(p.punchDir);
  const weapon = p.weapon;
  const sword = weapon === 'sword';
  const spec = weapon && WEAPONS[weapon].projectile === null ? WEAPONS[weapon] : null;
  const starter = activeStarter(p);
  const maxReach = starter?.reach ?? (spec?.reach ?? PUNCH.reach) * (p.stats.meleeReachMul ?? 1);
  const reach = assisted || starter ? swingDistance(foe, ox, oy, cx, cy, maxReach) : maxReach;
  const radius = spec?.meleeRadius ?? PUNCH.radius;
  if (spec?.heal) {
    // Mender's Charm: the hit frame restores HP. No damage, no knock, no reflect.
    const amount = Math.min(p.stats.maxHp - p.hp, spec.heal);
    p.hp += amount;
    ev.push({ t: 'heal', p: p.id, x: p.x, y: p.y - p.hh, amount });
    return;
  }
  let fx = ox + cx * reach;
  let fy = oy + cy * reach;
  slayMinions(w, p.id, fx, fy, radius, ev);
  const targetY = Math.max(foe.y - foe.hh + 4, Math.min(foe.y + foe.hh - 4, oy));
  const path = starter ? reach : maxReach;
  const blocked = (assisted || starter) && meleePathBlocked(w, ox, oy, ox + cx * path, oy + cy * path, radius);
  if (sword) for (const b of w.bullets) {
    if (bladeMeets(w, p, b, ox, oy, cx, cy)) reflect(w, p, b, ev, false);
  }
  if (punchGlass(w, ox, oy, fx, fy, ev, radius)) return;
  // A melee attack kicks the nearest loose body at its contact point.
  let best: Body | null = null;
  let bd = Infinity;
  for (const b of w.props.bodies) {
    if (!b.alive) continue;
    const qx = Math.max(b.x - b.hw, Math.min(b.x + b.hw, fx));
    const qy = Math.max(b.y - b.hh, Math.min(b.y + b.hh, fy));
    const d = Math.hypot(fx - qx, fy - qy);
    if (d <= radius + 6 && d < bd) {
      bd = d;
      best = b;
    }
  }
  if (best) punchBody(w, best, cx, cy, p.id, ev);
  if (spec?.crack && solidAt(w.map, fx + cx * radius, fy + cy * radius)) damageTile(w, fx + cx * radius, fy + cy * radius, ev);
  if (!foe.alive) return;
  if (spec?.arc && capsuleDist(foe, fx, fy) > HW + radius) {
    // Wide cleave: the closest of five points along the arc decides the hit.
    for (const k of [-1, -0.5, 0.5, 1]) {
      const a = p.punchDir + k * spec.arc;
      const qx = ox + Math.cos(a) * reach, qy = oy + Math.sin(a) * reach;
      if (capsuleDist(foe, qx, qy) < capsuleDist(foe, fx, fy)) { fx = qx; fy = qy; }
    }
  }
  if (capsuleDist(foe, fx, fy) > HW + radius) return;
  if (!assisted && !lineOfSight(w.map, ox, oy, foe.x, targetY)) return;
  if (blocked) return;
  if (foe.blockT > 0) {
    p.vx -= cx * 240; // stopped dead and bounced off the block
    ev.push({ t: 'blocked', p: foe.id, x: fx, y: fy });
    // The axe bites through a block: a share of the damage, no knock.
    if (spec?.pierce) {
      const bite = spec.damage * p.stats.damageMul * p.stats.meleeDmgMul * spec.pierce;
      foe.hp -= bite;
      foe.sinceFoeHit = 0;
      ev.push({ t: 'hit', p: foe.id, by: p.id, x: fx, y: fy, vx: cx, vy: cy, dmg: bite });
      if (foe.hp <= 0) kill(w, foe, p.id, cx * 400, -200, ev, { cause: 'melee' });
      return bite;
    }
    return;
  }
  // Phalanx front guard: a frontal melee hit is cut and pushes half as far. The axe ignores part of the guard.
  const fg = foe.weapon ? WEAPONS[foe.weapon].meleeGuard : undefined;
  const fronted = fg !== undefined && cx * Math.cos(foe.aim) + cy * Math.sin(foe.aim) <= -0.5;
  const guardCut = fronted ? 1 - (1 - fg!) * (1 - (spec?.pierce ?? 0)) : 1;
  if (fronted) ev.push({ t: 'guard', p: foe.id, x: fx, y: fy });
  const dmg = (starter?.damage ?? spec?.damage ?? PUNCH.damage) * p.stats.damageMul * p.stats.meleeDmgMul * guardCut;
  const knock = (starter?.knock ?? spec?.knock ?? PUNCH.knock) * p.stats.knockMul * foe.stats.knockTakenMul * (fronted ? 0.5 : 1);
  foe.hp -= dmg;
  foe.sinceFoeHit = 0;
  if (!simultaneous) healLeech(w, p.id, foe.id, dmg);
  p.vx += cx * (spec?.recoveryPull ?? PUNCH.recoveryPull);
  // Halberd hook: the rival is pulled in toward the wielder instead of being knocked away.
  if (spec?.hook) foe.vx = -cx * spec.hook * p.stats.knockMul * foe.stats.knockTakenMul * (fronted ? 0.5 : 1);
  else foe.vx += cx * knock;
  const sawing = weapon === 'chainsaw';
  // At arm's length auto-aim slopes down from the shoulder. Preserve
  // the hammer's upward launch even when the fighters are level.
  const vertical = cy * knock * (spec?.vertMul ?? .4);
  foe.vy = spec?.launch ? Math.min(0, vertical) - spec.launch : vertical - (sawing ? 48 : spec?.lift ?? PUNCH.lift);
  foe.grounded = false;
  foe.lockT = Math.max(foe.lockT, sawing ? 0.025 : spec?.hook ? S6.hookLock : PUNCH.stun);
  // In the simultaneous pass both timers already advanced. Due swings are committed.
  // A heavy wind-up (hammer) has armour: a hit does not cancel it. Block or step out instead.
  if (!sawing && foe.punchT > (simultaneous ? 0 : DT + 1e-9) && !(foe.weapon && WEAPONS[foe.weapon].armour)) foe.punchT = 0;
  ev.push({ t: 'punchHit', p: foe.id, by: p.id, x: fx, y: fy, vx: cx, vy: cy, dmg });
  if (foe.hp <= 0) kill(w, foe, p.id, cx * 900 + foe.vx * 0.3, cy * 900 - 300, ev, { cause: 'melee' });
  return dmg;
}

function pickUp(w: World, ev: SimEvent[]): void {
  let picked = 0;
  for (let i = 0; i < w.guns.length; i++) {
    const g = w.guns[i];
    if (w.time + 1e-9 >= g.expiresAt) continue;
    const dist = (p: Player) => {
      if (!p.alive) return Infinity;
      const seat = 1 << p.id;
      const distance = capsuleDist(p, g.x, g.y);
      // Touching a second item mid-loan must not silently chain another five
      // seconds when the first one expires. Walk off and back on to collect.
      if (p.stats.starter && g.kind !== 'boost' && g.kind !== 'health') {
        if (distance > HW + ITEM.pickupR) {
          if (g.waitForExit) g.waitForExit &= ~seat;
        } else if (!p.usingStarter) g.waitForExit = (g.waitForExit ?? 0) | seat;
      }
      return p.punchT > 0 || (picked & seat) || !canCollect(p, g) ? Infinity : distance;
    };
    const [a, b] = w.players;
    const da = dist(a), db = dist(b);
    if (Math.min(da, db) > HW + ITEM.pickupR) continue;
    const p = Math.abs(da - db) < 1e-9 ? w.players[rand(w, 'pickupRngState') < 0.5 ? 0 : 1] : da < db ? a : b;
    w.guns.splice(i--, 1);
    picked |= 1 << p.id;
    if (g.kind === 'health') {
      const amount = Math.min(p.stats.maxHp - p.hp, p.stats.maxHp * ITEM.healFraction);
      p.hp += amount;
      ev.push({ t: 'heal', p: p.id, x: g.x, y: g.y, amount });
      continue;
    }
    if (g.kind === 'boost') {
      p.boosted = true;
      if (p.usingStarter) equipStarter(p);
      ev.push({ t: 'boost', p: p.id, x: g.x, y: g.y });
      continue;
    }
    // A second pistol or uzi turns the held one into the pair; the new magazine adds to the rounds left.
    // A practice starter kit is not a loose gun: a pistol drop is a plain loan there.
    const pair = p.weapon && PAIRS[p.weapon] && g.kind === p.weapon && !(p.stats.starter && p.usingStarter) ? PAIRS[p.weapon]! : null;
    if (p.stats.starter) { p.usingStarter = false; p.loanT = LOAN_SECONDS; }
    if (pair) {
      const left = p.reloadT > 0 ? 0 : p.ammo;
      p.weapon = pair;
      p.ammo = Math.min(magazine(pair, p.stats), left + magazine(g.kind, p.stats));
    } else {
      p.weapon = g.kind;
      p.ammo = magazine(g.kind, p.stats);
    }
    p.reloadT = 0;
    p.cooldown = Math.max(p.cooldown, 0.15);

    ev.push({ t: 'pickup', p: p.id, x: g.x, y: g.y, weapon: pair ?? g.kind });
  }
}

export function rand(w: World, stream: 'rngState' | 'shotRngState' | 'pickupRngState' = 'rngState'): number {
  w[stream] = (w[stream] + 0x6d2b79f5) >>> 0;
  let t = w[stream];
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Columns where a drop lands on a standable cell that a fighter can reach; the first drop favours equal walking distance. */
function dropSpots(w: World, first: boolean, kits: boolean): {c: number; y: number}[] {
  if (!w.reach) {
    // From the spawn markers (a fighter may be mid-air or hanging on a wall at the moment of the drop).
    const reach = (i: 0 | 1) => hopDistances(w.map, Math.floor(w.map.spawns[i].x / TILE), Math.floor(w.map.spawns[i].y / TILE));
    w.reach = [reach(0), reach(1)];
  }
  const [d0, d1] = w.reach;
  const spots: { c: number; gap: number; shared: boolean; y: number }[] = [];
  for (let c = 1; c < COLS - 1; c++) {
    let r = 0;
    while (r < ROWS && !(w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT)) r++;
    r--; // the standing cell above the first floor under the sky
    if (r < 1 || !standable(w.map, c, r)) continue;
    if (r * TILE + TILE > w.lavaY - TILE) continue;
    const a = d0[r * COLS + c];
    const b = d1[r * COLS + c];
    if (a < 0 && b < 0) continue;
    spots.push({ c, gap: first ? Math.abs((a < 0 ? 99 : a) - (b < 0 ? 99 : b)) : 0,
      shared: a >= 0 && b >= 0, y: ITEM.spawnY });
  }
  if (first) spots.sort((x, y) => x.gap - y.gap);
  if (kits && (first || !spots.length)) {
    const shared = spots.filter(s => s.shared);
    // Keep the original range of equally plausible approaches rather than
    // forcing every fight into one corridor. Include both sides of a tie.
    if (shared.length) {
      const cutoff = Math.ceil(shared.length * (1 - ITEM.duel)) - 1;
      return shared.filter(s => s.gap <= shared[cutoff].gap);
    }
    const pads = indoorDrops(w);
    if (pads.length) return pads;
  }
  const keep = first ? Math.max(1, Math.ceil(spots.length * (1 - ITEM.duel))) : spots.length;
  return spots.slice(0, keep);
}

function stepGuns(w: World, ev: SimEvent[]): void {
  w.guns = w.guns.filter(g => {
    if (w.time + 1e-9 < g.expiresAt) return true;
    ev.push({ t: 'gunExpire', x: g.x, y: g.y, weapon: g.kind });
    return false;
  });
  // Drops: the first one early, then one every ITEM.interval while fewer than ITEM.cap lie on the floor.
  if (w.time >= w.nextGunT && w.guns.length < ITEM.cap) {
    const first = w.nextGunId === 1;
    const kits = w.players.some(p => p.stats.starter);
    const opening = firstDrop(w.map.name);
    const spots = dropSpots(w, first || (kits && chargeDue(w, opening)), kits);
    if (spots.length) {
      const {c, y} = spots[Math.floor(rand(w) * spots.length)];
      // Health replaces a scheduled drop, never the opener. Keep showcase maps' signature item.
      const roll = kits ? practiceDrop(w, opening, () => rand(w))
        : !first && !w.guns.some(item => item.kind === 'health') && rand(w) < ITEM.healthChance ? 'health'
        : rollWeapon(w);
      // Consume the same roll even on showcase maps so the next drop stays reproducible.
      const kind = !kits && first && opening !== 'pistol' ? opening : roll;
      const g: GunItem = { id: w.nextGunId++, kind, x: c * TILE + TILE / 2, y, vy: 0, landed: false, expiresAt: w.time + (kits ? 7 : 12) };
      w.guns.push(g);
      ev.push({ t: 'gunSpawn', id: g.id, x: g.x, y: g.y });
    }
    const interval = kits ? practiceDropInterval(w.time, first, opening !== 'pistol') : ITEM.interval;
    w.nextGunT = w.time + (spots.length ? interval : 1);
  } else if (w.time >= w.nextGunT) w.nextGunT = w.time + 1;
  const gm = w.map.rules.gravity;
  w.guns = w.guns.filter((g) => {
    const c = Math.floor(g.x / TILE);
    const supported = (r: number) => r >= 0 && r < ROWS && (w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT);
    // A gun lying on a loose or moving body rides it.
    const under = bodyAtPoint(w, g.x, g.y + ITEM.halfH + 1);
    if (g.landed) {
      if (under && Math.abs(under.y - under.hh - (g.y + ITEM.halfH)) < 2.5) {
        // stepProps already moved the gun once with its support.
        g.y = under.y - under.hh - ITEM.halfH;
        return g.y + ITEM.halfH < w.lavaY;
      }
      if (supported(Math.floor((g.y + ITEM.halfH + 1) / TILE))) {
        const k = kindAt(w.map, c, Math.floor((g.y + ITEM.halfH + 1) / TILE));
        if (w.map.solid[Math.floor((g.y + ITEM.halfH + 1) / TILE) * COLS + c] === 1 && (k === K.BELT_L || k === K.BELT_R)) {
          g.x += (k === K.BELT_R ? 1 : -1) * PROP.belt * DT;
        }
        return g.y + ITEM.halfH < w.lavaY;
      }
      g.landed = false;
    }
    g.vy = Math.min(ITEM.maxFall, g.vy + ITEM.gravity * gm * DT);
    const b0 = g.y + ITEM.halfH;
    const b1 = b0 + g.vy * DT;
    const r = Math.floor(b1 / TILE);
    const top = bodyAtPoint(w, g.x, b1);
    if (top && b0 <= top.y - top.hh + 2 && g.vy >= 0) {
      g.y = top.y - top.hh - ITEM.halfH;
      g.vy = 0;
      g.landed = true;
    } else if (supported(r) && b0 <= r * TILE + 0.01 && b1 >= r * TILE) {
      g.y = r * TILE - ITEM.halfH;
      g.vy = 0;
      g.landed = true;
    } else g.y += g.vy * DT;
    return g.y < WORLD_H && g.y + ITEM.halfH < w.lavaY + 1;
  });
}

function decoyDist(d: Decoy, x: number, y: number): number {
  const radius = HW * d.bodyScale;
  const half = Math.max(0, d.hh - radius);
  const cy = Math.max(d.y - half, Math.min(d.y + half, y));
  return Math.hypot(x - d.x, y - cy);
}

/** Keep the echo beside its owner and remove expired or ownerless echoes. */
function stepDecoys(w: World): void {
  const active: Decoy[] = [];
  for (const d of w.decoys) {
    const p = w.players[d.owner];
    if (!p.alive) continue;
    d.life = Math.max(0, d.life - DT);
    if (d.life <= 0) continue;
    const foe = w.players[d.owner === 0 ? 1 : 0];
    const direction = Math.sign(foe.x - p.x) || (p.id === 0 ? 1 : -1);
    d.x = p.x + direction * 48;
    d.y = p.y;
    d.bodyScale = p.stats.bodyScale;
    d.hh = p.hh;
    active.push(d);
  }
  w.decoys = active;
}

function stepBullets(w: World, ev: SimEvent[]): void {
  const map = w.map;
  const keep: Bullet[] = [];
  for (const b of w.bullets) {
    b.life -= DT;
    b.age += DT;
    b.vy += b.gravity * map.rules.gravity * DT;
    const turn = w.players[b.owner].stats.homing;
    if (turn > 0 && (b.kind === 'bullet' || b.kind === 'pellet') && b.weapon !== 'turret') homeIn(w, b, turn); // cards never steer turret shots
    if (b.kind === 'grenade') {
      if (stepGrenade(w, b, ev)) keep.push(b);
      continue;
    }
    if (isS6Kind(b.kind)) {
      if (stepS6(w, b, ev)) keep.push(b);
      continue;
    }
    const rocket = b.kind === 'rocket';
    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil((speed * DT) / 6));
    let dead = b.life <= 0;
    if (rocket && dead) projectileBlast(w, b, ev);
    for (let i = 0; i < steps && !dead; i++) {
      const nx = b.x + (b.vx * DT) / steps;
      const ny = b.y + (b.vy * DT) / steps;
      if (!b.drill && solidAt(map, nx, ny)) {
        if (rocket) { projectileBlast(w, b, ev); dead = true; break; }
        // Which axis did we cross? Check before a breakable tile is damaged.
        const hitX = solidAt(map, nx, b.y);
        const hitY = solidAt(map, b.x, ny);
        damageTile(w, nx, ny, ev);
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
          boom(w, b, ev);
          dead = true;
        }
        continue;
      }
      const body = bodyAtPoint(w, nx, ny);
      if (body) {
        if (rocket) { projectileBlast(w, b, ev); dead = true; break; }
        bulletHitsBody(w, body, b.vx, b.vy, b.owner, ev);
        const nX = Math.abs(b.x - body.x) >= body.hw - 1 ? Math.sign(b.x - body.x) : 0;
        const nY = nX === 0 ? Math.sign(b.y - body.y) : 0;
        ev.push({ t: 'impact', x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
        boom(w, b, ev);
        dead = true;
        continue;
      }
      b.x = nx;
      b.y = ny;
      let intercepted = false;
      for (let j = 0; j < w.decoys.length; j++) {
        const d = w.decoys[j];
        if (d.owner === b.owner || decoyDist(d, b.x, b.y) > HW * d.bodyScale + b.r * growOf(b)) continue;
        w.decoys.splice(j, 1);
        ev.push({ t: 'decoyHit', owner: d.owner, by: b.owner, x: b.x, y: b.y });
        if (rocket) projectileBlast(w, b, ev);
        else boom(w, b, ev);
        dead = true;
        intercepted = true;
        break;
      }
      if (intercepted) break;
      // A Storm Staff column or a minion stops foe shots (rockets burst on it).
      if (s6Intercepts(w, b, ev)) {
        if (rocket) projectileBlast(w, b, ev);
        dead = true;
        break;
      }
      // Player hits. Own bullets hurt only after a bounce (ROUNDS rule).
      for (const p of w.players) {
        if (!p.alive) continue;
        if (p.id === b.owner && !b.bounced) continue;
        if (capsuleDist(p, b.x, b.y) <= HW * p.stats.bodyScale + b.r * growOf(b)) {
          if (p.blockT > 0 && !rocket) {
            reflect(w, p, b, ev);
            break;
          }
          if (rocket) projectileBlast(w, b, ev);
          else { hitPlayer(w, p, b, ev); boom(w, b, ev); }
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

/** Grow card: size and damage multiplier from the flight time. */
function growOf(b: Bullet): number {
  return b.growRate > 0 ? Math.min(b.growCap, 1 + b.growRate * b.age) : 1;
}

/** Homing: turn the velocity toward the foe by at most `turn` rad/s. */
function homeIn(w: World, b: Bullet, turn: number): void {
  const foe = w.players[b.owner === 0 ? 1 : 0];
  if (!foe.alive) return;
  const sp = Math.hypot(b.vx, b.vy);
  const cur = Math.atan2(b.vy, b.vx);
  let d = Math.atan2(foe.y - b.y, foe.x - b.x) - cur;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const a = cur + Math.max(-turn * DT, Math.min(turn * DT, d));
  b.vx = Math.cos(a) * sp;
  b.vy = Math.sin(a) * sp;
}

/** Boom: a bullet explodes where it ends (a player, a wall without bounces left, a body). The kill fact is BLAST. */
function boom(w: World, b: Bullet, ev: SimEvent[]): void {
  if (b.boomR <= 0) return;
  blastAt(w, b.x, b.y, b.boomR, b.owner, ev, b.boomDmg / PROP.blastMax, 0.3, b.bounced || b.reflected, b.kind === 'bullet' || b.kind === 'pellet');
}

/** Block: the bullet flies back toward its shooter, now owned by the blocker; the block lasts longer. */
function reflect(w: World, p: Player, b: Bullet, ev: SimEvent[], block = true): void {
  const shooter = w.players[b.owner];
  const speed = Math.hypot(b.vx, b.vy) || GUN.bulletSpeed;
  let dx = -b.vx;
  let dy = -b.vy;
  if (shooter.alive && shooter.id !== p.id) {
    // Aim at the shooter, lifted a little to cancel the drop over the flight time.
    const t = Math.hypot(shooter.x - p.x, shooter.y - p.y) / speed;
    dx = shooter.x - p.x;
    dy = shooter.y - 0.5 * b.gravity * w.map.rules.gravity * t * t - p.y;
  }
  const d = Math.hypot(dx, dy) || 1;
  dx /= d;
  dy /= d;
  b.owner = p.id;
  b.vx = dx * speed;
  b.vy = dy * speed;
  b.bounced = false;
  b.reflected = true;
  if (block) b.damage *= p.stats.reflectDmgMul;
  b.life = Math.max(b.life, 1);
  // Move the bullet just outside the blocker so it does not hit again.
  let t = HW;
  while (t < 80 && capsuleDist(p, p.x + dx * t, p.y + dy * t) <= HW + b.r + 2) t += 2;
  const ox = p.x + dx * t;
  const oy = p.y + dy * t;
  if (!solidAt(w.map, ox, oy)) {
    b.x = ox;
    b.y = oy;
  }
  const credit = 1 << p.id;
  if (block && !((b.blockCredit ?? 0) & credit)) {
    b.blockCredit = (b.blockCredit ?? 0) | credit;
    if (b.shotId !== undefined) for (const other of w.bullets) {
      if (other.shotId === b.shotId) other.blockCredit = (other.blockCredit ?? 0) | credit;
    }
    p.blockT = Math.min(BLOCK.duration, p.blockT + BLOCK.extend);
    ev.push({ t: 'blocked', p: p.id, x: b.x, y: b.y });
  }
  ev.push({ t: 'reflect', p: p.id, x: b.x, y: b.y });
}

function hitPlayer(w: World, p: Player, b: Bullet, ev: SimEvent[]): void {
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const dirX = b.vx / sp;
  const dirY = b.vy / sp;
  // The passive guard covers the forward arc only. Normal block still
  // reflects shots, and area damage never passes through this hit path.
  const guardMul = p.weapon ? WEAPONS[p.weapon].guard : undefined;
  const guarded = guardMul !== undefined && (b.kind === 'bullet' || b.kind === 'pellet')
    && dirX * Math.cos(p.aim) + dirY * Math.sin(p.aim) <= -0.5;
  const dmg = b.damage * growOf(b) * (guarded ? guardMul : 1);
  breakChannel(p);
  if (guarded) ev.push({ t: 'guard', p:p.id, x:b.x, y:b.y });
  p.hp -= dmg;
  if (b.owner !== p.id) p.sinceFoeHit = 0;
  if (b.weapon !== 'turret') healLeech(w, b.owner, p.id, dmg); // cards never change the turret
  const pellets = b.kind === 'pellet' ? WEAPONS.shotgun.pellets! : 1;
  const kx = dirX * b.knock;
  const ky = dirY * b.knock * 0.6 - 140 / pellets;
  // Divide one finite impulse budget across the shot, including the lift.
  const scale = (b.kind === 'pellet' ? Math.min(1, (1.5 * GUN.knock) / (pellets * (Math.hypot(kx, ky) || 1))) : 1) * p.stats.knockTakenMul;
  p.vx += kx * scale;
  p.vy += ky * scale;
  p.grounded = false;
  ev.push({ t: 'hit', p: p.id, by: b.owner, x: b.x, y: b.y, vx: dirX, vy: dirY, dmg });
  if (p.hp <= 0) {
    kill(w, p, b.owner, dirX * 900 + p.vx * 0.3, dirY * 900 - 300, ev, { cause: 'gun', ranged: b.kind !== 'thrown', rebound: b.kind !== 'thrown' && (b.bounced || b.reflected) });
    return;
  }
  if (b.owner !== p.id) {
    if (b.burnTime > 0) { p.burnT = b.burnTime; p.burnDps = b.burnDps; p.burnBy = b.owner; }
    if (b.slowTime > 0) { p.slowT = b.slowTime; p.slowMul = b.slowMul; }
    if (b.kind === 'bolt') {
      // Crossbow bolt: the rival is pinned in place briefly (input ignored, almost no slide).
      p.lockT = Math.max(p.lockT, S6.boltPin);
      p.slowT = Math.max(p.slowT, S6.boltPin);
      p.slowMul = S6.boltPinSlow;
      p.vx = dirX * 20;
      p.vy = Math.max(p.vy, -60);
    }
  }
}

function breakGlass(w: World, c: number, r: number, ev: SimEvent[]): void {
  w.map.solid[r * COLS + c] = 0;
  w.reach = null; // Drop reachability must be recomputed without the broken support.
  ev.push({ t: 'tile', c, r, k: K.GLASS, solid: false, hp: 0 });
}

/** One punch shatters the closest exposed glass tile touched by the fist circle. */
function punchGlass(w: World, ox: number, oy: number, fx: number, fy: number, ev: SimEvent[], radius = PUNCH.radius): boolean {
  let best = -1, dist = Infinity;
  for (let r = Math.max(0, Math.floor((fy - radius) / TILE)); r <= Math.min(ROWS - 1, Math.floor((fy + radius) / TILE)); r++) {
    for (let c = Math.max(0, Math.floor((fx - radius) / TILE)); c <= Math.min(COLS - 1, Math.floor((fx + radius) / TILE)); c++) {
      const i = r * COLS + c;
      if (w.map.kind[i] !== K.GLASS || !w.map.solid[i]) continue;
      const x = Math.max(c * TILE, Math.min((c + 1) * TILE, fx));
      const y = Math.max(r * TILE, Math.min((r + 1) * TILE, fy));
      const d = Math.hypot(x - fx, y - fy);
      // Test visibility to the first face towards the shoulder, not to a point inside the glass.
      const qx = Math.max(c * TILE, Math.min((c + 1) * TILE, ox));
      const qy = Math.max(r * TILE, Math.min((r + 1) * TILE, oy));
      if (d > radius || d >= dist || !lineOfSight(w.map, ox, oy, qx, qy)) continue;
      best = i;
      dist = d;
    }
  }
  if (best < 0) return false;
  breakGlass(w, best % COLS, Math.floor(best / COLS), ev);
  return true;
}

/** A bullet shatters glass or chips a crate at the point of impact. */
function damageTile(w: World, x: number, y: number, ev: SimEvent[]): void {
  const c = Math.floor(x / TILE);
  const r = Math.floor(y / TILE);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
  const i = r * COLS + c;
  if (!w.map.solid[i]) return;
  if (w.map.kind[i] === K.GLASS) {
    breakGlass(w, c, r, ev);
    return;
  }
  if (w.map.kind[i] !== K.CRATE || w.crateHp[i] === 0) return;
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
export function step(w: World, inputs: [PlayerInput, PlayerInput], options: { aimAssistPlayer?: 0 | 1 } = {}): SimEvent[] {
  const ev: SimEvent[] = [];
  for (const p of w.players) {
    p.factSnap = snapshotFacts(p);
    p.sinceFoeHit += DT;
  }
  stepMap(w, ev);
  stepBlock(w, w.players[0], inputs[0], ev);
  stepBlock(w, w.players[1], inputs[1], ev);
  stepProps(w, ev);
  const fpre = fieldsPre(w); // research/17: gates, black holes, wind
  const kits = !!(w.players[0].stats.starter && w.players[1].stats.starter);
  stepPlayer(w, w.players[0], inputs[0], ev, kits);
  stepPlayer(w, w.players[1], inputs[1], ev, kits);
  if (kits) resolveKitSwings(w,ev);
  pickUp(w, ev);
  stepAttack(w, w.players[0], inputs[0], ev, options.aimAssistPlayer === 0);
  stepAttack(w, w.players[1], inputs[1], ev, options.aimAssistPlayer === 1);
  stepGuns(w, ev);
  stepDecoys(w);
  stepBullets(w, ev);
  stepFields(w, fpre, ev);
  for (const p of w.players) {
    // Phoenix window: the revived fighter holds its HP and cannot die.
    if (p.invulnT > 0 && p.alive) {
      p.hp = p.invulnHp;
      p.invulnT = Math.max(0, p.invulnT - DT);
    }
  }
  w.time += DT;
  return ev;
}
