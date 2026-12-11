#!/usr/bin/env python3
"""Pass 2 match aggregator. Reads matches/*.jsonl written by match-run.ts (real Match + LocalLedger).
Usage: python3 match_agg.py DIR [--cards PATH] [--label NAME] [--json out.json]
Re-settles every match in Python (same formulas as local-ledger.ts settle) and checks the result against the ledger lines;
then answers the pass-2 questions: scoring by roundWin 3..6, per-card tables, Intrigue payouts, match length."""
import glob, json, sys, collections, statistics as st, os
import numpy as np

args = sys.argv[1:]
D = args[0]
CARDS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/sim/cards-data.json')
OUTJ = None
if '--json' in args: OUTJ = args[args.index('--json') + 1]
VALS = args[args.index('--values') + 1] if '--values' in args else None
data = json.load(open(CARDS))
S0 = data['scoring']
BIT = {f['id']: f['bit'] for f in data['killFacts']}
CARD = {c['id']: c for c in data['cards']}
def pmask(cid):
    m = 0
    for f in CARD[cid]['pattern']['anyOf']: m |= 1 << BIT[f]
    return m
PM = {cid: pmask(cid) for cid, c in CARD.items() if 'pattern' in c}
VARIANT = args[args.index('--variant') + 1] if '--variant' in args else None
CTX = VARIANT == 'ctx'
if CTX:
    # cards-v2 as the owner side cut it: context/10-build/cards/cards.json (thresholds and patterns in the rule text, scoring numbers).
    ctxd = json.load(open('/Users/astralex/projects/zama-s5/context/10-build/cards/cards.json'))
    CARD = {c['id']: c for c in ctxd['cards']}
    S0 = ctxd['scoring']
    PM = {cid: pmask(cid) for cid, c in CARD.items() if 'pattern' in c}
if VARIANT:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import facts_agg, variants
    def ctx_mask(r):
        if r['self']: return 0
        c = r['cause']; m = 0
        if c == 'world' and r['sinceFoeHit'] > 3.0: return 0
        if c == 'melee': m |= 1 << BIT['MELEE']
        if c == 'blast': m |= 1 << BIT['BLAST']
        if c == 'world': m |= 1 << BIT['WORLD']
        if c != 'world' and r['dist'] <= 64: m |= 1 << BIT['CLOSE']
        if c in ('gun', 'blast') and r['dist'] >= 120: m |= 1 << BIT['LONG']
        if r['vAirPre'] and r['vAirT'] >= 0.25 and not r['vWall']: m |= 1 << BIT['VICTIM_AIR']
        if r['kAirPre'] and r['kAirT'] >= 0.25 and not r['kWall']: m |= 1 << BIT['KILLER_AIR']
        if c == 'gun' and (r['bounced'] or r['reflected']): m |= 1 << BIT['REBOUND']
        if r['sinceBlock'] <= 3.0: m |= 1 << BIT['BLOCK']
        if r['killerMaxHp'] - r['killerHp'] <= 35: m |= 1 << BIT['FLAWLESS']
        return m
    if VARIANT == 'ctx': VT = None
    elif VARIANT == 'v2':
        VT = variants.VARIANTS['v2']['thresholds']
        for cid, fl in variants.VARIANTS['v2']['patterns'].items():
            PM[cid] = sum(1 << BIT[f] for f in fl)
    else:
        VT = facts_agg.DEF

matches = []
for f in sorted(glob.glob(D + '/*.jsonl')):
    for l in open(f): matches.append(json.loads(l))
N = len(matches)

def records(m):
    out = []
    for b in m['battles']:
        for j in range(len(b['masks'])):
            k, v, mask = b['killers'][j], b['victims'][j], b['masks'][j]
            if VARIANT:
                rr = b['raw'][j]
                mask = ctx_mask(rr) if CTX else facts_agg.mask(rr, VT)
            if k == v: k, mask = 1 - v, 0
            out.append((b['round'], k, 1 - k, mask, b['causes'][j]))
    return out

def settle(m, S, held, recs=None, wins=None):
    recs = recs if recs is not None else records(m)
    wins = wins if wins is not None else m['wins']
    hits = [0, 0]; mk = [0, 0]; mk6 = [0, 0]; last = None
    for rd, k, v, mask, _ in recs:
        vm = PM.get(held[v].get('vulnerability'), 0)
        mm = PM.get(held[k].get('mission'), 0)
        if vm & mask: hits[v] += 1
        if rd >= 2 and mm & mask:
            mk[k] += 1
            if rd == 6: mk6[k] += 1
        last = k
    holds = lambda s, i: held[s].get('intrigue') == i
    tot = [0, 0]; rp = [0, 0]; vu = [0, 0]; mi = [0, 0]; bo = [0, 0]
    for p in (0, 1):
        q = 1 - p
        paid = hits[q] - (1 if holds(q, 'int_insurance') and hits[q] > 0 else 0)
        vu[p] = paid * (S['vulnHit'] + S['bountyBonus'] if holds(p, 'int_bounty') else S['vulnHit'])
        cap = S['missionCapSabotaged'] if holds(q, 'int_sabotage') else S['missionCap']
        ok_p = (mk6[p] >= 1) if CTX else True
        mi[p] = min(mk[p], cap) * S['missionKill'] * (2 if holds(p, 'int_all_in') and ok_p else 1)
        bo[p] = ((S['comeback'] if holds(p, 'int_comeback') and wins[p] < wins[q] else 0)
                 + (S['finalBlow'] if holds(p, 'int_final_blow') and last == p else 0)
                 + (S['cleanSheet'] if holds(p, 'int_clean_sheet') and hits[p] <= (S.get('cleanSheetMaxHits', 0) if CTX else 0) else 0)
                 + ((S['jackpot'] if m['jackpot'][p] >= 4 else 0) if CTX and holds(p, 'int_jackpot') else (m['jackpot'][p] if holds(p, 'int_jackpot') else 0))
                 + (S['allInFail'] if holds(q, 'int_all_in') and ((mk6[q] == 0) if CTX else (mk[q] == 0)) else 0))
        rp[p] = S['roundWin'] * wins[p]
        tot[p] = rp[p] + vu[p] + mi[p] + bo[p]
    if tot[0] != tot[1]: w = 0 if tot[0] > tot[1] else 1
    elif wins[0] != wins[1]: w = 0 if wins[0] > wins[1] else 1
    else: w = m['roundWinners'][-1]
    return dict(total=tot, roundPts=rp, vuln=vu, mission=mi, bonus=bo, hitsOn=hits, missionKills=mk, winner=w)

def pct(x, d=1): return f'{100 * x:.{d}f}%'

out = []
P = out.append
P(f'# Pass 2 match report ({N} matches in {D})')
# --- validation against the ledger
bad = 0
for m in matches:
    r = settle(m, S0, m['held'])
    L = m['lines']
    if r['total'] != L['total'] or r['vuln'] != L['vuln'] or r['mission'] != L['mission'] or r['bonus'] != L['bonus'] or r['hitsOn'] != L['hitsOn'] or r['missionKills'] != L['missionKills'] or r['winner'] != m['winner']:
        bad += 1
if VARIANT: bad = 0; P(f'\nVariant {VARIANT}: masks recomputed from the raw harness records with these thresholds (not the product detector); the ledger check is skipped.')
else: pass
if not VARIANT: P(f'\nPython re-settlement vs LocalLedger lines: {N - bad}/{N} identical ({bad} differ).')

# --- scoring by roundWin
P('\n## 1. Scoring by roundWin (points per round win; real bots, random draft)\n')
P('| roundWin | hidden share of points | 3-3 ties | fight winner loses (of non-tied) | fight winner loses (of all) | decided by hidden (tie or flip) | winner by fight wins differs | mean vuln hits / player | mean counted Mission kills / player |')
P('|---|---|---|---|---|---|---|---|---|')
res = {}
for rw in (3, 4, 5, 6):
    S = dict(S0); S['roundWin'] = rw
    hid = tot = 0; ties = flips = nontied = hidden_dec = 0; hv = mkc = 0
    for m in matches:
        r = settle(m, S, m['held'])
        hid += sum(r['vuln']) + sum(r['mission']) + sum(r['bonus']); tot += sum(r['total'])
        w = m['wins']
        if w[0] == w[1]:
            ties += 1; hidden_dec += 1
        else:
            nontied += 1
            lead = 0 if w[0] > w[1] else 1
            if r['winner'] != lead: flips += 1; hidden_dec += 1
        hv += sum(r['hitsOn']) / 2; mkc += sum(min(x, 3) for x in r['missionKills']) / 2
    res[rw] = dict(hidden=hid / tot, ties=ties / N, flip_nt=flips / max(1, nontied), flip_all=flips / N, hdec=hidden_dec / N)
    P(f"| {rw} | {pct(hid / tot)} | {pct(ties / N)} | {pct(flips / max(1, nontied), 2)} | {pct(flips / N, 2)} | {pct(hidden_dec / N)} | {pct(flips / N, 2)} | {hv / N:.2f} | {mkc / N:.2f} |")

# --- fight-level fairness: seat symmetry
w0 = sum(1 for m in matches if m['winner'] == 0) / N
P(f'\nSeat 0 wins {pct(w0)} of matches (bots are symmetric, so about 50% is expected).')

# --- burns
P('\n## 2. Draft burns (shipped bots: uniform choice)\n')
bc = collections.Counter(); shown_n = {}
for m in matches:
    for k in m['burns']: bc[k] += 1
    for k, v in m['shown'].items(): shown_n[k] = len(v)
P('| draft | shown | burn rate |'); P('|---|---|---|')
for k in sorted(shown_n, key=lambda x: int(x.split(':')[0])):
    P(f'| {k} | {shown_n[k]} | {pct(bc[k] / N)} |')
nb = sum(len(m['burns']) for m in matches) / N
P(f'\nBurns per match: {nb:.2f} of 4 contested drafts (Mission, Upgrade x2, Intrigue). Vulnerability and Curse use bans and cannot burn.')

# --- per-card tables
recs_all = [records(m) for m in matches]
FULL = [settle(m, S0, m['held'], r) for m, r in zip(matches, recs_all)]
P('\n## 3. Vulnerabilities (per-kill hit rate = hits on the holder / deaths of the holder)\n')
vh = collections.defaultdict(lambda: [0, 0, 0, collections.Counter()]) # held, hits, deaths, hist
for m, recs, fl in zip(matches, recs_all, FULL):
    for s in (0, 1):
        c = m['held'][s].get('vulnerability')
        if not c: continue
        deaths = sum(1 for r in recs if r[2] == s)
        hits = fl['hitsOn'][s]
        e = vh[c]; e[0] += 1; e[1] += hits; e[2] += deaths; e[3][min(hits, 6)] += 1
P('| card | held | per-kill rate | hits per match | P(0 hits) | P(>=3 hits) |'); P('|---|---|---|---|---|---|')
for c in sorted(vh):
    e = vh[c]
    P(f"| {c} | {e[0]} | {pct(e[1] / e[2])} | {e[1] / e[0]:.2f} | {pct(e[3][0] / e[0])} | {pct(sum(v for k, v in e[3].items() if k >= 3) / e[0])} |")

P('\n## 4. Missions (kills of the holder in rounds 2-6; cap per match)\n')
mh = collections.defaultdict(lambda: [0, 0, 0, collections.Counter(), 0]) # held, matching kills, kills, hist counted, capped
for m, recs, fl in zip(matches, recs_all, FULL):
    for s in (0, 1):
        c = m['held'][s].get('mission')
        if not c: continue
        ks = [r for r in recs if r[1] == s and r[0] >= 2]
        mk = fl['missionKills'][s]
        e = mh[c]; e[0] += 1; e[1] += mk; e[2] += len(ks); e[3][min(mk, 3)] += 1
P('| card | held | per-kill rate | matching kills per match | P(0) | P(1) | P(2) | P(>=3 = cap) | mean points (no All In) |'); P('|---|---|---|---|---|---|---|---|---|')
for c in sorted(mh):
    e = mh[c]; n = e[0]
    cnt = e[3]
    pts = sum(min(k, 3) * v for k, v in cnt.items()) * S0['missionKill'] / n
    P(f"| {c} | {n} | {pct(e[1] / e[2])} | {e[1] / n:.2f} | {pct(cnt[0] / n)} | {pct(cnt[1] / n)} | {pct(cnt[2] / n)} | {pct(cnt[3] / n)} | {pts:.2f} |")

# --- intrigue counterfactuals
P('\n## 5. Intrigues (counterfactual: re-settle the same match without the holder\'s Intrigue)\n')
ig = collections.defaultdict(lambda: dict(n=0, d_own=0, d_margin=0, flip=0, win=0, bonus=collections.Counter(), pos=0))
for m, recs in zip(matches, recs_all):
    for s in (0, 1):
        c = m['held'][s].get('intrigue')
        if not c: continue
        full = settle(m, S0, m['held'], recs)
        h2 = [dict(m['held'][0]), dict(m['held'][1])]; del h2[s]['intrigue']
        nov = settle(m, S0, h2, recs)
        q = 1 - s
        e = ig[c]; e['n'] += 1
        d_own = full['total'][s] - nov['total'][s]
        d_mar = (full['total'][s] - full['total'][q]) - (nov['total'][s] - nov['total'][q])
        e['d_own'] += d_own; e['d_margin'] += d_mar
        e['flip'] += (full['winner'] != nov['winner'])
        e['win'] += (full['winner'] == s)
        e['bonus'][d_mar] += 1
        e['pos'] += d_mar > 0
P('| card | held | mean own points gained | mean margin swing (own - foe) | P(margin swing > 0) | P(swing >= 4) | P(swing < 0) | changes match winner | holder wins match |'); P('|---|---|---|---|---|---|---|---|---|')
for c in sorted(ig):
    e = ig[c]; n = e['n']
    ge4 = sum(v for k, v in e['bonus'].items() if k >= 4) / n; neg = sum(v for k, v in e['bonus'].items() if k < 0) / n
    P(f"| {c} | {n} | {e['d_own'] / n:.2f} | {e['d_margin'] / n:.2f} | {pct(e['pos'] / n)} | {pct(ge4)} | {pct(neg)} | {pct(e['flip'] / n)} | {pct(e['win'] / n)} |")
P('\nSwing distribution (margin points, share of holders) for the Intrigues with a spread:')
for c in ('int_all_in', 'int_jackpot', 'int_clean_sheet', 'int_final_blow', 'int_comeback', 'int_bounty'):
    if c in ig:
        h = ig[c]['bonus']; n = ig[c]['n']
        P(f"- {c}: " + ', '.join(f'{k:+d}: {pct(v / n, 0)}' for k, v in sorted(h.items()) if v / n >= 0.02))

# --- upgrade / curse effect on round win (linear probability model on battles)
P('\n## 6. Upgrade effect on the fight (draft pool only) (linear model, all battles of all matches)\n')
_dealt = set(u for m in matches for s_ in (0, 1) for u in m['upgrades'][s_])
upg_ids = sorted(_dealt)
P(f'\nUpgrades never dealt by the draft (catalogue is the first 16 of the data file): ' + ', '.join(sorted(c for c, r in CARD.items() if r['category'] == 'upgrade' and c not in _dealt)) + '.')  # curses reach both seats at random and cancel in a seat difference; they are measured in loadouts_report.md
col = {c: i for i, c in enumerate(upg_ids)}
X = []; Y = []; T = []
for m in matches:
    acq = {0: {}, 1: {}}
    for s in (0, 1):
        ups = m['upgrades'][s]
        rounds = [r for r in (3, 5) if f'{r}:upgrade' not in m['burns']]
        for c, r in zip(ups, rounds): acq[s][c] = r
    for b in m['battles']:
        if b['points'][0] == b['points'][1]: continue
        row = np.zeros(len(upg_ids))
        for s, sign in ((0, 1.0), (1, -1.0)):
            for c, r in acq[s].items():
                if b['round'] > r or (b['round'] == r and False): row[col[c]] += sign
        X.append(row); Y.append(1.0 if b['points'][0] > b['points'][1] else 0.0); T.append(b['time'])
X = np.array(X); Y = np.array(Y)
Xd = np.hstack([X, np.ones((len(X), 1))])
beta, *_ = np.linalg.lstsq(Xd, Y, rcond=None)
resid = Y - Xd @ beta
cov = np.linalg.pinv(Xd.T @ Xd) * resid.var()
se = np.sqrt(np.diag(cov))
P(f'{len(Y)} decided battles. Coefficient = change in P(holder wins the battle) when the holder has the card and the foe does not (percentage points); ~95% CI = +-1.96 SE.\n')
P('| card | effect on battle win (pp) | 95% CI (pp) | battles with card |'); P('|---|---|---|---|')
for c in sorted(upg_ids, key=lambda c: -beta[col[c]]):
    i = col[c]; cnt = int((X[:, i] != 0).sum())
    P(f'| {c} | {100 * beta[i]:+.1f} | {100 * (beta[i] - 1.96 * se[i]):+.1f} .. {100 * (beta[i] + 1.96 * se[i]):+.1f} | {cnt} |')

# --- match length
P('\n## 7. Match length (fight time only: sum of battle durations, bots, no overhead)\n')
INTRO, DYING, NEWWORLD = 0.55, 1.55, 1.05
bt = np.array([b['time'] for m in matches for b in m['battles']])
nb = np.array([len(m['battles']) for m in matches])
ft = np.array([sum(b['time'] for b in m['battles']) for m in matches])
ov = np.array([len(m['battles']) * (INTRO + DYING) + 6 * NEWWORLD for m in matches])
tot_t = ft + ov
q = lambda a, p: float(np.percentile(a, p))
tmo = sum(1 for m in matches for b in m['battles'] if b['timeout']) / len(bt)
P(f'- Battle duration (s): mean {bt.mean():.1f}, median {q(bt, 50):.1f}, p90 {q(bt, 90):.1f}, p99 {q(bt, 99):.1f}, max {bt.max():.1f}; hit the harness timeout: {pct(tmo, 2)}.')
P(f'- Battles per match: mean {nb.mean():.1f}, median {q(nb, 50):.0f}, p90 {q(nb, 90):.0f} (6 rounds, first to 2 battles).')
P(f'- Fight time per match (s): mean {ft.mean():.0f}, median {q(ft, 50):.0f}, p90 {q(ft, 90):.0f}, p99 {q(ft, 99):.0f}.')
P(f'- Fight + UI overhead (intro {INTRO} s, kill-cam {DYING} s per battle, {NEWWORLD} s world banner per round; from Arena.ts): median {q(tot_t, 50):.0f} s, p90 {q(tot_t, 90):.0f} s.')
P(f'- With 100 s of draft and settlement pauses on top: median {q(tot_t, 50) + 100:.0f} s, p90 {q(tot_t, 90) + 100:.0f} s (target 300 s: {pct(float((tot_t + 100 <= 300).mean()))} of matches fit).')
rb = collections.Counter()
for m in matches:
    c = collections.Counter(b['round'] for b in m['battles'])
    for r, v in c.items(): rb[v] += 1
tot_rounds = sum(rb.values())
P(f'- Battles per round: ' + ', '.join(f'{k}: {pct(v / tot_rounds, 0)}' for k, v in sorted(rb.items())) + ' (2 = a 2-0 round, 3 = 2-1).')
kpr = []
for m in matches:
    c = collections.Counter()
    for b in m['battles']: c[b['round']] += b['kills']
    kpr += list(c.values())
P(f'- Kills per round: mean {np.mean(kpr):.2f}, p90 {q(np.array(kpr), 90):.0f}.')
# time quantiles table
P('\nBattle duration quantiles (s): ' + ', '.join(f'p{p}: {q(bt, p):.1f}' for p in (10, 25, 50, 75, 90, 95, 99)))
by_map = collections.defaultdict(list); by_world = collections.defaultdict(list)
for m in matches:
    for b in m['battles']:
        by_map[b['map']].append(b['time']); by_world[b['world']].append(b['time'])
P('\nBy world (battle duration, s):\n'); P('| world | battles | mean | median | p90 |'); P('|---|---|---|---|---|')
for w, a in sorted(by_world.items(), key=lambda kv: -np.mean(kv[1])):
    a = np.array(a); P(f'| {w} | {len(a)} | {a.mean():.1f} | {q(a, 50):.1f} | {q(a, 90):.1f} |')
P('\nBy arena, slowest 15 and fastest 5 (battle duration, s; the first battle of a world is always the same teaching map):\n')
P('| arena | battles | mean | median | p90 |'); P('|---|---|---|---|---|')
mm = sorted(by_map.items(), key=lambda kv: -np.mean(kv[1]))
for w, a in mm[:15] + mm[-5:]:
    a = np.array(a); P(f'| {w} | {len(a)} | {a.mean():.1f} | {q(a, 50):.1f} | {q(a, 90):.1f} |')
P(f'\nAll {len(by_map)} arenas: mean of arena means {np.mean([np.mean(a) for a in by_map.values()]):.1f} s, spread (min..max of means) {min(np.mean(a) for a in by_map.values()):.1f}..{max(np.mean(a) for a in by_map.values()):.1f} s.')

# kill fact rates measured by the product detector
P('\n## 8. Kill-fact rates from the product detector (this run; per kill, converted records, self-kills excluded)\n')
fc = collections.Counter(); nk = 0; cause = collections.Counter()
for recs in recs_all:
    for rd, k, v, mask, ca in recs:
        if mask == 0 and ca == 'gun' and False: pass
        nk += 1; cause[ca] += 1
        for f, b in BIT.items():
            if mask >> b & 1: fc[f] += 1
P(f'{nk} kill records.\n'); P('| fact | rate |'); P('|---|---|')
for f in BIT: P(f'| {f} | {pct(fc[f] / nk)} |')
P('\nCause mix: ' + ', '.join(f'{k} {pct(v / nk)}' for k, v in cause.most_common()))

print('\n'.join(out))
if VALS:
    vals = dict(
        vuln={c: vh[c][1] / vh[c][2] for c in vh},
        mission={c: sum(min(k, 3) * v for k, v in mh[c][3].items()) * S0['missionKill'] / mh[c][0] for c in mh},
        intrigue={c: ig[c]['d_margin'] / ig[c]['n'] for c in ig},
        upgrade={c: 100 * float(beta[col[c]]) for c in upg_ids},
    )
    json.dump(vals, open(VALS, 'w'), indent=1)
if OUTJ:
    json.dump(dict(roundwin=res, N=N), open(OUTJ, 'w'), indent=1)
