#!/usr/bin/env python3
"""Pass 3 threshold sweep for AIR_MIN and BLOCK_WINDOW. Input: crosscheck.ts --v2 --all output.
Usage: python3 sweep3_agg.py results/pass3/sweep"""
import json, glob, sys
A = []
for f in glob.glob(f'{sys.argv[1]}/*.jsonl'):
    for l in open(f): A += json.loads(l).get('all', [])
A = [a for a in A if a['vA'] is not None]; n = len(A)
B = {'MELEE': 0, 'BLAST': 1, 'WORLD': 2, 'CLOSE': 3, 'LONG': 4, 'VICTIM_AIR': 5, 'KILLER_AIR': 6, 'REBOUND': 7, 'BLOCK': 8, 'FLAWLESS': 9}
P = {'vul_clipped_wings': ['VICTIM_AIR'], 'vul_vertigo': ['WORLD', 'VICTIM_AIR'], 'vul_blindside': ['LONG', 'REBOUND', 'WORLD'], 'vul_dive_bombed': ['KILLER_AIR'], 'vul_parried': ['BLOCK'],
     'mis_skeet': ['VICTIM_AIR'], 'mis_trick_shot': ['LONG', 'KILLER_AIR', 'REBOUND'], 'mis_daredevil': ['KILLER_AIR', 'WORLD'], 'mis_dive_bomb': ['KILLER_AIR'], 'mis_riposte': ['BLOCK', 'REBOUND']}
print(f'Sweep: {n} kills. Product masks with VICTIM_AIR, KILLER_AIR, BLOCK recomputed from harness timers (first row = product thresholds).')
def mask(a, air, blk):
    if a['so']: return 0
    m = a['pm'] & ~((1 << 5) | (1 << 6) | (1 << 8))
    if a['vA'] >= air: m |= 1 << 5
    if a['kA'] >= air: m |= 1 << 6
    if a['blk'] or a['sb'] <= blk: m |= 1 << 8
    return m
prod = ' '.join(f"{c}={100 * sum(1 for a in A if any(a['pm'] >> B[f] & 1 for f in fs)) / n:.1f}" for c, fs in P.items())
print(f'PRODUCT MASKS: {prod}')
for air, blk in ((0.25, 3), (0.35, 3), (0.40, 3), (0.40, 2), (0.45, 2), (0.50, 2)):
    ms = [mask(a, air, blk) for a in A]
    row = ' '.join(f"{c}={100 * sum(1 for m in ms if any(m >> B[f] & 1 for f in fs)) / n:.1f}" for c, fs in P.items())
    print(f'AIR_MIN {air} BLOCK_WINDOW {blk}: {row}')
# LONG_RANGE sweep for Blindside (LONG | REBOUND | WORLD), AIR_MIN at the product value.
for lr in (120, 160, 200, 240):
    ms = []
    for a in A:
        m = mask(a, 0.25, 3) & ~(1 << 4)
        if not a['so'] and a['ranged'] and a['dist'] >= lr and not (a['pm'] >> 2 & 1): m |= 1 << 4
        ms.append(m)
    f = lambda fs: 100 * sum(1 for m in ms if any(m >> B[x] & 1 for x in fs)) / n
    print(f'LONG_RANGE {lr}: LONG={f(["LONG"]):.1f} vul_blindside={f(P["vul_blindside"]):.1f} mis_trick_shot={f(P["mis_trick_shot"]):.1f} mis_flawless(FLAWLESS|LONG)={f(["FLAWLESS", "LONG"]):.1f}')
