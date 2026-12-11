// Draft policies for the pass-2 match harness. A policy sees only what the seat may see: the public pool of the draft in
// progress (card ids), the public cards both seats hold, and the seat's own secret cards.
// 'uniform' is a marker: match-run.ts then uses the shipped bot of the Match layer (uniform slot, ledger lockBot roll).
// The others read card values from values.json (measured by match_agg.py in the main run) and are proposals for the bot.
import { readFileSync, existsSync } from 'node:fs';
import type { Match } from '../../src/sim/match';
import type { Seat, SeatSecrets } from '../../src/sim/ledger';
import { seededRng } from '../../src/sim/pools';

export type Policy = (m: Match, seat: Seat, secrets: SeatSecrets, seed: number) => number | null;

interface Values { vuln: Record<string, number>; mission: Record<string, number>; intrigue: Record<string, number>; upgrade: Record<string, number> }
let V: Values | null = null;
function values(): Values {
  if (V) return V;
  const p = process.env.VALUES ?? 'scripts/balance/results/pass2/values.json';
  if (!existsSync(p)) throw new Error('values.json missing: run match_agg.py --values first (' + p + ')');
  V = JSON.parse(readFileSync(p, 'utf8')) as Values;
  return V;
}

const rnd = (seed: number, seat: Seat, round: number, salt = 0) => seededRng(seed, 300 + seat * 10 + round + salt * 100)();

/** Score of a shown card for this seat (higher = better for the picker; for a ban the caller negates). */
function score(m: Match, seat: Seat, id: string): number {
  const v = values();
  const cat = m.category;
  if (cat === 'vulnerability') return v.vuln[id] ?? 0; // hit rate: bad for the holder
  if (cat === 'mission') return v.mission[id] ?? 0;
  if (cat === 'intrigue') return v.intrigue[id] ?? 0;
  return v.upgrade[id] ?? 0; // upgrade (pp of battle win) or curse (negative pp)
}

function sample(w: number[], r: number): number {
  const s = w.reduce((a, b) => a + b, 0); let x = r * s;
  for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return i; }
  return w.length - 1;
}

/** Argmax of the value; ban = remove the worst card for the picker (Vulnerability: highest hit rate; Curse: lowest value). */
const greedy: Policy = (m, seat, _s, seed) => {
  const ids = m.shown();
  const cat = m.category;
  const sc = ids.map((id) => score(m, seat, id));
  if (cat === 'vulnerability') return sc.indexOf(Math.max(...sc)); // ban the card that hits most often
  if (cat === 'curse') return sc.indexOf(Math.min(...sc)); // ban the curse with the lowest (most negative) effect
  const best = Math.max(...sc);
  const top = sc.map((x, i) => (x === best ? i : -1)).filter((i) => i >= 0);
  return top[Math.floor(rnd(seed, seat, m.round) * top.length)];
};

/** Softmax over the value, temperature tau * spread of the shown values. tau 0 = greedy, large = uniform. */
const soft = (tau: number): Policy => (m, seat, s, seed) => {
  const ids = m.shown();
  const cat = m.category;
  let sc = ids.map((id) => score(m, seat, id));
  if (cat === 'vulnerability') sc = sc; // ban candidate weight = hit rate: ban high rates more often
  if (cat === 'curse') sc = sc.map((x) => -x);
  const sd = Math.sqrt(sc.reduce((a, x) => a + (x - sc.reduce((p, q) => p + q, 0) / sc.length) ** 2, 0) / sc.length) || 1;
  const mx = Math.max(...sc);
  const w = sc.map((x) => Math.exp((x - mx) / (tau * sd)));
  return sample(w, rnd(seed, seat, m.round));
};

/** Proposal for the shipped bot. Bans like a careful player (the card that hurts most). In a contested draft (same pick = burn) it
 *  takes a value-weighted choice but cuts the weight of the card a person is most likely to take (the top-valued one) to 15%. */
const dodge: Policy = (m, seat, s, seed) => {
  const cat = m.category;
  if (cat === 'vulnerability' || cat === 'curse') return greedy(m, seat, s, seed);
  const ids = m.shown();
  const sc = ids.map((id) => score(m, seat, id));
  const mean = sc.reduce((a, b) => a + b, 0) / sc.length;
  const sd = Math.sqrt(sc.reduce((a, x) => a + (x - mean) ** 2, 0) / sc.length) || 1;
  const mx = Math.max(...sc);
  const w = sc.map((x) => Math.exp((x - mx) / sd));
  w[sc.indexOf(mx)] *= 0.15;
  return sample(w, rnd(seed, seat, m.round));
};

/** Same bans as dodge. In a contested draft: never the top-valued card (the one a person is most likely to take), uniform over the other cards. */
const dodge0: Policy = (m, seat, s, seed) => {
  const cat = m.category;
  if (cat === 'vulnerability' || cat === 'curse') return greedy(m, seat, s, seed);
  const ids = m.shown();
  const sc = ids.map((id) => score(m, seat, id));
  const top = sc.indexOf(Math.max(...sc));
  const rest = ids.map((_, i) => i).filter((i) => i !== top);
  return rest[Math.floor(rnd(seed, seat, m.round) * rest.length)];
};

export const POLICIES: Record<string, Policy> = {
  dodge0,
  dodge,
  uniform: (m, seat, _s, seed) => Math.floor(rnd(seed, seat, m.round) * m.shown().length),
  greedy,
  soft1: soft(1), // proposal: value-weighted, still unpredictable
  human: soft(0.35), // model of a person who mostly takes the card that looks best
};
