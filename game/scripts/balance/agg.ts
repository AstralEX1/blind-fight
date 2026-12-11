// Aggregates match results into the draft-v1 section 5.2 metrics, with 95% intervals and threshold flags.
import { OBJECTIVES } from '../../src/sim/killfacts';
import { buildPickCounts } from '../../src/sim/draft';
import { BUILD_IDS, MatchCfg, MatchResult, REWARD_IDS } from './match';
import { Mean, Prop, meanCI, percentile, wilson } from './stats';

/** Modelled draft wall time per round (draft-v1 section 1.2, pacing P1 median). */
export const DRAFT_SECONDS = 28;

export const THRESH = {
  dominantPick: 0.8,
  deadPick: 0.05,
  winDelta: 0.1,
  xrayLo: 0.58,
  xrayHi: 0.70,
  herdCollision: 0.6,
  objLo: 0.1,
  objHi: 0.4,
  rewardMatchWin: 0.7,
  comebackMin: 0.2,
  timeouts: 0.05,
  fightLo: 4,
  fightHi: 25,
  judgeP90: 300,
  minOffers: 30,
};

interface CardAcc { offered: number; picked: number; got: number; held: number; heldWon: number; fights: number; fired: number }
interface ObjAcc { offered: number; chosen: number; got: number; completed: number }
const newCard = (): CardAcc => ({ offered: 0, picked: 0, got: 0, held: 0, heldWon: 0, fights: 0, fired: 0 });
const newObj = (): ObjAcc => ({ offered: 0, chosen: 0, got: 0, completed: 0 });

export class Agg {
  matches = 0;
  winsA = 0;
  cards: Record<string, CardAcc> = {};
  objs: Record<number, ObjAcc> = {};
  buildDrafts = 0; buildColl = 0;
  objDrafts = 0; objColl = 0;
  anyDrafts = 0; anyColl = 0;
  r1Won = 0; r1WonMatch = 0;
  objCarried = 0; objDone = 0;
  nextAfterMet = 0; nextAfterMetWon = 0;
  nextAfterNot = 0; nextAfterNotWon = 0;
  firstReward = 0; firstRewardWon = 0;
  rewardRounds = 0; rewardRoundsWon = 0;
  fights = 0; timeouts = 0; draws = 0;
  roundsPerMatch: number[] = [];
  roundSeconds: number[] = [];
  roundKills: number[] = [];
  matchFightSeconds: number[] = [];
  matchModelSeconds: number[] = [];
  aWonRoundsAsFirstSeatless = 0;

  constructor(private cfg: MatchCfg) {
    for (const id of [...BUILD_IDS, ...REWARD_IDS]) this.cards[id] = newCard();
    for (const o of OBJECTIVES) this.objs[o.id] = newObj();
  }

  add(m: MatchResult): void {
    this.matches++;
    if (m.winner === 0) this.winsA++;
    this.roundsPerMatch.push(m.rounds.length);
    this.matchFightSeconds.push(m.fightSeconds);
    this.matchModelSeconds.push(m.fightSeconds + DRAFT_SECONDS * m.rounds.length);
    // snowball: round 1 winner and the match
    const r1 = m.rounds[0].winner;
    this.r1Won++;
    if (m.winner === r1) this.r1WonMatch++;
    let rewardSeen = false;
    m.rounds.forEach((r, idx) => {
      this.roundSeconds.push(r.seconds);
      this.roundKills.push(r.kills[0] + r.kills[1]);
      this.fights += r.fights;
      this.timeouts += r.timeouts;
      this.draws += r.draws;
      // collisions: a draft row counts when both players picked a card there
      const k = buildPickCounts(this.cfg, r.loser);
      if (k[0] > 0 && k[1] > 0) { this.buildDrafts++; if (r.buildCollision) this.buildColl++; }
      this.objDrafts++; if (r.objCollision) this.objColl++;
      this.anyDrafts++; if (r.buildCollision || r.objCollision) this.anyColl++;
      for (const p of [0, 1] as const) {
        // offers and picks
        if (k[p] > 0) {
          for (const id of r.views[p]) this.cards[id].offered++;
          if (r.firstBuild[p]) this.cards[r.firstBuild[p] as string].picked++;
          for (const id of r.grantedBuild[p]) this.cards[id].got++;
        }
        for (const id of r.offer.obj) this.objs[id].offered++;
        const fo = r.firstObj[p];
        if (fo !== null) this.objs[fo].chosen++;
        const got = r.obj[p];
        if (got !== null) {
          this.objs[got].got++;
          this.objCarried++;
          if (r.fulfilled[p]) { this.objs[got].completed++; this.objDone++; }
        }
        if (r.pending[p]) for (const id of r.offer.reward) this.cards[id].offered++;
        const pr = r.pickedReward[p];
        if (pr) this.cards[pr].picked++;
        const rw = r.reward[p];
        if (rw) this.cards[rw].got++;
        // held cards: win rate and visibility
        const won = r.winner === p;
        for (const id of new Set(r.active[p])) {
          const c = this.cards[id];
          c.held++;
          if (won) c.heldWon++;
          c.fights += r.fights;
          c.fired += r.firedFights[p][id] ?? 0;
        }
        if (rw) { this.rewardRounds++; if (won) this.rewardRoundsWon++; }
        // snowball (next round given objective met this round)
        const next = m.rounds[idx + 1];
        if (next) {
          if (r.fulfilled[p]) { this.nextAfterMet++; if (next.winner === p) this.nextAfterMetWon++; }
          else if (r.obj[p] !== null) { this.nextAfterNot++; if (next.winner === p) this.nextAfterNotWon++; }
        }
      }
      if (!rewardSeen && (r.reward[0] || r.reward[1])) {
        rewardSeen = true;
        if (!!r.reward[0] !== !!r.reward[1]) {
          const holder = r.reward[0] ? 0 : 1;
          this.firstReward++;
          if (m.winner === holder) this.firstRewardWon++;
        }
      }
    });
  }

  report(): Report {
    const flags: string[] = [];
    const cards: Report['cards'] = {};
    for (const id of [...BUILD_IDS, ...REWARD_IDS]) {
      const a = this.cards[id];
      const isReward = REWARD_IDS.includes(id);
      const pick = wilson(a.picked, a.offered);
      const win = wilson(a.heldWon, a.held);
      const vis = wilson(a.fired, a.fights);
      cards[id] = { kind: isReward ? 'reward' : 'build', offered: a.offered, picked: a.picked, got: a.got, pick, win, visibility: vis };
      if (a.offered >= THRESH.minOffers) {
        if (!isReward && pick.p > THRESH.dominantPick) flags.push(`card ${id}: DOMINANT pick rate ${(100 * pick.p).toFixed(1)}%`);
        if (!isReward && pick.p < THRESH.deadPick) flags.push(`card ${id}: DEAD pick rate ${(100 * pick.p).toFixed(1)}%`);
      } else if (!isReward) flags.push(`card ${id}: offered only ${a.offered} times (pick rate not judged)`);
      if (a.held >= THRESH.minOffers && Math.abs(win.p - 0.5) > THRESH.winDelta) flags.push(`${isReward ? 'reward' : 'card'} ${id}: round win rate ${(100 * win.p).toFixed(1)}% when held (delta ${((win.p - 0.5) * 100).toFixed(1)} pts, ${win.lo > 0.5 || win.hi < 0.5 ? 'CI excludes 50%' : 'CI includes 50%'})`);
    }
    const objectives: Report['objectives'] = {};
    for (const o of OBJECTIVES) {
      const a = this.objs[o.id];
      const completion = wilson(a.completed, a.got);
      objectives[o.id] = { name: o.name, offered: a.offered, chosen: a.chosen, got: a.got, completion, pick: wilson(a.chosen, a.offered) };
      if (a.got >= THRESH.minOffers && (completion.p < THRESH.objLo || completion.p > THRESH.objHi)) flags.push(`objective ${o.id} ${o.name}: completion ${(100 * completion.p).toFixed(1)}% outside 10-40%`);
    }
    const collision = { build: wilson(this.buildColl, this.buildDrafts), obj: wilson(this.objColl, this.objDrafts), any: wilson(this.anyColl, this.anyDrafts) };
    if (this.cfg.policies.every((p) => p === 'greedy' || p === 'greedy-objective') && collision.build.p > THRESH.herdCollision) flags.push(`herding: build collision ${(100 * collision.build.p).toFixed(1)}% > 60% (greedy)`);
    const winA = wilson(this.winsA, this.matches);
    const isX = (p: string) => p.startsWith('xray');
    const xray = this.cfg.policies.some(isX);
    const xraySide = isX(this.cfg.policies[0]) ? 0 : 1;
    const xrayWin = xray ? (xraySide === 0 ? winA : wilson(this.matches - this.winsA, this.matches)) : null;
    if (xrayWin) {
      const other = this.cfg.policies[xraySide === 0 ? 1 : 0];
      flags.push(`x-ray vs ${other}: x-ray match win rate ${(100 * xrayWin.p).toFixed(1)}% [${(100 * xrayWin.lo).toFixed(1)}, ${(100 * xrayWin.hi).toFixed(1)}] -> ${xrayWin.p < THRESH.xrayLo ? 'BELOW 58%' : xrayWin.p > THRESH.xrayHi ? 'ABOVE 70%' : 'inside 58-70%'}`);
    }
    const snow = {
      winMatchGivenWonR1: wilson(this.r1WonMatch, this.r1Won),
      comeback: wilson(this.r1Won - this.r1WonMatch, this.r1Won),
      nextRoundWinGivenObjMet: wilson(this.nextAfterMetWon, this.nextAfterMet),
      nextRoundWinGivenObjNotMet: wilson(this.nextAfterNotWon, this.nextAfterNot),
      winMatchGivenFirstReward: wilson(this.firstRewardWon, this.firstReward),
      roundWinWithReward: wilson(this.rewardRoundsWon, this.rewardRounds),
    };
    if (snow.winMatchGivenFirstReward.n >= THRESH.minOffers && snow.winMatchGivenFirstReward.p > THRESH.rewardMatchWin) flags.push(`snowball: P(win match | first reward) ${(100 * snow.winMatchGivenFirstReward.p).toFixed(1)}% > 70%`);
    if (snow.comeback.p < THRESH.comebackMin) flags.push(`comeback: P(win match | lost round 1) ${(100 * snow.comeback.p).toFixed(1)}% < 20%`);
    const timeoutRate = wilson(this.timeouts, this.fights);
    if (timeoutRate.p >= THRESH.timeouts) flags.push(`fight timeouts ${(100 * timeoutRate.p).toFixed(1)}% >= 5%`);
    const fightMean = this.roundSeconds.length ? this.roundSeconds.reduce((a, b) => a + b, 0) / this.fights : NaN;
    if (fightMean < THRESH.fightLo || fightMean > THRESH.fightHi) flags.push(`mean fight time ${fightMean.toFixed(1)} s outside 4-25 s`);
    const model = { mean: meanCI(this.matchModelSeconds), p90: percentile(this.matchModelSeconds, 0.9) };
    if (this.cfg.firstTo === 2 && model.p90 > THRESH.judgeP90) flags.push(`modelled judge-mode time p90 ${model.p90.toFixed(0)} s > 300 s`);
    return {
      matches: this.matches,
      winA,
      xrayWin,
      cards,
      objectives,
      collision,
      completion: wilson(this.objDone, this.objCarried),
      snow,
      rounds: {
        perMatch: meanCI(this.roundsPerMatch),
        seconds: meanCI(this.roundSeconds),
        killsPerRound: meanCI(this.roundKills),
        fightSecondsMean: fightMean,
      },
      match: { fightSeconds: meanCI(this.matchFightSeconds), modelSeconds: model.mean, modelP90: model.p90 },
      fights: { n: this.fights, timeouts: timeoutRate, draws: wilson(this.draws, this.fights) },
      flags,
    };
  }
}

export interface Report {
  matches: number;
  winA: Prop;
  xrayWin: Prop | null;
  cards: Record<string, { kind: 'build' | 'reward'; offered: number; picked: number; got: number; pick: Prop; win: Prop; visibility: Prop }>;
  objectives: Record<number, { name: string; offered: number; chosen: number; got: number; completion: Prop; pick: Prop }>;
  collision: { build: Prop; obj: Prop; any: Prop };
  completion: Prop;
  snow: Record<string, Prop>;
  rounds: { perMatch: Mean; seconds: Mean; killsPerRound: Mean; fightSecondsMean: number };
  match: { fightSeconds: Mean; modelSeconds: Mean; modelP90: number };
  fights: { n: number; timeouts: Prop; draws: Prop };
  flags: string[];
}
