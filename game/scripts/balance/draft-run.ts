// Draft balance runner. From game/:
//   npx tsx scripts/balance/draft-run.ts calibrate --fights 200 --seed 1
//   npx tsx scripts/balance/draft-run.ts match --name default --N 4 --M 3 --q20 nothing --q21 gone --n 400 --seed 1
// Flags (match): --N --M --K --q20 nothing|leftover|backup|loser --q21 gone|loser_wins_ties|loser_second_build|loser_extra_card|loser_only_build
//   --firstTo 3 --kills 2 --reward round|match --pa/--pb random|greedy|xray|greedy-objective|xray-objective|xray-objective-deny --skillA --skillB easy|normal|hard
//   --objStrength 0..1 (objective layer of the *-objective policies, default 1)
//   --maxTime 60 --n 400 --seed 1 --out scripts/balance/results --calib scripts/balance/results/calibration.json
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Difficulty } from '../../src/sim/bot';
import { Q20, Q20_VALUES, Q21, Q21_VALUES } from '../../src/sim/draft';
import { Agg } from './agg';
import { ALL_MAPS, MatchCfg, REWARD_IDS, BUILD_IDS, calibrate, playMatch } from './match';
import { Calib, POLICY_NAMES, PolicyName } from './pickers';
import { mix, pct, propStr } from './stats';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string, def: string): string => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const num = (name: string, def: number): number => Number(flag(name, String(def)));
const oneOf = <T extends string>(name: string, def: T, allowed: readonly T[]): T => {
  const v = flag(name, def) as T;
  if (!allowed.includes(v)) throw new Error(`--${name} must be one of ${allowed.join('|')} (got ${v})`);
  return v;
};

const outDir = flag('out', 'scripts/balance/results');
const calibPath = flag('calib', join(outDir, 'calibration.json'));
mkdirSync(outDir, { recursive: true });

function sha(): string {
  try { return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

if (cmd === 'calibrate') {
  const seed = num('seed', 1);
  const fights = num('fights', 200);
  const maxTime = num('maxTime', 60);
  const t0 = Date.now();
  const c = calibrate(seed, fights, maxTime);
  writeFileSync(calibPath, JSON.stringify({ ...c, gitSha: sha(), maps: ALL_MAPS.length, maxTime }, null, 2));
  console.log(`calibration: ${fights} fights per card vs no card, seed ${seed}, ${ALL_MAPS.length} maps, ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${calibPath}`);
  console.log('card          kind    win rate vs none');
  for (const id of [...BUILD_IDS, ...REWARD_IDS]) console.log(`${id.padEnd(13)} ${(REWARD_IDS.includes(id) ? 'reward' : 'build').padEnd(7)} ${pct(c.card[id])}`);
  console.log('objective per-kill rate: ' + c.objRate.map((r, i) => `${i}:${pct(r)}`).join(' '));
} else if (cmd === 'match') {
  if (!existsSync(calibPath)) throw new Error(`calibration file missing: ${calibPath} (run the calibrate command first)`);
  const calib = JSON.parse(readFileSync(calibPath, 'utf8')) as Calib;
  const cfg: MatchCfg = {
    name: flag('name', 'default'),
    N: num('N', 4),
    M: num('M', 3),
    K: num('K', 3),
    q20: oneOf<Q20>('q20', 'nothing', Q20_VALUES),
    q21: oneOf<Q21>('q21', 'gone', Q21_VALUES),
    firstTo: num('firstTo', 3),
    killsPerRound: num('kills', 2),
    rewardDuration: oneOf('reward', 'round', ['round', 'match'] as const),
    policies: [oneOf<PolicyName>('pa', 'greedy', POLICY_NAMES), oneOf<PolicyName>('pb', 'greedy', POLICY_NAMES)],
    skills: [oneOf<Difficulty>('skillA', 'normal', ['easy', 'normal', 'hard']), oneOf<Difficulty>('skillB', 'normal', ['easy', 'normal', 'hard'])],
    maxFightTime: num('maxTime', 60),
    objStrength: num('objStrength', 1),
  };
  const n = num('n', 400);
  const seed = num('seed', 1);
  const agg = new Agg(cfg);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) agg.add(playMatch(cfg, mix(seed, i), calib));
  const rep = agg.report();
  const secs = (Date.now() - t0) / 1000;
  const full = { config: cfg, n, seed, gitSha: sha(), seconds: secs, calibration: { seed: calib.seed, fightsPerCard: calib.fightsPerCard }, report: rep };
  writeFileSync(join(outDir, `${cfg.name}.json`), JSON.stringify(full, null, 2));

  // CSV: one row per card / objective
  const rows = ['config,id,kind,offered,picked,pick_rate,pick_lo,pick_hi,got,rounds_held,round_win_rate,win_lo,win_hi,visibility'];
  for (const [id, c] of Object.entries(rep.cards)) rows.push([cfg.name, id, c.kind, c.offered, c.picked, c.pick.p, c.pick.lo, c.pick.hi, c.got, c.win.n, c.win.p, c.win.lo, c.win.hi, c.visibility.p].join(','));
  writeFileSync(join(outDir, `${cfg.name}-cards.csv`), rows.join('\n') + '\n');
  const orows = ['config,id,name,offered,chosen,pick_rate,got,completion_rate,completion_lo,completion_hi'];
  for (const [id, o] of Object.entries(rep.objectives)) orows.push([cfg.name, id, o.name, o.offered, o.chosen, o.pick.p, o.got, o.completion.p, o.completion.lo, o.completion.hi].join(','));
  writeFileSync(join(outDir, `${cfg.name}-objectives.csv`), orows.join('\n') + '\n');

  // stdout summary
  console.log(`\n== ${cfg.name}: N=${cfg.N} M=${cfg.M} K=${cfg.K} q20=${cfg.q20} q21=${cfg.q21} firstTo=${cfg.firstTo} kills/round=${cfg.killsPerRound} reward=${cfg.rewardDuration} A=${cfg.policies[0]} B=${cfg.policies[1]} n=${n} seed=${seed} (${secs.toFixed(0)} s, sha ${full.gitSha})`);
  console.log(`A match win rate ${propStr(rep.winA)}`);
  console.log(`collision: build ${propStr(rep.collision.build)} | objective ${propStr(rep.collision.obj)} | any ${propStr(rep.collision.any)}`);
  console.log(`objective completion (given one carried) ${propStr(rep.completion)}`);
  console.log(`rounds/match ${rep.rounds.perMatch.mean.toFixed(2)} +-${(rep.rounds.perMatch.hi - rep.rounds.perMatch.mean).toFixed(2)}; round fight time ${rep.rounds.seconds.mean.toFixed(1)} s; match fight time ${rep.match.fightSeconds.mean.toFixed(0)} s; modelled with 28 s drafts mean ${rep.match.modelSeconds.mean.toFixed(0)} s p90 ${rep.match.modelP90.toFixed(0)} s`);
  console.log(`snowball P(win match | won R1) ${propStr(rep.snow.winMatchGivenWonR1)}; P(win next round | obj met) ${propStr(rep.snow.nextRoundWinGivenObjMet)}; (| obj not met) ${propStr(rep.snow.nextRoundWinGivenObjNotMet)}`);
  console.log(`fights ${rep.fights.n}, timeouts ${propStr(rep.fights.timeouts)}, draws ${propStr(rep.fights.draws)}`);
  console.log('card          pick rate (offered)         round win rate when held        visibility');
  for (const [id, c] of Object.entries(rep.cards)) console.log(`${id.padEnd(13)} ${pct(c.pick.p).padStart(6)} (${String(c.offered).padStart(5)})   ${pct(c.win.p).padStart(6)} [${pct(c.win.lo)}, ${pct(c.win.hi)}] n=${String(c.win.n).padStart(5)}   ${pct(c.visibility.p)}`);
  console.log('flags:');
  for (const f of rep.flags) console.log('  - ' + f);
  if (!rep.flags.length) console.log('  (none)');
} else {
  console.log('usage: draft-run.ts calibrate|match [flags], see the header of this file');
}
