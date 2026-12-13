// Direct polling against a scripted receipt reader. No wallet, RPC transport or network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionNotFoundError, TransactionReceiptNotFoundError } from 'viem';
import { pollMinedReceipt } from '../src/chain/sdk/chain';
import { MinedRevert } from '../src/chain/sdk/sdk';

const hash = `0x${'a'.repeat(64)}` as const;
const rc = { transactionHash: hash, blockNumber: 101n, gasUsed: 64n, status: 'success' } as const;
const noRevert = async () => { throw new Error('unexpected gas lookup'); };

test('picks up late indexing within one block, without any new head', async () => {
  let calls = 0;
  const result = await pollMinedReceipt(hash, async () => {
    if (++calls < 3) throw new TransactionReceiptNotFoundError({ hash });
    return rc;
  }, noRevert, 1000, 1);
  assert.equal(calls, 3);
  assert.equal(result, rc);
});

test('only viem receipt-not-found is pending, never RPC text or a different error class', async () => {
  for (const error of [new Error('endpoint not found'), new TransactionNotFoundError({ hash }), new Error('RPC rejected')]) {
    let calls = 0;
    await assert.rejects(pollMinedReceipt(hash, async () => { calls++; throw error; }, noRevert, 250, 1), e => e === error);
    assert.equal(calls, 1);
  }
});

test('never accepts a different transaction or an invalid block as mined', async () => {
  for (const invalid of [
    { ...rc, transactionHash: `0x${'b'.repeat(64)}` as const },
    { ...rc, blockNumber: 0n },
    { ...rc, blockNumber: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
  ]) {
    await assert.rejects(pollMinedReceipt(hash, async () => invalid, noRevert, 250), /receipt does not match/);
  }
});

test('a matching reverted receipt carries the exact transaction and gas evidence', async () => {
  const reverted = { ...rc, status: 'reverted' } as const;
  await assert.rejects(pollMinedReceipt(hash, async () => reverted, async (tx, used) => tx === hash && used === rc.gasUsed, 250),
    e => e instanceof MinedRevert && e.hash === hash && e.blockNumber === 101 && e.outOfGas);
  // A slow auxiliary gas lookup must not swallow the actual mined revert.
  await assert.rejects(pollMinedReceipt(hash, async () => reverted, () => new Promise(() => {}), 25),
    e => e instanceof MinedRevert && !e.outOfGas);
});

test('one deadline covers polling and a stalled read, including a late RPC failure', async () => {
  let calls = 0;
  await assert.rejects(pollMinedReceipt(hash, async () => {
    calls++;
    throw new TransactionReceiptNotFoundError({ hash });
  }, noRevert, 25, 1000), /receipt timeout/);
  assert.equal(calls, 1);
  let fail!: (error: Error) => void;
  const stalled = new Promise<typeof rc>((_, reject) => { fail = reject; });
  await assert.rejects(pollMinedReceipt(hash, () => stalled, noRevert, 25), /receipt timeout/);
  fail(new Error('late RPC failure'));
  await new Promise<void>(resolve => setImmediate(resolve));
});

test('an early timer cannot trigger a final extra RPC read', async t => {
  // Simulate a timer firing before the wall clock advances to the deadline.
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let calls = 0;
  await assert.rejects(pollMinedReceipt(hash, async () => {
    if (++calls > 1) throw new Error('unexpected read after final delay');
    throw new TransactionReceiptNotFoundError({ hash });
  }, noRevert, 5, 1000), /receipt timeout/);
  assert.equal(calls, 1);
});
