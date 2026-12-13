// Run from game/ with node --import tsx scripts/arena-balance.ts
// Equal skill, decisive ranked duels only. Each focal wallet plays fresh, funded rivals.
import { DRAW_SIZE, STARTING_POINTS, STAKES, quote } from '../src/economy/types';

const count = 100_000, tiers = STAKES.filter(s => s !== 0);
const pct = (x: number) => (100 * x).toFixed(2) + '%';
const row = (...cells: (string | number)[]) => console.log('| ' + cells.join(' | ') + ' |');
function check(ok: boolean, metric: string) {
  if (!ok) throw new Error('Arena balance check failed for ' + metric);
}
// Repeatable experiment only. The live draw never uses this generator.
const firstSeed = 0x51eecafe;
let seed = firstSeed;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 2 ** 32;
}

check(Object.values(quote(0)).every(n => n === 0), 'free play');
const terms = tiers.map(s => ({ stake: s, ...quote(s), p: quote(s).threshold / DRAW_SIZE }));
for (const { pot, payout, jackpot, season, stake } of terms) {
  check(pot === 2 * stake && payout + jackpot + season === pot, 'pot');
  check(jackpot * 100 === pot && season === 2 * jackpot, 'split');
}
const turnover: (string | number)[][] = [];
function simulate(start: number, buyIns: 0 | 1 | 5, initialSeed = firstSeed) {
  seed = initialSeed; // Same outcomes for each wallet and round across policies, even after stopping.
  const current = new Uint8Array(count).fill(start);
  const wallets = Array<number>(count).fill(STARTING_POINTS);
  const failures: number[] = [];
  let pool = 0, paid = 0, hits = 0, matches = 0, rivalNet = 0, contributions = 0, seasonPool = 0;
  for (let round = 1; round <= 50; round++) {
    for (let i = 0; i < count; i++) {
      const won = random() < 0.5, roll = Math.floor(random() * DRAW_SIZE);
      while (current[i] > 0 && wallets[i] < buyIns * tiers[current[i]]) current[i]--;
      const { stake, jackpot, season, threshold, payout } = terms[current[i]];
      if (wallets[i] < stake) continue;
      matches++;
      pool += jackpot;
      contributions += jackpot;
      seasonPool += season;
      const bonus = roll < threshold ? pool : 0;
      if (bonus) { hits++; paid += bonus; pool = 0; }
      wallets[i] += (won ? payout + bonus : 0) - stake;
      rivalNet += (won ? 0 : payout + bonus) - stake;
    }
    const total = wallets.reduce((sum, w) => sum + w, 0);
    check(total + rivalNet + pool + seasonPool === STARTING_POINTS * count, 'conservation');
    check(paid + pool === contributions, 'jackpot');
    if (![5, 20, 50].includes(round)) continue;
    const below = (n: number) => wallets.filter(w => w < n).length / count;
    failures.push(below(tiers[0]));
    if (buyIns) continue;
    const sorted = wallets.slice().sort((a, b) => a - b);
    row(tiers[start], round, pct(below(tiers[start])), pct(below(tiers[0])), sorted[count / 10], sorted[count / 2], sorted[9 * count / 10]);
  }
  if (!buyIns) {
    const { stake, payout, p } = terms[start];
    check(Math.abs(hits - p * matches) < 6 * Math.sqrt(matches * p * (1 - p)), 'hit rate');
    turnover.push([stake, payout, pct(p), pct(hits / matches), (1 / p).toFixed(1), matches,
      hits, paid, pool, seasonPool]);
  }
  return failures;
}
row('Stake', 'Duels', 'Below tier', 'Below minimum', 'Wallet p10', 'Median', 'p90');
row('---:', '---:', '---:', '---:', '---:', '---:', '---:');
for (const i of tiers.keys()) simulate(i, 0);
console.log();
row('Stake', 'Base payout', 'Hit odds', 'Observed', 'Expected duels per hit', 'Duels', 'Hits', 'Paid bonuses', 'Carry', 'Season');
row(...Array(10).fill('---:'));
for (const t of turnover) row(...t);

console.log();
row('Initial stake', 'Duels', 'Below minimum, late cut', 'Below minimum, early cut', 'Improvement range (pp)');
row(...Array(5).fill('---:'));
for (let i = 1; i < tiers.length; i++) {
  const runs = Array.from({ length: 5 }, (_, k) => ({
    late: simulate(i, 1, firstSeed + k), early: simulate(i, 5, firstSeed + k),
  }));
  [5, 20, 50].forEach((n, j) => {
    const mean = (policy: 'late' | 'early') => runs.reduce((sum, r) => sum + r[policy][j], 0) / runs.length;
    const gain = runs.map(r => 100 * (r.late[j] - r.early[j]));
    row(tiers[i], n, pct(mean('late')), pct(mean('early')), Math.min(...gain).toFixed(2) + '–' + Math.max(...gain).toFixed(2));
  });
}

// Independent, equally likely tiers. At equilibrium E[carry] = E[(1-p)*(carry+jackpot)].
const carry = terms.reduce((a, t) => a + (1 - t.p) * t.jackpot, 0) / terms.reduce((a, t) => a + t.p, 0);
console.log();
row('Mixed stake', 'Bonus per win', 'Expected net per seat', 'Break-even win rate');
row('---:', '---:', '---:', '---:');
for (const t of terms) {
  const bonus = (carry + t.jackpot) * t.p;
  const win = t.payout + bonus;
  row(t.stake, bonus.toFixed(2), (win / 2 - t.stake).toFixed(2), pct(t.stake / win));
}
