// Field mechanics (research/17-map-variety.md): teleporter gates, black holes, wind gusts.
// Pure functions of the fixed step, World.time and positions. Nothing persists between steps:
// gate crossings compare the positions at the start of a step with the positions at its end. Fighters use
// gatePlayer (called by stepPlayer before the screen-edge check); bullets and guns use fieldsPre + stepFields.
import { COLS, DT, EDGE, MOVE, ROWS, TILE, WORLD_H, WORLD_W } from './constants';
import { K, kindAt, solidAt } from './map';
import type { MapData } from './map';
import { capsuleDist, kill, moveAxis } from './world';
import type { Player, SimEvent, World } from './world';

const HW = MOVE.hw;

/** A gate is a line segment: vertical at x = pos (span y0..y1) or horizontal at y = pos (span x0..x1), in px. */
export interface Gate { vertical: boolean; pos: number; s0: number; s1: number }
/** Something that crosses gate a inside its span comes out of gate b (same orientation), and the other way.
 * oneWay: only a -> b (a fighter that crosses b meets whatever lies past it, e.g. the screen edge). */
export interface GatePair { a: Gate; b: Gate; oneWay?: boolean }
/** Black hole: pulls fighters and bullets inside radius r; the core hurts fighters and absorbs bullets.
 * With `orbit` the hole circles (x, y) at radius orbit.r, one turn per orbit.period s, starting at angle orbit.phase. */
export interface Well { x: number; y: number; r: number; core: number; orbit?: { r: number; period: number; phase: number } }
/** Wind gusts: a cycle of `calm` s, `warn` s (render only) and `gust` s; the direction alternates every cycle. */
export interface Wind { calm: number; warn: number; gust: number; ground: number; air: number; bullet: number }
export interface FieldSet { gates: GatePair[]; wells: Well[]; wind: Wind | null }

// Values: not in sources, chosen (research/17 section 3).
export const FIELD = {
  wellR: 300, // px pull radius
  wellCore: 24, // px core radius
  wellPull: 1500, // px/s^2 on fighters at the centre (linear fall-off to 0 at r)
  wellPullBullet: 5200, // px/s^2 on bullets at the centre
  wellDamage: 40,
  wellLaunch: 900, // px/s away from the core
  windRamp: 0.3, // s up and down
  windShelter: 3, // tiles: a solid cell this close upwind, at chest height, blocks the gust
};
export const WIND: Wind = { calm: 3.2, warn: 0.8, gust: 2, ground: 120, air: 220, bullet: 900 };

const REG = new Map<string, FieldSet>();

/** Registers the fields of a map (by map name; a map reused in another world keeps them). */
export function setFields(name: string, f: Partial<FieldSet>): void {
  REG.set(name, { gates: f.gates ?? [], wells: f.wells ?? [], wind: f.wind ?? null });
}
export function fieldsOf(m: MapData): FieldSet | undefined {
  return REG.get(m.name);
}

// ---- helpers for map authors (tile units) ----
/** Vertical gate at x = (c + dx) tiles, spanning rows r .. r + len - 1. */
export function vgate(c: number, r: number, len: number, dx = 0.5): Gate {
  return { vertical: true, pos: (c + dx) * TILE, s0: r * TILE, s1: (r + len) * TILE };
}
/** Horizontal gate at y = r tiles (top edge of row r), spanning columns c .. c + len - 1. */
export function hgate(c: number, r: number, len: number): Gate {
  return { vertical: false, pos: r * TILE, s0: c * TILE, s1: (c + len) * TILE };
}
/** Mirror image of a gate around the vertical centre line. */
export function mirrorGate(g: Gate): Gate {
  return g.vertical ? { ...g, pos: WORLD_W - g.pos } : { ...g, s0: WORLD_W - g.s1, s1: WORLD_W - g.s0 };
}
/** Black hole centred on the grid point (c, r) in tiles (fractions allowed). */
export function well(c: number, r: number, orbit?: Well['orbit']): Well {
  return { x: c * TILE, y: r * TILE, r: FIELD.wellR, core: FIELD.wellCore, orbit };
}
/** Where a black hole is at time t (a pure function of t: no state). */
export function wellAt(h: Well, t: number): { x: number; y: number; r: number; core: number } {
  if (!h.orbit) return h;
  const a = h.orbit.phase + (t / h.orbit.period) * Math.PI * 2;
  return { x: h.x + Math.cos(a) * h.orbit.r, y: h.y + Math.sin(a) * h.orbit.r, r: h.r, core: h.core };
}

// ---- wind ----
/** Wind at time t: dir (+1 right, -1 left), s = strength 0..1, warn = 0..1 during the warning (render). */
export function windAt(wind: Wind, t: number): { dir: 1 | -1; s: number; warn: number } {
  const period = wind.calm + wind.warn + wind.gust;
  const cyc = Math.floor(t / period);
  const ph = t - cyc * period;
  const dir: 1 | -1 = cyc % 2 === 0 ? 1 : -1;
  const g0 = wind.calm + wind.warn;
  const ramp = FIELD.windRamp;
  let s = 0;
  if (ph >= g0) s = Math.min(1, (ph - g0) / ramp, (period - ph) / ramp);
  const warn = ph >= wind.calm && ph < g0 ? (ph - wind.calm) / wind.warn : 0;
  return { dir, s: Math.max(0, s), warn };
}

/** A solid cell up to FIELD.windShelter tiles upwind of the fighter's chest blocks the gust. */
function sheltered(map: MapData, p: Player, dir: 1 | -1): boolean {
  const r = Math.floor((p.y - p.hh * 0.3) / TILE);
  if (r < 0 || r >= ROWS) return false;
  const c0 = Math.floor(p.x / TILE);
  for (let k = 1; k <= FIELD.windShelter; k++) {
    const c = c0 - dir * k;
    if (c < 0 || c >= COLS) return false;
    if (map.solid[r * COLS + c] === 1) return true;
  }
  return false;
}

/** Bot help: move away from black hole cores; during a gust, lean against it when the ground ends downwind. */
export function fieldSteer(w: World, p: Player, mx: number): number {
  const f = fieldsOf(w.map);
  if (!f || !p.alive) return mx;
  for (const h0 of f.wells) {
    const h = wellAt(h0, w.time);
    const dx = p.x - h.x;
    if (Math.hypot(dx, p.y - h.y) < h.core + 120) return dx >= 0 ? 1 : -1;
  }
  if (f.wind) {
    const wd = windAt(f.wind, w.time);
    if (wd.s > 0 || wd.warn > 0.6) {
      const feet = p.y + p.hh;
      const ahead = p.x + wd.dir * TILE * 1.6;
      if (ahead < 70 || ahead > WORLD_W - 70 || !solidAt(w.map, ahead, feet + 20)) return -wd.dir;
    }
  }
  return mx;
}

// ---- gates ----
function boxFree(map: MapData, x: number, y: number, hw: number, hh: number): boolean {
  const e = 0.01;
  const c0 = Math.floor((x - hw + e) / TILE);
  const c1 = Math.floor((x + hw - e) / TILE);
  const r0 = Math.floor((y - hh + e) / TILE);
  const r1 = Math.floor((y + hh - e) / TILE);
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= ROWS) continue;
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= COLS) continue;
      if (map.solid[r * COLS + c] === 1) return false;
    }
  }
  return true;
}

/**
 * Where a move from (px, py) to (nx, ny) comes out when it crosses gate `from` inside its span; null if it does not.
 * The exit keeps the offset along the span and the overshoot past the line.
 */
function cross(from: Gate, to: Gate, px: number, py: number, nx: number, ny: number): { x: number; y: number } | null {
  const a0 = from.vertical ? px - from.pos : py - from.pos;
  const a1 = from.vertical ? nx - from.pos : ny - from.pos;
  if (!((a0 < 0 && a1 >= 0) || (a0 >= 0 && a1 < 0))) return null;
  const k = a0 / (a0 - a1); // 0..1 along the move where it meets the line
  const along = from.vertical ? py + (ny - py) * k : px + (nx - px) * k;
  if (along < from.s0 || along > from.s1) return null;
  const t = (along - from.s0) / (from.s1 - from.s0);
  const outAlong = to.s0 + t * (to.s1 - to.s0);
  const rest = from.vertical ? ny - along : nx - along; // movement along the span after the crossing
  return from.vertical ? { x: to.pos + a1, y: outAlong + rest } : { x: outAlong + rest, y: to.pos + a1 };
}

/** Exit of a move through either gate of a pair (only a -> b on a one-way pair); null if it crosses neither. */
function through(g: GatePair, px: number, py: number, nx: number, ny: number): { x: number; y: number } | null {
  return cross(g.a, g.b, px, py, nx, ny) ?? (g.oneWay ? null : cross(g.b, g.a, px, py, nx, ny));
}

/** Bullet and gun positions at the start of a step (for gate crossings); null on maps without gates. */
export interface FieldsPre { bullets: Map<number, [number, number]>; guns: Map<number, number> }

export function fieldsPre(w: World): FieldsPre | null {
  const f = fieldsOf(w.map);
  if (!f || !f.gates.length) return null;
  const bullets = new Map<number, [number, number]>();
  for (const bl of w.bullets) bullets.set(bl.id, [bl.x, bl.y]);
  const guns = new Map<number, number>();
  for (const g of w.guns) guns.set(g.id, g.y);
  return { bullets, guns };
}

/**
 * Moves a fighter through a gate it crossed this step (from (x0, y0), its position at the start of stepPlayer).
 * stepPlayer calls this before the screen-edge check: a gate near a screen edge wraps the fighter before the edge
 * can hurt it, even when one step moves the body past the edge.
 */
export function gatePlayer(w: World, p: Player, x0: number, y0: number, ev: SimEvent[]): void {
  const f = fieldsOf(w.map);
  if (!f || !f.gates.length) return;
  for (const g of f.gates) {
    const o = through(g, x0, y0, p.x, p.y);
    if (!o || !boxFree(w.map, o.x, o.y, HW, p.hh)) continue;
    if (o.y - p.hh < 0 || o.y + p.hh > WORLD_H || o.x - HW < 0 || o.x + HW > WORLD_W) continue;
    ev.push({ t: 'gate', who: p.id, x: p.x, y: p.y, x2: o.x, y2: o.y });
    p.x = o.x;
    p.y = o.y;
    p.grounded = false;
    return;
  }
}

/** True if a solid or soft cell lies in the column under (x, y): a gun that comes out there lands, not falls out. */
function floorUnder(map: MapData, x: number, y: number): boolean {
  const c = Math.floor(x / TILE);
  if (c < 0 || c >= COLS) return false;
  for (let r = Math.max(0, Math.floor(y / TILE)); r < ROWS; r++) {
    if (map.solid[r * COLS + c] === 1 || kindAt(map, c, r) === K.SOFT) return true;
  }
  return false;
}

/** Applies gates, black holes and wind after the fighters, guns and bullets moved this step. */
export function stepFields(w: World, pre: FieldsPre | null, ev: SimEvent[]): void {
  const f = fieldsOf(w.map);
  if (!f) return;
  const map = w.map;

  // Gates (fighters went through theirs in stepPlayer, see gatePlayer).
  if (pre) {
    for (const b of w.bullets) {
      const q = pre.bullets.get(b.id);
      if (!q) continue;
      for (const g of f.gates) {
        const o = through(g, q[0], q[1], b.x, b.y);
        if (!o || !boxFree(map, o.x, o.y, 2, 2)) continue;
        ev.push({ t: 'gate', who: -1, x: b.x, y: b.y, x2: o.x, y2: o.y });
        b.x = o.x;
        b.y = o.y;
        break;
      }
    }
    for (const gi of w.guns) {
      const y0 = pre.guns.get(gi.id);
      if (y0 === undefined || gi.landed) continue;
      for (const g of f.gates) {
        const o = through(g, gi.x, y0, gi.x, gi.y);
        // A falling gun only goes through when it lands at the exit: a fresh drop that falls through a sky gate would
        // come out of a pit gate and fall out of the world, so it falls past the sky gate instead.
        if (!o || !boxFree(map, o.x, o.y, 8, 8) || !floorUnder(map, o.x, o.y)) continue;
        ev.push({ t: 'gate', who: -2, x: gi.x, y: gi.y, x2: o.x, y2: o.y });
        gi.x = o.x;
        gi.y = o.y;
        break;
      }
    }
  }

  // Black holes: pull (velocity, used from the next step), core contact, bullets absorbed.
  if (f.wells.length) {
    const wells = f.wells.map((h) => wellAt(h, w.time));
    for (const p of w.players) {
      if (!p.alive) continue;
      for (const h of wells) {
        const dx = h.x - p.x;
        const dy = h.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < h.r) {
          const a = FIELD.wellPull * (1 - d / h.r) * DT;
          p.vx += (dx / d) * a;
          p.vy += (dy / d) * a;
        }
        if (p.edgeCd > 0 || capsuleDist(p, h.x, h.y) > h.core + HW) continue;
        const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
        const ux = -dx / d;
        const uy = -dy / d;
        p.vx = ux * FIELD.wellLaunch;
        p.vy = uy * FIELD.wellLaunch - 200;
        p.grounded = false;
        p.edgeCd = EDGE.cooldown;
        p.lockT = EDGE.lock * 0.5;
        const dmg = blocked ? 0 : FIELD.wellDamage;
        p.hp -= dmg;
        ev.push({ t: 'hazard', p: p.id, x: h.x, y: h.y, dmg, blocked });
        if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: 'world' });
        break;
      }
    }
    const keep = [];
    for (const b of w.bullets) {
      let gone = false;
      for (const h of wells) {
        const dx = h.x - b.x;
        const dy = h.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < h.core) {
          gone = true;
          ev.push({ t: 'gate', who: -3, x: b.x, y: b.y, x2: h.x, y2: h.y });
          break;
        }
        if (d < h.r) {
          const a = FIELD.wellPullBullet * (1 - d / h.r) * DT;
          b.vx += (dx / d) * a;
          b.vy += (dy / d) * a;
        }
      }
      if (!gone) keep.push(b);
    }
    w.bullets = keep;
  }

  // Wind gusts: carry fighters through collision, push bullets.
  if (f.wind) {
    const { dir, s } = windAt(f.wind, w.time);
    if (s > 0) {
      for (const p of w.players) {
        if (!p.alive || sheltered(map, p, dir)) continue;
        moveAxis(w, p, dir * s * (p.grounded ? f.wind.ground : f.wind.air) * DT, 0);
      }
      for (const b of w.bullets) b.vx += dir * s * f.wind.bullet * DT;
    }
  }
}
