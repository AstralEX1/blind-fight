// End-to-end over real sockets: starts src/server.ts on a free port, then two headless clients (the browser's
// NetSession over the `ws` package) create a lobby, join by its code, and play fights with bot inputs read
// from their own predicted worlds. Also checks lobby errors and seat resume.
// npx tsx test/e2e-ws.ts [--fights=3]
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Bot, BOT_PRESETS } from '../../game/src/sim/bot';
import { DT } from '../../game/src/sim/constants';
import { IDLE_INPUT, type PlayerInput } from '../../game/src/sim/world';
import type { ClientMsg, ServerMsg } from '../../game/src/net/protocol';
import { NetSession } from '../../game/src/net/session';
import { addressOf, fromHex } from '../../game/src/net/sign';

const FIGHTS = Number(process.argv.find((a) => a.startsWith('--fights='))?.split('=')[1] ?? 3);
const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
const ok = (name: string, cond: boolean, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!cond) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

class Client {
  ws: WebSocket;
  s: NetSession;
  bot: Bot | null = null;
  errors: string[] = [];
  signed: { n: number; sigs: [string | null, string | null] }[] = [];
  peers: { seat: number; online: boolean; at: number }[] = [];
  overs: string[] = [];
  open: Promise<void>;
  last: PlayerInput = { ...IDLE_INPUT };
  constructor(url: string, keyByte: string, seed: number) {
    const key = fromHex(keyByte.repeat(32));
    this.ws = new WebSocket(url);
    this.open = new Promise((r) => this.ws.on('open', () => r()));
    this.s = new NetSession((m: ClientMsg) => { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }, {
      fight: () => { this.bot = new Bot(this.s.you, seed + (this.s.fight?.n ?? 0), BOT_PRESETS.hard); },
      pick: (seat, options) => { if (seat === this.s.you) setTimeout(() => this.s.pick(options[0]), 300); },
      error: (c, t) => this.errors.push(`${c}: ${t}`),
      signed: (n, sigs) => this.signed.push({ n, sigs }),
      peer: (seat, online) => this.peers.push({ seat, online, at: performance.now() }),
      over: (winner, _score, reason) => this.overs.push(`${winner}:${reason}`),
    }, { key, addr: addressOf(key) });
    this.ws.on('message', (d) => this.s.handle(JSON.parse(d.toString()) as ServerMsg, performance.now()));
  }
  frame(): void {
    let inp: PlayerInput = { ...IDLE_INPUT };
    if (this.s.pred && this.bot && this.s.phase === 'fight') {
      inp = this.bot.think(this.s.pred.world, DT);
      inp.jumpPressed = inp.jumpHeld && !this.last.jumpHeld;
    }
    this.last = inp;
    this.s.frame(performance.now(), inp);
  }
}

async function main() {
  const port = await freePort();
  const srv = spawn(process.execPath, ['--import', 'tsx', path.join(here, '../src/server.ts')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let srvOut = '';
  srv.stdout.on('data', (d) => { srvOut += d; });
  srv.stderr.on('data', (d) => { srvOut += d; });
  try {
    for (let i = 0; i < 100 && !srvOut.includes('server on'); i++) await sleep(100);
    ok('server starts on a free port', srvOut.includes('server on'), `port ${port}`);
    const url = `ws://127.0.0.1:${port}/ws`;

    // Lobby errors.
    const ghost = new Client(url, '33', 1);
    await ghost.open;
    ghost.s.join('ZZZZZZ', 'ghost');
    await sleep(300);
    ok('join with an unknown code is refused', ghost.errors.some((e) => e.startsWith('no-lobby')), ghost.errors.join());
    ghost.ws.close();

    const a = new Client(url, '11', 100), b = new Client(url, '22', 200);
    await Promise.all([a.open, b.open]);
    const t0 = performance.now();
    a.s.create('Alice');
    for (let i = 0; i < 50 && !a.s.code; i++) await sleep(20);
    ok('host gets a lobby code', /^[A-Z2-9]{6}$/.test(a.s.code), a.s.code);
    const joinAt = performance.now();
    b.s.join(a.s.code, 'Bob');
    let firstFightAt = 0;
    const timer = setInterval(() => {
      a.frame(); b.frame();
      if (!firstFightAt && a.s.fight && b.s.fight) firstFightAt = performance.now();
    }, 1000 / 60);
    for (let i = 0; i < 100 && !(a.s.fight && b.s.fight); i++) await sleep(20);
    ok('both clients receive the first fight after the join', !!(a.s.fight && b.s.fight), `join→fight ${Math.round(firstFightAt - joinAt)} ms`);
    ok('seats are 0 (host) and 1 (guest)', a.s.you === 0 && b.s.you === 1);

    // Third player is refused.
    const c = new Client(url, '44', 3);
    await c.open;
    c.s.join(a.s.code, 'Carol');
    await sleep(300);
    ok('a third player is refused', c.errors.some((e) => e.startsWith('full')), c.errors.join());
    c.ws.close();

    // Resume: drop the guest's socket mid-fight and rejoin with the token.
    await sleep(2500);
    const token = b.s.token, code = b.s.code;
    b.ws.terminate();
    await sleep(500);
    const b2 = new Client(url, '22', 200);
    b2.s.code = code; b2.s.token = token; b2.s.you = 1;
    await b2.open;
    b2.s.resume();
    for (let i = 0; i < 100 && !b2.s.fight; i++) await sleep(20);
    ok('a dropped guest resumes its seat', b2.s.fight?.n === a.s.fight?.n, `fight ${b2.s.fight?.n}`);
    // continue with b2 instead of b
    clearInterval(timer);
    const players = [a, b2];
    const timer2 = setInterval(() => { for (const p of players) p.frame(); }, 1000 / 60);

    const deadline = performance.now() + 240e3;
    let endedFights = 0;
    const doneN = () => Math.min(...players.map((p) => p.s.verifiedOk + p.s.verifiedBad));
    while (performance.now() < deadline && endedFights < FIGHTS && a.s.phase !== 'over') {
      await sleep(200);
      endedFights = doneN();
    }
    clearInterval(timer2);
    for (const p of players) p.s.drainReplay();
    const secs = (performance.now() - t0) / 1000;
    ok(`clients finished ${FIGHTS} fights through the lobby`, endedFights >= FIGHTS || a.s.phase === 'over', `${endedFights} fights in ${secs.toFixed(1)} s, score ${JSON.stringify(a.s.score)}`);
    // b2 joined mid-fight 1: its log of fight 1 is the resent full log, so it verifies too.
    const bad = players.reduce((n, p) => n + p.s.verifiedBad, 0);
    ok('every fight report replays identically on both clients', bad === 0, `ok ${players.map((p) => p.s.verifiedOk).join('/')} bad ${bad} ${JSON.stringify(players.map((p) => p.s.badInfo.map((x) => x.n + ':' + x.why)))}`);
    const rtts = players.flatMap((p) => p.s.rttSamples);
    ok('ping/pong works', rtts.length > 3, `local RTT p50 ${rtts.sort((x, y) => x - y)[rtts.length >> 1]?.toFixed(2)} ms`);
    // Bind the on-chain id (as after A1's createPvP receipt): both clients re-sign every verified report with it.
    const signedBefore = a.signed.length;
    for (const p of players) p.s.hooks.bound = (id) => p.s.confirmBinding(id); // the app's on-chain check passes
    a.s.bind(987654321n);
    await sleep(800);
    const after = a.signed.slice(signedBefore);
    const both = after.filter((x) => x.sigs[0] && x.sigs[1]).map((x) => x.n);
    const { verifyReportSig, boundIds } = await import('../../game/src/net/sign');
    const reps = [...new Set(both)].map((n) => ({ n, r: (a.s as unknown as { reports: Map<number, import('../../game/src/net/report').FightReport> }).reports.get(n)! }));
    const last = after.filter((x) => x.sigs[0] && x.sigs[1]).pop();
    const sigOk = !!last && verifyReportSig(reps.find((x) => x.n === last.n)!.r, { chainId: 11155111, contract: '0x0000000000000000000000000000000000000000' }, last.sigs[1]!, b2.s.seats[1]?.addr ?? '');
    ok('bind: both seats re-sign every verified report over the bound id', a.s.boundId === '987654321' && new Set(both).size >= Math.min(...players.map((p) => p.s.verifiedOk)) && sigOk, `re-signed fights ${[...new Set(both)].join(',')}, bound ${boundIds.get(a.s.code)}`);
    // Away: the guest stops sending inputs in a live fight (hidden tab, locked phone) -> the host sees it away.
    const both2 = setInterval(() => { a.frame(); b2.frame(); }, 1000 / 60);
    for (let i = 0; i < 400 && a.s.phase !== 'fight'; i++) await sleep(25);
    clearInterval(both2);
    // the host idles too, so the fight cannot end by a kill during the check
    const hostBot = a.bot; a.bot = null;
    const onlyA = setInterval(() => a.frame(), 1000 / 60);
    const t1 = performance.now();
    await sleep(3800);
    const away = a.peers.find((p) => p.seat === 1 && !p.online && p.at > t1);
    ok('a silent guest (no inputs 3 s in a fight) is shown as away', !!away, away ? `after ${Math.round(away.at - t1)} ms` : 'no peer event');
    const backT = performance.now();
    const both3 = setInterval(() => b2.frame(), 1000 / 60);
    await sleep(800);
    ok('the guest is back when its inputs resume', a.peers.some((p) => p.seat === 1 && p.online && p.at > backT));
    clearInterval(both3);
    a.bot = hostBot;
    // Liveness: freeze the guest's socket (no FIN, no pong) -> the server closes it by heartbeat, then forfeits.
    const t2 = performance.now();
    (b2.ws as unknown as { _socket: import('node:net').Socket })._socket.pause();
    for (let i = 0; i < 40 && !a.overs.length; i++) await sleep(1000);
    clearInterval(onlyA);
    ok('a frozen guest socket ends in a forfeit win for the host', a.overs.includes('0:forfeit'), `${a.overs.join()} after ${((performance.now() - t2) / 1000).toFixed(1)} s`);
    const stats = await fetch(`http://127.0.0.1:${port}/stats`).then((r) => r.json());
    console.log(`server stats: ${JSON.stringify(stats)}`);
    a.ws.close(); b2.ws.close();
  } finally {
    srv.kill('SIGTERM');
    await sleep(200);
    ok('server process stopped', srv.killed || srv.exitCode !== null);
  }
  console.log(fails ? `RESULT: ${fails} FAILED` : 'RESULT: e2e over WebSocket passed');
  process.exit(fails ? 1 : 0);
}
main();
