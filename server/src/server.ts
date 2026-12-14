// BLIND FIGHT PvP game server: lobbies by link, authoritative 60 Hz fights, plain `ws` over HTTP(S).
// Run: PORT=8787 npx tsx src/server.ts   (serves ../game/dist too when it exists, for a one-port deploy)
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { DT } from '../../game/src/sim/constants';
import type { ClientMsg, ServerMsg } from '../../game/src/net/protocol';
import { SIM_REV, SIM_REV_TEXT } from '../../game/src/net/protocol';
import { boundIds } from '../../game/src/net/sign';
import { Room, isSealedAddress, type Conn } from './room';
import { League } from './league';
import { duelCreditsFromEnv } from './duel-credits';
import { Economy } from './economy';
import { LeagueConnection } from './league-connection';
import { LeagueRoom } from './league-room';
import { secretLeagueFromEnv } from './secret-league';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../game/dist');
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 200);
// Only the active Sepolia game can accept invites. Clients cannot select a contract or RPC.
const SEALED_GAME_ADDRESS = process.env.SEALED_GAME_ADDRESS;
// Test only: a shorter battle timeout for browser runs (the server stays authoritative; clients read its `end`).
const BATTLE_TIMEOUT_S = Number(process.env.BATTLE_TIMEOUT_S ?? 0);
const rooms = new Map<string, Room>();
function removeRoom(room: Room): void {
  if (rooms.get(room.code) !== room) return;
  rooms.delete(room.code);
  boundIds.delete(room.code);
}
let duels!: ReturnType<typeof duelCreditsFromEnv>;
const league = new League(process.env.LEAGUE_DB || 'league.sqlite', Date.now, db => {
  duels = duelCreditsFromEnv(db, process.env);
  return new Economy(db);
});
for (const poller of duels.pollers) setInterval(() => {
  void poller.poll(league).catch(() => console.error('Duel receipt delayed. Retrying.'));
}, 4_000).unref();
const ladder = new WeakMap<Room, LeagueRoom>();
// S6: no monthly Cup rollover. Secret League (on chain) is the only ranking; this process only reads it.
const secretLeague = secretLeagueFromEnv(process.env, league.gems, fn => league.atomic(fn));
if (secretLeague) {
  const refresh = () => void secretLeague.refresh().catch(() => console.error('Secret League read delayed. Retrying.'));
  refresh();
  setInterval(refresh, 60_000).unref();
}
let bytesOut = 0, bytesIn = 0, maxTickMs = 0, tickMsSum = 0, ticks = 0;

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2' };

const server = http.createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0];
  if (url === '/health') { res.end('ok'); return; }
  if (url === '/api/secret-league') {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'public, max-age=30');
    res.setHeader('access-control-allow-origin', '*');
    res.end(JSON.stringify(secretLeague?.view() ?? { season: null, days: [], jackpot: null }));
    return;
  }
  if (url === '/stats') {
    const c = process.cpuUsage();
    res.setHeader('content-type', 'application/json');
    res.setHeader('access-control-allow-origin', '*');
    res.end(JSON.stringify({ rooms: rooms.size, playing: [...rooms.values()].filter((r) => r.state() === 'playing').length, bytesOut, bytesIn, ticks, avgTickMs: ticks ? tickMsSum / ticks : 0, maxTickMs, cpuUserMs: c.user / 1000, cpuSysMs: c.system / 1000, rssMb: process.memoryUsage().rss / 1e6 }));
    return;
  }
  // Static game build (optional): one origin for the page and the socket in production.
  const rel = path.normalize(decodeURIComponent(url === '/' ? '/index.html' : url)).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST)) { res.statusCode = 400; res.end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) {
      fs.readFile(path.join(DIST, 'index.html'), (e2, html) => {
        if (e2) { res.statusCode = 404; res.end('game server: no game build (npm run build in game/)'); return; }
        res.setHeader('content-type', 'text/html');
        res.end(html);
      });
      return;
    }
    res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    res.end(buf);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024, perMessageDeflate: false });

wss.on('connection', (ws) => {
  let room: Room | null = null;
  let seat: 0 | 1 | null = null;
  let window0 = Date.now(), inWindow = 0;
  const conn: Conn = {
    send(m: ServerMsg) {
      if (ws.readyState !== WebSocket.OPEN) return;
      // a client that cannot keep up (≈ 25 s of snapshots buffered) is cut; it resumes with a full state
      if (ws.bufferedAmount > 1 << 20) { ws.terminate(); return; }
      const s = JSON.stringify(m);
      bytesOut += s.length;
      ws.send(s);
    },
    close() { ws.close(); },
  };
  const identity = new LeagueConnection(league, reply => {
    if (reply.t === 'league') {
      const waiting = new Set<number>();
      for (const r of rooms.values()) {
        const id = ladder.get(r)?.waitingPlayer();
        if (id) waiting.add(id);
      }
      const { board } = reply;
      board.waiting = waiting.size;
      for (const p of [...board.players, ...board.detail?.members ?? []]) p.queued = waiting.has(p.id);
      if (board.fighter) board.fighter.player.queued = waiting.has(board.fighter.player.id);
    }
    conn.send(reply);
  });
  const fail = (code: 'no-lobby' | 'full' | 'bad-token' | 'bad-msg', text: string) => conn.send({ t: 'err', code, text });
  ws.on('message', (data) => {
    alive.set(ws, true);
    const str = data.toString();
    bytesIn += str.length;
    // Flood guard: a client sends ~61 msgs/s; drop the connection above 200/s.
    const now = Date.now();
    if (now - window0 > 1000) { window0 = now; inWindow = 0; }
    if (++inWindow > 200) { ws.close(1008, 'rate'); return; }
    let m: ClientMsg;
    try { m = JSON.parse(str); } catch { fail('bad-msg', 'not json'); return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'ping') { conn.send({ t: 'pong', c: Number(m.c) || 0, srv: Date.now() }); return; }
    if (!room) {
      if (m.t === 'identify' || m.t === 'proof' || m.t === 'league') { identity.handle(m); return; }
      if ((m.t === 'create' || m.t === 'join' || m.t === 'queue' || m.t === 'resume') && m.sim !== SIM_REV) {
        fail(m.t === 'resume' ? 'bad-token' : 'bad-msg', SIM_REV_TEXT);
        return;
      }
      if (m.t === 'create' || m.t === 'join' || m.t === 'queue') {
        if ('sealed' in m && (m.t !== 'create' || m.sealed !== true || !isSealedAddress(SEALED_GAME_ADDRESS))) {
          fail('bad-msg', 'Sealed play is unavailable. It needs a configured Sepolia invitation.');
          return;
        }
        const id = identity.player;
        if (m.t === 'queue' && !id) { fail('bad-msg', 'A league profile is required.'); return; }
        try {
          let r: Room | undefined;
          if (m.t === 'join') {
            r = rooms.get(String(m.code).toUpperCase());
            if (!r || ladder.get(r)?.searching) { fail('no-lobby', 'This invite link has expired.'); return; }
          } else if (m.t === 'queue') {
            r = [...rooms.values()].find(candidate => ladder.get(candidate)!.matches(id!));
          }
          if (!r) {
            if (rooms.size >= MAX_ROOMS) { fail('full', 'Server full, try again in a minute.'); return; }
            let code = Room.newCode();
            while (rooms.has(code)) code = Room.newCode();
            r = new Room(code, m.t === 'create' && m.sealed === true ? SEALED_GAME_ADDRESS : undefined);
            if (BATTLE_TIMEOUT_S > 0) r.battleTimeoutS = BATTLE_TIMEOUT_S;
            const ranking = new LeagueRoom(league, r, duels.active);
            ranking.searching = m.t === 'queue';
            ladder.set(r, ranking);
            rooms.set(code, r);
          }
          const s = ladder.get(r)!.add(conn, id, m);
          if (s === null) { fail('full', 'This fight already has two players.'); return; }
          room = r; seat = s;
        } catch { fail('bad-msg', 'Could not start a league room. Please try again.'); }
      } else if (m.t === 'resume') {
        const r = rooms.get(String(m.code).toUpperCase());
        const s = r?.resume(conn, String(m.token));
        if (!r || s == null) { fail('bad-token', 'Could not rejoin this fight.'); return; }
        room = r; seat = s;
        ladder.get(r)?.receipt(s);
      }
      return;
    }
    if (seat !== null && rooms.get(room.code) === room && room.owns(seat, conn)) room.onMessage(seat, m);
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    if (room) {
      room.drop(conn);
      if (room.empty() && (room.state() === 'waiting' || (room.sealed && !room.matchN))) removeRoom(room);
    }
  });
  // Liveness: a socket that misses two protocol pings (no FIN from a killed tab or a lost phone link) is closed.
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
});

const alive = new WeakMap<WebSocket, boolean>();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) { ws.terminate(); continue; }
    alive.set(ws, false);
    ws.ping();
  }
}, 2000);

// One ticker for all rooms; the accumulator holds the long-run rate at exactly 60 Hz.
let last = performance.now(), acc = 0;
const step = DT * 1000;
setInterval(() => {
  const now = performance.now();
  acc += Math.min(now - last, 250);
  last = now;
  while (acc >= step) {
    acc -= step;
    const t0 = performance.now();
    for (const r of rooms.values()) r.tick();
    const ms = performance.now() - t0;
    ticks++; tickMsSum += ms; if (ms > maxTickMs) maxTickMs = ms;
  }
}, 4);

// Lobby cleanup: waiting lobbies live 30 min, finished or abandoned ones 10 min after the last message.
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) {
    const idle = now - r.lastActive;
    if (r.state() === 'waiting' && idle > 30 * 60e3) {
      r.broadcast({ t: 'err', code: 'no-lobby', text: 'Room expired. Start another search or send a new link.' });
      removeRoom(r);
    } else if ((r.empty() || r.state() === 'over') && idle > 10 * 60e3) removeRoom(r);
  }
}, 30e3);

server.listen(PORT, HOST, () => {
  console.log(`blind-fight server on http://${HOST}:${PORT} (ws path /ws)`);
  for (const ip of lanIps()) console.log(`  LAN: http://${ip}:${PORT}  ws://${ip}:${PORT}/ws`);
});

function lanIps(): string[] {
  return Object.values(os.networkInterfaces()).flat().filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
}
