// Exercise the production ledger and SDK queue with local promises, never a wallet or network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ChainLedger, browserTimeouts } from '../src/chain/chain-ledger';
import { browserStore, MemoryStore } from '../src/chain/sdk/burner';
import { openStart, startState } from '../src/chain/saved-start';
import { fundingSeconds, verificationStage, warmupStage } from '../src/flow/chain-wait';
import type { FlowModel } from '../src/flow/model';
import { publicDeals } from '../src/chain/sdk/blindfight';
import { BlindFightClient, MinedRevert, type ChainPort } from '../src/chain/sdk/sdk';
import { resultLink } from '../src/chain/receipt-link';
import { NonRetryable } from '../src/chain/sdk/queue';

const address = '0x0000000000000000000000000000000000000001' as const;
const hash = `0x${'1'.repeat(64)}` as const;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function latch() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  return { ready, release };
}

function game(options: { locked?: boolean; wrongChain?: boolean; lostHash?: boolean; staleRead?: boolean; missingHandles?: boolean;
  grantLag?: boolean; safeStart?: boolean; noLog?: boolean; store?: MemoryStore; wrongSeat?: boolean;
  prefunded?: boolean; unpublished?: boolean; volatile?: boolean; verifyStart?: () => void;
  setupReceipt?: 'missing' | 'revert' | 'late-revert' | 'wrong-hash' | 'wrong-block' | 'wrong-id' | 'legacy' } = {}) {
  const gate = latch(), proof = latch(), grant = latch(), marker = latch();
  const calls: string[] = [];
  const creationBlock = 110;
  let funded = !!options.prefunded, reads = 0, receipts = 0, postGrant = 0;
  const pools = publicDeals(5);
  const port = {
    address,
    sessionOwner: async () => !options.locked,
    assertCompatible: async () => {
      calls.push('check');
      await gate.ready;
      if (options.wrongChain) throw new NonRetryable('wrong network');
    },
    balance: async (block?: number) => {
      calls.push(block ? 'balance-' + block : 'balance');
      if (!funded) return 0n;
      if (!options.grantLag) return 200_000_000n;
      // Sponsor quoted 1,000,000 wei. A 10% fee increase broke the old 2x gate.
      return block || ++postGrant >= 3 ? 90_000_000_000_000n : 0n;
    },
    receiptOf: async (tx: string) => {
      calls.push('read-' + tx);
      if (!options.grantLag) {
        if (options.setupReceipt === 'missing') return null;
        if (options.setupReceipt === 'legacy') return 'reverted';
        if (options.setupReceipt === 'late-revert') return new MinedRevert(hash, creationBlock, true);
        return { hash: options.setupReceipt === 'wrong-hash' ? `0x${'2'.repeat(64)}` : hash,
          blockNumber: options.setupReceipt === 'wrong-block' ? 99 : creationBlock,
          events: [{ name: 'MatchCreated', args: { id: options.setupReceipt === 'wrong-id' ? 2n : 1n } }] };
      }
      return ++receipts < 2 ? null : { hash: tx, blockNumber: 105, events: [] };
    },
    gasPrice: async () => { calls.push('fee'); return options.grantLag ? 1_100_000n : 1n; },
    latestBlock: async () => { calls.push('block'); await marker.ready; return 100; },
    matchesCreated: async (block: number) => {
      calls.push('recover-' + block);
      return options.noLog ? [] : [{ id: 1n, block: creationBlock, hash }];
    },
    encrypt8: async () => { calls.push('proof'); await proof.ready; return { handles: [], proof: '0x' }; },
    send: async (fn: string, _args: unknown[], opts?: { beforeSend?: () => void }) => {
      opts?.beforeSend?.();
      calls.push('send-' + fn);
      if (options.lostHash) throw new Error('connection lost after broadcast');
      return hash;
    },
    waitReceipt: async (_hash: string, ms: number) => {
      calls.push('receipt-' + ms);
      if (options.setupReceipt === 'revert') throw new MinedRevert(hash, creationBlock, false);
      if (options.setupReceipt) throw Error('timeout');
      return { hash, blockNumber: creationBlock, events: [{ name: 'MatchCreated', args: { id: 1n } }] };
    },
    readAt: async (block: number, fn: string, args: unknown[]) => {
      if (fn === 'getMatch') {
        calls.push('view-' + block);
        if (++reads === 1 && options.staleRead) throw new Error('node behind the receipt block');
        if (reads === 1 && options.missingHandles) return { secretSeed: '0x00', publicSeed: '0x00' };
        return { mode: 1, phase: 2, seatA: options.wrongSeat ? '0x02' : address, drafted: 0, reportsDone: 0,
          secretSeed: '0x01', publicSeed: '0x02', dealsPublished: !options.unpublished, publicSeedClear: 5 };
      }
      if (fn === 'upgradePool') return args[1] === 3 ? pools.upgrade3 : pools.upgrade5;
      if (fn === 'cursePool') return pools.curse;
      throw new Error('unexpected read');
    },
    userDecrypt: async () => { calls.push('private-deal'); return { '0x01': 3n }; },
    publicDecrypt: async () => { calls.push('public-deal'); return { clearValues: { '0x02': 5n }, proof: '0x' }; },
  } as unknown as ChainPort;
  let client!: BlindFightClient;
  const ledger = new ChainLedger({ address }, {
    client: async () => {
      client = new BlindFightClient(port, {
        timeouts: browserTimeouts,
        pads: () => [0, 1, 2, 1, 1],
        safeStart: options.safeStart, store: options.store ?? new MemoryStore(), pollMs: 1,
        verifyStart: options.volatile ? undefined : options.verifyStart ?? (() => {}),
        funder: async () => {
          calls.push('grant'); await grant.ready; funded = true;
          if (options.grantLag) return { txHash: hash };
        },
        policies: { tx: { maxAttempts: 2, delayMs: () => 0 }, decrypt: { maxAttempts: 2, delayMs: () => 0 } },
      });
      return client;
    },
  });
  const count = (name: string) => calls.filter(c => c === name).length;
  const stages = () => ledger.log.flatMap(({ e }) => e.t === 'chain.startup' ? [e.stage] : []);
  async function finish() {
    gate.release(); marker.release(); grant.release(); proof.release();
    await pause();
    await client.whenIdle();
  }
  return { ledger, calls, count, stages, gate, proof, grant, marker, finish };
}

test('rated registration holds the SDK sender, not detached reads; an unranked fallback unblocks it', async () => {
  for (const registered of [true, false]) {
    const g = game({ safeStart: true, unpublished: true });
    const gate = latch();
    g.ledger.on(e => {
      if (e.t === 'chain.match') g.ledger.waitForRegistration(gate.ready.then(() => registered));
    });
    g.ledger.activate();
    const idle = g.finish();
    await pause();
    assert.equal(g.count('public-deal'), 1);
    assert.equal(g.count('send-publishPublicDeals'), 0);
    gate.release();
    await idle;
    assert.equal(g.count('send-publishPublicDeals'), 1);
    g.ledger.dispose();
  }
});

test('browser storage cannot silently fall back to a page-only store', () => {
  assert.throws(() => browserStore());
});

test('a blocked, stale or malformed slot cannot be opened or replaced', () => {
  for (const mode of ['throw', 'silent', 'stale', 'malformed', 'read-error']) {
    const store = new class extends MemoryStore {
      getItem(k: string) {
        if (mode === 'read-error') throw Error('storage unavailable');
        if (mode === 'malformed') return '{}';
        return super.getItem(k);
      }
      setItem(k: string, value: string) {
        if (mode === 'throw') throw Error('quota');
        if (mode === 'stale') super.setItem(k, JSON.stringify({ key: address + ':old', address }));
      }
    }();
    assert.throws(() => openStart(address, address, store), mode);
  }
});

test('no grant or setup with unverified storage, even with existing gas', async () => {
  for (const prefunded of [false, true]) for (const volatile of [false, true]) {
    const g = game({ safeStart: true, prefunded, volatile, verifyStart: () => { throw Error('account changed'); } });
    g.ledger.activate();
    await g.finish();
    assert.equal(g.count('grant') + g.count('send-createBotMatch'), 0);
    g.ledger.dispose();
  }
});

test('a silent or throwing setup marker stops even a prefunded sender', async () => {
  for (const silent of [true, false]) {
    const store = new class extends MemoryStore {
      setItem(k: string, value: string) {
        if (!JSON.parse(value).sending) return super.setItem(k, value);
        if (!silent) throw Error('quota');
      }
    }();
    const g = game({ safeStart: true, prefunded: true, store });
    g.ledger.activate();
    await g.finish();
    assert.equal(g.count('grant') + g.count('send-createBotMatch'), 0);
    assert(g.ledger.log.some(({ e }) => e.t === 'chain.fail'));
    g.ledger.dispose();
  }
});

test('a changed journal is not overwritten between preparation and grant or send', async () => {
  for (const prefunded of [false, true]) {
    const store = new MemoryStore();
    const g = game({ safeStart: true, prefunded, store });
    g.ledger.activate();
    await pause();
    const key = `blindfight.match.v5:default:${address}`;
    assert(store.getItem(key));
    store.setItem(key, 'newer attempt');
    await g.finish();
    assert.equal(g.count('grant') + g.count('send-createBotMatch'), 0);
    assert.equal(store.getItem(key), 'newer attempt');
    g.ledger.dispose();
  }
});

test('a pending creation confirmed during Check does not publish deals', async () => {
  const options = { safeStart: true, setupReceipt: 'missing' as 'missing' | undefined, unpublished: true };
  const g = game(options);
  g.ledger.activate();
  await g.finish();
  assert(g.ledger.checkOnly);
  options.setupReceipt = undefined;
  assert(g.ledger.retry());
  assert(!g.ledger.retry());
  await g.finish();
  assert.equal(g.count('send-publishPublicDeals'), 0);
  assert.equal(g.count('public-deal'), 0);
  assert.equal(g.count('grant'), 1);
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.equal(g.ledger.txs[0].status, 'confirmed');
  g.ledger.dispose();
});

test('Play overlaps independent preparation, binds both deals to one confirmed view, and grants once', async () => {
  const g = game();
  await pause();
  assert.deepEqual(g.calls, []);
  g.ledger.activate();
  g.ledger.activate();
  await pause();
  for (const read of ['check', 'block', 'balance', 'fee', 'proof']) assert.equal(g.count(read), 1, read);
  assert.equal(g.count('grant'), 0, 'the compatibility gate is still open');
  g.gate.release();
  await pause();
  assert.deepEqual(g.stages(), ['encrypting', 'funding']);
  g.grant.release();
  await pause();
  assert.equal(g.count('balance'), 2, 'fresh post-grant reading');
  assert.equal(g.count('send-createBotMatch'), 0);
  g.proof.release();
  await pause();
  assert.equal(g.count('send-createBotMatch'), 0, 'recovery marker is mandatory');
  await g.finish();
  assert.deepEqual(g.stages(), ['encrypting', 'funding', 'funded', 'encrypted', 'decrypting']);
  assert.equal(g.count('grant'), 1);
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.equal(g.count('recover-100'), 0);
  const firstDecrypt = Math.min(g.calls.indexOf('private-deal'), g.calls.indexOf('public-deal'));
  assert.ok(firstDecrypt > 0);
  assert.deepEqual(g.calls.slice(0, firstDecrypt).filter(c => c.startsWith('view-')), ['view-110']);
  assert.equal(g.ledger.log.some(({ e }) => e.t === 'deals.secretReady'), true);
  assert.equal(g.ledger.log.some(({ e }) => e.t === 'chain.fail'), false);
  g.ledger.dispose();
});

test('a lost setup hash still reconciles from the marker without a second send or transfer', async () => {
  const g = game({ lostHash: true });
  g.ledger.activate();
  await g.finish();
  assert.equal(g.count('recover-100'), 1);
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.equal(g.count('grant'), 1);
  assert.equal(g.ledger.matchId, '1');
  assert.ok(g.ledger.log.some(({ e }) => e.t === 'deals.secretReady'));
  g.ledger.dispose();
});

test('a stale initial view is retried for both deals at or above the receipt block', async () => {
  const g = game({ staleRead: true });
  g.ledger.activate();
  await g.finish();
  assert.ok(g.count('view-110') > 1);
  assert.equal(g.count('view-100'), 0);
  assert.equal(g.count('private-deal'), 1);
  assert.equal(g.count('public-deal'), 1);
  assert.ok(g.ledger.log.some(({ e }) => e.t === 'deals.publicReady'));
  g.ledger.dispose();
});

test('a locked tab, invalid deployment or disposed ledger cannot fund or broadcast', async () => {
  for (const mode of ['locked', 'wrongChain', 'disposed'] as const) {
    const g = game({ [mode]: true });
    g.ledger.activate();
    if (mode === 'disposed') g.ledger.dispose();
    await g.finish();
    if (mode !== 'wrongChain') assert.deepEqual(g.calls, []);
    assert.equal(g.count('grant'), 0);
    assert.equal(g.count('send-createBotMatch'), 0);
    g.ledger.dispose();
  }
});

test('retry uses a fresh view when a node returned unusable initial handles', async () => {
  const g = game({ missingHandles: true });
  g.ledger.activate();
  await g.finish();
  assert.equal(g.count('grant'), 1);
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.ok(g.ledger.log.some(({ e }) => e.t === 'deals.publicReady'));
  assert.ok(g.ledger.log.some(({ e }) => e.t === 'deals.secretReady'));
  assert.equal(g.ledger.log.some(({ e }) => e.t === 'chain.fail'), false);
});

test('browser starts reconciling missing receipts after three nominal slots', async () => {
  const g = game();
  g.ledger.activate();
  await g.finish();
  assert.equal(g.count('receipt-36000'), 1);
  g.ledger.dispose();
});

test('players see a delayed receipt, then normal progress resumes after a replacement', () => {
  const ledger = new ChainLedger({ address }, { client: async () => { throw Error('no network'); } });
  const model = { setup: { sent: true }, outcome: null, ledger } as unknown as FlowModel;
  ledger.txs.push({ operation: 'createBotMatch', hash, status: 'unknown' });
  assert.match(warmupStage(model), /rechecking/i);
  ledger.txs.push({ operation: 'createBotMatch', hash, status: 'submitted' });
  assert.match(warmupStage(model), /confirming/i);
  ledger.txs.push({ operation: 'finalize', hash, status: 'unknown' });
  assert.match(verificationStage(model), /rechecking/i);
  ledger.txs.push({ operation: 'finalize', hash, status: 'confirmed', block: 5 });
  assert.doesNotMatch(verificationStage(model), /rechecking/i);
});

test('a blocking failure overrides a delayed settle receipt until retry', () => {
  const ledger = new ChainLedger({ address }, { client: async () => { throw Error('no network'); } });
  const model = { outcome: 0, ledger } as unknown as FlowModel;
  ledger.txs.push({ operation: 'settle', hash, status: 'unknown' });
  assert.match(verificationStage(model), /rechecking/i);
  model.chainFail = { reason: 'tx', label: 'result', error: 'Unable to confirm this step.' };
  assert.match(verificationStage(model), /not recorded yet/i);
  model.chainFail = null;
  assert.match(verificationStage(model), /rechecking/i);
});

test('one mined grant covers the full current budget despite fee drift and a stale balance', async () => {
  const g = game({ safeStart: true, grantLag: true });
  g.ledger.activate();
  await g.finish();
  assert.equal(g.count('grant'), 1);
  assert.equal(g.count('read-' + hash), 2);
  assert.equal(g.count('balance-105'), 1);
  assert.equal(g.count('balance'), 4, 'did not send based on the historical balance alone');
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.equal(g.ledger.matchId, '1');
  g.ledger.dispose();
});

test('a missing broadcast hash and an empty log stay read-only across checks and reload', async () => {
  const store = new MemoryStore();
  const g = game({ safeStart: true, lostHash: true, noLog: true, store });
  g.ledger.activate();
  await g.finish();
  assert(g.ledger.checkOnly);
  assert(g.ledger.retry());
  assert(!g.ledger.retry());
  await g.finish();
  assert.equal(g.count('send-createBotMatch'), 1);
  assert.equal(g.ledger.matchId, null);
  g.ledger.dispose();
  const h = game({ safeStart: true, store });
  h.ledger.activate();
  await h.finish();
  assert.equal(h.count('grant'), 0);
  assert.equal(h.count('send-createBotMatch'), 0);
  assert.equal(h.ledger.matchId, '1');
  h.ledger.dispose();
});

test('matching mined setup failures require explicit Retry, never an automatic resend', async () => {
  for (const setupReceipt of ['revert', 'late-revert'] as const) {
    const options = { safeStart: true, setupReceipt, store: new MemoryStore() };
    const g = game(options);
    g.ledger.activate();
    await g.finish();
    assert.equal(g.count('send-createBotMatch'), 1);
    assert.equal(g.ledger.txs[0].status, 'failed');
    assert.equal(g.ledger.checkOnly, false);
    assert(g.ledger.retry());
    assert(!g.ledger.retry());
    await g.finish();
    assert.equal(g.count('send-createBotMatch'), 2);
    assert.equal(g.count('grant'), 1);
    g.ledger.dispose();
  }
});

test('a log and seat cannot confirm a lost handoff without its matching creation receipt', async () => {
  for (const setupReceipt of ['missing', 'wrong-hash', 'wrong-block', 'wrong-id', 'legacy'] as const) {
    const store = new MemoryStore();
    const g = game({ safeStart: true, lostHash: true, store, setupReceipt });
    g.ledger.activate();
    await g.finish();
    assert.equal(g.ledger.matchId, null, setupReceipt);
    assert(g.ledger.checkOnly);
    assert(g.ledger.retry());
    await g.finish();
    assert(!g.ledger.txs.some(t => t.status === 'confirmed' || t.status === 'failed'));
    assert.equal(g.count('send-createBotMatch'), 1);
    g.ledger.dispose();
    const h = game({ safeStart: true, store });
    h.ledger.activate();
    await h.finish();
    assert.equal(h.count('send-createBotMatch') + h.count('grant'), 0);
    assert.equal(h.ledger.matchId, '1');
    assert.equal(h.ledger.txs[0].status, 'confirmed');
    h.ledger.dispose();
  }
});

test('a known setup hash with no receipt stays check-only despite a creation log', async () => {
  for (const setupReceipt of ['missing', 'legacy', 'wrong-hash'] as const) {
    const g = game({ safeStart: true, setupReceipt });
    g.ledger.activate();
    await g.finish();
    assert(g.ledger.checkOnly);
    assert(g.ledger.retry());
    await g.finish();
    assert.equal(g.ledger.matchId, null);
    assert.equal(g.ledger.txs[0].status, 'unknown');
    assert.equal(g.count('send-createBotMatch'), 1);
    g.ledger.dispose();
  }
});

test('state-only settlement URLs never include a synthetic hash', () => {
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://example.invalid/') });
  try {
    const link = (tx?: string) => new URL(resultLink({ id: '42', contract: address }, tx));
    for (const tx of [undefined, '0x00', '0x' + '0'.repeat(64)]) {
      assert.deepEqual([...link(tx).searchParams.keys()], ['receipt', 'contract']);
    }
    assert.equal(link(hash).searchParams.get('tx'), hash);
  } finally { Reflect.deleteProperty(globalThis, 'location'); }
});

test('a saved pre-draft seat resumes the same deal, not a new match or a different seat', async () => {
  const store = new MemoryStore();
  const g = game({ safeStart: true, store });
  g.ledger.activate();
  await g.finish();
  g.ledger.dispose();
  for (const wrongSeat of [true, false]) {
    const h = game({ safeStart: true, store, wrongSeat });
    h.ledger.activate();
    await h.finish();
    assert.equal(h.count('grant'), 0);
    assert.equal(h.count('send-createBotMatch'), 0);
    assert.equal(h.count('proof'), 0);
    assert.equal(h.ledger.matchId, wrongSeat ? null : '1');
    assert.equal(h.count('private-deal'), wrongSeat ? 0 : 1);
    h.ledger.dispose();
  }
});

test('a saved slot requires the same account, pads and a pre-draft bot journal', () => {
  const store = new MemoryStore();
  const slot = openStart(address, address, store);
  assert.equal(openStart(address, address, store).key, slot.key);
  assert.throws(() => startState(slot, store, true), /missing saved journal/i);
  assert.throws(() => openStart(address, '0x02', store));
  const key = `blindfight.match.v5:${slot.key}:${address}`;
  const state = { v: 5, seat: 0, mode: 'bot', matchId: '22', pads: [0, 1, 2, 3, 4] };
  store.setItem(key, JSON.stringify(state));
  assert.equal(startState(slot, store), 'resume');
  for (const change of [{ pads: [] }, { picks: { 1: 0 } }, { reports: { 1: {} } }, { matchId: undefined, grant: 'pending' }]) {
    store.setItem(key, JSON.stringify({ ...state, ...change }));
    assert.equal(startState(slot, store), 'check');
  }
});

test('funding uses a monotonic elapsed clock and resets after recovery', () => {
  const ledger = new ChainLedger({ address }, { client: async () => { throw Error('offline'); } });
  const model = { setup: {}, ledger } as unknown as FlowModel;
  ledger.log.push({ at: 12, e: { t: 'chain.startup', stage: 'funding' } });
  assert.equal(warmupStage(model, fundingSeconds(model, 56.99)), 'Waiting for test gas…');
  assert.equal(warmupStage(model, fundingSeconds(model, 57)), 'Still waiting for test gas');
  ledger.log.push({ at: 60, e: { t: 'chain.ok' } });
  assert.equal(fundingSeconds(model, 62), null);
});
