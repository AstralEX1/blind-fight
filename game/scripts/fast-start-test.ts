// FAST-START regressions (owner decision 2026-12-14):
//  1. A bot match opens on the secret deal alone; the public hands land later and the public draft waits for them.
//  2. A public card mismatch keeps the public draft closed and shows the card-check failure.
//  3. Rooms (sealed duels) keep the joint readiness.
//  4. Visit prefund: asks the sponsor only when needed, never with a saved start, never in a second tab.
// Run: npx tsx scripts/fast-start-test.ts   (part of npm run test:chain)
import { ChainLedger, type LedgerClient } from '../src/chain/chain-ledger';
import { maxFeePerGas, prefund, PREFUND_MATCH_GAS, settlePrefund, type PrefundDeps } from '../src/chain/prefund';
import { createPublicClient, custom } from 'viem';
import { sepolia } from 'viem/chains';
import type { CardRef, EventMap, EventName } from '../src/chain/sdk/sdk';
import { dealTable, type CardCategory } from '../src/sim/carddata';
import { Match } from '../src/sim/match';
import type { ChainEvent } from '../src/sim/sim-chain-ledger';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const H = (n: number) => (`0x${n.toString(16).padStart(64, '0')}`) as `0x${string}`;
const ref = (cat: CardCategory, i: number): CardRef => ({ index: i, id: dealTable(cat)[i].id });
const CFG = { address: '0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0' as const };

class SlowPublicClient implements LedgerClient {
  readonly address = '0x00000000000000000000000000000000000000b1' as const;
  readonly mode = 'bot';
  private fn: (<K extends EventName>(name: K, p: EventMap[K]) => void) | null = null;
  emit<K extends EventName>(name: K, p: EventMap[K]): void { setTimeout(() => this.fn?.(name, p), 0); }
  onAny(fn: <K extends EventName>(name: K, p: EventMap[K]) => void) { this.fn = fn; return () => { this.fn = null; }; }
  prewarm() { return { jobId: null }; }
  createMatch() {
    this.emit('match.setupSent', { hash: H(1) });
    this.emit('match.created', { matchId: '42', block: 1, hash: H(1) });
    this.emit('deals.secretReady', { vuln2: [1, 3, 6].map(i => ref('vulnerability', i)), mission2: [0, 2, 5, 7].map(i => ref('mission', i)),
      vuln: [2, 0, 5].map(i => ref('vulnerability', i)), mission: [1, 3, 4, 6].map(i => ref('mission', i)), intrigue: [0, 2, 4, 6].map(i => ref('intrigue', i)) });
    return { jobId: 'j1' };
  }
  publish(bad = false) {
    const up = (i: number): CardRef => bad && i === 0 ? { index: 0, id: 'no-such-card' } : ref('upgrade', i);
    this.emit('deals.publicReady', { seed: 777, upgrade3: [0, 1, 2].map(up), upgrade5: [3, 4, 5].map(up), curse: [0, 1, 2].map(i => ref('curse', i)) });
  }
  submitPick() { return { jobId: null }; }
  submitReport() { return { jobId: null }; }
  finalize() { return { jobId: null }; }
  jobs() { return []; }
  retry() { return false; }
  retrySettlement() { return { jobId: null }; }
}

async function settledWithin<T>(p: Promise<T>, ms = 200): Promise<boolean> {
  return Promise.race([p.then(() => true, () => true), new Promise<boolean>(r => setTimeout(() => r(false), ms))]);
}

async function main() {
  // ---------- 1. bot match opens on the secret deal ----------
  {
    const c = new SlowPublicClient();
    const l = new ChainLedger(CFG, { client: async () => c });
    const ev: ChainEvent[] = [];
    l.on(e => ev.push(e));
    l.activate();
    const created = Match.create({ seed: 5, ledger: l, bots: [false, true] });
    check('match opens before the public deal', await settledWithin(created));
    const m = await created;
    check('first draft is private and has a hand', m.category === 'vulnerability' && m.privateHand(1, 'vulnerability').length === 3);
    check('public hands are empty until the public deal', m.pools.upgrade.every(h => h.length === 0) && m.pools.curse.length === 0 && m.pools.seed === 0);
    const pending = l.publicPending();
    check('publicPending() is a promise before the public deal', pending instanceof Promise);
    check('secretReady emitted, publicReady not yet', ev.some(e => e.t === 'deals.secretReady') && !ev.some(e => e.t === 'deals.publicReady'));
    check('setup not done before the public deal', !ev.some(e => e.t === 'job.stage' && e.label === 'setup' && e.stage === 'done'));
    c.publish();
    await pending; await tick();
    check('public hands applied to the same pools object', m.pools.seed === 777 && m.pools.upgrade[0].length === 3 && m.pools.upgrade[1].length === 3 && m.pools.curse.length === 3);
    check('publicPending() is null after the public deal', l.publicPending() === null);
    const order = ev.map(e => e.t === 'job.stage' ? `stage:${e.label}:${e.stage}` : e.t).filter(t => t.startsWith('deals.') || t === 'stage:setup:done');
    check('event order secret → public → setup done', JSON.stringify(order) === JSON.stringify(['deals.secretReady', 'deals.publicReady', 'stage:setup:done']), JSON.stringify(order));
    l.dispose();
  }

  // ---------- 2. public card mismatch ----------
  {
    const c = new SlowPublicClient();
    const l = new ChainLedger(CFG, { client: async () => c });
    const ev: ChainEvent[] = [];
    l.on(e => ev.push(e));
    l.activate();
    await Match.create({ seed: 6, ledger: l, bots: [false, true] });
    const pending = l.publicPending()!;
    c.publish(true);
    await tick(); await tick();
    check('mismatch shows the card failure once', ev.filter(e => e.t === 'chain.fail' && /different cards/.test(e.error)).length === 1);
    check('mismatch never reports the public deal ready', !ev.some(e => e.t === 'deals.publicReady') && !ev.some(e => e.t === 'job.stage' && e.label === 'setup' && e.stage === 'done'));
    check('mismatch keeps the public draft closed', !(await settledWithin(pending, 100)) && l.publicPending() !== null);
    l.dispose();
  }

  // ---------- 2b. the hand of a public draft is unknown until the public deal lands ----------
  {
    const c = new SlowPublicClient();
    const l = new ChainLedger(CFG, { client: async () => c });
    l.activate();
    const m = await Match.create({ seed: 8, ledger: l, bots: [false, true] });
    for (let r = 1; r <= 3; r++) { await m.draft([0, undefined]); await m.recordBattle({ records: [], points: [2, 0] } as never); }
    while (m.phase === 'draft' && m.category !== 'upgrade') await m.draft([0, undefined]);
    const ev = m.events.at(-1) as { t: string; shown?: string[] };
    check('round-4 draft before the public deal records no provisional hand', m.category === 'upgrade' && ev.t === 'draft' && ev.shown!.length === 0 && m.shown().length === 0, JSON.stringify(ev));
    const pick = m.draft([0, undefined]);
    check('Match.draft waits for the public deal', !(await settledWithin(pick, 100)));
    c.publish();
    await pick;
    const draftEv = m.events.find(e => e.t === 'draft' && e.round === 4 && e.category === 'upgrade') as { shown: string[] };
    check('the recorded round-4 hand is the dealt hand', draftEv.shown.length === 4, JSON.stringify(draftEv.shown));
    l.dispose();
  }

  // ---------- 3. rooms keep joint readiness ----------
  {
    const c = new SlowPublicClient();
    const l = new ChainLedger(CFG, { client: async () => c, duel: { client: c, dispose() {} } as never });
    l.activate();
    await tick();
    c.createMatch(); // A room's seats create and join outside the ledger.
    const created = Match.create({ seed: 7, ledger: l, bots: [false, false] });
    check('duel waits for the public deal', !(await settledWithin(created, 100)) && l.log.some(x => x.e.t === 'match.created'));
    check('duel: no secretReady before the public deal', !l.log.some(x => x.e.t === 'deals.secretReady'));
    c.publish();
    const m = await created;
    check('duel opens with both deals applied', m.pools.seed === 777 && l.publicPending() === null);
    l.dispose();
  }
  {
    const c = new SlowPublicClient();
    const l = new ChainLedger(CFG, { client: async () => c, duel: { client: c, dispose() {} } as never });
    l.activate();
    await tick();
    c.createMatch();
    const created = Match.create({ seed: 9, ledger: l, bots: [false, false] });
    c.publish(true);
    const outcome = await Promise.race([created.then(() => 'opened', () => 'rejected'), new Promise(r => setTimeout(() => r('pending'), 200))]);
    check('duel with an unknown public card fails the deal (as before)', outcome === 'rejected', String(outcome));
    l.dispose();
  }

  // ---------- 4. visit prefund ----------
  const ADDR = '0x00000000000000000000000000000000000000b1';
  const SPONSOR = { ...CFG, sponsorUrl: 'https://s.example/gas/', invite: 'inv' };
  const BASE = 1_500_000n, TIP = 500_000n;
  const rpcResult = (method: string, balance: bigint) => method === 'eth_getBalance' ? '0x' + balance.toString(16)
    : method === 'eth_getBlockByNumber' ? { number: '0x10', hash: '0x' + '0'.repeat(64), baseFeePerGas: '0x' + BASE.toString(16), timestamp: '0x1', transactions: [] }
    : method === 'eth_maxPriorityFeePerGas' ? '0x' + TIP.toString(16) : method === 'eth_chainId' ? '0xaa36a7' : null;
  function deps(o: { balance: bigint; saved?: boolean; burnerFails?: boolean; lockTaken?: boolean; cancelAfterRead?: boolean }) {
    let cancelled = false;
    const posts: { url: string; body: unknown }[] = [];
    const rpcs: string[] = [];
    const d: PrefundDeps = {
      savedStart: () => !!o.saved,
      burner: async () => { if (o.burnerFails) throw new Error('storage'); return ADDR; },
      fetch: (async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (String(url).includes('/fund')) { posts.push({ url: String(url), body }); return new Response(JSON.stringify({ status: 'funded' }), { status: 200 }); }
        rpcs.push(body.method);
        if (o.cancelAfterRead) cancelled = true; // PLAY pressed while the title reads the balance
        const result = rpcResult(body.method, o.balance);
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
      }) as typeof fetch,
      locks: { request: async (_n, _o, fn) => fn(o.lockTaken ? null : {}) },
      cancelled: () => cancelled,
    };
    return { d, posts, rpcs };
  }
  // PLAY's own need (sdk.ts funds(), safeStart bot): viem estimateFeesPerGas().maxFeePerGas × 45M, one budget.
  const viemClient = createPublicClient({ chain: sepolia, transport: custom({ request: async ({ method }) => rpcResult(method, 0n) }) });
  const viemMax = (await viemClient.estimateFeesPerGas()).maxFeePerGas!;
  check('title threshold == PLAY threshold (viem max fee)', maxFeePerGas(BASE, TIP) === viemMax, `${maxFeePerGas(BASE, TIP)} vs ${viemMax}`);
  const need = viemMax * PREFUND_MATCH_GAS;
  {
    const t = deps({ balance: 0n });
    const r = await prefund(SPONSOR, t.d);
    check('empty burner: one sponsor POST with address and invite', r === 'requested' && t.posts.length === 1 &&
      t.posts[0].url === 'https://s.example/gas/fund' && JSON.stringify(t.posts[0].body) === JSON.stringify({ address: ADDR, invite: 'inv' }), r);
  }
  {
    const t = deps({ balance: need });
    const r = await prefund(SPONSOR, t.d);
    check('funded burner: no sponsor POST', r === 'funded-already' && t.posts.length === 0, r);
  }
  {
    const t = deps({ balance: need - 1n });
    check('just below one budget: POST', (await prefund(SPONSOR, t.d)) === 'requested' && t.posts.length === 1);
  }
  {
    const t = deps({ balance: 0n, saved: true });
    const r = await prefund(SPONSOR, t.d);
    check('saved start: no RPC, no POST', r === 'skipped' && t.posts.length === 0 && t.rpcs.length === 0, r);
  }
  {
    const t = deps({ balance: 0n, lockTaken: true });
    const r = await prefund(SPONSOR, t.d);
    check('another tab holds the lock: no POST', r === 'skipped' && t.posts.length === 0, r);
  }
  {
    const t = deps({ balance: 0n, burnerFails: true });
    const r = await prefund(SPONSOR, t.d);
    check('storage failure: no POST, no throw', r === 'failed' && t.posts.length === 0, r);
  }
  {
    const t = deps({ balance: 0n, cancelAfterRead: true });
    const r = await prefund(SPONSOR, t.d);
    check('PLAY during the balance read: no POST', r === 'skipped' && t.posts.length === 0 && t.rpcs.length > 0, r);
  }
  {
    const t = deps({ balance: 0n });
    const r = await prefund(CFG, t.d);
    check('no sponsor configured: nothing', r === 'skipped' && t.posts.length === 0 && t.rpcs.length === 0, r);
  }

  // Safari 15 has Web Locks but may lack AbortSignal.timeout. PLAY must still wait for the lock.
  {
    const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const timeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout')!;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const locks = { request: () => held };
    try {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
      Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
      const waiting = settlePrefund();
      check('PLAY waits for landing without AbortSignal.timeout', !(await settledWithin(waiting)));
      release();
      await waiting;
      const t = deps({ balance: 0n });
      check('visit RPC works without AbortSignal.timeout', (await prefund(SPONSOR, t.d)) === 'requested');
      locks.request = () => { throw new Error('lock unavailable'); };
      check('PLAY continues after a synchronous lock error', await settlePrefund() === undefined);
      locks.request = () => Promise.reject(new Error('lock denied'));
      check('PLAY continues after a rejected lock request', await settlePrefund() === undefined);
    } finally {
      Object.defineProperty(AbortSignal, 'timeout', timeout);
      if (nav) Object.defineProperty(globalThis, 'navigator', nav);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  }

  console.log(failed ? `\n${failed} check(s) FAILED` : '\nALL CHECKS PASSED');
  process.exit(failed ? 1 : 0);
}

const keepAlive = setTimeout(() => { console.error('FAIL  test hung'); process.exit(1); }, 10_000);
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => clearTimeout(keepAlive));
