// Builds the facts table of the rules grid from results/rules-grid/*.json. From game/:
//   npx tsx scripts/balance/rules-grid-table.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'scripts/balance/results/rules-grid';
const Q20 = ['nothing', 'leftover', 'backup', 'loser'];
const Q21 = ['gone', 'loser_wins_ties', 'loser_second_build', 'loser_extra_card', 'loser_only_build'];
const pc = (x: number): string => (100 * x).toFixed(1);
const P = (p: { p: number; lo: number; hi: number }): string => `${pc(p.p)} [${pc(p.lo)}-${pc(p.hi)}]`;
const load = (pre: string, a: string, b: string) => JSON.parse(readFileSync(join(dir, `${pre}-${a}-${b}.json`), 'utf8'));

const head = '| Q20 | Q21 | x-ray beats greedy, match win % | snowball P(win match given won R1) % | comeback (R1 loser wins match) % | build coll. % | obj coll. % | rounds/match | modelled s/match | no new card, % of player-rounds | reward to previous-round winner % | reward holder wins round % |';
const sep = '|' + ' --- |'.repeat(12);
const rows: string[] = [head, sep];
const csv: string[] = ['q20,q21,xray_win,xray_lo,xray_hi,snow,snow_lo,snow_hi,comeback,build_coll,obj_coll,rounds,model_s,no_card,rew_prev_winner,rew_holder_wins'];
for (const q21 of Q21) {
  for (const q20 of Q20) {
    const g = load('gg', q20, q21);
    const x = load('xg', q20, q21);
    const r = g.report;
    const e = g.extra;
    const xw = x.report.xrayWin;
    rows.push(`| ${q20} | ${q21} | ${P(xw)} | ${P(r.snow.winMatchGivenWonR1)} | ${P(r.snow.comeback)} | ${P(r.collision.build)} | ${P(r.collision.obj)} | ${r.rounds.perMatch.mean.toFixed(2)} | ${r.match.modelSeconds.mean.toFixed(0)} | ${P(e.noNewCard)} | ${P(e.rewardToPrevRoundWinner)} | ${P(e.rewardHolderWinsRound)} |`);
    csv.push([q20, q21, xw.p, xw.lo, xw.hi, r.snow.winMatchGivenWonR1.p, r.snow.winMatchGivenWonR1.lo, r.snow.winMatchGivenWonR1.hi, r.snow.comeback.p, r.collision.build.p, r.collision.obj.p, r.rounds.perMatch.mean, r.match.modelSeconds.mean, e.noNewCard.p, e.rewardToPrevRoundWinner.p, e.rewardHolderWinsRound.p].join(','));
  }
}
writeFileSync(join(dir, 'table.md'), rows.join('\n') + '\n');
writeFileSync(join(dir, 'table.csv'), csv.join('\n') + '\n');
console.log(rows.join('\n'));
// second table: no-card split and n/seconds
const r2: string[] = ['| Q20 | Q21 | cards/player-round | no card when round winner % | no card when round loser % | rewards given per match | fight s/match | n (gg) | n (xg) | gg wall s |', '|' + ' --- |'.repeat(10)];
for (const q21 of Q21) for (const q20 of Q20) {
  const g = load('gg', q20, q21);
  const x = load('xg', q20, q21);
  r2.push(`| ${q20} | ${q21} | ${g.extra.cardsPerPlayerRound.toFixed(2)} | ${P(g.extra.noNewCardWhenRoundWinner)} | ${P(g.extra.noNewCardWhenRoundLoser)} | ${(g.extra.rewardsGiven / g.n).toFixed(2)} | ${g.report.match.fightSeconds.mean.toFixed(0)} | ${g.n} | ${x.n} | ${g.seconds.toFixed(0)} |`);
}
writeFileSync(join(dir, 'table2.md'), r2.join('\n') + '\n');
console.log(r2.join('\n'));
