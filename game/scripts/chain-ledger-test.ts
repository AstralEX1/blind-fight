// Headless test of the chain adapter (src/chain/chain-ledger.ts) over a fake BlindFightClient: the SDK event stream
// of a bot match is played back and a full 6-round Match runs on ChainLedger. It checks the adapter, not Sepolia:
// card-id parity with the contract card table, the pools the chain dealt, pick / report calls and their
// order, hint and outcome mapping, the result breakdown, Etherscan tx collection and the funding-failure + retry path.
// Run: npx tsx scripts/chain-ledger-test.ts   (or: npm run test:chain)
import { ChainLedger, type LedgerClient } from '../src/chain/chain-ledger';
import { chainConfig } from '../src/chain/config';
import { CARDS } from '../src/chain/sdk/cards.gen';
import type { CardRef, EventMap, EventName } from '../src/chain/sdk/sdk';
import { dealTable, type CardCategory } from '../src/sim/carddata';
import { KILL_WIRE } from '../src/sim/killfacts';
import { Match } from '../src/sim/match';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';
import { makeBattleWorld, playBattle } from '../src/sim/fight-runner';
import type { ChainEvent } from '../src/sim/sim-chain-ledger';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const H = (n: number) => (`0x${n.toString(16).padStart(64, '0')}`) as `0x${string}`;
const ref = (cat: CardCategory, i: number): CardRef => ({ index: i, id: dealTable(cat)[i].id });

// ---------- 1. card table parity: the contract's card ids are the game's deal table, in the same order ----------
for (const cat of ['vulnerability', 'mission', 'intrigue', 'upgrade', 'curse'] as CardCategory[]) {
  const chain = CARDS.ids[cat];
  const game = dealTable(cat).map((c) => c.id);
  check(`card ids ${cat}: contract table == game deal table`, JSON.stringify(chain) === JSON.stringify(game), `${chain.length} vs ${game.length}`);
}
check('MAX_KILLS: contract == game KILL_WIRE', CARDS.maxKills === KILL_WIRE.maxKills, `${CARDS.maxKills} vs ${KILL_WIRE.maxKills}`);
check('practice mode under Node: chainConfig() is null without VITE_BLINDFIGHT_ADDRESS', chainConfig('') === null);

// ---------- 2. fake client: the SDK event stream of a bot match ----------
interface FakeOpts { fundingFails?: boolean; outcome?: 0 | 1 | 2 }
class FakeClient implements LedgerClient {
  readonly address = '0x00000000000000000000000000000000000000b1' as const;
  calls: string[] = [];
  reports: { round: number; winner: number; words: number[] }[] = [];
  private fn: (<K extends EventName>(name: K, p: EventMap[K]) => void) | null = null;
  private h = 1;
  private failedSetup = false;
  constructor(private o: FakeOpts = {}) {}
  emit<K extends EventName>(name: K, p: EventMap[K]): void { setTimeout(() => this.fn?.(name, p), 0); }
  onAny(fn: <K extends EventName>(name: K, p: EventMap[K]) => void) { this.fn = fn; return () => { this.fn = null; }; }
  prewarm() { this.calls.push('prewarm'); return { jobId: null }; }
  createMatch() {
    this.calls.push('createMatch');
    if (this.o.fundingFails && !this.failedSetup) {
      this.failedSetup = true;
      this.emit('funding.needed', { address: this.address, balanceWei: '0', needWei: '1000' });
      this.emit('tx.failed', { jobId: 'j1', label: 'createBotMatch', error: 'burner balance 0 wei is below the usable 1000 wei', kind: 'tx' });
      return { jobId: 'j1' };
    }
    this.setup();
    return { jobId: 'j1' };
  }
  private setup(): void {
    this.emit('match.setupSent', { hash: H(this.h++) });
    this.emit('match.created', { matchId: '42', block: 1, hash: H(1) });
    this.emit('deals.secretReady', { vuln2: [1, 3, 6].map(i => ref('vulnerability', i)), mission2: [0, 2, 5, 7].map(i => ref('mission', i)), vuln: [ref('vulnerability', 2), ref('vulnerability', 0), ref('vulnerability', 5)], mission: [1, 3, 4, 6].map((i) => ref('mission', i)), intrigue: [0, 2, 4, 6].map((i) => ref('intrigue', i)) });
    this.emit('deals.publicReady', { seed: 777, upgrade3: [0, 1, 2].map((i) => ref('upgrade', i)), upgrade5: [3, 4, 5].map((i) => ref('upgrade', i)), curse: [0, 1, 2].map((i) => ref('curse', i)) });
    this.emit('botStyle.ready', { style: 'careful', index: 1 });
  }
  retry(id: string) { this.calls.push(`retry ${id}`); if (id === 'j1') { this.setup(); return true; } return false; }
  submitPick(round: 1 | 2 | 4 | 5 | 6, slot: number) {
    this.calls.push(`pick r${round} s${slot}`);
    const cat = round === 1 || round === 4 ? 'vulnerability' : round === 2 || round === 5 ? 'mission' : 'intrigue';
    this.emit('pick.sent', { round, hash: H(this.h++) });
    this.emit('pick.mined', { round, hash: H(this.h - 1), block: 2 });
    const deals: Record<number, number[]> = { 1: [2, 0, 5], 2: [1, 3, 4, 6], 4: [1, 3, 6], 5: [0, 2, 5, 7], 6: [0, 2, 4, 6] };
    this.emit('card.ready', { category: cat, card: ref(cat, deals[round][slot]), round });
    return { jobId: null };
  }
  submitReport(round: number, winner: 0 | 1 | 2, kills: readonly (number | object)[]) {
    const words = kills as number[];
    this.reports.push({ round, winner, words });
    this.emit('report.sent', { round, hash: H(this.h++) });
    this.emit('report.mined', { round, hash: H(this.h - 1), block: 3 });
    const own = words.filter((w) => ((w >> KILL_WIRE.killerShift) & 1) === 0 && (w & KILL_WIRE.selfOut) === 0);
    if (round === 5 && own.length) this.emit('hint.unavailable', { round });
    else this.emit('hint.ready', { round, bits: own.map((_, i) => i % 2 === 0), mask: 0 });
    return { jobId: null };
  }
  finalize() {
    this.calls.push('finalize');
    const outcome = this.o.outcome ?? 1;
    this.emit('final.sent', { hash: H(this.h++) });
    this.emit('final.mined', { hash: H(this.h - 1), block: 4 });
    this.emit('outcome.ready', { outcome, winner: outcome === 0 ? 'draw' : outcome === 1 ? 'me' : 'bot', signatures: 3, verified: false });
    this.emit('settled', { outcome, hash: H(this.h++), verified: true });
    this.emit('breakdown.ready', {
      mine: { total: 30, vulnPts: 4, missionPts: 6, bonus: 2, paidHitsOn: 1 },
      bot: { total: 21, vulnPts: 2, missionPts: 2, bonus: 1, paidHitsOn: 2, cards: { firstVulnerability: ref('vulnerability', 0), firstMission: ref('mission', 3), vulnerability: ref('vulnerability', 1), mission: ref('mission', 0), intrigue: ref('intrigue', 2) } },
    });
    return { jobId: null };
  }
  jobs() { return []; }
  retrySettlement() { this.calls.push('retrySettlement'); return { jobId: null }; }
}

const CFG = { address: '0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0' as const };

async function playOn(ledger: ChainLedger, seed: number): Promise<Match> {
  const m = await Match.create({ seed, ledger, bots: [false, true] });
  let battle = 0;
  while (m.phase !== 'settle') {
    while (m.phase === 'draft') await m.draft([0, undefined]);
    const map = ROUNDS_MAPS[(seed + battle) % ROUNDS_MAPS.length].map;
    const stats: [ReturnType<Match['statsOf']>, ReturnType<Match['statsOf']>] = [m.statsOf(0), m.statsOf(1)];
    const res = playBattle(map, stats, seed * 100 + battle, undefined, m.nextBattleNumber);
    void makeBattleWorld;
    battle++;
    await m.recordBattle(res);
  }
  return m;
}

async function main(): Promise<void> {
  // ---------- 3. a full match on ChainLedger ----------
  const fake = new FakeClient();
  const ledger = new ChainLedger(CFG, { client: async () => fake });
  const evs: ChainEvent[] = [];
  ledger.on((e) => evs.push(e));
  await tick();
  check('no gas request or match on the title', fake.calls.length === 0);
  ledger.activate();
  ledger.activate();
  const m = await playOn(ledger, 7);
  const pools = m.pools;
  check('pools come from the chain deal (IC-1)', pools.seed === 777 && pools.vulnerability.join() === '2,0,5' && pools.mission.shown.join() === '1,3,4,6' && pools.curse.join() === '0,1,2', JSON.stringify({ v: pools.vulnerability, m: pools.mission.shown, c: pools.curse, s: pools.seed }));
  check('setup starts exactly once after Play', fake.calls[0] === 'prewarm' && fake.calls.filter(c => c === 'createMatch').length === 1);
  check('five private picks, no transaction for a public effect', fake.calls.filter(c => c.startsWith('pick')).join() === 'pick r1 s0,pick r2 s0,pick r4 s0,pick r5 s0,pick r6 s0');
  check('direct debuff targets the opponent', m.curse[1] === dealTable('curse')[0].id && !!m.curse[0]);
  check('fresh deals come from the chain', pools.vulnerability2.join() === '1,3,6' && pools.mission2.join() === '0,2,5,7');
  check('six reports, each with the round winner (IC-4)', fake.reports.length === 6 && fake.reports.every((r, i) => r.round === i + 1 && r.winner === m.roundWinners[i]), fake.reports.map((r) => `${r.round}:${r.winner}`).join(' '));
  check(`reports carry at most ${KILL_WIRE.maxKills} kill words`, fake.reports.every((r) => r.words.length <= KILL_WIRE.maxKills), fake.reports.map((r) => r.words.length).join(','));
  const out = await m.settle();
  await tick(); await tick();
  check('finalize sent once after report 6', fake.calls.filter((c) => c === 'finalize').length === 1);
  check('outcome 1 maps to seat 0', out.winner === 0);
  const t = (k: ChainEvent['t']) => evs.filter((e) => e.t === k);
  check('all private picks are round tagged', t('card.ready').map(e => e.t === 'card.ready' && e.round).join() === '1,2,4,5,6');
  check('hints arrive as events, one per reported round', t('hint.ready').length + t('hint.unavailable').length === 6, `${t('hint.ready').length} ready + ${t('hint.unavailable').length} unavailable`);
  const bd = t('breakdown.ready')[0];
  check('breakdown maps SDK rows to the result table', !!bd && bd.t === 'breakdown.ready' && JSON.stringify(bd.lines?.total) === '[30,21]' && JSON.stringify(bd.lines?.roundPts) === '[18,16]' && bd.lines?.missionKills === undefined && JSON.stringify(bd.lines?.mission) === '[6,2]', bd && bd.t === 'breakdown.ready' ? JSON.stringify(bd.lines) : 'none');
  check('settled event closes the match (verified)', t('settled').length === 1);
  check('no receipt inferred from match, pick or settlement state', ledger.matchId === '42' && !ledger.txs.length);
  const detail = { operation: 'discloseBreakdown', hash: H(50) } as const;
  fake.emit('tx.progress', { ...detail, status: 'submitted' });
  fake.emit('tx.progress', { ...detail, status: 'unknown' });
  fake.emit('tx.progress', { ...detail, status: 'confirmed', block: 201 });
  fake.emit('tx.progress', { ...detail, status: 'submitted' });
  fake.emit('tx.progress', { ...detail, status: 'unknown' });
  fake.emit('tx.progress', { ...detail, hash: H(0), status: 'submitted' });
  await tick();
  check('late receipt updates one row and never downgrades confirmation', ledger.txs.length === 1 && ledger.txs[0].hash === H(50) && ledger.txs[0].status === 'confirmed' && ledger.txs[0].block === 201);
  check('receipt changes cannot reopen the match', !t('chain.fail').length && t('settled').length === 1);
  ledger.dispose();

  // ---------- 4. draw ----------
  const fd = new FakeClient({ outcome: 0 });
  const ld = new ChainLedger(CFG, { client: async () => fd });
  const devs: ChainEvent[] = [];
  ld.on((e) => devs.push(e));
  ld.activate();
  const md = await playOn(ld, 11);
  await md.settle();
  const o = devs.find((e) => e.t === 'outcome.ready');
  check('outcome 0 is a draw (never shown as a winner)', !!o && o.t === 'outcome.ready' && o.draw === true);
  ld.dispose();

  // A decrypt from R1 can land after R4. It must not replace the current card.
  const fl = new FakeClient({});
  const ll = new ChainLedger(CFG, { client: async () => fl });
  ll.activate();
  await ll.deal({} as never);
  await ll.lock(0, 'vulnerability', 0, 1);
  await ll.lock(0, 'vulnerability', 0, 4);
  fl.emit('card.ready', { category: 'vulnerability', card: ref('vulnerability', 2), round: 1 });
  await tick();
  check('a stale first-epoch answer cannot replace the new card', (await ll.secretsOf(0)).vulnerability === ref('vulnerability', 1).id);
  ll.dispose();

  // The SDK stops waiting for public deals after a deadline. A spinner alone cannot restart it.
  const slow = new FakeClient();
  const pending = new ChainLedger(CFG, { client: async () => slow });
  pending.activate();
  await pending.deal({} as never);
  slow.emit('settle.pending', { reason: 'public deals not published yet' });
  await tick();
  check('settlement timeout gives the player a working Retry', pending.log.some(l => l.e.t === 'chain.fail') && pending.retry() && slow.calls.includes('retrySettlement'));
  check('recovery never creates another match', slow.calls.filter(s => s === 'createMatch').length === 1 && !pending.retry());
  slow.emit('settled', { outcome: 1, hash: H(90), verified: true });
  slow.emit('tx.failed', { jobId: 'j91', label: 'discloseBreakdown', kind: 'tx', error: 'optional disclosure unavailable' });
  await tick();
  check('optional score rows cannot block a verified result', pending.log.at(-1)?.e.t !== 'chain.fail' && pending.log.some(l => l.e.t === 'breakdown.unavailable'));
  pending.dispose();

  // ---------- 6. funding failure: the failure screen, then Retry ----------
  const ff = new FakeClient({ fundingFails: true });
  const lf = new ChainLedger(CFG, { client: async () => ff });
  const fev: ChainEvent[] = [];
  lf.on((e) => fev.push(e));
  lf.activate();
  await tick(); await tick(); await tick();
  const fails = fev.filter((e) => e.t === 'chain.fail');
  check('no gas: exactly one chain.fail with reason funding', fails.length === 1 && fails[0].t === 'chain.fail' && fails[0].reason === 'funding', JSON.stringify(fails));
  check('Retry re-runs the failed setup job', lf.retry() === true && ff.calls.includes('retry j1'));
  const dealt = await Promise.race([lf.deal({} as never).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 500))]);
  check('after Retry the deal arrives and chain.ok clears the screen', dealt && fev.some((e) => e.t === 'chain.ok'));
  lf.dispose();

  console.log(failed ? `\n${failed} check(s) FAILED` : '\nALL CHECKS PASSED');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
