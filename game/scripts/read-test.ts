import assert from 'node:assert/strict';
import type { HintRow } from '../src/flow/model';
import { deduceRead, missionFit, weaknessOffers } from '../src/flow/read';
import { FACT_BIT, dealTable, patternMask } from '../src/sim/carddata';
import { KILL_WIRE, packRecord, type KillRecord } from '../src/sim/killfacts';
import { LocalLedger } from '../src/sim/local-ledger';
import { dealPools } from '../src/sim/pools';
import { DISPLAY_CARDS, practicePools, tableFor } from '../src/sim/practice-cards';

const ko = (mask: number, killer: 0 | 1 = 0, selfOut = false): KillRecord => ({
  tick: 1, killer, victim: killer ? 0 : 1, selfOut, mask, cause: 'gun',
});
const row = (round: number, recs: KillRecord[], bits: boolean[]): HintRow =>
  ({ round, state: 'ready', kills: bits.length, bits, since: 0, recs });
const near = 1 << FACT_BIT.CLOSE, air = 1 << FACT_BIT.VICTIM_AIR, world = 1 << FACT_BIT.WORLD;
const jaw = 'vul_glass_jaw', wings = 'vul_clipped_wings', vertigo = 'vul_vertigo';
const cards = [jaw, wings, vertigo];
const yes = row(1, [ko(near)], [true]);
const no = row(2, [ko(near)], [false]);
const unknown = { candidates: cards, tested: 0, confirmed: 0, commonMask: 0, possibleMask: 0 };

// Same aggregate as a sparse, asynchronous HUD map. Later reads can arrive first.
const ambiguous = deduceRead(cards, [row(1, [ko(near | air)], [true])], 2);
assert.deepEqual(ambiguous, { ...unknown, tested: 1, confirmed: 1, possibleMask: near | air | world });
assert.equal(missionFit(ambiguous, 'mis_skeet'), 'some');
assert.equal(missionFit(ambiguous, 'mis_dive_bomb'), 'none');
const mixed = row(1, [ko(near, 1), ko(0, 0, true), ko(0), ko(air | near)], [false, true]);
const narrowed = deduceRead(cards, new Map([[2, no], [1, mixed]]).values(), 3);
assert.deepEqual(narrowed, {
  candidates: [wings, vertigo], tested: 2, confirmed: 1, commonMask: air, possibleMask: air | world,
});
assert.equal(missionFit(narrowed, 'mis_skeet'), 'all');
assert.equal(missionFit(narrowed, 'mis_ring_out'), 'some');
assert.equal(missionFit(narrowed, 'mis_brawler'), 'none');
assert.equal(missionFit(narrowed, wings), 'none');
assert.equal(missionFit(narrowed, 'missing'), 'none');
assert.deepEqual(deduceRead(cards, [mixed, no], 3), narrowed);
const alternatives = deduceRead([jaw, 'vul_brittle', wings], [row(1, [ko(air)], [false])], 2);
assert.equal(missionFit(alternatives, 'mis_brawler'), 'some', 'two different routes are not one sure route');
assert.deepEqual(deduceRead(cards, [yes], 2).candidates, [jaw]);
assert.deepEqual(deduceRead(cards, [yes], 1), unknown);
assert.deepEqual(deduceRead(cards, [yes, no], 2).candidates, [jaw], 'current round not yet over');
assert.deepEqual(deduceRead(cards, [yes, no], 4), unknown, 'weakness replaced');
const fresh = row(4, [ko(world)], [true]);
assert.deepEqual(deduceRead(cards, [fresh, yes], 5).candidates, [vertigo]);
assert.deepEqual(deduceRead(cards, [no, fresh], 6).candidates, [vertigo]);
assert.deepEqual(deduceRead(cards, [yes, no], 3), unknown, 'contradiction must not manufacture a certainty');
assert.deepEqual(deduceRead(cards, [row(1, [ko(0), ko(near, 1), ko(0, 0, true)], [false])], 2), unknown);
assert.equal(missionFit(unknown, 'mis_skeet'), 'none');
for (const state of ['unavailable', 'pending', 'none'] as const) {
  assert.deepEqual(deduceRead(cards, [{...yes, state}], 2), unknown);
}
for (const corrupt of [
  { ...yes, bits: [] }, { ...yes, kills: 2 }, { ...yes, bits: [undefined] }, { ...yes, bits: [1] },
  { ...yes, bits: null }, { ...yes, recs: [] }, { ...yes, recs: [null] }, { ...yes, recs: [ko(near, 1)] },
  { ...yes, recs: [{...ko(near), victim: 0}] }, { ...yes, recs: [ko(near, 0, true)] },
  row(1, [ko(0)], [true]), row(1, [ko(near | 1024)], [true]), row(1, [ko(-1)], [true]),
  row(1, [ko(near + 0.5)], [true]), row(1, Array(5).fill(ko(near)), Array(5).fill(true)),
] as HintRow[]) {
  assert.deepEqual(deduceRead(cards, [corrupt], 2), unknown);
}
assert.deepEqual(deduceRead(cards, [yes, yes], 2), unknown);
assert.deepEqual(deduceRead(cards, [yes, ...Array(6).fill({ ...no, state: 'pending' })], 3), unknown);
for (const invalid of [[], [jaw], [jaw, wings, jaw], [jaw, wings, 'mis_brawler'], [jaw, wings, 'bad']]) {
  assert.deepEqual(deduceRead(invalid, [yes], 2), { ...unknown, candidates: [] });
}

const canonical = dealPools(23), practice = practicePools(canonical);
for (const pools of [canonical, practice]) {
  for (const round of [1, 2, 3, 4, 5, 6]) {
    const hand = round < 4 ? pools.vulnerability : pools.vulnerability2;
    const ids = hand.map(i => tableFor(pools, 'vulnerability')[i].id);
    assert.deepEqual(weaknessOffers(pools, round), ids);
    assert.deepEqual(deduceRead(ids, [], round).candidates, ids);
  }
  for (const round of [-1, 0, 1.5, 7, NaN]) {
    assert.deepEqual(weaknessOffers(pools, round), []);
    assert.deepEqual(deduceRead(cards, [yes], round).candidates, []);
  }
  assert.deepEqual(weaknessOffers({...pools, vulnerability: [0,1,999]}, 2), []);
}
const solo = deduceRead([jaw, wings, 'vul_counter'], [row(4, [ko(1 << FACT_BIT.KILLER_AIR)], [true])], 5);
assert.deepEqual(solo.candidates, ['vul_counter']);
assert.equal(missionFit(solo, 'mis_bouncer'), 'all');

// Feed the live local ledger's output through the same compact KO-bit ordering as FlowModel.
for (const deck of ['standard', 'practice'] as const) {
  for (const slot of [0, 1, 2]) {
    const ledger = new LocalLedger(23, deck);
    const pools = (await ledger.deal(canonical)) || canonical;
    const hand = weaknessOffers(pools, 2);
    await ledger.lock(0, 'vulnerability', 0);
    await ledger.lock(1, 'vulnerability', slot);
    await ledger.resolve('vulnerability', 1);
    const trigger = patternMask(DISPLAY_CARDS[hand[slot]]);
    const recs = [ko(0), ko(near, 1), ko(0, 0, true), ko(trigger)];
    await ledger.reportFight(1, recs.map(packRecord));
    const bits = (await ledger.hintsOf(0, 1)).filter(h => h.role === 'killer').map(h => h.vulnHit!);
    assert.deepEqual(bits, [false, true]);
    const read = deduceRead(hand, [row(1, recs, bits)], 2);
    assert.ok(read.candidates.includes(hand[slot]));
    assert.equal(read.tested, 1);
    assert.equal(read.confirmed, 1);
  }
}

// Every canonical three-card hand, every true slot, every possible fact combination.
// The oracle evaluates the original named fact list, independently of mask intersection.
const deck = dealTable('vulnerability');
let cases = 0;
for (let a = 0; a < deck.length; a++) for (let b = a + 1; b < deck.length; b++) {
  for (let c = b + 1; c < deck.length; c++) {
    const offered = [deck[a].id, deck[b].id, deck[c].id];
    for (let flags = 0; flags <= KILL_WIRE.facts; flags++) {
      const matches = offered.map(id => DISPLAY_CARDS[id].pattern!.anyOf.some(fact => flags & (1 << FACT_BIT[fact])));
      for (const hit of matches) {
        const read = deduceRead(offered, [row(1, [ko(flags)], [hit])], 2);
        assert.deepEqual(read.candidates, offered.filter((_, i) => matches[i] === hit));
        const masks = read.candidates.map(id => patternMask(DISPLAY_CARDS[id]));
        assert.equal(read.commonMask, flags ? masks.reduce((x, y) => x & y) : 0);
        assert.equal(read.possibleMask, flags ? masks.reduce((x, y) => x | y) : 0);
        cases++;
      }
    }
  }
}
assert.equal(cases, 172032);
console.log('PASS private reads: 172032 hand/slot/fact combinations, mixed records, replacement, delayed and invalid hints, local deck');
