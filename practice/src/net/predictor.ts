// Client-side prediction and reconciliation over the shared sim (pure: no network, no clock, no DOM).
// The client runs the WHOLE world forward with its own inputs at once and the opponent's last known input
// (held). Every server snapshot resets the world to the authoritative state and replays the inputs the server has
// not consumed yet. Position errors that this causes are folded into decaying visual offsets, so a correction
// slides instead of jumping. Used by the browser (net/client.ts) and by the latency harness (server/test).
import type { Stats } from '../sim/constants';
import type { MapData } from '../sim/map';
import { IDLE_INPUT, step } from '../sim/world';
import { makeBattleWorld } from '../sim/fight-runner';
import type { PlayerInput, SimEvent, World } from '../sim/world';
import { applyWorld, crateStartOf, type WorldSnap } from './snapshot';
import { quantize, unpackInput, type WireInput, packInput } from './protocol';

/** Corrections larger than this snap at once (a teleport-sized error, e.g. a missed respawn or knockback). */
export const SNAP_PX = 160;
/** Time constant of the visual smoothing of a correction (s). */
export const SMOOTH_S = 0.1;

export interface Correction { tick: number; local: number; remote: number }

export interface SnapIn { k: number; a: number; ri: WireInput[]; mi: WireInput[]; w: WorldSnap; ev?: SimEvent[] }

export class Predictor {
  world: World;
  /** Last client input seq produced (1-based; seq n is the input of predicted tick n). */
  seq = 0;
  /** Inputs sent but not yet consumed by the server. */
  pending: { seq: number; inp: PlayerInput }[] = [];
  remoteIn: PlayerInput = { ...IDLE_INPUT };
  /** Last authoritative server tick applied. */
  serverTick = 0;
  /** Visual offsets (px) per seat, added to the drawn position; they decay to 0. */
  off: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  /** Applied input log of this fight from the server, per seat (for the report replay). */
  log: [WireInput[], WireInput[]] = [[], []];
  readonly crate0: Uint8Array;
  readonly template: MapData;
  stats = { snaps: 0, replayed: 0, maxPending: 0, corrLocal: [] as number[], corrRemote: [] as number[], snapsLocal: 0, snapsRemote: 0 };

  constructor(public you: 0 | 1, map: MapData, st: [Stats, Stats], seed: number, battleN = 1) {
    this.world = makeBattleWorld(map, [{ ...st[0] }, { ...st[1] }], seed, battleN);
    // makeWorld clones the map, so `map` itself is the untouched template of the snapshot diff.
    this.template = map;
    this.crate0 = crateStartOf(this.world);
  }

  /** One fixed 60 Hz local tick. Returns the quantized input (to send) and the events of the predicted step. */
  localStep(raw: PlayerInput): { seq: number; wire: WireInput; events: SimEvent[] } {
    const inp = quantize(raw);
    const seq = ++this.seq;
    this.pending.push({ seq, inp });
    if (this.pending.length > this.stats.maxPending) this.stats.maxPending = this.pending.length;
    return { seq, wire: packInput(inp), events: this.simulate(inp) };
  }

  private simulate(mine: PlayerInput): SimEvent[] {
    const ins: [PlayerInput, PlayerInput] = this.you === 0 ? [mine, this.remoteIn] : [this.remoteIn, mine];
    const ev = step(this.world, ins);
    // Edge flags are per tick: a held remote input must not jump again on every predicted tick.
    if (this.remoteIn.jumpPressed) this.remoteIn = { ...this.remoteIn, jumpPressed: false };
    return ev;
  }

  /** Apply an authoritative snapshot, replay unconsumed inputs, smooth the visible error. */
  onSnapshot(s: SnapIn): Correction {
    const w = this.world;
    const before = w.players.map((p) => ({ x: p.x, y: p.y }));
    this.log[this.you].push(...s.mi);
    this.log[(1 - this.you) as 0 | 1].push(...s.ri);
    this.pending = this.pending.filter((p) => p.seq > s.a);
    if (s.ri.length) this.remoteIn = unpackInput(s.ri[s.ri.length - 1]);
    applyWorld(w, s.w, this.template, this.crate0);
    this.serverTick = s.k;
    // The last applied remote input carries its edge flag already consumed by the server.
    this.remoteIn = { ...this.remoteIn, jumpPressed: false };
    for (const p of this.pending) this.simulate(p.inp);
    this.stats.snaps++;
    this.stats.replayed += this.pending.length;
    const mag: [number, number] = [0, 0];
    for (const i of [0, 1] as const) {
      const p = w.players[i];
      const dx = before[i].x - p.x, dy = before[i].y - p.y;
      const m = Math.hypot(dx, dy);
      mag[i] = m;
      const isLocal = i === this.you;
      if (m > SNAP_PX || !p.alive) { this.off[i].x = 0; this.off[i].y = 0; if (m > SNAP_PX) isLocal ? this.stats.snapsLocal++ : this.stats.snapsRemote++; }
      else { this.off[i].x += dx; this.off[i].y += dy; }
    }
    const local = mag[this.you], remote = mag[1 - this.you];
    this.stats.corrLocal.push(local);
    this.stats.corrRemote.push(remote);
    return { tick: s.k, local, remote };
  }

  /** Per render frame: exponential decay of the visual offsets. */
  decay(dt: number): void {
    const k = Math.exp(-dt / SMOOTH_S);
    for (const o of this.off) {
      o.x *= k; o.y *= k;
      if (Math.abs(o.x) < 0.05) o.x = 0;
      if (Math.abs(o.y) < 0.05) o.y = 0;
    }
  }
}
