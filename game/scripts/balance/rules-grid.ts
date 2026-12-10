// One cell of the Q20 x Q21 rules grid. From game/:
//   npx tsx scripts/balance/rules-grid.ts --q20 nothing --q21 gone --pa greedy --pb greedy --n 800 --seed 1 --name gg-nothing-gone
// Writes <out>/<name>.json (standard Agg report + extra rule metrics). No card numbers are touched.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Q20, Q21 } from '../../src/sim/draft';
import { Agg } from './agg';
import { MatchCfg, playMatch } from './match';
import { Calib, PolicyName } from './pickers';
import { mix, wilson } from './stats';

const argv = process.argv.slice(2);
const flag = (n: string, d: string): string => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const out = flag('out', 'scripts/balance/results/rules-grid');
mkdirSync(out, { recursive: true });
const calib = JSON.parse(readFileSync(flag('calib', join(out, 'calibration.json')), 'utf8')) as Calib;
const cfg: MatchCfg = {
  name: flag('name', 'cell'), N: 4, M: 3, K: 3,
  q20: flag('q20', 'nothing') as Q20, q21: flag('q21', 'gone') as Q21,
  firstTo: 3, killsPerRound: 2, rewardDuration: 'round',
  policies: [flag('pa', 'greedy') as PolicyName, flag('pb', 'greedy') as PolicyName],
  skills: ['normal', 'normal'], maxFightTime: 60,
};
const n = Number(flag('n', '800'));
const seed = Number(flag('seed', '1'));
const agg = new Agg(cfg);
let playerRounds = 0, noCard = 0, noCardWinner = 0, noCardLoser = 0, winnerRounds = 0, loserRounds = 0;
let rewardGiven = 0, rewardToPrevWinner = 0, rewardToPrevLoser = 0, rewardRounds = 0, rewardRoundWon = 0;
let totalCards = 0;
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  const m = playMatch(cfg, mix(seed, i), calib);
  agg.add(m);
  m.rounds.forEach((r, idx) => {
    for (const p of [0, 1] as const) {
      const got = r.grantedBuild[p].length + (r.reward[p] ? 1 : 0);
      playerRounds++;
      totalCards += got;
      const isWinner = r.winner === p;
      if (isWinner) winnerRounds++; else loserRounds++;
      if (got === 0) { noCard++; if (isWinner) noCardWinner++; else noCardLoser++; }
      if (r.reward[p] && idx > 0) {
        rewardGiven++;
        if (m.rounds[idx - 1].winner === p) rewardToPrevWinner++; else rewardToPrevLoser++;
        rewardRounds++;
        if (isWinner) rewardRoundWon++;
      }
    }
  });
}
const rep = agg.report();
const extra = {
  noNewCard: wilson(noCard, playerRounds),
  noNewCardWhenRoundWinner: wilson(noCardWinner, winnerRounds),
  noNewCardWhenRoundLoser: wilson(noCardLoser, loserRounds),
  cardsPerPlayerRound: totalCards / playerRounds,
  rewardsGiven: rewardGiven,
  rewardToPrevRoundWinner: wilson(rewardToPrevWinner, rewardGiven),
  rewardToPrevRoundLoser: wilson(rewardToPrevLoser, rewardGiven),
  rewardHolderWinsRound: wilson(rewardRoundWon, rewardRounds),
};
writeFileSync(join(out, `${cfg.name}.json`), JSON.stringify({
  config: cfg, n, seed, command: process.argv.join(' '), gitSha: execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim(),
  seconds: (Date.now() - t0) / 1000, report: rep, extra,
}, null, 2));
console.log(`done ${cfg.name} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
