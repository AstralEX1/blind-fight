// Balance harness CLI.
//   npx tsx scripts/balance/run.ts --suite <colors1|colors3|skill|draft|all> --n 400 --seed 1 --out <dir> [--workers 8] [--tuning tuning.json]
// See README.md. Fights are sharded over child processes (task i goes to worker i % workers).
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOT_PRESETS, BotSkill, rng } from '../../src/sim/bot';
import { BEATS, CARDS, CARD_BY_ID, CARD_TUNING, ELEMENTS, Element, drawRow, setCardTuning } from '../../src/sim/cards';
import { FxKind } from '../../src/sim/constants';
import { ROUNDS_MAPS } from '../../src/sim/maps-rounds';
import { WORLDS } from '../../src/sim/worlds';
import { MapData } from '../../src/sim/map';
import { FightResult, runFight } from './fight';

// ---------- configuration ----------
// "Colour" in tables below = element (fire / water / plant). Triangle: water > fire > plant > water.
type CardColor = Element;
const COLORS: Element[] = ELEMENTS;
// Mono builds: the last card decides the element; all three cards share it.
const MONO3: Record<Element, string[]> = {
  fire: ['boom', 'fireball', 'burn'],
  water: ['bounce', 'jet', 'freeze'],
  plant: ['seeds', 'grow', 'leech'],
};
const cardsOf = (c: Element) => CARDS.filter((x) => x.element === c).map((x) => x.id);
const ALL_IDS = CARDS.map((c) => c.id);
// colors1 = 9x9 single cards with the counter rule; neutral1 = the same with the rule off (counterMul 1);
// colors3 = 3-card mono builds; skill = hard bot with the beaten element vs normal bot with the winning element; draft = matches.
const SUITES = ['colors1', 'neutral1', 'colors3', 'skill', 'draft'] as const;
type Suite = (typeof SUITES)[number];
/** Draft: fights per round (a round is won by the first to this many fight wins). Set by --fpr. */
const FPR = Number(process.argv.includes('--fpr') ? process.argv[process.argv.indexOf('--fpr') + 1] : '1');

type Picker = 'random' | 'counter' | `lock:${Element}`;
interface Matchup {
  id: string;
  group: string; // sub-table the matchup belongs to
  a: string[];
  b: string[];
  skillA: 'normal' | 'hard';
  skillB: 'normal' | 'hard';
  n: number;
  pickA?: Picker; // draft only
  pickB?: Picker;
}

function buildMatchups(suite: Suite, n: number): Matchup[] {
  const out: Matchup[] = [];
  const fight = (id: string, group: string, a: string[], b: string[], skillA: 'normal' | 'hard' = 'normal', skillB: 'normal' | 'hard' = 'normal', nn = n) =>
    out.push({ id, group, a, b, skillA, skillB, n: nn });
  if (suite === 'colors1' || suite === 'neutral1') {
    for (const a of ALL_IDS) for (const b of ALL_IDS) fight(`${a}|${b}`, 'cards', [a], [b]);
    for (const b of ALL_IDS) fight(`${b}|none`, 'none', [b], ['none']);
  } else if (suite === 'colors3') {
    for (const x of COLORS) for (const y of COLORS) fight(`${x}|${y}`, 'mono3', MONO3[x], MONO3[y]);
  } else if (suite === 'skill') {
    fight('baseline: normal-none vs hard-none', 'baseline', ['none'], ['none'], 'normal', 'hard');
    for (const x of COLORS) {
      const y = BEATS[x];
      for (const a of cardsOf(x)) for (const b of cardsOf(y)) fight(`${x}>${y}:${a}|${b}`, `cards ${x}>${y}`, [a], [b], 'normal', 'hard');
      fight(`${x}>${y}:mono3`, `mono3 ${x}>${y}`, MONO3[x], MONO3[y], 'normal', 'hard');
    }
  } else {
    const pairs: [Picker, Picker][] = [['counter', 'random'], ['random', 'random'], ['lock:fire', 'random'], ['lock:water', 'random'], ['lock:plant', 'random']];
    for (const [pa, pb] of pairs) {
      const m: Matchup = { id: `${pa} vs ${pb}`, group: 'draft', a: [], b: [], skillA: 'normal', skillB: 'normal', n: Math.max(n, 400), pickA: pa, pickB: pb };
      out.push(m);
    }
  }
  return out;
}

// ---------- fights ----------
interface Rec {
  mi: number;
  w: number; // score of side A: 1, 0.5 (double KO), 0
  t: number;
  to: number;
  hp: [number, number]; // hp fraction of A, B at the end
  fx: [Partial<Record<FxKind, number>>, Partial<Record<FxKind, number>>]; // A, B
  sh: [number, number];
  hit: [number, number];
  // draft only
  picks?: [string[], string[]];
  rounds?: number;
}

/** Map pool: --maps rounds (10 ROUNDS/Stick Fight arenas, default) or --maps worlds (the game's world pool with mechanics). */
const MAPS_ARG = process.argv.includes('--maps') ? process.argv[process.argv.indexOf('--maps') + 1] : 'rounds';
const MAPS: MapData[] = MAPS_ARG === 'worlds' ? WORLDS.flatMap((w) => w.maps) : ROUNDS_MAPS.map((e) => e.map);
const mapFor = (k: number) => MAPS[((k % MAPS.length) + MAPS.length) % MAPS.length];

function oneFight(a: string[], b: string[], sa: BotSkill, sb: BotSkill, map: ReturnType<typeof mapFor>, seed: number, swapped: boolean): Rec {
  // Side A is player 0 unless swapped.
  const builds: [string[], string[]] = swapped ? [b, a] : [a, b];
  const skills: [BotSkill, BotSkill] = swapped ? [sb, sa] : [sa, sb];
  const r: FightResult = runFight({ map, builds, skills, seed });
  const ia = swapped ? 1 : 0;
  const ib = 1 - ia;
  const maxHp = (i: 0 | 1) => (i === 0 ? r.hp[0] : r.hp[1]);
  void maxHp;
  const aWon = r.winner === ia;
  return {
    mi: -1,
    w: r.draw ? 0.5 : aWon ? 1 : 0,
    t: r.time,
    to: r.timeout ? 1 : 0,
    hp: [r.hp[ia], r.hp[ib]],
    fx: [r.fx[ia], r.fx[ib]],
    sh: [r.shots[ia], r.shots[ib]],
    hit: [r.hits[ia], r.hits[ib]],
  };
}

function runTask(m: Matchup, mi: number, idx: number, seed: number): Rec {
  if (m.pickA) return runDraft(m, mi, idx, seed);
  const rec = oneFight(m.a, m.b, BOT_PRESETS[m.skillA], BOT_PRESETS[m.skillB], mapFor(Math.floor(idx / 2)), seed * 1000003 + idx, idx % 2 === 1);
  rec.mi = mi;
  return rec;
}

function pickIdx(kind: Picker, row: ReturnType<typeof drawRow>, opp: number | null, r: () => number): number {
  if (kind === 'random') return Math.floor(r() * row.length);
  if (kind === 'counter') {
    if (opp === null) return Math.floor(r() * row.length);
    const c = COLORS.find((col) => BEATS[col] === row[opp].element)!;
    return row.findIndex((x) => x.element === c);
  }
  return row.findIndex((x) => x.element === kind.slice(5));
}

/** Best of 3: before each round both get the same row and pick secretly; the build grows by 1 card per round. */
function runDraft(m: Matchup, mi: number, idx: number, seed: number): Rec {
  const r = rng(((seed * 7919 + mi * 104729 + idx * 31 + 17) >>> 0) || 1);
  const ba: string[] = [];
  const bb: string[] = [];
  let wa = 0;
  let wb = 0;
  let t = 0;
  let rounds = 0;
  const fx: Rec['fx'] = [{}, {}];
  for (let round = 0; round < 3 && wa < 2 && wb < 2; round++) {
    const row = drawRow(r);
    let ia: number;
    let ib: number;
    if (m.pickA === 'counter' && m.pickB !== 'counter') {
      ib = pickIdx(m.pickB!, row, null, r);
      ia = pickIdx('counter', row, ib, r);
    } else if (m.pickB === 'counter') {
      ia = pickIdx(m.pickA!, row, null, r);
      ib = pickIdx('counter', row, ia, r);
    } else {
      ia = pickIdx(m.pickA!, row, null, r);
      ib = pickIdx(m.pickB!, row, null, r);
    }
    ba.push(row[ia].id);
    bb.push(row[ib].id);
    // A round = fights until one side has FPR fight wins.
    let fa = 0;
    let fb = 0;
    let k = 0;
    while (fa < FPR && fb < FPR) {
      const map = mapFor(Math.floor(r() * MAPS.length));
      const f = oneFight(ba, bb, BOT_PRESETS.normal, BOT_PRESETS.normal, map, Math.floor(r() * 2147483647), (idx + round + k++) % 2 === 1);
      t += f.t;
      const won = f.w === 1 || (f.w === 0.5 && r() < 0.5);
      if (won) fa++; else fb++;
    }
    rounds++;
    if (fa > fb) wa++; else wb++;
  }
  return { mi, w: wa > wb ? 1 : 0, t, to: 0, hp: [0, 0], fx, sh: [0, 0], hit: [0, 0], picks: [ba, bb], rounds };
}

// ---------- statistics ----------
function wilson(score: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96;
  const p = score / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
function pctl(v: number[], q: number): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}
const f1 = (x: number) => x.toFixed(1);
const wrStr = (wr: number, lo: number, hi: number) => `${f1(wr * 100)} [${f1(lo * 100)}-${f1(hi * 100)}]`;

interface Cell {
  id: string;
  group: string;
  a: string[];
  b: string[];
  skillA: string;
  skillB: string;
  n: number;
  score: number;
  wr: number;
  lo: number;
  hi: number;
  meanT: number;
  p10: number;
  p50: number;
  p90: number;
  timeoutRate: number;
  drawRate: number;
  meanShots: [number, number];
  meanHits: [number, number];
  picks?: Record<string, number>[];
  meanRounds?: number;
}

interface VisAcc { fights: number; fired: number; fx: number; }
type VisMap = Record<string, VisAcc>;

function cellOf(m: Matchup, recs: Rec[]): Cell {
  const n = recs.length;
  const score = recs.reduce((a, r) => a + r.w, 0);
  const [lo, hi] = wilson(score, n);
  const ts = recs.map((r) => r.t);
  const c: Cell = {
    id: m.id, group: m.group, a: m.a, b: m.b, skillA: m.skillA, skillB: m.skillB, n, score,
    wr: n ? score / n : 0, lo, hi,
    meanT: mean(ts), p10: pctl(ts, 0.1), p50: pctl(ts, 0.5), p90: pctl(ts, 0.9),
    timeoutRate: mean(recs.map((r) => r.to)),
    drawRate: mean(recs.map((r) => (r.w === 0.5 ? 1 : 0))),
    meanShots: [mean(recs.map((r) => r.sh[0])), mean(recs.map((r) => r.sh[1]))],
    meanHits: [mean(recs.map((r) => r.hit[0])), mean(recs.map((r) => r.hit[1]))],
  };
  if (m.pickA) {
    c.meanRounds = mean(recs.map((r) => r.rounds ?? 0));
    c.picks = [0, 1].map((side) => {
      const cnt: Record<string, number> = { fire: 0, water: 0, plant: 0 };
      for (const r of recs) for (const id of r.picks![side]) cnt[CARD_BY_ID[id].element]++;
      return cnt;
    });
  }
  return c;
}

function visibility(m: Matchup[], recs: Rec[][]): VisMap {
  const vis: VisMap = {};
  for (const id of ALL_IDS) vis[id] = { fights: 0, fired: 0, fx: 0 };
  m.forEach((mm, i) => {
    if (mm.pickA) return;
    for (const r of recs[i]) {
      for (const side of [0, 1] as const) {
        for (const id of side === 0 ? mm.a : mm.b) {
          if (id === 'none') continue;
          const k = CARD_BY_ID[id].fx;
          const cnt = r.fx[side][k] ?? 0;
          const v = vis[id];
          v.fights++;
          if (cnt > 0) v.fired++;
          v.fx += cnt;
        }
      }
    }
  });
  return vis;
}

function pool(cells: Cell[]): { n: number; wr: number; lo: number; hi: number; meanT: number } {
  const n = cells.reduce((a, c) => a + c.n, 0);
  const score = cells.reduce((a, c) => a + c.score, 0);
  const [lo, hi] = wilson(score, n);
  return { n, wr: n ? score / n : 0, lo, hi, meanT: n ? cells.reduce((a, c) => a + c.meanT * c.n, 0) / n : 0 };
}

// ---------- reporting ----------
const csvCell = (v: string | number) => (typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
function mdTable(head: string[], rows: string[][]): string {
  return [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i === 0 ? ':--' : '--:')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n') + '\n';
}

interface SuiteOut { json: any; csv: Record<string, string>; md: string; flags: string[]; }

function flagCell(flags: string[], where: string, label: string, p: { wr: number; lo: number; hi: number }) {
  if (p.wr > 0.7 || p.wr < 0.3) flags.push(`${where}: ${label} win rate ${wrStr(p.wr, p.lo, p.hi)} outside 30-70`);
}

function report(suite: Suite, matchups: Matchup[], recs: Rec[][], meta: any): SuiteOut {
  const cells = matchups.map((m, i) => cellOf(m, recs[i]));
  const byId = new Map(cells.map((c) => [c.id, c]));
  const flags: string[] = [];
  const csv: Record<string, string> = {};
  let md = `## Suite ${suite}\n\nn per matchup = ${matchups[0]?.n}. Cells are win rate of the ROW side (side A), "wr% [95% Wilson CI]".\n\n`;
  const timeFlag = (where: string) => {
    for (const c of cells) if (c.meanT < 4 || c.meanT > 25) flags.push(`${where}: ${c.id} mean fight time ${f1(c.meanT)} s outside 4-25`);
  };
  const longRows = (): (string | number)[][] => [
    ['matchup', 'group', 'a', 'b', 'skillA', 'skillB', 'n', 'wr', 'lo', 'hi', 'meanT', 'p10', 'p50', 'p90', 'timeoutRate', 'drawRate'],
    ...cells.map((c) => [c.id, c.group, c.a.join('+'), c.b.join('+'), c.skillA, c.skillB, c.n, c.wr, c.lo, c.hi, c.meanT, c.p10, c.p50, c.p90, c.timeoutRate, c.drawRate]),
  ];
  csv[`${suite}-matchups.csv`] = toCsv(longRows());
  const allT = cells.map((c) => c.meanT);
  const extra: any = {};

  const visTable = (vis: VisMap, where: string): string => {
    const rows = ALL_IDS.map((id) => {
      const v = vis[id];
      const share = v.fights ? v.fired / v.fights : 0;
      if (v.fights && share < 0.6) flags.push(`${where}: card ${id} visibility ${f1(share * 100)}% < 60`);
      return [id, CARD_BY_ID[id].fx, String(v.fights), `${f1(share * 100)}%`, v.fights ? (v.fx / v.fights).toFixed(2) : '-'];
    });
    csv[`${suite}-visibility.csv`] = toCsv([['card', 'fx', 'fights_with_card', 'visibility', 'mean_fx_per_fight'], ...ALL_IDS.map((id, i) => [id, CARD_BY_ID[id].fx, vis[id].fights, vis[id].fights ? vis[id].fired / vis[id].fights : 0, vis[id].fights ? vis[id].fx / vis[id].fights : 0]).map((r) => r.map((x) => x))]);
    void rows;
    return mdTable(['card', 'fx', 'fights holding', 'visibility (fx fired >=1x)', 'mean fx / fight'], rows);
  };

  if (suite === 'colors1' || suite === 'neutral1') {
    if (suite === 'neutral1') md += `Counter rule OFF (counterMul = 1): raw card power only. Target: every cell 40-60, every card average 45-55.\n\n`;
    const cardCells = cells.filter((c) => c.group === 'cards');
    const mat = (id: string, j: string) => byId.get(`${id}|${j}`)!;
    // 9x9 card matrix
    const rows = ALL_IDS.map((a) => [`**${a}**`, ...ALL_IDS.map((b) => { const c = mat(a, b); return wrStr(c.wr, c.lo, c.hi); })]);
    md += `### Card matrix 9x9 (row card vs column card, 1 card each)\n\n` + mdTable(['row \\ col', ...ALL_IDS], rows) + '\n';
    csv['colors1-card-matrix.csv'] = toCsv([['row\\col', ...ALL_IDS], ...ALL_IDS.map((a) => [a, ...ALL_IDS.map((b) => mat(a, b).wr)])]);
    for (const a of ALL_IDS) for (const b of ALL_IDS) {
      const c = mat(a, b);
      if (a === b) { if (c.wr < 0.47 || c.wr > 0.53) flags.push(`colors1: mirror ${a} win rate ${wrStr(c.wr, c.lo, c.hi)} outside 47-53`); }
      else if (a < b) flagCell(flags, 'colors1', `${a} vs ${b}`, c);
    }
    // colour matrix: mean of card cells
    const colorPool: Record<string, ReturnType<typeof pool>> = {};
    for (const x of COLORS) for (const y of COLORS) {
      colorPool[`${x}|${y}`] = pool(cardCells.filter((c) => CARD_BY_ID[c.a[0]].element === x && CARD_BY_ID[c.b[0]].element === y));
    }
    md += `### Colour matrix 3x3 (mean of the 9 card cells per entry)\n\n` + mdTable(['row \\ col', ...COLORS], COLORS.map((x) => [`**${x}**`, ...COLORS.map((y) => { const p = colorPool[`${x}|${y}`]; return wrStr(p.wr, p.lo, p.hi); })])) + '\n';
    csv['colors1-color-matrix.csv'] = toCsv([['row\\col', ...COLORS], ...COLORS.map((x) => [x, ...COLORS.map((y) => colorPool[`${x}|${y}`].wr)])]);
    for (const x of COLORS) for (const y of COLORS) if (x < y) flagCell(flags, 'colors1 colour', `${x} vs ${y}`, colorPool[`${x}|${y}`]);
    // card average vs all cards (incl. mirror) and vs none
    const none = cells.filter((c) => c.group === 'none');
    const avgRows = ALL_IDS.map((a) => {
      const p = pool(cardCells.filter((c) => c.a[0] === a));
      const nn = byId.get(`${a}|none`)!;
      flagCell(flags, 'colors1', `${a} vs none`, nn);
      return [`**${a}**`, wrStr(p.wr, p.lo, p.hi), wrStr(nn.wr, nn.lo, nn.hi), f1(nn.meanT)];
    });
    md += `### Per card: average win rate vs the 9 cards, and vs no cards\n\n` + mdTable(['card', 'avg vs 9 cards', 'vs none', 'mean time vs none (s)'], avgRows) + '\n';
    csv['colors1-card-averages.csv'] = toCsv([['card', 'avg_wr', 'vs_none_wr'], ...ALL_IDS.map((a) => [a, pool(cardCells.filter((c) => c.a[0] === a)).wr, byId.get(`${a}|none`)!.wr])]);
    // Fight time
    const tc = cardCells;
    md += `### Fight time\n\nCard matrix: mean ${f1(mean(tc.map((c) => c.meanT)))} s, p10/p50/p90 of cell means ${f1(pctl(tc.map((c) => c.meanT), 0.1))}/${f1(pctl(tc.map((c) => c.meanT), 0.5))}/${f1(pctl(tc.map((c) => c.meanT), 0.9))} s; timeout rate ${f1(mean(tc.map((c) => c.timeoutRate)) * 100)}%. Vs none: mean ${f1(mean(none.map((c) => c.meanT)))} s.\n\n`;
    const trows = ALL_IDS.map((a) => { const cs = cardCells.filter((c) => c.a[0] === a); return [`**${a}**`, f1(mean(cs.map((c) => c.meanT))), f1(mean(cs.map((c) => c.p10))), f1(mean(cs.map((c) => c.p50))), f1(mean(cs.map((c) => c.p90))), f1(mean(cs.map((c) => c.timeoutRate)) * 100) + '%']; });
    md += mdTable(['card (as row, vs 9 cards)', 'mean s', 'p10', 'p50', 'p90', 'timeouts'], trows) + '\n';
    timeFlag('colors1');
    const vis = visibility(matchups, recs);
    md += `### Card visibility (share of fights, over all colors1 fights, in which the holder's fx fired at least once)\n\n` + visTable(vis, 'colors1') + '\n';
    extra.visibility = vis;
    extra.colorMatrix = colorPool;
  } else if (suite === 'colors3') {
    const g = (x: string, y: string) => byId.get(`${x}|${y}`)!;
    md += `Mono builds: ${COLORS.map((x) => `${x} = ${MONO3[x].join('+')}`).join(', ')}.\n\n`;
    md += mdTable(['row \\ col', ...COLORS], COLORS.map((x) => [`**${x}**`, ...COLORS.map((y) => { const c = g(x, y); return wrStr(c.wr, c.lo, c.hi); })])) + '\n';
    csv['colors3-matrix.csv'] = toCsv([['row\\col', ...COLORS], ...COLORS.map((x) => [x, ...COLORS.map((y) => g(x, y).wr)])]);
    for (const x of COLORS) for (const y of COLORS) {
      const c = g(x, y);
      if (x === y) { if (c.wr < 0.47 || c.wr > 0.53) flags.push(`colors3: mirror ${x} win rate ${wrStr(c.wr, c.lo, c.hi)} outside 47-53`); }
      else if (x < y) flagCell(flags, 'colors3', `${x} vs ${y}`, c);
    }
    md += mdTable(['matchup', 'mean s', 'p10', 'p50', 'p90', 'timeouts'], cells.map((c) => [c.id, f1(c.meanT), f1(c.p10), f1(c.p50), f1(c.p90), f1(c.timeoutRate * 100) + '%'])) + '\n';
    timeFlag('colors3');
    const vis = visibility(matchups, recs);
    md += `### Card visibility (3-card mono builds)\n\n` + visTable(vis, 'colors3') + '\n';
    extra.visibility = vis;
  } else if (suite === 'skill') {
    md += `Colour triangle: ${COLORS.map((x) => `${x} beats ${BEATS[x]}`).join(', ')}. Side A = the countering colour X with a NORMAL bot; side B = the countered colour Y with a HARD bot. Skill must still decide: the check passes when the HARD bot with the countered colour wins >= 55% (A <= 45%).\n\n`;
    const rows: string[][] = [];
    const base = cells.find((c) => c.group === 'baseline')!;
    rows.push(['baseline: normal-none vs hard-none (A = normal)', wrStr(base.wr, base.lo, base.hi), String(base.n), f1(base.meanT), '-']);
    const checks: any[] = [];
    for (const x of COLORS) {
      const y = BEATS[x];
      for (const [label, grp] of [['1-card', `cards ${x}>${y}`], ['3-card mono', `mono3 ${x}>${y}`]] as const) {
        const cs = cells.filter((c) => c.group === grp);
        const p = pool(cs);
        // Playbook rule: the HARD bot with the countered colour must still win >= 55%, so A must win <= 45%.
        const ok = p.wr <= 0.45;
        if (!ok) flags.push(`skill: ${y} (hard, countered) vs ${x} (normal, counter), ${label}: hard bot wins only ${f1(100 - p.wr * 100)}% < 55`);
        rows.push([`${x} (normal) vs ${y} (hard), ${label}`, wrStr(p.wr, p.lo, p.hi), String(p.n), f1(p.meanT), ok ? 'PASS' : 'FAIL']);
        checks.push({ x, y, label, ...p, pass: ok });
      }
    }
    md += mdTable(['matchup (A = counter colour, normal bot)', 'A wr% [CI]', 'fights', 'mean s', 'hard bot wins >= 55%'], rows) + '\n';
    for (const x of COLORS) {
      const y = BEATS[x];
      const cs = cells.filter((c) => c.group === `cards ${x}>${y}`);
      const xs = cardsOf(x);
      const ys = cardsOf(y);
      md += `#### ${x} (normal) > ${y} (hard), 1-card cells\n\n` + mdTable(['row (A) \\ col (B)', ...ys], xs.map((a) => [`**${a}**`, ...ys.map((b) => { const c = cs.find((q) => q.a[0] === a && q.b[0] === b)!; return wrStr(c.wr, c.lo, c.hi); })])) + '\n';
    }
    timeFlag('skill');
    extra.checks = checks;
  } else {
    md += `Fights per round: ${FPR} (a round is won by the first to ${FPR} fight wins). Best of 3 rounds (stops at 2 wins). Before each round both players see the SAME row (1 fire, 1 water, 1 plant, random cards) and pick secretly; the build grows by 1 card per round; every round is one normal-vs-normal fight on a random map, sides alternate. Win rate = share of matches won by the first-listed picker. 'counter' knows the opponent's pick of the round and takes the colour that beats it (${COLORS.map((x) => `${x}>${BEATS[x]}`).join(', ')}).\n\n`;
    md += mdTable(['picker A vs picker B', 'matches', 'A match wr% [CI]', 'mean rounds', 'A picks F/W/P', 'B picks F/W/P'],
      cells.map((c) => [c.id, String(c.n), wrStr(c.wr, c.lo, c.hi), c.meanRounds!.toFixed(2), COLORS.map((k) => c.picks![0][k]).join('/'), COLORS.map((k) => c.picks![1][k]).join('/')])) + '\n';
    for (const c of cells) {
      if (c.id.startsWith('random vs random') && (c.wr < 0.47 || c.wr > 0.53)) flags.push(`draft: random vs random ${wrStr(c.wr, c.lo, c.hi)} outside 47-53`);
      if (c.id.startsWith('counter') && c.wr < 0.55) flags.push(`draft: counter vs random only ${wrStr(c.wr, c.lo, c.hi)} < 55 (counter-picking does not pay)`);
      if (c.id.startsWith('lock') && (c.wr > 0.6 || c.wr < 0.4)) flags.push(`draft: ${c.id} ${wrStr(c.wr, c.lo, c.hi)} outside 40-60 (colour lock too strong/weak)`);
    }
    md += `Mean match length ${f1(mean(cells.map((c) => c.meanT)))} s (sum of fights).\n\n`;
  }
  md += `Mean fight time over all matchups of this suite: ${f1(mean(allT))} s.\n\n`;
  const json = { suite, ...meta, cells, ...extra, flags };
  return { json, csv, md, flags };
}

// ---------- main ----------
function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

function loadTuning(): any {
  const p = arg('tuning');
  return p ? JSON.parse(readFileSync(resolve(p), 'utf8')) : null;
}

async function main() {
  const seed = Number(arg('seed', '1'));
  const n = Number(arg('n', '400'));
  const suiteArg = arg('suite', 'all')!;
  const workers = Number(arg('workers', '8'));
  let tuning = loadTuning();
  if (suiteArg === 'neutral1') tuning = { ...(tuning ?? {}), rule: { counterMul: 1 } };
  if (tuning) setCardTuning(tuning);

  const wk = arg('worker');
  if (wk !== undefined) {
    // child: run shard wk of `workers` for one suite
    const suite = suiteArg as Suite;
    const ms = buildMatchups(suite, Number(arg('suiteN', String(n))));
    const k = Number(wk);
    const out: Rec[] = [];
    let i = 0;
    const t0 = Date.now();
    ms.forEach((m, mi) => {
      for (let idx = 0; idx < m.n; idx++, i++) {
        if (i % workers !== k) continue;
        out.push(runTask(m, mi, idx, seed));
      }
    });
    writeFileSync(arg('shardOut')!, JSON.stringify(out));
    console.error(`  worker ${k}/${workers} ${suite}: ${out.length} tasks in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    return;
  }

  const outDir = resolve(arg('out', 'balance-out')!);
  mkdirSync(join(outDir, '.shards'), { recursive: true });
  const suites: Suite[] = suiteArg === 'all' ? [...SUITES] : [suiteArg as Suite];
  for (const s of suites) if (!SUITES.includes(s)) throw new Error(`unknown suite ${s}; use ${SUITES.join('|')}|all`);
  let sha = 'unknown';
  try { sha = execSync('git rev-parse HEAD', { cwd: fileURLToPath(new URL('.', import.meta.url)) }).toString().trim(); } catch { /* not a repo */ }
  const nOver = arg('colors1-n');
  const self = fileURLToPath(import.meta.url);
  const summary: string[] = [];
  const allFlags: string[] = [];
  const t0 = Date.now();
  const timings: Record<string, number> = {};

  for (const suite of suites) {
    const sn = suite === 'colors1' && nOver ? Number(nOver) : n;
    const ms = buildMatchups(suite, sn);
    const total = ms.reduce((a, m) => a + m.n, 0);
    console.error(`[${suite}] ${ms.length} matchups, ${total} tasks, ${workers} workers`);
    const ts = Date.now();
    const shardFiles = Array.from({ length: workers }, (_, k) => join(outDir, '.shards', `${suite}-${k}.json`));
    await Promise.all(shardFiles.map((f, k) => new Promise<void>((res, rej) => {
      const args = ['tsx', self, '--worker', String(k), '--workers', String(workers), '--suite', suite, '--n', String(n), '--suiteN', String(sn), '--seed', String(seed), '--shardOut', f];
      if (arg('tuning')) args.push('--tuning', resolve(arg('tuning')!));
      args.push('--fpr', String(FPR), '--maps', MAPS_ARG);
      const ch = spawn('npx', args, { stdio: ['ignore', 'inherit', 'inherit'] });
      ch.on('exit', (c) => (c === 0 ? res() : rej(new Error(`worker ${k} exited ${c}`))));
    })));
    const recs: Rec[][] = ms.map(() => []);
    for (const f of shardFiles) for (const r of JSON.parse(readFileSync(f, 'utf8')) as Rec[]) recs[r.mi].push(r);
    for (const [i, m] of ms.entries()) if (recs[i].length !== m.n) throw new Error(`matchup ${m.id}: ${recs[i].length} of ${m.n} results`);
    timings[suite] = (Date.now() - ts) / 1000;
    const meta = {
      n: sn, seed, workers, command: process.argv.join(' '), gitSha: sha, tuning: JSON.parse(JSON.stringify(CARD_TUNING)),
      tuningOverride: tuning, wallSeconds: timings[suite], date: new Date().toISOString(),
    };
    const rep = report(suite, ms, recs, meta);
    writeFileSync(join(outDir, `${suite}.json`), JSON.stringify(rep.json, null, 1));
    for (const [name, text] of Object.entries(rep.csv)) writeFileSync(join(outDir, name), text);
    summary.push(rep.md);
    allFlags.push(...rep.flags);
    console.error(`[${suite}] done in ${timings[suite].toFixed(0)} s, ${rep.flags.length} flags`);
  }
  const wall = (Date.now() - t0) / 1000;
  const head = `# Balance run\n\n- command: \`${process.argv.slice(1).join(' ')}\`\n- git sha: ${sha}\n- seed: ${seed}, n: ${n}${nOver ? `, colors1 n: ${nOver}` : ''}, workers: ${workers}\n- maps: ${MAPS_ARG} (${MAPS.length})\n- bots: BOT_PRESETS.normal unless stated; fight cap 60 s (timeout = higher HP fraction wins)\n- tuning: ${tuning ? JSON.stringify(tuning) : 'defaults (CARD_TUNING in src/sim/cards.ts)'}\n- wall time: ${wall.toFixed(0)} s (${Object.entries(timings).map(([k, v]) => `${k} ${v.toFixed(0)} s`).join(', ')})\n- note: with n=400 a win rate has a 95% CI of about +-4.9 pp, so the 47-53 mirror flag fires by chance in roughly 1 of 3 mirrors.\n\n`;
  const flagMd = `## Flags (${allFlags.length})\n\nRules: cell > 70% or < 30%; mirror outside 47-53; skill check < 55%; card visibility < 60%; mean fight time outside 4-25 s.\n\n${allFlags.length ? allFlags.map((f) => `- ${f}`).join('\n') : '- none'}\n\n`;
  writeFileSync(join(outDir, 'summary.md'), head + flagMd + summary.join('\n'));
  console.error(`wrote ${join(outDir, 'summary.md')} (wall ${wall.toFixed(0)} s)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
void existsSync;
