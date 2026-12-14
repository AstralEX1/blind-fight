// Sealed invite protocol. Disposable seats, loopback RPC stub only, no sponsor or chain writes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once, on } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { createServer as httpServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import { setImmediate as flush, setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { CARDS, killsHash, publicDeals, reportDomain, reportTypes } from '../../game/src/chain/sdk/blindfight';
import { RECONNECT_S, SIM_REV, type ClientMsg, type ServerMsg } from '../../game/src/net/protocol';
import { addressOf, boundIds, newBurner, signDigest, typedDigest } from '../../game/src/net/sign';
import type { FightReport } from '../../game/src/net/report';
import { DT } from '../../game/src/sim/constants';
import { League } from '../src/league';
import { LeagueRoom } from '../src/league-room';
import { Room, isSealedAddress, type Conn } from '../src/room';
import { SELECTORS, type SecretLeagueSnapshot } from '../src/secret-league';

const contract = ('0x' + 'c1'.repeat(20)) as `0x${string}`;
const zero = ('0x' + '0'.repeat(40)) as `0x${string}`;
const matchId = '149';
const seed = 0xffff_ffff;
const seats = [0, 1] as const;
const ticks = (room: Room, seconds: number) => { for (let n = 0; n < Math.round(seconds / DT); n++) room.tick(); };

// Store only frame types and the public metadata under test, never connection or signature material.
function observer() {
  const seen: ServerMsg['t'][] = [];
  const drafts: Extract<ServerMsg, { t: 'draft' }>[] = [];
  const signed: number[] = [], bindings: string[] = [];
  const lobby = { sealed: undefined as string | undefined, ready: [false, false] };
  const conn: Conn = { close() {}, send(msg) {
    seen.push(msg.t);
    if (msg.t === 'draft') drafts.push(msg);
    if (msg.t === 'bound') bindings.push(msg.id);
    if (msg.t === 'signed' && msg.sigs.every(Boolean)) signed.push(msg.n);
    if (msg.t === 'lobby') {
      lobby.sealed = msg.sealed;
      lobby.ready = msg.seats.map(s => !!s?.ready);
    }
  } };
  return { seen, drafts, signed, bindings, lobby, conn };
}

function fixture(t: TestContext, sealed = true) {
  const counts = { open: 0, finish: 0 };
  const league = new League(':memory:', Date.now, () => ({
    open() { counts.open++; },
    finish(_fixture, _verdict, awards) { counts.finish++; return awards; },
  }));
  const room = new Room(Room.newCode(), sealed ? contract : undefined);
  t.after(() => { league.close(); boundIds.delete(room.code); });
  const bridge = new LeagueRoom(league, room);
  const observers = [observer(), observer()];
  const keys = [newBurner(), newBurner()];
  const accounts = keys.map(addressOf);
  const ids = seats.map(i => league.identify('synthetic-' + i));
  room.battleTimeoutS = DT;
  for (const seat of seats) {
    const name = seat ? 'Tester B' : 'Tester A';
    league.request(ids[seat], { op: 'rename', name });
    assert.equal(bridge.add(observers[seat].conn, ids[seat], { name: 'Display', look: { skin: 'blue' }, addr: accounts[seat] }), seat);
    assert.equal(room.seats[seat]!.info.name, name);
    assert.equal((room.seats[seat]!.info.look as { skin: string }).skin, 'blue');
    if (sealed) {
      assert.equal(room.seats[seat]!.info.addr, undefined);
      assert.equal(room.seats[seat]!.info.league, undefined);
    }
  }
  const agree = () => { for (const seat of seats) room.onMessage(seat, { t: 'ready', sealedAddr: accounts[seat] }); };
  const bind = () => { agree(); room.onMessage(0, { t: 'bind', id: matchId }); };
  const begin = async () => {
    bind();
    for (const seat of seats) room.onMessage(seat, { t: 'dealt', id: matchId, seed });
    await flush();
  };
  return { room, league, bridge, ids, observers, counts, accounts, keys, agree, bind, begin };
}

test('two explicit SDK consents, host-only positive uint256 bind, two equal immutable public seeds', async t => {
  const { room, accounts, observers, bridge, counts } = fixture(t);
  assert.ok(observers.every(o => o.lobby.sealed === contract));
  assert.equal(bridge.waitingPlayer(), null);
  assert.equal(bridge.matches(9), false);
  for (const addr of ['', '0x123', zero, 'not a contract']) {
    assert.ok(!isSealedAddress(addr));
    assert.throws(() => new Room('BAD', addr), /Invalid/);
  }
  room.onMessage(0, { t: 'ready' });
  room.onMessage(0, { t: 'ready', sealedAddr: zero });
  room.onMessage(0, { t: 'ready', sealedAddr: accounts[0], choice: 0 });
  assert.equal(room.seats[0]!.info.ready, false);
  room.onMessage(0, { t: 'ready', sealedAddr: accounts[0] });
  room.onMessage(0, { t: 'ready', sealedAddr: accounts[1] });
  room.onMessage(1, { t: 'ready', sealedAddr: '0x' + accounts[0].slice(2).toUpperCase() });
  assert.equal(room.seats[1]!.info.ready, false);
  room.onMessage(0, { t: 'bind', id: matchId });
  assert.equal(room.boundId, '');
  room.onMessage(1, { t: 'ready', sealedAddr: accounts[1] });
  assert.ok(seats.every(s => room.seats[s]!.info.addr === accounts[s] && room.seats[s]!.info.choice === undefined));
  assert.ok(observers.every(o => o.lobby.ready.every(Boolean)));
  assert.equal(room.state(), 'waiting');
  room.onMessage(1, { t: 'bind', id: matchId });
  for (const id of ['-1', '0', '01', '1.0', '2e3', (1n << 256n).toString()]) room.onMessage(0, { t: 'bind', id });
  assert.equal(room.boundId, '');
  room.onMessage(1, { t: 'dealt', id: matchId, seed });
  room.onMessage(0, { t: 'bind', id: matchId });
  room.onMessage(0, { t: 'bind', id: '7' });
  assert.equal(room.boundId, matchId);
  assert.ok(observers.every(o => o.bindings.length === 1 && o.bindings[0] === matchId));
  room.onMessage(1, { t: 'dealt', id: '7', seed });
  for (const bad of [-1, 0x1_0000_0000, 1.5, NaN]) room.onMessage(1, { t: 'dealt', id: matchId, seed: bad });
  room.seedOverride = 123;
  room.onMessage(0, { t: 'dealt', id: matchId, seed });
  room.onMessage(0, { t: 'dealt', id: matchId, seed: 0 });
  assert.equal(room.matchN, 0);
  room.onMessage(1, { t: 'dealt', id: matchId, seed });
  await flush();
  assert.equal(room.matchN, 1);
  assert.equal(room.seed, seed);
  assert.equal(room.track?.seed, seed);
  assert.equal(room.match?.pools.seed, seed);
  assert.deepEqual(room.domain, { chainId: 11155111, contract });
  assert.equal(boundIds.get(room.code), BigInt(matchId));
  assert.deepEqual(counts, { open: 0, finish: 0 });
});

test('mismatch, leaving or disconnecting during setup closes the invitation without seat substitution', t => {
  for (const reason of ['unready drop', 'drop', 'leave', 'socket replacement', 'mismatch']) {
    const { room, observers, bind, counts } = fixture(t);
    if (reason !== 'unready drop') bind();
    const previous = room.seats[1]!.token;
    if (reason === 'mismatch') {
      for (const i of seats) room.onMessage(i, { t: 'dealt', id: matchId, seed: i });
    } else if (reason === 'socket replacement') assert.equal(room.resume(observer().conn, previous), null);
    else if (reason === 'leave') room.onMessage(1, { t: 'leave' });
    else room.drop(observers[1].conn);
    assert.equal(room.state(), 'over');
    assert.equal(room.addSeat(observer().conn, 'Replacement', undefined, undefined), null);
    assert.equal(room.resume(observer().conn, previous), null);
    assert.ok(observers[0].seen.includes('err'));
    assert.equal(room.matchN, 0);
    assert.deepEqual(counts, { open: 0, finish: 0 });
  }
});

// Match the SDK's typed structure and packed kill hash independently of the room's binding map.
function signature(key: Uint8Array, report: FightReport, options: { id?: bigint; address?: `0x${string}`; chain?: number } = {}) {
  const digest = typedDigest(reportDomain(options.chain ?? 11155111, options.address ?? contract), 'FightReport',
    { FightReport: [...reportTypes.FightReport] },
    { matchId: options.id ?? BigInt(matchId), round: report.n, winner: report.winner, killsHash: killsHash(report.kills) });
  return signDigest(digest, key);
}

async function playRound(room: Room, round: number, watch: ReturnType<typeof observer>) {
  const offers = publicDeals(seed);
  while (room.phase === 'draft') {
    const draft = watch.drafts.at(-1)!;
    assert.equal(draft.round, round);
    const pub = draft.category === 'upgrade' || draft.category === 'curse';
    if (room.sealed && pub) {
      const slots = draft.category === 'curse' ? offers.curse : round === 4 ? offers.upgrade3 : offers.upgrade5;
      const ids = draft.category === 'curse' ? CARDS.ids.curse : CARDS.ids.upgrade;
      assert.deepEqual(draft.shown.slice(0,slots.length), slots.map(i => ids[i]));
      if (draft.category === 'upgrade') {
        assert.equal(draft.shown.length,5);
        assert.ok(['upg_grow','upg_double_shot','upg_drill'].includes(draft.shown[4]));
      } else assert.equal(draft.shown.length,slots.length);
    }
    if (room.sealed && !pub) {
      assert.deepEqual(draft.shown, Array(draft.category === 'vulnerability' ? 3 : 4).fill(''));
      room.onMessage(0, { t: 'lock', round, slot: 1 });
      assert.equal(room.draft.locks[0], false);
    }
    for (const s of seats) room.onMessage(s, { t: 'lock', round, slot: pub ? s : undefined });
    await flush();
    for (const s of seats) room.onMessage(s, { t: 'go', round });
    await flush();
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(room.phase, 'intro');
    const sim = room.fight!.sim;
    sim.players[1].hp = 1;
    sim.kills.push({ tick: 1, cause: 'world', selfOut: i === 1, killer: 0, victim: 1, mask: i ? 0 : 4 });
    ticks(room, 1.3);
    await flush();
  }
  assert.equal(room.reports.length, round);
  return room.reports[round - 1];
}

test('sealed rounds use D5 public cards and relay verified signatures without local settlement or awards', async t => {
  const { room, keys, observers, counts, league, ids, begin } = fixture(t);
  let callback = false;
  room.onMatchStart = room.onVerdict = () => { callback = true; };
  await begin();
  room.onMessage(0, { t: 'commit', kind: 'vulnerability', c: '0x' + 'a'.repeat(64) });
  await assert.rejects(room.ledger.secretsOf(), /never reads/);
  const sign = (s: 0 | 1, n: number, sig: string) => room.onMessage(s, { t: 'sign', n, sig, hash: '' });
  for (let n = 1; n <= 6; n++) {
    const r = await playRound(room, n, observers[0]);
    if (n === 1) {
      sign(0, n, signature(keys[1], r));
      sign(0, n, signature(keys[0], r, { id: 150n }));
      sign(0, n, signature(keys[0], r, { address: zero }));
      sign(0, n, signature(keys[0], r, { chain: 1 }));
      sign(0, n, signature(keys[0], { ...r, winner: 1 }));
      sign(0, n, signature(keys[0], { ...r, kills: [] }));
      sign(0, n, signature(keys[0], r).slice(0, -2) + '00');
      assert.ok(!r.sigs.some(Boolean));
    }
    for (const s of seats) sign(s, n, signature(keys[s], r));
    assert.ok(r.sigs.every(Boolean));
    assert.ok(observers.every(o => o.signed.at(-1) === n));
    if (n === 4) assert.deepEqual(room.match?.upgrades.map(x => x[0]), publicDeals(seed).upgrade3.slice(0, 2).map(i => CARDS.ids.upgrade[i]));
    if (n === 5) assert.deepEqual(room.match?.curse, publicDeals(seed).curse.slice(0, 2).reverse().map(i => CARDS.ids.curse[i]));
    if (n === 6) assert.deepEqual(room.match?.upgrades.map(x => x[1]), publicDeals(seed).upgrade5.slice(0, 2).map(i => CARDS.ids.upgrade[i]));
  }
  for (const s of seats) {
    room.onMessage(s, { t: 'reveal', picks: {}, salt: 'test' });
    room.onMessage(s, { t: 'rematch' });
  }
  ticks(room, 2 * RECONNECT_S + 1);
  assert.equal(room.phase, 'done');
  assert.equal(room.matchN, 1);
  assert.equal(callback, false);
  assert.deepEqual(counts, { open: 0, finish: 0 });
  assert.ok(observers.every(o => !o.seen.some(e => e === 'cups' || e === 'reveal' || e === 'over' || e === 'rematch')));
  assert.ok(ids.every(id => !league.request(id, { op: 'view' }).recent.length));
  const back = observer();
  room.drop(observers[1].conn);
  assert.equal(room.resume(back.conn, room.seats[1]!.token), 1);
  assert.deepEqual(back.bindings, [matchId]);
  assert.deepEqual(back.signed, [1, 2, 3, 4, 5, 6]);
  assert.ok(back.seen.includes('done') && !back.seen.includes('reveal'));
});

test('sealed forfeits stay outside the league while ordinary invites retain the local domain and eligibility', async t => {
  for (const sealed of [true, false]) {
    const { room, begin, observers, keys, accounts, counts, ids, league } = fixture(t, sealed);
    if (sealed) await begin();
    else {
      room.onMessage(0, { t: 'ready', sealedAddr: accounts[0] });
      assert.equal(room.seats[0]!.info.ready, false);
      for (const i of seats) room.onMessage(i, { t: 'ready' });
      await flush();
      room.onMessage(0, { t: 'bind', id: matchId });
      assert.equal(room.domain.contract, zero);
      room.onMessage(0, { t: 'commit', kind: 'vulnerability', c: '0x' + 'b'.repeat(64) });
    }
    const r = await playRound(room, 1, observers[0]);
    if (!sealed) {
      room.onMessage(0, { t: 'sign', n: 1, sig: signature(keys[0], r), hash: '' });
      assert.ok(!r.sigs[0]);
      room.onMessage(0, { t: 'sign', n: 1, sig: signature(keys[0], r, { address: zero }), hash: '' });
      assert.ok(r.sigs[0]);
    }
    room.onMessage(1, { t: 'leave' });
    assert.equal(room.phase, 'over');
    assert.ok(observers.every(o => o.seen.includes('over') && o.seen.includes('cups') === !sealed));
    assert.deepEqual(counts, sealed ? { open: 0, finish: 0 } : { open: 1, finish: 1 });
    assert.equal(league.profile(ids[0]).cups, 0, 'S6: no room cups');
  }
});

test('loopback cutover: inactive league, private invites on V6 only, never on legacy D5', { timeout: 25_000 }, async t => {
  const host = '127.0.0.1';
  const d5 = '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B';
  const v6 = '0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416';
  const league = '0xD2cFBFE24eE441175DC212c0325e77B250C231C9';
  const views: Record<string, number> = { [SELECTORS.DAY]: 86400, [SELECTORS.GRACE]: 1800, [SELECTORS.seasonStart]: 0 };
  const rpc = httpServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params: [call] } = JSON.parse(body);
    const value = views[call?.data?.slice(2)];
    if (method !== 'eth_call' || call.to !== league.toLowerCase() || value === undefined) {
      res.writeHead(400).end(); return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x' + value.toString(16).padStart(64, '0') }));
  }).listen(0, host);
  await once(rpc, 'listening');
  t.after(() => { rpc.close(); });
  const rpcUrl = `http://${host}:${(rpc.address() as AddressInfo).port}`;
  async function openServer(enabled: boolean) {
    const probe = createServer().listen(0, host);
    await once(probe, 'listening');
    const port = (probe.address() as AddressInfo).port;
    const closed = once(probe, 'close');
    probe.close();
    await closed;
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/server.ts', import.meta.url))], {
      env: { PATH: process.env.PATH, HOST: host, PORT: String(port), LEAGUE_DB: ':memory:',
        LEGACY_SEALED_GAME_ADDRESSES: d5, SEALED_RESULTS_RPC: rpcUrl,
        ...(enabled ? { SEALED_GAME_ADDRESS: v6, SECRET_LEAGUE_ADDRESS: league, SECRET_LEAGUE_RPC: rpcUrl } : {}) },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const sockets = new Set<WebSocket>();
    t.after(async () => {
      for (const socket of sockets) socket.terminate();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    });
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(8000) });
    const signal = AbortSignal.timeout(5000);
    const snapshot = async (): Promise<SecretLeagueSnapshot> => {
      const res = await fetch(`http://${host}:${port}/api/secret-league`, { signal });
      assert.equal(res.status, 200);
      return res.json();
    };
    let view = await snapshot();
    if (enabled) {
      // Startup refresh is asynchronous. A null season is not an inactive season.
      while (!view.season) { await delay(20, undefined, { signal }); view = await snapshot(); }
      assert.deepEqual(view.season, { started: false, seasonStart: 0, day: 0, active: false,
        dayLen: 86400, grace: 1800, ended: false, nextDayAt: 0 });
      assert.deepEqual(view.days.map(d => d.day), [0, 1, 2, 3, 4, 5, 6]);
      assert.ok(view.days.every(d => !d.published));
      assert.equal(view.jackpot, null);
    } else assert.deepEqual(view, { season: null, days: [], jackpot: null });
    return async () => {
      const socket = new WebSocket('ws://' + host + ':' + port + '/ws');
      sockets.add(socket);
      const signal = AbortSignal.timeout(5000);
      await once(socket, 'open', { signal });
      const incoming = on(socket, 'message', { signal, close: ['close'] });
      return {
        send: (m: ClientMsg) => socket.send(JSON.stringify(m)),
        async receive<T extends ServerMsg['t']>(type: T) {
          const item = await incoming.next();
          if (item.done) throw new Error('Socket closed before ' + type);
          const msg: ServerMsg = JSON.parse(item.value[0].toString());
          assert.equal(msg.t, type);
          return msg as Extract<ServerMsg, { t: T }>;
        },
      };
    };
  }

  const off = await openServer(false);
  const blocked = await off();
  blocked.send({ t: 'create', sim: SIM_REV, name: 'A', sealed: true });
  assert.equal((await blocked.receive('err')).code, 'bad-msg');
  blocked.send({ t: 'create', sim: SIM_REV, name: 'A' });
  assert.equal((await blocked.receive('lobby')).sealed, undefined);
  const connect = await openServer(true);
  const a = await connect(), b = await connect();
  a.send({ t: 'queue', sim: SIM_REV, sealed: true } as unknown as ClientMsg);
  assert.equal((await a.receive('err')).code, 'bad-msg');
  a.send({ t: 'create', sim: SIM_REV, name: 'A', sealed: zero } as unknown as ClientMsg);
  assert.equal((await a.receive('err')).code, 'bad-msg');
  a.send({ t: 'create', sim: SIM_REV, name: 'A', sealed: true });
  const invite = await a.receive('lobby');
  assert.equal(invite.sealed, v6);
  b.send({ t: 'join', sim: SIM_REV, code: invite.code, name: 'B' });
  for (const client of [a, b]) assert.equal((await client.receive('lobby')).sealed, v6);
  a.send({ t: 'ready' });
  assert.equal((await a.receive('err')).code, 'bad-msg');
  for (const client of [a, b]) {
    client.send({ t: 'ready', sealedAddr: addressOf(newBurner()) });
    for (const peer of [a, b]) assert.equal((await peer.receive('lobby')).sealed, v6);
  }
  a.send({ t: 'bind', id: matchId });
  for (const client of [a, b]) {
    assert.equal((await client.receive('bound')).id, matchId);
    client.send({ t: 'dealt', id: matchId, seed: 0 });
  }
  for (const client of [a, b]) {
    const start = await client.receive('lobby');
    assert.equal(start.state, 'playing');
    assert.ok(start.seats.every(s => s?.ready && s.addr && !s.league && s.choice === undefined));
    assert.equal((await client.receive('match')).seed, 0);
    assert.equal((await client.receive('bound')).id, matchId);
    assert.deepEqual((await client.receive('draft')).shown, ['', '', '']);
  }
});

test('a missing final signature cannot leave the other seat waiting forever', async t => {
  const {room,begin,observers,counts} = fixture(t);
  await begin();
  for (let round = 1; round <= 6; round++) await playRound(room,round,observers[0]);
  assert.equal(room.phase,'done');
  room.drop(observers[1].conn);
  ticks(room,RECONNECT_S);
  assert.equal(room.phase,'done');
  ticks(room,RECONNECT_S+1);
  assert.equal(room.phase,'over');
  assert.ok(observers[0].seen.includes('over'));
  assert.deepEqual(counts,{open:0,finish:0});
});
