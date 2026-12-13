// Offline only. A synthetic SDK port signs with fresh in-memory test accounts, independently via viem.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { SealedDuel, type SealedClient } from '../src/chain/sealed-duel';
import { Emitter } from '../src/chain/sdk/events';
import { killsHash, reportDomain, reportTypes } from '../src/chain/sdk/blindfight';
import type { ClientMsg } from '../src/net/protocol';
import type { FightReport } from '../src/net/report';

type Seat = 0 | 1;
const accounts = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())] as const;
const seats = [accounts[0].address, accounts[1].address] as const;
const game = '0x0000000000000000000000000000000000000001';
const id = 9007199254740993n;
const seed = 0xffffffff;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const report = (n: number): FightReport => ({
  match: 'JUNGLE', n, winner: n % 2 as Seat, kills: [5, 0x8002, 0x4000, 0x8000], ticks: 0, hash: '',
});

function sign(seat: Seat, round: number, winner: number, words: number[], matchId = id, chainId = 11155111, contract: Hex = game) {
  return accounts[seat].signTypedData({
    domain: reportDomain(chainId, contract), primaryType: 'FightReport', types: reportTypes,
    message: { matchId, round, winner, killsHash: killsHash(words) },
  });
}

class Port implements SealedClient {
  readonly events = new Emitter();
  readonly onAny = this.events.onAny.bind(this.events);
  readonly address: Hex;
  seat: Seat = 0;
  matchId: string | undefined;
  mode: 'bot' | 'pvp' | undefined;
  actions: string[] = [];
  checks: string[] = [];
  signed: number[] = [];
  submitted: { n: number; winner: number; words: number[]; a: Hex; b: Hex }[] = [];
  constructor(me: Seat) { this.address = seats[me]; }
  createPvpMatch(peer: Hex) {
    this.mode = 'pvp';
    this.actions.push(peer.toLowerCase() === seats[1].toLowerCase() ? 'create' : 'wrong opponent');
    return { jobId: 'create' };
  }
  joinPvpMatch(matchId: string) {
    this.actions.push('join');
    this.mode = 'pvp';
    this.seat = 1;
    this.matchId = matchId;
    return { jobId: 'join' };
  }
  async verifyPvpMatch(value: string, pair: readonly [Hex, Hex], phase: 'waiting' | 'active') {
    this.checks.push(phase);
    return value === String(id) && pair.every((x, i) => x.toLowerCase() === seats[i].toLowerCase());
  }
  async signReport(n: number, winner: number, words: readonly unknown[]) {
    this.signed.push(n);
    return sign(this.seat, n, winner, words as number[]);
  }
  submitReport(n: number, winner: number, words: readonly unknown[], sigs?: { a: Hex; b: Hex }) {
    this.submitted.push({ n, winner, words: [...words] as number[], ...sigs! });
    return { jobId: null };
  }
  finalize() { this.actions.push('finalize'); return { jobId: 'finish' }; }
  created() {
    this.matchId = id.toString();
    this.events.emit('match.created', { matchId: this.matchId, hash: '0x', block: 1 });
  }
  secret() { this.events.emit('deals.secretReady', { vuln: [], mission: [], vuln2: [], mission2: [], intrigue: [] }); }
  public(value = seed) { this.events.emit('deals.publicReady', { seed: value, upgrade3: [], upgrade5: [], curse: [] }); }
}

function rig(seat: Seat) {
  const port = new Port(seat);
  const messages: ClientMsg[] = [];
  const failures: string[] = [];
  const duel = new SealedDuel(port, seat, game, { send: m => messages.push(m), fail: e => failures.push(e) });
  return { duel, port, messages, failures };
}
async function active(seat: Seat) {
  const fixture = rig(seat);
  const { duel, port } = fixture;
  duel.pair(seats);
  if (seat === 1) { duel.bound(id); await tick(); }
  port.created();
  if (seat === 0) duel.bound(id);
  port.secret();
  port.public();
  await tick();
  assert.ok(duel.accepts(seed));
  return fixture;
}

test('A binds once, verifies the active match after both deals, and relays only the public seed', async () => {
  const { duel, port, messages, failures } = rig(0);
  assert.deepEqual(port.actions, []);
  duel.pair(seats);
  duel.pair(seats);
  port.created();
  port.created();
  port.public(0);
  port.secret();
  assert.equal(duel.accepts(0), false);
  assert.deepEqual(messages, [{ t: 'bind', id: String(id) }]);
  duel.bound(id);
  port.secret();
  port.public(0);
  await tick();
  assert.deepEqual(port.actions, ['create']);
  assert.deepEqual(port.checks, ['active']);
  assert.deepEqual(messages, [{ t: 'bind', id: String(id) }, { t: 'dealt', id: String(id), seed: 0 }]);
  assert.ok(duel.accepts(0));
  assert.equal(duel.accepts(1), false);
  assert.equal(failures.length, 0);
  port.public(1);
  assert.equal(failures.length, 1);
  assert.equal(duel.accepts(0), false);
});

test('B checks the invitation before joining even when bound arrives before the pair', async () => {
  const { duel, port, messages } = rig(1);
  duel.bound(id);
  duel.pair(seats);
  duel.bound(id);
  duel.pair(seats);
  assert.deepEqual(port.actions, []);
  await tick();
  assert.deepEqual(port.actions, ['join']);
  port.created();
  port.public();
  await tick();
  assert.equal(messages.length, 0);
  port.secret();
  await tick();
  assert.ok(duel.accepts(seed));
  assert.deepEqual(port.checks, ['waiting', 'active']);
  assert.deepEqual(messages, [{ t: 'dealt', id: String(id), seed }]);
  duel.bound(id + 1n);
  assert.equal(duel.accepts(seed), false);
});

test('wrong identities, stale IDs, failed checks and cancellation stop setup', async () => {
  for (const pair of [[seats[1], seats[0]], [seats[0], seats[0]], [seats[0], '0x']] as const) {
    const { duel, port, failures } = rig(0);
    duel.pair(pair);
    duel.pair(seats);
    assert.equal(failures.length, 1);
    assert.equal(port.actions.length, 0);
  }
  for (const invalid of [0n, -1n, 1n << 256n]) {
    const { duel, port, failures } = rig(1);
    duel.pair(seats);
    duel.bound(invalid);
    assert.equal(failures.length, 1);
    assert.equal(port.checks.length, 0);
  }
  for (const cancel of [false, true]) {
    const { duel, port, failures } = rig(1);
    port.verifyPvpMatch = async () => cancel;
    duel.pair(seats);
    duel.bound(id);
    if (cancel) duel.dispose();
    await tick();
    assert.equal(port.actions.length, 0);
    assert.equal(failures.length, cancel ? 0 : 1);
  }
  const { duel, port, messages, failures } = rig(0);
  port.verifyPvpMatch = async () => false;
  duel.pair(seats);
  port.created();
  duel.bound(id);
  port.secret();
  port.public();
  await tick();
  assert.equal(failures.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(duel.accepts(seed), false);
});

test('B mirrors and caps words, caches signatures, submits in order, and finalizes once', async () => {
  const { duel, port, messages, failures } = await active(1);
  duel.finish();
  for (const n of [6, 5, 4, 3, 2, 1]) {
    const r = report(n);
    const peer = await sign(0, n, r.winner, r.kills);
    duel.signed(n, [peer, null]);
    duel.verified(r);
    duel.verified(r);
    assert.ok(!port.signed.includes(n));
    const local = [0x8005, 2, 0xc000, 0, 9];
    duel.book(n, r.winner === 1 ? 0 : 1, local);
    local[0] = 0;
    r.kills[0] = 0;
    await tick();
    const msg = messages.at(-1);
    assert.ok(msg?.t === 'sign' && msg.n === n && msg.hash === '');
    if (n === 6) {
      const count = messages.length;
      duel.bound(id);
      assert.equal(messages.length, count + 1);
      assert.ok(messages.at(-1)?.t === 'sign' && JSON.stringify(messages.at(-1)) === JSON.stringify(msg));
    }
    duel.signed(n, [null, msg.sig]);
    duel.signed(n, [peer, msg.sig]);
    if (n > 1) assert.equal(port.submitted.length, 0);
  }
  duel.finish();
  assert.deepEqual(port.signed, [6, 5, 4, 3, 2, 1]);
  assert.deepEqual(port.submitted.map(x => x.n), [1, 2, 3, 4, 5, 6]);
  for (const { n, winner, words, a, b } of port.submitted) {
    assert.deepEqual(words, report(n).kills);
    assert.equal(winner, report(n).winner);
    assert.ok(a === await sign(0, n, winner, words) && b === await sign(1, n, winner, words));
  }
  assert.deepEqual(port.actions, ['join', 'finalize']);
  assert.deepEqual(failures, []);
});

test('no signing for inconsistent, incomplete or malformed replay', async () => {
  for (const diff of [{ winner: 0 }, { kills: [0] }, { kills: [65536] }, { kills: [0x4001] },
    { kills: [0x0400] }, { ticks: 1 }, { kills: [1, 2, 3, 4, 5] }]) {
    const { duel, port, failures } = await active(0);
    duel.book(1, 1, report(1).kills);
    duel.verified({ ...report(1), ...diff } as FightReport);
    await tick();
    assert.equal(failures.length, 1);
    assert.equal(port.signed.length, 0);
  }
});

test('relay signatures are checked against the pinned contract, chain, ID, seat and report', async () => {
  const { kills } = report(1);
  for (const sig of [
    await sign(0, 1, 1, kills), await sign(1, 1, 1, kills, id + 1n), await sign(1, 1, 1, kills, id, 1),
    await sign(1, 1, 1, kills, id, 11155111, seats[0]), await sign(1, 1, 0, kills), await sign(1, 1, 1, [3]),
    await sign(1, 2, 1, kills), '0x' + '00'.repeat(65),
  ]) {
    const { duel, port, failures } = await active(0);
    duel.signed(1, [null, sig]);
    duel.verified(report(1));
    duel.book(1, 1, kills);
    await tick();
    assert.equal(failures.length, 1);
    assert.equal(port.signed.length, 0);
    assert.equal(port.submitted.length, 0);
  }
});

test('disposal or account change while signing prevents late sends and submission', async () => {
  for (const cancel of [false, true]) {
    const { duel, port, messages, failures } = await active(0);
    duel.book(1, 1, report(1).kills);
    duel.verified(report(1));
    if (cancel) duel.dispose();
    else port.matchId = '7';
    await tick();
    assert.equal(messages.filter(m => m.t === 'sign').length, 0);
    assert.equal(port.submitted.length, 0);
    assert.equal(failures.length, cancel ? 0 : 1);
  }
});

test('a rejected SDK command stops the queue without forwarding its raw error', async () => {
  const { duel, port, messages, failures } = await active(0);
  port.submitReport = () => {
    port.events.emit('tx.failed', { jobId: null, kind: 'tx', label: 'report', error: 'synthetic internal cause' });
    return { jobId: null };
  };
  duel.finish();
  duel.book(1, 1, report(1).kills);
  duel.verified(report(1));
  await tick();
  const msg = messages.at(-1);
  assert.ok(msg?.t === 'sign');
  duel.signed(1, [msg.sig, await sign(1, 1, 1, report(1).kills)]);
  duel.finish();
  assert.equal(duel.accepts(seed), false);
  assert.deepEqual(port.actions, ['create']);
  assert.equal(failures.length, 1);
  assert.ok(!failures[0].includes('synthetic internal cause'));
});
