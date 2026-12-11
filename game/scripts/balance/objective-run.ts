// Objective layer check, per objective, one fight at a time. From game/:
//   npx tsx scripts/balance/objective-run.ts --n 400 --seed 1 [--strength 1] [--skill normal] [--out scripts/balance/results]
// Table 1 (own): bot A holds objective o (layer on/off), bot B is a plain bot. Rate = share of fights in which A's kill meets o.
//   Objective 6 (bounced) is run twice: no card and with the `bouncy` card (a bounce card is needed to bank a shot).
// Table 2 (deny): bot F holds objective o with the layer on; bot X is plain or denies o. Rate = share of fights in which F's kill meets o.
// Same seeds, maps and sides in the on/off pair of each row. Both bots use the same skill preset.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Difficulty, ObjectivePlay } from '../../src/sim/bot';
import { OBJECTIVES } from '../../src/sim/killfacts';
import { ALL_MAPS, FightOut, fightKill } from './match';
import { Prop, mix, pct, wilson } from './stats';

const argv = process.argv.slice(2);
const flag = (name: string, def: string): string => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const n = Number(flag('n', '400'));
const seed = Number(flag('seed', '1'));
const strength = Number(flag('strength', '1'));
const skill = flag('skill', 'normal') as Difficulty;
const outDir = flag('out', 'scripts/balance/results');

interface Cell { done: Prop; win: Prop; seconds: number; timeouts: number }

function run(o: number, tag: number, builds: [string[], string[]], plays: [ObjectivePlay | null, ObjectivePlay | null]): Cell {
  let done = 0, wins = 0, secs = 0, timeouts = 0;
  for (let i = 0; i < n; i++) {
    const s = mix(seed, o, tag, i);
    const f: FightOut = fightKill(builds, (i & 1) === 1, ALL_MAPS[s % ALL_MAPS.length], s, [skill, skill], 60, 1, plays);
    if (f.facts.some((k) => k.killer === 0 && (k.mask & (1 << o)) !== 0)) done++;
    if (f.winner === 0) wins++;
    secs += f.seconds;
    if (f.timeout) timeouts++;
  }
  return { done: wilson(done, n), win: wilson(wins, n), seconds: secs / n, timeouts };
}
const cell = (c: Cell) => `${pct(c.done.p)} [${pct(c.done.lo)}, ${pct(c.done.hi)}]`;
const winCell = (c: Cell) => `${pct(c.win.p)} [${pct(c.win.lo)}, ${pct(c.win.hi)}]`;

const own: Record<string, { off: Cell; on: Cell }> = {};
const deny: Record<string, { off: Cell; on: Cell }> = {};
const lines: string[] = [];
const t0 = Date.now();
lines.push(`objective-run: n=${n} fights per cell, seed=${seed}, skill=${skill}, strength=${strength}`);
lines.push('');
lines.push('Own objective: A (objective o) vs plain B; layer off vs on for A');
lines.push('| id | objective | A cards | completion off | completion on | A win off | A win on |');
lines.push('|---|---|---|---|---|---|---|');
for (const ob of OBJECTIVES) {
  for (const cards of ob.id === 6 ? [[], ['bouncy']] : [[]]) {
    const off = run(ob.id, 1, [cards, []], [null, null]);
    const on = run(ob.id, 1, [cards, []], [{ obj: ob.id, strength }, null]);
    own[`${ob.id}${cards.length ? '+' + cards.join('+') : ''}`] = { off, on };
    lines.push(`| ${ob.id} | ${ob.name} | ${cards.join('+') || 'none'} | ${cell(off)} | ${cell(on)} | ${winCell(off)} | ${winCell(on)} |`);
  }
}
lines.push('');
lines.push('Deny: F (objective o, layer on) vs X; X plain vs X denies o');
lines.push('| id | objective | F completion, X plain | F completion, X denies | X win, plain | X win, denies |');
lines.push('|---|---|---|---|---|---|');
for (const ob of OBJECTIVES) {
  const f: ObjectivePlay = { obj: ob.id, strength };
  const off = run(ob.id, 2, [[], []], [f, null]);
  const on = run(ob.id, 2, [[], []], [f, { deny: ob.id, strength }]);
  deny[String(ob.id)] = { off, on };
  lines.push(`| ${ob.id} | ${ob.name} | ${cell(off)} | ${cell(on)} | ${pct(1 - off.win.p)} [${pct(1 - off.win.hi)}, ${pct(1 - off.win.lo)}] | ${pct(1 - on.win.p)} [${pct(1 - on.win.hi)}, ${pct(1 - on.win.lo)}] |`);
}
const secs = ((Date.now() - t0) / 1000).toFixed(0);
lines.push('');
lines.push(`(${secs} s)`);
console.log(lines.join('\n'));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'objective-play.json'), JSON.stringify({ n, seed, strength, skill, own, deny }, null, 2));
writeFileSync(join(outDir, 'objective-play.txt'), lines.join('\n') + '\n');
