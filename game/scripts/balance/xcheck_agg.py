#!/usr/bin/env python3
"""Aggregate the cross-check of product killfacts.ts vs harness killclass.ts (pass 2, part 1).
Usage: python3 xcheck_agg.py results/pass2/x"""
import glob, json, sys, collections
d = sys.argv[1]
for mode in ('x_base', 'x_cards', 'x_weapons'):
    fights = kills = pk = hk = 0
    diffs = []
    for f in sorted(glob.glob(f'{d}/{mode}.shard*.jsonl')):
        for l in open(f):
            r = json.loads(l)
            fights += 1; kills += r['kills']; pk += r['productKills']; hk += r['harnessKills']
            for x in r['diffs']:
                x['seed'] = r['seed']; x['map'] = r['map']; x['i'] = r['i']; x['loadout'] = r['loadout']; x['sw'] = r['startWeapon']
                diffs.append(x)
    print(f'## {mode}: fights {fights}, kills compared {kills}, product kill records {pk}, harness records {hk}, disagreements {len(diffs)}')
    c = collections.Counter()
    for x in diffs:
        for b in x['bits']: c[b] += 1
    print('  by bit:', dict(c))
    cc = collections.Counter(x['cause'] for x in diffs)
    print('  by cause product/harness:', dict(cc))
    for x in diffs[:12]:
        print('  ', {k: x[k] for k in ('i', 'seed', 'map', 'tick', 'bits', 'cause', 'src', 'dist', 'product', 'harness', 'killerHp', 'killerMaxHp')}, x['loadout'] if x['loadout'][0] else '', x['sw'])
