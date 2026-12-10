// Authoritative 1v1 server: plain `ws`, one global 60 Hz ticker, rooms of 2 (or 1 + server-side Bot).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Bot, BOT_PRESETS } from '../../../game/src/sim/bot';
import { DT, IDLE_INPUT, MAPS, SNAP_EVERY, baseStats, makeWorld, packInput, serializeWorld, step, unpackInput } from './core';
import type { PlayerInput, SimEvent, SnapMsg, WireInput, World } from './core';

const PORT = Number(process.env.PORT ?? 8080);
const MAX_Q = 3; // jitter buffer: above this, consume 2 inputs per tick to catch up
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

interface Slot { ws: WebSocket | null; q: { seq: number; inp: PlayerInput }[]; last: PlayerInput; lastWire: WireInput; ack: number; bot?: Bot; want: number; buffering: boolean }
const stats = { bytesOut: 0, bytesIn: 0, msgsOut: 0, msgsIn: 0, ticks: 0, starved: 0, skipped: 0, maxTickMs: 0, tickMsSum: 0, rooms: 0 };

class Room {
  world: World;
  slots: [Slot, Slot];
  tick = 0;
  round = 1;
  endAt = -1;
  ev: SimEvent[] = [];
  s0 = baseStats(); s1 = baseStats();
  constructor(public id: number) {
    this.world = makeWorld(MAPS[0], [this.s0, this.s1]);
    const mk = (): Slot => ({ ws: null, q: [], last: { ...IDLE_INPUT }, lastWire: packInput(IDLE_INPUT), ack: 0, want: 1, buffering: true });
    this.slots = [mk(), mk()];
  }
  full() { return this.slots.every((s) => s.ws || s.bot); }
  hello(i: 0 | 1) {
    this.slots[i].ws!.send(JSON.stringify({ t: 'hello', you: i, map: 0, stats: [this.s0, this.s1], dt: DT }));
  }
  step() {
    const t0 = performance.now();
    const ins: PlayerInput[] = [];
    for (let i = 0; i < 2; i++) {
      const s = this.slots[i];
      if (s.bot) { ins.push(s.bot.think(this.world, DT)); continue; }
      // Adaptive jitter buffer: after a starve, wait until `want` inputs are queued; grow `want` on starves, decay slowly.
      if (this.tick % 300 === 0 && s.want > 1) s.want--;
      let n = 1;
      if (s.buffering && s.q.length >= s.want) s.buffering = false;
      if (s.q.length > s.want + MAX_Q) { n = 2; stats.skipped++; }
      let cur: PlayerInput | null = null;
      for (let k = 0; k < n && s.q.length && !s.buffering; k++) {
        const r = s.q.shift()!;
        // merge edge flags of a skipped input so a jump/fire press is not lost
        cur = cur ? { ...r.inp, jumpPressed: cur.jumpPressed || r.inp.jumpPressed } : r.inp;
        s.ack = r.seq;
      }
      if (cur) { s.last = cur; s.lastWire = packInput(cur); }
      else {
        s.last = { ...s.last, jumpPressed: false }; stats.starved++; // repeat held input, no new edge
        if (!s.buffering) { s.buffering = true; s.want = Math.min(s.want + 1, 8); }
      }
      ins.push(s.last);
    }
    const ev = step(this.world, ins as [PlayerInput, PlayerInput]);
    if (ev.length) this.ev.push(...ev);
    this.tick++;
    if (this.endAt < 0 && this.world.players.some((p) => !p.alive)) this.endAt = this.tick + 120;
    if (this.endAt > 0 && this.tick >= this.endAt) {
      this.world = makeWorld(MAPS[0], [this.s0, this.s1]);
      this.round++; this.endAt = -1;
    }
    if (this.tick % SNAP_EVERY === 0) this.snapshot();
    const ms = performance.now() - t0;
    stats.tickMsSum += ms; stats.ticks++; if (ms > stats.maxTickMs) stats.maxTickMs = ms;
  }
  snapshot() {
    const w = serializeWorld(this.world);
    const ev = this.ev; this.ev = [];
    for (let i = 0; i < 2; i++) {
      const s = this.slots[i];
      if (!s.ws || s.ws.readyState !== WebSocket.OPEN) continue;
      const other = this.slots[i === 0 ? 1 : 0];
      const msg: SnapMsg = { t: 's', k: this.tick, a: s.ack, ri: other.bot ? packInput(other.last) : other.lastWire, rd: this.round, w };
      if (ev.length) msg.ev = ev;
      const str = JSON.stringify(msg);
      s.ws.send(str);
      stats.bytesOut += str.length; stats.msgsOut++;
    }
  }
}

const rooms = new Set<Room>();
let waiting: Room | null = null;

const server = http.createServer((req, res) => {
  if (req.url === '/stats') {
    const c = process.cpuUsage();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ...stats, rooms: rooms.size, cpuUserMs: c.user / 1000, cpuSysMs: c.system / 1000 }));
    return;
  }
  const u = (req.url ?? '/').split('?')[0].replace(/\.\./g, '');
  const f = u === '/' ? 'index.html' : u;
  const p = path.join(DIST, f);
  fs.readFile(p, (err, buf) => {
    if (err) { res.statusCode = 404; res.end('not found (run npm run build)'); return; }
    res.setHeader('content-type', p.endsWith('.js') ? 'text/javascript' : 'text/html');
    res.end(buf);
  });
});

const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const wantBot = url.searchParams.get('bot') === '1';
  let room: Room, idx: 0 | 1;
  if (wantBot || !waiting) {
    room = new Room(rooms.size + 1); rooms.add(room); idx = 0;
    if (wantBot) room.slots[1].bot = new Bot(1, 1234, BOT_PRESETS.normal);
    else waiting = room;
  } else { room = waiting; waiting = null; idx = 1; }
  room.slots[idx].ws = ws;
  if (room.full()) { room.hello(0); if (room.slots[1].ws) room.hello(1); }
  const slot = room.slots[idx];
  ws.on('message', (data) => {
    const str = data.toString();
    stats.bytesIn += str.length; stats.msgsIn++;
    const m = JSON.parse(str);
    if (m.t === 'in') {
      // {t:'in', s: firstSeq, i: [wireInput...]}
      m.i.forEach((w: WireInput, k: number) => slot.q.push({ seq: m.s + k, inp: unpackInput(w) }));
      if (slot.q.length > 30) slot.q.splice(0, slot.q.length - 30);
    } else if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: m.c }));
  });
  ws.on('close', () => {
    slot.ws = null;
    if (waiting === room) waiting = null;
    if (!room.slots.some((s) => s.ws)) rooms.delete(room);
  });
});

// One ticker for all rooms; accumulator keeps the long-run rate at exactly 60 Hz.
let last = performance.now(), acc = 0;
setInterval(() => {
  const now = performance.now();
  acc += Math.min(now - last, 250); last = now;
  while (acc >= DT * 1000) {
    acc -= DT * 1000;
    for (const r of rooms) if (r.full()) r.step();
  }
}, 4);

server.listen(PORT, '0.0.0.0', () => console.log(`netcode spike on :${PORT}`));
