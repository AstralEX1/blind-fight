import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Match } from '../src/sim/match';
import { LocalLedger } from '../src/sim/local-ledger';
import { SCORING, patternMask } from '../src/sim/carddata';
import { DISPLAY_CARDS } from '../src/sim/practice-cards';
import type { KillRecord } from '../src/sim/killfacts';
import * as scoring from '../src/flow/score-note';
import * as copy from '../src/flow/card-copy';
import * as draft from '../src/sim/match';

test('private decisions are split between fights and all precede public powers', async () => {
  for (const deck of ['standard','practice'] as const) {
    const m = await Match.create({seed:45,bots:[false,true],ledger:new LocalLedger(123,deck),viewSeats:[0]});
    assert.deepEqual(draft.PRIVATE_BUILD.map(([key])=>key), [2,1,6,4,5]);
    assert.deepEqual(draft.PRIVATE_BUILD.map(([key])=>draft.pickRound(key,deck==='practice')), [1,deck==='practice'?2:1,2,3,4]);
    const plan = new Map(draft.PRIVATE_BUILD.map(([key,kind])=>[key,m.privateHand(key,kind)]));
    const publicRounds:number[]=[];
    for(let round=1;round<=6;round++){
      while(m.phase==='draft') {
        const cat=m.category;
        const key=m.secretSlot;
        if(cat==='upgrade'||cat==='curse') publicRounds.push(round);
        else assert.deepEqual(m.shown(),plan.get(key));
        await m.draft([1,undefined]);
        if(cat!=='upgrade'&&cat!=='curse'&&round!==3) assert.equal((await m.mySecrets(0))[cat],plan.get(key)![1]);
      }
      assert.equal(m.statsOf(0).starter,undefined);
      for(let i=0;i<2;i++) await m.recordBattle({records:[],points:[1,0]});
    }
    assert.deepEqual(publicRounds,[4,5,6]);
    assert.equal(m.phase,'settle');
  }
});

test('a KO only flips an active private card, never a self-out, the shared cap applies across both missions',()=>{
  assert.equal(typeof scoring.cardCues,'function');
  const cards = new Map([[2,'mis_skeet'],[1,'vul_glass_jaw'],[4,'vul_clipped_wings'],[5,'mis_brawler']]);
  const ko = (id:string,killer:0|1=0):KillRecord => ({tick:1,mask:patternMask(DISPLAY_CARDS[id]),killer,victim:killer?0:1,cause:'gun',selfOut:false});
  const hit = ko('mis_skeet'), loss = ko('vul_glass_jaw',1);
  assert.deepEqual(scoring.cardCues(cards,[],1,[hit]),[]);
  assert.deepEqual(scoring.cardCues(cards,[],2,[{...hit,selfOut:true}]),[]);
  const pair = scoring.cardCues(cards,[],2,[hit,loss]);
  assert.deepEqual(pair.map(c=>[c.id,c.points]),[['mis_skeet',2],['vul_glass_jaw',-2]]);
  assert.deepEqual(scoring.cardCues(cards,[],4,[loss]),[]);
  const prior = Array.from({length:SCORING.missionCap},()=>({round:2,r:hit}));
  assert.deepEqual(scoring.cardCues(cards,prior,5,[ko('mis_brawler')]),[]);
  cards.set(6,'int_insurance');
  assert.equal(scoring.cardCues(cards,[],1,[loss])[0].points,0);
});

test('D5 owner-only rows charge my hits and preserve bounty, margin and ties',()=>{
  assert.equal(typeof scoring.ownerScore,'function');
  const a = scoring.ownerScore({total:17,missionPts:2,vulnPts:3,bonus:0,paidHitsOn:2}, 'int_bounty');
  const b = scoring.ownerScore({total:16,missionPts:0,vulnPts:4,bonus:0,paidHitsOn:1}, 'int_insurance');
  assert.equal(a?.vulnPts,-4); assert.equal(b?.vulnPts,-2);
  assert.equal(a?.bonus,1); assert.equal(a!.total,11); assert.equal(b!.total,10);
  for(let x=0;x<=12;x++) for(let y=0;y<=12;y++) {
    const raw = {total:4+2*y,missionPts:0,vulnPts:2*y,bonus:0,paidHitsOn:x};
    assert.equal(scoring.ownerScore(raw,'int_final_blow')!.total,4-2*x);
  }
});
test('every private card has a practical playstyle cue, and weakness copy always describes a loss',()=>{
  assert.equal(typeof copy.playstyle,'function');
  for (const card of Object.values(DISPLAY_CARDS)) {
    if (!['mission','intrigue','vulnerability'].includes(card.category) || card.inDealTable === false) continue;
    assert.ok(copy.playstyle(card.id),card.id);
    if(card.category==='vulnerability') assert.match(copy.revealRule(card,false),/^−2 pts/);
  }
});

test('first practice mission earns points immediately and the second-round weakness cannot apply early', async () => {
  const m = await Match.create({seed:26,bots:[false,true],ledger:new LocalLedger(9,'practice'),viewSeats:[0]});
  const id=m.shown()[0];
  await m.draft([0,undefined]);
  const ko: KillRecord = {tick:1, killer:0,victim:1,cause:'gun',selfOut:false,mask:patternMask(DISPLAY_CARDS[id])};
  const loss: KillRecord = {...ko,killer:1,victim:0,mask:1023};
  const cues=scoring.cardCues(new Map([[2,id],[1,m.privateHand(1,'vulnerability')[0]]]),[],1,[ko,loss],true);
  assert.deepEqual(cues,[{id,points:2,count:1}]);
  await m.recordBattle({points:[1,1],records:[ko,loss]});
  await m.recordBattle({points:[1,0],records:[]});
  for(let r=2;r<=6;r++) {
    while(m.phase==='draft') await m.draft([0,undefined]);
    for(let i=0;i<2;i++) await m.recordBattle({points:[1,0],records:[]});
  }
  const score=(await m.settle()).debug!;
  assert.equal(score.mission[0],2);
  assert.equal(score.hitsOn[0],0);
});
