// Headless bot-vs-bot match with a draft before every round (draft-v1.md section 1.1).
// Match = first to `firstTo` rounds; round = first to `killsPerRound` kills; every kill is one fight on a new map.
// Build cards stay for the match; an objective lives for one round; a reward (earned last round) is active for the
// next round (rewardDuration 'round') or for the rest of the match ('match').
import { BOT_PRESETS, Bot, Difficulty, ObjectivePlay, rng } from '../../src/sim/bot';
import { BUILD_CARDS, REWARD_CARDS } from '../../src/sim/cards';
import { DT } from '../../src/sim/constants';
import { DraftCfg, Offer, Picks, buildPickCounts, dealExtra, dealOffer, fulfilled, hitSlots, resolveDraft } from '../../src/sim/draft';
import type { KillFact } from '../../src/sim/killfacts';
import { MAPS, MapData } from '../../src/sim/map';
import { ROUNDS_MAPS } from '../../src/sim/maps-rounds';
import { makeWorld, step } from '../../src/sim/world';
import { buildStats } from './fight';
import { Calib, POLICIES, PickCtx, PolicyName } from './pickers';
import { mix } from './stats';

export type RewardDuration = 'round' | 'match';

export interface MatchCfg extends DraftCfg {
  name: string;
  firstTo: number;
  killsPerRound: number;
  rewardDuration: RewardDuration;
  /** Pick policy of player 0 and player 1. Player 0 is "A" in the results. */
  policies: [PolicyName, PolicyName];
  /** Fight bot skill of player 0 and 1. */
  skills: [Difficulty, Difficulty];
  /** A fight with no death by this time ends on HP share (timeouts are counted). */
  maxFightTime: number;
  /** Strength 0..1 of the bots' objective layer (policies with `play`). Default 1. */
  objStrength?: number;
}

export const REWARD_IDS: string[] = REWARD_CARDS.map((c) => c.id);
export const BUILD_IDS: string[] = BUILD_CARDS.map((c) => c.id);
export const ALL_MAPS: MapData[] = [...MAPS, ...ROUNDS_MAPS.map((m) => m.map)];

export interface FightOut {
  /** Player index (not world slot) that won the fight. */
  winner: 0 | 1;
  /** Facts with killer/victim translated to player indices. */
  facts: KillFact[];
  seconds: number;
  timeout: boolean;
  draw: boolean;
  /** Card fx kinds that fired, per player. */
  fired: [Set<string>, Set<string>];
}

/** One fight. `swap` puts player 0 in world slot 1 (spawn side), so neither player always starts on the same side. `plays` (per player) switches on the bot's objective layer. */
export function fightKill(builds: [string[], string[]], swap: boolean, map: MapData, seed: number, skills: [Difficulty, Difficulty], maxTime: number, round: number, plays?: [ObjectivePlay | null, ObjectivePlay | null]): FightOut {
  const stats = [buildStats(builds[0]), buildStats(builds[1])];
  const w = makeWorld(map, [stats[swap ? 1 : 0], stats[swap ? 0 : 1]]);
  w.round = round;
  const bots = [
    new Bot(0, mix(seed, 1), BOT_PRESETS[skills[swap ? 1 : 0]], plays?.[swap ? 1 : 0] ?? null),
    new Bot(1, mix(seed, 2), BOT_PRESETS[skills[swap ? 0 : 1]], plays?.[swap ? 0 : 1] ?? null),
  ];
  const fired: [Set<string>, Set<string>] = [new Set(), new Set()];
  const maxSteps = Math.round(maxTime / DT);
  for (let i = 0; i < maxSteps && w.players[0].alive && w.players[1].alive; i++) {
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    for (const e of ev) if (e.t === 'fx') fired[swap ? (e.p === 0 ? 1 : 0) : e.p].add(e.kind);
  }
  const [a, b] = w.players;
  const timeout = a.alive && b.alive;
  const draw = !a.alive && !b.alive && a.deadAt === b.deadAt;
  let winnerSlot: 0 | 1;
  if (timeout) winnerSlot = a.hp / a.stats.maxHp >= b.hp / b.stats.maxHp ? 0 : 1;
  else if (a.alive !== b.alive) winnerSlot = a.alive ? 0 : 1;
  else winnerSlot = a.deadAt > b.deadAt ? 0 : a.deadAt < b.deadAt ? 1 : ((mix(seed, 99) & 1) as 0 | 1);
  const toPlayer = (s: 0 | 1): 0 | 1 => (swap ? (s === 0 ? 1 : 0) : s);
  const facts = w.killFacts.map((f) => ({ ...f, killer: toPlayer(f.killer), victim: toPlayer(f.victim) }));
  return { winner: toPlayer(winnerSlot), facts, seconds: w.time, timeout, draw, fired };
}

export interface RoundRec {
  round: number;
  winner: 0 | 1;
  kills: [number, number];
  seconds: number;
  timeouts: number;
  draws: number;
  offer: Offer;
  views: [string[], string[]];
  /** First-choice card per player (null if the player picked no build card), as ids. */
  firstBuild: [string | null, string | null];
  /** First-choice objective id per player. */
  firstObj: [number | null, number | null];
  /** Reward picked (only players with a pending reward). */
  pickedReward: [string | null, string | null];
  /** Cards each player fought with (build + active reward). */
  active: [string[], string[]];
  grantedBuild: [string[], string[]];
  obj: [number | null, number | null];
  reward: [string | null, string | null];
  buildCollision: boolean;
  objCollision: boolean;
  fulfilled: [boolean, boolean];
  /** Per player: fight count and per card the number of fights in which it fired >= 1 time. */
  fights: number;
  firedFights: [Record<string, number>, Record<string, number>];
  pending: [boolean, boolean];
  loser: 0 | 1 | null;
}

export interface MatchResult {
  winner: 0 | 1;
  rounds: RoundRec[];
  fightSeconds: number;
}

export function playMatch(cfg: MatchCfg, matchSeed: number, calib: Calib): MatchResult {
  const pol = [POLICIES[cfg.policies[0]], POLICIES[cfg.policies[1]]];
  if (pol[0].xray && pol[1].xray) throw new Error('x-ray vs x-ray is not supported');
  const rands = [rng(mix(matchSeed, 11)), rng(mix(matchSeed, 12))];
  const shared = rng(mix(matchSeed, 13));
  const builds: [string[], string[]] = [[], []];
  const score: [number, number] = [0, 0];
  let loser: 0 | 1 | null = null;
  let pending: [boolean, boolean] = [false, false];
  const rounds: RoundRec[] = [];
  let fightSeconds = 0;
  let round = 0;
  while (score[0] < cfg.firstTo && score[1] < cfg.firstTo) {
    round++;
    const held = new Set([...builds[0], ...builds[1]]);
    const offer = dealOffer(matchSeed, round, cfg, held, REWARD_IDS);
    const views: [string[], string[]] = [offer.build, offer.build];
    if (cfg.q21 === 'loser_extra_card' && loser !== null) {
      const extra = dealExtra(offer, held, rands[loser]);
      if (extra) views[loser] = [...offer.build, extra];
    }
    const ctxOf = (p: 0 | 1): PickCtx => ({
      me: p, cfg, round, offer, view: views[p], oppView: views[p === 0 ? 1 : 0],
      own: builds[p], opp: builds[p === 0 ? 1 : 0], loser, hasReward: pending[p], calib, rand: rands[p],
    });
    const picks: Picks[] = [{ build: [], obj: [], reward: -1 }, { build: [], obj: [], reward: -1 }];
    for (const p of [0, 1] as const) if (!pol[p].xray) picks[p] = pol[p].pick(ctxOf(p));
    for (const p of [0, 1] as const) if (pol[p].xray) picks[p] = pol[p].pick({ ...ctxOf(p), oppPicks: picks[p === 0 ? 1 : 0] });
    const res = resolveDraft(offer, views, [picks[0], picks[1]], cfg, loser, pending, shared);
    for (const p of [0, 1] as const) builds[p].push(...res.build[p]);
    if (cfg.rewardDuration === 'match') for (const p of [0, 1] as const) if (res.reward[p]) builds[p].push(res.reward[p] as string);
    const active: [string[], string[]] = [
      [...builds[0], ...(cfg.rewardDuration === 'round' && res.reward[0] ? [res.reward[0]] : [])],
      [...builds[1], ...(cfg.rewardDuration === 'round' && res.reward[1] ? [res.reward[1]] : [])],
    ];

    const plays: [ObjectivePlay | null, ObjectivePlay | null] = [null, null];
    for (const p of [0, 1] as const) {
      const pp = pol[p].play;
      if (pp) plays[p] = { obj: res.obj[p], deny: pp.deny ? res.obj[p === 0 ? 1 : 0] : null, strength: cfg.objStrength ?? 1 };
    }

    // ---- fights ----
    const kills: [number, number] = [0, 0];
    const facts: KillFact[] = [];
    let seconds = 0, timeouts = 0, draws = 0, k = 0;
    const firedFights: [Record<string, number>, Record<string, number>] = [{}, {}];
    while (kills[0] < cfg.killsPerRound && kills[1] < cfg.killsPerRound) {
      const seed = mix(matchSeed, round, k);
      const f = fightKill(active, (mix(seed, 7) & 1) === 1, ALL_MAPS[seed % ALL_MAPS.length], seed, cfg.skills, cfg.maxFightTime, round, plays);
      kills[f.winner]++;
      facts.push(...f.facts);
      seconds += f.seconds;
      if (f.timeout) timeouts++;
      if (f.draw) draws++;
      for (const p of [0, 1] as const) for (const kind of f.fired[p]) firedFights[p][kind] = (firedFights[p][kind] ?? 0) + 1;
      k++;
    }
    fightSeconds += seconds;
    const winner: 0 | 1 = kills[0] >= cfg.killsPerRound ? 0 : 1;
    score[winner]++;
    const ful: [boolean, boolean] = [false, false];
    for (const p of [0, 1] as const) {
      const id = res.obj[p];
      ful[p] = id !== null && fulfilled(offer.obj.indexOf(id), hitSlots(offer.obj, facts, p));
    }
    const first = (p: 0 | 1): string | null => {
      const i = picks[p].build[0];
      return i === undefined || i < 0 || i >= views[p].length || buildPickCounts(cfg, loser)[p] === 0 ? null : views[p][i];
    };
    const firstObj = (p: 0 | 1): number | null => (picks[p].obj.length ? offer.obj[picks[p].obj[0]] ?? null : null);
    rounds.push({
      round, winner, kills, seconds, timeouts, draws, offer, views,
      firstBuild: [first(0), first(1)],
      firstObj: [firstObj(0), firstObj(1)],
      pickedReward: [pending[0] && picks[0].reward >= 0 ? offer.reward[picks[0].reward] ?? null : null, pending[1] && picks[1].reward >= 0 ? offer.reward[picks[1].reward] ?? null : null],
      active, grantedBuild: res.build, obj: res.obj, reward: res.reward,
      buildCollision: res.buildCollision, objCollision: res.objCollision, fulfilled: ful,
      fights: k, firedFights, pending: [pending[0], pending[1]], loser,
    });
    pending = ful;
    loser = winner === 0 ? 1 : 0;
  }
  return { winner: score[0] >= cfg.firstTo ? 0 : 1, rounds, fightSeconds };
}

// ---------------------------------------------------------------------------
// Calibration: the numbers `greedy` and `xray` use. Everything is measured, nothing is hand-set.
// ---------------------------------------------------------------------------
export function calibrate(seed: number, fightsPerCard: number, maxTime: number): Calib {
  const card: Record<string, number> = {};
  const kills = { n: 0, hits: new Array(12).fill(0) as number[] };
  for (const id of [...BUILD_IDS, ...REWARD_IDS]) {
    let wins = 0;
    for (let i = 0; i < fightsPerCard; i++) {
      const s = mix(seed, id.length, i, id.charCodeAt(0), id.charCodeAt(id.length - 1));
      const swap = (i & 1) === 1;
      const f = fightKill([[id], []], swap, ALL_MAPS[s % ALL_MAPS.length], s, ['normal', 'normal'], maxTime, 0);
      if (f.winner === 0) wins++;
      for (const fact of f.facts) {
        kills.n++;
        for (let b = 0; b < 12; b++) if (fact.mask & (1 << b)) kills.hits[b]++;
      }
    }
    card[id] = wins / fightsPerCard;
  }
  return { seed, fightsPerCard, card, objRate: kills.hits.map((h) => h / Math.max(1, kills.n)) };
}
