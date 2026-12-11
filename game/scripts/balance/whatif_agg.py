#!/usr/bin/env python3
"""Compact comparison of match-run directories (rule what-ifs and draft policies). Usage: python3 whatif_agg.py DIR [DIR...]
Overhead model (Arena.ts): 0.55 s intro + 1.55 s kill-cam per battle, 1.05 s world banner per round; draft and settlement pauses 100 s."""
import glob, json, sys, os
import numpy as np
INTRO, DYING, WORLD, PAUSE = 0.55, 1.55, 1.05, 100.0
print('| run | matches | battles/match | fight s median | fight s p90 | total s median (+100 s pauses) | total p90 | share <= 300 s | battle s median | 3-3 ties | fight winner loses | hidden share | burns/match | seat0 wins | mean points total |')
print('|' + '---|' * 15)
for d in sys.argv[1:]:
    ms = []
    for f in sorted(glob.glob(d + '/*.jsonl')):
        for l in open(f): ms.append(json.loads(l))
    if not ms: continue
    N = len(ms)
    nb = np.array([len(m['battles']) for m in ms])
    ft = np.array([sum(b['time'] for b in m['battles']) for m in ms])
    tot = ft + nb * (INTRO + DYING) + 6 * WORLD + PAUSE
    bt = np.array([b['time'] for m in ms for b in m['battles']])
    ties = np.mean([m['wins'][0] == m['wins'][1] for m in ms])
    nt = [m for m in ms if m['wins'][0] != m['wins'][1]]
    flip = sum(1 for m in nt if (0 if m['wins'][0] > m['wins'][1] else 1) != m['winner']) / N
    hid = sum(sum(m['lines']['total']) - sum(m['lines']['roundPts']) for m in ms) / sum(sum(m['lines']['total']) for m in ms)
    burns = np.mean([len(m['burns']) for m in ms])
    s0 = np.mean([m['winner'] == 0 for m in ms])
    pts = np.mean([sum(m['lines']['total']) for m in ms])
    print(f"| {os.path.basename(d.rstrip('/'))} | {N} | {nb.mean():.1f} | {np.median(ft):.0f} | {np.percentile(ft, 90):.0f} | {np.median(tot):.0f} | {np.percentile(tot, 90):.0f} | {100 * np.mean(tot <= 300):.0f}% | {np.median(bt):.1f} | {100 * ties:.1f}% | {100 * flip:.2f}% | {100 * hid:.1f}% | {burns:.2f} | {100 * s0:.1f}% | {pts:.1f} |")
