// In-memory RPC only. Encode the fixture independently with viem and the ABI shipped with the game.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { killsHash } from '../../game/src/net/sign';
import { duelVerifier, type DuelEvidence } from '../src/duel-verifier';
import { DuelCredits, duelCreditsFromEnv } from '../src/duel-credits';
import { League } from '../src/league';

const load = createRequire(new URL('../../game/package.json', import.meta.url));
const abi = load('./src/chain/BlindFight.abi.json');
const { encodeEventTopics, encodeAbiParameters, encodeFunctionResult, encodeFunctionData } = load('viem');
const endpoint = 'https://rpc.invalid/';
const game = '0x' + 'ca'.repeat(20), a = '0x' + 'ab'.repeat(20), b = '0x' + 'bc'.repeat(20);
const none = '0x' + '00'.repeat(20);
const id = (1n << 224n) + 17n;
const hex = (n: number) => '0x' + n.toString(16);
const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const seed = 0xffffffff;
const versionCall = encodeFunctionData({ abi, functionName: 'RULESET_VERSION' });
const matchCall = encodeFunctionData({ abi, functionName: 'getMatch', args: [id] });

function fixture(t: TestContext, target = game) {
  const game = target.toLowerCase();
  const ev: DuelEvidence = {
    id: id.toString(), players: [a, b], seed, fromBlock: 100,
    reports: Array.from({ length: 6 }, (_, i) => ({
      round: i + 1, winner: i % 2 ? 1 : 0, killsHash: killsHash([1 << i, 0x8004, 0x4000]),
    })),
  };
  const view = {
    mode: 2, phase: 4, seatA: a, seatB: b, reportsDone: 6, drafted: 118, winsA: 3, winsB: 3,
    lastKiller: 1, round6Winner: 1, dealsPublished: true, publicSeedClear: seed, scorePrepared: true,
    breakdownDisclosed: false, outcome: 2, openedAt: 1n, publicSeed: hash(1), secretSeed: hash(2),
    privateDraws: hash(3), outcomeHandle: hash(4),
  };
  const row = (block: number, eventName: string, args: Record<string, unknown>, index = 0) => {
    const event = abi.find((e: { name: string }) => e.name === eventName);
    const inputs = event.inputs.filter((i: { indexed: boolean }) => !i.indexed);
    return {
      address: game, removed: false, blockNumber: hex(block), blockHash: hash(block),
      transactionHash: hash(block * 10 + index), logIndex: hex(index), transactionIndex: hex(index),
      topics: encodeEventTopics({ abi, eventName, args: { id, ...args } }) as string[],
      data: encodeAbiParameters(inputs, inputs.map((i: { name: string }) => args[i.name])) as string,
    };
  };
  const finish = (outcome: number, winner: string) => row(119, 'MatchSettled', { outcome, winner });
  const logs = [
    row(101, 'MatchCreated', { mode: 2, seatA: a, seatB: b }),
    row(102, 'MatchJoined', { seatB: b }),
    ...ev.reports.map((r, i) => row(104 + i * 2, 'ReportAccepted', r)),
    row(114, 'PublicDealsPublished', { seed }, 1), finish(2, b),
  ];
  const rpc = {
    chain: hex(11155111), tip: 120, version: 5, unavailable: false, orphan: 0, parent: 119,
    receiptStatus: '0x1', receiptMissing: false, badReceipt: false, badId: false, badState: false,
    calls: [] as string[], ranges: [] as number[][], pinned: [] as string[], signals: [] as AbortSignal[],
  };
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, endpoint);
    assert.equal(opts.method, 'POST');
    assert.equal(opts.redirect, 'error');
    const req = JSON.parse(String(opts.body));
    const { method, params } = req;
    rpc.calls.push(method);
    rpc.signals.push(opts.signal!);
    if (rpc.unavailable) throw new Error('Do not forward the endpoint ' + url);
    let result: unknown;
    if (method === 'eth_chainId') result = rpc.chain;
    else if (method === 'eth_blockNumber') result = hex(rpc.tip);
    else if (method === 'eth_call') {
      assert.equal(params[0].to, game);
      rpc.pinned.push(params[1]);
      if (params[0].data === versionCall) result = encodeFunctionResult({ abi, functionName: 'RULESET_VERSION', result: rpc.version });
      else {
        assert.equal(params[0].data, matchCall);
        const state = Number(params[1]) < 119 ? { ...view, phase: 3 } : view;
        result = rpc.badState ? hash(2) : encodeFunctionResult({ abi, functionName: 'getMatch', result: state });
      }
    } else if (method === 'eth_getLogs') {
      const { topics, address, fromBlock, toBlock } = params[0];
      assert.equal(address, game);
      assert.equal(topics[1], '0x' + id.toString(16).padStart(64, '0'));
      assert.equal(topics[0].length, 5);
      const from = Number(fromBlock), to = Number(toBlock);
      rpc.ranges.push([from, to]);
      result = logs.filter(l => Number(l.blockNumber) >= from && Number(l.blockNumber) <= to).reverse();
    } else if (method === 'eth_getTransactionReceipt') {
      const final = logs.at(-1)!;
      assert.equal(params[0], final.transactionHash);
      result = rpc.receiptMissing ? null : {
        ...final, status: rpc.receiptStatus, logs: [rpc.badReceipt ? { ...final, data: '0x' } : final],
      };
    } else if (method === 'eth_getBlockByNumber') {
      assert.equal(params[1], false);
      const n = Number(params[0]);
      result = {
        number: hex(n), hash: hash(rpc.orphan === n ? n + 1 : n), parentHash: hash(n === 120 ? rpc.parent : n - 1),
        transactions: [hash(n * 10), hash(n * 10 + 1)],
      };
    } else assert.fail('unexpected RPC method');
    return Response.json({ id: req.id + Number(rpc.badId), jsonrpc: '2.0', result });
  });
  const verifier = duelVerifier(endpoint, game);
  return { ev, rpc, logs, view, row, finish, verifier, verify: () => verifier.verify(ev) };
}

test('V6 cutover drains pending D5 only on D5, without legacy cups or a new expiry window', async t => {
  const d5 = '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B';
  const v6 = '0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416';
  const { ev, rpc, verifier } = fixture(t, d5);
  let db!: DatabaseSync;
  const league = new League(':memory:', Date.now, source => { db = source; return {}; });
  t.after(() => league.close());
  const pair = league.start([league.identify('first'), league.identify('second')]).pair;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const old = new DuelCredits(db, d5, verifier);
  const expired = { ...ev, id: '1' };
  assert.ok(old.enqueue(pair, expired, () => {}));
  now += 60_000;
  assert.ok(old.enqueue(pair, ev, () => {}));
  now += 119 * 60_000; // Only the second proof has a minute left at startup.

  const env = { SEALED_RESULTS_RPC: endpoint, SEALED_GAME_ADDRESS: v6 };
  const current = duelCreditsFromEnv(db, env);
  await current.active!.poll(league);
  assert.deepEqual(rpc.calls, [], 'no fallback to V6 for an old proof');
  const { active, pollers } = duelCreditsFromEnv(db, { ...env,
    LEGACY_SEALED_GAME_ADDRESSES: `${v6}, ${d5},${d5.toLowerCase()}` });
  const finish = t.mock.method(league, 'finish');
  const poll = () => Promise.all(pollers.map(p => p.poll(league)));
  rpc.tip = 119; // Settlement still lacks a confirmation. Do not try V6 instead.
  await poll();
  assert.equal(finish.mock.callCount(), 0);
  now += 15_000;
  rpc.tip = 120;
  await poll();
  assert.equal(rpc.calls.filter(c => c === 'eth_chainId').length, 2, 'one check per attempt');
  assert.equal(rpc.calls.filter(c => c === 'eth_getTransactionReceipt').length, 1);
  assert.equal(finish.mock.callCount(), 1);
  assert.deepEqual(finish.mock.calls[0].arguments.slice(1), [{ winner: 1, reason: 'settled', rounds: 6 }, 'duel']);
  assert.deepEqual(rpc.pinned, [hex(118), hex(118), hex(119), hex(119)]);
  assert.ok(!old.enqueue(pair, ev, () => {}), 'D5 result cannot be replayed');
  assert.ok(old.enqueue(pair, expired, () => {}), 'expired item was retired without a result');
  assert.ok(active!.enqueue(pair, ev, () => {}), 'same match number on V6 is independent');
  assert.equal(league.profile(pair[1]!.id).cups, 0);
});

test('checkpoint and settled winner/draw use the configured deployment and pinned D5 state', async t => {
  const { rpc, view, verify, verifier, finish, logs } = fixture(t);
  rpc.tip = 100;
  assert.equal(await verifier.checkpoint(), 100);
  assert.deepEqual(rpc.pinned, [hex(100)]);
  rpc.tip = 120;
  assert.equal(await verify(), 1);
  assert.deepEqual(rpc.pinned.slice(1), [hex(119), hex(119)]);
  assert.deepEqual(rpc.ranges, [[101, 110], [111, 119]]);
  assert.ok(rpc.signals.every(s => s instanceof AbortSignal));
  assert.equal(new Set(rpc.signals).size, 2);
  view.outcome = 1;
  logs[9] = finish(1, a);
  assert.equal(await verify(), 0);
  view.outcome = 0;
  logs[9] = finish(0, none);
  assert.equal(await verify(), null);
  logs[9] = finish(0, b);
  await assert.rejects(verify(), /Invalid D5/);
});

test('the invitation and replay snapshot stay fixed while RPC is in progress', async t => {
  const { ev, verify, row, logs } = fixture(t);
  // Publishing immediately after the join is valid too.
  logs[8] = row(103, 'PublicDealsPublished', { seed });
  const pending = verify();
  ev.players.reverse();
  ev.reports[0].killsHash = hash(99);
  ev.seed = 0;
  ev.id = '1';
  assert.equal(await pending, 1);
});

test('unsettled, unconfirmed and noncanonical reads cannot award a win or a draw', async t => {
  const { rpc, view, verify, logs } = fixture(t);
  rpc.tip = 119;
  assert.equal(await verify(), undefined);
  rpc.tip = 120;
  view.phase = 2;
  assert.equal(await verify(), undefined);
  assert.equal(rpc.ranges.length, 0);
  view.phase = 4;
  rpc.receiptMissing = true;
  assert.equal(await verify(), undefined);
  rpc.receiptMissing = false;
  logs[3].removed = true;
  assert.equal(await verify(), undefined);
  logs[3].removed = false;
  for (const orphan of [101, 108, 119]) {
    rpc.orphan = orphan;
    assert.equal(await verify(), undefined);
  }
  rpc.orphan = 0;
  rpc.parent = 0;
  assert.equal(await verify(), undefined);
  rpc.parent = 119;
  assert.equal(await verify(), 1);
});

test('misconfiguration, transport errors and conflicting RPC responses fail closed', async t => {
  const { rpc, verifier, verify } = fixture(t);
  for (const target of [none, '0x1234', game + 'ff']) assert.throws(() => duelVerifier(endpoint, target));
  assert.throws(() => duelVerifier('bad endpoint', game));
  rpc.unavailable = true;
  await assert.rejects(verifier.checkpoint(), { message: 'D5 read unavailable' });
  assert.equal(await verify(), undefined);
  rpc.unavailable = false;
  rpc.badId = true;
  assert.equal(await verify(), undefined);
  rpc.badId = false;
  for (const chain of [hex(1), hex(31337), '0x0aa36a7']) {
    rpc.chain = chain;
    await assert.rejects(verifier.checkpoint(), /Invalid D5/);
    await assert.rejects(verify(), /Invalid D5/);
  }
  rpc.chain = hex(11155111);
  rpc.version = 4;
  await assert.rejects(verifier.checkpoint(), /Invalid D5/);
  await assert.rejects(verify(), /Invalid D5/);
  rpc.version = 5;
  rpc.badState = true;
  await assert.rejects(verify(), /Invalid D5/);
  rpc.badState = false;
  rpc.receiptStatus = '0x0';
  await assert.rejects(verify(), /Invalid D5/);
  rpc.receiptStatus = '0x1';
  rpc.badReceipt = true;
  await assert.rejects(verify(), /Invalid D5/);
});

test('fresh PvP, ordered players, same deal, reports and time window are mandatory', async t => {
  const { rpc, verifier, ev, verify, view } = fixture(t);
  const invalid = async (patch: Partial<DuelEvidence>) => {
    await assert.rejects(verifier.verify({ ...ev, ...patch }), /Invalid D5/);
  };
  for (const id of ['0', '01', '0x12', (1n << 256n).toString()]) await invalid({ id });
  await invalid({ players: [a, a] });
  await invalid({ players: [a, none] });
  await invalid({ seed: 2 ** 32 });
  await invalid({ fromBlock: -1 });
  await invalid({ reports: ev.reports.slice(0, 5) });
  for (const patch of [{ round: 4 }, { killsHash: '0xff' }, { winner: 2 as 1 }]) {
    await invalid({ reports: ev.reports.map((r, i) => i === 0 ? { ...r, ...patch } : r) });
  }
  assert.equal(rpc.calls.length, 0);
  await invalid({ players: [b, a] });
  await invalid({ seed: 1 });
  assert.equal(await verifier.verify({ ...ev, fromBlock: 101 }), undefined, 'incomplete history cannot pay');
  await invalid({ reports: ev.reports.map((r, i) => i === 2 ? { ...r, killsHash: hash(10) } : r) });
  for (const change of [{ mode: 1 }, { phase: 5 }, { drafted: 54 }, { winsA: 2 }, { reportsDone: 4 }, { outcome: 3 }]) {
    const saved = { ...view };
    Object.assign(view, change);
    await assert.rejects(verify(), /Invalid D5/);
    Object.assign(view, saved);
  }
  rpc.tip = 1002;
  await assert.rejects(verify(), /Invalid D5/);
});

test('wrong emitter, topics, order, ABI words, duplicates reject, missing events wait', async t => {
  const { ev, verify, row, logs, finish } = fixture(t);
  const replace = async (index: number, changes: Partial<typeof logs[number]>) => {
    const previous = logs[index];
    logs[index] = { ...previous, ...changes };
    await assert.rejects(verify(), /Invalid D5/);
    logs[index] = previous;
  };
  await replace(0, row(101, 'MatchCreated', { mode: 1, seatA: a, seatB: b }));
  await replace(0, row(101, 'MatchCreated', { mode: 2, seatA: b, seatB: a }));
  await replace(1, row(102, 'MatchJoined', { seatB: a }));
  await replace(1, { data: '0x00' });
  await replace(2, { address: a });
  await replace(2, { topics: [hash(0), logs[2].topics[1]] });
  await replace(3, { topics: [logs[3].topics[0], hash(1)] });
  await replace(4, { data: logs[4].data + '00' });
  await replace(4, { data: '0x01' + logs[4].data.slice(4) });
  await replace(5, { data: logs[3].data });
  await replace(6, row(112, 'ReportAccepted', { ...ev.reports[4], winner: 1 }));
  await replace(7, { blockNumber: hex(105) });
  await replace(8, row(114, 'PublicDealsPublished', { seed: 123 }, 1));
  await replace(9, finish(2, a));
  logs.push(logs[0]);
  await assert.rejects(verify(), /Invalid D5/);
  logs.pop();
  const [missing] = logs.splice(4, 1);
  assert.equal(await verify(), undefined);
  logs.splice(4, 0, missing);
  assert.equal(await verify(), 1);
});
