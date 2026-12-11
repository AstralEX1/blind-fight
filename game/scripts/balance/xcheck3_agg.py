#!/usr/bin/env python3
"""Pass 3 cross-check aggregator (product killfacts.ts v2 vs harness maskV2). Usage: python3 xcheck3_agg.py results/pass3/x"""
import glob, json, sys, collections
d = sys.argv[1]
for mode in ('xv2_base', 'xv2_cards', 'xv2_weapons'):
    fights = kills = pk = hk = 0; diffs = []
    for f in sorted(glob.glob(f'{d}/{mode}.shard*.jsonl')):
        for l in open(f):
            r = json.loads(l); fights += 1; kills += r['kills']; pk += r['productKills']; hk += r['harnessKills']
            for x in r['diffs']:
                x.update(seed=r['seed'], map=r['map'], i=r['i'], loadout=r['loadout'], sw=r['startWeapon']); diffs.append(x)
    print(f'## {mode}: fights {fights}, kills compared {kills}, product records {pk}, harness records {hk}, disagreements {len(diffs)} ({100*len(diffs)/max(1,kills):.2f}%)')
    c = collections.Counter(b for x in diffs for b in x['bits']); print('  by bit:', dict(c))
    for b in c:
        ex = [x for x in diffs if b in x['bits']]
        dirn = collections.Counter('product' if (x['product'] >> {'MELEE':0,'BLAST':1,'WORLD':2,'CLOSE':3,'LONG':4,'VICTIM_AIR':5,'KILLER_AIR':6,'REBOUND':7,'BLOCK':8,'FLAWLESS':9}.get(b, 0)) & 1 else 'harness' for x in ex) if b not in ('SELFOUT_PRODUCT','SELFOUT_HARNESS','ORDER/SEAT') else {}
        srcs = collections.Counter(x['src'] for x in ex).most_common(4)
        e = ex[0]
        print(f'  {b}: {len(ex)} set-by {dict(dirn)} src {srcs}; example i={e["i"]} seed={e["seed"]} map={e["map"]} tick={e["tick"]} cause={e["cause"]} loadout={e["loadout"]} sinceFoeHit={e["h"].get("sinceFoeHit")}')
