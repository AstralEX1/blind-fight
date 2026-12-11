// Bot-vs-bot fights with kill-fact recording. One fight = one life = at most one kill (two on a same-step double death).
// Run (from game/):  npx tsx scripts/balance/facts-run.ts --n 40 --seed 1 --out DIR [--skills normal,normal] [--weapon pistol|none|...] [--shard 0/4]
// Fight i uses map (i mod 47), so every arena gets the same number of fights. Side swap: seat 0 holds skill A on even fights, skill B on odd fights.
// Output: DIR/<name>.jsonl, one line per fight.
import { writeFileSync, mkdirSync } from 'node:fs';
import { Bot, BOT_PRESETS, type Difficulty } from '../../src/sim/bot';
import { DT, WEAPONS, baseStats, magazine, type WeaponId } from '../../src/sim/constants';
import { WORLDS, worldOfMap } from '../../src/sim/worlds';
import { makeWorld, step, winnerOf } from '../../src/sim/world';
import { KillWatcher, type KillRecord } from './killclass';

/** Stat-only probes of the Upgrades and Curses that the main sim already supports (CARDS.md sections 3.3 and 3.4). Applied to the fighter with skill index 0 ("A"). */
export const PROBES: Record<string, (s: ReturnType<typeof baseStats>) => void> = {
  double_jump: (s) => { s.airJumps += 1; },
  ricochet: (s) => { s.bounces += 2; },
  knockout: (s) => { s.knockMul *= 2.5; },
  huge_hp: (s) => { s.maxHp *= 1.5; },
  glass_bones: (s) => { s.maxHp *= 0.7; },
  huge_hp_13: (s) => { s.maxHp *= 1.3; },
  glass_bones_08: (s) => { s.maxHp *= 0.8; },
  slow_hands: (s) => { s.reloadMul *= 2; },
  small_mag: (s) => { s.ammo -= 1; },
  sluggish: (s) => { s.speedMul *= 0.8; },
};

export const ALL_MAPS = WORLDS.flatMap((w) => w.maps);

export interface FightLine {
  i: number; map: string; world: string; seed: number; skills: [Difficulty, Difficulty]; startWeapon: string;
  timeout: boolean; time: number; winner: 0 | 1 | null; records: KillRecord[];
  /** Weapons picked up by seat (count), shots and hits by seat. */
  pickups: Record<string, number>; probe: string; aSeat: 0 | 1; shots: [number, number]; hits: [number, number]; blocks: [number, number]; reflects: [number, number];
}

export function mixSeed(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) { h ^= x >>> 0; h = Math.imul(h, 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; }
  return h >>> 0;
}

export function runOne(i: number, baseSeed: number, skills: [Difficulty, Difficulty], startWeapon: string, maxTime = 60, probe = 'none'): FightLine {
  const map = ALL_MAPS[i % ALL_MAPS.length];
  const seed = mixSeed(baseSeed, i);
  const swap = i % 2 === 1;
  const sk: [Difficulty, Difficulty] = swap ? [skills[1], skills[0]] : skills;
  const aSeat: 0 | 1 = swap ? 1 : 0;
  const st = [baseStats(), baseStats()];
  if (probe !== 'none') PROBES[probe](st[aSeat]);
  const w = makeWorld(map, [st[0], st[1]], seed);
  if (startWeapon !== 'none') for (const p of w.players) { p.weapon = startWeapon as WeaponId; p.ammo = magazine(p.weapon, p.stats); }
  const bots = [new Bot(0, (seed * 2 + 1) >>> 0, BOT_PRESETS[sk[0]]), new Bot(1, (seed * 2 + 2) >>> 0, BOT_PRESETS[sk[1]])];
  const kw = new KillWatcher();
  const pickups: Record<string, number> = {};
  const shots: [number, number] = [0, 0], hits: [number, number] = [0, 0], blocks: [number, number] = [0, 0], reflects: [number, number] = [0, 0];
  const maxSteps = Math.round(maxTime / DT);
  for (let n = 0; n < maxSteps && w.players[0].alive && w.players[1].alive; n++) {
    kw.before(w);
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    kw.after(w, ev);
    for (const e of ev) {
      if (e.t === 'pickup') pickups[e.weapon] = (pickups[e.weapon] ?? 0) + 1;
      else if (e.t === 'shot') shots[e.p]++;
      else if (e.t === 'hit') hits[e.by]++;
      else if (e.t === 'block') blocks[e.p]++;
      else if (e.t === 'reflect') reflects[e.p]++;
    }
  }
  const [a, b] = w.players;
  const timeout = a.alive && b.alive;
  // Seat index -> skill index so the aggregator knows which bot skill each seat had.
  return { i, map: map.name, world: worldOfMap(map.name)?.id ?? '?', seed, skills: sk, startWeapon, timeout, time: w.time, winner: timeout ? null : winnerOf(w), records: kw.records, pickups, probe, aSeat, shots, hits, blocks, reflects };
}

function arg(name: string, d: string): string {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : d;
}

if (process.argv[1]?.endsWith('facts-run.ts')) {
  const n = Number(arg('n', '40'));            // fights per map
  const seed = Number(arg('seed', '1'));
  const out = arg('out', 'results');
  const name = arg('name', 'facts');
  const skills = arg('skills', 'normal,normal').split(',') as [Difficulty, Difficulty];
  const weapon = arg('weapon', 'none');
  const probe = arg('probe', 'none');
  if (probe !== 'none' && !(probe in PROBES)) throw new Error('unknown probe ' + probe);
  const [sh, shN] = arg('shard', '0/1').split('/').map(Number);
  if (weapon !== 'none' && !(weapon in WEAPONS)) throw new Error('unknown weapon ' + weapon);
  mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  const total = n * ALL_MAPS.length;
  for (let i = sh; i < total; i += shN) lines.push(JSON.stringify(runOne(i, seed, skills, weapon, 60, probe)));
  writeFileSync(`${out}/${name}.shard${sh}of${shN}.jsonl`, lines.join('\n') + '\n');
  console.error(`shard ${sh}/${shN}: ${lines.length} fights -> ${out}`);
}
