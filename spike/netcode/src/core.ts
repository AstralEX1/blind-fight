// Shared by server, browser client and harness. Sim is imported unchanged from game/src/sim (path import, no copy).
import { DT, baseStats } from '../../../game/src/sim/constants';
import type { Stats } from '../../../game/src/sim/constants';
import { MAPS } from '../../../game/src/sim/map';
import { IDLE_INPUT, makeWorld, step } from '../../../game/src/sim/world';
import type { PlayerInput, SimEvent, World } from '../../../game/src/sim/world';

export { DT, IDLE_INPUT, MAPS, baseStats, makeWorld, step };
export type { PlayerInput, SimEvent, World, Stats };

export const SNAP_EVERY = 2; // snapshot every 2 sim ticks = 30 Hz

/** Wire format of one input: [mx, flags, aim]. flags: 1 jumpHeld, 2 jumpPressed, 4 fire, 8 block, 16 crouch. */
export type WireInput = [number, number, number];

export function quantize(i: PlayerInput): PlayerInput {
  return { ...i, mx: Math.round(i.mx * 100) / 100, aim: Math.round(i.aim * 1000) / 1000 };
}
export function packInput(i: PlayerInput): WireInput {
  return [i.mx, (i.jumpHeld ? 1 : 0) | (i.jumpPressed ? 2 : 0) | (i.fire ? 4 : 0) | (i.block ? 8 : 0) | (i.crouch ? 16 : 0), i.aim];
}
export function unpackInput(w: WireInput): PlayerInput {
  const f = w[1];
  return { mx: w[0], jumpHeld: !!(f & 1), jumpPressed: !!(f & 2), fire: !!(f & 4), block: !!(f & 8), crouch: !!(f & 16), aim: w[2] };
}

// Player fields except `stats` (sent once in hello). Bullets and counters go whole.
export function serializeWorld(w: World) {
  return {
    p: w.players.map((p) => {
      const { stats: _s, ...rest } = p;
      return rest;
    }),
    b: w.bullets,
    nb: w.nextBulletId,
    tm: w.time,
  };
}
export type WorldSnap = ReturnType<typeof serializeWorld>;

export function applyWorld(w: World, s: WorldSnap): void {
  for (let i = 0; i < 2; i++) Object.assign(w.players[i], s.p[i]);
  w.bullets = s.b.map((b) => ({ ...b }));
  w.nextBulletId = s.nb;
  w.time = s.tm;
}

export interface SnapMsg {
  t: 's';
  k: number; // server tick
  a: number; // last input seq of YOU the server consumed
  ri: WireInput; // the other player's last input (used as held input during replay)
  rd: number; // round counter
  w: WorldSnap;
  ev?: SimEvent[];
}

export interface Correction { mag: number; snapped: boolean }

/** Client prediction of the local player + replay after each snapshot. Pure, no network, no clock. */
export class Predictor {
  world: World;
  seq = 0;
  pending: { seq: number; inp: PlayerInput }[] = [];
  remoteIn: PlayerInput = { ...IDLE_INPUT };
  round = 0;
  /** Visual smoothing offset (px) added to the predicted local position; decays to 0. */
  offX = 0;
  offY = 0;
  constructor(public you: 0 | 1, mapIdx: number, stats: [Stats, Stats]) {
    this.world = makeWorld(MAPS[mapIdx], stats);
  }
  /** One fixed local step. Call at exactly 60 Hz. Returns the wire input to send. */
  localStep(raw: PlayerInput): { seq: number; inp: PlayerInput } {
    const inp = quantize(raw);
    const rec = { seq: ++this.seq, inp };
    this.pending.push(rec);
    this.simulate(inp);
    return rec;
  }
  private simulate(mine: PlayerInput): SimEvent[] {
    const ins: [PlayerInput, PlayerInput] = this.you === 0 ? [mine, this.remoteIn] : [this.remoteIn, mine];
    return step(this.world, ins);
  }
  onSnapshot(s: SnapMsg): Correction {
    const me = this.world.players[this.you];
    const ox = me.x, oy = me.y;
    this.pending = this.pending.filter((p) => p.seq > s.a);
    this.remoteIn = unpackInput(s.ri);
    applyWorld(this.world, s.w);
    this.round = s.rd;
    for (const p of this.pending) this.simulate(p.inp);
    const dx = ox - me.x, dy = oy - me.y;
    const mag = Math.hypot(dx, dy);
    const snapped = mag > 120;
    if (snapped) { this.offX = 0; this.offY = 0; }
    else { this.offX += dx; this.offY += dy; }
    return { mag, snapped };
  }
  /** Call per render frame with frame dt in seconds: exponential decay, ~100 ms time constant. */
  decay(dt: number): void {
    const k = Math.exp(-dt / 0.1);
    this.offX *= k; this.offY *= k;
    if (Math.abs(this.offX) < 0.01) this.offX = 0;
    if (Math.abs(this.offY) < 0.01) this.offY = 0;
  }
}

/** Remote-player interpolation buffer: render `delayMs` in the past using local arrival times. */
export class Interp {
  buf: { t: number; x: number; y: number; aim: number }[] = [];
  push(t: number, x: number, y: number, aim: number) {
    this.buf.push({ t, x, y, aim });
    while (this.buf.length > 30) this.buf.shift();
  }
  at(now: number, delayMs = 80): { x: number; y: number; aim: number } | null {
    const rt = now - delayMs;
    const b = this.buf;
    if (!b.length) return null;
    if (rt <= b[0].t) return b[0];
    for (let i = 1; i < b.length; i++) {
      if (b[i].t >= rt) {
        const a = b[i - 1], c = b[i];
        const f = (rt - a.t) / Math.max(1, c.t - a.t);
        return { x: a.x + (c.x - a.x) * f, y: a.y + (c.y - a.y) * f, aim: c.aim };
      }
    }
    return b[b.length - 1]; // starved: hold last (no extrapolation)
  }
}
