#!/usr/bin/env python3
"""Pass 3 loadout aggregator. Usage: python3 loadout3_agg.py DIR [DIR2 ...] [--base DIR] [--json out.json]
Per config: holder (fighter A) win rate with 95% CI (draw = 0.5), mean fight time vs base, self-outs of A and B per fight,
and mechanism counters per fight for A and B (shots, blocks, jumps, reloads, empty clicks, revives, edge hits, ground run px, air s)."""
import glob, json, sys, math
args = sys.argv[1:]
OUTJ = args[args.index('--json') + 1] if '--json' in args else None
dirs = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--json', '--base'))]
base_dir = args[args.index('--base') + 1] if '--base' in args else dirs[0]
def load(d):
    out = {}
    for f in sorted(glob.glob(f'{d}/loadouts.shard*.jsonl')):
        for l in open(f):
            if l.strip(): r = json.loads(l); out[r['name']] = r
    return out
R = {}
for d in dirs: R.update(load(d))
B = load(base_dir).get('base') or R.get('base')
bt = sum(x['time'] for x in B['fights']) / len(B['fights'])
KEYS = ['shot', 'block', 'jump', 'reload', 'empty', 'revive', 'edge', 'run', 'air']
J = {}
print(f'Base: A wins {100 * sum(x["res"] for x in B["fights"]) / len(B["fights"]):.1f}%, mean fight {bt:.2f} s, n={len(B["fights"])}\n')
print('| Config | A cards | B cards | A wins [95% CI] | time x base | self-out A / B per fight | A: shot block jump reload empty edge run(px) air(s) | B: same |')
print('|---|---|---|---|---|---|---|---|')
for name, r in R.items():
    f = r['fights']; n = len(f)
    p = sum(x['res'] for x in f) / n
    h = 1.96 * math.sqrt(p * (1 - p) / n)
    t = sum(x['time'] for x in f) / n
    soA = sum(x.get('selfOutA', 0) for x in f) / n; soB = sum(x.get('selfOutB', 0) for x in f) / n
    mA = {k: sum(x['cA'][k] for x in f) / n for k in KEYS} if 'cA' in f[0] else {}
    mB = {k: sum(x['cB'][k] for x in f) / n for k in KEYS} if 'cB' in f[0] else {}
    fmt = lambda m: ' '.join(f'{m[k]:.0f}' if k == 'run' else f'{m[k]:.2f}' for k in KEYS if k != 'revive') if m else ''
    J[name] = dict(a=r['a'], b=r['b'], n=n, win=p, lo=p - h, hi=p + h, time=t / bt, soA=soA, soB=soB, mA=mA, mB=mB)
    print(f'| {name} | {"+".join(r["a"]) or "-"} | {"+".join(r["b"]) or "-"} | {100 * p:.1f}% [{100 * (p - h):.1f}, {100 * (p + h):.1f}] | {t / bt:.2f} | {soA:.3f} / {soB:.3f} | {fmt(mA)} | {fmt(mB)} |')
if OUTJ: json.dump(J, open(OUTJ, 'w'), indent=1)
