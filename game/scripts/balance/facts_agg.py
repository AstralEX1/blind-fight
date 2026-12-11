#!/usr/bin/env python3
"""Aggregate facts-run.ts output (jsonl shards) into the BALANCE.md tables.

Usage: python3 scripts/balance/facts_agg.py DIR [--cards PATH/cards.json] [--pool OUT.json]
Reads DIR/<name>.shard*.jsonl. Names: main, replica, skill, w_<weapon>.
Kill = one record that is not a self-kill. Rates are per kill with a Wilson 95% interval.
"""
import json, glob, math, sys, collections, re, os

BIT = dict(MELEE=0, BLAST=1, WORLD=2, CLOSE=3, LONG=4, VICTIM_AIR=5, KILLER_AIR=6, REBOUND=7, BLOCK=8, FLAWLESS=9)
EST = dict(MELEE=.12, BLAST=.10, WORLD=.33, CLOSE=.32, LONG=.09, VICTIM_AIR=.47, KILLER_AIR=.33, REBOUND=.07, BLOCK=.25, FLAWLESS=.28)
DEF = dict(close=240, long=640, block=1.0, flaw=1.0, spec_self=False, air='pre', air_min=0.0, air_nowall=False, world_assist=None, dist_nonworld=False)
# A2 per-kill estimates of CARDS.md sections 3.1 and 3.2.
CARD_EST = dict(vul_clipped_wings=.46, vul_glass_jaw=.33, vul_vertigo=.33, vul_brittle=.22, vul_blindside=.16, vul_outclassed=.28, vul_parried=.25, vul_dive_bombed=.33,
                mis_skeet=.46, mis_dive_bomb=.33, mis_brawler=.33, mis_ring_out=.43, mis_trick_shot=.25, mis_riposte=.25, mis_flawless=.28, mis_daredevil=.55)


def wilson(k, n, z=1.96):
    if n == 0:
        return (float('nan'),) * 3
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return p, c - h, c + h


def fmt(k, n):
    p, lo, hi = wilson(k, n)
    return f"{100*p:5.1f}% [{100*lo:4.1f},{100*hi:4.1f}]"


def load(d, name):
    out = []
    for f in sorted(glob.glob(f"{d}/{name}.shard*.jsonl")):
        for line in open(f):
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def mask(r, t=DEF):
    if r['self'] or (t['spec_self'] and r['selfBlastCredited']):
        return 0
    m = 0
    if r['cause'] == 'melee': m |= 1 << BIT['MELEE']
    if r['cause'] == 'blast': m |= 1 << BIT['BLAST']
    if r['cause'] == 'world' and (t['world_assist'] is None or r['sinceFoeHit'] <= t['world_assist']): m |= 1 << BIT['WORLD']
    if r['cause'] != 'world' or not t['dist_nonworld']:
        if r['dist'] <= t['close']: m |= 1 << BIT['CLOSE']
        if r['dist'] >= t['long']: m |= 1 << BIT['LONG']
    va = r['vAirPre'] if t['air'] == 'pre' else r['vAirPost']
    ka = r['kAirPre'] if t['air'] == 'pre' else r['kAirPost']
    if t['air_min'] > 0 or t['air_nowall']:
        va = va and r['vAirT'] >= t['air_min'] and not (t['air_nowall'] and r['vWall'])
        ka = ka and r['kAirT'] >= t['air_min'] and not (t['air_nowall'] and r['kWall'])
    if va: m |= 1 << BIT['VICTIM_AIR']
    if ka: m |= 1 << BIT['KILLER_AIR']
    if r['cause'] == 'gun' and (r['bounced'] or r['reflected']): m |= 1 << BIT['REBOUND']
    if r['sinceBlock'] <= t['block']: m |= 1 << BIT['BLOCK']
    if r['killerHp'] >= r['killerMaxHp'] * t['flaw'] - 1e-9: m |= 1 << BIT['FLAWLESS']
    return m


def cardmask(c):
    m = 0
    for f in c['pattern']['anyOf']:
        m |= 1 << BIT[f]
    return m


def kills(fights, t=DEF):
    """Every non-self record as (fight, record, mask)."""
    for f in fights:
        for r in f['records']:
            if not r['self']:
                yield f, r, mask(r, t)


def main():
    d = sys.argv[1]
    cards_path = '/Users/astralex/projects/zama-s5/context/10-build/cards/cards.json'
    pool_out = None
    a = sys.argv[2:]
    if '--cards' in a: cards_path = a[a.index('--cards') + 1]
    if '--pool' in a: pool_out = a[a.index('--pool') + 1]
    cards = json.load(open(cards_path))['cards']
    vul = [c for c in cards if c['category'] == 'vulnerability']
    mis = [c for c in cards if c['category'] == 'mission']
    P = print

    main_f = load(d, 'main')
    P(f"# facts_agg output for {d}\n")
    P("## 1. Samples\n")
    for nm in ['main', 'replica', 'skill'] + [f"w_{w}" for w in 'pistol shotgun sniper uzi minigun rocket grenade sword'.split()]:
        fs = load(d, nm)
        if not fs: continue
        ks = list(kills(fs))
        selfk = sum(1 for f in fs for r in f['records'] if r['self'])
        sbc = sum(1 for f in fs for r in f['records'] if r['selfBlastCredited'])
        to = sum(1 for f in fs if f['timeout'])
        dbl = sum(1 for f in fs if len(f['records']) > 1)
        P(f"- {nm}: fights {len(fs)}, kills {len(ks)}, timeouts {to} ({100*to/len(fs):.1f}%), self-kills {selfk}, own-blast credited to foe {sbc}, same-step double deaths {dbl}, mean fight time {sum(f['time'] for f in fs)/len(fs):.1f}s")

    def facts_table(fs, title, t=DEF):
        ks = list(kills(fs, t))
        n = len(ks)
        P(f"\n### {title} (kills n={n})\n")
        P("| Fact | Bit | A2 estimate | Measured per kill [95% CI] |")
        P("|---|---|---|---|")
        for k, b in BIT.items():
            c = sum(1 for _, _, m in ks if m >> b & 1)
            P(f"| {k} | {b} | {100*EST[k]:.0f}% | {fmt(c, n)} |")
        gun = sum(1 for _, r, _ in ks if r['cause'] == 'gun')
        P(f"| (no cause bit = gunshot) | - | 45% | {fmt(gun, n)} |")

    P("\n## 2. Kill-fact rates\n")
    facts_table(main_f, "main: normal vs normal, natural gun drops, all 47 arenas, victim/killer air = state at the START of the kill tick (recommended)")
    facts_table(main_f, "main, air = state AFTER the tick (what kill() sees today: the hit has already set grounded=false)", dict(DEF, air='post'))
    rep = load(d, 'replica')
    if rep: facts_table(rep, "replica (other seed)")

    # Cause mix and how the kill happened
    ks = list(kills(main_f))
    n = len(ks)
    P("\n### Cause detail (main)\n")
    cnt = collections.Counter((r['cause'], r['src'].split(':')[0]) for _, r, _ in ks)
    P("| cause | source | kills | share |")
    P("|---|---|---|---|")
    for (c, s), v in sorted(cnt.items(), key=lambda x: -x[1]):
        P(f"| {c} | {s} | {v} | {100*v/n:.1f}% |")
    sw = collections.Counter(r['src'] for _, r, _ in ks if r['cause'] == 'world')
    P("\nWorld kills by source: " + ", ".join(f"{k} {v}" for k, v in sw.most_common()))
    allrec = [r for f in main_f for r in f['records']]
    P(f"\nSelf-kills in main: {sum(1 for r in allrec if r['self'])} of {len(allrec)} records ({100*sum(1 for r in allrec if r['self'])/len(allrec):.1f}%); own rocket/grenade blast that the sim credits to the FOE: {sum(1 for r in allrec if r['selfBlastCredited'])} ({100*sum(1 for r in allrec if r['selfBlastCredited'])/len(allrec):.1f}% of records).")
    P(f"Killer's weapon at the kill (before the step): " + ", ".join(f"{k or 'fists'} {100*v/n:.0f}%" for k, v in collections.Counter(r['killerWeapon'] for _, r, _ in ks).most_common()))

    # Per card
    P("\n## 3. Per-card per-kill rates (main, default thresholds)\n")
    P("| Card | Pattern | A2 est | Measured [95% CI] | replica | hard-vs-normal: by hard / by normal |")
    P("|---|---|---|---|---|---|")
    sk = load(d, 'skill')
    rks = list(kills(rep)) if rep else []
    sks = list(kills(sk)) if sk else []

    def by_skill(f, r):
        # seat index of the killer -> its skill
        return f['skills'][r['killer']]
    cardrows = {}
    for cat, group, est in (('Vulnerability', vul, None), ('Mission', mis, None)):
        for c in group:
            cm = cardmask(c)
            k = sum(1 for _, _, m in ks if m & cm)
            kr = sum(1 for _, _, m in rks if m & cm)
            h = [0, 0]; nm_ = [0, 0]
            for f, r, m in sks:
                i = 0 if by_skill(f, r) == 'hard' else 1
                nm_[i] += 1
                h[i] += 1 if m & cm else 0
            cardrows[c['id']] = k / n
            tag = ' / '.join(c['pattern']['anyOf'])
            sktxt = f"{100*h[0]/max(nm_[0],1):.0f}% / {100*h[1]/max(nm_[1],1):.0f}%" if sks else 'n/a'
            P(f"| {cat[:4]}: {c['name']} | {tag} | {100*CARD_EST[c['id']]:.0f}% | {fmt(k, n)} | {100*kr/max(len(rks),1):.1f}% | {sktxt} |")

    # Overlap: kills matching 0 / 1 / 2+ Missions
    P("\nMissions matching one kill (main): " + ", ".join(f"{j} Missions: {100*sum(1 for _,_,m in ks if sum(1 for c in mis if m & cardmask(c))==j)/n:.0f}%" for j in range(0, 7)))
    P("Vulnerabilities matching one kill (main): " + ", ".join(f"{j}: {100*sum(1 for _,_,m in ks if sum(1 for c in vul if m & cardmask(c))==j)/n:.0f}%" for j in range(0, 7)))
    # Fact correlations that matter
    def both(a, b):
        return sum(1 for _, _, m in ks if m >> BIT[a] & 1 and m >> BIT[b] & 1) / n
    P("\nPair overlaps per kill: " + ", ".join(f"{a}&{b} {100*both(a,b):.0f}%" for a, b in [('CLOSE', 'MELEE'), ('WORLD', 'VICTIM_AIR'), ('BLAST', 'WORLD'), ('KILLER_AIR', 'VICTIM_AIR'), ('FLAWLESS', 'BLOCK'), ('CLOSE', 'LONG')]))

    # By world
    P("\n## 4. By world (main; per kill; kills n per world in the first column)\n")
    worlds = sorted({f['world'] for f in main_f})
    hdr = ['MELEE', 'BLAST', 'WORLD', 'CLOSE', 'LONG', 'VICTIM_AIR', 'KILLER_AIR', 'REBOUND', 'BLOCK', 'FLAWLESS']
    P("| World | n | fights/timeouts | " + " | ".join(h[:6] for h in hdr) + " |")
    P("|---|---|---|" + "---|" * len(hdr))
    for w in worlds:
        kk = [(f, r, m) for f, r, m in kills(main_f) if f['world'] == w]
        ff = [f for f in main_f if f['world'] == w]
        P(f"| {w} | {len(kk)} | {len(ff)}/{sum(1 for f in ff if f['timeout'])} | " + " | ".join(f"{100*sum(1 for _,_,m in kk if m>>BIT[h]&1)/max(len(kk),1):.0f}%" for h in hdr) + " |")

    # Per-arena card rates: min / max
    P("\n## 5. Per-arena spread of the Mission and Vulnerability rates (main)\n")
    arenas = sorted({f['map'] for f in main_f})
    rows = []
    for ar in arenas:
        kk = [(f, r, m) for f, r, m in kills(main_f) if f['map'] == ar]
        nn = len(kk)
        rows.append((ar, nn, {c['id']: sum(1 for _, _, m in kk if m & cardmask(c)) / max(nn, 1) for c in vul + mis}))
    P("| Card | min arena | max arena | share of arenas inside 30-50% |")
    P("|---|---|---|---|")
    for c in vul + mis:
        vals = sorted((r[2][c['id']], r[0]) for r in rows)
        inside = sum(1 for v, _ in vals if .30 <= v <= .50)
        P(f"| {c['name']} | {100*vals[0][0]:.0f}% ({vals[0][1]}) | {100*vals[-1][0]:.0f}% ({vals[-1][1]}) | {inside}/{len(vals)} |")
    with open(os.path.join(d, 'per_arena.csv'), 'w') as fh:
        fh.write('arena,world,kills,fights,timeouts,' + ','.join(c['id'] for c in vul + mis) + ',' + ','.join(hdr) + '\n')
        for ar, nn, rt in rows:
            ff = [f for f in main_f if f['map'] == ar]
            kk = [m for f, r, m in kills(ff)]
            fh.write(f"{ar},{ff[0]['world']},{nn},{len(ff)},{sum(1 for f in ff if f['timeout'])}," + ','.join(f"{rt[c['id']]:.3f}" for c in vul + mis) + ',' + ','.join(f"{sum(1 for m in kk if m>>BIT[h]&1)/max(nn,1):.3f}" for h in hdr) + '\n')

    # Per killing weapon (forced start weapon sets)
    P("\n## 6. By weapon (forced start weapon, both fighters; kills attributed to the weapon that did the killing damage)\n")
    P("| Start weapon | fights | kills | timeouts | mean s | gun | melee | blast | world | CLOSE | LONG | REBOUND | VICTIM_AIR | KILLER_AIR | BLOCK | FLAWLESS |")
    P("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for wp in 'pistol shotgun sniper uzi minigun rocket grenade sword'.split():
        fs = load(d, f"w_{wp}")
        if not fs: continue
        kk = list(kills(fs)); nn = max(len(kk), 1)
        cs = collections.Counter(r['cause'] for _, r, _ in kk)
        pr = lambda b: f"{100*sum(1 for _,_,m in kk if m>>BIT[b]&1)/nn:.0f}%"
        P(f"| {wp} | {len(fs)} | {len(kk)} | {sum(1 for f in fs if f['timeout'])} | {sum(f['time'] for f in fs)/len(fs):.1f} | " + " | ".join(f"{100*cs[c]/nn:.0f}%" for c in ('gun', 'melee', 'blast', 'world')) + f" | {pr('CLOSE')} | {pr('LONG')} | {pr('REBOUND')} | {pr('VICTIM_AIR')} | {pr('KILLER_AIR')} | {pr('BLOCK')} | {pr('FLAWLESS')} |")

    # Threshold sweeps
    P("\n## 7. Threshold sweeps (main)\n")
    def rate(t, cid):
        c = next(x for x in cards if x['id'] == cid)
        cm = cardmask(c)
        kk = list(kills(main_f, t))
        return sum(1 for _, _, m in kk if m & cm) / len(kk)
    def frate(t, fact):
        kk = list(kills(main_f, t))
        return sum(1 for _, _, m in kk if m >> BIT[fact] & 1) / len(kk)
    P("CLOSE distance (px): fact CLOSE | Glass Jaw | Brawler | Daredevil")
    for cl in (120, 160, 200, 240, 280, 320, 400):
        t = dict(DEF, close=cl)
        P(f"- {cl}: {100*frate(t,'CLOSE'):.0f}% | {100*rate(t,'vul_glass_jaw'):.0f}% | {100*rate(t,'mis_brawler'):.0f}% | {100*rate(t,'mis_daredevil'):.0f}%")
    P("\nLONG distance (px): fact LONG | Blindside | Trick Shot")
    for lg in (400, 480, 560, 640, 720, 800):
        t = dict(DEF, long=lg)
        P(f"- {lg}: {100*frate(t,'LONG'):.0f}% | {100*rate(t,'vul_blindside'):.0f}% | {100*rate(t,'mis_trick_shot'):.0f}%")
    P("\nBLOCK window (s): fact BLOCK | Parried | Riposte")
    for bw in (0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0):
        t = dict(DEF, block=bw)
        P(f"- {bw}: {100*frate(t,'BLOCK'):.0f}% | {100*rate(t,'vul_parried'):.0f}% | {100*rate(t,'mis_riposte'):.0f}%")
    P("\nFLAWLESS (killer HP at least this share of max): fact | Outclassed | Flawless")
    for fr in (1.0, 0.9, 0.75, 0.5):
        t = dict(DEF, flaw=fr)
        P(f"- {fr}: {100*frate(t,'FLAWLESS'):.0f}% | {100*rate(t,'vul_outclassed'):.0f}% | {100*rate(t,'mis_flawless'):.0f}%")
    t = dict(DEF, spec_self=True)
    P(f"\nIf an own-blast kill is a self-kill (spec, mask 0) and not a kill by the foe: kills n={len(list(kills(main_f, t)))} (was {n}); BLAST {100*frate(t,'BLAST'):.1f}% (was {100*frate(DEF,'BLAST'):.1f}%)")

    # Skill effect
    if sk:
        P("\n## 8. Skill gap run (hard vs normal, 300 fights per arena, sides swapped)\n")
        wins = collections.Counter()
        tot = 0
        for f in sk:
            if f['winner'] is None: continue
            tot += 1
            wins[f['skills'][f['winner']]] += 1
        P(f"Fights with a result {tot}; hard wins {wins['hard']} ({fmt(wins['hard'], tot)}); normal wins {wins['normal']}.")
        for sk_name in ('hard', 'normal'):
            kk = [(f, r, m) for f, r, m in sks if by_skill(f, r) == sk_name]
            P(f"- kills by {sk_name}: n={len(kk)}; " + ", ".join(f"{b} {100*sum(1 for _,_,m in kk if m>>BIT[b]&1)/len(kk):.0f}%" for b in BIT))


    # Upgrade / Curse probes
    P("\n## 9. Upgrade and Curse probes (stat changes the main sim already has; fighter A has the card, B is base; normal vs normal bots; n fights per probe)\n")
    P("A win rate is a balance check only (bot win rate does not show a card is fun). Fact columns: share of kills BY A with the fact (A's own kills), then share of A's DEATHS with the fact.")
    P("| Probe | fights | A wins [95% CI] | mean s | A kills n | MELEE | WORLD | CLOSE | VICTIM_AIR | KILLER_AIR | REBOUND | BLOCK | FLAWLESS | A deaths n | WORLD | VICTIM_AIR |")
    P("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for pr in 'double_jump ricochet knockout huge_hp huge_hp_13 glass_bones glass_bones_08 slow_hands small_mag sluggish'.split():
        fs = load(d, f"p_{pr}")
        if not fs: continue
        res = [f for f in fs if f['winner'] is not None]
        aw = sum(1 for f in res if f['winner'] == f['aSeat'])
        ka = [(f, r, m) for f, r, m in kills(fs) if r['killer'] == f['aSeat']]
        da = [(f, r, m) for f, r, m in kills(fs) if r['victim'] == f['aSeat']]
        pc = lambda kk, b: f"{100*sum(1 for _,_,m in kk if m>>BIT[b]&1)/max(len(kk),1):.0f}%"
        P(f"| {pr} | {len(fs)} | {fmt(aw, len(res))} | {sum(f['time'] for f in fs)/len(fs):.1f} | {len(ka)} | " + " | ".join(pc(ka, b) for b in ('MELEE','WORLD','CLOSE','VICTIM_AIR','KILLER_AIR','REBOUND','BLOCK','FLAWLESS')) + f" | {len(da)} | {pc(da,'WORLD')} | {pc(da,'VICTIM_AIR')} |")
    P("\nBaseline for the same columns (main, kills by either seat): " + ", ".join(f"{b} {100*sum(1 for _,_,m in ks if m>>BIT[b]&1)/n:.0f}%" for b in ('MELEE','WORLD','CLOSE','VICTIM_AIR','KILLER_AIR','REBOUND','BLOCK','FLAWLESS')))

    # Pool for the model
    if pool_out:
        pool = {'main': [], 'hard': [], 'normal_vs_hard': [], 'meta': {}}
        for f, r, m in kills(main_f):
            pool['main'].append(m)
        for f, r, m in sks:
            (pool['hard'] if by_skill(f, r) == 'hard' else pool['normal_vs_hard']).append(m)
        # who wins a fight (kills) in the skill run, per killer skill, including self-kills (winner gets mask 0)
        sw = {'hard': 0, 'normal': 0, 'selfkill_for_hard': 0, 'selfkill_for_normal': 0}
        for f in sk:
            if f['winner'] is None: continue
            sw[f['skills'][f['winner']]] += 1
        # fights with a self-kill among the main fights (winner = the survivor, mask 0 for the winner)
        selfs = sum(1 for f in main_f if any(r['self'] for r in f['records']) and not any(not r['self'] for r in f['records']))
        pool['meta'] = {'main_fights': len(main_f), 'main_selfkill_fights': selfs, 'main_timeouts': sum(1 for f in main_f if f['timeout']),
                        'skill_hard_wins': sw['hard'], 'skill_normal_wins': sw['normal'],
                        'skill_selfkill_fights': sum(1 for f in sk if any(r['self'] for r in f['records']) and not any(not r['self'] for r in f['records']))}
        json.dump(pool, open(pool_out, 'w'))
        P(f"\npool written to {pool_out}: main {len(pool['main'])}, hard {len(pool['hard'])}, normal_vs_hard {len(pool['normal_vs_hard'])}")


if __name__ == '__main__':
    main()
