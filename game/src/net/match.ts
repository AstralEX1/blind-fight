// Match flow of a PvP match, run by the server (pure: no sockets, no clock). It mirrors the bot-mode rules in
// scenes/Arena.ts: random starting card per seat, every fight on a new random map of the current world,
// first to RULES.battlesPerRound fight wins takes the round, the round loser picks a card, first to
// RULES.roundsToWin rounds wins. One match seed drives worlds and maps through the same sub-streams as Arena.
import { rng } from '../sim/bot';
import { CARDS, drawCards } from '../sim/cards';
import { baseStats, type Stats } from '../sim/constants';
import type { MapData } from '../sim/map';
import { WORLDS, nextWorld, pickMap, subSeed, type WorldDef } from '../sim/worlds';
import type { Score } from './protocol';

export const RULES = { battlesPerRound: 2, roundsToWin: 5 };

export function cardById(id: string) {
  return CARDS.find((c) => c.id === id);
}

export function mapOf(worldId: string, mapName: string): MapData | undefined {
  return WORLDS.find((w) => w.id === worldId)?.maps.find((m) => m.name === mapName);
}

export interface FightSetup { n: number; world: WorldDef; map: MapData; seed: number; stats: [Stats, Stats]; newWorld: boolean; worldN: number }

export class MatchFlow {
  stats: [Stats, Stats] = [baseStats(), baseStats()];
  picked: [string[], string[]] = [[], []];
  battle: [number, number] = [0, 0];
  rounds: [number, number] = [0, 0];
  battleN = 0;
  worldN = 0;
  cur: WorldDef;
  map: MapData | null = null;
  private newWorld = true;
  private visited = new Set<string>();
  private cardRnd: () => number;
  winner: 0 | 1 | null = null;

  constructor(public seed: number, pool: WorldDef[] = WORLDS) {
    this.pool = pool;
    this.cardRnd = rng(subSeed(seed, 4, 0));
    this.cur = this.enter(nextWorld(null, this.visited, rng(subSeed(seed, 1, 0)), pool));
    for (const p of [0, 1] as const) {
      const options = drawCards(this.cardRnd);
      this.give(p, options[Math.floor(this.cardRnd() * options.length)].id);
    }
  }
  private pool: WorldDef[];

  private enter(w: WorldDef): WorldDef {
    this.visited.add(w.id);
    this.worldN++;
    this.newWorld = true;
    this.cur = w;
    return w;
  }

  give(p: 0 | 1, cardId: string): boolean {
    const c = cardById(cardId);
    if (!c) return false;
    c.apply(this.stats[p]);
    this.picked[p].push(c.id);
    return true;
  }

  score(): Score {
    return { rounds: [...this.rounds], battle: [...this.battle] };
  }

  nextFight(): FightSetup {
    this.battleN++;
    const map = pickMap(this.cur, this.newWorld ? null : this.map, rng(subSeed(this.seed, 2, this.battleN)));
    this.map = map;
    const setup: FightSetup = {
      n: this.battleN, world: this.cur, map, seed: subSeed(this.seed, 3, this.battleN),
      stats: [{ ...this.stats[0] }, { ...this.stats[1] }], newWorld: this.newWorld, worldN: this.worldN,
    };
    this.newWorld = false;
    return setup;
  }

  /** Books a fight result. Returns what happens next. */
  endFight(winner: 0 | 1): { kind: 'next' } | { kind: 'pick'; loser: 0 | 1; options: string[] } | { kind: 'over'; winner: 0 | 1 } {
    this.battle[winner]++;
    if (this.battle[winner] < RULES.battlesPerRound) return { kind: 'next' };
    this.rounds[winner]++;
    this.battle = [0, 0];
    if (this.rounds[winner] >= RULES.roundsToWin) { this.winner = winner; return { kind: 'over', winner }; }
    this.enter(nextWorld(this.cur, this.visited, rng(subSeed(this.seed, 1, this.worldN)), this.pool));
    return { kind: 'pick', loser: (1 - winner) as 0 | 1, options: drawCards(this.cardRnd).map((c) => c.id) };
  }
}
