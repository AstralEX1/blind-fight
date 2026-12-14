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
// At high latency a normal direction change can invalidate a long opponent extrapolation.
// Still snap discontinuities instead of sliding across the arena.
const REMOTE_SNAP_PX = 360;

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
  private arrival?: number;
  private jitter = 0;
  private direction = 0;
  private turnRisk = 0;
  private confirmedX = 0;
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
  onSnapshot(s: SnapIn, now?: number): Correction {
    // Compare delivery gaps with the actual number of ticks in each message.
    if (now !== undefined && this.arrival !== undefined) {
      const gap = now - this.arrival - (s.k - this.serverTick) * 1000 / 60;
      this.jitter = Math.max(this.jitter, Math.min(1, Math.abs(gap) / 60));
    }
    this.arrival = now;
    // Recent changes of direction make a long straight-line extrapolation less reliable.
    for (const input of s.ri) {
      const mx = input[0];
      if (Math.abs(mx) < 20) continue;
      if (this.direction * mx < 0) this.turnRisk = 1;
      this.direction = Math.sign(mx);
    }
    const w = this.world;
    const before = w.players.map((p) => ({ x: p.x, y: p.y }));
    this.log[this.you].push(...s.mi);
    this.log[(1 - this.you) as 0 | 1].push(...s.ri);
    this.pending = this.pending.filter((p) => p.seq > s.a);
    if (s.ri.length) this.remoteIn = unpackInput(s.ri[s.ri.length - 1]);
    applyWorld(w, s.w, this.template, this.crate0);
    this.confirmedX = w.players[1 - this.you].x;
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
      const o = this.off[i];
      o.x += dx;
      o.y += dy;
      // Include previous corrections: several snapshots can arrive in one render frame.
      const limit = isLocal ? SNAP_PX : REMOTE_SNAP_PX;
      const snap = Math.hypot(o.x, o.y) > limit;
      if (snap || !p.alive) {
        o.x = o.y = 0;
        if (snap) isLocal ? this.stats.snapsLocal++ : this.stats.snapsRemote++;
      }
    }
    const local = mag[this.you], remote = mag[1 - this.you];
    this.stats.corrLocal.push(local);
    this.stats.corrRemote.push(remote);
    return { tick: s.k, local, remote };
  }

  /** Per render frame: exponential decay of the visual offsets. */
  decay(dt: number): void {
    // Pending 60 Hz inputs measure actual prediction lead, including network stalls.
    // Keep the local body responsive. Give large remote corrections more time, then
    // shorten the tail as the displayed body approaches its predicted position.
    const lead = Math.min(1, this.pending.length / 14);
    this.jitter *= Math.exp(-dt / 0.25);
    this.turnRisk *= Math.exp(-dt / 0.35);
    for (const i of [0, 1] as const) {
      const o = this.off[i];
      const p = this.world.players[i];
      if (!p.alive) { o.x = o.y = 0; continue; }
      const distance = Math.hypot(o.x, o.y);
      const tau = i === this.you
        ? 0.04 + 0.04 * Math.min(1, distance / 100)
        : 0.045 + 0.02 * lead + 0.025 * this.jitter + 0.065 * Math.min(1, distance / 220);
      const k = Math.exp(-dt / tau);
      // Trim only unconfirmed running distance. Never reverse input, alter collisions
      // or extrapolate past a confirmed change of direction.
      const travel = p.x - this.confirmedX;
      const running = i !== this.you && p.lockT <= 0 && travel * this.remoteIn.mx > 0 && p.vx * this.remoteIn.mx > 0;
      const trim = running ? Math.max(-24, Math.min(24, travel * 0.25)) * this.turnRisk * lead : 0;
      o.x = o.x * k - trim * (1 - k);
      o.y *= k;
      if (Math.abs(o.x) < 0.05) o.x = 0;
      if (Math.abs(o.y) < 0.05) o.y = 0;
    }
  }
}
