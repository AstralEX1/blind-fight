// Local regression suite. Exercise the real D5 SDK queue without a browser key or network calls.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ChainLedger, sponsorFunder, type LedgerClient } from '../src/chain/chain-ledger';
import { MemoryStore } from '../src/chain/sdk/burner';
import { BlindFightClient, type ChainPort, type EventMap, type EventName, type JobInfo } from '../src/chain/sdk/sdk';
import type { ChainEvent } from '../src/sim/sim-chain-ledger';

const cfg = { address: '0x0000000000000000000000000000000000000001' as const };
const tick = () => new Promise<void>(r => setTimeout(r, 0));
const screens = (events: ChainEvent[]) => events.flatMap(e =>
  e.t === 'chain.fail' ? [e.reason] : e.t === 'chain.ok' ? ['ok'] : []);
function observe(client: () => Promise<LedgerClient>) {
  const ledger = new ChainLedger(cfg, { client });
  const events: ChainEvent[] = [];
  ledger.on(e => events.push(e));
  ledger.activate();
  return { ledger, events };
}

function setup(owner: boolean, funder?: ReturnType<typeof sponsorFunder>) {
  const port = {
    address: cfg.address, sessionOwner: async () => owner, assertCompatible: async () => {},
    balance: async () => 0n, gasPrice: async () => 1n,
    encrypt8: async () => ({ handles: [], proof: '0x' }),
  } as unknown as ChainPort;
  return new BlindFightClient(port, {
    sleep: async () => {}, funder, pads: () => [0, 1, 2, 1, 1],
  });
}

for (const mode of ['sponsor denial', 'no sponsor'] as const) {
  test(mode + ': every attempt ends in exactly one visible funding decision', async t => {
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      requests++;
      return Response.json({ status: 'denied', reason: 'daily limit reached' });
    });
    const client = setup(true, mode === 'no sponsor' ? undefined : sponsorFunder('https://sponsor.invalid', undefined));
    const { ledger, events } = observe(async () => client);
    await tick();
    assert.deepEqual(screens(events), ['funding']);
    for (let i = 0; i < 2; i++) {
      assert.equal(ledger.retry(), true);
      assert.equal(ledger.retry(), false);
      await tick();
    }
    assert.deepEqual(screens(events), ['funding', 'ok', 'funding', 'ok', 'funding']);
    assert.equal(requests, mode === 'no sponsor' ? 0 : 3);
    assert.equal(ledger.txs.length, 0);
    ledger.dispose();
  });
}

test('locked tab keeps the right reason and can acquire a fresh session on Retry', async () => {
  let opens = 0;
  const { ledger, events } = observe(async () => setup(++opens > 1));
  await tick();
  assert.deepEqual(screens(events), ['locked']);
  assert.equal(ledger.retry(), true);
  assert.equal(ledger.retry(), false);
  await tick();
  assert.deepEqual(screens(events), ['locked', 'ok', 'funding']);
  assert.equal(opens, 2);
  assert.equal(ledger.txs.length, 0);
  ledger.dispose();
});

test('a preflight failure retries in place once, without opening a second match', async () => {
  let attempts = 0;
  const { ledger, events } = observe(async () => {
    if (++attempts === 1) throw new Error('RPC temporarily unavailable');
    return setup(true);
  });
  await tick();
  assert.deepEqual(screens(events), ['tx']);
  assert.equal(ledger.retry(), true);
  assert.equal(ledger.retry(), false);
  await tick();
  assert.equal(attempts, 2);
  assert.deepEqual(screens(events), ['tx', 'ok', 'funding']);
  ledger.dispose();
  assert.equal(ledger.retry(), false);
});

type Notify = <K extends EventName>(event: K, payload: EventMap[K]) => void;
async function attach() {
  let notify!: Notify;
  const jobs: JobInfo[] = [];
  const send = observe(async () => ({
    address: cfg.address, jobs: () => jobs,
    onAny(fn: Notify) { notify = fn; return () => {}; },
    createMatch() {}, prewarm() {}, submitPick() {},
  } as unknown as LedgerClient));
  await tick();
  return { ...send, notify, jobs };
}

test('late hint, session and private reads never cover the verified verdict', async () => {
  const { ledger, events, notify, jobs } = await attach();
  jobs.push({ id: 'h', label: 'hint', round: 4, status: 'failed', kind: 'decrypt', attempts: 3 });
  for (const label of ['session', 'hint', 'vulnerability card', 'mission card', 'intrigue card']) {
    notify('tx.failed', { jobId: label === 'hint' ? 'h' : label, label, error: 'deadline passed', kind: 'decrypt' });
  }
  assert.deepEqual(events.filter(e => e.t === 'hint.unavailable'), [{ t: 'hint.unavailable', round: 4 }]);
  assert.deepEqual(screens(events), []);
  notify('settled', { verified: true, outcome: 1, hash: '0x11' });
  notify('tx.failed', { jobId: 'late', label: 'mission card', error: 'deadline passed', kind: 'decrypt' });
  notify('tx.failed', { jobId: 'b', label: 'breakdown', error: 'deadline passed', kind: 'decrypt' });
  assert.deepEqual(screens(events), []);
  assert.equal(events.at(-1)?.t, 'breakdown.unavailable');
  assert.equal(ledger.retry(), false);
  ledger.dispose();
});

test('setup, public deal verification and settlement errors still block', async () => {
  for (const label of ['secret deals', 'public deals', 'verify public deals', 'outcome', 'verify settlement']) {
    const { ledger, events, notify } = await attach();
    notify('tx.failed', { jobId: 'required', label, kind: 'decrypt', error: 'deadline passed' });
    assert.deepEqual(screens(events), ['tx'], label);
    ledger.dispose();
  }
});

test('a temporary sponsor outage retains the default automatic retry policy', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({}, { status: 503 });
  });
  const { ledger, events } = observe(async () => setup(true, sponsorFunder('https://sponsor.invalid', undefined)));
  await tick();
  assert.equal(requests, 3);
  assert.deepEqual(screens(events), ['funding']);
  assert.equal(ledger.txs.length, 0);
  ledger.dispose();
});

test('only an exhausted read for the active private pick stops its spinner', async () => {
  const { ledger, events, notify, jobs } = await attach();
  await ledger.lock(0, 'mission', 0, 2);
  await ledger.lock(0, 'mission', 1, 5);
  for (const round of [2, 5]) {
    const id = 'card-' + round;
    const label = 'mission card';
    jobs.push({ id, label, round, status: 'failed', kind: 'decrypt', attempts: 3 });
    notify('tx.failed', { jobId: id, label, kind: 'decrypt', error: 'deadline passed' });
  }
  assert.deepEqual(events.filter(e => e.t === 'card.unavailable'), [{ t: 'card.unavailable', kind: 'mission', round: 5 }]);
  assert.deepEqual(screens(events), []);
  ledger.dispose();
});

test('blocked grant journal stops before the request, including after reload', async () => {
  for (const silent of [false, true]) {
    const store = new class extends MemoryStore {
      setItem(key: string, value: string) {
        if (JSON.parse(value).grant !== 'pending') return super.setItem(key, value);
        if (!silent) throw Error('quota exceeded');
      }
    }();
    let requests = 0;
    for (let load = 0; load < 2; load++) {
      const client = new BlindFightClient({ address: cfg.address, latestBlock: async () => 10,
        balance: async () => 0n, gasPrice: async () => 1n, encrypt8: async () => ({ handles: [], proof: '0x' }),
      } as unknown as ChainPort, { store, safeStart: true, verifyStart: () => {}, pollMs: 2, fundingWaitMs: 35,
        pads: () => [0, 1, 2, 1, 1], funder: async () => { requests++; throw Error('lost response'); } });
      const { ledger, events } = observe(async () => client);
      await tick();
      await client.whenIdle();
      assert.deepEqual(screens(events), ['funding']);
      assert.equal(ledger.checkOnly, false);
      ledger.dispose();
    }
    assert.equal(requests, 0);
  }
});

test('late gas cannot turn a double Check into a send; explicit continuation works once', async () => {
  let funded = false, requests = 0, sends = 0;
  const port = {
    address: cfg.address, latestBlock: async () => 10,
    balance: async () => funded ? 100_000_000n : 0n, gasPrice: async () => 1n,
    encrypt8: async () => ({ handles: [], proof: '0x' }),
    send: async (_fn: string, _args: unknown[], opts: { beforeSend(): void }) => {
      opts.beforeSend(); sends++; throw new Error('lost handoff');
    }, matchesCreated: async () => [],
  } as unknown as ChainPort;
  const client = new BlindFightClient(port, {
    store: new MemoryStore(), safeStart: true, verifyStart: () => {}, pollMs: 1, fundingWaitMs: 20,
    pads: () => [0, 1, 2, 1, 1], funder: async () => { requests++; throw Error('lost response'); },
    policies: { tx: { maxAttempts: 1 } },
  });
  const { ledger } = observe(async () => client);
  await tick(); await client.whenIdle();
  assert(ledger.checkOnly);
  funded = true;
  assert(ledger.retry()); assert(!ledger.retry());
  await tick(); await client.whenIdle();
  assert.deepEqual([requests, sends], [1, 0]);
  assert(!ledger.checkOnly);
  assert(ledger.retry()); assert(!ledger.retry());
  await tick(); await client.whenIdle();
  assert.deepEqual([requests, sends], [1, 1]);
  ledger.dispose();
});

for (const reason of ['pending', 'unavailable', 'missing-receipt', 'lost-response'] as const) {
  test(`browser ${reason}: check and reload never request another grant or mint a match`, async t => {
    const store = new MemoryStore();
    const hash = '0x' + 'a'.repeat(64);
    let requests = 0, receipts = 0, sends = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      requests++;
      if (reason === 'lost-response') throw Error('lost response');
      return Response.json(reason === 'missing-receipt' ? { status: 'funded', txHash: hash } : { status: 'denied', reason });
    });
    for (let load = 0; load < 2; load++) {
      const port = {
        address: cfg.address, latestBlock: async () => 10,
        balance: async () => 0n, gasPrice: async () => 100n,
        encrypt8: async () => ({ handles: [], proof: '0x' }),
        receiptOf: async (h: string) => { assert.equal(h, hash); receipts++; return null; },
        send: async () => { sends++; throw new Error('unexpected write'); },
      } as unknown as ChainPort;
      const client = new BlindFightClient(port, {
        store, safeStart: true, verifyStart: () => {}, pollMs: 2, fundingWaitMs: 35, pads: () => [0, 1, 2, 1, 1],
        funder: sponsorFunder('https://sponsor.invalid', undefined),
      });
      const { ledger, events } = observe(async () => client);
      await tick();
      await client.whenIdle();
      assert.deepEqual(screens(events), ['funding']);
      assert(ledger.checkOnly);
      assert(ledger.retry());
      assert(!ledger.retry());
      await client.whenIdle();
      assert.deepEqual(screens(events), ['funding', 'ok', 'funding']);
      assert.equal(requests, 1);
      assert.equal(sends, 0);
      assert.equal(ledger.grantHash, reason === 'missing-receipt' ? hash : undefined);
      ledger.dispose();
    }
    if (reason === 'missing-receipt') assert(receipts >= 2);
  });
}
