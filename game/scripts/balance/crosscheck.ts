// Cross-check of the product kill-fact detector (src/sim/killfacts.ts, filled into World.kills by the sim) against the
// harness classifier (killclass.ts, which watches the same steps from outside). Same fights, same steps.
// Run (from game/):  npx tsx scripts/balance/crosscheck.ts --n 40 --seed 11 --mode base|cards|weapons --out DIR [--shard i/N]
//   base    : natural weapon drops, base stats.
//   cards   : each fighter gets 2 random Upgrades (any of the 24) and 1 random Curse.
//   weapons : both fighters start with a weapon chosen by fight index (9 choices), base stats.
// Output: DIR/<name>.shard*.jsonl with one line per fight: disagreements only plus counters.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Bot, BOT_PRESETS } from '../../src/sim/bot';
import { DT, WEAPONS, magazine, type WeaponId } from '../../src/sim/constants';
import { ALL_CARDS } from '../../src/sim/carddata';
import { buildStats } from '../../src/sim/upgrades';
import { makeWorld, step } from '../../src/sim/world';
import { worldOfMap } from '../../src/sim/worlds';
import { seededRng } from '../../src/sim/pools';
import { BIT, FACT_NAMES, KillWatcher, maskOf, maskV2, selfOutV2 } from './killclass';
import { makeBattleWorld } from '../../src/sim/fight-runner';
import { ALL_MAPS, mixSeed } from './facts-run';

const V2MODE = process.argv.includes('--v2');

function arg(name: string, d: string): string {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : d;
}

const UPG = ALL_CARDS.filter((c) => c.category === 'upgrade').map((c) => c.id);
const CUR = ALL_CARDS.filter((c) => c.category === 'curse').map((c) => c.id);
const WEAP: (WeaponId | 'none')[] = ['none', 'pistol', 'shotgun', 'sniper', 'uzi', 'minigun', 'rocket', 'grenade', 'sword'];

export interface XLine {
  i: number; map: string; world: string; seed: number; mode: string; loadout: [string[], string[]]; startWeapon: string;
  timeout: boolean; time: number;
  productKills: number; harnessKills: number;
  /** One entry per disagreement. */
  diffs: { j: number; tick: number; victim: number; killer: number; product: number; harness: number; bits: string[]; cause: string; src: string; dist: number; killerHp: number; killerMaxHp: number; h: unknown }[];
  /** Bits that agree, for the denominator. */
  kills: number;
  /** Tick-level check of Player.airSnap: ticks where a fighter was untouched, and how many of them had airSnap != !grounded. First violation = [tick, seat]. */
  airTicks: number; airViol: number; airViolFirst: [number, number] | null;
  /** --all: every kill, raw v2 inputs for threshold sweeps (pm = product mask, so = product selfOut). */
  all?: unknown[];
}

export function crossOne(i: number, baseSeed: number, mode: string): XLine {
  const map = ALL_MAPS[i % ALL_MAPS.length];
  const seed = mixSeed(baseSeed, i);
  const r = seededRng(seed, 7);
  const pick = (a: string[]) => a[Math.floor(r() * a.length)];
  const loadout: [string[], string[]] = [[], []];
  if (mode === 'cards') {
    for (const s of [0, 1]) {
      const u1 = pick(UPG); let u2 = pick(UPG); while (u2 === u1) u2 = pick(UPG);
      loadout[s] = [u1, u2, pick(CUR)];
    }
  }
  const stats: [ReturnType<typeof buildStats>, ReturnType<typeof buildStats>] = [buildStats(loadout[0]), buildStats(loadout[1])];
  const w = V2MODE ? makeBattleWorld(map, stats, seed, i + 1) : makeWorld(map, stats, seed);
  const sw = mode === 'weapons' ? WEAP[i % WEAP.length] : 'none';
  if (sw !== 'none') for (const p of w.players) { p.weapon = sw as WeaponId; p.ammo = magazine(p.weapon, p.stats); }
  const bots = [new Bot(0, (seed * 2 + 1) >>> 0, BOT_PRESETS.normal), new Bot(1, (seed * 2 + 2) >>> 0, BOT_PRESETS.normal)];
  const kw = new KillWatcher();
  const maxSteps = Math.round(60 / DT);
  let airTicks = 0, airViol = 0; let airViolFirst: [number, number] | null = null;
  for (let n = 0; n < maxSteps && w.players[0].alive && w.players[1].alive; n++) {
    kw.before(w);
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    kw.after(w, ev);
    // A fighter untouched this tick keeps the grounded state of its own movement phase until the end of the step.
    const touched = [false, false];
    for (const e of ev) {
      if (e.t === 'hit' || e.t === 'punchHit' || e.t === 'hazard' || e.t === 'edge' || e.t === 'revive') touched[e.p] = true;
      else if (e.t === 'ability' || e.t === 'explode' || e.t === 'bounce') { touched[0] = touched[1] = true; }
    }
    for (const p of w.players) {
      if (!p.alive || touched[p.id]) continue;
      airTicks++;
      if (!V2MODE && (p as unknown as { airSnap: boolean }).airSnap !== !p.grounded) { airViol++; if (!airViolFirst) airViolFirst = [n, p.id]; }
    }
  }
  const out: XLine = { i, map: map.name, world: worldOfMap(map.name)?.id ?? '?', seed, mode, loadout, startWeapon: sw, timeout: w.players[0].alive && w.players[1].alive, time: w.time, productKills: w.kills.length, harnessKills: kw.records.length, diffs: [], kills: Math.min(w.kills.length, kw.records.length), airTicks, airViol, airViolFirst };
  const m = Math.min(w.kills.length, kw.records.length);
  for (let j = 0; j < m; j++) {
    const p = w.kills[j], h = kw.records[j];
    const hm = V2MODE ? maskV2(h) : maskOf(h);
    const hSelf = V2MODE ? selfOutV2(h) : false;
    const same = p.victim === h.victim && (V2MODE ? p.selfOut === hSelf && (hSelf || p.killer === h.killer) : p.killer === h.killer);
    if (!same || p.mask !== hm) {
      const x = p.mask ^ hm;
      out.diffs.push({
        j, tick: p.tick, victim: p.victim, killer: p.killer, product: p.mask, harness: hm,
        bits: same ? FACT_NAMES.filter((f) => x & (1 << BIT[f])) : V2MODE && p.selfOut !== hSelf ? [p.selfOut ? 'SELFOUT_PRODUCT' : 'SELFOUT_HARNESS'] : ['ORDER/SEAT'], cause: `${p.cause}/${h.cause}`, src: h.src, dist: Math.round(h.dist),
        killerHp: h.killerHp, killerMaxHp: h.killerMaxHp, h,
      });
    }
  }
  if (process.argv.includes('--all')) {
    out.all = w.kills.map((p, j) => {
      const h = kw.records[j];
      const q = h?.pre2;
      return { pm: p.mask, so: p.selfOut, cause: p.cause, src: h?.src, vA: q ? +q.vAirT2.toFixed(3) : null, kA: q ? +q.kAirT2.toFixed(3) : null, blk: q?.kBlockActive ?? null, sb: q ? +Math.min(99, q.kSinceBlock).toFixed(3) : null, loss: q ? q.kMaxHp - q.kHp : null, dist: q ? Math.round(q.dist) : null, ranged: q?.ranged ?? null, sfh: h ? +h.sinceFoeHit.toFixed(3) : null };
    });
  }
  return out;
}

if (process.argv[1]?.endsWith('crosscheck.ts')) {
  const n = Number(arg('n', '20'));
  const seed = Number(arg('seed', '11'));
  const mode = arg('mode', 'base');
  const out = arg('out', 'results/x');
  const name = arg('name', 'x_' + mode);
  const [sh, shN] = arg('shard', '0/1').split('/').map(Number);
  mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  const total = n * ALL_MAPS.length;
  for (let i = sh; i < total; i += shN) lines.push(JSON.stringify(crossOne(i, seed, mode)));
  writeFileSync(`${out}/${name}.shard${sh}of${shN}.jsonl`, lines.join('\n') + '\n');
  console.error(`shard ${sh}/${shN}: ${lines.length} fights`);
}
export { WEAPONS };
