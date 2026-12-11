#!/usr/bin/env python3
"""Aggregate loadout-run.ts output (pass 2, part 3). Usage: python3 loadout_agg.py DIR"""
import glob, json, sys, math, collections
import numpy as np
# Usage: loadout_agg.py DIR [DIR ...] [--base DIR]; every DIR is searched recursively for loadouts.shard*.jsonl. --base = the dir with the 'base' config.
argv = sys.argv[1:]
BASE = argv[argv.index('--base') + 1] if '--base' in argv else None
dirs = [a for i, a in enumerate(argv) if not a.startswith('--') and (i == 0 or argv[i - 1] != '--base')]
rows = {}
for D in dirs:
    for f in sorted(glob.glob(D + '/**/loadouts.shard*.jsonl', recursive=True)):
        for l in open(f):
            if l.strip():
                r = json.loads(l); rows[r['name']] = r
if 'base' not in rows and BASE:
    for f in sorted(glob.glob(BASE + '/loadouts.shard*.jsonl')):
        for l in open(f):
            if l.strip():
                r = json.loads(l)
                if r['name'] == 'base': rows['base'] = r
base = rows['base']
bt = np.array([x['time'] for x in base['fights']])
print(f'# Loadout runs: {len(rows) - 1} configs, {base["n"]} fights each (47 arenas x {base["n"] // 47}), seed {base["seed"]}, normal vs normal, seats swapped.')
print(f'Base (nothing vs nothing): A wins {np.mean([x["res"] for x in base["fights"]]):.3f} (expect 0.5), fight time mean {bt.mean():.1f} s, median {np.median(bt):.1f} s, p90 {np.percentile(bt, 90):.1f} s, timeouts {np.mean([x["timeout"] for x in base["fights"]]) * 100:.2f}%.\n')
hdr = '| config | A holds | B holds | A wins | 95% CI | time mean (s) | time p90 (s) | vs base time | timeouts | A kills by world | flag |'
print(hdr); print('|' + '---|' * 11)
def line(r):
    f = r['fights']; res = np.array([x['res'] for x in f]); n = len(res)
    p = res.mean(); se = math.sqrt(max(1e-9, (res - p).var() / n))
    t = np.array([x['time'] for x in f]); tmo = np.mean([x['timeout'] for x in f])
    ka = [x for x in f if x['killerA'] == 1]
    wk = np.mean([x['cause'] == 'world' for x in ka]) if ka else 0
    flags = []
    if p > 0.60: flags.append('A too strong')
    if p < 0.40: flags.append('A too weak')
    if t.mean() > 1.3 * bt.mean(): flags.append('slow fights')
    if t.mean() < 0.75 * bt.mean(): flags.append('short fights')
    if tmo > 0.03: flags.append('timeouts')
    if wk > 0.55: flags.append('world-kill heavy')
    return f"| {r['name']} | {', '.join(x.replace('upg_', '').replace('cur_', '') for x in r['a']) or '-'} | {', '.join(x.replace('upg_', '').replace('cur_', '') for x in r['b']) or '-'} | {p * 100:.1f}% | {100 * (p - 1.96 * se):.1f}..{100 * (p + 1.96 * se):.1f} | {t.mean():.1f} | {np.percentile(t, 90):.1f} | {t.mean() / bt.mean():.2f}x | {tmo * 100:.1f}% | {wk * 100:.0f}% | {', '.join(flags)} |"
groups = [('Upgrades', [k for k in rows if k.startswith('upg_')]), ('Curses', [k for k in rows if k.startswith('cur_')]), ('Combos', [k for k in rows if k.startswith('combo_')]), ('Tuned parameter sets (harness override, see loadout-run.ts TUNES)', [k for k in rows if k.startswith('t_')])]
for title, ks in groups:
    print(f'\n### {title}\n'); print(hdr); print('|' + '---|' * 11)
    for k in sorted(ks, key=lambda k: -np.mean([x['res'] for x in rows[k]['fights']])):
        print(line(rows[k]))
