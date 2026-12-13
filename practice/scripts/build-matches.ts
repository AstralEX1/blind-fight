// End-to-end balance check. Real map rotation, normal bots, real local offers and score settlement.
// node --import tsx scripts/build-matches.ts [runs per kit/strategy] [first seed] [strategy list] [paired-kits]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Match, ROUNDS } from '../src/sim/match';
import { LocalLedger } from '../src/sim/local-ledger';
import { seededRng } from '../src/sim/pools';
import { Bot, BOT_PRESETS, rng } from '../src/sim/bot';
import { DT } from '../src/sim/constants';
import { FOCUS, POWER, STARTERS } from '../src/sim/builds';
import { nextWorld, pickMap, practiceBotSeed, subSeed, type WorldDef } from '../src/sim/worlds';
import type { MapData } from '../src/sim/map';
import { battlePoints, makeBattleWorld } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import { LIVE_BATTLE_TIMEOUT_S } from '../src/match-config';

const n=Number(process.argv[2] || 40), start=Number(process.argv[3] || 19862);
const plans=(process.argv[4] || 'random,focus,tank,hybrid').split(',');
assert.ok(n>0&&Number.isSafeInteger(n)&&Number.isSafeInteger(start));
const sharedStart=process.argv[5]==='paired-kits';
assert.ok(plans.length>0&&plans.every(p=>['random','focus','tank','hybrid'].includes(p)));
const count=()=>({matches:0,wins:0,rounds:0,duels:0,fightWins:0,afterPower:0,powerWins:0,score:0,penalty:0,missions:0,bonus:0,upsets:0,drawnRounds:0,charges:0,loans:0,seconds:0});
type Counts=ReturnType<typeof count>;
const rows: Record<string,Counts>={};
const paired: Record<string,{both:number;won:number;lost:number;neither:number}> = {};
let battles=0, matchN=0, timeouts=0, selfOuts=0, deaths=0;
const maps=new Set<string>(), seenPowers=new Set<string>();
const record=(k:string)=>rows[k]??=count();
// When all kits share a seed, those four trials are correlated. Store one
// signed result per strategy per seed so intervals can be estimated by seed.
const bySeed:Record<string, number[]> = Object.fromEntries(plans.map(p=>[p,[]]));
const started=Date.now();
for(let j=0;j<n;j++) {
  for(const [ki,kit] of STARTERS.entries()) {
    const seed=sharedStart?start+j:start+j*4+ki;
    let wonRandom: boolean | undefined;
    // The same secret and bot streams are used across strategies. Only power picks differ.
    for(const plan of plans){
      const m=await Match.create({seed,bots:[false,true],ledger:new LocalLedger((seed*7919+3)>>>0,'practice')});
      m.chooseStarter(kit);
      const track=[record(kit+'/'+plan),record('all/'+plan),record(kit+'/all')];
      const visited=new Set<string>();
      const random=seededRng(seed,107);
      let biome:WorldDef|null=null;
      let duelN = 0;
      for(let round=1;round<=ROUNDS;round++) {
        assert.equal(m.round,round);
        while(m.phase==='draft') {
          const hand=m.shown();
          let slot=Math.floor(random()*hand.length);
          if(m.category==='upgrade'){
            // Focus = two powers of the starter's preferred family. Hybrid = one of each.
            if(plan!=='random') {
              const family=plan==='tank'||(plan==='hybrid'&&round===3)?'Tank':FOCUS[kit];
              slot=hand.findIndex(id=>POWER[id].family===family);
              assert.ok(slot>=0);
            }
            seenPowers.add(hand[slot]);
          }
          await m.draft([slot,undefined]);
        }
        biome=nextWorld(biome,visited,rng(subSeed(seed,1,round-1)));
        visited.add(biome.id);
        let map: MapData|null=null;
        while(m.phase==='fight'){
          const k=m.nextBattleNumber;
          assert.ok(++duelN<=32,'match must terminate at seed '+seed);
          map=pickMap(biome,map,rng(subSeed(seed,2,k)));
          maps.add(map.name);
          const stats=[m.statsOf(0),m.statsOf(1)] as const;
          const w=makeBattleWorld(map,[...stats],subSeed(seed,3,k),k);
          const a=new Bot(0,practiceBotSeed(seed,k,0),BOT_PRESETS.normal), b=new Bot(1,practiceBotSeed(seed,k,1),BOT_PRESETS.normal);
          let charge=false,loan=false;
          for(let i=0;i<LIVE_BATTLE_TIMEOUT_S/DT;i++){
            const ev=step(w,[a.think(w,DT),b.think(w,DT)]);
            for(const e of ev) { charge ||= e.t==='boost'; loan ||= e.t==='pickup'; }
            if(w.players.some(p=>!p.alive))break;
          }
          const points=battlePoints(w);
          timeouts+=+w.players.every(p=>p.alive);
          selfOuts+=w.kills.filter(k=>k.selfOut).length;
          deaths+=w.kills.length;
          battles++;
          for(const t of track){
            t.duels++; t.seconds+=w.time; t.charges+=+charge; t.loans+=+loan;
            t.fightWins+=points[0]===points[1]?.5:points[0];
            if(round>=3){
              t.afterPower++;
              t.powerWins+=points[0]===points[1]?.5:points[0];
            }
          }
          await m.recordBattle({records:[...w.kills],points});
        }
      }
      const result=await m.settle();
      const debug=result.debug!;
      assert.equal(m.roundWinners.length,6);
      assert.equal(m.upgrades[0].length,2);
      assert.ok(debug.vuln.every(x=>x<=0&&!Object.is(x,-0)));
      const score=debug.total;
      for(const seat of [0,1]) assert.equal(score[seat],debug.roundPts[seat]+debug.vuln[seat]+debug.mission[seat]+debug.bonus[seat]);
      assert.ok(score[result.winner]>=score[1-result.winner]);
      if(score[0]===score[1])assert.equal(result.winner,m.wins[0]===m.wins[1]?m.roundWinners.at(-1):m.wins[0]>m.wins[1]?0:1);
      matchN++;
      const group=sharedStart?j:j*STARTERS.length+ki;
      bySeed[plan][group]=(bySeed[plan][group]??0)+Number(result.winner===0);
      if (plan==='random') wonRandom=result.winner===0;
      else if (wonRandom!==undefined) for (const key of [kit+'/'+plan, 'all/'+plan]) {
        const x=paired[key]??={both:0,won:0,lost:0,neither:0};
        if (result.winner===0) { if (wonRandom)x.both++; else x.won++; }
        else { if(wonRandom)x.lost++; else x.neither++; }
      }
      for(const t of track){
        t.matches++;t.wins+=+(result.winner===0);t.rounds+=m.wins[0];
        t.score+=score[0]; t.penalty+=debug.vuln[0]; t.missions+=debug.mission[0];t.bonus+=debug.bonus[0];
        t.upsets+=+(m.wins[result.winner]<3);t.drawnRounds+=+(m.wins[0]===3);
      }
    }
  }
  if(j%Math.max(10,Math.round(n/10))===0)console.log('Completed',matchN,'matches /',battles,'bouts in',Math.round((Date.now()-started)/1000),'s');
}
const pct=(n:number)=>+(100*n).toFixed(1);
const tab=Object.fromEntries(Object.entries(rows).map(([k,t])=>[k,{
  matches:t.matches,match:pct(t.wins/t.matches),beforeUpgrade:pct((t.fightWins-t.powerWins)/(t.duels-t.afterPower)),round:pct(t.rounds/(6*t.matches)),
  fight:pct(t.fightWins/t.duels),afterUpgrade:pct(t.powerWins/t.afterPower),
  avgLoss:+(t.penalty/t.matches).toFixed(2),avgMission:+(t.missions/t.matches).toFixed(2),
  bonus:+(t.bonus/t.matches).toFixed(2),upsets:pct(t.upsets/t.matches),seconds:+(t.seconds/t.duels).toFixed(2)
}]));
const summary={start,n,plans,sharedStart,matchN,battles,timeouts,selfOuts,deaths,maps:maps.size,powers:seenPowers.size};
console.table(tab);
console.log(summary);
mkdirSync('test-artifacts/balance',{recursive:true});
writeFileSync('test-artifacts/balance/matches-'+start+'.json',JSON.stringify({summary,tab,rows,paired,bySeed},null,2));
