#!/usr/bin/env python3
"""Draft-policy comparison (pass 2, part 5). Usage: python3 pol_agg.py RESULTS_DIR   (reads RESULTS_DIR/pol_<seat0>_<seat1>/ and values.json)
For each run: burns per match, and for each seat the match win rate, mean value of the held cards (values.json, same units as the policies use),
and the seat-0 baseline from human:human so that the seat bias does not read as policy strength."""
import glob, json, sys, os, collections
import numpy as np
R = sys.argv[1]
V = json.load(open(R + '/values.json'))
KEY = {'vulnerability': 'vuln', 'mission': 'mission', 'intrigue': 'intrigue'}

def load(d):
    out = []
    for f in sorted(glob.glob(d + '/*.jsonl')):
        for l in open(f):
            if l.strip(): out.append(json.loads(l))
    return out

def held_value(m, s):
    h = m['held'][s]; v = 0.0
    # Mission value in points, Intrigue in margin points, Upgrade in pp of battle win (loadout runs). Scales differ: report them apart.
    return dict(mission=V['mission'].get(h.get('mission'), 0), intrigue=V['intrigue'].get(h.get('intrigue'), 0),
                upgrade=sum(V['upgrade'].get(u, 0) for u in m['upgrades'][s]))

rows = []
for d in sorted(glob.glob(R + '/pol_*')):
    name = os.path.basename(d)[4:]
    p0, p1 = name.split('_')
    ms = load(d)
    if not ms: continue
    N = len(ms)
    burns = collections.Counter(k.split(':')[1] for m in ms for k in m['burns'])
    bpm = sum(len(m['burns']) for m in ms) / N
    w0 = np.mean([m['winner'] == 0 for m in ms])
    hv = [[held_value(m, s) for m in ms] for s in (0, 1)]
    def mean(s, k): return np.mean([x[k] for x in hv[s]])
    rows.append((name, N, bpm, burns, w0, mean(0, 'mission'), mean(1, 'mission'), mean(0, 'intrigue'), mean(1, 'intrigue'), mean(0, 'upgrade'), mean(1, 'upgrade'),
                 np.mean([m['wins'][0] == m['wins'][1] for m in ms])))
print('| seat0 : seat1 | matches | burns / match (of 4 contested) | burn Mission | burn Upgrade | burn Intrigue | seat 0 wins match | Mission value s0 / s1 (pts) | Intrigue value s0 / s1 (margin pts) | Upgrade value s0 / s1 (pp) | 3-3 ties |')
print('|' + '---|' * 11)
for r in rows:
    name, N, bpm, b, w0, m0, m1, i0, i1, u0, u1, ties = r
    print(f"| {name.replace('_', ' : ')} | {N} | {bpm:.2f} | {100 * b['mission'] / N:.0f}% | {100 * b['upgrade'] / N / 2:.0f}% | {100 * b['intrigue'] / N:.0f}% | {100 * w0:.1f}% | {m0:.2f} / {m1:.2f} | {i0:.2f} / {i1:.2f} | {u0:.1f} / {u1:.1f} | {100 * ties:.1f}% |")
