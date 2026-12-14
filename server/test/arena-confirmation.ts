// Run from server/ with node --import tsx --test test/arena-confirmation.ts
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { commitOf, secretKey, type Reveal } from '../../game/src/net/pvp-ledger';
import type { ClientMsg, SeatInfo } from '../../game/src/net/protocol';
import { NetSession } from '../../game/src/net/session';
import { DT } from '../../game/src/sim/constants';
import { Economy } from '../src/economy';
import { League } from '../src/league';
import { LeagueRoom } from '../src/league-room';
import { Room, type Conn } from '../src/room';

const seats = [0, 1] as const;
function pair(t: TestContext, enabled = true) {
  let economy!: Economy;
  const league = new League(':memory:', Date.now, enabled ? db => economy = new Economy(db, () => 65535) : undefined);
  t.after(() => league.close());
  const room = new Room('ARENA1'), bridge = new LeagueRoom(league, room);
  room.seedOverride = 4242;
  const ids = ['left', 'right', 'replacement'].map(name => league.identify(name));
  const frames: (SeatInfo | null)[][][] = [[], []];
  const wire: ClientMsg[][] = [[], []];
  const sessions = seats.map(i => new NetSession(m => wire[i].push(m)));
  const clients: Conn[] = seats.map(i => ({
    close() {},
    send(m) {
      if (m.t === 'lobby') sessions[i].handle(m, 0);
      if (m.t === 'lobby' && m.state === 'playing') frames[i].push(structuredClone(m.seats));
      if (m.t === 'match') assert.equal(frames[i].length, m.matchN, 'confirm before match');
    },
  }));
  for (const i of seats) assert.equal(bridge.add(clients[i], ids[i], {}), i);
  function check(confirmed?: number) {
    for (const messages of frames) {
      const latest = messages.at(-1)!;
      assert.equal(latest.length, 2);
      for (const s of latest) {
        assert.equal(s!.choice, undefined);
        const visible = JSON.parse(JSON.stringify(s!.league));
        assert.deepEqual(visible, { cups: 0, clan: null, ...(confirmed === undefined ? {} : { confirmed }) });
      }
    }
  }
  const frame = (i: 0 | 1, choice?: number) => {
    sessions[i].ready(choice);
    return wire[i].pop()!;
  };
  const ready = (i: 0 | 1, choice?: number) => room.onMessage(i, frame(i, choice));
  return { room, league, bridge, economy, ids, clients, ready, check, frame };
}

test('both seats see the same accepted choice once, then a free rematch', async t => {
  const { room, ready, check, economy, ids } = pair(t);
  ready(0, 100); ready(0, 200); ready(1, 100); ready(1, 100);
  check(100);
  for (const i of seats) assert.equal(economy.view(ids[i]).reserved, 100);
  // Drive all six rounds through the room. Short deterministic battles let us request a real rematch.
  room.battleTimeoutS = DT;
  const reveals: Reveal[] = seats.map(i => ({ picks: {}, salt: 'test-seat-' + i }));
  await flush();
  for (let step = 0; step < 30 && room.phase !== 'done'; step++) {
    if (room.phase === 'draft') {
      const { round, category } = room.match!;
      const pub = category === 'upgrade' || category === 'curse';
      const key = pub ? undefined : secretKey(round);
      for (const i of seats) room.onMessage(i, { t: 'lock', round, slot: pub ? 0 : undefined });
      await flush();
      for (const i of seats) {
        if (key) {
          reveals[i].picks[key] = 0;
          room.onMessage(i, { t: 'commit', kind: key, c: commitOf(room.matchKey(), key, 0, reveals[i].salt) });
        }
        room.onMessage(i, { t: 'go', round });
      }
    } else {
      assert.equal(room.phase, 'intro');
      room.fight!.sim.players[1].hp = 1;
      for (let tick = 0; tick < 1.3 / DT; tick++) room.tick();
    }
    await flush();
  }
  assert.equal(room.phase, 'done');
  for (const i of seats) room.onMessage(i, { t: 'reveal', ...reveals[i] });
  await flush();
  for (const i of seats) room.onMessage(i, { t: 'rematch' });
  assert.equal(room.matchN, 2);
  check();
  for (const i of seats) {
    const view = economy.view(ids[i]);
    assert.equal(view.reserved, 0);
    assert.equal(view.recent.length, 1);
    assert.equal(view.recent[0].result, 'paid');
  }
});

test('mismatched selections explicitly confirm zero and neither wallet is charged', t => {
  const { ready, check, economy, ids } = pair(t);
  ready(1, 200); ready(0, 50);
  check(0);
  for (const i of seats) assert.equal(economy.view(ids[i]).reserved, 0);
});

test('matching choices still confirm zero when one seat has a hold in a different room', t => {
  const { league, ready, check, economy, ids } = pair(t);
  const other = league.open([ids[0], ids[2]], [200, 200]);
  assert.equal(other.confirmed, 200);
  ready(0, 100); ready(1, 100);
  check(0);
  assert.deepEqual(ids.map(id => economy.view(id).reserved), [200, 0, 200]);
});

test('a replacement seat cannot inherit an earlier agreement', t => {
  const { room, bridge, clients, economy, ids, ready, check } = pair(t);
  ready(0, 50);
  room.drop(clients[1]);
  assert.equal(bridge.add(clients[1], ids[2], {}), 1);
  ready(1, 50);
  assert.equal(room.matchN, 0);
  ready(0);
  check(0);
  for (const id of ids) assert.equal(economy.view(id).reserved, 0);
});

for (const delay of ['before', 'after']) test('late Ready arriving ' + delay + ' a rival replacement is ignored', t => {
  const { room, bridge, clients, economy, ids, frame, ready, check } = pair(t);
  const delayed = frame(0, 100);
  if (delay === 'before') {
    room.drop(clients[1]);
    room.onMessage(0, delayed);
  } else room.onMessage(1, { t: 'leave' });
  assert.equal(bridge.add(clients[1], ids[2], {}), 1);
  ready(1, 100);
  if (delay === 'after') room.onMessage(0, delayed);
  assert.equal(room.matchN, 0);
  assert.equal(room.seats[0]!.info.ready, false);
  for (const id of ids) assert.equal(economy.view(id).reserved, 0);
  ready(0, 100);
  check(100);
  assert.deepEqual(ids.map(id => economy.view(id).reserved), [100, 0, 100]);
});

test('legacy free Ready remains valid but a paid Ready needs the current pair', t => {
  const { room, economy, ids, check } = pair(t);
  room.onMessage(0, { t: 'ready', choice: 100 });
  room.onMessage(1, { t: 'ready' });
  assert.equal(room.matchN, 0);
  room.onMessage(0, { t: 'ready' });
  check();
  for (const id of ids) assert.equal(economy.view(id).reserved, 0);
});

test('a lobby refresh for the same pair preserves their agreement', t => {
  const { room, clients, frame, ready, check } = pair(t);
  const delayed = frame(0, 50);
  ready(1, 50);
  assert.equal(room.resume(clients[0], room.seats[0]!.token), 0);
  room.onMessage(0, delayed);
  check(50);
});

test('no extension keeps the original lobby fields', t => {
  const { ready, check } = pair(t, false);
  ready(0, 100); ready(1, 100);
  check();
});

test('failed confirmation rolls back both holds', t => {
  const { league, ids, economy } = pair(t);
  economy.confirmed = () => { throw new Error('read failed'); };
  assert.throws(() => league.open([ids[0], ids[1]], [50, 50]), /read failed/);
  economy.confirmed = () => 100;
  assert.throws(() => league.open([ids[0], ids[1]], [50, 50]), /Invalid room choice/);
  for (const i of seats) assert.equal(economy.view(ids[i]).reserved, 0);
});

const result = { winner: 0, reason: 'settled', rounds: 6 } as const;

test('a lost acknowledgement retries the same fixture without paying a second time', t => {
  const { league, ids, economy, room, ready } = pair(t);
  const finish = league.finish.bind(league), calls: string[] = [];
  league.finish = (fixture, verdict) => {
    calls.push(fixture.id);
    assert.deepEqual(verdict, result);
    const awards = finish(fixture, verdict);
    if (calls.length === 1) throw new Error('lost acknowledgement');
    return awards;
  };
  ready(0, 100); ready(1, 100);
  room.onVerdict!(result);
  room.onVerdict!(result);
  const winner = economy.view(ids[0]);
  assert.deepEqual(calls, [winner.recent[0].matchId, winner.recent[0].matchId]);
  assert.equal(winner.recent.length, 1);
  assert.equal(winner.available, 1094);
  assert.equal(economy.view(ids[1]).available, 900);
  assert.equal(league.request(ids[0], { op: 'view' }).me.wins, 0, 'S6: stakes pay, standings stay frozen');
});

test('two failed settlement attempts release only this fixture without a second verdict', t => {
  const { league, ids, economy, room, ready } = pair(t);
  const attempts: string[] = [];
  economy.finish = (fixture, verdict) => {
    attempts.push(fixture.id);
    assert.deepEqual(verdict, result);
    throw new Error('settlement unavailable');
  };
  ready(0, 100); ready(1, 100);
  room.onVerdict!(result);
  room.onVerdict!(result);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
  for (const i of seats) {
    const wallet = economy.view(ids[i]);
    assert.equal(wallet.available, 1000);
    assert.equal(wallet.reserved, 0);
    assert.equal(wallet.recent.length, 1);
    assert.equal(wallet.recent[0].matchId, attempts[0]);
    assert.equal(wallet.recent[0].net, 0);
  }
});
