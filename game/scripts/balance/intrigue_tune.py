#!/usr/bin/env python3
"""Intrigue tuning sweep on measured masks. Usage: python3 intrigue_tune.py DIR [variant] [n]"""
import sys, random, collections
import match_model as M
d = sys.argv[1]; v = sys.argv[2] if len(sys.argv) > 2 else 'v2'; n = int(sys.argv[3]) if len(sys.argv) > 3 else 20000
P = M.Pools(d, v, M.json.load(open(M.CARDS_PATH))['cards'])
C = dict(M.BASE)
rng = random.Random(11)
S = [M.play(rng, P, C, 'equal', 'tier', (0, 0, 0)) for _ in range(n)]
mk = collections.Counter(min(s['mk'][0], 9) for s in S); hit = collections.Counter(min(s['hitsOn'][0], 9) for s in S)
print(f"variant {v}, n={n}, random play, roundWin=4")
print("Mission kills counted (uncapped) distribution:", {k: round(mk[k] / n, 3) for k in sorted(mk)})
print("Hits on own Vulnerability distribution:", {k: round(hit[k] / n, 3) for k in sorted(hit)})
cum = lambda c, k: sum(c[x] for x in c if x <= k) / n
print("P(Mission kills <=0, <=1, <=2):", [round(cum(mk, k), 3) for k in (0, 1, 2)])
print("P(hits on me <=0, <=1, <=2):", [round(cum(hit, k), 3) for k in (0, 1, 2)])
def ev_allin(mult, failpen, thr, cap=3):
    g = 0; fail = 0
    for s in S:
        k = s['mk'][0]
        base = min(k, cap) * 2
        if k < thr: g += base - base  # keeps base, gains nothing extra
        else: g += base * (mult - 1)
        # failure pays the foe (modeled as holder minus): see ev below
    return g / n
print("\nAll In: gain = (mult-1) x Mission points when kills >= thr; foe gets failpen when kills < thr")
print("| mult | thr | fail pen | P(fail) | holder EV (own gain - foe gain) | P(own gain>=4) |")
print("|---|---|---|---|---|---|")
for mult in (2, 1.5):
    for thr in (1, 2, 3):
        for pen in (4, 3):
            ev = 0; fails = 0; ge4 = 0
            for s in S:
                k = s['mk'][0]; b = min(k, 3) * 2
                if k >= thr: g = b * (mult - 1)
                else: g = -pen; fails += 1
                ev += g; ge4 += (g >= 4)
            print(f"| x{mult} | {thr} | {pen} | {100*fails/n:.0f}% | {ev/n:+.2f} | {100*ge4/n:.0f}% |")
print("\nClean Sheet: bonus if hits on me <= H")
for H in (0, 1):
    for B in (4, 5, 6):
        p = cum(hit, H); print(f"  H={H} B={B}: P={100*p:.0f}% EV={B*p:.2f}")
print("\nJackpot uniform 0..J: EV =", {J: J / 2 for J in (5, 6, 7)})
print("Bounty (extra per Vulnerability hit by me on foe): EV = bonus x mean hits on foe =", {b: round(b * sum(k * hit[k] for k in hit) / n, 2) for b in (1, 2)})
