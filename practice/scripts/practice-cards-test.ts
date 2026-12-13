import assert from 'node:assert/strict';
import { CARD_BY_ID, DRAFT, FACT_BIT, SCORING, dealTable, patternMask } from '../src/sim/carddata';
import { LocalLedger } from '../src/sim/local-ledger';
import { Match } from '../src/sim/match';
import { dealPools } from '../src/sim/pools';
import { packRecord } from '../src/sim/killfacts';
import type { Seat } from '../src/sim/ledger';

const seed = 443;
const local = new LocalLedger(7, 'practice');
const first = await Match.create({seed, ledger:local, bots:[false,false]});
assert.notEqual(first.pools.version, dealPools(seed).version, 'practice must have its own deal');
const { PRACTICE_CARDS, practicePools, tableFor } = await import('../src/sim/practice-cards');
const base = dealPools(seed);
assert.deepEqual(first.pools, practicePools(base));
assert.deepEqual(dealPools(seed), base);
const ids = new Set(PRACTICE_CARDS.map(c => c.id));
assert.equal(ids.size, PRACTICE_CARDS.length);
assert.ok([...ids].every(id => !CARD_BY_ID[id]));
const offered = new Set<string>();
for (let s = 0; s < 2048; s++) {
  const p = dealPools(s), q = practicePools(p);
  assert.deepEqual(practicePools(dealPools(s)), q);
  assert.deepEqual(q.upgrade, p.upgrade); assert.deepEqual(q.curse, p.curse);
  for (const cat of ['mission','vulnerability','intrigue'] as const) {
    const hands = cat === 'mission' ? [q.mission.shown, q.mission2] : cat === 'vulnerability' ? [q.vulnerability, q.vulnerability2] : [q.intrigue];
    assert.equal(new Set(hands.flat()).size, hands.flat().length, `${cat} repeated between epochs`);
    const rows = tableFor(q,cat);
    if (cat === 'intrigue') {
      const ids = q.intrigue.map(i => rows[i].id);
      assert.ok(!ids.includes('int_shutout') || !ids.includes('int_final_blow'), 'Final Blow also pays for every Shutout');
    }
    assert.deepEqual(tableFor(p,cat), dealTable(cat));
    for (const hand of hands) {
      assert.equal(hand.length, DRAFT[cat].shown);
      for (const i of hand) {
        const row = rows[i];
        assert.equal(row.category,cat); offered.add(row.id);
        if (cat === 'intrigue') continue;
        const a = patternMask(row); assert.ok(a);
        for (const j of hand) if (i !== j) assert.notEqual(a & patternMask(rows[j]), a, `${row.id} dominated by ${rows[j].id}`);
      }
    }
  }
}
assert.ok([...ids].every(id => offered.has(id)));
for (const cat of ['mission','vulnerability','intrigue'] as const) {
  const add = PRACTICE_CARDS.filter(c=>c.category===cat);
  assert.ok(add.length >= (cat==='intrigue'?2:4));
  assert.equal(new Set(add.map(c=>c.dealIndex)).size,add.length);
  for (const c of add) assert.equal(tableFor(first.pools,cat)[c.dealIndex!], c);
}
console.log('PASS 2048 seeds: replay, no repeats or mask dominance, all practice cards reachable; canonical deals unchanged');

// Find a real hand with two independently satisfiable masks. No mutation of ledger state.
const word = (killer: Seat, mask: number, selfOut=false) => packRecord({killer,mask,selfOut});
const M = 1 << FACT_BIT.MELEE, V = 1 << FACT_BIT.KILLER_AIR;
async function caseFor(id: string, seat: Seat, final: number[], earlier = false) {
  const other = seat === 0 ? 1 : 0;
  for (let s=0; s<4000; s++) {
    const p = practicePools(dealPools(s));
    const idx = (kind: 'intrigue'|'mission'|'vulnerability', hand: number[], test: (id: string, mask: number) => boolean) => {
      const table = tableFor(p,kind);
      return hand.findIndex(i=>test(table[i].id,patternMask(table[i])));
    };
    const mis = idx('mission',p.mission2,(_,m)=>!!(m&M) && !(m&V));
    const vul = idx('vulnerability',p.vulnerability2,(_,m)=>!!(m&V) && !(m&M));
    const a = idx('intrigue',p.intrigue,key=>key===id);
    const b = idx('intrigue',p.intrigue,key=>key==='int_sabotage');
    if (Math.min(mis,vul,a,b)<0) continue;
    const l = new LocalLedger(641,'practice');
    const actual = await l.deal(dealPools(s)); assert.deepEqual(actual,p);
    for (const [r,k,slot] of [[1,'vulnerability',0],[2,'mission',0],[4,'vulnerability',vul],[5,'mission',mis],[6,'intrigue',a]] as const) {
      await l.lock(seat,k,slot); await l.lock(other,k,k==='intrigue'?b:slot); await l.resolve(k,r);
      if (r===5 && earlier) await l.reportFight(5,[word(seat,M|V)]);
    }
    await l.reportFight(6, final);
    const out = (await l.settle({wins:[3,3],lastRoundWinner:seat})).debug!;
    assert.ok(out.mission[seat] <= SCORING.missionCapSabotaged * SCORING.missionKill);
    assert.equal(out.counted!.missions[seat],Math.min(out.missionKills[seat],SCORING.missionCapSabotaged));
    return out.bonus[seat];
  }
  throw new Error('No usable practice offer');
}
for (const seat of [0,1] as const) {
  const mine = (mask:number,self=false)=>word(seat,mask,self);
  const their = (mask:number,self=false)=>word(seat===0?1:0,mask,self);
  assert.equal(await caseFor('int_double_match',seat,[mine(M|V),mine(M|V)],true),3);
  assert.equal(await caseFor('int_double_match',seat,[mine(M),mine(V)],true),0);
  assert.equal(await caseFor('int_double_match',seat,[mine(M|V,true),their(M|V)]),0);
  assert.equal(await caseFor('int_shutout',seat,[mine(0),their(0,true)]),3);
  assert.equal(await caseFor('int_shutout',seat,[mine(M|V),their(0)]),0);
  assert.equal(await caseFor('int_shutout',seat,[mine(0,true)]),0);
  assert.equal(await caseFor('int_shutout',seat,[],true),0);
}
console.log('PASS both seats: one final bonus, same KO only, no carry, self-outs skipped, zero-fact credit, cap and sabotage');
