// Real loopback rooms process, disposable devices, no disk-backed league or external services.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { on, once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import WebSocket from 'ws';
import { identityMessage } from '../../game/src/league/identity';
import type { LeagueAction, LeagueRequest } from '../../game/src/league/types';
import { hex } from '../../game/src/net/sign';
import { SIM_REV, SIM_REV_TEXT, type ClientMsg, type ServerMsg } from '../../game/src/net/protocol';

const host = '127.0.0.1';
const look = { skin: 'blue', solarCrown: true }; // The profile has not earned this.
type Device = (nonce: string) => LeagueRequest;
function device(): Device {
  const key = secp256k1.utils.randomSecretKey();
  return nonce => ({
    t: 'proof', publicKey: hex(secp256k1.getPublicKey(key)),
    signature: hex(secp256k1.sign(identityMessage(nonce), key)),
  });
}

async function freePort() {
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const port = (socket.address() as AddressInfo).port;
  const done = once(socket, 'close');
  socket.close();
  await done;
  return port;
}

test('league profiles, private rooms and public matchmaking over WebSocket', { timeout: 20_000 }, async t => {
  const port = await freePort();
  const entry = fileURLToPath(new URL('../src/server.ts', import.meta.url));
  const server = spawn(process.execPath, ['--import', 'tsx', entry], {
    env: { PATH: process.env.PATH, HOST: host, PORT: String(port), LEAGUE_DB: ':memory:' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const clients = new Set<WebSocket>();
  t.after(async () => {
    for (const socket of clients) socket.terminate();
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'exit');
      server.kill();
      await closed;
    }
  });
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(8_000) });

  async function connect(sign?: Device) {
    const socket = new WebSocket(`ws://${host}:${port}/ws`);
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    const signal = AbortSignal.timeout(8_000);
    await once(socket, 'open', { signal });
    const incoming = on(socket, 'message', { signal, close: ['close'] });
    const send = (message: ClientMsg) => socket.send(JSON.stringify(message));
    async function receive<T extends ServerMsg['t']>(type: T): Promise<Extract<ServerMsg, { t: T }>> {
      for (;;) {
        const item = await incoming.next();
        if (item.done) throw new Error('Socket closed before ' + type);
        const reply: ServerMsg = JSON.parse(item.value[0].toString());
        if (type === 'match' && reply.t === 'lobby') continue; // READY state broadcasts
        assert.equal(reply.t, type); // Never log frames or authentication material.
        return reply as Extract<ServerMsg, { t: T }>;
      }
    }
    if (sign) {
      send({ t: 'identify' });
      const challenge = await receive('challenge');
      assert.ok(/^[0-9a-f]{64}$/.test(challenge.nonce));
      send(sign(challenge.nonce));
    }
    return { send, receive, close: () => socket.close() };
  }

  async function request(sign: Device, action: LeagueAction) {
    const client = await connect(sign);
    client.send({ t: 'league', action });
    const { board } = await client.receive('league');
    client.close();
    return board;
  }
  async function queue(sign: Device) {
    const client = await connect(sign);
    client.send({ t: 'queue', sim: SIM_REV, look });
    return { ...client, lobby: await client.receive('lobby') };
  }

  const a = device(), b = device(), c = device(), d = device();
  const guest = await connect();
  guest.send({ t: 'queue', sim: SIM_REV, look });
  assert.equal((await guest.receive('err')).code, 'bad-msg');
  guest.send({ t: 'league', action: { op: 'view' } });
  await guest.receive('league-error');
  guest.close();

  const alex = (await request(a, { op: 'rename', name: 'Alex' })).me;
  await request(b, { op: 'rename', name: 'Bea' });
  await request(c, { op: 'rename', name: 'Cyra' });
  await request(d, { op: 'rename', name: 'Dex' });
  const sun = await request(a, { op: 'create', name: 'Sun Clan' });
  assert.equal(sun.me.id, alex.id);
  const roster = await request(b, { op: 'join', clanId: sun.me.clanId! });
  assert.deepEqual(roster.detail?.members.map(p => p.name), ['Alex', 'Bea']);
  const moon = await request(c, { op: 'create', name: 'Moon Clan' });
  await request(d, { op: 'join', clanId: moon.me.clanId! });
  const board = await request(a, { op: 'view' });
  assert.deepEqual(board.clans.map(row => [row.name, row.count]), [['Sun Clan', 2], ['Moon Clan', 2]]);
  assert.deepEqual(board.players.map(row => row.name), ['Alex', 'Bea', 'Cyra', 'Dex']);
  assert.ok(board.players.every(row => !('identity' in row) && !('publicKey' in row)));
  assert.equal(board.fighter, undefined);
  const invalidProfile = await connect(a);
  invalidProfile.send({ t: 'league', action: { op: 'view', fighterId: -1 } });
  assert.equal((await invalidProfile.receive('league-error')).message, 'Fighter unavailable.');
  invalidProfile.close();
  const profile = await request(a, { op: 'view', fighterId: moon.me.id, search: 'Alex' });
  assert.equal(profile.me.id, alex.id);
  assert.equal(profile.detail?.clan.id, sun.me.clanId);
  assert.ok(profile.fighter);
  assert.deepEqual(profile.fighter.player, board.players.find(p => p.id === moon.me.id));
  assert.deepEqual(profile.fighter.career, { wins: 0, losses: 0, draws: 0, bestCups: 0 });
  assert.deepEqual(Object.keys(profile.fighter).sort(), ['career','contribution','player','prizes']);
  assert.ok(!/identity|signature|wallet|address|activity|extension|matchId|recent|rival|publicKey|nonce/i.test(JSON.stringify(profile.fighter)));

  // A tab from another build (no or a different sim revision) is told to reload and never gets a room.
  for (const sim of [undefined, 'w1']) {
    const stale = await connect(a);
    stale.send({ t: 'create', name: 'Old Tab', look, ...(sim ? { sim } : {}) } as ClientMsg);
    const refused = await stale.receive('err');
    assert.equal(refused.code, 'bad-msg');
    assert.equal(refused.text, SIM_REV_TEXT);
    stale.send({ t: 'resume', code: 'ABCD', token: 'x' } as ClientMsg);
    assert.equal((await stale.receive('err')).text, SIM_REV_TEXT);
    stale.close();
  }

  // A private invitation can pair teammates. The authenticated name and skin come from the server.
  const privateHost = await connect(a), privateGuest = await connect(b);
  privateHost.send({ t: 'create', sim: SIM_REV, name: 'Local Name', look });
  const invite = await privateHost.receive('lobby');
  assert.equal((await request(d, { op: 'view' })).waiting, 0, 'invited players stay out of public queue counts');
  privateGuest.send({ t: 'join', sim: SIM_REV, code: invite.code, name: 'Local Name', look });
  assert.equal((await privateGuest.receive('lobby')).seat, 1);
  const paired = await privateHost.receive('lobby');
  assert.deepEqual(paired.seats.map(s => s?.name), ['Alex', 'Bea']);
  assert.ok(paired.seats.every(s => (s?.look as typeof look)?.solarCrown === false));
  privateHost.close();
  privateGuest.close();

  const first = await queue(a);
  assert.equal(first.lobby.seat, 0);
  assert.ok(!first.lobby.seats[1]);
  const inviteOnly = await connect(c);
  inviteOnly.send({ t: 'join', sim: SIM_REV, code: first.lobby.code, name: 'Cyra', look });
  assert.equal((await inviteOnly.receive('err')).code, 'no-lobby');
  inviteOnly.close();

  const second = await queue(b);
  assert.ok(second.lobby.code !== first.lobby.code && !second.lobby.seats[1], 'teammates wait separately');
  const live = await request(c, { op:'view', fighterId: alex.id });
  assert.equal(live.waiting, 2);
  assert.equal(live.fighter?.player.queued, true);
  assert.deepEqual(live.players.filter(p => p.queued).map(p => p.name), ['Alex', 'Bea']);
  const rival = await queue(c);
  const otherRival = await queue(d);
  assert.ok(rival.lobby.code === first.lobby.code && rival.lobby.seat === 1);
  assert.ok(otherRival.lobby.code === second.lobby.code && otherRival.lobby.seat === 1);
  const match = await first.receive('lobby');
  const matched = await request(c, { op:'view', fighterId: alex.id });
  assert.equal(matched.waiting, 0, 'matched seats stop appearing in search');
  assert.equal(matched.fighter?.player.queued, false);
  assert.deepEqual(match.seats.map(s => [s?.name, s?.league?.clan, s?.league?.cups]), [
    ['Alex', 'Sun Clan', 0], ['Cyra', 'Moon Clan', 0],
  ]);
  assert.ok(match.seats.every(s => (s?.look as typeof look)?.solarCrown === false));
  assert.deepEqual((await second.receive('lobby')).seats.map(s => s?.name), ['Bea', 'Dex']);

  first.send({ t: 'ready' });
  rival.send({ t: 'ready' });
  for (const player of [first, rival]) {
    await player.receive('match');
    assert.equal((await player.receive('draft')).round, 1);
  }
  // A result is a server notification only. Use an ordered ping as a barrier before checking other sockets.
  first.send({ t: 'cups', award: { result: 'win', delta: 99, cups: 99 } } as unknown as ClientMsg);
  first.send({ t: 'ping', c: 7 });
  assert.equal((await first.receive('pong')).c, 7);
  rival.send({ t: 'leave' });
  for (const player of [first, rival]) {
    await player.receive('over');
    const { award } = await player.receive('cups');
    assert.deepEqual([award.result, award.reason, award.delta], ['unranked', 'void', 0]);
  }
  const final = await request(a, { op: 'view' });
  assert.equal(final.me.id, alex.id);
  assert.deepEqual(final.recent, []);
  assert.ok([...final.players, ...final.clans].every(row => !(row.cups || row.wins || row.losses || row.draws)));
});
