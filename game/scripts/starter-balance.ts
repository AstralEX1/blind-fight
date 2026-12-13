// Headless normal bots on every arena. A tuning diagnostic, not an estimate of human win rates.
// node --import tsx scripts/starter-balance.ts [seed pairs per map = 1] [first seed = 517]
import assert from 'node:assert/strict';
import { WORLDS } from '../src/sim/worlds';
import { makeBattleWorld, battlePoints } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import { baseStats, DT } from '../src/sim/constants';
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { LIVE_BATTLE_TIMEOUT_S } from '../src/match-config';
import type { StarterId } from '../src/sim/starters';

const kits: StarterId[] = ['fists', 'sword', 'pistol', 'sniper'];
const repeats = Number(process.argv[2] || 1);
const offset = Number(process.argv[3] || 517);
assert.ok(Number.isInteger(repeats) && repeats >= 1 && Number.isSafeInteger(offset));
const maps = WORLDS.flatMap(w => w.maps);
const tally = () => ({wins:0, losses:0, draws:0, bolts:0, loans:0, first:0, firstWon:0, selfOuts:0});
const stats = kits.map(tally);
const times: number[] = [];
let timeouts = 0, anyBolt = 0, anyLoan = 0, double = 0, selfOuts = 0, late = 0;
const pct = (n: number, d: number) => (100 * n / Math.max(d, 1)).toFixed(1) + '%';
const pairs: Record<string, string> = {};
for (let i = 0; i < kits.length; i++) for (let j = i + 1; j < kits.length; j++) {
  let wins = 0, losses = 0;
  for (const [mi, map] of maps.entries()) for (let r = 0; r < repeats; r++) for (let side = 0; side < 2; side++) {
    // Swap only the kits. Spawn side, map, drop seed and bot streams stay paired.
    const seats = side ? [j,i] : [i,j];
    const seed = offset + r * maps.length + mi;
    const w = makeBattleWorld(map, [
      {...baseStats(),starter:kits[seats[0]]}, {...baseStats(),starter:kits[seats[1]]},
    ],seed,1+(seed%2));
    const bots = [new Bot(0,seed*2+1,BOT_PRESETS.normal), new Bot(1,seed*2+2,BOT_PRESETS.normal)];
    let first = -1, loans = 0;
    for (let t = 0; t < Math.round(LIVE_BATTLE_TIMEOUT_S / DT); t++) {
      const ev = step(w, [bots[0].think(w,DT), bots[1].think(w,DT)]);
      for (const e of ev) {
        if (e.t === 'boost') {
          stats[seats[e.p]].bolts++;
          if (first < 0) first = e.p;
        }
        if (e.t === 'pickup') {
          stats[seats[e.p]].loans++;
          loans++;
        }
      }
      if (!w.players[0].alive || !w.players[1].alive) break;
    }
    const points = battlePoints(w);
    const winner = points[0] === points[1] ? -1 : points[0] > points[1] ? 0 : 1;
    if (winner >= 0) {
      stats[seats[winner]].wins++;
      stats[seats[1-winner]].losses++;
      if (seats[winner] === i) wins++;
      else losses++;
    } else {
      stats[i].draws++;
      stats[j].draws++;
      double += +(points[0] === 1);
    }
    if (first >= 0) {
      anyBolt++;
      stats[seats[first]].first++;
      stats[seats[first]].firstWon += +(winner === first);
    }
    for (const ko of w.kills) if (ko.selfOut) {
      stats[seats[ko.victim]].selfOuts++;
      selfOuts++;
    }
    times.push(w.time);
    anyLoan += +(loans > 0);
    late += +(w.time > 9);
    timeouts += +(w.time >= LIVE_BATTLE_TIMEOUT_S - DT / 2);
  }
  pairs[kits[i] + ' vs ' + kits[j]] = wins + '–' + losses + ' (' + pct(wins, wins + losses) + ')';
}
times.sort((a,b)=>a-b);
const percentile = (q: number) => Number(times[Math.floor(times.length*q)].toFixed(2));
const summary = Object.fromEntries(stats.map((s,i) => [kits[i], {
  win:pct(s.wins,s.wins+s.losses), ...s, firstWin:pct(s.firstWon,s.first),
}]));
console.log({offset, repeats, maps:maps.length, battles:times.length, pairs, summary, seconds:[percentile(.1),percentile(.5),percentile(.9)],
  anyBolt:pct(anyBolt,times.length), anyLoan:pct(anyLoan,times.length), late:pct(late,times.length), timeouts, double, selfOuts});
assert.equal(times.length, maps.length * repeats * 12);
assert.ok(stats.every(s=>s.wins > 0 && s.losses > 0 && s.bolts > 0 && s.loans > 0));
