// Wire snapshot of the dynamic part of a World (sim/world.ts), for the authoritative PvP server and client prediction.
// Static parts are not sent: map kinds, rows, rules, prop definitions (`def`) and player `stats` (sent once per battle).
// Numbers go as JSON text (shortest round trip), so a decoded snapshot restores the exact bits on the client.
import type { MapData } from '../sim/map';
import type { Bullet, GunItem, Player, World } from '../sim/world';
import type { Body, Laser, Saw, Ball, Slab, Bar } from '../sim/props';

type NoStats<T> = Omit<T, 'stats'>;
type NoDef<T> = Omit<T, 'def'>;

export interface WorldSnap {
  p: [NoStats<Player>, NoStats<Player>];
  b: Bullet[];
  decoys: World['decoys'];
  nb: number;
  tm: number;
  ph: 0 | 1;
  lv: number;
  g: GunItem[];
  ng: number;
  ngt: number;
  r: [number, number, number];
  /** Cells whose solidity differs from the battle's template map: index list. */
  sf: number[];
  /** Crate hit points that differ from the start value: [index, hp] pairs flattened. */
  ch: number[];
  /** Props. */
  pb: Body[];
  pn: number;
  pl: NoDef<Laser>[];
  ps: NoDef<Saw>[];
  pa: NoDef<Ball>[];
  pd: NoDef<Slab>[];
  pr: NoDef<Bar>[];
  /** Crumble timers of the crumble cells, in `crumbleCells` order. */
  cr: number[];
  rt: number;
  /** Drop reach table (derived from the map at the first gun drop); sent once per battle per client. */
  rc?: [number[], number[]];
  /** 1 when the server's reach table is null (a crate broke): the client drops its own copy. */
  rn?: 1;
}

const noDef = <T extends { def: unknown }>(o: T): NoDef<T> => {
  const { def: _d, ...rest } = o;
  return rest;
};

/** Encodes the dynamic world state. `template` is the battle's map before any change; `withReach` adds the reach table. */
export function encodeWorld(w: World, template: MapData, crateStart: Uint8Array, withReach = false): WorldSnap {
  const sf: number[] = [];
  const solid = w.map.solid, t0 = template.solid;
  for (let i = 0; i < solid.length; i++) if (solid[i] !== t0[i]) sf.push(i);
  const ch: number[] = [];
  for (let i = 0; i < w.crateHp.length; i++) if (w.crateHp[i] !== crateStart[i]) ch.push(i, w.crateHp[i]);
  const pr = w.props;
  const s: WorldSnap = {
    p: [stripStats(w.players[0]), stripStats(w.players[1])],
    b: w.bullets,
    decoys: w.decoys,
    nb: w.nextBulletId,
    tm: w.time,
    ph: w.phase,
    lv: w.lavaY,
    g: w.guns,
    ng: w.nextGunId,
    ngt: w.nextGunT,
    r: [w.rngState, w.shotRngState, w.pickupRngState],
    sf,
    ch,
    pb: pr.bodies,
    pn: pr.nextId,
    pl: pr.lasers.map(noDef),
    ps: pr.saws.map(noDef),
    pa: pr.balls.map(noDef),
    pd: pr.slabs.map(noDef),
    pr: pr.bars.map(noDef),
    cr: pr.crumbleCells.map((i) => pr.crumble[i]),
    rt: pr.rainT,
  };
  if (!w.reach) s.rn = 1;
  else if (withReach) s.rc = [Array.from(w.reach[0]), Array.from(w.reach[1])];
  return s;
}

function stripStats(p: Player): NoStats<Player> {
  const { stats: _s, ...rest } = p;
  return rest;
}

/** Overwrites the dynamic state of `w` with a decoded snapshot. `w` must be built by makeWorld from the same map and stats. */
export function applyWorld(w: World, s: WorldSnap, template: MapData, crateStart: Uint8Array): void {
  for (let i = 0; i < 2; i++) {
    Object.assign(w.players[i], s.p[i]);
    // JSON turns Infinity into null ("never hit by the foe" in the kill-fact window).
    if ((w.players[i].sinceFoeHit as number | null) === null) w.players[i].sinceFoeHit = Infinity;
  }
  w.bullets = s.b.map((b) => ({ ...b }));
  w.decoys = s.decoys.map((d) => ({ ...d }));
  w.nextBulletId = s.nb;
  w.time = s.tm;
  w.phase = s.ph;
  w.lavaY = s.lv;
  w.guns = s.g.map((g) => ({ ...g }));
  w.nextGunId = s.ng;
  w.nextGunT = s.ngt;
  [w.rngState, w.shotRngState, w.pickupRngState] = s.r;
  w.map.solid.set(template.solid);
  for (const i of s.sf) w.map.solid[i] = template.solid[i] ? 0 : 1;
  w.crateHp.set(crateStart);
  for (let k = 0; k < s.ch.length; k += 2) w.crateHp[s.ch[k]] = s.ch[k + 1];
  const pr = w.props;
  pr.bodies = s.pb.map((b) => ({ ...b }));
  pr.nextId = s.pn;
  copyKeepDef(pr.lasers, s.pl);
  copyKeepDef(pr.saws, s.ps);
  copyKeepDef(pr.balls, s.pa);
  copyKeepDef(pr.slabs, s.pd);
  copyKeepDef(pr.bars, s.pr);
  pr.crumbleCells.forEach((i, k) => { pr.crumble[i] = s.cr[k]; });
  pr.rainT = s.rt;
  if (s.rn) w.reach = null;
  else if (s.rc) w.reach = [Int16Array.from(s.rc[0]), Int16Array.from(s.rc[1])];
}

/** Prop arrays keep their length and order for a whole battle (built once by initProps); only the dynamic fields change. */
function copyKeepDef<T extends { def: unknown }>(dst: T[], src: NoDef<T>[]): void {
  if (dst.length !== src.length) throw new Error(`snapshot prop count ${src.length} != local ${dst.length}`);
  for (let i = 0; i < dst.length; i++) Object.assign(dst[i], src[i]);
}

/** Crate hit points right after makeWorld (the reference for the `ch` diff). */
export function crateStartOf(w: World): Uint8Array {
  return w.crateHp.slice();
}

/** FNV-1a over the JSON of the full dynamic state: equal hash == equal bits (JSON numbers are shortest round trip). */
export function worldHash(w: World, template: MapData, crateStart: Uint8Array): string {
  const s = JSON.stringify(encodeWorld(w, template, crateStart, true));
  let h = 0x811c9dc5;
  for (let c = 0; c < s.length; c++) { h ^= s.charCodeAt(c); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
