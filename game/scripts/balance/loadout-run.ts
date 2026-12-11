// Pass 2, part 3: card effects on fight outcome and length. Fighter A holds the loadout, fighter B holds the other loadout
// (default: nothing). Real stats (buildStats), real bots (normal vs normal), 47 arenas in turn, seats swapped on odd fights.
// Run (from game/):  npx tsx scripts/balance/loadout-run.ts --n 100 --seed 21 --out DIR [--shard i/N] [--only name,name]
// Output: DIR/loadouts.shard*.jsonl; one line per config with raw counters (aggregated by loadout_agg.py).
import { CARD_BY_ID } from '../../src/sim/carddata';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { Bot, BOT_PRESETS } from '../../src/sim/bot';
import { DT } from '../../src/sim/constants';
import { ALL_CARDS } from '../../src/sim/carddata';
import { buildStats, hasRule } from '../../src/sim/upgrades';
import { step } from '../../src/sim/world';
import { makeBattleWorld } from '../../src/sim/fight-runner';
import { ALL_MAPS, mixSeed } from './facts-run';

function arg(name: string, d: string): string {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : d;
}

const upg = ALL_CARDS.filter((c) => c.category === 'upgrade').map((c) => c.id);
const cur = ALL_CARDS.filter((c) => c.category === 'curse').map((c) => c.id);
export const CONFIGS: Record<string, [string[], string[]]> = {};
CONFIGS['base'] = [[], []];
for (const id of [...upg, ...cur]) CONFIGS[id] = [[id], []];
const C = (name: string, a: string[], b: string[]) => { CONFIGS[name] = [a, b]; };
// Combos named in the pass-2 brief and other suspicious pairs.
C('combo_ko_shock_vs_feather', ['upg_knockout', 'upg_shockwave'], ['cur_featherweight']);
C('combo_ko_shock_with_feather', ['upg_knockout', 'upg_shockwave', 'cur_featherweight'], []);
C('combo_ko_shock', ['upg_knockout', 'upg_shockwave'], []);
C('combo_ko_vs_feather', ['upg_knockout'], ['cur_featherweight']);
C('combo_shock_vs_feather', ['upg_shockwave'], ['cur_featherweight']);
C('combo_phoenix_huge', ['upg_phoenix', 'upg_huge'], []);
C('combo_phoenix_vs_phoenix', ['upg_phoenix'], ['upg_phoenix']);
C('combo_huge_leech', ['upg_huge', 'upg_leech'], []);
C('combo_huge_leech_vs_glass', ['upg_huge', 'upg_leech'], ['cur_glass_bones']);
C('combo_glass_vs_glass', ['cur_glass_bones'], ['cur_glass_bones']);
C('combo_haymaker_ko', ['upg_haymaker', 'upg_knockout'], []);
C('combo_mirror_qs_over', ['upg_mirror', 'upg_quick_shield', 'upg_overcharge'], []);
C('combo_mirror_vs_mirror', ['upg_mirror'], ['upg_mirror']);
C('combo_railgun_homing', ['upg_railgun', 'upg_homing'], []);
C('combo_boom_buckshot', ['upg_boom', 'upg_buckshot'], []);
C('combo_doublejump_blink', ['upg_double_jump', 'upg_blink'], []);
C('combo_leech_phoenix', ['upg_leech', 'upg_phoenix'], []);
C('combo_huge_phoenix_leech', ['upg_huge', 'upg_phoenix', 'upg_leech'], []);
// Pass 3 additions (cards v2.1).
C('combo_huge_leech_phoenix_vs_glass', ['upg_huge', 'upg_leech', 'upg_phoenix'], ['cur_glass_bones']);
C('combo_kickback_vs_knockout', ['cur_kickback'], ['upg_knockout']);
C('combo_featherweight_vs_knockout', ['cur_featherweight'], ['upg_knockout']);

function oneFight(i: number, base: number, a: string[], b: string[]) {
  const map = ALL_MAPS[i % ALL_MAPS.length];
  const seed = mixSeed(base, i);
  const aSeat = (i & 1) as 0 | 1; // seat of fighter A
  const ids: [string[], string[]] = aSeat === 0 ? [a, b] : [b, a];
  // Pass 3: product battle world; the battle number changes every 2 fights, so spawn side and A's seat vary independently.
  const w = makeBattleWorld(map, [buildStats(ids[0]), buildStats(ids[1])], seed, (i >> 1) + 1);
  const bots = [new Bot(0, (seed * 2 + 1) >>> 0, BOT_PRESETS.normal), new Bot(1, (seed * 2 + 2) >>> 0, BOT_PRESETS.normal)];
  const maxSteps = Math.round(60 / DT);
  // Mechanism counters for A and B: shots, blocks, jumps, reloads, empties, revives, edge hits, ground distance run (px).
  const c = [{ shot: 0, block: 0, jump: 0, reload: 0, empty: 0, revive: 0, edge: 0, run: 0, air: 0 }, { shot: 0, block: 0, jump: 0, reload: 0, empty: 0, revive: 0, edge: 0, run: 0, air: 0 }];
  const side = (p: number) => (p === aSeat ? 0 : 1);
  for (let n = 0; n < maxSteps && w.players[0].alive && w.players[1].alive; n++) {
    const x0 = [w.players[0].x, w.players[1].x];
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    for (const e of ev) {
      if (e.t === 'shot' || e.t === 'block' || e.t === 'jump' || e.t === 'reload' || e.t === 'empty' || e.t === 'revive' || e.t === 'edge') (c[side(e.p)] as Record<string, number>)[e.t]++;
    }
    for (const p of w.players) {
      const s = c[side(p.id)];
      if (p.grounded) s.run += Math.abs(p.x - x0[p.id]); else s.air += DT;
    }
  }
  const p = w.players;
  const timeout = p[0].alive && p[1].alive;
  let res: number; // A's result: 1 win, 0 loss, 0.5 draw
  const sa = p[aSeat], sb = p[1 - aSeat];
  if (sa.alive && !sb.alive) res = 1; else if (sb.alive && !sa.alive) res = 0; else if (!sa.alive && !sb.alive) res = 0.5;
  else res = sa.hp === sb.hp ? 0.5 : sa.hp > sb.hp ? 1 : 0;
  const k = w.kills[0];
  const selfOutA = w.kills.some((r) => r.selfOut && r.victim === aSeat) ? 1 : 0;
  const selfOutB = w.kills.some((r) => r.selfOut && r.victim !== aSeat) ? 1 : 0;
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([kk, v]) => [kk, Math.round(v * 100) / 100]));
  return { res, time: w.time, timeout, cause: k ? k.cause : 'none', killerA: k ? (k.killer === aSeat ? 1 : 0) : -1, mask: k ? k.mask : 0, map: map.name, selfOutA, selfOutB, cA: round(c[0]), cB: round(c[1]) };
}

/** Tuned parameter sets for the proposal checks (applied to the in-memory card table of this process only; no product file changes). */
export const TUNES: Record<string, { set: Record<string, Record<string, number>>; cfg: [string[], string[]] }> = {
  t_phoenix_hp35: { set: { upg_phoenix: { reviveHp: 0.35 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_hp25: { set: { upg_phoenix: { reviveHp: 0.25 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_hp25_inv3: { set: { upg_phoenix: { reviveHp: 0.25, reviveInvuln: 0.3 } }, cfg: [['upg_phoenix'], []] },
  t_huge_hp125: { set: { upg_huge: { hpMul: 1.25 } }, cfg: [['upg_huge'], []] },
  t_huge_hp135: { set: { upg_huge: { hpMul: 1.35 } }, cfg: [['upg_huge'], []] },
  t_haymaker_15: { set: { upg_haymaker: { meleeDmgMul: 1.5 } }, cfg: [['upg_haymaker'], []] },
  t_haymaker_17: { set: { upg_haymaker: { meleeDmgMul: 1.7 } }, cfg: [['upg_haymaker'], []] },
  t_leech_035: { set: { upg_leech: { leech: 0.35 } }, cfg: [['upg_leech'], []] },
  t_glass_085: { set: { cur_glass_bones: { maxHpMul: 0.85 } }, cfg: [['cur_glass_bones'], []] },
  t_glass_080: { set: { cur_glass_bones: { maxHpMul: 0.8 } }, cfg: [['cur_glass_bones'], []] },
  t_phoenix_hp15_inv3: { set: { upg_phoenix: { reviveHp: 0.15, reviveInvuln: 0.3 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_hp20_inv0: { set: { upg_phoenix: { reviveHp: 0.2, reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_hp10_inv0: { set: { upg_phoenix: { reviveHp: 0.1, reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_m75_r20: { set: { upg_phoenix: { maxHpMul: 0.75, reviveHp: 0.2, reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_m65_r30: { set: { upg_phoenix: { maxHpMul: 0.65, reviveHp: 0.3, reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  t_phoenix_m60_r25: { set: { upg_phoenix: { maxHpMul: 0.6, reviveHp: 0.25, reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  t_combo_new: { set: { upg_phoenix: { reviveHp: 0.35 }, upg_huge: { hpMul: 1.25 }, upg_leech: { leech: 0.35 } }, cfg: [['upg_huge', 'upg_phoenix', 'upg_leech'], []] },
  t_phoenix_mirror_new: { set: { upg_phoenix: { reviveHp: 0.35 } }, cfg: [['upg_phoenix'], ['upg_phoenix']] },
  // Pass 3 (base is cards v2.1 data).
  p3_phoenix_inv005: { set: { upg_phoenix: { reviveInvuln: 0.05 } }, cfg: [['upg_phoenix'], []] },
  p3_huge_115: { set: { upg_huge: { hpMul: 1.15 } }, cfg: [['upg_huge'], []] },
  p3_huge_110: { set: { upg_huge: { hpMul: 1.1 } }, cfg: [['upg_huge'], []] },
  p3_haymaker_13: { set: { upg_haymaker: { meleeDmgMul: 1.3 } }, cfg: [['upg_haymaker'], []] },
  p3_leech_025: { set: { upg_leech: { leech: 0.25 } }, cfg: [['upg_leech'], []] },
  p3_sluggish_060: { set: { cur_sluggish: { speedMul: 0.6 } }, cfg: [['cur_sluggish'], []] },
  p3_sluggish_050: { set: { cur_sluggish: { speedMul: 0.5 } }, cfg: [['cur_sluggish'], []] },
  p3_leadboots_050: { set: { cur_lead_boots: { jumpHeightMul: 0.5 } }, cfg: [['cur_lead_boots'], []] },
  p3_feather_3: { set: { cur_featherweight: { knockTakenMul: 3 } }, cfg: [['cur_featherweight'], []] },
  p3_rusty_4: { set: { cur_rusty_shield: { blockCdMul: 4 } }, cfg: [['cur_rusty_shield'], []] },
  p3_kickback_5: { set: { cur_kickback: { recoilMul: 5 } }, cfg: [['cur_kickback'], []] },
  p3_slowhands_3: { set: { cur_slow_hands: { reloadMul: 3 } }, cfg: [['cur_slow_hands'], []] },
  p3_smallmag_033: { set: { cur_small_mag: { ammoMul: 0.34 } }, cfg: [['cur_small_mag'], []] },
};

if (process.argv[1]?.endsWith('loadout-run.ts')) {
  const n = Number(arg('n', '100'));
  const seed = Number(arg('seed', '21'));
  const out = arg('out', 'results/pass2/loadouts');
  const only = arg('only', '').split(',').filter(Boolean);
  const [sh, shN] = arg('shard', '0/1').split('/').map(Number);
  mkdirSync(out, { recursive: true });
  if (arg('cards', '') === 'ctx') { // cards-v2 numbers of the owner side (context cards.json), for the cards whose params the product code has a rule for
    const ctx = JSON.parse(readFileSync('/Users/astralex/projects/zama-s5/context/10-build/cards/cards.json', 'utf8')) as { cards: { id: string; params?: Record<string, number> }[] };
    for (const c of ctx.cards) {
      if (!c.params || !CARD_BY_ID[c.id]?.params) continue;
      if (!Object.keys(c.params).every((k) => hasRule(k))) { console.error('skip (no rule in product): ' + c.id); continue; }
      CARD_BY_ID[c.id].params = c.params;
    }
  }
  const tune = arg('tune', '0') === '1';
  const names = tune ? Object.keys(TUNES).filter((k) => !only.length || only.includes(k)) : Object.keys(CONFIGS).filter((k) => !only.length || only.includes(k));
  const lines: string[] = [];
  const total = n * ALL_MAPS.length;
  names.forEach((name, idx) => {
    if (idx % shN !== sh) return;
    const [a, b] = tune ? TUNES[name].cfg : CONFIGS[name];
    const saved: Record<string, Record<string, unknown>> = {};
    if (tune) for (const [id, kv] of Object.entries(TUNES[name].set)) { const row = CARD_BY_ID[id]; saved[id] = { ...(row.params ?? {}) }; Object.assign(row.params!, kv); }
    const fights = [];
    for (let i = 0; i < total; i++) fights.push(oneFight(i, mixSeed(seed, 1), a, b));
    if (tune) for (const [id, kv] of Object.entries(saved)) Object.assign(CARD_BY_ID[id].params!, kv);
    lines.push(JSON.stringify({ name, a, b, n: total, seed, fights }));
  });
  writeFileSync(`${out}/loadouts.shard${sh}of${shN}.jsonl`, lines.join('\n') + '\n');
  console.error(`shard ${sh}/${shN}: ${lines.length} configs`);
}
