// Drive the real room state machine. Only the duration and end state of each battle are fixed for repeatability.
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { Room, type Conn, type RoomVerdict } from '../src/room';
import { commitOf, secretKey, type Reveal, type SecretPickKind } from '../../game/src/net/pvp-ledger';
import { NetSession } from '../../game/src/net/session';
import { DRAFT_S, RECONNECT_S, type ServerMsg } from '../../game/src/net/protocol';
import { LocalLedger } from '../../game/src/sim/local-ledger';
import { Match, ROUNDS } from '../../game/src/sim/match';
import { DT } from '../../game/src/sim/constants';
import type { KillRecord } from '../../game/src/sim/killfacts';

const seats = [0, 1] as const;
const seed = 4242;
const seconds = (room: Room, n: number) => { for (let i = 0; i < Math.round(n / DT); i++) room.tick(); };

async function play(options: { rounds?: number; omit?: SecretPickKind; badSlot?: boolean; noKills?: boolean } = {}) {
  const room = new Room('REPLAY');
  room.seedOverride = seed;
  room.battleTimeoutS = DT;
  const events: ServerMsg['t'][][] = [[], []];
  const conns: Conn[] = seats.map((s) => ({ send: (msg) => { events[s].push(msg.t); }, close() {} }));
  const verdicts: RoomVerdict[] = [], starts: number[] = [];
  room.onMatchStart = () => { starts.push(room.matchN); };
  room.onVerdict = (v) => { verdicts.push(v); };
  const openings: Reveal[] = seats.map((s) => ({ picks: {}, salt: 'test-seat-' + s }));
  for (const s of seats) {
    room.addSeat(conns[s], 'Fighter ' + s, undefined, undefined);
    room.onMessage(s, { t: 'ready' });
  }
  await flush();
  assert.deepEqual(starts, [1]);
  // A reference match locks the same slots directly into the local ledger without any networking or replay.
  const ref = await Match.create({ seed, ledger: new LocalLedger((seed * 7919 + 3) >>> 0), bots: [false, false] });
  const reveal = (s: 0 | 1, changes: Partial<Reveal> = {}) => room.onMessage(s, { t: 'reveal', ...openings[s], ...changes });
  reveal(0); // premature openings are ignored
  while (room.reports.length < (options.rounds ?? ROUNDS)) {
    const m = room.match!, round = m.round;
    if (room.phase === 'draft') {
      const pub = m.category === 'upgrade' || m.category === 'curse';
      const key = pub ? undefined : secretKey(round);
      const choices: [number, number] = [0, options.noKills ? 0 : 1];
      for (const s of seats) room.onMessage(s, { t: 'lock', round, slot: pub ? choices[s] : undefined });
      await ref.draft(choices);
      await flush();
      if (key) {
        for (const s of seats) {
          const slot = s === 1 && options.badSlot && key === 'vulnerability' ? 3 : choices[s];
          const opening = openings[s];
          opening.picks[key] = slot;
          if (s === 1 && options.omit === key) continue;
          room.onMessage(s, { t: 'commit', kind: key, c: commitOf(room.matchKey(), key, slot, opening.salt) });
          room.onMessage(s, { t: 'commit', kind: key, c: commitOf(room.matchKey(), key, slot, 'replacement') });
        }
      }
      for (const s of seats) room.onMessage(s, { t: 'go', round });
      await flush();
    } else {
      assert.equal(room.phase, 'intro');
      const killer = round % 2 ? 0 : 1, victim = killer === 0 ? 1 : 0;
      const sim = room.fight!.sim;
      sim.players[victim].hp = 1;
      // Public rounds tie 3:3. Seat 0's kills score private objectives, seat 1's have no matching facts.
      const records: KillRecord[] = options.noKills ? [] : [{ tick: 1, cause: 'gun', selfOut: false, mask: killer === 0 ? 0x3ff : 0, killer, victim }];
      sim.kills.push(...records);
      seconds(room, 1.3);
      await ref.recordBattle({ records, points: killer === 0 ? [1, 0] : [0, 1] });
      await flush();
    }
  }
  assert.equal(verdicts.length, 0);
  assert(!events.some((e) => e.includes('reveal')));
  return { room, conns, events, starts, verdicts, reveal, ref, openings };
}

// Rounds 4–6 have a private submission immediately followed by a public choice under the same round number.
// Disconnect on each side of the private acknowledgement, including the return commitment frame.
for (const round of [4, 5, 6]) for (const lost of ['lock', 'ack', 'commit']) {
  const { room } = await play({ rounds: round - 1 });
  const kind = secretKey(round)!;
  const replies: string[] = [];
  let dropping = false, interrupted = false, attempts = 0;
  const session = new NetSession((msg) => {
    if (msg.t === 'commit') attempts++;
    if (!interrupted && (msg.t === 'lock' && lost === 'lock' || msg.t === 'commit' && lost === 'commit')) {
      dropping = interrupted = true;
    }
    if (!dropping) room.onMessage(0, msg);
  }, {
    drafted: (r, picks) => {
      assert.equal(r, round);
      replies.push(picks ? 'public' : 'secret');
      if (!picks) session.commit(kind, commitOf(room.matchKey(), kind, 0, 'test-seat-0'));
      else assert.deepEqual(picks, [round === 5 ? 2 : null, 1]);
    },
  });
  const conn: Conn = { close() {}, send(msg) {
    if (!interrupted && lost === 'ack' && msg.t === 'drafted') dropping = interrupted = true;
    if (!dropping) session.handle(msg, 0);
  } };
  const reconnect = () => {
    room.drop(conn);
    dropping = false;
    room.resume(conn, room.seats[0]!.token);
  };
  reconnect();
  session.lock(round);
  room.onMessage(1, { t: 'lock', round });
  await flush();
  assert(interrupted);
  reconnect();
  await flush();
  reconnect();
  assert.deepEqual(replies, ['secret'], 'missed or duplicated private acknowledgement after losing ' + lost);
  assert.equal(attempts, lost === 'commit' ? 2 : 1);
  assert.deepEqual(room.draft.locks, [false, false]);
  session.lock(round, round === 5 ? 2 : null);
  room.onMessage(1, { t: 'lock', round, slot: 1 });
  reconnect();
  assert.deepEqual(replies, ['secret', 'public']);
  for (const s of seats) room.onMessage(s, { t: 'go', round });
  await flush();
  assert.equal(room.phase, 'intro');
}

// The wire dropped across a battle boundary. Deliver its missing end before the new fight, exactly once.
for (const phase of ['intro', 'fight']) {
  const { room } = await play({ rounds: 0 });
  const order: string[] = [];
  const session = new NetSession(() => {}, {
    end: e => { order.push('end ' + e.n); },
    fight: (f, _score, resume) => { order.push((resume ? 'resume ' : 'fight ') + f.n); },
  });
  let dropped = false;
  const conn: Conn = { close() {}, send(msg) {
    if (msg.t === 'end') dropped = true;
    if (!dropped) session.handle(msg, 0);
  } };
  room.resume(conn, room.seats[0]!.token);
  for (const s of seats) room.onMessage(s, { t: 'lock', round: 1 });
  for (const s of seats) room.onMessage(s, { t: 'go', round: 1 });
  await flush();
  seconds(room, 1.3);
  await flush();
  room.battleTimeoutS = 10;
  if (phase === 'fight') seconds(room, 1.25);
  assert.equal(room.phase, phase);
  assert.deepEqual(order, ['fight 1']);
  room.drop(conn);
  const resumed: Conn = { close() {}, send: msg => session.handle(msg, 0) };
  room.resume(resumed, room.seats[0]!.token);
  room.resume(resumed, room.seats[0]!.token);
  session.drainReplay();
  assert.deepEqual(order, ['fight 1', 'end 1', 'fight 2', 'resume 2']);
  assert.equal(session.verifiedOk, 1);
  assert.equal(session.verifiedBad, 0);
  const fresh = new NetSession(() => {}, { end: () => assert.fail('a fresh client booked an unseen battle') });
  room.resume({ close() {}, send: msg => fresh.handle(msg, 0) }, room.seats[0]!.token);
  assert.equal(fresh.fight?.n, 2);
}

for (const noKills of [false, true]) {
  const { room, conns, events, starts, verdicts, reveal, ref } = await play({ noKills });
  const reference = await ref.settle();
  assert.deepEqual(ref.wins, [3, 3]);
  assert.equal(reference.winner, noKills ? 1 : 0); // tie-break vs. private objective win
  assert.equal(room.phase, 'done');
  reveal(1);
  for (const s of seats) room.onMessage(s, { t: 'rematch' });
  assert(!events.some((e) => e.includes('reveal')));
  assert.deepEqual(starts, [1]);
  reveal(0);
  for (const s of seats) room.onMessage(s, { t: 'rematch' });
  await flush();
  assert.deepEqual(starts, [1]);
  assert.deepEqual(verdicts, [{ winner: reference.winner, reason: 'settled', rounds: 6 }]);
  assert(events.every((e) => e.filter((t) => t === 'reveal').length === 1));
  reveal(0);
  room.drop(conns[1]);
  room.resume(conns[1], room.seats[1]!.token);
  seconds(room, RECONNECT_S + 1);
  assert.equal(events[1].filter((t) => t === 'reveal').length, 2);
  assert.equal(verdicts.length, 1);
  for (const s of seats) room.onMessage(s, { t: 'rematch' });
  await flush();
  assert.deepEqual(starts, [1, 2]);
  room.onMessage(0, { t: 'leave' });
  assert.deepEqual(verdicts[1], { winner: null, reason: 'void', rounds: 0 });
}

// Drop the final client frame after the browser considered it sent. Only a repeated done for the same
// match may resend it; a verified opening, an abort or a rematch must clear the pending frame.
{
  const { room, verdicts, reveal, openings } = await play();
  let attempts = 0;
  const session = new NetSession((msg) => {
    if (msg.t === 'reveal' && ++attempts > 1) room.onMessage(0, msg);
  });
  const conn: Conn = { send: (msg) => session.handle(msg, 0), close() {} };
  const match = { t: 'match', key: room.matchKey(), seed, matchN: 1 } as const;
  const done: ServerMsg = { t: 'done', wins: [3, 3] };
  session.handle(match, 0);
  session.reveal(openings[0].picks, openings[0].salt);
  assert.equal(attempts, 0);
  session.handle(done, 0);
  assert.equal(attempts, 1);
  reveal(1);
  room.resume(conn, room.seats[0]!.token);
  await flush();
  assert.equal(verdicts[0].reason, 'settled');
  room.resume(conn, room.seats[0]!.token);
  assert.equal(attempts, 2);
  session.reveal(openings[0].picks, openings[0].salt);
  session.handle({ t: 'over', winner: 1, reason: 'forfeit', score: room.score() }, 0);
  session.handle(done, 0);
  assert.equal(attempts, 3);
  session.reveal(openings[0].picks, openings[0].salt);
  session.handle({ ...match, key: 'REPLAY-2', matchN: 2 }, 0);
  session.handle(done, 0);
  assert.equal(attempts, 4);
}

for (const fault of ['wrong salt', 'undealt slot', 'missing commit', 'missing reveal', 'both invalid', 'both absent']) {
  const { room, events, verdicts, reveal, openings, conns } = await play({
    omit: fault === 'missing commit' ? 'mission2' : undefined, badSlot: fault === 'undealt slot',
  });
  if (fault === 'missing commit') {
    room.onMessage(1, { t: 'commit', kind: 'mission2', c: commitOf(room.matchKey(), 'mission2', 1, openings[1].salt) });
  }
  if (fault === 'both invalid') {
    reveal(0, { picks: {} });
    reveal(1, { salt: '' });
  } else if (fault !== 'both absent') {
    reveal(0);
    if (fault !== 'missing reveal') reveal(1, fault === 'wrong salt' ? { salt: 'changed' } : {});
  }
  seconds(room, RECONNECT_S + 1);
  for (const s of seats) reveal(s);
  await flush();
  assert.deepEqual(verdicts, [fault.startsWith('both')
    ? { winner: null, reason: 'void', rounds: 6 } : { winner: 0, reason: 'forfeit', rounds: 6 }], fault);
  assert(events.every((e) => e.includes('over') && !e.includes('reveal')), fault);
  const before = events[0].length;
  room.resume(conns[0], room.seats[0]!.token);
  assert.deepEqual(events[0].slice(before), ['lobby', 'peer', 'over']);
  assert.equal(verdicts.length, 1);
}

for (const fault of ['drop', 'both drop', 'no commits', 'both idle', 'leave']) {
  const { room, conns, verdicts } = await play({ rounds: 1, omit: fault === 'no commits' ? 'vulnerability' : undefined });
  room.drop(conns[0]);
  seconds(room, RECONNECT_S - 1);
  assert.equal(verdicts.length, 0);
  room.resume(conns[0], room.seats[0]!.token);
  if (fault === 'both idle') seconds(room, DRAFT_S + 1);
  else if (fault === 'leave') room.onMessage(0, { t: 'leave' });
  else {
    room.drop(conns[0]);
    if (fault === 'both drop') room.drop(conns[1]);
    seconds(room, RECONNECT_S + 1);
  }
  room.onMessage(0, { t: 'leave' });
  assert.deepEqual(verdicts, [fault === 'drop' || fault === 'leave'
    ? { winner: 1, reason: 'forfeit', rounds: 1 } : { winner: null, reason: 'void', rounds: 1 }], fault);
}
console.log('Room verdicts passed: score replay, ties, reveal deadlines, commitment binding, reconnects, forfeits and rematches.');
