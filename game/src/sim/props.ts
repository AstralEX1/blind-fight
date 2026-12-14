import { COLS, DT, EDGE, ITEM, MOVE, PROP, ROWS, TILE, TURRET, WORLD_H, WORLD_W } from './constants';
import { K, MapData, Orbit, Path, PropDef, kindAt, lineOfSight } from './map';
import { capsuleDist, healLeech, kill, moveAxis, rand } from './world';
import type { Player, SimEvent, World } from './world';

// Moving parts and hazards (research/16-dynamic-maps.md). Pure and deterministic: positions of kinematic parts are
// functions of World.time; loose bodies integrate with the fixed step in a fixed order (bottom first, then id).

export type BodyKind = 'crate' | 'big' | 'long' | 'barrel' | 'platform' | 'crusher' | 'debris';

/** An axis-aligned box: loose (dyn: gravity, pushes, punches) or kinematic (moves on a path, pushes everything). */
export interface Body {
  id: number;
  kind: BodyKind;
  /** Centre and half extents (px). */
  x: number;
  y: number;
  hw: number;
  hh: number;
  vx: number;
  vy: number;
  dyn: boolean;
  mass: number;
  alive: boolean;
  grounded: boolean;
  /** Barrel fuse: seconds to the blast, -1 = not lit. */
  fuse: number;
  /** Seconds before this body can hurt a fighter again. */
  cd: number;
  /** Last fighter that pushed, punched or shot it (kill credit), -1 = nobody. */
  by: -1 | 0 | 1;
  /** Kinematic: start centre and path. */
  ox: number;
  oy: number;
  path: Path | null;
  /** Debris of a crumbling block: breaks when it lands. */
  fragile: boolean;
}

export interface Laser {
  def: Extract<PropDef, { t: 'laser' }>;
  /** Emitter centre. */
  x: number;
  y: number;
  /** Beam start (emitter face) and end (first solid or body). */
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  /** 0 off, 1 warning line, 2 beam on. */
  state: 0 | 1 | 2;
  dx: number;
  dy: number;
}

export interface Saw {
  def: Extract<PropDef, { t: 'saw' }>;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
}

export interface Ball {
  def: Extract<PropDef, { t: 'ball' }>;
  ax: number;
  ay: number;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
}

export interface Slab {
  def: Extract<PropDef, { t: 'slab' }>;
  ax: number;
  ay: number;
  x: number;
  y: number;
  vx: number;
}

export interface Bar {
  def: Extract<PropDef, { t: 'bar' }>;
  x: number;
  y: number;
  hw: number;
  angle: number;
}

export interface PropState {
  bodies: Body[];
  nextId: number;
  lasers: Laser[];
  saws: Saw[];
  balls: Ball[];
  slabs: Slab[];
  bars: Bar[];
  /** Crumbling cells (indices) and their state: 0 solid, > 0 shaking (s left), < 0 fallen (s until it may return). */
  crumbleCells: number[];
  crumble: Float32Array;
  /** Time of the next crate-rain drop. */
  rainT: number;
}

const E = 0.01;
const HW = MOVE.hw;

// ---------------------------------------------------------------- setup

function mkBody(w: World, kind: BodyKind, x: number, y: number, hw: number, hh: number, dyn: boolean): Body {
  const mass = kind === 'big' ? 3 : kind === 'long' ? 1.6 + 0.4 * (hw * 2 / TILE - 2) : kind === 'barrel' ? 1.2 : 1;
  const b: Body = {
    id: w.props.nextId++, kind, x, y, hw, hh, vx: 0, vy: 0, dyn, mass, alive: true, grounded: false,
    fuse: -1, cd: 0, by: -1, ox: x, oy: y, path: null, fragile: kind === 'debris',
  };
  w.props.bodies.push(b);
  return b;
}

export function emptyProps(): PropState {
  return { bodies: [], nextId: 1, lasers: [], saws: [], balls: [], slabs: [], bars: [], crumbleCells: [], crumble: new Float32Array(COLS * ROWS), rainT: 0 };
}

/** Builds the per-fight prop state from the map (bodies from letters, kinematic parts and hazards from props). */
export function initProps(w: World): void {
  const m = w.map;
  w.props = emptyProps();
  for (const d of m.bodies) {
    const x = (d.c + d.w / 2) * TILE;
    const y = (d.r + d.h / 2) * TILE;
    if (d.kind === 'barrel') mkBody(w, 'barrel', x, y + 2, 15, 18, true);
    else mkBody(w, d.kind, x, y, (d.w * TILE) / 2 - 0.5, (d.h * TILE) / 2 - 0.5, true);
  }
  for (const p of m.props) {
    if (p.t === 'platform' || p.t === 'crusher') {
      const h = p.t === 'platform' ? (p.h ?? 0.5) : p.h;
      const b = mkBody(w, p.t, (p.c + p.w / 2) * TILE, p.r * TILE + (h * TILE) / 2, (p.w * TILE) / 2, (h * TILE) / 2, false);
      b.path = p.path;
      b.mass = 99;
      const [px, py] = pathAt(b.ox, b.oy, p.path, 0);
      b.x = px;
      b.y = py;
    } else if (p.t === 'laser') {
      const d = p.dir === 'left' ? [-1, 0] : p.dir === 'right' ? [1, 0] : p.dir === 'up' ? [0, -1] : [0, 1];
      const x = (p.c + 0.5) * TILE;
      const y = (p.r + 0.5) * TILE;
      w.props.lasers.push({ def: p, x, y, sx: x, sy: y, ex: x, ey: y, state: 0, dx: d[0], dy: d[1] });
    } else if (p.t === 'saw') {
      const s: Saw = { def: p, x: (p.c + 0.5) * TILE, y: (p.r + 0.5) * TILE, r: p.radius ?? PROP.sawRadius, vx: 0, vy: 0 };
      w.props.saws.push(s);
    } else if (p.t === 'ball') {
      const ax = (p.c + 0.5) * TILE;
      const ay = (p.r + 0.5) * TILE;
      w.props.balls.push({ def: p, ax, ay, x: ax, y: ay + p.len * TILE, r: p.radius ?? PROP.ballRadius, vx: 0, vy: 0 });
    } else if (p.t === 'slab') {
      const ax = (p.c + 0.5) * TILE;
      const ay = (p.r + 0.5) * TILE;
      w.props.slabs.push({ def: p, ax, ay, x: ax, y: ay, vx: 0 });
    } else if (p.t === 'bar') {
      w.props.bars.push({ def: p, x: (p.c + 0.5) * TILE, y: (p.r + 0.5) * TILE, hw: p.len * TILE / 2, angle: p.angle });
    }
  }
  for (let i = 0; i < m.kind.length; i++) if (m.kind[i] === K.CRUMBLE) w.props.crumbleCells.push(i);
  if (m.rules.rain) w.props.rainT = m.rules.rain.delay;
  placeHazards(w, 0);
}

/** Smooth ping-pong: 0 at the start, 1 at start + (dx, dy) tiles, back at period. */
function pathAt(ox: number, oy: number, p: Path, t: number): [number, number] {
  const k = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / p.period + (p.phase ?? 0)));
  return [ox + p.dx * TILE * k, oy + p.dy * TILE * k];
}

function orbitAt(ox: number, oy: number, o: Orbit, t: number): [number, number] {
  const a = 2 * Math.PI * ((o.dir ?? 1) * t / o.period + (o.phase ?? 0));
  return [ox + Math.cos(a) * o.rad * TILE, oy + Math.sin(a) * o.rad * TILE];
}

// ---------------------------------------------------------------- queries

const overlap = (ax: number, ay: number, ahw: number, ahh: number, bx: number, by: number, bhw: number, bhh: number) =>
  ax + ahw > bx - bhw + E && ax - ahw < bx + bhw - E && ay + ahh > by - bhh + E && ay - ahh < by + bhh - E;

/** Solid tiles in a rect. Cells outside the grid are open (bodies fall off the sides; the screen edges are rules). */
export function tilesHit(map: MapData, x: number, y: number, hw: number, hh: number): boolean {
  const c0 = Math.floor((x - hw + E) / TILE);
  const c1 = Math.floor((x + hw - E) / TILE);
  const r0 = Math.floor((y - hh + E) / TILE);
  const r1 = Math.floor((y + hh - E) / TILE);
  for (let r = Math.max(0, r0); r <= Math.min(ROWS - 1, r1); r++)
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) if (map.solid[r * COLS + c] === 1) return true;
  return false;
}

/** First live body overlapping the rect; skip the mover and, during a shove, its pusher. */
export function bodyHit(w: World, x: number, y: number, hw: number, hh: number, skip?: Body, pusher?: Body): Body | null {
  const bs = w.props.bodies;
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (!b.alive || b === skip || b === pusher) continue;
    if (overlap(x, y, hw, hh, b.x, b.y, b.hw, b.hh)) return b;
  }
  return null;
}

/** Body containing the point (inflated by r). */
export function bodyAtPoint(w: World, x: number, y: number, r = 0): Body | null {
  for (const b of w.props.bodies) if (b.alive && Math.abs(x - b.x) <= b.hw + r && Math.abs(y - b.y) <= b.hh + r) return b;
  return null;
}

/** Soft-platform top crossed by a bottom edge moving down from y0 to y1 over [x - hw, x + hw], or -1. */
function softCrossRect(map: MapData, x: number, hw: number, y0: number, y1: number): number {
  const r = Math.floor(y1 / TILE);
  const top = r * TILE;
  if (!(y0 <= top + 0.01 && y1 > top)) return -1;
  const c0 = Math.floor((x - hw + E) / TILE);
  const c1 = Math.floor((x + hw - E) / TILE);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return top;
  return -1;
}

const pOverlap = (p: Player, x: number, y: number, hw: number, hh: number) => p.alive && overlap(x, y, hw, hh, p.x, p.y, HW, p.hh);

/** Moves fighter p by (dx, dy) as a push from body `by` (the pusher is ignored; the fighter pushes nothing). */
function shove(w: World, p: Player, dx: number, dy: number, by: Body): void {
  if (dx) moveAxis(w, p, dx, 0, by);
  if (dy) moveAxis(w, p, 0, dy, by);
}

type PushUndo = Map<Body, Pick<Body, 'x' | 'y' | 'by'>>;

/** A walking microstep either moves the whole chain and clears the destination, or changes nothing. */
export function tryWalkPush(w: World, b: Body, dx: number, p: Player, clear: () => boolean): boolean {
  const undo: PushUndo = new Map();
  const positions = w.players.map(({ x, y }) => ({ x, y }));
  let accepted = false;
  try {
    accepted = pushBody(w, b, dx, 0, p.id, 0, undefined, undo) && clear();
    return accepted;
  } finally {
    if (!accepted) {
      for (const [body, pos] of undo) Object.assign(body, pos);
      w.players.forEach((player, i) => Object.assign(player, positions[i]));
    }
  }
}

/**
 * Moves body b by (dx, dy) if it can: other loose bodies in the way are pushed along (up to 3 deep), fighters in the
 * way are shoved sideways (a body coming down rests on a head instead). Returns false when it stopped early.
 */
function pushBody(w: World, b: Body, dx: number, dy: number, by: -1 | 0 | 1, depth: number, pusher?: Body, undo?: PushUndo): boolean {
  const steps = Math.max(1, Math.ceil((Math.abs(dx) + Math.abs(dy)) / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const nx = b.x + sx;
    const ny = b.y + sy;
    if (tilesHit(w.map, nx, ny, b.hw, b.hh)) return false;
    if (sy > 0 && softCrossRect(w.map, nx, b.hw, b.y + b.hh, ny + b.hh) >= 0) return false;
    let o = bodyHit(w, nx, ny, b.hw, b.hh, b, pusher);
    if (o) {
      if (!o.dyn || depth >= 3 || !pushBody(w, o, sx, sy, by, depth + 1, pusher, undo)) return false;
      o = bodyHit(w, nx, ny, b.hw, b.hh, b, pusher);
      if (o) return false;
    }
    for (const p of w.players) {
      if (!pOverlap(p, nx, ny, b.hw, b.hh)) continue;
      if (sy > 0 && Math.abs(sx) < 1e-6) return false; // rests on the head
      shove(w, p, sx, sy < 0 ? sy : 0, b);
      if (pOverlap(p, nx, ny, b.hw, b.hh)) return false;
    }
    if (undo && !undo.has(b)) undo.set(b, { x: b.x, y: b.y, by: b.by });
    b.x = nx;
    b.y = ny;
    if (by >= 0) b.by = by;
  }
  return true;
}

// ---------------------------------------------------------------- loose bodies

interface Ground { body: Body | null; player: Player | null; belt: number; ice: boolean }

function groundOf(w: World, b: Body): Ground | null {
  const feet = b.y + b.hh;
  const c0 = Math.floor((b.x - b.hw + E) / TILE);
  const c1 = Math.floor((b.x + b.hw - E) / TILE);
  const r = Math.floor((feet + 1) / TILE);
  let tile = false;
  let belt = 0;
  let ice = true;
  if (Math.abs(feet - r * TILE) < 1.01 && r >= 0 && r < ROWS) {
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) {
      const i = r * COLS + c;
      if (w.map.solid[i] === 1) {
        tile = true;
        const k = w.map.kind[i];
        if (k === K.BELT_L) belt -= 1;
        else if (k === K.BELT_R) belt += 1;
        if (k !== K.ICE) ice = false;
      } else if (w.map.kind[i] === K.SOFT) {
        tile = true;
        ice = false;
      }
    }
  }
  if (tile) return { body: null, player: null, belt: Math.sign(belt), ice };
  const o = bodyHit(w, b.x, b.y + 1, b.hw, b.hh, b);
  if (o) return { body: o, player: null, belt: 0, ice: false };
  for (const p of w.players) if (pOverlap(p, b.x, b.y + 1, b.hw, b.hh) && p.y > b.y) return { body: null, player: p, belt: 0, ice: false };
  return null;
}

/** A fast body ran into fighter p. */
function bodyHitsPlayer(w: World, b: Body, p: Player, speed: number, dirX: number, dirY: number, ev: SimEvent[]): void {
  if (b.cd > 0 || speed < PROP.hitSpeed) return;
  b.cd = PROP.hitCd;
  const blocked = p.blockT > 0;
  const dmg = blocked ? 0 : Math.min(PROP.hitMax, Math.round(PROP.hitDamage * Math.sqrt(b.mass) + (speed - PROP.hitSpeed) / 14));
  p.vx += dirX * Math.min(700, speed * 0.6);
  p.vy = Math.min(p.vy, -180) + dirY * Math.min(500, speed * 0.4);
  p.grounded = false;
  p.lockT = Math.max(p.lockT, 0.12);
  p.hp -= dmg;
  if (b.by >= 0 && b.by !== p.id) p.sinceFoeHit = 0;
  ev.push({ t: 'hazard', p: p.id, x: p.x, y: p.y, dmg, blocked, src: 'box' });
  if (p.hp <= 0) kill(w, p, b.by, p.vx, p.vy, ev, { cause: 'world' });
}

function stepX(w: World, b: Body, dx: number, ev: SimEvent[]): void {
  if (dx === 0) return;
  const steps = Math.max(1, Math.ceil(Math.abs(dx) / 4));
  const sx = dx / steps;
  for (let i = 0; i < steps; i++) {
    const nx = b.x + sx;
    if (tilesHit(w.map, nx, b.y, b.hw, b.hh)) {
      if (Math.abs(b.vx) > 380) ev.push({ t: 'body', id: b.id, kind: b.kind, x: b.x + Math.sign(sx) * b.hw, y: b.y, what: 'bump', speed: Math.abs(b.vx) });
      b.vx = -b.vx * PROP.wallBounce;
      if (b.kind === 'barrel' && Math.abs(b.vx) > 300) light(b, b.by, ev);
      return;
    }
    const o = bodyHit(w, nx, b.y, b.hw, b.hh, b);
    if (o) {
      if (o.dyn) {
        // Inelastic hit: both share the momentum (a punched crate shoves the next one).
        const v = (b.mass * b.vx + o.mass * o.vx) / (b.mass + o.mass);
        if (Math.abs(b.vx - o.vx) > 380) ev.push({ t: 'body', id: o.id, kind: o.kind, x: (b.x + o.x) / 2, y: b.y, what: 'bump', speed: Math.abs(b.vx - o.vx) });
        if (o.kind === 'barrel' && Math.abs(b.vx - o.vx) > 500) light(o, b.by, ev);
        b.vx = v;
        o.vx = v;
        if (b.by >= 0) o.by = b.by;
      } else b.vx = o.vx;
      return;
    }
    let blocked = false;
    for (const p of w.players) {
      if (!pOverlap(p, nx, b.y, b.hw, b.hh)) continue;
      bodyHitsPlayer(w, b, p, Math.abs(b.vx), Math.sign(b.vx), 0, ev);
      shove(w, p, sx, 0, b);
      if (pOverlap(p, nx, b.y, b.hw, b.hh)) blocked = true;
    }
    if (blocked) {
      b.vx *= 0.3;
      return;
    }
    b.x = nx;
  }
}

function stepY(w: World, b: Body, dy: number, ev: SimEvent[]): void {
  if (dy === 0) return;
  const steps = Math.max(1, Math.ceil(Math.abs(dy) / 4));
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const ny = b.y + sy;
    let hit = tilesHit(w.map, b.x, ny, b.hw, b.hh);
    if (!hit && sy > 0 && softCrossRect(w.map, b.x, b.hw, b.y + b.hh, ny + b.hh) >= 0) {
      b.y = Math.floor((ny + b.hh) / TILE) * TILE - b.hh;
      hit = true;
    }
    let other: Body | null = null;
    if (!hit) {
      other = bodyHit(w, b.x, ny, b.hw, b.hh, b);
      if (other) hit = true;
    }
    if (!hit) {
      for (const p of w.players) {
        if (!pOverlap(p, b.x, ny, b.hw, b.hh)) continue;
        if (sy > 0) {
          bodyHitsPlayer(w, b, p, b.vy, 0, 1, ev);
          hit = true;
        } else {
          shove(w, p, 0, sy, b);
          if (pOverlap(p, b.x, ny, b.hw, b.hh)) hit = true;
        }
      }
    }
    if (hit) {
      if (sy > 0) land(w, b, other, ev);
      else b.vy = 0;
      return;
    }
    b.y = ny;
  }
}

function land(w: World, b: Body, on: Body | null, ev: SimEvent[]): void {
  const v = b.vy;
  if (b.fragile && v > 250) {
    breakBody(w, b, 'break', ev);
    return;
  }
  if (b.kind === 'barrel' && v > 1050) light(b, b.by, ev);
  if (on && on.kind === 'barrel' && v > 700) light(on, b.by, ev);
  if (v > 300) ev.push({ t: 'body', id: b.id, kind: b.kind, x: b.x, y: b.y + b.hh, what: 'land', speed: v });
  b.vy = v > PROP.bounceMin ? -v * PROP.bounce : 0;
  b.grounded = true;
}

export function breakBody(w: World, b: Body, what: 'break' | 'cut' | 'burn' | 'out', ev: SimEvent[]): void {
  if (!b.alive) return;
  b.alive = false;
  ev.push({ t: 'body', id: b.id, kind: b.kind, x: b.x, y: b.y, what, speed: 0 });
  void w;
}

function light(b: Body, by: -1 | 0 | 1, ev: SimEvent[]): void {
  if (b.kind !== 'barrel' || !b.alive || b.fuse >= 0) return;
  b.fuse = PROP.fuse;
  if (by >= 0) b.by = by;
  ev.push({ t: 'fuse', id: b.id, x: b.x, y: b.y });
}

function stepLoose(w: World, b: Body, ev: SimEvent[]): void {
  b.cd = Math.max(0, b.cd - DT);
  if (b.fuse >= 0) {
    b.fuse -= DT;
    if (b.fuse <= 0) {
      explode(w, b, ev);
      return;
    }
  }
  const gm = w.map.rules.gravity;
  const g = groundOf(w, b);
  b.grounded = !!g;
  let beltDx = 0;
  if (g) {
    const target = g.body ? g.body.vx : g.player ? g.player.vx : 0;
    const fr = g.body || g.player ? PROP.carryFriction : PROP.friction * (g.ice ? 0.1 : 1);
    const d = target - b.vx;
    b.vx += Math.sign(d) * Math.min(Math.abs(d), fr * DT);
    beltDx = g.belt * PROP.belt * DT;
    if (b.vy > 0) b.vy = 0;
  } else b.vx *= PROP.airDrag;
  b.vy = Math.min(PROP.maxFall, b.vy + PROP.gravity * gm * DT);
  stepX(w, b, b.vx * DT + beltDx, ev);
  if (!b.alive) return;
  stepY(w, b, b.vy * DT, ev);
  if (!b.alive) return;
  // Left the world (pits, sides) or sank in the lava.
  if (b.y - b.hh > WORLD_H + 40 || b.x + b.hw < -160 || b.x - b.hw > WORLD_W + 160) breakBody(w, b, 'out', ev);
  else if (b.y - b.hh > w.lavaY) breakBody(w, b, 'burn', ev);
}

/** Inside a solid after a spawn or a blast: lift out (no body may stay inside a tile or another body). */
function unstickBody(w: World, b: Body): void {
  if (!tilesHit(w.map, b.x, b.y, b.hw, b.hh) && !bodyHit(w, b.x, b.y, b.hw, b.hh, b)) return;
  for (let d = 2; d <= TILE * 2; d += 2) {
    if (!tilesHit(w.map, b.x, b.y - d, b.hw, b.hh) && !bodyHit(w, b.x, b.y - d, b.hw, b.hh, b)) {
      b.y -= d;
      return;
    }
  }
}

// ---------------------------------------------------------------- kinematic parts

function stepKinematic(w: World, k: Body, ev: SimEvent[]): void {
  if (!k.path) return;
  const [tx, ty] = pathAt(k.ox, k.oy, k.path, w.time + DT);
  const dx = tx - k.x;
  const dy = ty - k.y;
  k.vx = dx / DT;
  k.vy = dy / DT;
  const top = k.y - k.hh;
  // Riders: what stands on the top face before the move goes with it.
  const riders: Player[] = w.players.filter((p) => p.alive && Math.abs(p.y + p.hh - top) < 2 && p.x + HW > k.x - k.hw && p.x - HW < k.x + k.hw && p.vy >= -1);
  const bodies = w.props.bodies.filter((b) => b.alive && b.dyn && Math.abs(b.y + b.hh - top) < 2 && b.x + b.hw > k.x - k.hw && b.x - b.hw < k.x + k.hw);
  k.x = tx;
  k.y = ty;
  for (const p of riders) {
    shove(w, p, dx, dy, k);
    if (dy < 0 && !overlapsAny(w, p.x, k.y - k.hh - p.hh, p.hh)) p.y = k.y - k.hh - p.hh;
    p.grounded = true;
  }
  for (const b of bodies) pushBody(w, b, dx, dy, -1, 1, k);
  // Whatever the part moved into is pushed out along its motion; a fighter that cannot move is squeezed.
  for (const p of w.players) {
    if (!pOverlap(p, k.x, k.y, k.hw, k.hh)) continue;
    pushOut(w, p, k);
    // The screen side is a wall here: a fighter shoved past it is squeezed, never clamped back into the part.
    const off = p.x - HW < 0 || p.x + HW > WORLD_W;
    if (off || pOverlap(p, k.x, k.y, k.hw, k.hh)) squeeze(w, p, k, ev);
  }
  for (const b of w.props.bodies) {
    if (!b.alive || !b.dyn || !overlap(b.x, b.y, b.hw, b.hh, k.x, k.y, k.hw, k.hh)) continue;
    const ax = Math.abs(dx) >= Math.abs(dy);
    const need = ax ? (dx > 0 ? k.x + k.hw - (b.x - b.hw) : k.x - k.hw - (b.x + b.hw)) : dy > 0 ? k.y + k.hh - (b.y - b.hh) : k.y - k.hh - (b.y + b.hh);
    pushBody(w, b, ax ? need + Math.sign(need) * 0.05 : 0, ax ? 0 : need + Math.sign(need) * 0.05, -1, 1, k);
    if (overlap(b.x, b.y, b.hw, b.hh, k.x, k.y, k.hw, k.hh)) breakBody(w, b, 'break', ev);
  }
}

function overlapsAny(w: World, x: number, y: number, hh: number): boolean {
  return tilesHit(w.map, x, y, HW, hh) || !!bodyHit(w, x, y, HW, hh);
}

function pushOut(w: World, p: Player, k: Body): void {
  const ax = Math.abs(k.vx) >= Math.abs(k.vy);
  if (ax) {
    const need = k.vx > 0 ? k.x + k.hw - (p.x - HW) : k.x - k.hw - (p.x + HW);
    shove(w, p, need + Math.sign(need) * 0.05, 0, k);
  } else {
    const need = k.vy > 0 ? k.y + k.hh - (p.y - p.hh) : k.y - k.hh - (p.y + p.hh);
    shove(w, p, 0, need + Math.sign(need) * 0.05, k);
    if (k.vy < 0) {
      p.vy = Math.min(p.vy, k.vy);
      p.grounded = true;
    }
  }
}

/** A fighter caught between a moving part and a solid: damage (crushers) and a pop to the nearest free spot. */
function squeeze(w: World, p: Player, k: Body, ev: SimEvent[]): void {
  const spots: [number, number][] = [
    [p.x, k.y - k.hh - p.hh - 0.5], [k.x - k.hw - HW - 0.5, p.y], [k.x + k.hw + HW + 0.5, p.y], [p.x, k.y + k.hh + p.hh + 0.5],
  ];
  for (let d = 4; d <= 120; d += 4) spots.push([p.x, p.y - d], [p.x - d, p.y], [p.x + d, p.y]);
  let placed = false;
  for (const [x, y] of spots) {
    if (y - p.hh < 0 || y + p.hh > WORLD_H || x < HW || x > WORLD_W - HW) continue;
    const inPart = x + HW > k.x - k.hw && x - HW < k.x + k.hw && y + p.hh > k.y - k.hh && y - p.hh < k.y + k.hh;
    if (!inPart && !overlapsAny(w, x, y, p.hh)) {
      p.x = x;
      p.y = y;
      placed = true;
      break;
    }
  }
  // Centred under the part: pop straight up (no side bias).
  const side = Math.abs(p.x - k.x) < 2 ? 0 : Math.sign(p.x - k.x);
  if (!placed && k.kind === 'crusher') {
    // No free spot left: an explicit crush (the foe gets the credit), never a fighter left inside the part.
    kill(w, p, p.id === 0 ? 1 : 0, side * 300, -700, ev, { cause: 'world' });
    return;
  }
  if (k.kind === 'crusher') hazardHit(w, p, 'crush', PROP.crushDamage, side * 300, -700, ev);
}

// ---------------------------------------------------------------- hazards

/** Hazard damage on a fighter: edge-style cooldown, a block turns it into a free bounce, a kill credits the foe. */
export function hazardHit(w: World, p: Player, src: HazardSrc, dmg: number, vx: number, vy: number, ev: SimEvent[]): void {
  if (!p.alive || p.edgeCd > 0) return;
  const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  p.vx = vx;
  p.vy = vy;
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = EDGE.lock * 0.5;
  const d = blocked ? 0 : dmg;
  p.hp -= d;
  ev.push({ t: 'hazard', p: p.id, x: p.x, y: p.y, dmg: d, blocked, src });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: 'world' });
}

export type HazardSrc = 'spikes' | 'laser' | 'saw' | 'ball' | 'slab' | 'bar' | 'crush' | 'box' | 'blast';

function slabAt(s: Slab, t: number): [x: number, y: number, vx: number] {
  const d = s.def;
  const rate = 2 * Math.PI / d.period;
  const phase = t * rate + (d.phase ?? 0) * 2 * Math.PI;
  const a = d.amp * Math.sin(phase);
  const len = d.len * TILE;
  return [s.ax + Math.sin(a) * len, s.ay + Math.cos(a) * len, Math.cos(a) * len * d.amp * rate * Math.cos(phase)];
}

function barAngle(b: Bar, t: number): number {
  return b.def.angle + b.def.speed * t;
}

/** Separating axes of the rotated bar and the fighter bounds. Also returns the nearest point on the bar's axis. */
function barContact(b: Bar, a: number, x: number, y: number, hw: number, hh: number): [number, number] | null {
  const c = Math.cos(a), s = Math.sin(a);
  const ac = Math.abs(c), as = Math.abs(s);
  const dx = x - b.x, dy = y - b.y;
  const along = dx * c + dy * s;
  if (Math.abs(dx) > b.hw * ac + PROP.barHalf * as + hw ||
      Math.abs(dy) > b.hw * as + PROP.barHalf * ac + hh ||
      Math.abs(along) > b.hw + hw * ac + hh * as ||
      Math.abs(dy * c - dx * s) > PROP.barHalf + hw * as + hh * ac) return null;
  const at = Math.max(-b.hw, Math.min(b.hw, along));
  return [b.x + at * c, b.y + at * s];
}

/** Moves hazards to their positions at time t and traces the laser beams. */
function placeHazards(w: World, t: number): void {
  for (const s of w.props.slabs) [s.x, s.y, s.vx] = slabAt(s, t);
  for (const b of w.props.bars) b.angle = barAngle(b, t);
  for (const s of w.props.saws) {
    const ox = (s.def.c + 0.5) * TILE;
    const oy = (s.def.r + 0.5) * TILE;
    const [x, y] = s.def.orbit ? orbitAt(ox, oy, s.def.orbit, t) : s.def.path ? pathAt(ox, oy, s.def.path, t) : [ox, oy];
    s.vx = (x - s.x) / DT;
    s.vy = (y - s.y) / DT;
    s.x = x;
    s.y = y;
  }
  for (const b of w.props.balls) {
    const d = b.def;
    const a = d.amp * Math.sin(2 * Math.PI * (t / d.period + (d.phase ?? 0)));
    const x = b.ax + Math.sin(a) * d.len * TILE;
    const y = b.ay + Math.cos(a) * d.len * TILE;
    b.vx = (x - b.x) / DT;
    b.vy = (y - b.y) / DT;
    b.x = x;
    b.y = y;
  }
  for (const l of w.props.lasers) {
    const d = l.def;
    const ox = (d.c + 0.5) * TILE;
    const oy = (d.r + 0.5) * TILE;
    [l.x, l.y] = d.path ? pathAt(ox, oy, d.path, t) : [ox, oy];
    const local = (((t + (d.offset ?? 0)) % d.period) + d.period) % d.period;
    l.state = local >= d.period - d.on ? 2 : local >= d.period - d.on - PROP.laserWarn ? 1 : 0;
    l.sx = l.x + l.dx * (TILE / 2);
    l.sy = l.y + l.dy * (TILE / 2);
    let x = l.sx;
    let y = l.sy;
    for (let i = 0; i < 400; i++) {
      const nx = x + l.dx * 4;
      const ny = y + l.dy * 4;
      const c = Math.floor(nx / TILE);
      const r = Math.floor(ny / TILE);
      if (c < 0 || c >= COLS || r >= ROWS || ny < -40) break;
      if (r >= 0 && w.map.solid[r * COLS + c] === 1) break;
      if (bodyAtPoint(w, nx, ny)) break;
      x = nx;
      y = ny;
    }
    l.ex = x;
    l.ey = y;
  }
}

function stepHazards(w: World, ev: SimEvent[]): void {
  const prev = w.props.lasers.map((l) => l.state);
  placeHazards(w, w.time + DT);
  w.props.lasers.forEach((l, i) => {
    if (l.state === 2 && prev[i] !== 2) ev.push({ t: 'laser', i, x: l.x, y: l.y, on: true });
    if (l.state !== 2) return;
    // The beam lights a barrel at its end.
    const b = bodyAtPoint(w, l.ex + l.dx * 6, l.ey + l.dy * 6);
    if (b && b.kind === 'barrel') light(b, -1, ev);
  });
  // Saws cut loose crates; spike balls bat them away.
  for (const s of w.props.saws) {
    for (const b of w.props.bodies) {
      if (!b.alive || !b.dyn || circleRect(s.x, s.y, s.r - 4, b) === Infinity) continue;
      if (b.kind === 'barrel') {
        b.fuse = Math.min(b.fuse < 0 ? 1 : b.fuse, 0.05);
        continue;
      }
      breakBody(w, b, 'cut', ev);
    }
  }
  for (const ball of w.props.balls) {
    for (const b of w.props.bodies) {
      if (!b.alive || !b.dyn) continue;
      const d = circleRect(ball.x, ball.y, ball.r, b);
      if (d === Infinity) continue;
      const nx = b.x - ball.x;
      const ny = b.y - ball.y;
      const n = Math.hypot(nx, ny) || 1;
      b.vx = (nx / n) * 500 + ball.vx * 0.9 / Math.sqrt(b.mass);
      b.vy = Math.min(b.vy, (ny / n) * 400 - 250);
      if (b.kind === 'barrel') light(b, -1, ev);
      pushBody(w, b, (nx / n) * 6, (ny / n) * 6, -1, 1);
    }
  }
}

/** Distance from a circle to a body rect when they touch, Infinity otherwise. */
function circleRect(cx: number, cy: number, r: number, b: Body): number {
  const qx = Math.max(b.x - b.hw, Math.min(b.x + b.hw, cx));
  const qy = Math.max(b.y - b.hh, Math.min(b.y + b.hh, cy));
  const d = Math.hypot(cx - qx, cy - qy);
  return d <= r ? d : Infinity;
}

/** Hazard checks for one fighter after it moved: laser beams, saws, spike balls. */
export function playerHazards(w: World, p: Player, ev: SimEvent[]): void {
  if (!p.alive || p.edgeCd > 0) return;
  const g = Math.sqrt(w.map.rules.gravity);
  for (const l of w.props.lasers) {
    if (l.state !== 2) continue;
    const x0 = Math.min(l.sx, l.ex) - (l.dy ? PROP.laserHalf : 0);
    const x1 = Math.max(l.sx, l.ex) + (l.dy ? PROP.laserHalf : 0);
    const y0 = Math.min(l.sy, l.ey) - (l.dx ? PROP.laserHalf : 0);
    const y1 = Math.max(l.sy, l.ey) + (l.dx ? PROP.laserHalf : 0);
    if (p.x + HW <= x0 || p.x - HW >= x1 || p.y + p.hh <= y0 || p.y - p.hh >= y1) continue;
    const vx = l.dx ? l.dx * 360 : (Math.sign(p.x - l.x) || 1) * 620;
    const vy = l.dx ? -PROP.hazardLaunch * g : -520 * g;
    hazardHit(w, p, 'laser', PROP.laserDamage, vx, vy, ev);
    return;
  }
  for (const s of w.props.saws) {
    if (capsuleDist(p, s.x, s.y) > s.r + HW - 4) continue;
    const dx = p.x - s.x;
    const dy = p.y - s.y;
    const n = Math.hypot(dx, dy) || 1;
    hazardHit(w, p, 'saw', PROP.sawDamage, (dx / n) * PROP.hazardLaunch * 0.8, Math.min(-420, (dy / n) * PROP.hazardLaunch) * g, ev);
    return;
  }
  for (const b of w.props.balls) {
    if (capsuleDist(p, b.x, b.y) > b.r + HW - 2) continue;
    const sp = Math.hypot(b.vx, b.vy);
    const dx = p.x - b.x;
    const n = Math.abs(dx) || 1;
    const dir = sp > 60 ? Math.sign(b.vx) : dx / n;
    hazardHit(w, p, 'ball', PROP.ballDamage, dir * Math.max(PROP.hazardLaunch, sp * 1.2), -560 * g, ev);
    return;
  }
  for (const s of w.props.slabs) {
    if (Math.abs(p.x - s.x) >= HW + PROP.slabHalfW || Math.abs(p.y - s.y) >= p.hh + PROP.slabHalfH) continue;
    const dir = Math.abs(s.vx) > E ? Math.sign(s.vx) : Math.sign(p.x - s.x);
    hazardHit(w, p, 'slab', PROP.slabDamage, dir * PROP.hazardLaunch, -PROP.slabLift * g, ev);
    return;
  }
  for (const b of w.props.bars) {
    const q = barContact(b, b.angle, p.x, p.y, HW, p.hh);
    if (!q) continue;
    let dx = p.x - q[0], dy = p.y - q[1];
    if (Math.hypot(dx, dy) < E) {
      // If exactly on the axis, use the sweeping direction; at the pivot there is no motion.
      dx = -(q[1] - b.y) * b.def.speed;
      dy = (q[0] - b.x) * b.def.speed;
      if (Math.hypot(dx, dy) < E) { dx = 0; dy = -1; }
    }
    const n = Math.hypot(dx, dy);
    hazardHit(w, p, 'bar', PROP.barDamage, dx / n * PROP.hazardLaunch, dy / n * PROP.hazardLaunch * g, ev);
    return;
  }
}

// ---------------------------------------------------------------- barrels

export function explode(w: World, b: Body, ev: SimEvent[]): void {
  if (!b.alive) return;
  b.alive = false;
  blastAt(w, b.x, b.y, PROP.blastR, b.by, ev);
}

export function blastAt(w: World, x: number, y: number, R: number, by: -1 | 0 | 1, ev: SimEvent[], damageMul = 1, knockMul = 1, rebound = false, ranged = false): void {
  const b = { x, y, by };
  ev.push({ t: 'explode', x: b.x, y: b.y, r: R });
  for (const p of w.players) {
    if (!p.alive) continue;
    const d = capsuleDist(p, b.x, b.y);
    if (d > R || !lineOfSight(w.map, x, y, p.x, p.y)) continue;
    const f = 1 - d / R;
    const nx = p.x - b.x;
    const ny = p.y - 16 - b.y;
    const n = Math.hypot(nx, ny) || 1;
    const blocked = p.blockT > 0;
    const k = PROP.blastKnock * knockMul * (0.45 + 0.55 * f) * p.stats.knockTakenMul;
    p.vx += (nx / n) * k;
    p.vy = Math.min(p.vy, (ny / n) * k * 0.7 - 320);
    p.grounded = false;
    p.lockT = Math.max(p.lockT, 0.15);
    const dmg = blocked ? 0 : Math.round(PROP.blastMin + (PROP.blastMax - PROP.blastMin) * f) * damageMul;
    p.hp -= dmg;
    if (b.by >= 0 && b.by !== p.id) p.sinceFoeHit = 0;
    healLeech(w, b.by, p.id, dmg);
    ev.push({ t: 'hazard', p: p.id, x: p.x, y: p.y, dmg, blocked, src: 'blast' });
    if (p.hp <= 0) kill(w, p, b.by, p.vx, p.vy, ev, { cause: 'blast', rebound, ranged });
  }
  for (const o of w.props.bodies) {
    if (!o.alive || !o.dyn) continue;
    const d = Math.hypot(o.x - b.x, o.y - b.y);
    if (d > R) continue;
    if (o.kind === 'barrel') {
      o.fuse = o.fuse < 0 ? 0.14 : Math.min(o.fuse, 0.14);
      if (b.by >= 0) o.by = b.by;
      continue;
    }
    if (d < R * 0.55 && o.kind !== 'big') {
      breakBody(w, o, 'break', ev);
      continue;
    }
    const f = 1 - d / R;
    const n = d || 1;
    o.vx += ((o.x - b.x) / n) * PROP.blastKnock * f / o.mass;
    o.vy += ((o.y - b.y) / n) * PROP.blastKnock * f / o.mass - 300 / o.mass;
  }
  // Tile crates and crumbling blocks near the centre break too.
  const c0 = Math.floor((b.x - R * 0.6) / TILE);
  const c1 = Math.floor((b.x + R * 0.6) / TILE);
  const r0 = Math.floor((b.y - R * 0.6) / TILE);
  const r1 = Math.floor((b.y + R * 0.6) / TILE);
  for (let r = Math.max(0, r0); r <= Math.min(ROWS - 1, r1); r++) {
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) {
      const i = r * COLS + c;
      if (Math.hypot((c + 0.5) * TILE - b.x, (r + 0.5) * TILE - b.y) > R * 0.6) continue;
      if (w.map.kind[i] === K.CRATE && w.map.solid[i]) {
        w.map.solid[i] = 0;
        w.crateHp[i] = 0;
        ev.push({ t: 'tile', c, r, k: K.CRATE, solid: false, hp: 0 });
      } else if (w.map.kind[i] === K.CRUMBLE && w.map.solid[i] && w.props.crumble[i] === 0) {
        w.props.crumble[i] = 0.05;
      }
    }
  }
}

// ---------------------------------------------------------------- crumbling blocks and crate rain

function stepCrumble(w: World, ev: SimEvent[]): void {
  const st = w.props.crumble;
  for (const i of w.props.crumbleCells) {
    const c = i % COLS;
    const r = (i - c) / COLS;
    const top = r * TILE;
    if (st[i] === 0) {
      if (!w.map.solid[i]) continue;
      const on = (x: number, hw: number, bottom: number) => Math.abs(bottom - top) < 1.5 && x + hw > c * TILE + 2 && x - hw < (c + 1) * TILE - 2;
      const stepped = w.players.some((p) => p.alive && on(p.x, HW, p.y + p.hh)) || w.props.bodies.some((b) => b.alive && b.dyn && on(b.x, b.hw, b.y + b.hh));
      if (stepped) {
        st[i] = PROP.crumbleShake;
        ev.push({ t: 'tile', c, r, k: K.CRUMBLE, solid: true, hp: 1 });
      }
    } else if (st[i] > 0) {
      st[i] = Math.max(0, st[i] - DT);
      if (st[i] === 0) {
        w.map.solid[i] = 0;
        st[i] = -PROP.crumbleBack;
        ev.push({ t: 'tile', c, r, k: K.CRUMBLE, solid: false, hp: 0 });
        mkBody(w, 'debris', (c + 0.5) * TILE, (r + 0.5) * TILE, TILE / 2 - 0.5, TILE / 2 - 0.5, true);
      }
    } else {
      st[i] = Math.min(0, st[i] + DT);
      if (st[i] === 0) {
        const cx = (c + 0.5) * TILE;
        const cy = (r + 0.5) * TILE;
        const busy = w.players.some((p) => pOverlap(p, cx, cy, TILE / 2 + 2, TILE / 2 + 2)) || !!bodyHit(w, cx, cy, TILE / 2, TILE / 2);
        if (busy) st[i] = -0.5;
        else {
          w.map.solid[i] = 1;
          ev.push({ t: 'tile', c, r, k: K.CRUMBLE, solid: true, hp: 2 });
        }
      }
    }
  }
}

function stepRain(w: World): void {
  const rain = w.map.rules.rain;
  if (!rain || w.time < w.props.rainT) return;
  w.props.rainT = w.time + rain.interval;
  const n = w.props.bodies.reduce((a, b) => a + (b.alive && b.dyn ? 1 : 0), 0);
  if (n >= PROP.maxBodies) return;
  const c = 1 + Math.floor(rand(w) * (COLS - 2));
  const barrel = rand(w) < rain.barrel;
  const x = (c + 0.5) * TILE;
  const b = barrel ? mkBody(w, 'barrel', x, -40, 15, 18, true) : mkBody(w, 'crate', x, -40, TILE / 2 - 0.5, TILE / 2 - 0.5, true);
  b.vy = 250;
}

// ---------------------------------------------------------------- step

/** One fixed step of every moving part (before the fighters move). */
export function stepProps(w: World, ev: SimEvent[]): void {
  const ps = w.props;
  const gunRiders = w.guns.flatMap(g => {
    if (!g.landed) return [];
    const feet = g.y + ITEM.halfH;
    const b = bodyAtPoint(w, g.x, feet + 1);
    return b && Math.abs(b.y - b.hh - feet) < 2.5 ? [{ g, b, x: b.x }] : [];
  });
  // A deployed turret rides a lift or crate the same way as loose gear (both axes).
  const turretRiders = w.bullets.flatMap(t => {
    if (t.kind !== 'turret' || !t.landed) return [];
    const feet = t.y + TURRET.halfH;
    const b = bodyAtPoint(w, t.x, feet + 1);
    return b && Math.abs(b.y - b.hh - feet) < 2.5 ? [{ t, b, x: b.x }] : [];
  });
  stepRain(w);
  for (const b of ps.bodies) if (b.alive && !b.dyn) stepKinematic(w, b, ev);
  // Bottom first, then centre-out: the same crate in a mirrored stack moves at the same priority.
  const loose = ps.bodies.filter((b) => b.alive && b.dyn).sort((a, b) => b.y + b.hh - (a.y + a.hh) ||
    Math.abs(a.x - WORLD_W / 2) - Math.abs(b.x - WORLD_W / 2) || a.id - b.id);
  for (const b of loose) {
    if (!b.alive) continue;
    unstickBody(w, b);
    stepLoose(w, b, ev);
  }
  stepCrumble(w, ev);
  stepHazards(w, ev);
  for (const { g, b, x } of gunRiders) {
    if (!b.alive || !g.landed) continue;
    const nx = g.x + b.x - x;
    const ny = b.y - b.hh - ITEM.halfH;
    if (!tilesHit(w.map, nx, ny, 0, ITEM.halfH)) {
      g.x = nx;
      g.y = ny;
    } else g.landed = false;
  }
  for (const { t, b, x } of turretRiders) {
    if (!b.alive || !t.landed) continue;
    const nx = t.x + b.x - x;
    const ny = b.y - b.hh - TURRET.halfH;
    if (!tilesHit(w.map, nx, ny, TURRET.halfW, TURRET.halfH)) {
      t.x = nx;
      t.y = ny;
    } else t.landed = false;
  }
  if (ps.bodies.length > 64 || ps.bodies.some((b) => !b.alive)) ps.bodies = ps.bodies.filter((b) => b.alive);
}

/** A bullet hit body b: push it (loose) and light a barrel. */
export function bulletHitsBody(w: World, b: Body, vx: number, vy: number, owner: 0 | 1, ev: SimEvent[]): void {
  void w;
  if (b.kind === 'barrel') light(b, owner, ev);
  if (!b.dyn) return;
  const sp = Math.hypot(vx, vy) || 1;
  b.vx += (vx / sp) * PROP.bullet / b.mass;
  b.vy += (vy / sp) * PROP.bullet * 0.5 / b.mass - 60 / b.mass;
  b.by = owner;
}

/** A punch landed on body b along (cx, cy). */
export function punchBody(w: World, b: Body, cx: number, cy: number, by: 0 | 1, ev: SimEvent[]): void {
  void w;
  ev.push({ t: 'body', id: b.id, kind: b.kind, x: b.x, y: b.y, what: 'punch', speed: PROP.punch });
  if (b.kind === 'barrel') light(b, by, ev);
  if (!b.dyn) return;
  b.vx = (b.vx * 0.3) + cx * PROP.punch / b.mass;
  b.vy = Math.min(b.vy, 0) + cy * PROP.punch * 0.5 / b.mass - PROP.punchLift / b.mass;
  b.by = by;
}

/** Bot helper: is a fighter rect at (x, y) inside a beam that is on or about to fire, or close to a saw or ball? */
export function dangerAt(w: World, x: number, y: number, hh: number, margin = 30): { kind: 'beamH' | 'beamV' | 'blade'; x: number; y: number } | null {
  for (const l of w.props.lasers) {
    if (l.state === 0) continue;
    const x0 = Math.min(l.sx, l.ex) - margin;
    const x1 = Math.max(l.sx, l.ex) + margin;
    const y0 = Math.min(l.sy, l.ey) - (l.dx ? PROP.laserHalf + 10 : margin);
    const y1 = Math.max(l.sy, l.ey) + (l.dx ? PROP.laserHalf + 10 : margin);
    if (x + HW > x0 && x - HW < x1 && y + hh > y0 && y - hh < y1) return { kind: l.dx ? 'beamH' : 'beamV', x: l.x, y: l.sy };
  }
  for (const s of w.props.saws) if (Math.hypot(s.x - x, s.y - y) < s.r + HW + hh * 0.6 + margin + 20) return { kind: 'blade', x: s.x, y: s.y };
  // Crushers: sample the path ahead, so the bot leaves before the impact.
  for (const k of w.props.bodies) {
    if (k.kind !== 'crusher' || !k.path) continue;
    for (const ahead of [0.15, 0.35]) {
      const [cx, cy] = pathAt(k.ox, k.oy, k.path, w.time + ahead);
      if (x + HW + margin > cx - k.hw && x - HW - margin < cx + k.hw && y + hh > cy - k.hh && y - hh < cy + k.hh) return { kind: 'blade', x: cx, y: cy };
    }
  }
  for (const b of w.props.balls) if (Math.hypot(b.x - x, b.y - y) < b.r + HW + hh * 0.6 + margin + 30) return { kind: 'blade', x: b.x, y: b.y };
  // Same prediction horizon as crushers; check current position as well.
  for (const ahead of [0, 0.15, 0.35]) {
    const t = w.time + ahead;
    for (const s of w.props.slabs) {
      const [cx, cy] = slabAt(s, t);
      if (Math.abs(cx - x) < PROP.slabHalfW + HW + margin && Math.abs(cy - y) < PROP.slabHalfH + hh) return { kind: 'blade', x: cx, y: cy };
    }
    for (const b of w.props.bars) {
      const q = barContact(b, barAngle(b, t), x, y, HW + margin, hh);
      if (q) return { kind: 'blade', x: q[0], y: q[1] };
    }
  }
  return null;
}
