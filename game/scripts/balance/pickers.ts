// Bot pick policies for the draft. A policy returns RANKED indices into the offer the player sees.
// random: uniform. greedy: highest calibrated card value / easiest objective. xray: sees the opponent's sealed picks
// (= the world without FHE) and chooses the best response under the active Q20/Q21 rules.
import { DraftCfg, Offer, Picks, buildPickCounts, effectiveQ20, resolveSlot } from '../../src/sim/draft';

/** Measured by `draft-run.ts calibrate`: card value = win rate in a single fight against a fighter with no card. */
export interface Calib {
  seed: number;
  fightsPerCard: number;
  /** card id -> fight win rate vs no card (0.5 = neutral) */
  card: Record<string, number>;
  /** objective id -> share of bot-vs-bot kills that satisfy it */
  objRate: number[];
}

export interface PickCtx {
  me: 0 | 1;
  cfg: DraftCfg;
  round: number;
  offer: Offer;
  /** My own build offer (offer.build plus my private extra card under Q21 'loser_extra_card'). */
  view: string[];
  /** The opponent's build offer (public, except the private extra which only x-ray may know). */
  oppView: string[];
  own: string[];
  opp: string[];
  loser: 0 | 1 | null;
  hasReward: boolean;
  calib: Calib;
  rand: () => number;
  /** Only set for x-ray: the opponent's sealed ranked picks. */
  oppPicks?: Picks;
}

export interface Policy {
  name: PolicyName;
  /** The runner computes the opponent's picks first and passes them in ctx.oppPicks. */
  xray: boolean;
  /** Fight bot plays toward its own objective (bot.ts objective layer); `deny` also plays against the opponent's (x-ray only). */
  play?: { obj: boolean; deny: boolean };
  pick(ctx: PickCtx): Picks;
}

export type PolicyName = 'random' | 'greedy' | 'xray' | 'greedy-objective' | 'xray-objective' | 'xray-objective-deny';
export const POLICY_NAMES: PolicyName[] = ['random', 'greedy', 'xray', 'greedy-objective', 'xray-objective', 'xray-objective-deny'];

const cardValue = (c: Calib, id: string): number => (c.card[id] ?? 0.5) - 0.5;
/** Completion chance of an objective in a round with 2 kills, from the per-kill rate. */
const objValue = (c: Calib, id: number): number => 1 - (1 - (c.objRate[id] ?? 0)) ** 2;

function shuffled(n: number, rand: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const byValueDesc = (n: number, v: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => i).sort((a, b) => v(b) - v(a) || a - b);

function rewardPick(ctx: PickCtx, best: boolean): number {
  if (!ctx.hasReward || ctx.offer.reward.length === 0) return -1;
  if (!best) return Math.floor(ctx.rand() * ctx.offer.reward.length);
  return byValueDesc(ctx.offer.reward.length, (i) => cardValue(ctx.calib, ctx.offer.reward[i]))[0];
}

export const randomPolicy: Policy = {
  name: 'random',
  xray: false,
  pick: (ctx) => ({
    build: shuffled(ctx.view.length, ctx.rand),
    obj: shuffled(ctx.offer.obj.length, ctx.rand),
    reward: rewardPick(ctx, false),
  }),
};

/**
 * Noise added to every value the greedy bot ranks, uniform in +-GREEDY_NOISE (card value is win rate minus 0.5, objective value is
 * completion chance). Without it two greedy bots rank identically, collide on every slot, and Q20 'nothing' leaves both empty
 * (measured: 100% collision, see RESULTS.md). The noise stands for imperfect knowledge of card strength.
 */
export const GREEDY_NOISE = 0.08;

export const greedyPolicy: Policy = {
  name: 'greedy',
  xray: false,
  pick: (ctx) => {
    const nz = () => (ctx.rand() * 2 - 1) * GREEDY_NOISE;
    const bv = ctx.view.map((id) => cardValue(ctx.calib, id) + nz());
    const ovs = ctx.offer.obj.map((id) => objValue(ctx.calib, id) + nz());
    return {
      build: byValueDesc(ctx.view.length, (i) => bv[i]),
      obj: byValueDesc(ctx.offer.obj.length, (i) => ovs[i]),
      reward: rewardPick(ctx, true),
    };
  },
};

/**
 * X-ray: knows the opponent's sealed picks. For each candidate first choice it resolves the slot with the real rules
 * and keeps the one that maximises (value I end with) - (value the opponent ends with). Collisions are therefore
 * avoided when the opponent's card is worth less than my best alternative, and forced (deny) when it is worth more.
 * It does NOT steer the fight bot away from the opponent's objective (not implemented, see RESULTS.md).
 */
export const xrayPolicy: Policy = {
  name: 'xray',
  xray: true,
  pick(ctx) {
    const opp = ctx.oppPicks;
    if (!opp) throw new Error('xray policy needs ctx.oppPicks');
    const q20 = effectiveQ20(ctx.cfg);
    const kBuild = buildPickCounts(ctx.cfg, ctx.loser);
    const me = ctx.me;
    const other = me === 0 ? 1 : 0;

    // ---- build row ----
    const bv = (id: string) => cardValue(ctx.calib, id);
    const oppK = kBuild[other];
    const oppRanked = opp.build.filter((i) => i >= 0 && i < ctx.oppView.length).map((i) => ctx.oppView[i]);
    const oppPicks = oppRanked.slice(0, oppK);
    const oppBackup = q20 === 'backup' ? oppRanked[oppK] : undefined;
    const k = kBuild[me];
    const base = byValueDesc(ctx.view.length, (i) => bv(ctx.view[i]));
    let build = base;
    if (k > 0 && ctx.view.length > 0) {
      let bestScore = -Infinity;
      for (const c of base) {
        const ranked = [c, ...base.filter((x) => x !== c)];
        const mine = ranked.slice(0, k).map((i) => ctx.view[i]);
        const backup = q20 === 'backup' ? ctx.view[ranked[k]] : undefined;
        const samples = q20 === 'leftover' ? 6 : 1;
        let score = 0;
        for (let s = 0; s < samples; s++) {
          const r = me === 0
            ? resolveSlot(mine, oppPicks, backup, oppBackup, ctx.offer.build, q20, ctx.loser, ctx.rand)
            : resolveSlot(oppPicks, mine, oppBackup, backup, ctx.offer.build, q20, ctx.loser, ctx.rand);
          const gotMine = me === 0 ? r.a : r.b;
          const gotOpp = me === 0 ? r.b : r.a;
          score += gotMine.reduce((a, id) => a + bv(id), 0) - gotOpp.reduce((a, id) => a + bv(id), 0);
        }
        score /= samples;
        if (score > bestScore + 1e-9) { bestScore = score; build = ranked; }
      }
    }

    // ---- objective row ----
    const ov = (id: number) => objValue(ctx.calib, id);
    const oppObjRanked = opp.obj.filter((i) => i >= 0 && i < ctx.offer.obj.length).map((i) => ctx.offer.obj[i]);
    const oppObj = oppObjRanked.slice(0, 1);
    const oppObjBackup = q20 === 'backup' ? oppObjRanked[1] : undefined;
    const objBase = byValueDesc(ctx.offer.obj.length, (i) => ov(ctx.offer.obj[i]));
    let obj = objBase;
    let bestObj = -Infinity;
    for (const c of objBase) {
      const ranked = [c, ...objBase.filter((x) => x !== c)];
      const mine = [ctx.offer.obj[ranked[0]]];
      const backup = q20 === 'backup' ? ctx.offer.obj[ranked[1]] : undefined;
      const samples = q20 === 'leftover' ? 6 : 1;
      let score = 0;
      for (let s = 0; s < samples; s++) {
        const r = me === 0
          ? resolveSlot(mine, oppObj, backup, oppObjBackup, ctx.offer.obj, q20, ctx.loser, ctx.rand)
          : resolveSlot(oppObj, mine, oppObjBackup, backup, ctx.offer.obj, q20, ctx.loser, ctx.rand);
        const gotMine = me === 0 ? r.a : r.b;
        const gotOpp = me === 0 ? r.b : r.a;
        score += gotMine.reduce((a, id) => a + ov(id), 0) - gotOpp.reduce((a, id) => a + ov(id), 0);
      }
      score /= samples;
      if (score > bestObj + 1e-9) { bestObj = score; obj = ranked; }
    }
    return { build, obj, reward: rewardPick(ctx, true) };
  },
};

/** Same picks as `xray`, but the fight bot plays toward its own objective (`xray-objective`) and also against the opponent's (`xray-objective-deny`). */
export const xrayObjectivePolicy: Policy = { ...xrayPolicy, name: 'xray-objective', play: { obj: true, deny: false } };
export const xrayObjectiveDenyPolicy: Policy = { ...xrayPolicy, name: 'xray-objective-deny', play: { obj: true, deny: true } };
/** Same picks as `greedy`; the fight bot plays toward its own objective. */
export const greedyObjectivePolicy: Policy = { ...greedyPolicy, name: 'greedy-objective', play: { obj: true, deny: false } };

export const POLICIES: Record<PolicyName, Policy> = {
  random: randomPolicy, greedy: greedyPolicy, xray: xrayPolicy,
  'greedy-objective': greedyObjectivePolicy, 'xray-objective': xrayObjectivePolicy, 'xray-objective-deny': xrayObjectiveDenyPolicy,
};
