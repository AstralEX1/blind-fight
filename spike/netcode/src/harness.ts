// Headless load/lag harness. Spawns the server as a child process, runs N rooms of 2 bot clients
// through a simulated link (delay, jitter, TCP-style loss = in-order delay penalty), reports numbers.
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { Bot, BOT_PRESETS } from '../../../game/src/sim/bot';
import { DT, Interp, Predictor, packInput } from './core';
import type { SnapMsg } from './core';

const arg = (k: string, d: number) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split('=')[1]) : d; };
const RTT = arg('rtt', 100), JIT = arg('jitter', 10), LOSS = arg('loss', 0.02), ROOMS = arg('rooms', 1), SECS = arg('secs', 20), PORT = arg('port', 8099);

/** One-way link. Loss on TCP shows as a retransmit stall (~RTT+200ms RTO) that also blocks later messages (head-of-line). */
class Link {
  private lastDue = 0;
  constructor(private oneWay: number, private jit: number, private loss: number) {}
  send(fn: () => void) {
    let d = this.oneWay + (Math.random() * 2 - 1) * this.jit;
    if (Math.random() < this.loss) d += RTT + 200;
    const due = Math.max(performance.now() + Math.max(0, d), this.lastDue);
    this.lastDue = due;
    setTimeout(fn, due - performance.now());
  }
}

interface Metrics { corr: number[]; snaps: number; snapped: number; rtts: number[]; interpStarve: number; ticks: number }

function client(slotWanted: 0 | 1 | null, m: Metrics, seed: number, done: () => boolean) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
  const up = new Link(RTT / 2, JIT, LOSS), down = new Link(RTT / 2, JIT, LOSS);
  let pred: Predictor | null = null, bot: Bot | null = null;
  const interp = new Interp();
  ws.on('message', (d) => {
    const str = d.toString();
    down.send(() => {
      const msg = JSON.parse(str);
      if (msg.t === 'hello') {
        pred = new Predictor(msg.you, msg.map, msg.stats);
        bot = new Bot(msg.you, seed, BOT_PRESETS.normal);
        let acc = 0, last = performance.now(), unsent: [number, number, number][] = [], firstSeq = 1;
        const timer = setInterval(() => {
          if (done()) { clearInterval(timer); ws.close(); return; }
          const now = performance.now(); acc += Math.min(now - last, 100); last = now;
          while (acc >= DT * 1000) {
            acc -= DT * 1000;
            const rec = pred!.localStep(bot!.think(pred!.world, DT));
            if (!unsent.length) firstSeq = rec.seq;
            unsent.push(packInput(rec.inp)); m.ticks++;
          }
          if (unsent.length >= 2) { // batch: 30 msgs/s
            const out = JSON.stringify({ t: 'in', s: firstSeq, i: unsent }); unsent = [];
            up.send(() => ws.readyState === 1 && ws.send(out));
          }
          pred!.decay(0.004);
        }, 4);
        const pinger = setInterval(() => {
          if (done()) { clearInterval(pinger); return; }
          const c = performance.now(); const out = JSON.stringify({ t: 'ping', c });
          up.send(() => ws.readyState === 1 && ws.send(out));
        }, 1000);
      } else if (msg.t === 's' && pred) {
        const s = msg as SnapMsg;
        const c = pred.onSnapshot(s);
        m.snaps++; m.corr.push(c.mag); if (c.snapped) m.snapped++;
        const r = s.w.p[pred.you === 0 ? 1 : 0];
        interp.push(performance.now(), r.x, r.y, r.aim);
      } else if (msg.t === 'pong') m.rtts.push(performance.now() - msg.c);
    });
  });
  return ws;
}

const srv = spawn('npx', ['tsx', 'src/server.ts'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const stats = async () => (await fetch(`http://127.0.0.1:${PORT}/stats`)).json() as Promise<Record<string, number>>;
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

srv.stdout!.on('data', async (b) => {
  if (!String(b).includes('netcode spike')) return;
  const ms: Metrics[] = [];
  let stop = false;
  for (let r = 0; r < ROOMS * 2; r++) {
    const m: Metrics = { corr: [], snaps: 0, snapped: 0, rtts: [], interpStarve: 0, ticks: 0 };
    ms.push(m); client(null, m, 100 + r, () => stop);
    await new Promise((res) => setTimeout(res, 20));
  }
  await new Promise((res) => setTimeout(res, 2000)); // warm-up
  const a = await stats(); const t0 = performance.now();
  await new Promise((res) => setTimeout(res, SECS * 1000));
  const b2 = await stats(); const wall = (performance.now() - t0) / 1000;
  stop = true;
  const cpu = (b2.cpuUserMs + b2.cpuSysMs - a.cpuUserMs - a.cpuSysMs) / 1000;
  const nClients = ROOMS * 2;
  // drop the first 1s of each client's corrections (settling); then pool
  const corr = ms.flatMap((m) => m.corr.slice(30));
  const out = {
    scenario: { rttMs: RTT, jitterMs: JIT, lossPct: LOSS * 100, rooms: ROOMS, secs: SECS },
    rooms: b2.rooms,
    bandwidthPerClient: {
      downKBps: +((b2.bytesOut - a.bytesOut) / wall / nClients / 1024).toFixed(2),
      upKBps: +((b2.bytesIn - a.bytesIn) / wall / nClients / 1024).toFixed(2),
      downMsgsPerSec: +((b2.msgsOut - a.msgsOut) / wall / nClients).toFixed(1),
    },
    serverCpu: { corePctTotal: +(100 * cpu / wall).toFixed(2), corePctPerRoom: +(100 * cpu / wall / ROOMS).toFixed(3),
      avgTickMsPerRoom: +((b2.tickMsSum - a.tickMsSum) / (b2.ticks - a.ticks)).toFixed(4), maxTickMs: +b2.maxTickMs.toFixed(2) },
    inputBuffer: { starvedTicks: b2.starved - a.starved, skippedTicks: b2.skipped - a.skipped, serverTicks: b2.ticks - a.ticks },
    pingMs: { p50: +pct(ms.flatMap((m) => m.rtts), 0.5).toFixed(0), p95: +pct(ms.flatMap((m) => m.rtts), 0.95).toFixed(0) },
    correctionPx: { n: corr.length, zeroPct: +(100 * corr.filter((c) => c < 0.01).length / corr.length).toFixed(1),
      p50: +pct(corr, 0.5).toFixed(2), p95: +pct(corr, 0.95).toFixed(2), p99: +pct(corr, 0.99).toFixed(2), max: +Math.max(...corr).toFixed(1),
      over8px: corr.filter((c) => c > 8).length, snaps: ms.reduce((s, m) => s + m.snapped, 0) },
  };
  console.log(JSON.stringify(out));
  srv.kill(); process.exit(0);
});
