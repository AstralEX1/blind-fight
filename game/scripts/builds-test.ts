// The offline kit is a pre-match choice. It must never become a ninth D5 card or consume a secret slot.
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match';
import { LocalLedger } from '../src/sim/local-ledger';
import { CARD_BY_ID } from '../src/sim/carddata';
import { dealPools } from '../src/sim/pools';
import { baseStats } from '../src/sim/constants';

const create = (seed: number, offline = true) => Match.create({
  seed, bots: [false, true], viewSeats: [0], ledger: new LocalLedger(seed, offline ? 'practice' : 'standard'),
});
const probe = await create(4);
const { BUILD_IDEAS } = await import('../src/flow/build-ideas');
assert.equal(typeof probe.chooseStarter, 'function', 'Practice players need to choose a starter before their first pick');
const { practiceStats, offerPowers, POWER, FOCUS, STARTERS, botStarter } = await import('../src/sim/builds');
const { practiceBotSeed } = await import('../src/sim/worlds');
assert.equal(practiceBotSeed(91,1,1),practiceBotSeed(91,1,1));
assert.notEqual(practiceBotSeed(91,1,1),practiceBotSeed(92,1,1),'A new match needs a new opening.');
assert.notEqual(practiceBotSeed(91,1,1),practiceBotSeed(91,2,1));
assert.notEqual(practiceBotSeed(91,1,1),practiceBotSeed(91,1,0));
// Confirm actual round 4 and 6 hands can produce each illustrated build,
// including the final mission. Never force a card into an otherwise invalid deal.
for (const kit of STARTERS) {
  assert.equal(BUILD_IDEAS[kit].length,2);
  for (const idea of BUILD_IDEAS[kit]) {
    const [first,last] = idea.powers;
    assert.ok(POWER[first] && POWER[last] && first!==last);
    let found=false;
    for(let seed=1;seed<=4096 && !found;seed++) {
      if (!offerPowers(seed,kit).includes(first) || !offerPowers(seed,kit,first).includes(last)) continue;
      const m=await create(seed);
      m.chooseStarter(kit);
      for(let round=1;round<=6;round++) {
        while(m.phase==='draft') {
          const target=m.category==='upgrade' ? (round===4 ? first : last)
            : round===5 && m.category==='mission' ? idea.mission : null;
          const slot=target ? m.shown().indexOf(target) : 0;
          if (slot<0) break;
          await m.draft([slot,undefined]);
        }
        if (m.phase==='draft') break;
        if (round===6) {
          assert.deepEqual(m.upgrades[0],idea.powers);
          found=true;
          break;
        }
        for (let n=0;n<2;n++) await m.recordBattle({records:[],points:[1,0]});
      }
    }
    assert.ok(found,idea.name+' cannot be drafted');
  }
}
console.log('PASS all eight library combinations can be drafted with their suggested mission');
const untouched = await create(4, false);
assert.throws(() => untouched.chooseStarter('fists'));
assert.equal(untouched.starters, null);
assert.deepEqual(untouched.pools, dealPools(4));
assert.deepEqual(untouched.statsOf(0), baseStats());
assert.throws(() => probe.chooseStarter('oops' as never));
const before = structuredClone(probe.pools);
probe.chooseStarter('sniper');
assert.deepEqual(probe.pools, before);
assert.throws(() => probe.chooseStarter('fists'));
assert.deepEqual(probe.starters, ['sniper',botStarter(4)]);
assert.equal(probe.statsOf(0).starter,'sniper');
assert.equal(probe.category,'mission');
const order: string[] = [];
let seen: string[]=[];
for (let i=0;i<6;i++) {
  while (probe.phase === 'draft') {
    const ids=probe.shown(), cat=probe.category;
    order.push(cat);
    assert.deepEqual(ids,probe.shown());
    if (cat==='upgrade') {
      assert.equal(ids.length,4);
      assert.equal(ids.some(id=>seen.includes(id)),false);
      assert.ok(ids.some(id=>POWER[id].family==='Tank'));
      assert.ok(ids.some(id=>POWER[id].family==='Aim'));
      seen.push(...ids);
    }
    const choice = cat==='upgrade' ? ids.findIndex(id=>POWER[id].family==='Tank') : 0;
    await probe.draft([choice,undefined]);
    if(cat==='upgrade') assert.equal(probe.upgrades[0].at(-1),ids[choice]);
  }
  for(let b=0;b<2;b++) await probe.recordBattle({records:[],points:[1,0]});
}
assert.equal(probe.statsOf(0).starter,'sniper');
assert.equal(probe.events.filter(e=>e.t==='draft').length,9);
assert.equal(probe.events.filter(e=>e.t==='draft'&&e.category==='upgrade').length,2);
assert.equal(order.join(','),'mission,vulnerability,vulnerability,vulnerability,upgrade,mission,curse,intrigue,upgrade');
assert.equal((await probe.settle()).winner,0);
console.log('PASS practice-only starter, full match, tank/sniper hybrid and D5 isolation');

const all = new Set<string>();
const plain = baseStats();
for(const kit of STARTERS){
  const variants = new Set<string>();
  for(let seed=0;seed<1000;seed++){
    const first=offerPowers(seed, kit);
    variants.add(first.join(','));
    assert.deepEqual(first,offerPowers(seed,kit));
    assert.equal(new Set([...first,...offerPowers(seed,kit,null)]).size,8,'Fresh hand even on a skipped upgrade');
    for(const id of first) {
      const second=offerPowers(seed,kit,id);
      assert.deepEqual(second,offerPowers(seed,kit,id));
      assert.equal(new Set([...first,...second]).size,8);
      for (const hand of [first,second]) {
        const roles=hand.map(k=>POWER[k].family);
        assert.equal(hand.length,4);
        assert.equal(new Set(roles).size,4);
        assert.ok(roles.includes(FOCUS[kit]));
        assert.ok(roles.includes('Tank'));
        hand.forEach(k=>all.add(k));
      }
      assert.ok(second.some(k=>POWER[k].family===POWER[id].family));
    }
  }
  assert.ok(variants.size>500,'different orders and builds across seeds');
  for(const [id,card] of Object.entries(POWER)){
    if (id==='upg_homing') assert.equal(practiceStats(kit,[id]).meleeReachMul,1.12);
    assert.ok(CARD_BY_ID[id]?.category==='upgrade' && card.badge && card.rule);
    const s=practiceStats(kit,[id]);
    // Even with no ranged pickup on the map, an off-role perk has a usable benefit.
    assert.ok(s.maxHp>plain.maxHp || s.speedMul>1 || s.blockCdMul<1 || s.airJumps>plain.airJumps ||
      s.knockTakenMul<1 || s.knockMul>1 || s.meleeDmgMul*s.damageMul>1 || s.leech || s.revive ||
      (s.meleeReachMul??1)>1 ||
      s.teleport || s.shockR || s.decoyTime || s.blockInvuln, id+' has no cross-kit payoff');
    for (const id2 of Object.keys(POWER)) {
      if(id===id2)continue;
      const s2=practiceStats(kit,[id,id2]);
      assert.equal(s2.starter,kit);
      assert.equal(s2.maxHp,practiceStats(kit,[id2,id]).maxHp,'Same HP regardless of draft order '+id+' '+id2);
      assert.ok(s2.maxHp>=80 && s2.speedMul>=0.85 && s2.blockCdMul>=0.45);
      assert.ok(s2.damageMul*s2.meleeDmgMul>=.999,'no accidental melee penalty '+id+' '+id2);
      for (const v of Object.values(s2)) if(typeof v==='number') assert.ok(Number.isFinite(v));
    }
  }
}
assert.deepEqual([...all].sort(),Object.keys(POWER).sort());
assert.deepEqual(baseStats(),plain);
console.log('PASS 4,000 first hands, 16,000 continuations,',all.size,'powers; all two-card combos checked');
