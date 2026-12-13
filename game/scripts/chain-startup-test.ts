// Exercise the production ledger and SDK queue with local promises, never a wallet or network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ChainLedger, browserTimeouts } from '../src/chain/chain-ledger';
import { verificationStage, warmupStage } from '../src/flow/chain-wait';
import type { FlowModel } from '../src/flow/model';
import { publicDeals } from '../src/chain/sdk/blindfight';
import { BlindFightClient, type ChainPort } from '../src/chain/sdk/sdk';
import { NonRetryable } from '../src/chain/sdk/queue';

const address = '0x0000000000000000000000000000000000000001' as const;
const hash = `0x${'1'.repeat(64)}` as const;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function latch() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  return { ready, release };
}

function game(options: { locked?: boolean; wrongChain?: boolean; lostHash?: boolean; staleRead?: boolean; missingHandles?: boolean } = {}) {
  const gate = latch(), proof = latch(), grant = latch(), marker = latch();
  const calls: string[] = [];
  const creationBlock = 110;
  let funded = false, reads = 0;
  const pools = publicDeals(5);
  const port = {
    address,
    sessionOwner: async () => !options.locked,
    assertCompatible: async () => {
      calls.push('check');
      await gate.ready;
      if (options.wrongChain) throw new NonRetryable('wrong network');
    },
    balance: async () => { calls.push('balance'); return funded ? 200_000_000n : 0n; },
    gasPrice: async () => { calls.push('fee'); return 1n; },
    latestBlock: async () => { calls.push('block'); await marker.ready; return 100; },
    matchesCreated: async (block: number) => {
      calls.push('recover-' + block);
      return [{ id: 1n, block: creationBlock, hash }];
    },
    encrypt8: async () => { calls.push('proof'); await proof.ready; return { handles: [], proof: '0x' }; },
    send: async (fn: string) => {
      calls.push('send-' + fn);
      if (options.lostHash) throw new Error('connection lost after broadcast');
      return hash;
    },
    waitReceipt: async (_hash: string, ms: number) => {
      calls.push('receipt-' + ms);
      return { hash, blockNumber: creationBlock, events: [{ name: 'MatchCreated', args: { id: 1n } }] };
    },
    readAt: async (block: number, fn: string, args: unknown[]) => {
      if (fn === 'getMatch') {
        calls.push('view-' + block);
        if (++reads === 1 && options.staleRead) throw new Error('node behind the receipt block');
        if (reads === 1 && options.missingHandles) return { secretSeed: '0x00', publicSeed: '0x00' };
        return { secretSeed: '0x01', publicSeed: '0x02', dealsPublished: true, publicSeedClear: 5 };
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
        funder: async () => { calls.push('grant'); await grant.ready; funded = true; },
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
