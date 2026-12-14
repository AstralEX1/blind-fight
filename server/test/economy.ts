// Run with node --import tsx --test test/economy.ts from server/.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test, { type TestContext } from 'node:test';
import { cleanStake, DRAW_SIZE, quote, STARTING_POINTS, STAKES, type ArenaReceipt } from '../../game/src/economy/types';
import { Economy } from '../src/economy';
import { League, type Verdict, type Fixture } from '../src/league';

const dec = Date.UTC(2026, 11, 31, 23, 59, 59);
const won = { winner: 0, reason: 'settled', rounds: 6 } as const;
const day = 86_400_000;

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'blind-points-'));
  const file = join(dir, 'league.sqlite');
  let time = dec, economy: Economy, roll = DRAW_SIZE - 1, draws = 0;
  function connect() {
    return new League(file, () => time, db => economy = new Economy(db, () => { draws++; return roll; }), { legacyRanking: true });
  }
  let league = connect();
  t.after(() => { league.close(); rmSync(dir, { recursive: true, force: true }); });
  const [a, b, c, d] = ['one','two','three','four'].map(name => league.identify(name));
  return {
    a, b, c, d, get league() { return league; }, get draws() { return draws; },
    advance(ms = day) { time += ms; league.rollover(); },
    reopen() { league.close(); league = connect(); },
    roll(value: number) { roll = value; },
    view: (id: number) => economy.view(id),
    start(ids: [number | null,number | null] = [a,b], choices: [unknown, unknown] = [100,100]) {
      return league.open(ids, choices);
    },
    retryOpen(f: Fixture) { economy.open(f, [200,200], true); },
    finish(f: Fixture, verdict: Verdict = won) {
      return league.finish(f, verdict).map(x => x.extension as ArenaReceipt | undefined);
    },
    checkTotal() {
      const views = [a,b,c,d].map(id => economy.view(id));
      const liquid = views.reduce((sum, v) => sum + v.available + v.reserved, 0);
      assert.equal(liquid + views[0].seasonPool + views[0].jackpot, 4 * STARTING_POINTS);
    },
  };
}

test('strict opt-in, exact splits and uint16 thresholds', () => {
  for (const value of [null, undefined, true, false, -1, 25, 49.99, 256, NaN, Infinity, '100', [100], {}])
    assert.equal(cleanStake(value), 0);
  for (const [i, stake] of STAKES.entries()) {
    const q = quote(stake);
    assert.equal(cleanStake(stake), stake);
    assert.equal(q.payout + q.jackpot + q.season, 2 * stake);
    assert.equal(q.payout * 100, q.pot * 97);
    assert.equal(q.threshold, [0,573,983,1310][i]);
    assert(q.threshold / DRAW_SIZE <= 0.02);
  }
});

test('both stakes lock once; one authoritative receipt survives duplicate verdict, season change and restart', t => {
  const s = setup(t);
  const f = s.start();
  s.retryOpen(f);
  assert.equal(s.view(s.a).reserved, 100);
  assert.equal(s.view(s.b).available, 900);
  s.checkTotal();
  const paid = s.finish(f);
  assert.deepEqual(paid, [
    { result: 'paid', stake: 100, net: 94, balance: 1094, roll: 65535, bonus: 0 },
    { result: 'paid', stake: 100, net: -100, balance: 900, roll: 65535, bonus: 0 },
  ]);
  assert.equal(s.view(s.a).jackpot, 2);
  assert.equal(s.view(s.a).seasonPool, 4);
  assert.equal(s.view(s.a).recent[0].matchId, f.id);
  assert.equal(s.league.profile(s.a).cups, 10);
  assert.deepEqual(s.league.request(s.a,{op:'view'}).extension, s.view(s.a));
  s.checkTotal();
  s.advance(); s.reopen();
  assert.deepEqual(s.finish(f, { ...won, winner: 1 }), paid);
  assert.equal(s.draws, 1);
  assert.equal(s.view(s.a).available, 1096);
  assert.equal(s.view(s.a).seasonPool, 2, 'missing clan awards carry forward');
  s.checkTotal();
});

test('draw is rolled once, threshold is exclusive and a hit sweeps only the jackpot including this duel', t => {
  for (const stake of [50,100,200] as const) {
    const s = setup(t), q = quote(stake);
    s.roll(q.threshold);
    assert.equal(s.finish(s.start(undefined,[stake,stake]))[0]?.bonus, 0);
    s.roll(q.threshold - 1);
    const f = s.start([s.b,s.a],[stake,stake]);
    const awards = s.finish(f, { ...won, winner: 1 });
    assert.equal(awards[1]?.bonus, 2 * q.jackpot);
    assert.equal(awards[1]?.net, q.payout + 2*q.jackpot - stake);
    assert.equal(awards[0]?.net, -stake);
    assert.equal(s.view(s.a).jackpot, 0);
    assert.equal(s.view(s.b).seasonPool, 2 * q.season);
    assert.deepEqual(s.finish(f), awards);
    assert.equal(s.draws, 2);
    s.checkTotal();
  }
});

test('unmatched, friendly, capped and free choices never debit; stake size cannot buy cups', t => {
  const s = setup(t);
  const free = s.start(undefined, [0, 0]);
  assert.deepEqual(s.finish(free), [undefined, undefined]);
  assert.equal(s.finish(s.start(undefined,[50,100]))[0]?.result,'unmatched');
  assert.equal(s.finish(s.start(undefined,['200',200]))[1]?.result,'unmatched');
  assert.equal(s.league.profile(s.a).cups,30);
  assert.equal(s.finish(s.start([s.b,s.a]))[1]?.result,'ineligible');
  assert.equal(s.finish(s.start([s.a,s.a]))[0]?.result,'ineligible');
  assert.deepEqual(s.finish(s.start([s.a,null])),[undefined,undefined]);
  const clanId = s.league.request(s.a,{op:'create',name:'Sun'}).me.clanId!;
  s.league.request(s.c,{op:'join',clanId});
  assert.equal(s.finish(s.start([s.a,s.c]))[0]?.result,'ineligible');
  assert.equal(s.view(s.a).available,1000);
  assert.equal(s.draws,0);
  s.checkTotal();
});

test('a draw, early walkover or void refunds; ranked forfeit loses stake and cannot farm a draw', t => {
  const s = setup(t);
  for (const verdict of [{ ...won, winner: null }, { ...won, reason:'void' }, { ...won, rounds:5 },
    { ...won, reason:'forfeit', rounds:0 }] as const) {
    const f = s.start();
    const receipt = s.finish(f, verdict);
    assert.equal(receipt[0]?.result, 'refund');
    assert.equal(receipt[1]?.balance, 1000);
    assert.deepEqual(s.finish(f), receipt);
    s.checkTotal();
  }
  const paid = s.finish(s.start(), { winner:1, reason:'forfeit', rounds:1 });
  assert.equal(paid[1]?.result, 'forfeit');
  assert.equal(paid[1]?.net,100);
  assert.equal(paid[0]?.net,-100);
  assert.equal(s.view(s.b).seasonPool,0);
  assert.equal(s.draws,0);
  s.checkTotal();
});

test('parallel offer and insufficient balance cannot create debt; no silent reduction to a smaller bet', t => {
  const s = setup(t);
  const first = s.start();
  assert.equal(s.finish(s.start([s.a,s.c]))[0]?.result,'unavailable');
  assert.equal(s.view(s.c).reserved,0);
  s.finish(first,{...won, winner:null});
  for (let i = 0; i < 5; i++) {
    s.advance();
    s.finish(s.start(undefined,[200,200]));
    s.checkTotal();
  }
  assert.equal(s.view(s.b).available,0);
  assert.equal(s.finish(s.start(undefined,[50,50]))[0]?.result,'unavailable');
  assert.equal(s.draws,5);
  s.checkTotal();
});

test('a restart releases an unfinished match exactly once, never minting a late jackpot', t => {
  const s = setup(t);
  const f = s.start();
  s.reopen(); s.reopen();
  assert.equal(s.view(s.a).available,1000);
  assert.equal(s.view(s.b).reserved,0);
  assert.equal(s.view(s.a).recent[0].result,'recovered');
  assert.equal(s.finish(f)[0]?.result,'recovered');
  assert.equal(s.draws,0);
  s.checkTotal();
});

test('failed roll rolls back cups, both credits and effects; the original hold remains retryable', t => {
  const s = setup(t), f = s.start();
  s.roll(65536);
  assert.throws(() => s.finish(f), /Invalid draw/);
  assert.equal(s.league.profile(s.a).cups,0);
  assert.equal(s.view(s.a).reserved,100);
  assert.equal(s.view(s.b).seasonPool,0);
  s.roll(0);
  assert.equal(s.finish(f)[0]?.net,96);
  assert.equal(s.league.profile(s.a).cups,10);
  s.checkTotal();
});

test('monthly split rewards solo and clan winners, includes free wins and excludes a last-minute joiner', t => {
  const s = setup(t);
  const clanId = s.league.request(s.a,{op:'create',name:'Moon'}).me.clanId!;
  s.league.request(s.c,{op:'join',clanId});
  s.finish(s.start([s.a,s.b],[200,200]));
  s.finish(s.start([s.c,s.b],[0,0]));
  s.league.request(s.d,{op:'join',clanId});
  assert.equal(s.view(s.c).seasonPool,8);
  s.advance(1000);
  for (const id of [s.a,s.c]) {
    assert.deepEqual(s.view(id).prizes.map(p => [p.kind,p.amount]), [['clan',2],['player',2]]);
    assert.equal(s.league.profile(id).cups, 0);
  }
  assert.deepEqual(s.view(s.d).prizes,[]);
  assert.equal(s.view(s.a).seasonPool,0);
  assert.equal(s.view(s.a).jackpot,4);
  s.reopen(); s.advance();
  assert.equal(s.view(s.c).available,1004);
  s.checkTotal();
});

test('an empty clan ladder carries every clan point intact across seasons and a restart', t => {
  const s = setup(t);
  const f = s.start();
  s.finish(f);
  s.advance();
  assert.equal(s.view(s.a).fighterPool,0);
  assert.equal(s.view(s.a).clanPool,2);
  s.finish(s.start([s.b,s.a],[0,0]));
  s.advance(32*day);
  s.reopen();
  assert.equal(s.view(s.b).available,900,'free win cannot take reserved clan money');
  assert.equal(s.view(s.b).clanPool,2);
  s.league.request(s.c,{op:'create',name:'Tide'});
  s.finish(s.start([s.c,s.d],[0,0]));
  s.advance(32*day);
  assert.equal(s.view(s.c).available,1002);
  assert.equal(s.view(s.c).clanPool,0);
  assert.equal(s.view(s.c).prizes[0].kind,'clan');
  s.checkTotal();
});
