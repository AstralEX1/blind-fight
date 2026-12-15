// A load-balanced RPC can answer startRated's simulation from a node that has not seen the faction pick or the new
// match yet. Both are lag, not a real skip: the client must retry before it reports 'skipped' (P1 #38 run A).
import assert from 'node:assert/strict';
import { LeagueClient } from '../src/chain/sdk/league';

const cfg = { league: '0x' + '1'.repeat(40), game: '0x' + '2'.repeat(40) } as never;
const account = { address: '0x' + '3'.repeat(40) };

function client(lagged: string[], estLag: string[] = [], nonceLow = 0) {
  const sims: string[] = [];
  let sent = 0;
  const rpc = {
    simulateContract: async () => {
      const err = lagged.shift();
      sims.push(err ?? 'ok');
      if (err) throw Object.assign(new Error(`The contract function "startRated" reverted. Error: ${err}()`), { shortMessage: `reverted: ${err}()` });
      return {};
    },
    estimateContractGas: async () => { const err = estLag.shift(); if (err) throw new Error(`reverted: ${err}()`); return 100_000n; },
    getTransactionCount: async () => 7,
    waitForTransactionReceipt: async () => ({ status: 'success' }),
  };
  const wallet = { account, chain: null, writeContract: async () => { if (nonceLow-- > 0) throw new Error('nonce too low'); sent++; return '0xabc'; } };
  const c = new LeagueClient(cfg, wallet as never, rpc as never, () => Promise.reject(new Error('no fhe')));
  c.retryMs = 1;
  return { c, sims, sent: () => sent };
}

// The pick was just mined; the first two simulations hit a node without it.
{
  const t = client(['NoPick', 'NoPick']);
  assert.equal(await t.c.startRated('13'), '0xabc', 'a lagging NoPick must not turn a rated start into a skip');
  assert.equal(t.sent(), 1);
}
// Mixed lag: pick then match visibility.
{
  const t = client(['NoPick', 'NotFreshBotMatch']);
  assert.equal(await t.c.startRated('14'), '0xabc');
}
// A real NoPick (never visible) still ends as a skip after the bounded retries, without a transaction.
{
  const t = client(Array(10).fill('NoPick'));
  assert.equal(await t.c.startRated('15'), 'skipped');
  assert.equal(t.sent(), 0);
  assert.ok(t.sims.length <= 5, `bounded retries, got ${t.sims.length}`);
}
// Non-lag skips stay immediate.
{
  const t = client(['AlreadyRated']);
  assert.equal(await t.c.startRated('16'), 'skipped');
  assert.equal(t.sims.length, 1);
}
// The simulation passed, but the gas estimate hits a lagging node.
{
  const t = client([], ['NoPick', 'NotFreshBotMatch']);
  assert.equal(await t.c.startRated('17'), '0xabc', 'a lagging estimate must not fail the rated start');
  assert.equal(t.sent(), 1);
}
// The pending nonce comes from a node that has not seen the pick yet, twice.
{
  const t = client([], [], 2);
  assert.equal(await t.c.startRated('18'), '0xabc');
  assert.equal(t.sent(), 1);
}
console.log('league-lag-test: 6/6 ok');
