// Small statistics helpers for the draft balance runner.

export interface Prop { k: number; n: number; p: number; lo: number; hi: number }

/** Wilson 95% interval for k successes in n trials. */
export function wilson(k: number, n: number): Prop {
  if (n === 0) return { k, n, p: NaN, lo: NaN, hi: NaN };
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { k, n, p, lo: c - h, hi: c + h };
}

export interface Mean { n: number; mean: number; sd: number; lo: number; hi: number }

/** Normal-approximation 95% interval of the mean. */
export function meanCI(xs: number[]): Mean {
  const n = xs.length;
  if (n === 0) return { n, mean: NaN, sd: NaN, lo: NaN, hi: NaN };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const h = (1.96 * sd) / Math.sqrt(n);
  return { n, mean, sd, lo: mean - h, hi: mean + h };
}

export function percentile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

export const pct = (x: number, d = 1): string => (Number.isFinite(x) ? (100 * x).toFixed(d) + '%' : 'n/a');
export const propStr = (p: Prop): string => (p.n ? `${pct(p.p)} [${pct(p.lo)}, ${pct(p.hi)}] n=${p.n}` : 'n/a');

/** Seed mixer (32-bit). */
export function mix(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) {
    h ^= x >>> 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}
