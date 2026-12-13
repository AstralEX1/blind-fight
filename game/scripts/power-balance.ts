// Counterfactuals. Play one fixed matchup with and without the chosen power.
// Change exactly one effect between twins. Repeat from both sides to control for map bias.
// node --import tsx scripts/power-balance.ts [pairs per arena] [first seed] [optional card filter]
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { POWER, DEBUFF, STARTERS, practiceStats } from '../src/sim/builds';
import { DT, type Stats } from '../src/sim/constants';
import { WORLDS } from '../src/sim/worlds';
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { makeBattleWorld, battlePoints } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import { LIVE_BATTLE_TIMEOUT_S } from '../src/match-config';
import type { MapData } from '../src/sim/map';

const repeats=Number(process.argv[2]||1), seed0=Number(process.argv[3]||1058);
const only=process.argv[4]?.split(',') ?? [];
const ids=Object.keys({...POWER,...DEBUFF}).filter(k=> !only.length||only.includes(k));
assert.ok(ids.length && repeats>0 && Number.isInteger(repeats));
const maps=WORLDS.flatMap(w=>w.maps);
const tally=()=>({pairs:0,better:0,worse:0,sum:0,raw:0,ties:0});
type Count=ReturnType<typeof tally>;
const values: Record<string,Record<string,Count>>={};
for (const id of ids) values[id]=Object.fromEntries(['all',...STARTERS].map(k=>[k,tally()]));

let bouts=0;
function run(map: MapData, side: number, stats: [Stats,Stats], seed:number){
  const w=makeBattleWorld(map,stats,seed,1+seed%2);
  const a=new Bot(0,seed*2+1,BOT_PRESETS.normal);
  const b=new Bot(1,seed*2+2,BOT_PRESETS.normal);
  for (let i=0;i<LIVE_BATTLE_TIMEOUT_S/DT;i++){
    step(w,[a.think(w,DT),b.think(w,DT)]);
    if(w.players.some(p=>!p.alive))break;
  }
  bouts++;
  const pts=battlePoints(w);
  return pts[0]===pts[1] ? .5 : pts[side];
}
const pct=(num:number)=>+(num*100).toFixed(2);
const mean=(t:Count)=>pct(t.sum/t.pairs);
const started=Date.now();
for(let r=0;r<repeats;r++) {
  for (const [m,map] of maps.entries()) {
    for(const [i,kit] of STARTERS.entries()){
      const seed=seed0+(r*maps.length+m)*4+i;
      const opp=STARTERS[(m+r+i)%4];
      for (const side of [0,1]) {
        const stats: [Stats,Stats]=[practiceStats(opp,[]),practiceStats(opp,[])];
        stats[side]=practiceStats(kit,[]);
        const baseline=run(map,side,stats,seed);
        for(const id of ids) {
          stats[side]=practiceStats(kit,[id]);
          const modified=run(map,side,stats,seed);
          for(const key of [kit,'all']){
            const t=values[id][key];
            t.pairs++; t.better+=+(modified>baseline); t.worse+=+(modified<baseline);
            t.sum+=modified-baseline; t.raw+=modified; t.ties+=+(modified===.5);
          }
        }
      }
    }
    if(m%12===0) console.log('Pass',r+1,'arena',m+1,'of',maps.length,'bouts',bouts,'elapsed',Math.round((Date.now()-started)/1000),'s');
  }
}
const report=Object.fromEntries(ids.map(id=>[id,Object.fromEntries(['all',...STARTERS].map(k=>[k,mean(values[id][k])]))]));
console.table(report);
mkdirSync('test-artifacts/balance',{recursive:true});
writeFileSync('test-artifacts/balance/effects-'+seed0+'.json',JSON.stringify({seed0,repeats,bouts,report,values},null,2));
console.log('PASS',bouts,'bouts. Entries are percentage point changes vs the same arena, gear, bot streams and spawn without a card. Draws count half.');
