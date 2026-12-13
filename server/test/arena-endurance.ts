// Optional durability exercise, use a temporary DB only.
// node --import tsx test/arena-endurance.ts [seconds to keep exercising the process]
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { STAKES, STARTING_POINTS, type ArenaReceipt } from '../../game/src/economy/types';
import { League, type Verdict } from '../src/league';
import { Economy } from '../src/economy';

const duration = Number(process.argv[2] ?? 0);
assert(Number.isFinite(duration) && duration >= 0);
const dir = mkdtempSync(join(tmpdir(), 'bf-arena-soak-'));
const file = join(dir, 'test.sqlite');
const begin = Date.now();
const step = 45 * 60_000;
let now = Date.UTC(2026, 11, 31, 12), random = 90437, restarts = 0, months = 0, matches = 0;
const next = (n: number) => {
  random = (Math.imul(random,1664525) + 1013904223) >>> 0;
  return Math.floor((random / (2 ** 32)) * n);
};
const results: Record<string, number> = {};
let arena!: Economy;
const create = () => new League(file, () => now, db => arena = new Economy(db));
let league = create();
const players = Array.from({length:32}, (_,i) => league.identify('synthetic-' + i));
const clans = players.slice(0,4).map((id,i) => league.request(id,{op:'create',name:'Team '+i}).me.clanId!);
players.slice(4,24).forEach((id,i) => league.request(id,{op:'join',clanId:clans[i % clans.length]}));
function audit() {
  const balances = players.map(p => arena.view(p));
  const { seasonPool, jackpot } = balances[0];
  assert(balances.every(b => b.reserved === 0 && b.available >= 0));
  assert.equal(balances.reduce((sum,b) => sum + b.available,0) + jackpot + seasonPool, players.length * STARTING_POINTS);
}
function exercise() {
  const a = players[next(players.length)], b = players[next(players.length)];
  const stake = STAKES[next(STAKES.length)];
  const f = league.open([a,b], [stake, next(10) ? stake : 0]);
  if (!(matches % 149)) {
    league.close();
    league = create();
    restarts++;
  }
  const reason = next(20), winner = next(2) as 0|1;
  const v: Verdict = reason === 0 ? {winner:null,reason:'void',rounds:2} :
    reason === 1 ? {winner,reason:'forfeit',rounds:3} : {winner:reason === 2 ? null : winner,reason:'settled',rounds:6};
  const awards = league.finish(f,v);
  const receipt = awards[0].extension as ArenaReceipt | undefined;
  const key = receipt?.result ?? 'free';
  results[key] = (results[key] ?? 0) + 1;
  if (receipt?.bonus) results.hit = (results.hit ?? 0) + 1;
  assert.deepEqual(league.finish(f,{winner:null,reason:'void',rounds:0}),awards);
  matches++;
  const month = new Date(now).getUTCMonth();
  now += step;
  if (month !== new Date(now).getUTCMonth()) {
    league.rollover();
    months++;
    audit();
  }
}
try {
  do {
    for (let i=0; i<40; i++) exercise();
    audit();
    if (duration && matches % 1200 === 0)
      console.log(JSON.stringify({ elapsed:Math.round((Date.now()-begin)/1000),matches,months,restarts,results }));
    if (duration) await pause(4000);
  } while (duration ? Date.now()-begin < duration*1000 : matches < 2400);
  audit();
  assert(results.paid > 0 && results.recovered > 0 && months > 0);
  console.log('PASS',JSON.stringify({elapsed:Math.round((Date.now()-begin)/1000),matches,months,restarts,results}));
} finally {
  league.close();
  rmSync(dir,{recursive:true,force:true});
}
