#!/usr/bin/env python3
"""BLIND FIGHT scoring model driven by MEASURED kill masks (replaces the assumed fact model of toy_model.py).

Each simulated kill draws its 10-bit mask from the pool of real bot-vs-bot kills (facts-run.ts output), per world and per
killer skill. The world of each round follows the main game's tier schedule (worlds.ts nextWorld) or one pooled set.
Scoring follows CARDS.md section 5.2. Targeting (players steer toward their Mission and toward the foe's Vulnerability)
is a tilt on the empirical distribution: weight exp(tau_m * [mask hits own Mission] + (tau_h - tau_d) * [mask hits the
victim's Vulnerability]). tau = 0 is "random secret play".

Usage: python3 match_model.py DIR [--variant v1[,v2]] [--n 20000] [--seed 1] [--out FILE.json]
"""
import json, sys, random, bisect, collections, math, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import facts_agg as FA
from variants import VARIANTS

CARDS_PATH = '/Users/astralex/projects/zama-s5/context/10-build/cards/cards.json'
TIERS = dict(grass=1, jungle=2, frost=2, canyon=2, factory=3, skyfall=3, switch=3, castle=4, volcano=4, orbit=4)
WORLD_ORDER = ['grass', 'jungle', 'frost', 'canyon', 'factory', 'skyfall', 'switch', 'castle', 'volcano', 'orbit']  # worlds.ts order
INTR = ['comeback', 'insurance', 'all_in', 'sabotage', 'final_blow', 'bounty', 'clean_sheet', 'jackpot']
BASE = dict(roundWin=4, vulnHit=2, missionKill=2, missionCap=3, missionCapSab=1, bounty=1, allInFail=4, comeback=4, finalBlow=3, cleanSheet=4, jackpotMax=7, rounds=6)


def next_world(cur, visited, rng):
    """Port of worlds.ts nextWorld (tier climb, then lowest unvisited tier)."""
    open_ = [w for w in WORLD_ORDER if w not in visited]
    up = [w for w in open_ if TIERS[w] > (TIERS[cur] if cur else 0)]
    if up:
        t = min(TIERS[w] for w in up); cand = [w for w in up if TIERS[w] == t]
    elif open_:
        t = min(TIERS[w] for w in open_); cand = [w for w in open_ if TIERS[w] == t]
    else:
        cand = [w for w in WORLD_ORDER if w != cur] or WORLD_ORDER
    return cand[int(rng.random() * len(cand)) % len(cand)]


def schedule(rng, n=6):
    cur, vis, out = None, set(), []
    for _ in range(n):
        cur = next_world(cur, vis, rng)
        vis.add(cur)
        out.append(cur)
    return out


class Pools:
    def __init__(self, d, variant, cards):
        V = VARIANTS[variant]
        self.t = V['thresholds']
        self.cards = cards
        self.pat = {c['id']: sum(1 << FA.BIT[f] for f in V['patterns'].get(c['id'], c['pattern']['anyOf'])) for c in cards if c['category'] in ('vulnerability', 'mission')}
        main = FA.load(d, 'main')
        sk = FA.load(d, 'skill')
        self.sets = {}  # key -> world (or 'all') -> Counter of masks

        def add(key, f, m):
            self.sets.setdefault(key, {}).setdefault(f['world'], collections.Counter())[m] += 1
            self.sets[key].setdefault('all', collections.Counter())[m] += 1
        for f, r, m in FA.kills(main, self.t): add('equal', f, m)
        for f, r, m in FA.kills(sk, self.t): add('hard' if f['skills'][r['killer']] == 'hard' else 'normal', f, m)
        wins = collections.Counter(f['skills'][f['winner']] for f in sk if f['winner'] is not None)
        self.p_hard = wins['hard'] / (wins['hard'] + wins['normal'])
        self.cache = {}

    def rate(self, cid, key='equal'):
        pool = self.sets[key]['all']
        return sum(v for m, v in pool.items() if m & self.pat[cid]) / sum(pool.values())

    def sample(self, rng, key, world, mis, vul, tm, th, td):
        pool = self.sets[key].get(world) or self.sets[key]['all']
        ck = (key, world, mis, vul, tm, th, td)
        e = self.cache.get(ck)
        if e is None:
            masks = list(pool.keys())
            mm, vm = self.pat[mis], self.pat[vul]
            ws = [pool[m] * math.exp(tm * bool(m & mm) + (th - td) * bool(m & vm)) for m in masks]
            cum, a = [], 0.0
            for w in ws:
                a += w; cum.append(a)
            e = (masks, cum, a)
            self.cache[ck] = e
        masks, cum, tot = e
        return masks[bisect.bisect_left(cum, rng.random() * tot)]


def settle(S, C, intr):
    """CARDS.md 5.2. S = match state; intr = [card or None, card or None]. Returns (total, hidden, winner)."""
    tot, hid = [0, 0], [0, 0]
    for p in (0, 1):
        q = 1 - p
        paid_on_q = S['hitsOn'][q] - (1 if intr[q] == 'insurance' and S['hitsOn'][q] > 0 else 0)
        V = paid_on_q * (C['vulnHit'] + (C['bounty'] if intr[p] == 'bounty' else 0))
        cap = C['missionCapSab'] if intr[q] == 'sabotage' else C['missionCap']
        M = min(S['mk'][p], cap) * C['missionKill'] * (2 if intr[p] == 'all_in' else 1)
        I = 0
        if intr[p] == 'comeback' and S['wins'][p] < S['wins'][q]: I += C['comeback']
        if intr[p] == 'final_blow' and S['last'] == p: I += C['finalBlow']
        if intr[p] == 'clean_sheet' and S['hitsOn'][p] == 0: I += C['cleanSheet']
        if intr[p] == 'jackpot': I += S['jack'][p]
        if intr[q] == 'all_in' and S['mk'][q] == 0: I += C['allInFail']
        hid[p] = V + M + I
        tot[p] = C['roundWin'] * S['wins'][p] + hid[p]
    if tot[0] != tot[1]: w = 0 if tot[0] > tot[1] else 1
    elif S['wins'][0] != S['wins'][1]: w = 0 if S['wins'][0] > S['wins'][1] else 1
    else: w = S['r6']
    return tot, hid, w


def play(rng, P, C, skill, sched_mode, tau):
    tm, th, td = tau
    ids = lambda cat: [c['id'] for c in P.cards if c['category'] == cat]
    vul = [rng.choice(ids('vulnerability')) for _ in range(2)]
    mis = [rng.choice(ids('mission')) for _ in range(2)]
    worlds = schedule(rng) if sched_mode == 'tier' else ['all'] * 6
    wins, hitsOn, mk = [0, 0], [0, 0], [0, 0]
    last = None; r6 = 0; kills = 0
    for rnd in range(1, C['rounds'] + 1):
        b = [0, 0]
        while max(b) < 2:
            if skill == 'equal':
                k = 0 if rng.random() < 0.5 else 1; key = 'equal'
            else:  # seat 0 = hard bot, seat 1 = normal bot
                k = 0 if rng.random() < P.p_hard else 1; key = 'hard' if k == 0 else 'normal'
            v = 1 - k
            m = P.sample(rng, key, worlds[rnd - 1], mis[k], vul[v], tm, th, td)
            kills += 1
            if m & P.pat[vul[v]]: hitsOn[v] += 1
            if rnd >= 2 and m & P.pat[mis[k]]: mk[k] += 1
            b[k] += 1; last = k
        wins[0 if b[0] == 2 else 1] += 1
        if rnd == C['rounds']: r6 = 0 if b[0] == 2 else 1
    return dict(vul=vul, mis=mis, wins=wins, hitsOn=hitsOn, mk=mk, last=last, r6=r6, kills=kills, jack=[rng.randrange(8), rng.randrange(8)])


def forced_count(rng, P, C, card):
    """Count for one seat that holds `card`: Mission kills (rounds 2-6) or hits on its Vulnerability (all rounds). Random play, equal skill, tier schedule."""
    worlds = schedule(rng)
    cnt = 0
    for rnd in range(1, C['rounds'] + 1):
        b = [0, 0]
        while max(b) < 2:
            k = 0 if rng.random() < 0.5 else 1
            m = P.sample(rng, 'equal', worlds[rnd - 1], card['id'], card['id'], 0, 0, 0)
            if m & P.pat[card['id']]:
                if card['category'] == 'mission' and k == 0 and rnd >= 2: cnt += 1
                if card['category'] == 'vulnerability' and k == 1: cnt += 1
            b[k] += 1
    return cnt


def run(d, variant, n, seed, out=None):
    cards = json.load(open(CARDS_PATH))['cards']
    P = Pools(d, variant, cards)
    res = {'variant': variant, 'n': n, 'seed': seed, 'pHardWinsFight': P.p_hard, 'rows': []}
    print(f"\n### variant {variant}: scoring model with measured masks (n={n} matches per tau=0 row, half for tilted rows, seed {seed}); skill gap = hard-vs-normal bots, hard wins {100*P.p_hard:.1f}% of fights\n")
    print("| roundWin | world schedule | skill | targeting (tau_m, tau_h, tau_d) | hidden share | 3-3 ties | winner by 1 round loses | by 2 | by 3 | by 4 | all decided | match decided by hidden points (tie or flip) | kills per match | Vuln hits per player | Mission kills counted per player |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    scen = [('tier', 'equal', (0, 0, 0)), ('pooled', 'equal', (0, 0, 0)), ('tier', 'gap', (0, 0, 0)), ('tier', 'equal', (0.7, 0, 0)), ('tier', 'equal', (1.5, 0.7, 0)), ('tier', 'equal', (1.5, 0.7, 0.7))]
    for R in (3, 4, 5, 6):
        for sched, skill, tau in scen:
            C = dict(BASE, roundWin=R)
            rng = random.Random(seed)
            nn = n if tau == (0, 0, 0) else max(n // 2, 5000)
            pub = hid = ties = dec = flips = 0
            by = collections.defaultdict(lambda: [0, 0])
            kills = vh = mm = 0
            for _ in range(nn):
                S = play(rng, P, C, skill, sched, tau)
                tot, h, w = settle(S, C, [None, None])
                pub += R * sum(S['wins']); hid += sum(h)
                kills += S['kills']; vh += sum(S['hitsOn']); mm += sum(min(x, C['missionCap']) for x in S['mk'])
                dw = abs(S['wins'][0] - S['wins'][1])
                if dw == 0:
                    ties += 1; continue
                dec += 1
                fw = 0 if S['wins'][0] > S['wins'][1] else 1
                by[dw][0] += (w != fw); by[dw][1] += 1
                flips += (w != fw)
            f = lambda x: f"{100*by[x][0]/by[x][1]:.1f}% (n={by[x][1]})" if by[x][1] else '-'
            row = dict(R=R, sched=sched, skill=skill, tau=list(tau), hidden=hid / (hid + pub), ties=ties / nn, flip_decided=flips / max(dec, 1),
                       by={k: v[0] / v[1] for k, v in by.items() if v[1]}, decided_by_hidden=(ties + flips) / nn, kills=kills / nn, vh=vh / (2 * nn), mm=mm / (2 * nn), n=nn)
            res['rows'].append(row)
            print(f"| {R} | {sched} | {skill} | {tau} | {100*row['hidden']:.0f}% | {100*row['ties']:.0f}% | {f(1)} | {f(2)} | {f(3)} | {f(4)} | {100*row['flip_decided']:.1f}% | {100*row['decided_by_hidden']:.0f}% | {row['kills']:.1f} | {row['vh']:.2f} | {row['mm']:.2f} |")

    print(f"\n### variant {variant}: Intrigue payout, roundWin={BASE['roundWin']}, tier schedule, equal skill, random play (holder holds X, foe holds nothing; n={n})\n")
    print("| Intrigue | mean points gained | P(gain >= 4) | P(gain = 0) | P(it changes the match winner) | P(it turns a loss into a win) | best of 4 random shown (hindsight) |")
    print("|---|---|---|---|---|---|---|")
    rng = random.Random(seed + 1)
    C = dict(BASE)
    acc = {x: [0, 0, 0, 0, 0, 0] for x in INTR}
    for _ in range(n):
        S = play(rng, P, C, 'equal', 'tier', (0, 0, 0))
        base_t, base_h, base_w = settle(S, C, [None, None])
        gains = {}
        for x in INTR:
            t, h, w = settle(S, C, [x, None])
            gains[x] = t[0] - base_t[0]
            a = acc[x]
            a[0] += gains[x]; a[1] += gains[x] >= 4; a[2] += gains[x] == 0
            a[3] += (w != base_w); a[4] += (base_w == 1 and w == 0)
        shown = rng.sample(INTR, 4)
        acc[max(shown, key=lambda x: gains[x])][5] += 1
    for x in INTR:
        a = acc[x]
        print(f"| {x} | {a[0]/n:.2f} | {100*a[1]/n:.0f}% | {100*a[2]/n:.0f}% | {100*a[3]/n:.1f}% | {100*a[4]/n:.1f}% | {100*a[5]/n:.0f}% of matches |")
        res.setdefault('intrigue', {})[x] = dict(mean=a[0] / n, ge4=a[1] / n, zero=a[2] / n, flips=a[3] / n, best=a[5] / n)

    print(f"\n### variant {variant}: per-match Mission and Vulnerability stats (roundWin=4, tier schedule, equal skill, random play, one seat holds the card)\n")
    print("| Card | per-kill rate | P(at least 1 per match) | mean kills counted per match | P(reaches the cap of 3) |")
    print("|---|---|---|---|---|")
    m_ = max(n // 2, 5000)
    for c in cards:
        if c['category'] not in ('vulnerability', 'mission'): continue
        rng = random.Random(seed + 3)
        ok1 = capn = tot = 0
        for _ in range(m_):
            cnt = forced_count(rng, P, BASE, c)
            ok1 += cnt >= 1; capn += cnt >= 3; tot += min(cnt, 3) if c['category'] == 'mission' else cnt
        print(f"| {c['name']} ({c['category'][:4]}) | {100*P.rate(c['id']):.0f}% | {100*ok1/m_:.0f}% | {tot/m_:.2f} | {100*capn/m_:.0f}% |")
        res.setdefault('cards', {})[c['id']] = dict(rate=P.rate(c['id']), p1=ok1 / m_, mean=tot / m_, cap=capn / m_)
    if out:
        json.dump(res, open(out, 'w'), indent=1)


if __name__ == '__main__':
    a = sys.argv
    d = a[1]
    g = lambda k, dflt: a[a.index(k) + 1] if k in a else dflt
    outp = g('--out', None)
    for v in g('--variant', 'v1').split(','):
        run(d, v, int(g('--n', '20000')), int(g('--seed', '1')), outp.replace('.json', f'_{v}.json') if outp else None)
