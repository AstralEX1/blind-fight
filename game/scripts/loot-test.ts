// Run with node --import tsx --test scripts/loot-test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BattleDrops } from '../src/loot/battles';
import { CATALOG, GEAR, POOL, STARTERS, TIERS, equip, shuffleOutfit, starterLook, wearable } from '../src/loot/catalog';
import { EXTRA, PROTECTED, RULES, earn, emptyInventory, openChests, rollTier, tierChance, unlock } from '../src/loot/rewards';
import { LootStore, decode } from '../src/loot/store';
import { ITEMS, SLOTS, validLook } from '../src/render/alien/cosmetics';
import { seededRng } from '../src/sim/pools';
import { seasonLook } from '../src/league/skin';

const low = () => 0;
const high = () => 1 - Number.EPSILON;

test('every existing cosmetic belongs to one slot, default and season rewards cannot drop', () => {
  assert.equal(CATALOG.length, GEAR.size);
  assert.deepEqual(emptyInventory().owned, ['hat:cap', 'body:scarf']);
  for (const slot of SLOTS) for (const item of ITEMS[slot]) {
    assert.equal(GEAR.has(slot + ':' + item.id), item.id !== 'none');
  }
  assert.equal(POOL.length, 122);
  assert.equal(POOL.filter(i => i.slot === 'finish').length, 12);
  assert.ok(POOL.every(i => !STARTERS.includes(i.key) && i.id !== 'none' && !/solar/i.test(i.name)));
  for (const tier of TIERS) {
    const group = POOL.filter(i => i.rarity === tier);
    assert.ok(group.filter(i => i.slot !== 'finish').length >= 5);
    assert.ok(group.some(i => i.slot === 'finish'));
  }
});

test('saved pre-progression outfit, randomizer and seasonal overlay respect local ownership', () => {
  const old = { ...starterLook('blue'), hat: 'wizard', back: 'dragon', finish: 'aurora', solarCrown: true };
  const filtered = wearable(validLook(old)!, STARTERS);
  assert.equal(filtered.hat, 'none');
  assert.equal(filtered.back, 'none');
  assert.equal(filtered.finish, 'none');
  assert.equal(filtered.solarCrown, undefined);
  assert.equal(filtered.body, 'scarf');
  assert.equal(old.hat, 'wizard');
  for (let n = 0; n < 100; n++) {
    const outfit = shuffleOutfit(STARTERS);
    for (const s of SLOTS) assert.ok(outfit[s] === 'none' || STARTERS.includes(s + ':' + outfit[s]));
  }
  const chosen = equip(filtered, GEAR.get('finish:aurora')!);
  assert.equal(validLook(chosen)?.finish, 'aurora');
  assert.equal(seasonLook(chosen, true).finish, 'aurora');
  assert.equal(validLook({ ...chosen, finish: 'bogus' })!.finish, 'none');
});

test('one scored battle awards once, for either side or double KO, across a rematch', async () => {
  const store = new LootStore(low);
  const drops = new BattleDrops(store);
  const match = {};
  assert.equal(await drops.record(match, 1, [0, 0], false), null);
  assert.equal(await drops.record(match, 2, [0, 1], true), null);
  const grants = await Promise.all([drops.record(match, 3, [0, 1], false), drops.record(match, 3, [0, 1], false)]);
  assert.equal(grants.filter(Boolean).length, 1);
  assert.equal(await drops.record(match, 2, [1, 0], false), null);
  assert.equal((await drops.record(match, 4, [1, 1], false))!.id, 2);
  assert.equal((await drops.record({}, 1, [1, 0], false))!.id, 3);
  assert.equal(store.read().pending.length, 3);
});

test('exact reference weights, extra slots and best-of-two thresholds', () => {
  const totals = [0, 0, 0, 0], extras = [0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) totals[TIERS.indexOf(rollTier(() => (i + 0.5) / 10000))]++;
  for (let i = 0; i < 100; i++) extras[TIERS.indexOf(rollTier(() => (i + 0.5) / 100, true))]++;
  assert.deepEqual(totals, [3144, 4571, 1853, 432]);
  assert.deepEqual(extras, Object.values(EXTRA));
  assert.deepEqual(TIERS.map(t => +(tierChance(t) * 100).toFixed(2)), [9.88, 49.64, 32.03, 8.45]);
  const state = emptyInventory();
  earn(state, low);
  for (const rolls of [[0, .8], [.8, 0]]) assert.equal(earn(state, () => rolls.shift()!).tier, 'epic');
  assert.equal(earn(state, high).tier, 'legendary');
});

test('first battle is a guaranteed wearable set, even if opened later, never offered twice', () => {
  for (let i = 0; i < 1000; i++) {
    const rng = seededRng(i, 99);
    const state = emptyInventory();
    const a = earn(state, rng), b = earn(state, low);
    assert.equal(a.tier, 'legendary');
    assert.equal(b.tier, 'common');
    const first = openChests(state, [a.id, a.id], rng);
    assert.equal(first.count, 1);
    assert.equal(first.shards, 0);
    assert.equal(new Set(first.drops.map(d => d.item.slot)).size, 6);
    assert.deepEqual(first.drops.map(d => d.item.rarity), ['legendary', 'epic', 'rare', 'common', 'common', 'legendary']);
    assert.equal(first.drops.at(-1)?.item.slot, 'finish');
    assert.equal(openChests(state, [a.id], rng).count, 0);
    assert.equal(state.pending.length, 1);
  }
});

test('each tier guarantees its first piece, bonus weapon does not displace clothes', () => {
  for (const tier of TIERS) for (const rng of [low, high]) {
    const state = { ...emptyInventory(), earned: 2, pending: [{ id: 2, tier }] };
    const receipt = openChests(state, [2], rng);
    const expected = RULES[tier].clothes;
    const expectedBonus = rng === low || tier === 'legendary';
    assert.equal(receipt.drops[0].item.rarity, tier);
    assert.equal(receipt.drops.filter(d => d.item.slot !== 'finish').length, expected);
    assert.equal(receipt.drops.length, expected + Number(expectedBonus));
    assert.equal(new Set(receipt.drops.map(d => d.item.key)).size, receipt.drops.length);
    if (expectedBonus) assert.equal(receipt.drops.at(-1)!.item.rarity, tier);
  }
});

test('protection targets missing items in the rolled group then converts repeats exactly once', () => {
  const state = emptyInventory();
  for (let i = 0; i < PROTECTED; i++) earn(state, low);
  const first = openChests(state, [1, 2, 3, 4, 5], low);
  assert.equal(first.shards, 0);
  const more = openChests(state, [6], low);
  assert.equal(more.shards, RULES.common.refund, 'all four common finishes exhausted');
  state.owned = CATALOG.map(i => i.key);
  const before = state.shards;
  const last = openChests(state, state.pending.map(c => c.id), low);
  assert.equal(last.shards, (PROTECTED - 6) * 3 * RULES.common.refund);
  assert.equal(state.shards, before + last.shards);
  assert.equal(state.pending.length, 0);
  assert.equal(openChests(state, [2, 4, 6], low).shards, 0);
});

test('spending buys exactly the requested item without overdrafts or a second charge', () => {
  for (const item of POOL) {
    const state = emptyInventory();
    const price = RULES[item.rarity].price;
    state.shards = price - 1;
    assert.equal(unlock(state, item.key), false);
    assert.equal(state.shards, price - 1);
    state.shards = 2 * price;
    assert.equal(unlock(state, 'invalid'), false);
    assert.equal(unlock(state, item.key), true);
    assert.equal(unlock(state, item.key), false);
    assert.equal(state.shards, price);
    assert.deepEqual(state.owned, [...STARTERS, item.key]);
  }
});

test('malformed data cannot invent a season item or duplicate a pending chest', () => {
  assert.deepEqual(decode('{oops'), emptyInventory());
  assert.deepEqual(decode('null'), emptyInventory());
  const c = { id: 2, tier: 'rare' };
  const state = decode(JSON.stringify({ earned: 3, shards: -1, owned: ['nope', 'hat:cap', 'hat:cap', 'finish:aurora'],
    pending: [c, c, null, { id: 4, tier: 'common' }, { id: 1, tier: 'bogus' }] }));
  assert.deepEqual(state.pending, [c]);
  assert.equal(state.shards, 0);
  assert.deepEqual(state.owned, [...STARTERS, 'finish:aurora']);
});

test('opening out of order keeps a wearable debut and describes the chest actually opened', () => {
  for (let i = 0; i < 500; i++) {
    const rng = seededRng(i, 10);
    const inv = emptyInventory();
    earn(inv, low);
    earn(inv, () => .85);
    earn(inv, low);
    const delayed = openChests(inv, [2], rng);
    assert.equal(delayed.first?.tier, 'epic');
    const debut = openChests(inv, [1], rng);
    assert.equal(new Set(debut.drops.map(d => d.item.slot)).size, 6);
    const stale = openChests(inv, [1, 2, 3], rng);
    assert.equal(stale.first?.id, 3);
    assert.equal(stale.first?.tier, 'common');
    assert.equal(stale.count, 1);
    assert.equal(openChests(inv, [1, 3], rng).first, undefined);
  }
});

test('a private skin survives storage and a repeat is paid once, including the fixed bonus', async () => {
  const { dealSeal, onSecretHit, sealedFinish } = await import('../src/loot/fhe');
  const draw = { legendary: 1, bonus: 0 };
  const fake = { kind: 'simulated' as const, chestDraw: draw, onPrivateHit: () => assert.fail('practice subscribed') };
  assert.equal(dealSeal(fake), undefined);
  onSecretHit(fake, () => assert.fail('practice received a private bonus'))();
  const state = emptyInventory();
  const first = earn(state, low, dealSeal({kind:'chain', chestDraw:draw}));
  const second = earn(state, low, {source:'hit', finish:'taxi'});
  const third = earn(state, low, {source:'hit', finish:'taxi'});
  const saved = decode(JSON.stringify(state));
  assert.equal(sealedFinish(saved.pending[0].seal)?.id, 'aurora');
  assert.equal(saved.pending[1].tier, 'rare');
  assert.equal(openChests(saved, [first.id], low).drops.at(-1)?.fhe, 'deal');
  const offer = openChests(saved, [second.id], high).drops.at(-1)!;
  assert.equal(offer.fhe, 'hit');
  assert.equal(offer.item.id, 'taxi');
  assert.equal(offer.shards, 0);
  assert.equal(openChests(saved, [third.id], high).drops.at(-1)!.shards, RULES.rare.refund);
  assert.equal(openChests(saved, [third.id], high).count, 0);
  assert.equal(sealedFinish({source:'deal', finish:'taxi'}), undefined);
  assert.equal(sealedFinish({source:'hit', finish:'unknown'}), undefined);
});

test('a late first positive hint survives disposal without updating the previous match UI', async () => {
  const { ChainLedger } = await import('../src/chain/chain-ledger');
  const { onSecretHit } = await import('../src/loot/fhe');
  let hint: ((value: {bits: boolean[]}) => void) | undefined;
  const client = {
    chestDraw: { legendary: 0, bonus: 7 },
    onAny: () => () => {},
    on: (name: string, handler: typeof hint) => {
      assert.equal(name, 'hint.ready');
      hint = handler;
      return () => { hint = undefined; };
    },
    prewarm() {}, createMatch() {},
  };
  const ledger = new ChainLedger({address:'0x1'} as never, { client: async () => client as never });
  const earned: string[] = [];
  onSecretHit(ledger, seal => earned.push(seal.finish));
  ledger.activate();
  await Promise.resolve();
  assert.ok(hint);
  hint({bits:[]});
  hint({bits:[false]});
  assert.equal(earned.length, 0);
  ledger.dispose();
  const events = ledger.log.length;
  hint({bits:[true,true]});
  assert.equal(hint, undefined);
  assert.deepEqual(earned, ['aurora']);
  assert.equal(ledger.log.length, events);
});
