// Client side of a PvP match, transport-free: lobby state, fight prediction, report check and signing.
// The browser wraps it with a WebSocket (net/client.ts); the latency harness drives the same class over
// simulated links, so the numbers in PROOF.md come from this exact code.
import { DT } from '../sim/constants';
import type { PlayerInput, SimEvent } from '../sim/world';
import { mapOf } from './match';
import { Predictor } from './predictor';
import { INPUT_BATCH } from './protocol';
import type { ClientMsg, Score, SeatInfo, ServerMsg, WireInput } from './protocol';
import { KillTracker, buildReport, sameReport, type FightReport } from './report';
import { signReport } from './sign';
import { crateStartOf, type WorldSnap } from './snapshot';
import { mergeSnap } from './delta';
import { makeWorld, step } from '../sim/world';
import { unpackInput } from './protocol';
import type { Stats } from '../sim/constants';
import type { MapData } from '../sim/map';

/** Event kinds caused by the local player that the client shows from its own prediction (instant feedback). */
const LOCAL_KINDS = new Set(['shot', 'throw', 'jump', 'land', 'reload', 'block']);

export type SessionPhase = 'idle' | 'lobby' | 'intro' | 'fight' | 'ending' | 'pick' | 'over' | 'error';

export interface FightInfo { introS: number; n: number; worldId: string; map: MapData; seed: number; stats: [Stats, Stats]; cards: [string[], string[]]; newWorld: boolean; worldN: number }

interface ReplayJob { rep: FightReport; fight: FightInfo; log: [WireInput[], WireInput[]]; k: number; w: ReturnType<typeof makeWorld>; crate0: Uint8Array; kt: KillTracker }

export interface SessionHooks {
  lobby?(code: string, seat: 0 | 1, seats: [SeatInfo | null, SeatInfo | null]): void;
  fight?(f: FightInfo, score: Score, resume: boolean): void;
  end?(winner: 0 | 1, score: Score, report: FightReport): void;
  pick?(seat: 0 | 1, options: string[], deadlineS: number): void;
  picked?(seat: 0 | 1, card: string): void;
  over?(winner: 0 | 1, score: Score, reason: 'won' | 'forfeit'): void;
  peer?(seat: 0 | 1, online: boolean, graceS: number): void;
  rematch?(seats: [boolean, boolean]): void;
  verified?(n: number, ok: boolean): void;
  signed?(n: number, sigs: [string | null, string | null]): void;
  error?(code: string, text: string): void;
}

export class NetSession {
  phase: SessionPhase = 'idle';
  code = '';
  token = '';
  you: 0 | 1 = 0;
  seats: [SeatInfo | null, SeatInfo | null] = [null, null];
  fight: FightInfo | null = null;
  pred: Predictor | null = null;
  score: Score = { rounds: [0, 0], battle: [0, 0] };
  /** RTT estimate (ms), EWMA of ping/pong. */
  rtt = 0;
  rttSamples: number[] = [];
  private acc = 0;
  private lastNow = -1;
  private fightStartAt = 0;
  private batch: WireInput[] = [];
  private batchSeq = 0;
  private serverEv: SimEvent[] = [];
  private replay: ReplayJob | null = null;
  private reports = new Map<number, FightReport>();
  private lastPing = 0;
  private jumpLatch = false;
  /** Inputs per message (1 = send every tick). */
  inputBatch = INPUT_BATCH;
  /** Seq of the last predicted tick (tests map a press to its seq). */
  lastStepSeq = 0;
  private lastSnap: WorldSnap | null = null;
  /** Correction sizes (px) of every snapshot of the session, for tests and the debug overlay. */
  corr = { local: [] as number[], remote: [] as number[] };
  verifiedOk = 0;
  verifiedBad = 0;

  constructor(
    private send: (m: ClientMsg) => void,
    public hooks: SessionHooks = {},
    private signer: { key: Uint8Array; addr: string } | null = null,
    public domain = { chainId: 11155111, contract: '0x0000000000000000000000000000000000000000' },
  ) {}

  create(name: string, look?: unknown): void {
    this.send({ t: 'create', name, look, addr: this.signer?.addr });
    this.phase = 'lobby';
  }
  join(code: string, name: string, look?: unknown): void {
    this.send({ t: 'join', code, name, look, addr: this.signer?.addr });
    this.phase = 'lobby';
  }
  resume(): void {
    if (this.code && this.token) this.send({ t: 'resume', code: this.code, token: this.token });
  }
  pick(card: string): void { this.send({ t: 'pick', card }); }
  rematch(): void { this.send({ t: 'rematch' }); }
  leave(): void { this.send({ t: 'leave' }); }

  handle(m: ServerMsg, now: number): void {
    switch (m.t) {
      case 'lobby':
        this.code = m.code; this.token = m.token; this.you = m.seat; this.seats = m.seats;
        if (this.phase === 'idle' || this.phase === 'lobby') this.phase = 'lobby';
        this.hooks.lobby?.(m.code, m.seat, m.seats);
        break;
      case 'fight': {
        const map = mapOf(m.worldId, m.map);
        if (!map) { this.phase = 'error'; this.hooks.error?.('bad-map', `unknown map ${m.map}`); return; }
        const resume = this.fight?.n === m.n;
        this.fight = { introS: m.introS, n: m.n, worldId: m.worldId, map, seed: m.seed, stats: m.stats, cards: m.cards, newWorld: m.newWorld, worldN: m.worldN };
        this.pred = new Predictor(this.you, map, m.stats, m.seed);
        this.score = m.score;
        this.acc = 0;
        this.batch = [];
        this.batchSeq = 1;
        this.serverEv = [];
        this.lastSnap = null;
        this.fightStartAt = now + m.introS * 1000;
        this.phase = m.introS > 0 ? 'intro' : 'fight';
        this.hooks.fight?.(this.fight, m.score, resume);
        break;
      }
      case 's': {
        if (!this.pred || !this.fight || m.n !== this.fight.n) return;
        if (m.k <= this.pred.serverTick) return;
        // A resumed seat gets the whole applied-input log again: rebuild the log from scratch.
        if (m.mi.length > m.k - this.pred.serverTick + 2) this.pred.log = [[], []];
        const w = m.w ?? (this.lastSnap && m.d ? mergeSnap(this.lastSnap, m.d) : null);
        if (!w) return; // a delta without a base: wait for the next full state
        this.lastSnap = w;
        // applyWorld copies one level only; the sim must never mutate the delta base.
        const c = this.pred.onSnapshot({ ...m, w: structuredClone(w) });
        this.corr.local.push(c.local);
        this.corr.remote.push(c.remote);
        if (m.ev) for (const e of m.ev) if (!(LOCAL_KINDS.has(e.t) && 'p' in e && e.p === this.you)) this.serverEv.push(e);
        if (this.phase === 'intro') this.phase = 'fight';
        break;
      }
      case 'end':
        this.score = m.score;
        this.phase = 'ending';
        this.reports.set(m.n, m.report);
        if (this.pred && this.fight && m.report.n === this.fight.n) {
          const w = makeWorld(this.fight.map, [{ ...this.fight.stats[0] }, { ...this.fight.stats[1] }], this.fight.seed);
          this.replay = { rep: m.report, fight: this.fight, log: this.pred.log, k: 0, w, crate0: crateStartOf(w), kt: new KillTracker() };
        }
        this.hooks.end?.(m.winner, m.score, m.report);
        break;
      case 'pick': this.phase = 'pick'; this.hooks.pick?.(m.seat, m.options, m.deadlineS); break;
      case 'picked': this.hooks.picked?.(m.seat, m.card); break;
      case 'over': this.phase = 'over'; this.score = m.score; this.hooks.over?.(m.winner, m.score, m.reason); break;
      case 'peer': if (this.seats[m.seat]) this.seats[m.seat]!.online = m.online; this.hooks.peer?.(m.seat, m.online, m.graceS); break;
      case 'rematch': this.hooks.rematch?.(m.seats); break;
      case 'signed': this.hooks.signed?.(m.n, m.sigs); break;
      case 'pong': {
        const r = now - m.c;
        this.rttSamples.push(r);
        this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r;
        break;
      }
      case 'err': this.phase = this.phase === 'lobby' || this.phase === 'idle' ? 'error' : this.phase; this.hooks.error?.(m.code, m.text); break;
    }
  }

  /**
   * Per render frame. `inp` is sampled once per frame; fixed 60 Hz steps run as time allows (jumpPressed only
   * on the first). Returns the events to show this frame: own events from prediction, the rest from the server.
   */
  frame(now: number, inp: PlayerInput): { steps: number; events: SimEvent[] } {
    const dt = this.lastNow < 0 ? 0 : Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    if (now - this.lastPing > 1000) { this.lastPing = now; this.send({ t: 'ping', c: now }); }
    this.runReplay(150);
    const out: SimEvent[] = [];
    let steps = 0;
    if (this.pred && (this.phase === 'fight' || this.phase === 'ending' || (this.phase === 'intro' && now >= this.fightStartAt))) {
      if (this.phase === 'intro') this.phase = 'fight';
      this.acc += dt;
      // A press in a frame that runs no fixed step is kept for the next step (never lost).
      if (inp.jumpPressed) this.jumpLatch = true;
      let jp = this.jumpLatch;
      while (this.acc >= DT) {
        this.acc -= DT;
        // After the server decided the fight, keep stepping locally (kill cam) but stop sending.
        const live = this.phase === 'fight';
        const r = this.pred.localStep(live ? { ...inp, jumpPressed: jp } : { ...inp, fire: false, jumpPressed: false });
        if (jp) this.jumpLatch = false;
        jp = false;
        steps++;
        this.lastStepSeq = r.seq;
        for (const e of r.events) if (LOCAL_KINDS.has(e.t) && 'p' in e && e.p === this.you) out.push(e);
        if (live) {
          this.batch.push(r.wire);
          if (this.batch.length >= this.inputBatch) this.flush();
        }
      }
      this.pred.decay(dt);
    }
    if (this.serverEv.length) { out.push(...this.serverEv); this.serverEv = []; }
    return { steps, events: out };
  }

  private flush(): void {
    if (!this.batch.length || !this.fight) return;
    this.send({ t: 'in', n: this.fight.n, s: this.batchSeq, i: this.batch });
    this.batchSeq += this.batch.length;
    this.batch = [];
  }

  /** Incremental replay of the finished fight (budget ticks per call), then compare and sign. */
  private runReplay(budget: number): void {
    const j = this.replay;
    if (!j) return;
    const { rep, log } = j;
    if (log[0].length < rep.ticks || log[1].length < rep.ticks) {
      // The input log is incomplete (should not happen over TCP): refuse to sign.
      this.replay = null; this.verifiedBad++; this.hooks.verified?.(rep.n, false); return;
    }
    const end = Math.min(rep.ticks, j.k + budget);
    for (; j.k < end; j.k++) {
      const ev = step(j.w, [unpackInput(log[0][j.k]), unpackInput(log[1][j.k])]);
      j.kt.observe(j.w, j.k + 1, ev);
    }
    if (j.k < rep.ticks) return;
    this.replay = null;
    const mine = buildReport(rep.match, rep.n, j.w, rep.ticks, j.kt.kills, j.fight.map, j.crate0);
    const ok = sameReport(mine, rep);
    if (ok) this.verifiedOk++; else this.verifiedBad++;
    this.hooks.verified?.(rep.n, ok);
    if (ok && this.signer) this.send({ t: 'sign', n: rep.n, sig: signReport(mine, this.domain, this.signer.key), hash: mine.hash });
  }

  /** Finish any pending replay at once (tests). */
  drainReplay(): void { this.runReplay(1e9); }
}
