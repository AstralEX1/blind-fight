import assert from 'node:assert/strict';
import { CARD_BY_ID } from '../src/sim/carddata';
import type { Match } from '../src/sim/match';
import { BLOCK, GUN, MOVE, baseStats, magazine } from '../src/sim/constants';
import { buildStats } from '../src/sim/upgrades';
import { forecastPick } from '../src/flow/forecast';
import { DEBUFF, POWER, STARTERS, offerPowers, practiceStats } from '../src/sim/builds';
import { dealPools } from '../src/sim/pools';
import { practicePools } from '../src/sim/practice-cards';
import { STARTER_PROFILES } from '../src/sim/starters';
import { practiceFace } from '../src/flow/card-copy';

const model: Pick<Match, 'upgrades'|'curse'> = { upgrades:[[],[]], curse:[null,null] };
const initial=JSON.stringify(model);
let count=0;
let kitPreviews=0;
for (const kit of STARTERS) for (const enemy of STARTERS) {
  const pair = { ...model, starters:[kit,enemy] as const };
  for (const id of [...Object.keys(POWER), ...Object.keys(DEBUFF)]) {
    const value = forecastPick(id, pair);
    assert.ok(value);
    assert.notEqual(value.from,value.to,kit + ' vs ' + enemy + ' ' + id);
    assert.ok(!/undefined|NaN/.test(JSON.stringify(value)));
    assert.equal(value.target,DEBUFF[id]?'Rival':'You');
    const receiver=DEBUFF[id]?enemy:kit;
    const face=practiceFace(id,receiver)!;
    assert.ok(face.rule.length<=60 && face.badge.length<=18, id+' '+receiver+' concise face');
    if(receiver==='fists') {
      assert.doesNotMatch(face.badge,/ammo|reload|shot speed/i);
      if(id==='upg_big_mag'||id==='cur_small_mag') assert.match(face.badge,/max HP/);
    }
    if ((receiver==='sniper'||receiver==='pistol') && id==='upg_boom') assert.match(face.badge,/blast/);
    kitPreviews++;
  }
  if (kit==='fists'||kit==='sword') {
    assert.equal(forecastPick('upg_homing',pair)?.to,'112%');
  }
  if (kit==='fists') {
    assert.equal(forecastPick('upg_big_mag',pair)?.label,'Max HP');
    assert.equal(forecastPick('upg_quick_reload',pair)?.label,'Block cooldown');
  } else {
    assert.equal(forecastPick('upg_big_mag',pair)?.from,String(magazine(kit, practiceStats(kit,[]))));
    assert.equal(forecastPick('upg_quick_reload',pair)?.from,STARTER_PROFILES[kit][0].reload+'s');
  }
  if (enemy==='fists') assert.equal(forecastPick('cur_small_mag',pair)?.label,'Max HP');
}
console.log('PASS', kitPreviews, 'practice forecasts using both real kits');
// The normal Practice entry deals from the fists family without equipping a starter.
function practice(seed: number) {
  return { ...structuredClone(model), starters:null, pools:practicePools(dealPools(seed)) };
}
const solo = practice(7), stacked = practice(15);
assert.ok(offerPowers(7,'fists').includes('upg_haymaker'));
assert.ok(offerPowers(15,'fists').includes('upg_buckshot'));
assert.ok(offerPowers(15,'fists','upg_buckshot').includes('upg_haymaker'));
stacked.upgrades[0].push('upg_buckshot');
for (const [match, from, to] of [[solo,'100%','124%'],[stacked,'112%','138.88%'],[model,'100%','150%']] as const) {
  assert.deepEqual(forecastPick('upg_haymaker',match),{target:'You',label:'Melee damage',from,to});
}
assert.deepEqual(forecastPick('upg_big_mag',solo),{target:'You',label:'Pistol ammo',from:'3',to:'5'});
assert.equal(practiceFace('upg_big_mag')?.badge,'+2 pistol ammo');
assert.deepEqual(forecastPick('cur_small_mag',solo),{target:'Rival',label:'Max HP',from:'110',to:'104'});
solo.upgrades[1].push('upg_huge');
assert.deepEqual(forecastPick('cur_small_mag',solo),{target:'Rival',label:'Max HP',from:'124',to:'118'});
stacked.upgrades[1].push('upg_big_mag');
assert.deepEqual(forecastPick('cur_small_mag',stacked),{target:'Rival',label:'Pistol ammo',from:'5',to:'4'});
assert.deepEqual(forecastPick('cur_small_mag',model),{target:'Rival',label:'Pistol ammo',from:'3',to:'2'});
console.log('PASS unarmed Practice and standard: Haymaker, Triple Shot, Big Mag and Small Mag');
for (const card of Object.values(CARD_BY_ID)) {
  const prediction=forecastPick(card.id,model);
  if(card.category==='curse'||card.category==='upgrade') {
    count++;
    assert.ok(prediction,card.id);
    assert.equal(prediction.target,card.category==='curse'?'Rival':'You');
    assert.notEqual(prediction.from,prediction.to,card.id);
    assert.ok(!/NaN|undefined/.test([prediction.label,prediction.from,prediction.to].join(' ')));
  } else assert.equal(prediction,null);
}
assert.ok(count>0);
assert.equal(JSON.stringify(model),initial);
assert.equal(forecastPick('absent',model),null);
assert.equal(forecastPick('upg_huge',null),null);
const privateFree:typeof model={ upgrades:[['upg_phoenix'],['upg_huge']],curse:['cur_glass_bones',null] };
const old=structuredClone(privateFree);
assert.equal(forecastPick('upg_huge',privateFree)?.from,String(buildStats(['upg_phoenix','cur_glass_bones']).maxHp));
assert.equal(forecastPick('upg_huge',privateFree)?.to,String(buildStats(['upg_phoenix','upg_huge','cur_glass_bones']).maxHp));
assert.equal(forecastPick('cur_glass_bones',privateFree)?.from,String(buildStats(['upg_huge']).maxHp));
assert.equal(forecastPick('cur_glass_bones',privateFree)?.to,String(buildStats(['upg_huge','cur_glass_bones']).maxHp));
assert.deepEqual(privateFree,old);
assert.equal(forecastPick('upg_huge',model)?.from,String(MOVE.hp));
assert.equal(forecastPick('upg_quick_shield',model)?.from,BLOCK.cooldown+'s');
assert.equal(forecastPick('upg_quick_reload',model)?.from,GUN.reload+'s');
assert.equal(forecastPick('cur_small_mag',model)?.from,String(magazine('pistol',baseStats())));
model.curse[0]='cur_sluggish';
model.upgrades[1].push('upg_quick_shield');
assert.equal(forecastPick('upg_sprinter',model)?.from,'70%');
assert.equal(forecastPick('upg_sprinter',model)?.to,'87.5%');
assert.equal(forecastPick('cur_rusty_shield',model)?.to,BLOCK.cooldown+'s');
console.log(`PASS ${count} public card previews, shared stacking order, opposing player, no secret reads or mutations`);
