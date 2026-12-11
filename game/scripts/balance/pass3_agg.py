#!/usr/bin/env python3
"""Pass 3 match aggregator (cards v2.1, feat/blind-fight d41909d). Reads DIR/*.jsonl from match-run.ts.
Usage: python3 pass3_agg.py DIR [--json out.json]
Re-settles every match in Python with the v2.1 formulas of local-ledger.ts and checks the result against the ledger lines,
then reports: seat fairness, hidden share and upsets by roundWin, card rates, Intrigue, wire checks, match length."""
import glob, json, sys, collections, os, math
import numpy as np

args = sys.argv[1:]
D = args[0]
OUTJ = args[args.index('--json') + 1] if '--json' in args else None
data = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/sim/cards-data.json')))
S0 = data['scoring']
BIT = {f['id']: f['bit'] for f in data['killFacts']}
CARD = {c['id']: c for c in data['cards']}
PM = {}
for cid, c in CARD.items():
    if 'pattern' in c:
        m = 0
        for f in c['pattern']['anyOf']: m |= 1 << BIT[f]
        PM[cid] = m
VUL = sorted([c['id'] for c in data['cards'] if c['category'] == 'vulnerability'], key=lambda i: CARD[i]['dealIndex'])
MIS = sorted([c['id'] for c in data['cards'] if c['category'] == 'mission'], key=lambda i: CARD[i]['dealIndex'])
INT = sorted([c['id'] for c in data['cards'] if c['category'] == 'intrigue' and c.get('dealIndex') is not None], key=lambda i: CARD[i]['dealIndex'])

matches = []
for f in sorted(glob.glob(f'{D}/*.jsonl')):
    for l in open(f):
        if l.strip(): matches.append(json.loads(l))
N = len(matches)

def recs(m):
    """(round, killer, victim, mask, selfOut) per record, in order."""
    out = []
    for b in m['battles']:
        for j in range(len(b['masks'])):
            out.append((b['round'], b['killers'][j], b['victims'][j], b['masks'][j], b['selfOut'][j]))
    return out

def settle(m, held, R, S=S0):
    hits = [0, 0]; mk = [0, 0]; mk6 = [0, 0]; last = None
    for rd, k, v, mask, so in R:
        if so: continue
        if PM.get(held[v].get('vulnerability'), 0) & mask: hits[v] += 1
        if rd >= 2 and PM.get(held[k].get('mission'), 0) & mask:
            mk[k] += 1
            if rd == S['rounds']: mk6[k] += 1
        last = k
    wins = m['wins']
    H = lambda s, i: held[s].get('intrigue') == i
    tot = [0, 0]; rp = [0, 0]; vu = [0, 0]; mi = [0, 0]; bo = [0, 0]
    for p in (0, 1):
        q = 1 - p
        paid = hits[q] - (1 if H(q, 'int_insurance') and hits[q] > 0 else 0)
        vu[p] = paid * (S['vulnHit'] + S['bountyBonus'] if H(p, 'int_bounty') else S['vulnHit'])
        cap = S['missionCapSabotaged'] if H(q, 'int_sabotage') else S['missionCap']
        mi[p] = min(mk[p], cap) * S['missionKill'] * (2 if H(p, 'int_all_in') and mk6[p] > 0 else 1)
        bo[p] = ((S['comeback'] if H(p, 'int_comeback') and wins[p] < wins[q] else 0)
                 + (S['finalBlow'] if H(p, 'int_final_blow') and last == p else 0)
                 + (S['cleanSheet'] if H(p, 'int_clean_sheet') and hits[p] <= S['cleanSheetMaxHits'] else 0)
                 + (S['jackpot'] if H(p, 'int_jackpot') and m['jackpot'][p] else 0)
                 + (S['allInFail'] if H(q, 'int_all_in') and mk6[q] == 0 else 0))
        rp[p] = S['roundWin'] * wins[p]
        tot[p] = rp[p] + vu[p] + mi[p] + bo[p]
    if tot[0] != tot[1]: w = 0 if tot[0] > tot[1] else 1
    elif wins[0] != wins[1]: w = 0 if wins[0] > wins[1] else 1
    else: w = m['roundWinners'][-1]
    return dict(total=tot, roundPts=rp, vuln=vu, mission=mi, bonus=bo, hitsOn=hits, missionKills=mk, r6=mk6, winner=w)

def ci(k, n):
    if n == 0: return (0, 0, 0)
    p = k / n; h = 1.96 * math.sqrt(p * (1 - p) / n)
    return (100 * p, 100 * (p - h), 100 * (p + h))
def fci(k, n): p, a, b = ci(k, n); return f'{p:.1f}% [{a:.1f}, {b:.1f}]'
def pct(x, d=1): return f'{100 * x:.{d}f}%'
def q(a, p): return float(np.percentile(a, p))

out = []; P = out.append; J = {'N': N}
P(f'# Pass 3 match report: {N} matches, files {D}\n')

# ---- validation ----
RR = [recs(m) for m in matches]
SET = [settle(m, m['held'], r) for m, r in zip(matches, RR)]
bad = sum(1 for m, s in zip(matches, SET) if s['total'] != m['lines']['total'] or s['winner'] != m['winner'])
P(f'Re-settlement in Python vs LocalLedger: {N - bad} of {N} agree (totals and winner).\n')
J['settle_agree'] = N - bad

# ---- wire: bit 14, reserved bits, 4-record cap ----
nrec = so = bad14 = badres = 0; lens = collections.Counter(); selfkill_bits = 0
for m, R in zip(matches, RR):
    flat = [x for x in R]
    packed = [u for rep in m['reports'] for u in rep['packed']]
    if len(packed) != len(flat): bad14 += 1000000
    for u, (rd, k, v, mask, s) in zip(packed, flat):
        nrec += 1
        if (u >> 10) & 0xF: badres += 1
        b14 = (u >> 14) & 1; facts = u & 0x3FF; kil = (u >> 15) & 1
        if s: so += 1
        if b14 != (1 if s else 0) or (b14 and facts) or kil != k or (not s and facts != mask): bad14 += 1
    for rep in m['reports']: lens[len(rep['packed'])] += 1
P('## Wire checks (bit 14 and the 4-record cap)\n')
P(f'- Records: {nrec}; self-out records (bit 14 = 1): {so} ({pct(so / nrec)}).')
P(f'- Records that break the rule (bit 14 set iff selfOut, facts 0 when bit 14 is set, bit 15 = credited seat, facts = sim mask): {bad14}. Reserved bits 10-13 set: {badres}.')
P(f'- Records per round report: ' + ', '.join(f'{k}: {v}' for k, v in sorted(lens.items())) + f'. Max = {max(lens)}.')
J['wire'] = dict(records=nrec, selfOut=so, bad=bad14, reserved=badres, perReport=dict(lens))

# ---- seat fairness ----
mw0 = sum(1 for m in matches if m['winner'] == 0)
rw0 = sum(m['roundWinners'].count(0) for m in matches); rn = 6 * N
b0 = b1 = dbl = draw = 0
arena = collections.defaultdict(lambda: [0, 0, 0, 0, 0.0])  # w0, w1, dbl, n, time
side = {True: [0, 0], False: [0, 0]}
for m in matches:
    for b in m['battles']:
        p0, p1 = b['points']; a = arena[b['map']]; a[3] += 1; a[4] += b['time']
        if p0 and p1: dbl += 1; a[2] += 1
        elif p0: b0 += 1; a[0] += 1; side[b['spawnLeft0']][0] += 1
        elif p1: b1 += 1; a[1] += 1; side[b['spawnLeft0']][1] += 1
        else: draw += 1
fst = [t for m in matches for t in m['firstScorerTies']]
P('\n## Seat fairness (seat 0 = the match seat that the bot draft and settlement call seat A)\n')
P(f'- Matches won by seat 0: {fci(mw0, N)}.')
P(f'- Rounds won by seat 0: {fci(rw0, rn)}.')
P(f'- Decided battles won by seat 0: {fci(b0, b0 + b1)} (of {b0 + b1}); double kills {dbl}, no-point battles {draw}.')
P(f'- Seat 0 spawned left: wins {fci(side[True][0], sum(side[True]))}; spawned right: {fci(side[False][0], sum(side[False]))}.')
P(f'- Rounds decided by the first-scorer rule after a 2-2 double kill: {len(fst)} ({pct(len(fst) / rn, 2)} of rounds); seat 0 won {sum(1 for t in fst if t["winner"] == 0)} of them.')
J['seat'] = dict(match=ci(mw0, N), round=ci(rw0, rn), battle=ci(b0, b0 + b1), dbl=dbl, firstScorer=len(fst), firstScorer0=sum(1 for t in fst if t['winner'] == 0))
rows = []
for name, (w0, w1, d, n, t) in arena.items():
    rows.append((name, w0, w1, d, n, t / n))
P('\nPer arena, battles in full matches (seat-0 share of decided battles, 95% CI; arenas outside 40-60% flagged):\n')
P('| Arena | battles | seat 0 wins | double | mean fight s | flag |'); P('|---|---|---|---|---|---|')
J['arena'] = {}
for name, w0, w1, d, n, t in sorted(rows, key=lambda r: -r[1] / max(1, r[1] + r[2])):
    p, lo, hi = ci(w0, w0 + w1)
    flag = 'HIGH' if lo > 50 and p > 60 else 'LOW' if hi < 50 and p < 40 else ('>50' if lo > 50 else '<50' if hi < 50 else '')
    P(f'| {name} | {n} | {p:.1f}% [{lo:.1f}, {hi:.1f}] | {d} | {t:.1f} | {flag} |')
    J['arena'][name] = dict(n=n, w0=w0, w1=w1, dbl=d, p=p, lo=lo, hi=hi, t=t)

# ---- scoring by roundWin ----
P('\n## Hidden share and upsets by roundWin (same fights, re-settled)\n')
P('| roundWin | hidden share | 3-3 ties | fight winner loses (of non-tied) | fight winner loses (of all) | hidden points decide (ties + flips) |'); P('|---|---|---|---|---|---|')
J['rw'] = {}
for rw in (3, 4, 5, 6):
    S = dict(S0); S['roundWin'] = rw
    hid = tot = ties = up = 0
    for m, R in zip(matches, RR):
        s = settle(m, m['held'], R, S)
        hid += sum(s['vuln']) + sum(s['mission']) + sum(s['bonus']); tot += sum(s['total'])
        w = m['wins']
        if w[0] == w[1]: ties += 1
        elif (0 if w[0] > w[1] else 1) != s['winner']: up += 1
    nt = N - ties
    P(f'| {rw} | {pct(hid / tot)} | {pct(ties / N)} | {pct(up / nt, 2)} | {pct(up / N, 2)} | {pct((ties + up) / N)} |')
    J['rw'][rw] = dict(hidden=hid / tot, ties=ties / N, upNonTied=up / nt, upAll=up / N, upN=up, nt=nt)
up4 = J['rw'][4]['upN']; nt4 = J['rw'][4]['nt']
P(f'\nAt roundWin 4: fight winner loses {fci(up4, N)} of all matches, {fci(up4, nt4)} of non-tied.')

# ---- card rates ----
allm = [mask for R in RR for (_, _, _, mask, s) in R]
K = len(allm)
P(f'\n## Kill facts and card rates per kill (all {K} records; self-outs count as mask 0)\n')
P('| Fact | per kill |'); P('|---|---|')
J['facts'] = {}
for f, b in sorted(BIT.items(), key=lambda x: x[1]):
    r = sum(1 for x in allm if x >> b & 1) / K; J['facts'][f] = r
    P(f'| {f} | {pct(r)} |')
P(f'| self-out | {pct(so / K)} |')
P(f'| no fact at all (self-outs included) | {pct(sum(1 for x in allm if x == 0) / K)} |')
def band(c, r): lo, hi = (0.25, 0.40) if c.startswith('vul') else (0.30, 0.50); return 'in' if lo <= r <= hi else ('LOW' if r < lo else 'HIGH')
P('\nVulnerability (design band 25-40% per kill) and Mission (30-50% per kill; per match: holder from round 2):\n')
P('| Card | name | per kill | band | per match (holder): P(>=1) / mean / P(cap 3) |'); P('|---|---|---|---|---|')
J['cards'] = {}
for c in VUL + MIS:
    r = sum(1 for x in allm if x & PM[c]) / K
    extra = ''
    if c.startswith('mis'):
        ks = [s['missionKills'][p] for m, s in zip(matches, SET) for p in (0, 1) if m['held'][p].get('mission') == c]
        if ks: extra = f'{pct(sum(1 for k in ks if k >= 1) / len(ks))} / {np.mean(ks):.2f} / {pct(sum(1 for k in ks if k >= 3) / len(ks))} (n={len(ks)})'
    else:
        hs = [s['hitsOn'][p] for m, s in zip(matches, SET) for p in (0, 1) if m['held'][p].get('vulnerability') == c]
        if hs: extra = f'hits on holder per match: mean {np.mean(hs):.2f}, P(>=1) {pct(sum(1 for h in hs if h) / len(hs))} (n={len(hs)})'
    J['cards'][c] = dict(perKill=r, band=band(c, r))
    P(f'| {c} | {CARD[c]["name"]} | {pct(r)} | {band(c, r)} | {extra} |')

# ---- Intrigue ----
P('\n## Intrigue (roundWin 4; swing = holder margin with the card minus margin with no Intrigue, foe card unchanged)\n')
def margin(s, p): return s['total'][p] - s['total'][1 - p]
stat = {c: dict(n=0, sw=[], flip=0, win=0) for c in INT}
best = collections.Counter(); pools = 0
for m, R, s in zip(matches, RR, SET):
    for p in (0, 1):
        c = m['held'][p].get('intrigue')
        if c:
            h2 = json.loads(json.dumps(m['held'])); h2[p]['intrigue'] = None
            s2 = settle(m, h2, R)
            st_ = stat[c]; st_['n'] += 1; st_['sw'].append(margin(s, p) - margin(s2, p))
            if s['winner'] == p and s2['winner'] != p: st_['flip'] += 1
            if s['winner'] == p: st_['win'] += 1
        shown = m['shown'].get('6:intrigue') or []
        if len(shown) == 4:
            vals = []
            for cc in shown:
                h3 = json.loads(json.dumps(m['held'])); h3[p]['intrigue'] = cc
                s3 = settle(m, h3, R); vals.append(margin(s3, p))
            mx = max(vals); w = [cc for cc, v in zip(shown, vals) if v == mx]
            for cc in w: best[cc] += 1 / len(w)
            pools += 1
showncount = collections.Counter(cc for m in matches for cc in (m['shown'].get('6:intrigue') or []))
P('| Intrigue | held | mean swing | swing < 0 | turns a loss into a win | holder wins match | hindsight best when shown |'); P('|---|---|---|---|---|---|---|')
J['intrigue'] = {}
for c in INT:
    st_ = stat[c]; n = st_['n'] or 1
    hb = best[c] / (2 * showncount[c]) if showncount[c] else 0
    J['intrigue'][c] = dict(n=st_['n'], swing=float(np.mean(st_['sw'])) if st_['sw'] else 0, flip=st_['flip'] / n, win=st_['win'] / n, best=hb)
    P(f'| {c} | {st_["n"]} | {np.mean(st_["sw"]):+.2f} | {pct(sum(1 for x in st_["sw"] if x < 0) / n)} | {pct(st_["flip"] / n)} | {pct(st_["win"] / n)} | {pct(hb)} |')
P(f'\n"Hindsight best when shown" = share of (seat, pool) cases with the card in the shown 4 where it gives the best margin (ties split); uniform = 25%. Pools: {pools}.')
bu = collections.Counter(); bn = 0
for m in matches:
    for k, v in m['burns'].items(): bu[k.split(':')[1]] += 1
P(f'Burns per match: ' + ', '.join(f'{k} {v / N:.3f}' for k, v in sorted(bu.items())) + '.')

# ---- length ----
P('\n## Match length (bots; overhead per battle 0.55 s intro + 1.55 s kill-cam, 1.05 s per round, plus 100 s draft and settlement pauses as in pass 2)\n')
ft = np.array([sum(b['time'] for b in m['battles']) for m in matches])
nb = np.array([len(m['battles']) for m in matches])
tot = ft + nb * (0.55 + 1.55) + 6 * 1.05 + 100
bt = np.array([b['time'] for m in matches for b in m['battles']])
to = sum(1 for m in matches for b in m['battles'] if b['timeout'])
P(f'- Battles per match: mean {nb.mean():.2f}, median {np.median(nb):.0f}, p90 {q(nb, 90):.0f}.')
P(f'- Fight time per battle: mean {bt.mean():.1f} s, median {np.median(bt):.1f}, p90 {q(bt, 90):.1f}, p99 {q(bt, 99):.1f}; timeouts {to} ({pct(to / len(bt), 2)}).')
P(f'- Fight time per match: median {np.median(ft):.0f} s, p90 {q(ft, 90):.0f} s.')
P(f'- Whole match with overhead: median {np.median(tot):.0f} s, p90 {q(tot, 90):.0f} s; share at or under 300 s: {pct((tot <= 300).mean())}.')
J['len'] = dict(battles=float(nb.mean()), bt_mean=float(bt.mean()), bt_med=float(np.median(bt)), bt_p90=q(bt, 90), ft_med=float(np.median(ft)), ft_p90=q(ft, 90), tot_med=float(np.median(tot)), tot_p90=q(tot, 90), under300=float((tot <= 300).mean()))
print('\n'.join(out))
if OUTJ: json.dump(J, open(OUTJ, 'w'), indent=1, default=float)
