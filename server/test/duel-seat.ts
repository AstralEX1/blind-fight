// Real device-profile proofs and SDK DuelSeat proofs through a ranked room. No browser, disk store or RPC.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { MemoryStore } from '../../game/src/chain/sdk/burner';
import { createRealChain } from '../../game/src/chain/sdk/chain';
import type { LeagueReply } from '../../game/src/league/types';
import type { ClientMsg, ServerMsg } from '../../game/src/net/protocol';
import { NetSession } from '../../game/src/net/session';
import { boundIds } from '../../game/src/net/sign';
import { DuelCredits } from '../src/duel-credits';
import { League } from '../src/league';
import { LeagueConnection } from '../src/league-connection';
import { LeagueRoom } from '../src/league-room';
import { Room, type Conn } from '../src/room';

const game = ('0x' + 'd5'.repeat(20)) as `0x${string}`;
const abi = JSON.parse(readFileSync(new URL('../../game/src/chain/BlindFight.abi.json', import.meta.url), 'utf8'));
const seats = [0, 1] as const;
type Device = typeof import('../../game/src/league/identity');

// A separate module per browser gives each device its own session-only profile.
async function device(seat: number): Promise<Device> {
  const url = new URL('../../game/src/league/identity.ts', import.meta.url);
  url.searchParams.set('device', String(seat));
  return import(url.href);
}

function login(league: League, device: Device) {
  const replies: LeagueReply[] = [];
  const connection = new LeagueConnection(league, msg => replies.push(msg));
  connection.handle({ t: 'identify' });
  const challenge = replies.shift();
  if (challenge?.t !== 'challenge') throw new Error('Profile challenge missing');
  connection.handle(device.proof(challenge.nonce));
  if (!connection.player || replies.length) throw new Error('Device profile rejected');
  const id = connection.player;
  return {
    id,
    profile(name?: string) {
      connection.handle({ t: 'league', action: name ? { op: 'rename', name } : { op: 'view' } });
      const response = replies.shift();
      if (response?.t !== 'league' || response.board.me.id !== id) throw new Error('Wrong fighter profile');
      return response.board.me;
    },
  };
}

test('two browser profiles bind independent D5 accounts before the ranked room accepts the deal', async t => {
  let requests = 0, checkpoints = 0, settlements = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw new Error('Offline test'); });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  let credits!: DuelCredits;
  const league = new League(':memory:', Date.now, db => {
    credits = new DuelCredits(db, game, {
      async checkpoint() { checkpoints++; return 101; },
      async verify() { settlements++; return undefined; },
    });
    return {};
  });
  const room = new Room(Room.newCode(), game);
  t.after(() => { boundIds.delete(room.code); league.close(); });
  const lobby = new LeagueRoom(league, room, credits);
  const devices = await Promise.all(seats.map(device));
  const profiles = devices.map((d, s) => login(league, d).profile(s ? 'Nova' : 'Iris'));
  assert.notEqual(profiles[0].id, profiles[1].id);
  const ports = seats.map(() => createRealChain({
    contract: game, abi, rpcUrl: 'https://offline.invalid', storage: new MemoryStore(), offloadWorker: false,
  }));
  assert.ok(ports[0].address !== ports[1].address);
  const denied = [0, 0], ready = [0, 0], approved = [0, 0], started = [0, 0];
  const sessions = seats.map(seat => {
    // A fresh connection proves the same device identity used to name this fighter.
    const identity = login(league, devices[seat]);
    assert.equal(identity.id, profiles[seat].id);
    const conn: Conn = {
      close() { assert.fail('Unexpected disconnect'); },
      send(message) {
        const frame = JSON.parse(JSON.stringify(message)) as ServerMsg;
        if (frame.t === 'err') { assert.equal(frame.code, 'bad-msg'); denied[seat]++; return; }
        if (frame.t === 'lobby' && frame.seats.every(Boolean)) {
          const pair = room.duelChallenges;
          assert.ok(pair && frame.duelChallenge === pair[seat] && !JSON.stringify(frame).includes(pair[1 - seat]));
          assert.ok(!JSON.stringify(frame).includes('duelProof'));
          assert.ok(frame.seats.every((s, i) => s?.name === profiles[i].name && !s.league));
          if (frame.seats.every(s => s?.ready)) {
            assert.ok(frame.seats.every((s, i) => s?.addr === ports[i].address));
            approved[seat]++;
          }
        }
        session.handle(frame, 0);
      },
    };
    const session = new NetSession((m: ClientMsg) => {
      if (m.t === 'create' || m.t === 'join') {
        assert.equal(lobby.add(conn, identity.id, m), seat);
        return;
      }
      if (m.t === 'ready') {
        assert.ok(m.sealedAddr === ports[seat].address && !!m.duelProof && !('choice' in m));
        ready[seat]++;
      }
      room.onMessage(seat, m);
    }, {
      match() { started[seat]++; },
      error() { assert.fail('Client rejected the invitation'); },
      cups() { assert.fail('Cups before settlement'); },
    });
    return session;
  });

  sessions[0].create('Ignored A', undefined, true);
  assert.equal(checkpoints, 0);
  sessions[1].join(room.code, 'Ignored B');
  assert.equal(checkpoints, 1);
  assert.ok(sessions[0].duelChallenge !== sessions[1].duelChallenge);
  const proofs = await Promise.all(seats.map(async seat => {
    const challenge = sessions[seat].duelChallenge;
    const sign = ports[seat].proveDuelSeat;
    if (!challenge || !sign) throw new Error('D5 seat confirmation unavailable');
    return sign(challenge as `0x${string}`);
  }));
  // A valid proof from A cannot be replayed to claim B's profile, even before A is ready.
  room.onMessage(1, { t: 'ready', sealedAddr: ports[0].address, duelProof: proofs[0] });
  assert.deepEqual(denied, [0, 1]);
  assert.ok(room.seats.every(s => !s?.info.ready && !s?.info.addr));
  const id = '9007199254740995';
  sessions[0].ready(ports[0].address, proofs[0]);
  room.onMessage(0, { t: 'bind', id });
  assert.ok(!room.boundId && room.seats[0]?.info.ready && !room.seats[1]?.info.ready);
  sessions[1].ready(ports[1].address, proofs[1]);
  assert.deepEqual(ready, [1, 1]);
  assert.deepEqual(approved, [1, 1]);
  sessions[0].sendSealed({ t: 'bind', id });
  assert.ok(sessions.every(s => s.boundId === id));
  sessions[0].sendSealed({ t: 'dealt', id, seed: 123 });
  assert.equal(room.matchN, 0);
  sessions[1].sendSealed({ t: 'dealt', id, seed: 123 });
  await flush();
  assert.equal(room.phase, 'draft');
  assert.deepEqual(started, [1, 1]);
  assert.deepEqual(denied, [0, 1]);
  for (const seat of seats) {
    const me = login(league, devices[seat]).profile();
    assert.ok(me.id === profiles[seat].id && me.name === profiles[seat].name && me.cups === 0);
  }
  assert.deepEqual([requests, settlements], [0, 0]);
});
