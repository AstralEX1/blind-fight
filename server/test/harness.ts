// Latency harness: the real Room (server) and two real NetSession clients (browser code) over simulated links
// in virtual time. Each direction models TCP (WebSocket): one-way delay = RTT/2 ± jitter; a lost segment is
// retransmitted after RTO (max(200 ms, RTT + 4·jitter)) and blocks every later message (head-of-line blocking).
// Both players are bots that read their own client's predicted world, like a human reads the screen.
//
// npx tsx test/harness.ts                      # full matrix, prints a table + JSON (PROOF.md)
// npx tsx test/harness.ts --rtt=100 --loss=0.02 --secs=60
import { Bot, BOT_PRESETS, rng } from '../../game/src/sim/bot';
import { DT, baseStats } from '../../game/src/sim/constants';
import { IDLE_INPUT, makeWorld, step } from '../../game/src/sim/world';
import type { PlayerInput, SimEvent } from '../../game/src/sim/world';
import { WORLDS } from '../../game/src/sim/worlds';
import type { ClientMsg, ServerMsg } from '../../game/src/net/protocol';
import { INPUT_BATCH, SNAP_EVERY } from '../../game/src/net/protocol';
import { NetSession } from '../../game/src/net/session';
import { addressOf, fromHex } from '../../game/src/net/sign';
import { Room, type Conn } from '../src/room';

const arg = (k: string, d: number) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d);
const FRAME_MS = 1000 / 60;

interface Link { q: { at: number; m: string }[]; lastAt: number; bytes: number; msgs: number }
const mkLink = (): Link => ({ q: [], lastAt: 0, bytes: 0, msgs: 0 });

export interface ScenarioResult {
  rtt: number; jitter: number; loss: number; secs: number;
  fights: number; verified: number; verifyFail: number; failBySeat: number[]; signed: number;
  localResponseFrames: { pvp: number[]; bot: number[] };
  opponentViewMs: { p50: number; p95: number; max: number; n: number };
  corrLocalPx: { zeroPct: number; p50: number; p95: number; p99: number };
  corrRemotePx: { zeroPct: number; p50: number; p95: number; p99: number };
  snapsLocal: number; snapsRemote: number;
  remoteErrPx: { p50: number; p95: number };
  downKBs: number; upKBs: number;
  serverMsPerRoomSec: number; serverMaxTickMs: number; starved: number;
  maxPending: number;
}

const pct = (a: number[], p: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const r1 = (x: number) => Math.round(x * 10) / 10;

export async function runScenario(rtt: number, jitter: number, loss: number, secs: number, seed = 42, cfg: { snapEvery: number; inputBatch: number; tamper?: boolean } = { snapEvery: arg('snap', SNAP_EVERY), inputBatch: arg('batch', INPUT_BATCH) }): Promise<ScenarioResult> {
  const rnd = rng(seed);
  let now = 0;
  const room = new Room('HARNES');
  room.seedOverride = 12345;
  room.snapEvery = cfg.snapEvery;
  if (cfg.tamper) {
    // A dishonest server: at tick 120 of every fight it applies (and logs) an input seat 0 never sent.
    // Step and log stay consistent, so only the client's provenance check can catch it.
    const r = room as unknown as { takeInput: (s: unknown, i: 0 | 1) => PlayerInput };
    const orig = r.takeInput.bind(room);
    r.takeInput = (s, i) => { const v = orig(s, i); return i === 0 && room.fight?.tick === 120 ? { ...v, mx: 0.37, aim: 1.234, fire: true } : v; };
  }
  const down: [Link, Link] = [mkLink(), mkLink()];
  const up: [Link, Link] = [mkLink(), mkLink()];
  // TCP loss recovery. 'fast' (default): fast retransmit after 3 duplicate ACKs, i.e. one RTT plus three later
  // segments (~50 ms at 60 msg/s). 'rto': the 200 ms minimum retransmission timeout (worst case, a lone segment).
  const rto = process.argv.includes('--rto') ? Math.max(200, rtt + 4 * jitter) : rtt + 50;
  let serverMs = 0;
  const delay = () => rtt / 2 + (rnd() * 2 - 1) * jitter;
  const push = (l: Link, m: string) => {
    let at = now + Math.max(0, delay());
    if (loss > 0 && rnd() < loss) at += rto;
    at = Math.max(at, l.lastAt); // in-order delivery: head-of-line blocking
    l.lastAt = at;
    l.q.push({ at, m });
    l.bytes += m.length; l.msgs++;
  };
  const conns: Conn[] = [0, 1].map((i) => ({
    send(m: ServerMsg) { const t0 = performance.now(); const s = JSON.stringify(m); serverMs += performance.now() - t0; push(down[i], s); },
    close() {},
  }));

  // Clients
  const keys = [fromHex('11'.repeat(32)), fromHex('22'.repeat(32))];
  const bots: Bot[] = [];
  const sessions: NetSession[] = [];
  const sentAt: Map<string, number>[] = [new Map(), new Map()];
  const jumpShownAt: number[] = [];
  const opponentView: number[] = [];
  const localResp: number[] = [];
  const remoteErr: number[] = [];
  let signed = 0;
  // Pending jump samples of each client (frame time), to time when the OTHER client first shows that jump.
  const jumpSamples: { t: number; seat: 0 | 1 }[][] = [[], []];
  // Opponent-view delay: press time (by fight:seq) -> server tick that applied it -> first snapshot on the other client.
  const pressAt: Map<string, number>[] = [new Map(), new Map()];
  const applied: { n: number; tick: number; pressAt: number }[][] = [[], []];
  room.onApply = (seat, seq, tick, inp) => {
    if (!inp.jumpPressed) return;
    const n = room.fight!.n;
    const t = pressAt[seat].get(`${n}:${seq}`);
    if (t !== undefined) applied[seat].push({ n, tick, pressAt: t });
  };
  for (const i of [0, 1] as const) {
    const s: NetSession = new NetSession(
      (m: ClientMsg) => push(up[i], JSON.stringify(m)),
      {
        // Drafts: lock at once (Upgrade/Curse slot 0, a secret pick sends no value), then report the reveal done.
        // The Curse roll of the ledger is stood in by the second shown card (the room checks it is not the ban).
        draft: (round, cat) => setTimeoutV(300, () => s.lock(round, cat === 'upgrade' || cat === 'curse' ? 0 : undefined)),
        drafted: (round) => setTimeoutV(200, () => s.go(round, cursePair[round] ?? undefined)),
        fight: () => { bots[i] = new Bot(i, 100 + i, BOT_PRESETS.hard); },
        signed: (_n, sigs) => { if (i === 0 && sigs[0] && sigs[1]) signed++; },
      },
      { key: keys[i], addr: addressOf(keys[i]) },
    );
    s.inputBatch = cfg.inputBatch;
    sessions.push(s);
  }
  const cursePair: Record<number, [string, string]> = {};
  const timers: { at: number; fn: () => void }[] = [];
  function setTimeoutV(ms: number, fn: () => void) { timers.push({ at: now + ms, fn }); }

  // Seat 0 creates the lobby, seat 1 joins by code once the lobby message arrives.
  let joined = false;
  sessions[0].hooks.lobby = (code, _seat, seats) => {
    if (!joined) { joined = true; setTimeoutV(50, () => sessions[1].join(code, 'B')); }
    if (seats[0] && seats[1] && !seats[0].ready) for (const x of sessions) x.ready();
  };
  for (const x of sessions) x.hooks.draft = ((orig) => (round: number, cat: Parameters<NonNullable<typeof orig>>[1], shown: string[], dl: number) => {
    if (cat === 'curse') cursePair[round] = [shown[1], shown[1]];
    orig?.(round, cat, shown, dl);
  })(x.hooks.draft);
  sessions[0].create('A');

  // Wire server-side receive: up-link messages go into the room (create/join through the same paths as server.ts).
  const seatOf: (0 | 1 | null)[] = [null, null];
  const serverRecv = (i: 0 | 1, str: string) => {
    const t0 = performance.now();
    const m = JSON.parse(str) as ClientMsg;
    if (m.t === 'create') seatOf[i] = room.addSeat(conns[i], m.name, m.look, m.addr);
    else if (m.t === 'join') seatOf[i] = room.addSeat(conns[i], m.name, m.look, m.addr);
    else if (m.t === 'ping') conns[i].send({ t: 'pong', c: m.c, srv: now });
    else if (seatOf[i] !== null) room.onMessage(seatOf[i]!, m);
    serverMs += performance.now() - t0;
  };

  let nextServer = 0, nextFrame = [3, 11]; // client frames offset from the server tick and from each other
  const lastInp: PlayerInput[] = [{ ...IDLE_INPUT }, { ...IDLE_INPUT }];
  const end = secs * 1000;
  const fightTimeStart = { t: -1 };
  while (now < end) {
    // deliver
    for (const i of [0, 1] as const) {
      while (up[i].q.length && up[i].q[0].at <= now) serverRecv(i, up[i].q.shift()!.m);
      while (down[i].q.length && down[i].q[0].at <= now) {
        const msg = JSON.parse(down[i].q.shift()!.m) as ServerMsg;
        sessions[i].handle(msg, now);
        if (msg.t === 's') {
          // Opponent presses applied at server ticks <= k reach this client's world now; drawn at its next frame.
          const pend = applied[1 - i];
          for (let q = pend.length - 1; q >= 0; q--) {
            const a = pend[q];
            if (a.n === msg.n && a.tick <= msg.k) { opponentView.push(nextFrame[i] - a.pressAt); pend.splice(q, 1); }
            else if (a.n < msg.n) pend.splice(q, 1);
          }
        }
      }
    }
    for (let k = timers.length - 1; k >= 0; k--) if (timers[k].at <= now) { const t = timers.splice(k, 1)[0]; t.fn(); }
    if (now >= nextServer) {
      nextServer += DT * 1000;
      const t0 = performance.now();
      room.tick();
      serverMs += performance.now() - t0;
    }
    for (const i of [0, 1] as const) {
      if (now < nextFrame[i]) continue;
      nextFrame[i] += FRAME_MS;
      const s = sessions[i];
      let inp: PlayerInput = { ...IDLE_INPUT };
      if (s.pred && bots[i] && (s.phase === 'fight' || s.phase === 'intro')) {
        inp = bots[i].think(s.pred.world, DT);
        // the bot sets jumpPressed itself; mirror LocalInput (edge = held now and not held last frame)
        inp.jumpPressed = inp.jumpHeld && !lastInp[i].jumpHeld;
      }
      lastInp[i] = inp;
      const before = s.pred?.seq ?? 0;
      const r = s.frame(now, inp);
      if (inp.jumpPressed && s.phase === 'fight') {
        // local response: the predicted jump event appears in this same frame's steps (0 frames) or later
        const gotJump = r.events.some((e) => e.t === 'jump' && e.p === s.you);
        if (r.steps > 0) localResp.push(gotJump ? 0 : 1);
        if (s.fight && r.steps > 0) pressAt[i].set(`${s.fight.n}:${s.lastStepSeq - r.steps + 1}`, now);
      }
      void before;
      // Remote visual error: what client i draws for the opponent vs what the opponent's own client draws.
      const o = sessions[1 - i];
      if (s.pred && o.pred && s.fight && o.fight && s.fight.n === o.fight.n && s.phase === 'fight' && o.phase === 'fight') {
        const them = 1 - s.you;
        const a = s.pred.world.players[them], b = o.pred.world.players[them];
        if (a.alive && b.alive) remoteErr.push(Math.hypot(a.x + s.pred.off[them].x - (b.x + o.pred.off[them].x), a.y + s.pred.off[them].y - (b.y + o.pred.off[them].y)));
      }
    }
    if (fightTimeStart.t < 0 && sessions[0].phase === 'fight') fightTimeStart.t = now;
    now += 1;
    // The room's Match is async (ledger promises): let them settle every virtual 4 ms.
    if (now % 4 === 0) await new Promise<void>((r) => setImmediate(r));
  }
  // Opponent-view delay: pair each jump sample of client i with the first later "shown" jump on the other client.
  // (Approximation by order: the k-th jump of seat i is the k-th remote jump shown on the other client.)
  // Done per receiving client.
  void sentAt; void jumpShownAt; void fightTimeStart; void jumpSamples;
  for (const s of sessions) s.drainReplay();
  const allL = sessions.flatMap((s) => s.corr.local);
  const allR = sessions.flatMap((s) => s.corr.remote);
  const bot = baselineLocalResponse(secs);
  return {
    rtt, jitter, loss, secs,
    fights: room.battlesPlayed,
    verified: sessions.reduce((n, s) => n + s.verifiedOk, 0),
    verifyFail: sessions.reduce((n, s) => n + s.verifiedBad, 0),
    failBySeat: sessions.map((s) => s.verifiedBad),
    signed,
    localResponseFrames: { pvp: hist(localResp), bot: hist(bot) },
    opponentViewMs: { p50: Math.round(pct(opponentView, 50)), p95: Math.round(pct(opponentView, 95)), max: Math.round(Math.max(0, ...opponentView)), n: opponentView.length },
    corrLocalPx: corrStats(allL),
    corrRemotePx: corrStats(allR),
    snapsLocal: 0, snapsRemote: 0,
    remoteErrPx: { p50: r1(pct(remoteErr, 50)), p95: r1(pct(remoteErr, 95)) },
    downKBs: r1((down[0].bytes + down[1].bytes) / 2 / secs / 1024),
    upKBs: r1((up[0].bytes + up[1].bytes) / 2 / secs / 1024),
    serverMsPerRoomSec: r1(serverMs / secs),
    serverMaxTickMs: r1(room.stats.maxStepMs),
    starved: room.stats.starved,
    maxPending: Math.max(...sessions.map((s) => s.pred?.stats.maxPending ?? 0)),
  };
}

function corrStats(a: number[]) {
  return { zeroPct: r1((100 * a.filter((x) => x < 0.5).length) / Math.max(1, a.length)), p50: r1(pct(a, 50)), p95: r1(pct(a, 95)), p99: r1(pct(a, 99)) };
}
function hist(a: number[]): number[] {
  const h = [0, 0, 0];
  for (const x of a) h[Math.min(2, x)]++;
  return h;
}

/** Bot mode as Arena runs it: sample input, step the local sim in the same frame; count frames to the jump event. */
function baselineLocalResponse(secs: number): number[] {
  const maps = WORLDS.flatMap((x) => x.maps);
  const out: number[] = [];
  let prevHeld = false;
  for (let m = 0, f = 0; f < secs * 60; m++) {
  const map = maps[m % maps.length];
  const w = makeWorld(map, [baseStats(), baseStats()], m + 1);
  const b0 = new Bot(0, 5 + m, BOT_PRESETS.hard), b1 = new Bot(1, 6 + m, BOT_PRESETS.hard);
  for (; f < secs * 60; f++) {
    const i0 = b0.think(w, DT);
    i0.jumpPressed = i0.jumpHeld && !prevHeld;
    prevHeld = i0.jumpHeld;
    const ev: SimEvent[] = step(w, [i0, b1.think(w, DT)]);
    if (i0.jumpPressed) out.push(ev.some((e) => e.t === 'jump' && e.p === 0) ? 0 : 1);
    if (!w.players[0].alive || !w.players[1].alive) break;
  }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('harness.ts')) {
  const single = process.argv.some((a) => a.startsWith('--rtt='));
  const secs = arg('secs', 60);
  const matrix: [number, number, number][] = single
    ? [[arg('rtt', 100), arg('jitter', arg('rtt', 100) / 10), arg('loss', 0)]]
    : [0, 50, 100, 200].flatMap((r) => [0, 0.02, 0.05].map((l) => [r, r / 10, l] as [number, number, number]));
  const rows: ScenarioResult[] = [];
  for (const [r, j, l] of matrix) {
    const t0 = performance.now();
    const res = await runScenario(r, j, l, secs);
    rows.push(res);
    console.log(`RTT ${String(r).padStart(3)}±${j} loss ${(l * 100).toFixed(0)}% | fights ${res.fights} verified ${res.verified} bad ${res.verifyFail} signed ${res.signed} | local resp frames pvp ${res.localResponseFrames.pvp} bot ${res.localResponseFrames.bot} | corr local zero ${res.corrLocalPx.zeroPct}% p95 ${res.corrLocalPx.p95} p99 ${res.corrLocalPx.p99} | opp view ms p50 ${res.opponentViewMs.p50} p95 ${res.opponentViewMs.p95} max ${res.opponentViewMs.max} n ${res.opponentViewMs.n} | remote corr p50 ${res.corrRemotePx.p50} p95 ${res.corrRemotePx.p95} | remote err p50 ${res.remoteErrPx.p50} p95 ${res.remoteErrPx.p95} | down ${res.downKBs} KB/s up ${res.upKBs} KB/s | server ${res.serverMsPerRoomSec} ms/s maxStep ${res.serverMaxTickMs} starved ${res.starved} pend ${res.maxPending} | ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  }
  console.log('JSON ' + JSON.stringify(rows));
}
