// Exercise the real queue and journal. Only the external ChainPort is simulated.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Hex } from 'viem';
import { publicDeals, SECRET_ROUNDS } from '../src/chain/sdk/blindfight';
import { MemoryStore } from '../src/chain/sdk/burner';
import { BlindFightClient, MinedRevert, PHASE, type ChainPort, type ClientOptions, type TxReceipt } from '../src/chain/sdk/sdk';

const address = '0x0000000000000000000000000000000000000001';
const key = `blindfight.match.v5:default:${address}`;
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const keys: Record<string, string> = { report: 'report6', finalize: 'finalize', settle: 'settle', discloseBreakdown: 'breakdown' };
type Write = { fn: string; hash: Hex; nonce: number; gas?: bigint; multiplier?: number };
type Failure = 'revert' | 'out of gas' | 'drop' | 'replace' | 'lost response' | 'preflight' | 'pending' | 'revert+drop' | 'changed journal' | 'no nonce' | 'other settlement';

function game(fault?: [string, Failure], pvp = false) {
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
  let next = 30, failed = false, owner = true;
  const port = {
    address, sessionOwner: async () => owner, latestBlock: async () => next,
    txNonce: async (hash: Hex) => {
      const w = writes.find(x => x.hash === hash)!;
      if (w.fn === fault?.[0] && fault[1] === 'no nonce') return null;
      return w.nonce;
    },
    accountNonce: async () => next, pendingNonce: async () => next + pending.size,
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
        trace.push(`parent:${j.hashes[parent] === writes.at(-1)?.hash && j.nonces[parent] + 1 === opts.nonce}`);
      }
      if (fn === fault?.[0] && fault[1] === 'changed journal') store.setItem(key, JSON.stringify({ newer: true }));
      opts?.beforeSend?.();
      if (!pvp && journal().sending !== (keys[fn] ?? (fn.startsWith('draft') ? fn.replace('draft', 'pick') : fn))) trace.push('missing marker');
      const w = { fn, hash: h(100 + writes.length), nonce: opts?.nonce ?? next + pending.size, gas: opts?.gas, multiplier: opts?.gasMultiplier };
      trace.push(`send:${fn}`);
      writes.push(w);
      pending.set(w.nonce, w);
      if (fn === fault?.[0] && !failed && fault[1] === 'lost response') { failed = true; throw Error('lost response'); }
      return w.hash;
    },
    receiptOf: async (hash: Hex) => { checked.push(hash); return mined.get(hash) ?? null; },
    waitReceipt: async (hash: Hex) => {
      checked.push(hash);
      const w = writes.find(x => x.hash === hash)!;
      const { fn, nonce } = w;
      if (!snapshots.has(fn)) snapshots.set(fn, { raw: store.getItem(key)!, state: { ...m }, next });
      trace.push(`wait:${fn}`);
      if (nonce !== next || pending.get(next) !== w) throw Error('not in pool or nonce gap');
      if (fn === fault?.[0] && fault[1] === 'pending') throw Error('receipt timeout');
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
  return { run, reload, journal, store, writes, checked, events, trace, snapshots, m, pending };
}

const end = (g: ReturnType<typeof game>) => g.writes.filter(w => keys[w.fn]);
test('both bot pairs persist in nonce order before the first receipt; proof gates settle', async () => {
  const g = game();
  assert.deepEqual(await g.run(true), []);
  assert.deepEqual(g.trace.slice(g.trace.indexOf('send:report')), [
    'send:report', 'parent:true', 'send:finalize', 'wait:report', 'wait:finalize', 'proof',
    'send:settle', 'parent:true', 'send:discloseBreakdown', 'wait:settle', 'wait:discloseBreakdown',
  ]);
  for (const [parent, child, gas] of [['report', 'finalize', 6_000_000n], ['settle', 'discloseBreakdown', 3_000_000n]] as const) {
    const j = JSON.parse(g.snapshots.get(parent)!.raw);
    const w = g.writes.find(x => x.fn === child)!;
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
test('lost wallet response preserves the marker and never replays the handoff', async () => {
  const g = game(['finalize', 'lost response']);
  assert.equal((await g.run(true))[0]?.label, 'finalize');
  assert.equal(g.journal().sending, 'finalize');
  assert.equal((await g.run(false))[0]?.label, 'finalize');
  assert.deepEqual(end(g).map(w => w.fn), ['report', 'finalize']);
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
