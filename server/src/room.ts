// One lobby = one room: two seats, the match flow and the authoritative 60 Hz fight.
// Transport-free: a seat talks through `Conn`, so the same Room runs behind real WebSockets (server.ts) and
// behind simulated links with latency and loss (test/harness.ts).
import { randomBytes, randomInt } from 'node:crypto';
import { DT } from '../../game/src/sim/constants';
import { IDLE_INPUT, makeWorld, step } from '../../game/src/sim/world';
import type { PlayerInput, SimEvent, World } from '../../game/src/sim/world';
import type { MapData } from '../../game/src/sim/map';
import { hopDistances } from '../../game/src/sim/nav';
import { TILE } from '../../game/src/sim/constants';
import { MatchFlow, type FightSetup } from '../../game/src/net/match';
import { END_S, INTRO_S, PICK_S, RECONNECT_S, SNAP_EVERY, packInput, unpackInput, isWireInput } from '../../game/src/net/protocol';
import type { ClientMsg, LobbyState, SeatInfo, ServerMsg, WireInput } from '../../game/src/net/protocol';
import { crateStartOf, encodeWorld } from '../../game/src/net/snapshot';
import { SnapDiffer } from '../../game/src/net/delta';
import { KillTracker, buildReport, type FightReport } from '../../game/src/net/report';
import { verifyReportSig, boundIds } from '../../game/src/net/sign';

export interface Conn { send(m: ServerMsg): void; close(): void }

const HZ = Math.round(1 / DT);
/** Jitter buffer depth limit (ticks). */
const MAX_WANT = 4;
/** Consecutive ticks without input after which a seat's held input is dropped to idle (250 ms). */
const STALE_TICKS = 15;
const MAX_QUEUE = 40;
/** A connected seat that sends no input for this long in a live fight (tab hidden, phone locked) counts as away:
 *  the fight freezes and the reconnect grace runs, exactly as for a dropped socket. */
const AWAY_S = 3;

interface Seat {
  info: SeatInfo;
  token: string;
  conn: Conn | null;
  q: { seq: number; inp: PlayerInput }[];
  last: PlayerInput;
  ack: number;
  want: number;
  calm: number;
  over: number;
  hungry: boolean;
  starveN: number;
  /** Live-fight ticks since the last input message; `away` = treated as offline. */
  silentT: number;
  away: boolean;
  applied: WireInput[];
  sentApplied: number;
  offlineT: number;
  rematch: boolean;
  msgs: number;
  /** Delta base of this seat (reset = next snapshot is full). */
  differ: SnapDiffer;
}

export interface RoomStats { ticks: number; stepMs: number; maxStepMs: number; starved: number; skipped: number; bytesOut: number; msgsOut: number }

type Phase = 'waiting' | 'intro' | 'fight' | 'ending' | 'pick' | 'over';

export class Room {
  phase: Phase = 'waiting';
  seats: [Seat | null, Seat | null] = [null, null];
  flow: MatchFlow | null = null;
  fight: (FightSetup & { sim: World; template: MapData; crate0: Uint8Array; tick: number; deathTick: number; kills: KillTracker; ev: SimEvent[]; reachSent: unknown; report?: FightReport; sigs: [string | null, string | null] }) | null = null;
  timer = 0;
  pickFor: { loser: 0 | 1; options: string[] } | null = null;
  reports: FightReport[] = [];
  stats: RoomStats = { ticks: 0, stepMs: 0, maxStepMs: 0, starved: 0, skipped: 0, bytesOut: 0, msgsOut: 0 };
  createdAt = Date.now();
  lastActive = Date.now();
  /** Test hook: called for every input the fight consumes (seat, client seq, server tick). */
  onApply: ((seat: 0 | 1, seq: number, tick: number, inp: PlayerInput) => void) | null = null;
  /** Send snapshot deltas (false = always full state; for A/B in the harness). */
  delta = true;
  /** Snapshot every N ticks (1 = 60 Hz). */
  snapEvery = SNAP_EVERY;
  /** Fixed seed for tests (harness): same match every run. */
  seedOverride: number | null = null;
  /** EIP-712 domain fields used to verify report signatures (chain id, contract). */
  /** The last fight's end message, resent to a seat that resumes before it saw it. */
  lastEnd: Extract<ServerMsg, { t: 'end' }> | null = null;
  /** On-chain match id bound by the host ('' = not bound; reports are signed over the placeholder id). */
  boundId = '';
  domain = { chainId: 11155111, contract: '0x0000000000000000000000000000000000000000' };

  constructor(public code: string) {}

  static newCode(): string {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += A[randomInt(A.length)];
    return s;
  }

  // ---------- lobby ----------

  state(): LobbyState {
    return this.phase === 'waiting' ? 'waiting' : this.phase === 'over' ? 'over' : 'playing';
  }

  /** Adds a player. Returns the seat index or null when full. */
  addSeat(conn: Conn, name: string, look: unknown, addr: string | undefined): 0 | 1 | null {
    const i = this.seats[0] ? (this.seats[1] ? null : 1) : 0;
    if (i === null) return null;
    this.seats[i] = {
      info: { name: clean(name), look, addr: typeof addr === 'string' && /^0x[0-9a-fA-F]{40}$/.test(addr) ? addr : undefined, online: true },
      token: randomBytes(16).toString('hex'), conn, q: [], last: { ...IDLE_INPUT }, ack: 0, want: 1, calm: 0, over: 0, hungry: false, starveN: 0, silentT: 0, away: false,
      applied: [], sentApplied: 0, offlineT: 0, rematch: false, msgs: 0, differ: new SnapDiffer(),
    };
    this.broadcastLobby();
    if (this.seats[0] && this.seats[1]) this.startMatch();
    return i;
  }

  resume(conn: Conn, token: string): 0 | 1 | null {
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && s.token === token) {
        if (s.conn && s.conn !== conn) s.conn.close();
        s.conn = conn;
        s.info.online = true;
        s.offlineT = 0;
        s.away = false;
        s.silentT = 0;
        s.q = [];
        this.sendLobby(i);
        this.broadcast({ t: 'peer', seat: i, online: true, graceS: 0 });
        // a seat that dropped across a fight end still needs that fight's report to verify and sign it
        if (this.lastEnd && this.phase !== 'fight' && this.phase !== 'intro') this.send(i, this.lastEnd);
        // Bring the returning seat to the current state.
        if (this.fight && (this.phase === 'intro' || this.phase === 'fight' || this.phase === 'ending')) this.sendFight(i, true);
        if (this.phase === 'pick' && this.pickFor) this.send(i, { t: 'pick', seat: this.pickFor.loser, options: this.pickFor.options, deadlineS: Math.max(1, (PICK_S * HZ - this.timer) / HZ) });
        if (this.phase === 'over' && this.flow?.winner != null) this.send(i, { t: 'over', winner: this.flow.winner, score: this.flow.score(), reason: 'won' });
        return i;
      }
    }
    return null;
  }

  /** True if `conn` is the seat's current connection (a superseded socket's late messages are ignored). */
  owns(seat: 0 | 1, conn: Conn): boolean { return this.seats[seat]?.conn === conn; }

  drop(conn: Conn): void {
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && s.conn === conn) {
        s.conn = null;
        s.info.online = false;
        if (this.phase === 'waiting') { this.seats[i] = null; this.broadcastLobby(); return; }
        this.broadcast({ t: 'peer', seat: i, online: false, graceS: RECONNECT_S });
      }
    }
  }

  empty(): boolean {
    return !this.seats.some((s) => s?.conn);
  }

  // ---------- messages ----------

  onMessage(seatIdx: 0 | 1, m: ClientMsg): void {
    const s = this.seats[seatIdx];
    if (!s) return;
    this.lastActive = Date.now();
    s.msgs++;
    switch (m.t) {
      case 'in': {
        if (!this.fight || m.n !== this.fight.n || !Array.isArray(m.i) || m.i.length > 8) return;
        s.silentT = 0;
        if (s.away) { s.away = false; s.info.online = true; s.offlineT = 0; this.broadcast({ t: 'peer', seat: seatIdx, online: true, graceS: 0 }); }
        const first = Number.isInteger(m.s) && m.s > 0 ? m.s : 0;
        if (!first || first > s.ack + 600) return; // no seq, or a jump far past anything this seat sent
        m.i.forEach((w, k) => {
          const seq = first + k;
          if (seq <= s.ack || s.q.some((x) => x.seq === seq)) return; // duplicate or already consumed
          if (isWireInput(w)) s.q.push({ seq, inp: unpackInput(w) });
        });
        s.q.sort((a, b) => a.seq - b.seq);
        if (s.q.length > MAX_QUEUE) s.q.splice(0, s.q.length - MAX_QUEUE);
        return;
      }
      case 'pick': {
        if (this.phase !== 'pick' || !this.pickFor || this.pickFor.loser !== seatIdx) return;
        if (!this.pickFor.options.includes(m.card)) return;
        this.applyPick(m.card);
        return;
      }
      case 'rematch': {
        if (this.phase !== 'over') return;
        s.rematch = true;
        this.broadcast({ t: 'rematch', seats: [!!this.seats[0]?.rematch, !!this.seats[1]?.rematch] });
        if (this.seats[0]?.rematch && this.seats[1]?.rematch) this.startMatch();
        return;
      }
      case 'sign': {
        const rep = this.reports.find((r) => r.n === m.n);
        const f = this.fight;
        if (!rep || typeof m.sig !== 'string') return;
        const sigs = f && f.n === m.n ? f.sigs : null;
        const ok = s.info.addr ? verifyReportSig(rep, this.domain, m.sig, s.info.addr) : false;
        if (!ok) return;
        if (sigs) sigs[seatIdx] = m.sig;
        (rep as FightReport & { sigs?: [string | null, string | null] }).sigs ??= [null, null];
        (rep as FightReport & { sigs: [string | null, string | null] }).sigs[seatIdx] = m.sig;
        this.broadcast({ t: 'signed', n: m.n, sigs: (rep as FightReport & { sigs: [string | null, string | null] }).sigs });
        return;
      }
      case 'ping':
        this.send(seatIdx, { t: 'pong', c: m.c, srv: Date.now() });
        return;
      case 'bind': {
        // Once per match, by the host (A1: seat A calls createPvP). Signatures over the placeholder id are dropped.
        if (seatIdx !== 0 || this.boundId || typeof m.id !== 'string' || !/^[0-9]{1,78}$/.test(m.id)) return;
        this.boundId = m.id;
        boundIds.set(this.code, BigInt(m.id));
        for (const r of this.reports) (r as FightReport & { sigs?: unknown }).sigs = [null, null];
        if (this.fight) this.fight.sigs = [null, null];
        this.broadcast({ t: 'bound', id: m.id });
        return;
      }
      case 'leave':
        this.forfeit(seatIdx);
        return;
    }
  }

  // ---------- match ----------

  private startMatch(): void {
    for (const s of this.seats) if (s) s.rematch = false;
    // a rematch is a new on-chain match: it needs a new bind
    this.boundId = '';
    this.lastEnd = null;
    boundIds.delete(this.code);
    this.flow = new MatchFlow(this.seedOverride ?? randomInt(2 ** 31));
    this.reports = [];
    this.broadcastLobby();
    this.startFight();
  }

  private startFight(): void {
    const setup = this.flow!.nextFight();
    const world = makeWorld(setup.map, setup.stats, setup.seed);
    // Warm the drop-reach cache during the intro (an 18 ms BFS per spawn would otherwise land inside a fight tick).
    for (const sp of setup.map.spawns) hopDistances(world.map, Math.floor(sp.x / TILE), Math.floor(sp.y / TILE));
    this.fight = { ...setup, sim: world, template: setup.map, crate0: crateStartOf(world), tick: 0, deathTick: -1, kills: new KillTracker(), ev: [], reachSent: null, sigs: [null, null] };
    for (const s of this.seats) if (s) { s.q = []; s.ack = 0; s.last = { ...IDLE_INPUT }; s.hungry = false; s.over = 0; s.applied = []; s.sentApplied = 0; s.differ.reset(); s.silentT = 0; }
    this.phase = 'intro';
    this.timer = 0;
    for (const i of [0, 1] as const) this.sendFight(i, false);
  }

  private sendFight(i: 0 | 1, resume: boolean): void {
    const f = this.fight!;
    this.send(i, {
      t: 'fight', n: f.n, worldId: f.world.id, map: f.map.name, seed: f.seed, stats: f.stats,
      cards: [[...this.flow!.picked[0]], [...this.flow!.picked[1]]], score: this.flow!.score(), introS: resume ? 0 : INTRO_S,
      newWorld: f.newWorld, worldN: f.worldN, ...(resume ? { at: this.seats[i]!.applied.length } : {}),
    });
    if (resume) {
      const s = this.seats[i]!;
      s.sentApplied = 0; // resend the whole applied-input log with the next snapshot
      // the resumed client starts a new Predictor (seq from 1): restart this seat's input sequence with it
      // and never repeat the old connection's held input: the seat stands idle until the new inputs arrive
      s.ack = 0; s.q = []; s.hungry = false; s.starveN = 0; s.last = { ...IDLE_INPUT, aim: s.last.aim, crouch: false };
      s.differ.reset(); // and a full state
    }
  }

  private applyPick(card: string): void {
    const p = this.pickFor!;
    this.flow!.give(p.loser, card);
    this.broadcast({ t: 'picked', seat: p.loser, card });
    this.pickFor = null;
    this.startFight();
  }

  private forfeit(loser: 0 | 1): void {
    if (this.phase === 'over' || this.phase === 'waiting' || !this.flow) return;
    const winner = (1 - loser) as 0 | 1;
    this.flow.winner = winner;
    this.phase = 'over';
    this.broadcast({ t: 'over', winner, score: this.flow.score(), reason: 'forfeit' });
  }

  // ---------- 60 Hz ----------

  tick(): void {
    // Reconnect grace: a fight freezes while a seat is offline; after RECONNECT_S the other seat wins.
    let offline = false;
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && (!s.conn || s.away) && this.phase !== 'waiting' && this.phase !== 'over') {
        offline = true;
        if (++s.offlineT > RECONNECT_S * HZ) { this.forfeit(i); return; }
      }
    }
    if (offline && (this.phase === 'fight' || this.phase === 'ending' || this.phase === 'intro')) return;
    if (this.phase === 'fight') {
      for (const i of [0, 1] as const) {
        const s = this.seats[i];
        if (s && s.conn && !s.away && ++s.silentT > AWAY_S * HZ) {
          s.away = true; s.info.online = false;
          this.broadcast({ t: 'peer', seat: i, online: false, graceS: RECONNECT_S });
        }
      }
    }
    this.timer++;
    if (this.phase === 'intro' && this.timer >= INTRO_S * HZ) { this.phase = 'fight'; this.timer = 0; }
    else if (this.phase === 'fight' || this.phase === 'ending') this.stepFight();
    else if (this.phase === 'pick' && this.pickFor && this.timer >= PICK_S * HZ) this.applyPick(this.pickFor.options[0]);
  }

  private takeInput(s: Seat, idx: 0 | 1): PlayerInput {
    // Adaptive jitter buffer. `want` = target queue depth in ticks (1..MAX_WANT). A starved tick repeats the held
    // input and raises `want`; a queue above target is drained by consuming 2 inputs in one tick; `want` falls
    // back after 5 s without starvation. Lower depth = less delay before the opponent sees the input.
    if (++s.calm > 300 && s.want > 1) { s.want--; s.calm = 0; }
    let n = 1;
    if (s.q.length > s.want + 1) s.over = 30;
    else if (s.q.length === s.want + 1) s.over++;
    else s.over = 0;
    if (s.over >= 30) { n = 2; this.stats.skipped++; if (s.q.length <= s.want + 2) s.over = 0; }
    let cur: PlayerInput | null = null;
    for (let k = 0; k < n && s.q.length; k++) {
      const r = s.q.shift()!;
      // merge the edge flag of a skipped input so a jump press is never lost
      cur = cur ? { ...r.inp, jumpPressed: cur.jumpPressed || r.inp.jumpPressed } : r.inp;
      s.ack = r.seq;
      this.onApply?.(idx, r.seq, this.fight!.tick + 1, r.inp);
    }
    if (cur) { s.last = cur; s.hungry = false; s.starveN = 0; }
    else {
      // Starved: repeat the held input without a new edge. After STALE_TICKS without input (tab hidden, phone
      // locked, connection stalled) the seat goes idle, so a held run/fire never continues on its own.
      s.last = ++s.starveN > STALE_TICKS ? { ...IDLE_INPUT, aim: s.last.aim, crouch: false } : { ...s.last, jumpPressed: false };
      this.stats.starved++;
      // one step deeper per starvation episode (not per starved tick); no stall before the first input arrives
      if (s.ack > 0 && !s.hungry) s.want = Math.min(s.want + 1, MAX_WANT);
      s.hungry = true;
      s.calm = 0;
    }
    return s.last;
  }

  private stepFight(): void {
    const f = this.fight!;
    const t0 = performance.now();
    const ins = [this.takeInput(this.seats[0]!, 0), this.takeInput(this.seats[1]!, 1)] as [PlayerInput, PlayerInput];
    this.seats[0]!.applied.push(packInput(ins[0]));
    this.seats[1]!.applied.push(packInput(ins[1]));
    const ev = step(f.sim, ins);
    f.tick++;
    f.kills.observe(f.sim, f.tick, ev);
    if (ev.length) f.ev.push(...ev);
    const ms = performance.now() - t0;
    this.stats.ticks++; this.stats.stepMs += ms; if (ms > this.stats.maxStepMs) this.stats.maxStepMs = ms;
    if (f.deathTick < 0 && f.sim.players.some((p) => !p.alive)) { f.deathTick = f.tick; this.phase = 'ending'; }
    if (f.tick % this.snapEvery === 0) this.snapshot();
    if (this.phase === 'ending' && f.tick - f.deathTick >= END_S * HZ) this.finishFight();
  }

  private snapshot(): void {
    const f = this.fight!;
    const withReach = f.sim.reach !== null && f.sim.reach !== f.reachSent;
    if (withReach) f.reachSent = f.sim.reach;
    const w = encodeWorld(f.sim, f.template, f.crate0, withReach);
    const ev = f.ev;
    f.ev = [];
    for (const i of [0, 1] as const) {
      const s = this.seats[i]!, o = this.seats[1 - i]!;
      if (!s.conn) continue;
      const from = s.sentApplied;
      // A resumed seat (sentApplied reset to 0) also needs the full reach table.
      const ww = from === 0 && f.sim.reach && !withReach ? encodeWorld(f.sim, f.template, f.crate0, true) : w;
      const msg: ServerMsg = { t: 's', n: f.n, k: f.tick, a: s.ack, ri: o.applied.slice(from), mi: s.applied.slice(from) };
      if (!this.delta) s.differ.reset();
      const out = s.differ.next(ww);
      if (out.d) msg.d = out.d; else msg.w = out.w;
      if (ev.length) msg.ev = ev;
      s.sentApplied = s.applied.length;
      this.send(i, msg);
    }
  }

  private finishFight(): void {
    const f = this.fight!;
    if (f.tick % this.snapEvery !== 0) this.snapshot(); // the last ticks' inputs must reach both logs before `end`
    const report = buildReport(this.code, f.n, f.sim, f.tick, f.kills.kills, f.template, f.crate0);
    f.report = report;
    this.reports.push(report);
    const next = this.flow!.endFight(report.winner);
    this.lastEnd = { t: 'end', n: f.n, winner: report.winner, k: f.tick, score: this.flow!.score(), report, log: [this.seats[0]!.applied, this.seats[1]!.applied] };
    this.broadcast(this.lastEnd);
    this.timer = 0;
    if (next.kind === 'next') this.startFight();
    else if (next.kind === 'pick') {
      this.phase = 'pick';
      this.pickFor = { loser: next.loser, options: next.options };
      this.broadcast({ t: 'pick', seat: next.loser, options: next.options, deadlineS: PICK_S });
    } else {
      this.phase = 'over';
      this.broadcast({ t: 'over', winner: next.winner, score: this.flow!.score(), reason: 'won' });
    }
  }

  // ---------- send ----------

  private lobbyMsg(i: 0 | 1): ServerMsg {
    const s = this.seats[i]!;
    return { t: 'lobby', code: this.code, seat: i, token: s.token, seats: [this.seats[0]?.info ?? null, this.seats[1]?.info ?? null], state: this.state() };
  }
  private sendLobby(i: 0 | 1): void {
    if (this.seats[i]) this.send(i, this.lobbyMsg(i));
  }
  private broadcastLobby(): void {
    this.sendLobby(0);
    this.sendLobby(1);
  }
  send(i: 0 | 1, m: ServerMsg): void {
    const c = this.seats[i]?.conn;
    if (!c) return;
    c.send(m);
    this.stats.msgsOut++;
  }
  broadcast(m: ServerMsg): void {
    this.send(0, m);
    this.send(1, m);
  }
}

function clean(name: unknown): string {
  return String(name ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 16) || 'Player';
}
