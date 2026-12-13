// Opportunity smoke, not a balance claim. Both normal bots prefer new practice picks.
// Use actual reports, not forced winners. Recompute scores from choices valid at each KO.
import assert from 'node:assert/strict';
import { Match, ROUNDS } from '../src/sim/match';
import { LocalLedger } from '../src/sim/local-ledger';
import { seededRng } from '../src/sim/pools';
import { patternMask, SCORING } from '../src/sim/carddata';
import { DISPLAY_CARDS, PRACTICE_CARDS, FINALE_POINTS } from '../src/sim/practice-cards';
import { rng, Bot, BOT_PRESETS } from '../src/sim/bot';
import { DT } from '../src/sim/constants';
import { LIVE_BATTLE_TIMEOUT_S } from '../src/match-config';
import { nextWorld, pickMap, subSeed, type WorldDef } from '../src/sim/worlds';
import { makeBattleWorld, battlePoints } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import type { MapData } from '../src/sim/map';

const featured = new Map(Object.entries({ Bookends:'shotgun', Footprints:'chainsaw', 'Trapdoor Derby':'swordShield', 'High Five':'hammer', Turnstile:'uzi' }));
const visits = new Map<string, number>();
const stats = new Map(PRACTICE_CARDS.map(c => [c.id, {held:0, hit:0}]));
const matches = 128;
let battles = 0, draws = 0, credited = 0, selfOuts = 0;
for (let seed=1; seed<=matches; seed++) {
  const m = await Match.create({seed, ledger:new LocalLedger(seed * 7919 + 3, 'practice'), bots:[false,false]});
  const choose = seededRng(seed, 97);
  const visited = new Set<string>();
  let current: WorldDef | null = null;
  const mission = [0,0], vuln = [0,0], finalKOs = [0,0], both = [false,false];
  const picks: Record<string,string[]> = {};
  for (let round=1; round<=ROUNDS; round++) {
    assert.equal(m.round, round);
    while (m.phase === 'draft') {
      const shown = m.shown(), fresh = shown.filter(id=>stats.has(id));
      const hand = fresh.length ? fresh : shown;
      const ids = [0,1].map(()=>hand[Math.floor(choose()*hand.length)]);
      if (round !== 3) picks[m.category] = ids;
      await m.draft([shown.indexOf(ids[0]),shown.indexOf(ids[1])]);
    }
    current = nextWorld(current, visited, rng(subSeed(seed,1,round-1)));
    visited.add(current.id);
    let map: MapData | null = null;
    const activated = new Set<string>();
    while (m.phase === 'fight') {
      const n = m.nextBattleNumber;
      assert.ok(n<=24,`match ${seed} did not finish`);
      map = pickMap(current, map, rng(subSeed(seed,2,n)));
      const w = makeBattleWorld(map,[m.statsOf(0),m.statsOf(1)],subSeed(seed,3,n),n);
      const a = new Bot(0,2000+n,BOT_PRESETS.normal), b = new Bot(1,1000+n,BOT_PRESETS.normal);
      let first = false;
      for (let t=0; t<Math.round(LIVE_BATTLE_TIMEOUT_S / DT); t++) {
        step(w,[a.think(w,DT),b.think(w,DT)]);
        if (!first && featured.has(map.name) && w.guns.length) {
          assert.equal(w.guns[0].kind,featured.get(map.name),map.name);
          visits.set(map.name,(visits.get(map.name)??0)+1);
          first = true;
        }
        if (w.players.some(p=>!p.alive)) break;
      }
      battles++;
      const points = battlePoints(w);
      if (!(points[0]+points[1])) draws++;
      for (const k of w.kills) {
        if (k.selfOut) { selfOuts++; assert.equal(k.mask,0); continue; }
        credited++;
        const goal = picks.mission?.[k.killer], weakness = picks.vulnerability?.[k.victim];
        const scored = !!(goal && (k.mask & patternMask(DISPLAY_CARDS[goal])));
        const exposed = !!(weakness && (k.mask & patternMask(DISPLAY_CARDS[weakness])));
        if (scored) { mission[k.killer]++; activated.add(`mission:${k.killer}`); }
        if (exposed) { vuln[k.victim]++; activated.add(`vulnerability:${k.victim}`); }
        if (round===ROUNDS) { finalKOs[k.killer]++; both[k.killer] ||= scored && exposed; }
      }
      await m.recordBattle({records:[...w.kills],points});
    }
    for (const kind of ['mission','vulnerability']) {
      picks[kind]?.forEach((id,s)=>{ const st=stats.get(id)!; st.held++; if (activated.has(`${kind}:${s}`)) st.hit++; });
    }
  }
  assert.equal(m.events.filter(e=>e.t==='draft').length,9);
  assert.ok(!m.events.some(e=>e.t==='hint'), 'no private hint on a match with no viewers');
  const result = (await m.settle()).debug!;
  for (const s of [0,1]) {
    const id = picks.intrigue[s], st=stats.get(id)!;
    st.held++;
    const award = id==='int_double_match' ? both[s] : finalKOs[s] > 0 && !finalKOs[1-s];
    if (award) st.hit++;
    assert.equal(result.bonus[s],award ? FINALE_POINTS : 0);
    assert.equal(result.mission[s],Math.min(mission[s],SCORING.missionCap)*SCORING.missionKill);
    assert.equal(result.hitsOn[s],vuln[s]);
    assert.equal(result.vuln[s],vuln[s] ? -vuln[s]*SCORING.vulnHit : 0);
    assert.equal(result.total[s],m.wins[s]*SCORING.roundWin+result.bonus[s]+result.mission[s]+result.vuln[s]);
  }
}
console.log({matches,battles,draws,credited,selfOuts,visits:Object.fromEntries(visits),roundOpportunities:Object.fromEntries(stats)});
for (const [id,x] of stats) assert.ok(x.hit>0 && x.hit<x.held,`${id} is either unreachable or automatic in this sample`);
assert.deepEqual(new Set(visits.keys()),new Set(featured.keys()));
console.log('PASS both seats, replacement timing, final points, all practice cards and featured drops in normal rotation');
