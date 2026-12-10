// Headless bot-vs-bot fight with card builds. Deterministic for a given seed.
import { Bot, BotSkill } from '../../src/sim/bot';
import { CARD_BY_ID, CARD_TUNING, CardTuning, applyCounter, setCardTuning } from '../../src/sim/cards';
import { DT, FxKind, baseStats } from '../../src/sim/constants';
import { MapData } from '../../src/sim/map';
import { makeWorld, step, winnerOf } from '../../src/sim/world';

export const FX_KINDS: FxKind[] = ['boom', 'fireball', 'burn', 'bounce', 'wave', 'freeze', 'seeds', 'grow', 'leech', 'countered'];

export interface FightOpts {
  map: MapData;
  builds: [string[], string[]];
  skills: [BotSkill, BotSkill];
  seed: number;
  tuning?: { [K in keyof CardTuning]?: Partial<CardTuning[K]> };
  maxTime?: number;
}

export interface FightResult {
  winner: 0 | 1;
  /** true when nobody died within maxTime (winner = higher hp fraction; 0.5-style ties go to player 0). */
  timeout: boolean;
  /** both fighters died in the same step */
  draw: boolean;
  time: number;
  hp: [number, number];
  fx: [Partial<Record<FxKind, number>>, Partial<Record<FxKind, number>>];
  shots: [number, number];
  hits: [number, number];
}

export function buildStats(ids: string[]) {
  const s = baseStats();
  for (const id of ids) {
    if (id === 'none') continue;
    const c = CARD_BY_ID[id];
    if (!c) throw new Error(`unknown card ${id}`);
    c.apply(s);
  }
  return s;
}

export function runFight(o: FightOpts): FightResult {
  const prev: CardTuning = JSON.parse(JSON.stringify(CARD_TUNING));
  if (o.tuning) setCardTuning(o.tuning);
  try {
    const stats: [ReturnType<typeof baseStats>, ReturnType<typeof baseStats>] = [buildStats(o.builds[0]), buildStats(o.builds[1])];
    applyCounter(stats[0], stats[1], o.builds[0].filter((x) => x !== 'none'), o.builds[1].filter((x) => x !== 'none'));
    const w = makeWorld(o.map, stats);
    const bots = [new Bot(0, (o.seed * 2 + 1) >>> 0, o.skills[0]), new Bot(1, (o.seed * 2 + 2) >>> 0, o.skills[1])];
    const fx: FightResult['fx'] = [{}, {}];
    const shots: [number, number] = [0, 0];
    const hits: [number, number] = [0, 0];
    const maxSteps = Math.round((o.maxTime ?? 60) / DT);
    for (let i = 0; i < maxSteps && w.players[0].alive && w.players[1].alive; i++) {
      const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
      for (const e of ev) {
        if (e.t === 'fx') fx[e.p][e.kind] = (fx[e.p][e.kind] ?? 0) + 1;
        else if (e.t === 'shot') shots[e.p]++;
        else if (e.t === 'hit') hits[e.by]++;
      }
    }
    const [a, b] = w.players;
    const timeout = a.alive && b.alive;
    const draw = !a.alive && !b.alive && a.deadAt === b.deadAt;
    let winner: 0 | 1;
    if (timeout) winner = a.hp / a.stats.maxHp >= b.hp / b.stats.maxHp ? 0 : 1;
    else winner = winnerOf(w);
    return { winner, timeout, draw, time: w.time, hp: [Math.max(0, a.hp), Math.max(0, b.hp)], fx, shots, hits };
  } finally {
    if (o.tuning) setCardTuning(prev);
  }
}
