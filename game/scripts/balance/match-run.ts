// Pass 2: full 6-round matches through the real Match + LocalLedger, bots fighting with the real card stats.
// Run (from game/):  npx tsx scripts/balance/match-run.ts --n 500 --seed 1 --policy uniform --skills normal,normal --out DIR [--shard i/N] [--name NAME]
//   policy uniform = the shipped bots (Match bots flag, LocalLedger policy). Other policies (policies.ts) play the seats as "human" seats with
//   the public data and the seat's own secrets only.
// Output: DIR/<name>.shard*.jsonl, one line per match (see MatchLine).
import { mkdirSync, writeFileSync } from 'node:fs';
import { Bot, BOT_PRESETS, type Difficulty } from '../../src/sim/bot';
import { DT } from '../../src/sim/constants';
import { step } from '../../src/sim/world';
import { makeBattleWorld } from '../../src/sim/fight-runner';
import { packRecord } from '../../src/sim/killfacts';
import { WORLDS as WORLDS_POOL, nextWorld, pickMap, subSeed, type WorldDef } from '../../src/sim/worlds';
import { rng } from '../../src/sim/bot';
import type { MapData } from '../../src/sim/map';
import { LocalLedger } from '../../src/sim/local-ledger';
import { Match, ROUNDS, SCHEDULE, type BattleResult, type DraftCategory, type MatchEvent } from '../../src/sim/match';
import type { Seat, SettleLines } from '../../src/sim/ledger';
import { POLICIES } from './policies';
import { KillWatcher } from './killclass';

export interface BattleLine { round: number; n: number; battleNumber: number; spawnLeft0: boolean; selfOut: boolean[]; firstDeathTick: number; map: string; world: string; time: number; timeout: boolean; kills: number; points: [number, number]; masks: number[]; killers: number[]; victims: number[]; causes: string[]; ticks: number[]; raw?: unknown[] }
export interface ReportLine { round: number; packed: number[] }

export interface MatchLine {
  i: number; seed: number; policy: string; skills: [Difficulty, Difficulty];
  wins: [number, number]; roundWinners: number[]; winner: number; lines: SettleLines;
  held: [{ vulnerability?: string; mission?: string; intrigue?: string }, { vulnerability?: string; mission?: string; intrigue?: string }];
  jackpot: [number, number]; lastKiller: number;
  shown: Record<string, string[]>; picks: Record<string, [number | null, number | null]>;
  burns: Record<string, string>; upgrades: [string[], string[]]; curse: [string | null, string | null];
  battles: BattleLine[];
  capped: boolean;
  /** Pass 3: the packed uint16 records of each round report as the ledger got them, and the round winners decided by the first-scorer rule on a 2-2 double kill. */
  reports: ReportLine[]; firstScorerTies: { round: number; winner: number }[];
}

export interface Rules { timeout: number; target: number; hp: number; raw?: boolean }
export const DEFAULT_RULES: Rules = { timeout: 60, target: 2, hp: 1 };

/** Pass 3: the product battle world (fight-runner makeBattleWorld: spawn side alternates with the battle number). */
export function playBattleT(map: MapData, stats: [ReturnType<Match['statsOf']>, ReturnType<Match['statsOf']>], seed: number, skill: [Difficulty, Difficulty], rules: Rules = DEFAULT_RULES, battleNumber = 1): BattleResult & { time: number; timeout: boolean; raw?: unknown[]; spawnLeft0: boolean } {
  if (rules.hp !== 1) for (const st of stats) st.maxHp = st.maxHp * rules.hp;
  const w = makeBattleWorld(map, stats, seed, battleNumber);
  const spawnLeft0 = w.players[0].x < w.players[1].x;
  const bots = [new Bot(0, seed * 2 + 1, BOT_PRESETS[skill[0]]), new Bot(1, seed * 2 + 2, BOT_PRESETS[skill[1]])];
  const maxSteps = Math.round(rules.timeout / DT);
  const kw = rules.raw ? new KillWatcher() : null;
  for (let i = 0; i < maxSteps; i++) {
    kw?.before(w);
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    kw?.after(w, ev);
    if (!w.players[0].alive || !w.players[1].alive) break;
  }
  const [a, b] = w.players;
  const points: [number, number] = [0, 0];
  if (a.alive && !b.alive) points[0] = 1;
  else if (b.alive && !a.alive) points[1] = 1;
  else if (!a.alive && !b.alive) points[0] = points[1] = 1;
  else if (a.hp !== b.hp) points[a.hp > b.hp ? 0 : 1] = 1;
  return { records: [...w.kills], points, time: w.time, timeout: a.alive && b.alive, raw: kw ? kw.records : undefined, spawnLeft0 };
}

export async function playMatch(i: number, seed: number, policySpec: string, skills: [Difficulty, Difficulty], rules: Rules = DEFAULT_RULES): Promise<MatchLine> {
  // policySpec: one name for both seats, or "seat0:seat1". 'uniform' = the shipped bot of the Match layer.
  const names = policySpec.includes(':') ? policySpec.split(':') : [policySpec, policySpec];
  const pol = names.map((n) => { const p = POLICIES[n]; if (!p) throw new Error('unknown policy ' + n); return p; });
  const isBot: [boolean, boolean] = [names[0] === 'uniform', names[1] === 'uniform'];
  const policyName = policySpec;
  const ledger = new LocalLedger(seed ^ 0x5bd1e995);
  const viewSeats = ([0, 1] as Seat[]).filter((s) => !isBot[s]);
  const m = await Match.create({ seed, ledger, bots: isBot, viewSeats });
  const visited = new Set<string>();
  let cur: WorldDef | null = null;
  let worldN = 0;
  let battleN = 0;
  const battles: BattleLine[] = [];
  const picks: Record<string, [number | null, number | null]> = {};
  let capped = false;
  let lastMap: MapData | null = null;
  const reports: ReportLine[] = [];
  const firstScorerTies: { round: number; winner: number }[] = [];
  const roundRecs: import('../../src/sim/killfacts').KillRecord[] = [];
  const roundPts = [0, 0];
  while (m.phase !== 'settle' && m.phase !== 'done') {
    const round = m.round;
    if (m.phase === 'draft') {
      const p: [number | null | undefined, number | null | undefined] = [undefined, undefined];
      for (const s of [0, 1] as Seat[]) {
        if (isBot[s]) continue;
        p[s] = pol[s](m, s, await m.mySecrets(s), seed);
      }
      picks[`${round}:${m.category}`] = p as [number | null, number | null];
      await m.draft(p);
    }
    // World of the round (one per round, tier climb like Arena.ts).
    cur = nextWorld(cur, visited, rng(subSeed(seed, 1, worldN)), WORLDS_POOL);
    visited.add(cur.id);
    worldN++;
    let newWorld = true;
    let guard = 0;
    for (;;) {
      battleN++;
      const map: MapData = pickMap(cur, newWorld ? null : lastMap, rng(subSeed(seed, 2, battleN)));
      newWorld = false;
      lastMap = map;
      const bn = m.nextBattleNumber;
      if (bn !== battleN) throw new Error(`battle number drift ${bn} vs ${battleN}`);
      const r = playBattleT(map, [m.statsOf(0), m.statsOf(1)], subSeed(seed, 3, battleN), skills, rules, bn);
      battles.push({ round, n: battleN, battleNumber: bn, spawnLeft0: r.spawnLeft0, selfOut: r.records.map((k) => k.selfOut), firstDeathTick: r.records.length ? r.records[0].tick : -1, map: map.name, world: cur.id, time: r.time, timeout: r.timeout, kills: r.records.length, points: r.points, masks: r.records.map((k) => k.mask), killers: r.records.map((k) => k.killer), victims: r.records.map((k) => k.victim), causes: r.records.map((k) => k.cause), ticks: r.records.map((k) => k.tick), raw: r.raw });
      const scale = 2 / rules.target; // Match ends a round at 2 points: a target of T battles gives 2/T points per win
      const before = [...roundRecs];
      for (const k of r.records) roundRecs.push(k);
      for (const s2 of [0, 1]) roundPts[s2] += r.points[s2] * scale;
      const done = await m.recordBattle({ records: r.records, points: [r.points[0] * scale, r.points[1] * scale] });
      if (done !== null) {
        void before;
        reports.push({ round, packed: roundRecs.map(packRecord) });
        if (roundPts[0] === roundPts[1]) firstScorerTies.push({ round, winner: done });
        roundRecs.length = 0; roundPts[0] = roundPts[1] = 0;
        break;
      }
      if (++guard > 30) { capped = true; throw new Error('round never ends'); }
    }
  }
  const out = await m.settle();
  const peek = ledger.peekAllForTests();
  const burns: Record<string, string> = {};
  const shown: Record<string, string[]> = {};
  for (const e of m.events as MatchEvent[]) {
    if (e.t === 'draft') shown[`${e.round}:${e.category}`] = e.shown;
    if (e.t === 'burn') burns[`${e.round}:${e.category}`] = e.card;
  }
  const lastRec = m.killLog[m.killLog.length - 1];
  return {
    i, seed, policy: policyName, skills, wins: [m.wins[0], m.wins[1]], roundWinners: m.roundWinners, winner: out.winner, lines: out.debug as SettleLines,
    held: [peek[0], peek[1]], jackpot: peek.jackpot, lastKiller: lastRec ? lastRec.record.killer : -1,
    shown, picks, burns, upgrades: m.upgrades, curse: m.curse, battles, capped, reports, firstScorerTies,
  };
}

function arg(name: string, d: string): string {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : d;
}

export function mixSeed(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) { h ^= x >>> 0; h = Math.imul(h, 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; }
  return h >>> 0;
}

if (process.argv[1]?.endsWith('match-run.ts')) {
  const n = Number(arg('n', '100'));
  const seed = Number(arg('seed', '1'));
  const policy = arg('policy', 'uniform');
  const skills = arg('skills', 'normal,normal').split(',') as [Difficulty, Difficulty];
  const rules: Rules = { timeout: Number(arg('timeout', '60')), target: Number(arg('target', '2')), hp: Number(arg('hp', '1')), raw: arg('raw', '0') === '1' };
  const out = arg('out', 'results/m');
  const name = arg('name', 'm_' + policy);
  const [sh, shN] = arg('shard', '0/1').split('/').map(Number);
  mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  (async () => {
    for (let i = sh; i < n; i += shN) lines.push(JSON.stringify(await playMatch(i, mixSeed(seed, i), policy, skills, rules)));
    writeFileSync(`${out}/${name}.shard${sh}of${shN}.jsonl`, lines.join('\n') + '\n');
    console.error(`shard ${sh}/${shN}: ${lines.length} matches`);
  })();
}
export { ROUNDS, SCHEDULE };
export type { Seat, DraftCategory };
