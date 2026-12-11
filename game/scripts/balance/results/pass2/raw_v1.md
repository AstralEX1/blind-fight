# Pass 2 match report (9000 matches in results/pass2/raw)

Variant v1: masks recomputed from the raw harness records with these thresholds (not the product detector); the ledger check is skipped.

## 1. Scoring by roundWin (points per round win; real bots, random draft)

| roundWin | hidden share of points | 3-3 ties | fight winner loses (of non-tied) | fight winner loses (of all) | decided by hidden (tie or flip) | winner by fight wins differs | mean vuln hits / player | mean counted Mission kills / player |
|---|---|---|---|---|---|---|---|---|
| 3 | 54.5% | 26.3% | 6.17% | 4.54% | 30.9% | 4.54% | 2.89 | 2.02 |
| 4 | 47.3% | 26.3% | 3.80% | 2.80% | 29.1% | 2.80% | 2.89 | 2.02 |
| 5 | 41.8% | 26.3% | 2.08% | 1.53% | 27.8% | 1.53% | 2.89 | 2.02 |
| 6 | 37.5% | 26.3% | 1.04% | 0.77% | 27.1% | 0.77% | 2.89 | 2.02 |

Seat 0 wins 61.6% of matches (bots are symmetric, so about 50% is expected).

## 2. Draft burns (shipped bots: uniform choice)

| draft | shown | burn rate |
|---|---|---|
| 1:vulnerability | 3 | 0.0% |
| 2:mission | 4 | 25.0% |
| 3:upgrade | 4 | 24.7% |
| 4:curse | 3 | 0.0% |
| 5:upgrade | 4 | 25.1% |
| 6:intrigue | 4 | 25.2% |

Burns per match: 1.00 of 4 contested drafts (Mission, Upgrade x2, Intrigue). Vulnerability and Curse use bans and cannot burn.

## 3. Vulnerabilities (per-kill hit rate = hits on the holder / deaths of the holder)

| card | held | per-kill rate | hits per match | P(0 hits) | P(>=3 hits) |
|---|---|---|---|---|---|
| vul_blindside | 2262 | 6.2% | 0.46 | 63.0% | 1.1% |
| vul_brittle | 2255 | 22.0% | 1.63 | 21.9% | 23.6% |
| vul_clipped_wings | 2176 | 71.1% | 5.28 | 0.6% | 91.4% |
| vul_dive_bombed | 2293 | 63.3% | 4.72 | 0.8% | 86.3% |
| vul_glass_jaw | 2243 | 79.0% | 5.84 | 0.5% | 93.9% |
| vul_outclassed | 2269 | 15.9% | 1.18 | 29.9% | 12.1% |
| vul_parried | 2219 | 22.2% | 1.65 | 18.3% | 22.4% |
| vul_vertigo | 2283 | 32.3% | 2.42 | 8.8% | 43.9% |

## 4. Missions (kills of the holder in rounds 2-6; cap per match)

| card | held | per-kill rate | matching kills per match | P(0) | P(1) | P(2) | P(>=3 = cap) | mean points (no All In) |
|---|---|---|---|---|---|---|---|---|
| mis_brawler | 2261 | 78.0% | 4.82 | 1.0% | 3.4% | 8.4% | 87.2% | 5.64 |
| mis_daredevil | 2315 | 93.5% | 5.73 | 0.3% | 1.9% | 4.7% | 93.1% | 5.81 |
| mis_dive_bomb | 2246 | 64.7% | 4.07 | 1.6% | 6.1% | 12.3% | 80.0% | 5.41 |
| mis_flawless | 2190 | 15.6% | 0.97 | 37.5% | 36.8% | 18.8% | 6.9% | 1.90 |
| mis_ring_out | 2232 | 36.6% | 2.25 | 9.9% | 23.3% | 28.5% | 38.4% | 3.91 |
| mis_riposte | 2245 | 22.3% | 1.38 | 24.1% | 35.2% | 24.1% | 16.6% | 2.66 |
| mis_skeet | 2312 | 72.0% | 4.38 | 1.6% | 4.9% | 10.0% | 83.5% | 5.51 |
| mis_trick_shot | 2199 | 9.7% | 0.60 | 57.5% | 29.9% | 8.9% | 3.7% | 1.18 |

## 5. Intrigues (counterfactual: re-settle the same match without the holder's Intrigue)

| card | held | mean own points gained | mean margin swing (own - foe) | P(margin swing > 0) | P(swing >= 4) | P(swing < 0) | changes match winner | holder wins match |
|---|---|---|---|---|---|---|---|---|
| int_all_in | 1700 | 3.64 | 2.96 | 83.1% | 55.4% | 16.9% | 8.9% | 52.8% |
| int_bounty | 1738 | 2.75 | 2.75 | 78.5% | 33.2% | 0.0% | 4.7% | 50.6% |
| int_clean_sheet | 1671 | 0.69 | 0.69 | 17.2% | 17.2% | 0.0% | 1.8% | 47.1% |
| int_comeback | 1741 | 1.40 | 1.40 | 34.9% | 34.9% | 0.0% | 1.3% | 47.6% |
| int_final_blow | 1645 | 1.53 | 1.53 | 50.9% | 0.0% | 0.0% | 2.6% | 48.4% |
| int_insurance | 1651 | 0.00 | 1.77 | 82.1% | 0.0% | 0.0% | 4.1% | 49.2% |
| int_jackpot | 1665 | 3.49 | 3.49 | 87.4% | 50.3% | 0.0% | 7.3% | 51.4% |
| int_sabotage | 1651 | 0.00 | 2.67 | 66.0% | 52.1% | 0.0% | 5.6% | 53.0% |

Swing distribution (margin points, share of holders) for the Intrigues with a spread:
- int_all_in: -4: 17%, +2: 28%, +4: 12%, +6: 43%
- int_jackpot: +0: 13%, +1: 13%, +2: 11%, +3: 13%, +4: 13%, +5: 13%, +6: 12%, +7: 12%
- int_clean_sheet: +0: 83%, +4: 17%
- int_final_blow: +0: 49%, +3: 51%
- int_comeback: +0: 65%, +4: 35%
- int_bounty: +0: 21%, +1: 18%, +2: 15%, +3: 12%, +4: 10%, +5: 8%, +6: 5%, +7: 5%, +8: 3%

## 6. Upgrade effect on the fight (draft pool only) (linear model, all battles of all matches)


Upgrades never dealt by the draft (catalogue is the first 16 of the data file): upg_big_mag, upg_big_shot, upg_burn, upg_drill, upg_freeze, upg_grow, upg_quick_reload, upg_sprinter.
132942 decided battles. Coefficient = change in P(holder wins the battle) when the holder has the card and the foe does not (percentage points); ~95% CI = +-1.96 SE.

| card | effect on battle win (pp) | 95% CI (pp) | battles with card |
|---|---|---|---|
| upg_phoenix | +20.0 | +19.0 .. +21.0 | 8411 |
| upg_huge | +12.4 | +11.4 .. +13.4 | 8092 |
| upg_haymaker | +6.1 | +5.1 .. +7.1 | 8252 |
| upg_leech | +2.7 | +1.8 .. +3.7 | 8456 |
| upg_knockout | +0.0 | -1.0 .. +1.0 | 8379 |
| upg_boom | -0.3 | -1.3 .. +0.7 | 8154 |
| upg_quick_shield | -0.9 | -1.9 .. +0.1 | 8055 |
| upg_homing | -3.0 | -4.0 .. -2.0 | 8211 |
| upg_double_jump | -3.6 | -4.6 .. -2.5 | 7826 |
| upg_mirror | -3.7 | -4.7 .. -2.7 | 8270 |
| upg_railgun | -4.0 | -5.0 .. -3.0 | 8162 |
| upg_overcharge | -4.1 | -5.0 .. -3.1 | 8237 |
| upg_ricochet | -4.1 | -5.1 .. -3.1 | 8086 |
| upg_blink | -4.8 | -5.8 .. -3.8 | 8402 |
| upg_shockwave | -6.1 | -7.1 .. -5.1 | 8328 |
| upg_buckshot | -6.9 | -7.9 .. -5.9 | 8461 |

## 7. Match length (fight time only: sum of battle durations, bots, no overhead)

- Battle duration (s): mean 8.3, median 7.0, p90 14.0, p99 27.8, max 60.0; hit the harness timeout: 0.10%.
- Battles per match: mean 14.8, median 15, p90 16 (6 rounds, first to 2 battles).
- Fight time per match (s): mean 122, median 120, p90 153, p99 190.
- Fight + UI overhead (intro 0.55 s, kill-cam 1.55 s per battle, 1.05 s world banner per round; from Arena.ts): median 157 s, p90 192 s.
- With 100 s of draft and settlement pauses on top: median 257 s, p90 292 s (target 300 s: 93.4% of matches fit).
- Battles per round: 2: 53%, 3: 47%, 4: 0% (2 = a 2-0 round, 3 = 2-1).
- Kills per round: mean 2.48, p90 3.

Battle duration quantiles (s): p10: 3.7, p25: 5.1, p50: 7.0, p75: 9.8, p90: 14.0, p95: 17.8, p99: 27.8

By world (battle duration, s):

| world | battles | mean | median | p90 |
|---|---|---|---|---|
| canyon | 14925 | 12.0 | 9.8 | 21.2 |
| switch | 14929 | 11.3 | 9.2 | 19.8 |
| grass | 22504 | 8.2 | 7.0 | 14.0 |
| frost | 14908 | 8.2 | 7.4 | 13.2 |
| factory | 14948 | 7.7 | 7.2 | 12.7 |
| volcano | 7409 | 6.7 | 6.3 | 10.5 |
| skyfall | 14471 | 6.6 | 6.0 | 10.0 |
| jungle | 14716 | 6.5 | 5.9 | 10.2 |
| castle | 7423 | 6.4 | 5.9 | 11.7 |
| orbit | 7273 | 5.8 | 4.8 | 9.7 |

By arena, slowest 15 and fastest 5 (battle duration, s; the first battle of a world is always the same teaching map):

| arena | battles | mean | median | p90 |
|---|---|---|---|---|
| Crossfire | 2095 | 15.9 | 14.1 | 26.9 |
| Depot | 6716 | 14.1 | 11.5 | 24.7 |
| Haystacks | 3970 | 13.4 | 11.9 | 21.4 |
| Rooms | 6774 | 12.2 | 9.8 | 20.9 |
| Stacks | 1996 | 12.0 | 9.4 | 22.4 |
| Dynamite | 2031 | 11.7 | 10.5 | 18.6 |
| Loopback | 2007 | 11.1 | 10.1 | 17.6 |
| Church | 3960 | 10.8 | 9.7 | 16.8 |
| Wormhole | 1026 | 9.7 | 8.6 | 15.0 |
| Hollow | 6749 | 9.6 | 8.6 | 14.6 |
| Pendulum | 3366 | 9.2 | 8.3 | 14.2 |
| Press | 2019 | 9.2 | 8.2 | 14.3 |
| Sinkhole | 2563 | 9.1 | 7.9 | 14.0 |
| Quarry | 2095 | 9.0 | 8.2 | 15.1 |
| Assembly | 6788 | 8.9 | 8.0 | 13.8 |
| Binary | 991 | 4.2 | 3.8 | 5.7 |
| Drift | 2058 | 3.7 | 3.2 | 6.3 |
| Twin Rotors | 2098 | 3.1 | 3.2 | 4.0 |
| Drawbridge | 1027 | 2.2 | 1.9 | 3.9 |
| Chain Sweep | 1009 | 2.0 | 2.0 | 2.3 |

All 47 arenas: mean of arena means 7.7 s, spread (min..max of means) 2.0..15.9 s.

## 8. Kill-fact rates from the product detector (this run; per kill, converted records, self-kills excluded)

133909 kill records.

| fact | rate |
|---|---|
| MELEE | 18.9% |
| BLAST | 3.0% |
| WORLD | 32.7% |
| CLOSE | 79.0% |
| LONG | 2.4% |
| VICTIM_AIR | 71.0% |
| KILLER_AIR | 63.4% |
| REBOUND | 3.6% |
| BLOCK | 22.4% |
| FLAWLESS | 15.5% |

Cause mix: gun 45.3%, world 32.7%, melee 18.9%, blast 3.0%
