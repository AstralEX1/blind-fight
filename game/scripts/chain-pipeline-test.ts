// Exercise the real queue and journal. Only the external ChainPort is simulated.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Hex } from 'viem';
import { publicDeals, SECRET_ROUNDS } from '../src/chain/sdk/blindfight';
import { MemoryStore } from '../src/chain/sdk/burner';
import * as chain from '../src/chain/sdk/chain';
import { BlindFightClient, MinedRevert, PHASE, type ChainPort, type ClientOptions, type TxReceipt } from '../src/chain/sdk/sdk';

const address = '0x0000000000000000000000000000000000000001';
const key = `blindfight.match.v5:default:${address}`;
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const keys: Record<string, string> = { report: 'report6', finalize: 'finalize', settle: 'settle', discloseBreakdown: 'breakdown' };
type Write = { fn: string; hash: Hex; nonce: number; gas?: bigint; multiplier?: number };
const rejected = ['insufficient funds for gas * price + value', 'nonce too high', 'nonce gap', 'transaction underpriced'] as const;
type Failure = 'revert' | 'out of gas' | 'drop' | 'replace' | 'lost response' | 'preflight' | 'pending' | 'revert+drop' | 'changed journal' | 'no nonce' | 'other settlement'
  | 'owner lost' | 'unsigned timeout' | 'signed timeout' | 'accepted then rejected' | 'stale rejection' | 'slow'
  | 'pending with RPC failure' | 'stale first' | 'stale second' | typeof rejected[number];
const delayed: Partial<Record<Failure, { miss: number; minedAt: number }>> = {
  slow: { miss: 0, minedAt: 30_000 },
  'stale first': { miss: 1, minedAt: 24_000 },
  'stale second': { miss: 2, minedAt: 42_000 },
};

function game(fault?: [string, Failure], pvp = false, recoveryBalance?: bigint) {
  const store = new MemoryStore();
  const journal = () => JSON.parse(store.getItem(key)!);
  const m = { mode: pvp ? 2 : 1, seatA: address, phase: Number(PHASE.Active), reportsDone: 0, drafted: 0,
    scorePrepared: false, dealsPublished: true, breakdownDisclosed: false, outcome: 1,
    publicSeed: h(1), secretSeed: h(2), outcomeHandle: h(3), publicSeedClear: 5 };
  store.setItem(key, JSON.stringify({ v: 5, mode: pvp ? 'pvp' : 'bot', seat: 0, matchId: '11', pads: [0, 1, 2, 1, 1],
    picks: {}, reports: {}, hashes: {} }));
  const pools = publicDeals(5);
  const writes: Write[] = [], trace: string[] = [], checked: Hex[] = [], events: string[] = [];
  const mined = new Map<Hex, TxReceipt | MinedRevert>();
  const pending = new Map<number, Write>();
  const snapshots = new Map<string, { raw: string; state: typeof m; next: number }>();
  let next = 30, failed = false, owner = true, attempts = 0;
  let staleHash: Hex | undefined;
  const delay = fault && delayed[fault[1]];
  let hashReads = 0, waitedMs = 0;
  const waits: [string, number][] = [];
  const firstFree = () => { let n = next; while (pending.has(n)) n++; return n; };
  const port = {
    address, sessionOwner: async () => owner, latestBlock: async () => next,
    txNonce: async (hash: Hex) => {
      const w = writes.find(x => x.hash === hash)!;
      if (w.fn === fault?.[0] && fault[1] === 'no nonce') return null;
      return w.nonce;
    },
    transactionByHash: async (hash: Hex) => {
      if (staleHash === hash) { staleHash = undefined; return null; }
      const w = writes.find(x => x.hash === hash);
      if (!w || (pending.get(w.nonce) !== w && !mined.has(hash))) return null;
      if (delay && w.fn === fault?.[0] && ++hashReads === delay.miss) return null;
      return { nonce: w.nonce, pending: !mined.has(hash) };
    },
    accountNonce: async () => next,
    pendingNonce: async () => {
      if (fault?.[1] === 'pending with RPC failure' && !failed) { failed = true; throw Error('RPC unavailable'); }
      return firstFree();
    },
    readAt: async (_b: number, fn: string, args: unknown[]) => {
      if (fn === 'getMatch') return { ...m };
      if (fn === 'hintOf') return h(0);
      if (fn === 'getSeat') return new Proxy({}, { get: (_, field) => field === 'then' ? undefined : h(4) });
      if (fn === 'upgradePool') return args[1] === 3 ? pools.upgrade3 : pools.upgrade5;
      if (fn === 'cursePool') return pools.curse;
      throw Error(fn);
    },
    userDecrypt: async () => ({ [h(2)]: 0n, [h(4)]: 0n }),
    publicDecrypt: async (handles: Hex[]) => {
      if (handles[0] === h(3)) trace.push('proof');
      return { clearValues: { [h(1)]: 5n, [h(3)]: 1n, [h(4)]: 0n }, proof: '0x01' };
    },
    send: async (op: string, args: unknown[], opts?: Parameters<ChainPort['send']>[2]) => {
      const fn = op === 'report' && args[1] !== 6 ? `report${args[1]}` : op === 'draft' || op === 'lockPick' ? `draft${args[1]}` : op;
      if (fn === fault?.[0] && !failed && fault[1] === 'preflight') { failed = true; throw Error('fee lookup failed'); }
      if (opts?.gas !== undefined) {
        snapshots.set(`preflight:${fn}`, { raw: store.getItem(key)!, state: { ...m }, next });
        const parent = fn === 'finalize' ? 'report6' : 'settle';
        const j = journal();
        trace.push(`parent:${j.hashes[parent] === opts.parentHash && opts.parentHash === writes.at(-1)?.hash && j.nonces[parent] + 1 === opts.nonce}`);
      }
      if (fn === fault?.[0] && fault[1] === 'changed journal') store.setItem(key, JSON.stringify({ newer: true }));
      const w = { fn, hash: h(100 + attempts++), nonce: opts?.nonce ?? firstFree(), gas: opts?.gas, multiplier: opts?.gasMultiplier };
      const failure = fn === fault?.[0] && !failed ? fault[1] : undefined;
      opts?.beforeSend?.(w.nonce, opts.journalHash && failure !== 'unsigned timeout' ? w.hash : undefined);
      if (w.gas) {
        snapshots.set(`marker:${fn}`, { raw: store.getItem(key)!, state: { ...m }, next });
        if (failure && (rejected.some(s => s === failure) || failure.endsWith('timeout'))) {
          failed = true;
          throw Error(failure);
        }
      }
      if (opts?.replacement) trace.push(`replace:${fn}:${w.nonce}`);
      if (failed && !w.gas && recoveryBalance !== undefined) {
        const limits = chain.transactionLimits(3_000_000n, { maxFeePerGas: 10n, maxPriorityFeePerGas: 2n }, opts);
        const cap = limits.gas * limits.maxFeePerGas;
        trace.push(`cap:${fn}:${w.nonce}:${cap}`);
        if (cap > recoveryBalance) throw Error(`insufficient funds: ${cap} > ${recoveryBalance}`);
      }
      if (failure === 'owner lost') { owner = false; failed = true; }
      trace.push(`send:${fn}`);
      writes.push(w);
      pending.set(w.nonce, w);
      if (failure === 'accepted then rejected' || failure === 'stale rejection') {
        if (failure === 'stale rejection') staleHash = w.hash; // pending count still sees this nonce
        failed = true;
        throw Error('transaction underpriced');
      }
      if (fn === fault?.[0] && !failed && fault[1] === 'lost response') { failed = true; throw Error('lost response'); }
      return w.hash;
    },
    receiptOf: async (hash: Hex) => { checked.push(hash); return mined.get(hash) ?? null; },
    waitReceipt: async (hash: Hex, ms: number) => {
      checked.push(hash);
      const w = writes.find(x => x.hash === hash);
      if (!w) throw Error('receipt timeout');
      const { fn, nonce } = w;
      waits.push([fn, ms]);
      if (!snapshots.has(fn)) snapshots.set(fn, { raw: store.getItem(key)!, state: { ...m }, next });
      trace.push(`wait:${fn}`);
      if (nonce !== next || pending.get(next) !== w) throw Error('not in pool or nonce gap');
      if (delay && fn === fault?.[0]) {
        waitedMs += ms;
        if (waitedMs < delay.minedAt) throw Error('receipt timeout');
        failed = true;
      }
      if (fn === fault?.[0] && (fault[1] === 'pending' || fault[1] === 'pending with RPC failure')) throw Error('receipt timeout');
      pending.delete(next);
      const failure = !failed && fn === fault?.[0] && fault[1] !== 'no nonce' ? fault[1] : undefined;
      if (failure === 'revert+drop') pending.delete(next + 1);
      if (failure) failed = true;
      if (failure === 'drop') throw Error('receipt timeout');
      next++;
      if (failure === 'replace') throw Error('receipt timeout');
      if (failure === 'other settlement') {
        m.phase = PHASE.Settled;
        throw Error('receipt timeout');
      }
      if (failure || (fn === 'finalize' && m.reportsDone !== 6) || (fn === 'discloseBreakdown' && m.phase !== PHASE.Settled)) {
        const err = new MinedRevert(hash, next, failure === 'out of gas');
        mined.set(hash, err);
        snapshots.set(`revert:${fn}`, { raw: store.getItem(key)!, state: { ...m }, next });
        throw err;
      }
      if (fn.startsWith('draft')) m.drafted |= 1 << Number(fn.slice(5));
      if (fn.startsWith('report')) m.reportsDone++;
      if (fn === 'prepareScore') m.scorePrepared = true;
      if (fn === 'finalize') m.phase = PHASE.Finalized;
      if (fn === 'settle') m.phase = PHASE.Settled;
      if (fn === 'discloseBreakdown') m.breakdownDisclosed = true;
      const rc = { hash, blockNumber: next, events: [] };
      mined.set(hash, rc);
      return rc;
    },
  } as unknown as ChainPort;
  const run = async (fresh: boolean, options: ClientOptions = {}) => {
    const client = new BlindFightClient(port, { store, safeStart: !pvp, verifyStart: () => {},
      policies: { tx: { delayMs: () => 0 }, decrypt: { maxAttempts: 1 } }, ...options });
    client.onAny(name => events.push(name));
    client.on('settled', ({ hash }) => events.push(`settled:${hash}`));
    client.resume();
    await client.whenIdle();
    if (fresh) {
      for (let r = 1; r <= 6; r++) {
        if (SECRET_ROUNDS.some(n => n === r)) client.submitPick(r, 0);
        client.submitReport(r, 0, [], pvp ? { a: '0xaa', b: '0xbb' } : undefined);
      }
      client.finalize();
      await client.whenIdle();
    }
    return client.jobs().filter(j => j.status === 'failed');
  };
  function reload(before: string, locked = false) {
    const snapshot = snapshots.get(before)!;
    store.setItem(key, snapshot.raw);
    Object.assign(m, snapshot.state);
    owner = !locked;
    next = snapshot.next;
    const j = journal();
    pending.clear();
    for (const w of writes) if (w.nonce >= next) {
      mined.delete(w.hash);
      if (j.hashes[keys[w.fn]] === w.hash) pending.set(w.nonce, w);
    }
    checked.length = events.length = trace.length = 0;
    return j;
  }
  return { run, reload, journal, store, writes, checked, events, trace, snapshots, m, pending, waits, consume: () => pending.delete(next++) };
}

const end = (g: ReturnType<typeof game>) => g.writes.filter(w => keys[w.fn]);
test('both bot pairs persist in nonce order before the first receipt; proof gates settle', async () => {
  const g = game();
  assert.deepEqual(await g.run(true), []);
  assert.deepEqual(g.trace.slice(g.trace.indexOf('send:report')), [
    'send:report', 'parent:true', 'send:finalize', 'wait:report', 'wait:finalize', 'proof',
    'send:settle', 'parent:true', 'send:discloseBreakdown', 'wait:settle', 'wait:discloseBreakdown',
  ]);
  assert.deepEqual(g.waits.filter(([fn]) => keys[fn]), [['report', 180000], ['finalize', 180000], ['settle', 180000], ['discloseBreakdown', 180000]]);
  for (const [parent, child, gas] of [['report', 'finalize', 5_346_019n], ['settle', 'discloseBreakdown', 2_620_984n]] as const) {
    const j = JSON.parse(g.snapshots.get(parent)!.raw);
    const w = g.writes.find(x => x.fn === child)!;
    const marker = JSON.parse(g.snapshots.get(`marker:${child}`)!.raw);
    assert.equal(marker.sending, keys[child]);
    assert.equal(marker.nonces[keys[child]], w.nonce);
    assert.equal(marker.hashes[keys[child]], w.hash);
    assert.equal(w.gas, gas);
    assert.equal(w.nonce, j.nonces[keys[parent]] + 1);
    assert.equal(j.hashes[keys[child]], w.hash);
    assert.equal(j.nonces[keys[child]], w.nonce);
    assert.equal(j.sending, undefined);
  }
  assert.deepEqual(g.events.filter(e => ['final.sent', 'final.mined', 'settled', 'breakdown.ready'].includes(e)),
    ['final.sent', 'final.mined', 'settled', 'breakdown.ready']);
});

test('a changed journal at the second wallet handoff stops the pair', async () => {
  const g = game(['finalize', 'changed journal']);
  assert.match((await g.run(true))[0]?.error ?? '', /cannot verify saved session/);
  assert.deepEqual(g.journal(), { newer: true });
  assert.deepEqual(end(g).map(w => w.fn), ['report']);
});
test('a replacement that already settled never confirms the original hash or sends twice', async () => {
  const g = game(['settle', 'other settlement']);
  assert.deepEqual(await g.run(true), []);
  assert.deepEqual(g.events.filter(e => e.startsWith('settled:')), [`settled:${h(0)}`]);
  assert.equal(end(g).length, 4);
  assert.ok(g.m.breakdownDisclosed);
});
test('no parent nonce means no speculation', async () => {
  const g = game(['report', 'no nonce']);
  assert.deepEqual(await g.run(true), []);
  assert.equal(end(g)[1].gas, undefined);
  assert.ok(g.trace.indexOf('wait:report') < g.trace.indexOf('send:finalize'));
});
const browser = { timeouts: { receiptMs: 36_000 } };
test('free child nonce: settle recovery fits the normal fee cap after revert+drop', async () => {
  const g = game(['settle', 'revert+drop'], false, 45_000_000n);
  const failures = await g.run(true, browser);
  assert.deepEqual(g.trace.filter(s => s.startsWith('cap:settle:')), ['cap:settle:44:38000000']);
  assert.deepEqual(failures, []);
  assert.ok(g.m.breakdownDisclosed);
});
test('serial non-safe retry bumps only a visible same-nonce replacement', async () => {
  for (const failure of ['pending', 'drop'] as const) {
    const g = game(['report', failure]);
    await g.run(true, { ...browser, pipeline: false, safeStart: false });
    const [original, retry] = end(g);
    assert.equal(retry.nonce, original.nonce);
    assert.equal(g.trace.includes(`replace:report:${original.nonce}`), failure === 'pending');
  }
});
test('stuck parent: one full wait and one short reconciliation before Retry', async () => {
  const g = game(['report', 'pending']);
  const failures = await g.run(true, browser);
  assert.deepEqual(g.waits.filter(([fn]) => fn === 'report'), [['report', 36_000], ['report', 12_000]]);
  assert.match(failures[0]?.error ?? '', /receipt pending/);
  assert.deepEqual(end(g).map(w => w.fn), ['report', 'finalize']);
});
test('slow child: a visible pending hash gets the full receipt window', async () => {
  const g = game(['finalize', 'slow']);
  const failures = await g.run(true, browser);
  assert.deepEqual(g.waits.filter(([fn]) => fn === 'finalize'), [['finalize', 36_000]]);
  assert.deepEqual(failures, []);
  assert.ok(g.m.breakdownDisclosed);
});
test('accepted then rejected: keep the signed child if another RPC sees it', async () => {
  const g = game(['finalize', 'accepted then rejected']);
  const failures = await g.run(true, browser);
  const hash = end(g)[1].hash;
  assert.equal(JSON.parse(g.snapshots.get('report')!.raw).hashes.finalize, hash);
  assert.ok(g.checked.includes(hash));
  assert.equal(end(g).filter(w => w.fn === 'finalize').length, 1);
  assert.deepEqual(failures, []);
  assert.ok(g.m.breakdownDisclosed);
});
for (const child of ['finalize', 'discloseBreakdown']) {
  test(`${child}: one stale hash miss after rejection cannot free the signed nonce`, async () => {
    const g = game([child, 'stale rejection']);
    const failures = await g.run(true, browser);
    const marker = JSON.parse(g.snapshots.get(`marker:${child}`)!.raw);
    const nonce = marker.nonces[keys[child]], hash = marker.hashes[keys[child]];
    assert.deepEqual(end(g).filter(w => w.fn === child).map(w => w.nonce), [nonce]);
    const parent = JSON.parse(g.snapshots.get(child === 'finalize' ? 'report' : 'settle')!.raw);
    assert.equal(parent.hashes[keys[child]], hash);
    assert.equal(parent.nonces[keys[child]], nonce);
    assert.ok(g.checked.includes(hash));
    assert.deepEqual(failures, []);
    assert.ok(g.m.breakdownDisclosed);
  });
  for (const failure of ['stale first', 'stale second'] as const) {
    test(`${child}: ${failure} hash lookup with nonce taken, mined at ${delayed[failure]!.minedAt} ms without resend`, async () => {
      const g = game([child, failure]);
      const failures = await g.run(true, browser);
      const waits = g.waits.filter(([fn]) => fn === child).map(([, ms]) => ms);
      assert.deepEqual(failures, [], `waits: ${waits}; ${failures[0]?.error}`);
      assert.deepEqual(waits, failure === 'stale first' ? [36_000] : [36_000, 12_000]);
      assert.equal(end(g).filter(w => w.fn === child).length, 1);
      assert.ok(g.m.breakdownDisclosed);
    });
  }
  for (const failure of ['pending', 'pending with RPC failure'] as const) {
    test(`${child} ${failure}: stuck child gets one full wait and one short reconciliation before Retry`, async () => {
      const g = game([child, failure]);
      const failures = await g.run(true, browser);
      assert.deepEqual(g.waits.filter(([fn]) => fn === child), [[child, 36_000], [child, 12_000]]);
      assert.match(failures[0]?.error ?? '', /receipt pending/);
      assert.equal(end(g).filter(w => w.fn === child).length, 1);
    });
  }
}
test('an unmined but still pending child never gets a new send', async () => {
  const g = game(['finalize', 'pending']);
  assert.equal((await g.run(true))[0]?.label, 'finalize');
  assert.equal((await g.run(false))[0]?.label, 'finalize');
  assert.deepEqual(end(g).map(w => w.fn), ['report', 'finalize']);
});
for (const parent of ['report', 'settle']) for (const failure of ['revert', 'replace', 'out of gas', 'revert+drop'] as const) {
  test(`${parent} ${failure}: reconcile the failed child, retry the pair serially`, async () => {
    const g = game([parent, failure]);
    assert.deepEqual(await g.run(true), []);
    const child = parent === 'report' ? 'finalize' : 'discloseBreakdown';
    const pair = end(g).filter(w => w.fn === parent || w.fn === child);
    assert.deepEqual(pair.map(w => w.fn), [parent, child, parent, child]);
    assert.equal(pair[2].multiplier, failure === 'out of gas' ? 1.5 : undefined);
    if (failure === 'revert+drop') assert.equal(pair[2].nonce, pair[1].nonce);
    assert.equal(pair[3].gas, undefined);
    assert.ok(g.checked.includes(pair[1].hash));
    assert.equal(g.m.reportsDone, 6);
    assert.equal(g.pending.size, 0);
    assert.ok(g.m.breakdownDisclosed);
  });
}
for (const child of ['finalize', 'discloseBreakdown']) for (const failure of ['revert', 'out of gas', 'drop', 'preflight'] as const) {
  test(`${child} ${failure}: serial estimate after confirmed parent`, async () => {
    const g = game([child, failure]);
    assert.deepEqual(await g.run(true), []);
    const sends = end(g).filter(w => w.fn === child);
    assert.equal(sends.length, failure === 'preflight' ? 1 : 2);
    assert.equal(sends.at(-1)!.gas, undefined);
    assert.equal(sends.at(-1)!.multiplier, failure === 'out of gas' ? 1.5 : undefined);
    if (failure === 'drop') assert.equal(sends[0].nonce, sends[1].nonce);
    assert.equal(g.pending.size, 0);
    assert.ok(g.m.breakdownDisclosed);
  });
}
test('reload between parent persistence and child handoff waits before a serial send', async () => {
  const g = game();
  assert.deepEqual(await g.run(true), []);
  const j = g.reload('preflight:finalize');
  assert.deepEqual(await g.run(false), []);
  assert.ok(g.checked.includes(j.hashes.report6));
  assert.deepEqual(g.trace.slice(0, 2), ['wait:report', 'send:finalize']);
  assert.equal(end(g)[4].gas, undefined);
});
test('reload after both receipts: verify both saved hashes even when state is already complete', async () => {
  const g = game();
  assert.deepEqual(await g.run(true), []);
  g.checked.length = 0;
  assert.deepEqual(await g.run(false), []);
  assert.deepEqual(g.checked, [g.journal().hashes.settle, g.journal().hashes.breakdown]);
  assert.equal(end(g).length, 4);
});
for (const before of ['report', 'finalize', 'settle', 'discloseBreakdown']) {
  test(`reload before ${before} receipt: observe saved pair, no duplicate sends`, async () => {
    const g = game();
    assert.deepEqual(await g.run(true), []);
    const j = g.reload(before);
    const first = before === 'report' || before === 'finalize';
    const pair = first ? ['report6', 'finalize'] : ['settle', 'breakdown'];
    assert.deepEqual(await g.run(false, { pipeline: false }), []);
    for (const k of pair) assert.ok(g.checked.includes(j.hashes[k]), k);
    assert.equal(end(g).length, first ? 6 : 4);
    assert.equal(g.trace.includes('proof'), first);
    assert.ok(g.m.breakdownDisclosed);
  });
}
test('reload after a mined dependent revert checks its exact hash before a fresh estimate', async () => {
  const g = game(['finalize', 'revert']);
  assert.deepEqual(await g.run(true), []);
  const j = g.reload('revert:finalize');
  const prior = end(g).length;
  assert.deepEqual(await g.run(false), []);
  assert.ok(g.checked.includes(j.hashes.finalize));
  assert.deepEqual(end(g).slice(prior).map(w => w.fn), ['finalize', 'settle', 'discloseBreakdown']);
  assert.equal(end(g)[prior].gas, undefined);
});
test('wallet lost the response: recover by the signed hash, including a reload at handoff', async () => {
  const g = game(['finalize', 'lost response']);
  assert.deepEqual(await g.run(true), []);
  const j = g.reload('marker:finalize');
  assert.deepEqual(await g.run(false), []);
  assert.ok(g.checked.includes(j.hashes.finalize));
  assert.equal(end(g).filter(w => w.fn === 'finalize').length, 1);
  assert.ok(g.m.breakdownDisclosed);
});
for (const child of ['finalize', 'discloseBreakdown']) {
  for (const failure of [...rejected, 'unsigned timeout', 'signed timeout'] as const) {
    test(`${child}: ${failure} after handoff falls back to a serial estimate`, async () => {
      const g = game([child, failure]);
      assert.deepEqual(await g.run(true), []);
      const marker = JSON.parse(g.snapshots.get(`marker:${child}`)!.raw);
      const [w] = end(g).filter(w => w.fn === child);
      assert.equal(marker.nonces[keys[child]], w.nonce);
      assert.equal(w.gas, undefined);
      const parent = child === 'finalize' ? 'report' : 'settle';
      assert.ok(g.trace.indexOf(`wait:${parent}`) < g.trace.indexOf(`send:${child}`));
      if (failure !== 'unsigned timeout') assert.ok(g.checked.includes(marker.hashes[keys[child]]));
      assert.ok(g.m.breakdownDisclosed);
      assert.equal(g.journal().sending, undefined);
    });
  }
}
for (const consumed of ['pending', 'used', 'done'] as const) test(`hashless child marker: ${consumed}`, async () => {
  const g = game();
  await g.run(true);
  const j = g.reload('finalize');
  delete j.hashes.finalize;
  j.sending = 'finalize';
  g.store.setItem(key, JSON.stringify(j));
  if (consumed === 'pending') {
    assert.match((await g.run(false))[0]?.error ?? '', /receipt pending/);
    assert.equal(end(g).length, 4);
    g.pending.clear();
  } else g.consume();
  if (consumed === 'done') g.m.phase = PHASE.Finalized;
  assert.deepEqual(await g.run(false), []);
  const follow = end(g).slice(4);
  assert.equal(follow[0].fn, consumed === 'done' ? 'settle' : 'finalize');
  assert.equal(follow[0].nonce, j.nonces.finalize + Number(consumed !== 'pending'));
  assert.ok(g.m.breakdownDisclosed);
});
test('old child marker without a nonce recovers the slot from its parent', async () => {
  const g = game();
  await g.run(true);
  const j = g.reload('finalize');
  j.sending = 'finalize';
  delete j.hashes.finalize;
  delete j.nonces.finalize;
  delete j.speculative;
  g.store.setItem(key, JSON.stringify(j));
  g.pending.clear();
  assert.deepEqual(await g.run(false), []);
  assert.equal(end(g)[4].nonce, j.nonces.report6 + 1);
  assert.equal(end(g)[4].gas, undefined);
});
test('a gapped child does not hide a dropped parent; reuse only the parent nonce', async () => {
  const g = game(['report', 'drop']);
  assert.deepEqual(await g.run(true), []);
  const [parent, child, retry] = end(g);
  assert.equal(retry.nonce, parent.nonce);
  assert.equal(child.fn, 'finalize');
  assert.equal(end(g).filter(w => w.fn === child.fn).length, 1);
  assert.ok(g.m.breakdownDisclosed);
});
test('a hashless child does not block a consumed parent with no effect', async () => {
  const g = game(['report', 'revert+drop']);
  await g.run(true);
  const j = g.reload('revert:report');
  delete j.hashes.finalize;
  j.sending = 'finalize';
  g.store.setItem(key, JSON.stringify(j));
  g.pending.clear();
  const n = end(g).length;
  assert.deepEqual(await g.run(false), []);
  const [report, finalize] = end(g).slice(n);
  assert.equal(report.nonce, j.nonces.finalize);
  assert.equal(finalize.nonce, report.nonce + 1);
  assert.equal(finalize.gas, undefined);
});
test('non-safeStart bot also journals children and recovers a lost handoff', async () => {
  const g = game(['discloseBreakdown', 'unsigned timeout']);
  assert.deepEqual(await g.run(true, { safeStart: false }), []);
  const marker = JSON.parse(g.snapshots.get('marker:discloseBreakdown')!.raw);
  assert.equal(marker.sending, 'breakdown');
  assert.equal(marker.nonces.breakdown, end(g)[3].nonce);
  assert.equal(end(g)[3].gas, undefined);
  assert.ok(g.m.breakdownDisclosed);
});
test('losing ownership after the report stops the child before broadcast', async () => {
  const g = game(['report', 'owner lost']);
  assert.match((await g.run(true))[0]?.error ?? '', /another tab/);
  assert.deepEqual(end(g).map(w => w.fn), ['report']);
});
test('resumed settlement only requests a proof after a failed pair needs a new send', async () => {
  const g = game(['settle', 'revert']);
  await g.run(true);
  g.reload('revert:settle');
  assert.deepEqual(await g.run(false), []);
  assert.deepEqual(g.trace.slice(0, 3), ['wait:discloseBreakdown', 'proof', 'send:settle']);
});
test('chain: fixed gas never doubles fees, balance must cover both caps; only replacements pay twice', () => {
  const fees = { maxFeePerGas: 10n, maxPriorityFeePerGas: 2n };
  const child = { gas: 100n, nonce: 4 };
  assert.throws(() => chain.transactionLimits(1n, fees, child, { balance: 1199n, parentCost: 200n }), /balance/);
  assert.deepEqual(chain.transactionLimits(1n, fees, child, { balance: 1200n, parentCost: 200n }), { gas: 100n, ...fees });
  assert.deepEqual(chain.transactionLimits(100n, fees, { nonce: 4 }), { gas: 50125n, ...fees });
  assert.deepEqual(chain.transactionLimits(100n, fees, { nonce: 4, replacement: true }), { gas: 50125n, maxFeePerGas: 20n, maxPriorityFeePerGas: 4n });
  assert.deepEqual(chain.transactionLimits(100n, fees), { gas: 50125n, ...fees });
});
for (const missing of ['report6', 'finalize']) test(`a torn ${missing} journal cannot trigger a blind send`, async () => {
  const g = game();
  assert.deepEqual(await g.run(true), []);
  const j = g.reload('report');
  delete j.hashes[missing];
  g.store.setItem(key, JSON.stringify(j));
  assert.equal((await g.run(false))[0]?.label, 'resume');
  assert.equal(end(g).length, 4);
});
test('non-owner cannot write after reload', async () => {
  const g = game();
  await g.run(true);
  const j = g.reload('report', true);
  await g.run(false);
  assert.deepEqual(g.journal(), j);
  assert.equal(end(g).length, 4);
  assert.equal(g.trace.length, 0);
});
for (const mode of ['?serial', 'pipeline:false', 'pvp']) test(`${mode}: both pairs stay serial`, async t => {
  if (mode === '?serial') {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '?serial' } });
    t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  }
  const g = game(undefined, mode === 'pvp');
  assert.deepEqual(await g.run(true, mode === 'pipeline:false' ? { pipeline: false } : {}), []);
  assert.deepEqual(g.trace.slice(g.trace.indexOf('send:report')), ['send:report', 'wait:report', 'send:finalize', 'wait:finalize',
    'proof', 'send:settle', 'wait:settle', 'send:discloseBreakdown', 'wait:discloseBreakdown']);
  assert.ok(end(g).every(w => w.gas === undefined));
});
