// Run with node --import tsx scripts/net-sealed-test.ts. All traffic stays in memory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NetSession } from '../src/net/session';
import { addressOf, newBurner, signDigest, typedDigest, verifyReportSig } from '../src/net/sign';
import { packInput, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import { replayReport, roundReport, type FightReport } from '../src/net/report';
import { baseStats } from '../src/sim/constants';
import { WORLDS } from '../src/sim/worlds';
import { IDLE_INPUT } from '../src/sim/world';

const code = 'ROOM12', game = '0x' + '1'.repeat(40), a = '0x' + '2'.repeat(40), b = '0x' + '3'.repeat(40);
const bound = { t: 'bound', id: '37' } as const;
const match = { t: 'match', key: code + ':1', matchN: 1, seed: 0 } as const;
type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function lobby(seat: 0 | 1 = 0, ready = false): Msg<'lobby'> {
  return { t: 'lobby', code, seat, token: '', state: 'waiting', sealed: game, seats: [
    { name: 'Host', ready, online: true, addr: ready ? a : undefined },
    { name: 'Guest', ready, online: true, addr: ready ? b : undefined },
  ] };
}

function fixture() {
  const sent: ClientMsg[] = [], events: string[] = [], verified: FightReport[] = [];
  const key = newBurner(), addr = addressOf(key);
  const session = new NetSession(m => sent.push(m), {
    lobby: (_code, _seat, _seats, sealed) => events.push(sealed === game ? 'sealed' : 'ordinary'),
    match: () => events.push('match'), bound: id => events.push('bound ' + id),
    error: code => events.push(code), signed: n => events.push('signed ' + n),
    verifiedReport: r => verified.push(r), rematch: () => events.push('rematch'),
    reveal: () => events.push('reveal'), cups: () => events.push('cups'),
  }, { key, addr });
  const receive = (m: ServerMsg) => session.handle(m, 0);
  return { session, events, verified, sent, receive, addr };
}

test('sealed invitation requires explicit SDK consent and sends no ordinary choice or signer', () => {
  const { session, receive, sent, events } = fixture();
  session.create('Host', {}, true);
  assert.ok(sent[0].t === 'create' && sent[0].sealed && !sent[0].addr);
  receive(lobby());
  assert.deepEqual(events, ['sealed']);
  session.ready();
  session.ready(1);
  session.ready('0x' + '0'.repeat(40));
  session.ready(a);
  session.ready(b);
  assert.deepEqual(sent.map(m => m.t), ['create', 'ready']);
  assert.ok(sent[1].t === 'ready' && sent[1].sealedAddr === a && !('choice' in sent[1]));
  session.commit('mission', '');
  session.reveal({}, '');
  session.confirmBinding(42n);
  session.rematch();
  receive({ t: 'reveal', picks: {}, commits: {}, salt: '' });
  receive({ t: 'rematch', seats: [true, true] });
  receive({ t: 'cups' } as Msg<'cups'>);
  assert.deepEqual(events, ['sealed']);
  assert.deepEqual(sent.map(m => m.t), ['create', 'ready']);
  assert.equal(session.boundId, '');
});

test('old servers, changed modes, invalid game or changed room cannot start a sealed match', () => {
  const ordinary = { ...lobby(), sealed: undefined };
  for (const frames of [[ordinary], [lobby(), ordinary], [{ ...lobby(), sealed: 'bad' }],
      [lobby(), { ...lobby(), sealed: b }], [lobby(), { ...lobby(), seat: 1 as const }],
      [lobby(), { ...lobby(), code: 'OTHER' }], [match]]) {
    const { session, receive, events } = fixture();
    session.create('Host', undefined, true);
    frames.forEach(receive);
    receive(match);
    assert.equal(session.phase, 'error');
    assert.equal(events.filter(e => e === 'bad-msg').length, 1);
    assert.ok(!events.includes('match'));
  }
  for (const kind of ['queue', 'create', 'join'] as const) {
    const { session, receive } = fixture();
    if (kind === 'create') session.create('Host');
    else if (kind === 'queue') session.queue();
    else { session.join(code, 'Guest'); receive(ordinary); }
    receive(lobby());
    assert.equal(session.phase, 'error');
  }
});

test('a paired challenge is pinned before lobby consent, never forwarded in ordinary or friendly ready', () => {
  const key = newBurner(), addr = addressOf(key);
  const challenge = '0x' + '84'.repeat(32);
  const proof = signDigest(typedDigest(
    { name: 'BlindFight Duel', version: '1', chainId: 11155111, verifyingContract: game }, 'DuelSeat',
    { DuelSeat: [{ name: 'challenge', type: 'bytes32' }] }, { challenge }), key);
  const f = fixture();
  f.session.create('Host', {}, true);
  f.receive({ ...lobby(), seats: [lobby().seats[0], null] });
  let pinnedAtCallback = false;
  f.session.hooks.lobby = () => { pinnedAtCallback = f.session.duelChallenge === challenge; };
  f.receive({ ...lobby(), duelChallenge: challenge });
  assert.ok(pinnedAtCallback);
  f.session.ready(addr);
  f.session.ready(addr, 'malformed');
  assert.equal(f.sent.length, 1);
  f.session.ready(addr, proof);
  assert.ok(f.sent[1]?.t === 'ready' && f.sent[1].duelProof === proof && !('choice' in f.sent[1]));
  for (const ordinary of [false, true]) {
    const other = fixture();
    other.session.create('Host', {}, !ordinary);
    other.receive({ ...lobby(), sealed: ordinary ? undefined : game });
    other.session.ready(ordinary ? 1 : addr, proof);
    assert.ok(other.sent[1]?.t === 'ready' && !('duelProof' in other.sent[1]));
  }
});

test('reject malformed, newly introduced, removed or changed challenges after pairing', () => {
  const challenge = '0x' + '73'.repeat(32);
  const valid = { ...lobby(), duelChallenge: challenge };
  for (const frames of [
    [{ ...lobby(), duelChallenge: challenge.slice(2) }], [{ ...lobby(), duelChallenge: '0x12' }],
    [{ ...lobby(), duelChallenge: challenge + '00' }], [valid, lobby()], [lobby(), valid],
    [valid, { ...valid, duelChallenge: '0x' + '19'.repeat(32) }],
  ]) {
    const f = fixture();
    frames.forEach(f.receive);
    assert.equal(f.session.phase, 'error');
    assert.equal(f.events.at(-1), 'bad-msg');
  }
});

test('an explicit local consent and both distinct accounts are required before binding', () => {
  const { session, receive, events } = fixture();
  session.join(code, 'Guest');
  receive(lobby(1));
  receive(lobby(1, true));
  receive(bound);
  assert.equal(session.phase, 'error');
  assert.ok(!events.includes('bound 37'));
  const host = fixture();
  host.session.create('Host', undefined, true);
  host.receive(lobby());
  host.session.ready(a);
  const both = lobby(0, true);
  both.seats[1]!.addr = a;
  host.receive(both);
  assert.equal(host.session.phase, 'error');
});

function paired(seat: 0 | 1 = 0) {
  const f = fixture();
  if (seat === 0) f.session.create('Host', {}, true);
  else f.session.join(code, 'Guest');
  f.receive(lobby(seat));
  f.session.ready(seat === 0 ? a : b);
  f.receive(lobby(seat, true));
  assert.deepEqual(f.events, ['sealed', 'sealed']);
  f.session.sendSealed({ t: 'bind', id: bound.id });
  assert.equal(f.sent.filter(m => m.t === 'bind').length, seat === 0 ? 1 : 0);
  return f;
}

function playing(seat: 0 | 1 = 0) {
  const f = paired(seat);
  f.receive(bound);
  f.session.sendSealed({ t: 'dealt', id: bound.id, seed: 0 });
  f.receive(match);
  assert.equal(f.session.boundId, bound.id);
  assert.deepEqual(f.events.slice(-2), ['bound 37', 'match']);
  return f;
}

test('both seats keep the same binding through resume and relay the repeated bound to retry signatures', () => {
  for (const seat of [0, 1] as const) {
    const f = playing(seat);
    f.receive({ ...lobby(seat, true), state: 'playing' });
    f.receive(match);
    f.receive(bound);
    assert.equal(f.session.boundId, bound.id);
    assert.deepEqual(f.events.slice(-3), ['sealed', 'match', 'bound 37']);
    f.receive({ ...bound, id: '38' });
    assert.equal(f.session.phase, 'error');
    assert.ok(!f.events.includes('bound 38'));
  }
});

test('reject invalid IDs, seat swap, no local deal, different seed and unsolicited rematch', () => {
  for (const id of ['-1', '0', '37.0', '037', (1n << 256n).toString()]) {
    const f = paired(1);
    f.receive({ ...bound, id });
    assert.equal(f.session.phase, 'error');
  }
  const swapped = paired();
  const altered = lobby(0, true);
  altered.seats[1]!.addr = game;
  swapped.receive(altered);
  assert.equal(swapped.session.phase, 'error');
  const missing = paired();
  missing.receive(bound);
  missing.session.sendSealed({ t: 'dealt', id: '38', seed: 0 });
  missing.receive(match);
  assert.equal(missing.session.phase, 'error');
  const mismatch = paired();
  mismatch.receive(bound);
  mismatch.session.sendSealed({ t: 'dealt', id: bound.id, seed: 1 });
  mismatch.receive(match);
  assert.equal(mismatch.session.phase, 'error');
  const rematch = playing();
  rematch.receive({ ...match, key: 'different', matchN: 2 });
  assert.equal(rematch.session.phase, 'error');
});

// Two short timeout battles. The higher remaining HP gives seat zero one point in each.
function battle(n: number): [Msg<'fight'>, Msg<'end'>] {
  const world = WORLDS[0], map = world.maps[0];
  const start: Msg<'fight'> = {
    t: 'fight', n, round: 1, worldId: world.id, map: map.name, seed: 456 + n,
    stats: [{ ...baseStats(), maxHp: 200 }, { ...baseStats(), maxHp: 50 }],
    cards: [[], []], score: { rounds: [0, 0], battle: [n - 1, 0] }, introS: 0, newWorld: n === 1, worldN: 1,
  };
  const log: NonNullable<Msg<'end'>['log']> = [[packInput(IDLE_INPUT)], [packInput(IDLE_INPUT)]];
  const report = replayReport(code, n, map, start.stats, start.seed, log, 1, 0)!;
  return [start, {
    t: 'end', n, k: 1, round: 1, timeout: true, points: [1, 0], winner: 0, records: [],
    score: { rounds: [0, 0], battle: [n, 0] }, report, log,
  }];
}
const round: Msg<'round'> = { t: 'round', round: 1, winner: 0, wins: [1, 0], battles: [1, 2], report: roundReport(code, 1, 0, []) };

test('the coordinator receives a round once after replay and can relay signatures without ordinary signing', () => {
  const f = playing();
  const outgoing = { t: 'sign', n: 1, hash: '', sig: 'synthetic' } as const;
  battle(1).forEach(f.receive);
  battle(2).forEach(f.receive);
  f.receive(round);
  f.receive({ t: 'signed', n: 1, sigs: [null, 'synthetic'] });
  assert.equal(f.events.at(-1), 'signed 1');
  f.session.sendSealed(outgoing);
  assert.equal(f.verified.length, 0);
  f.session.drainReplay();
  assert.equal(f.session.verifiedOk, 2);
  assert.deepEqual(f.verified, [round.report]);
  f.receive(match);
  f.receive(bound);
  f.receive(round);
  f.session.confirmBinding(37n);
  f.session.drainReplay();
  assert.equal(f.verified.length, 1);
  assert.ok(!f.sent.some(m => m.t === 'sign'));
  f.session.sendSealed(outgoing);
  assert.equal(f.sent.filter(m => m.t === 'sign').length, 1);
});

test('no signatures for fabricated round coverage, mismatched reports or a round ending too soon', () => {
  for (const frame of [
    { ...round, battles: [] }, { ...round, battles: [1] }, { ...round, battles: [1, 1] },
    { ...round, battles: [2, 1] }, { ...round, battles: [2, 3] }, { ...round, battles: [1, 2, 3] },
    { ...round, winner: 1 as const }, { ...round, report: { ...round.report, kills: [1] } },
    { ...round, report: { ...round.report, hash: 'changed' } },
    { ...round, report: { ...round.report, match: 'other' } },
    { ...round, round: 2, report: { ...round.report, n: 2 } },
  ]) {
    const f = playing();
    for (const n of [1, 2, 3]) battle(n).forEach(f.receive);
    f.receive(frame);
    f.session.drainReplay();
    assert.equal(f.session.phase, 'error');
    assert.equal(f.verified.length, 0);
    assert.ok(!f.sent.some(m => m.t === 'sign'));
  }
});

test('invalid input logs and false or incomplete end frames cannot pass replay', () => {
  const [fight, end] = battle(1);
  for (const frame of [
    { ...end, report: { ...end.report, hash: 'wrong' } }, { ...end, report: { ...end.report, match: 'other' } },
    { ...end, log: [[], []] }, { ...end, log: undefined }, { ...end, log: [null, []] },
    { ...end, report: null }, { ...end, k: 0 }, { ...end, n: 2 }, { ...end, round: 2 },
    { ...end, winner: 1 }, { ...end, points: [0, 1] },
  ]) {
    const f = playing();
    f.receive(fight);
    f.receive(frame as Msg<'end'>);
    battle(2).forEach(f.receive);
    f.receive(round);
    f.session.drainReplay();
    assert.equal(f.session.phase, 'error');
    assert.equal(f.verified.length, 0);
  }
});

test('reject a signed frame before a confirmed match, invalid round or malformed pair', () => {
  const early = paired(1);
  early.receive({ t: 'signed', n: 1, sigs: [null, 'synthetic'] });
  assert.equal(early.session.phase, 'error');
  for (const invalid of [{ n: 0, sigs: [null, null] }, { n: 7, sigs: [null, null] },
      { n: 1, sigs: [null] }, { n: 1, sigs: [null, 123] }]) {
    const f = playing();
    f.receive({ t: 'signed', ...invalid } as Msg<'signed'>);
    assert.ok(!f.events.some(e => e.startsWith('signed ')));
    assert.equal(f.session.phase, 'error');
  }
});

test('only a challenged, completed and fully signed match can deliver one ranked receipt or offline fallback', () => {
  const claim: Msg<'cups'> = {
    t: 'cups', matchId: 'd5:' + 'ab'.repeat(32),
    award: { season: '2026-12', delta: 10, cups: 10, clan: null, clanDelta: 0, reason: 'settled', result: 'win' },
  };
  const offline: Msg<'cups'> = { t: 'cups', matchId: '',
    award: { ...claim.award, cups: 0, delta: 0, result: 'unranked', reason: 'offline' } };
  for (const kind of ['ranked', 'offline', 'friendly'] as const) {
    const f = fixture(), key = newBurner();
    const challenge = '0x' + 'f1'.repeat(32);
    const proof = signDigest(typedDigest(
      { name: 'BlindFight Duel', version: '1', chainId: 11155111, verifyingContract: game }, 'DuelSeat',
      { DuelSeat: [{ name: 'challenge', type: 'bytes32' }] }, { challenge }), key);
    const invite = lobby(1);
    if (kind !== 'friendly') invite.duelChallenge = challenge;
    f.session.join(code, 'Guest');
    f.receive(invite);
    f.session.ready(addressOf(key), proof);
    const ready = lobby(1, true);
    ready.seats[1]!.addr = addressOf(key);
    f.receive({ ...ready, duelChallenge: invite.duelChallenge });
    f.receive(bound);
    f.session.sendSealed({ t: 'dealt', id: bound.id, seed: 0 });
    f.receive(match);
    // The coordinator verifies the actual signatures in the full sealed-match system test.
    for (let r = 1; r <= 6; r++) {
      const battles = [r * 2 - 1, r * 2];
      for (const n of battles) {
        const [fight, end] = battle(n);
        f.receive({ ...fight, round: r });
        f.receive({ ...end, round: r });
      }
      f.receive({ ...round, battles, round: r, report: roundReport(code, r, 0, []) });
      f.session.drainReplay();
      f.session.sendSealed({ t: 'sign', n: r, sig: proof, hash: '' });
      f.receive({ t: 'signed', n: r, sigs: [r === 6 && kind === 'offline' ? null : proof, proof] });
    }
    assert.equal(f.verified.length, 6);
    f.receive(claim);
    f.receive({ t: 'done', wins: [6, 0] });
    if (kind === 'offline') {
      f.receive(offline);
      f.receive({ t: 'signed', n: 6, sigs: [proof, proof] });
    }
    for (const matchId of ['', 'other', 'd5:01', 'd5:' + 'E'.repeat(64), claim.matchId + '0']) {
      f.receive({ ...claim, matchId });
    }
    f.receive({ ...offline, award: { ...offline.award, reason: 'void' } });
    assert.ok(!f.events.includes('cups'));
    f.receive(kind === 'offline' ? offline : claim);
    f.receive(claim);
    assert.equal(f.events.filter(e => e === 'cups').length, kind === 'friendly' ? 0 : 1);
  }
});

test('ordinary ready choice and signing still work, and only a new match resets verification', () => {
  const f = fixture();
  f.session.create('Host');
  f.receive({ ...lobby(), sealed: undefined });
  f.session.ready(2);
  assert.ok(f.sent[1].t === 'ready' && f.sent[1].choice === 2 && !('sealedAddr' in f.sent[1]));
  f.receive(match);
  battle(1).forEach(f.receive);
  battle(2).forEach(f.receive);
  f.receive(round);
  f.session.drainReplay();
  const signed = f.sent.find(m => m.t === 'sign');
  assert.ok(signed && verifyReportSig(round.report, f.session.domain, signed.sig, f.addr));
  assert.equal(f.verified.length, 0);
  f.receive(match);
  assert.equal(f.session.verifiedOk, 2);
  const [fight, end] = battle(3);
  f.receive(fight);
  f.receive({ ...end, report: { ...end.report, hash: 'wrong' } });
  f.session.drainReplay();
  assert.equal(f.session.verifiedBad, 1);
  f.receive({ ...match, key: 'rematch', matchN: 2 });
  f.session.drainReplay();
  assert.equal(f.session.mine.length, 0);
  assert.equal(f.session.verifiedOk, 0);
  assert.equal(f.session.verifiedBad, 0);
  assert.equal(f.session.badInfo.length, 0);
});
