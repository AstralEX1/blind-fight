// node --import tsx scripts/practice-opportunities.ts [seed offset = 69003] [matches per starter = 16]
// Use a disjoint offset (e.g. 769003) to check tuning against unseen battles.
// Normal bots only. Mask prevalence is not the same as points earned or human win rates.
import assert from 'node:assert/strict';
import { LIVE_BATTLE_TIMEOUT_S } from '../src/match-config';
import { Bot, BOT_PRESETS, rng } from '../src/sim/bot';
import { STARTERS, offerPowers, practiceStats } from '../src/sim/builds';
import { dealTable, patternMask } from '../src/sim/carddata';
import { DT, type Stats } from '../src/sim/constants';
import { battlePoints, makeBattleWorld } from '../src/sim/fight-runner';
import { LocalLedger } from '../src/sim/local-ledger';
import type { MapData } from '../src/sim/map';
import { Match, ROUNDS, type BattleResult } from '../src/sim/match';
import { dealPools, seededRng } from '../src/sim/pools';
import { DISPLAY_CARDS, practicePools, tableFor } from '../src/sim/practice-cards';
import { step } from '../src/sim/world';
import { WORLDS, nextWorld, pickMap, practiceBotSeed, subSeed, type WorldDef } from '../src/sim/worlds';

const offset = Number(process.argv[2] ?? 69003);
const repeats = Number(process.argv[3] ?? 16);
assert.ok(Number.isSafeInteger(offset) && Number.isSafeInteger(repeats) && repeats > 0);
const maps = WORLDS.flatMap(w => w.maps);
const zeros = () => STARTERS.map(() => 0);
const percent = (n: number, d: number) => +(100 * n / Math.max(1, d)).toFixed(1);
const byKit = (f: (k: number) => number) => Object.fromEntries(STARTERS.map((kit, i) => [kit, f(i)]));

function battle(map: MapData, stats: [Stats, Stats], seed: number, n: number, matchSeed?: number): BattleResult {
  const w = makeBattleWorld(map, stats, seed, n);
  const a = new Bot(0, matchSeed===undefined ? seed * 2 + 1 : practiceBotSeed(matchSeed,n,0), BOT_PRESETS.normal);
  const b = new Bot(1, matchSeed===undefined ? seed * 2 + 2 : practiceBotSeed(matchSeed,n,1), BOT_PRESETS.normal);
  for (let i = 0; i < Math.round(LIVE_BATTLE_TIMEOUT_S / DT); i++) {
    step(w, [a.think(w, DT), b.think(w, DT)]);
    if (w.players.some(p => !p.alive)) break;
  }
  return { records: w.kills, points: battlePoints(w) };
}

// Sweep all ordered matchups, including mirrors, on each map. Both sides draw
// from one offer. Stages cover starter only, one power and a full public build.
const goals = Object.values(DISPLAY_CARDS)
  .filter(c => c.category === 'mission' || c.category === 'vulnerability')
  .map(c => ({ id: c.id, mission: c.category === 'mission', mask: patternMask(c), hits: zeros() }));
const credited = zeros(), conceded = zeros(), wins = zeros(), losses = zeros(), drawn = zeros();
const curses = dealTable('curse');
let battles = 0, selfOuts = 0;
for (let stage = 0; stage < 3; stage++) for (const [mi, map] of maps.entries()) {
  for (const [a, kit] of STARTERS.entries()) for (const [b, rival] of STARTERS.entries()) {
    const seed = offset + battles++;
    const r = seededRng(seed, 185);
    const pick = <T>(arr: T[]) => arr[Math.floor(r() * arr.length)];
    const builds: [string[], string[]] = [[], []];
    if (stage > 0) {
      const first = offerPowers(seed, kit);
      for (const build of builds) build.push(pick(first));
      if (stage === 2) {
        const second = offerPowers(seed, kit, builds[0][0]);
        const debuffs = dealPools(seed).curse;
        for (const build of builds) build.push(pick(second), curses[pick(debuffs)].id);
      }
    }
    const fight = battle(map, [practiceStats(kit, builds[0]), practiceStats(rival, builds[1])], seed, mi + stage + 1);
    const seats = [a, b];
    const [x, y] = fight.points;
    if (x === y) { drawn[a]++; drawn[b]++; }
    else { wins[x > y ? a : b]++; losses[x > y ? b : a]++; }
    for (const ko of fight.records) {
      if (ko.selfOut) { selfOuts++; continue; }
      const attacker = seats[ko.killer], victim = seats[ko.victim];
      credited[attacker]++;
      conceded[victim]++;
      for (const g of goals) if (ko.mask & g.mask) g.hits[g.mission ? attacker : victim]++;
    }
  }
}
console.log({ offset, maps: maps.length, battles, selfOuts });
console.table(STARTERS.map((kit, k) => ({
  kit, wins: wins[k], losses: losses[k], draws: drawn[k], winPct: percent(wins[k], wins[k] + losses[k]),
  credited: credited[k], conceded: conceded[k],
})));
const rate = (g: typeof goals[number], k: number) => g.hits[k] / (g.mission ? credited[k] : conceded[k]);
console.log('Percent of credited KOs matching a mission (attacker kit) or weakness (victim kit), before caps');
console.table(goals.map(g => ({ id: g.id, ...byKit(k => percent(rate(g, k), 1)) })));
assert.ok([...credited, ...conceded].every(n => n > 0));

// Independent hand sample. Report uniform-pick opportunities and the worst
// second-best choice so that one lucky offer cannot hide a lack of alternatives.
for (const kind of ['mission','vulnerability'] as const) {
  const mission = kind === 'mission';
  const random = zeros(), weakest = zeros().map(() => mission ? 1 : 0);
  let count = 0;
  for (let i = 0; i < 1024; i++) {
    const p = practicePools(dealPools(offset + 10000 + i));
    const rows = tableFor(p, kind);
    for (const ids of mission ? [p.mission.shown, p.mission2] : [p.vulnerability, p.vulnerability2]) {
      count++;
      const hand = ids.map(j => goals.find(g => g.id === rows[j].id)!);
      for (const k of STARTERS.keys()) {
        const chances = hand.map(g => rate(g, k)).sort((x, y) => mission ? y - x : x - y);
        random[k] += chances.reduce((sum, x) => sum + x, 0) / chances.length;
        weakest[k] = mission ? Math.min(weakest[k], chances[1]) : Math.max(weakest[k], chances[1]);
      }
    }
  }
  console.log({ kind, hands: count, randomPickPct: byKit(k => percent(random[k], count)),
    worstSecondOptionPct: byKit(k => percent(weakest[k], 1)) });
}

// Follow the real six-round bot match, which also tests the bot's own private
// selection, shared mission cap, re-draft timing and final score modifiers.
const results = [];
for (const [k, kit] of STARTERS.entries()) {
  let scored = 0, lost = 0, matchesWon = 0, flips = 0, missions = 0, penalties = 0;
  for (let i = 0; i < repeats; i++) {
    const seed = offset + 20000 + i * STARTERS.length + k;
    const m = await Match.create({seed, bots: [false, true], ledger: new LocalLedger((seed * 7919 + 3) >>> 0, 'practice')});
    m.chooseStarter(kit);
    const random = seededRng(seed, 186), visited = new Set<string>();
    let current: WorldDef | null = null;
    for (let r = 1; r <= ROUNDS; r++) {
      while (m.phase === 'draft') await m.draft([Math.floor(random() * m.shown().length), undefined]);
      current = nextWorld(current, visited, rng(subSeed(seed, 1, r - 1)));
      visited.add(current.id);
      let map: MapData | null = null;
      while (m.phase === 'fight') {
        const n = m.nextBattleNumber;
        assert.ok(n <= 36, `practice match did not finish, seed ${seed}`);
        map = pickMap(current, map, rng(subSeed(seed, 2, n)));
        await m.recordBattle(battle(map, [m.statsOf(0), m.statsOf(1)], subSeed(seed, 3, n), n, seed));
      }
    }
    const {winner, debug: d} = await m.settle();
    assert.ok(d && d.vuln.every(n => n <= 0));
    scored += d.mission[0];
    lost -= d.vuln[0];
    missions += d.missionKills[0];
    penalties += d.hitsOn[0];
    matchesWon += Number(winner === 0);
    const margin = d.total[0] - d.total[1] - d.vuln[0] + d.vuln[1];
    const without = margin || m.wins[0] - m.wins[1] || (m.roundWinners[ROUNDS - 1] === 0 ? 1 : -1);
    flips += Number((without > 0) !== (winner === 0));
  }
  const avg = (n: number) => +(n / repeats).toFixed(2);
  results.push({kit, matches: repeats, matchesWon, missionKOs: avg(missions), missionPoints: avg(scored),
    weaknessKOs: avg(penalties), lossPoints: avg(lost), flips});
}
console.log('Random picks vs bot policy. Per-match means and winner flips when removing only the weakness row');
console.table(results);
