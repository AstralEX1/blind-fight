"""Kill-fact definitions and card patterns that match_model.py can evaluate.
v1 = CARDS.md as delivered by A2 (thresholds of section 2, patterns of section 3).
v2 = A5 proposal from pass 1 (see context/10-build/cards/BALANCE.md section 6). Facts are measured at the START of the kill step.
Threshold keys: close/long in px (tile = 40 px), block/flaw as in facts_agg.py, air_min = seconds of continuous air time at the start of the step,
air_nowall = wall slide does not count as air, dist_nonworld = CLOSE and LONG apply to gun, melee and blast kills only (a world kill has no kill distance).
"""
from facts_agg import DEF

V2_T = dict(DEF, close=60, long=90, block=2.0, flaw=0.6, air_min=0.4, air_nowall=True, dist_nonworld=True)

VARIANTS = {
    'v1': dict(thresholds=dict(DEF), patterns={}),
    'v2': dict(thresholds=V2_T, patterns={
        'mis_daredevil': ['LONG', 'KILLER_AIR'],
        'vul_blindside': ['LONG', 'REBOUND', 'BLAST'],
    }),
}
