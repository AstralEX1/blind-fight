// Run from server/ with node --import tsx --test test/rematch-look.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { starterLook } from '../../game/src/loot/catalog';
import { commitOf, secretKey, type Reveal } from '../../game/src/net/pvp-ledger';
import { NetSession } from '../../game/src/net/session';
import { DT } from '../../game/src/sim/constants';
import { Room } from '../src/room';

const seats = [0, 1] as const;
const original = seats.map(i => ({ ...starterLook(i ? 'blue' : 'squib'), solarCrown: i === 1 }));

async function settledRoom() {
  const room = new Room('OUTFIT');
  room.seedOverride = 4242;
  room.battleTimeoutS = DT;
  const clients = seats.map(i => new NetSession(msg => room.onMessage(i, msg)));
  for (const i of seats) {
    room.addSeat({ close() {}, send(msg) {
      if (msg.t === 'lobby' || msg.t === 'match') clients[i].handle(structuredClone(msg), 0);
    } }, 'Player ' + i, original[i], undefined);
  }
  for (const i of seats) clients[i].ready();
  const reveals: Reveal[] = seats.map(i => ({ picks: {}, salt: 'wardrobe-test-' + i }));
  await flush();
  for (let step = 0; step < 30 && room.phase !== 'done'; step++) {
    if (room.phase === 'draft') {
      const { round, category } = room.match!;
      const pub = category === 'upgrade' || category === 'curse';
      const key = pub ? undefined : secretKey(round);
      for (const i of seats) clients[i].lock(round, pub ? 0 : undefined);
      await flush();
      for (const i of seats) {
        if (key) {
          reveals[i].picks[key] = 0;
          clients[i].commit(key, commitOf(room.matchKey(), key, 0, reveals[i].salt));
        }
        clients[i].go(round);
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
  return { room, clients };
}

test('both seats see new cosmetics on rematch and keep their own league flags', async () => {
  const { room, clients } = await settledRoom();
  const updates = original.map((look, i) => ({ ...look, hat: 'wizard',
    finish: i ? 'aurora' : 'solstice', solarCrown: !look.solarCrown }));
  for (const i of seats) clients[i].rematch(updates[i]);
  assert.equal(room.matchN, 2);
  for (const client of clients) for (const i of seats) {
    assert.deepEqual(client.seats[i]?.look, { ...updates[i], solarCrown: original[i].solarCrown });
  }
  clients[0].rematch(original[0]);
  assert.deepEqual(room.seats[0]?.info.look, clients[0].seats[0]?.look, 'ignore changes during a match');
});

test('legacy or malformed rematch leaves the prior look intact', async () => {
  const { room, clients } = await settledRoom();
  clients[0].rematch();
  clients[1].rematch({ skin: 'bogus', solarCrown: false });
  assert.equal(room.matchN, 2);
  for (const client of clients) assert.deepEqual(client.seats.map(s => s?.look), original);
});
