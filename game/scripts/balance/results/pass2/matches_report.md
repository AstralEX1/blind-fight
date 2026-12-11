# Pass 2 match report (20000 matches in results/pass2/matches)

Python re-settlement vs LocalLedger lines: 20000/20000 identical (0 differ).

## 1. Scoring by roundWin (points per round win; real bots, random draft)

| roundWin | hidden share of points | 3-3 ties | fight winner loses (of non-tied) | fight winner loses (of all) | decided by hidden (tie or flip) | winner by fight wins differs | mean vuln hits / player | mean counted Mission kills / player |
|---|---|---|---|---|---|---|---|---|
| 3 | 54.6% | 25.9% | 6.36% | 4.71% | 30.6% | 4.71% | 2.92 | 2.01 |
| 4 | 47.5% | 25.9% | 3.81% | 2.83% | 28.7% | 2.83% | 2.92 | 2.01 |
| 5 | 41.9% | 25.9% | 2.13% | 1.57% | 27.5% | 1.57% | 2.92 | 2.01 |
| 6 | 37.6% | 25.9% | 1.17% | 0.86% | 26.8% | 0.86% | 2.92 | 2.01 |

Seat 0 wins 61.7% of matches (bots are symmetric, so about 50% is expected).

## 2. Draft burns (shipped bots: uniform choice)

| draft | shown | burn rate |
|---|---|---|
| 1:vulnerability | 3 | 0.0% |
| 2:mission | 4 | 25.0% |
| 3:upgrade | 4 | 25.0% |
| 4:curse | 3 | 0.0% |
| 5:upgrade | 4 | 25.1% |
| 6:intrigue | 4 | 24.8% |

Burns per match: 1.00 of 4 contested drafts (Mission, Upgrade x2, Intrigue). Vulnerability and Curse use bans and cannot burn.

## 3. Vulnerabilities (per-kill hit rate = hits on the holder / deaths of the holder)

| card | held | per-kill rate | hits per match | P(0 hits) | P(>=3 hits) |
|---|---|---|---|---|---|
| vul_blindside | 4994 | 7.9% | 0.59 | 55.7% | 2.1% |
| vul_brittle | 5110 | 22.5% | 1.67 | 22.2% | 24.7% |
| vul_clipped_wings | 4996 | 71.2% | 5.31 | 0.5% | 91.2% |
| vul_dive_bombed | 5021 | 62.5% | 4.69 | 0.8% | 86.5% |
| vul_glass_jaw | 4912 | 78.9% | 5.87 | 0.3% | 94.2% |
| vul_outclassed | 4915 | 15.6% | 1.15 | 32.6% | 11.3% |
| vul_parried | 5125 | 22.5% | 1.68 | 17.7% | 23.5% |
| vul_vertigo | 4927 | 32.8% | 2.43 | 7.9% | 45.1% |

## 4. Missions (kills of the holder in rounds 2-6; cap per match)

| card | held | per-kill rate | matching kills per match | P(0) | P(1) | P(2) | P(>=3 = cap) | mean points (no All In) |
|---|---|---|---|---|---|---|---|---|
| mis_brawler | 4995 | 78.2% | 4.87 | 1.0% | 3.6% | 7.0% | 88.4% | 5.66 |
| mis_daredevil | 5030 | 93.5% | 5.81 | 0.5% | 1.6% | 4.7% | 93.3% | 5.82 |
| mis_dive_bomb | 4958 | 63.9% | 3.96 | 1.7% | 6.8% | 13.1% | 78.4% | 5.36 |
| mis_flawless | 4947 | 15.4% | 0.95 | 40.1% | 34.8% | 17.0% | 8.0% | 1.86 |
| mis_ring_out | 4966 | 36.3% | 2.25 | 10.7% | 22.2% | 27.5% | 39.7% | 3.92 |
| mis_riposte | 5035 | 22.0% | 1.37 | 25.3% | 34.4% | 23.8% | 16.4% | 2.63 |
| mis_skeet | 4993 | 71.7% | 4.44 | 1.1% | 4.4% | 9.5% | 85.0% | 5.57 |
| mis_trick_shot | 5076 | 11.1% | 0.69 | 53.3% | 30.8% | 11.5% | 4.4% | 1.34 |

## 5. Intrigues (counterfactual: re-settle the same match without the holder's Intrigue)

| card | held | mean own points gained | mean margin swing (own - foe) | P(margin swing > 0) | P(swing >= 4) | P(swing < 0) | changes match winner | holder wins match |
|---|---|---|---|---|---|---|---|---|
| int_all_in | 3801 | 3.72 | 3.08 | 83.9% | 57.3% | 16.1% | 8.8% | 53.2% |
| int_bounty | 3791 | 2.84 | 2.84 | 80.5% | 34.6% | 0.0% | 5.5% | 51.8% |
| int_clean_sheet | 3818 | 0.69 | 0.69 | 17.2% | 17.2% | 0.0% | 1.4% | 45.4% |
| int_comeback | 3780 | 1.51 | 1.51 | 37.8% | 37.8% | 0.0% | 1.1% | 45.9% |
| int_final_blow | 3775 | 1.48 | 1.48 | 49.2% | 0.0% | 0.0% | 2.7% | 48.5% |
| int_insurance | 3690 | 0.00 | 1.79 | 82.8% | 0.0% | 0.0% | 3.8% | 48.6% |
| int_jackpot | 3723 | 3.53 | 3.53 | 87.5% | 50.1% | 0.0% | 7.6% | 55.6% |
| int_sabotage | 3716 | 0.00 | 2.67 | 66.2% | 53.8% | 0.0% | 6.5% | 51.1% |

Swing distribution (margin points, share of holders) for the Intrigues with a spread:
- int_all_in: -4: 16%, +2: 27%, +4: 12%, +6: 45%
- int_jackpot: +0: 13%, +1: 12%, +2: 12%, +3: 13%, +4: 12%, +5: 12%, +6: 13%, +7: 13%
- int_clean_sheet: +0: 83%, +4: 17%
- int_final_blow: +0: 51%, +3: 49%
- int_comeback: +0: 62%, +4: 38%
- int_bounty: +0: 20%, +1: 19%, +2: 16%, +3: 11%, +4: 9%, +5: 8%, +6: 6%, +7: 5%, +8: 3%

## 6. Upgrade effect on the fight (draft pool only) (linear model, all battles of all matches)


Upgrades never dealt by the draft (catalogue is the first 16 of the data file): upg_big_mag, upg_big_shot, upg_burn, upg_drill, upg_freeze, upg_grow, upg_quick_reload, upg_sprinter.
295884 decided battles. Coefficient = change in P(holder wins the battle) when the holder has the card and the foe does not (percentage points); ~95% CI = +-1.96 SE.

| card | effect on battle win (pp) | 95% CI (pp) | battles with card |
|---|---|---|---|
| upg_phoenix | +20.3 | +19.6 .. +20.9 | 17582 |
| upg_huge | +13.4 | +12.7 .. +14.0 | 18136 |
| upg_haymaker | +6.0 | +5.4 .. +6.7 | 18652 |
| upg_leech | +2.7 | +2.0 .. +3.3 | 18855 |
| upg_knockout | +0.0 | -0.6 .. +0.7 | 18049 |
| upg_quick_shield | -0.1 | -0.8 .. +0.6 | 18538 |
| upg_boom | -0.6 | -1.3 .. +0.0 | 18882 |
| upg_mirror | -3.1 | -3.8 .. -2.5 | 18381 |
| upg_homing | -3.2 | -3.9 .. -2.6 | 18349 |
| upg_double_jump | -3.6 | -4.3 .. -2.9 | 18515 |
| upg_overcharge | -4.3 | -5.0 .. -3.7 | 18039 |
| upg_railgun | -4.4 | -5.1 .. -3.8 | 18326 |
| upg_ricochet | -4.6 | -5.3 .. -3.9 | 18088 |
| upg_blink | -5.0 | -5.7 .. -4.4 | 18050 |
| upg_shockwave | -6.1 | -6.8 .. -5.4 | 18509 |
| upg_buckshot | -7.2 | -7.8 .. -6.5 | 18183 |

## 7. Match length (fight time only: sum of battle durations, bots, no overhead)

- Battle duration (s): mean 8.2, median 7.0, p90 14.0, p99 27.9, max 60.0; hit the harness timeout: 0.09%.
- Battles per match: mean 14.9, median 15, p90 16 (6 rounds, first to 2 battles).
- Fight time per match (s): mean 122, median 120, p90 153, p99 189.
- Fight + UI overhead (intro 0.55 s, kill-cam 1.55 s per battle, 1.05 s world banner per round; from Arena.ts): median 158 s, p90 192 s.
- With 100 s of draft and settlement pauses on top: median 258 s, p90 292 s (target 300 s: 93.6% of matches fit).
- Battles per round: 2: 52%, 3: 47%, 4: 0% (2 = a 2-0 round, 3 = 2-1).
- Kills per round: mean 2.48, p90 3.

Battle duration quantiles (s): p10: 3.7, p25: 5.1, p50: 7.0, p75: 9.7, p90: 14.0, p95: 17.8, p99: 27.9

By world (battle duration, s):

| world | battles | mean | median | p90 |
|---|---|---|---|---|
| canyon | 33250 | 12.0 | 9.8 | 21.1 |
| switch | 32882 | 11.3 | 9.1 | 19.8 |
| grass | 49773 | 8.3 | 7.0 | 14.0 |
| frost | 32876 | 8.2 | 7.4 | 13.4 |
| factory | 32724 | 7.7 | 7.2 | 12.6 |
| volcano | 16407 | 6.8 | 6.3 | 10.6 |
| skyfall | 33095 | 6.6 | 6.0 | 10.0 |
| jungle | 33207 | 6.5 | 5.9 | 10.2 |
| castle | 16452 | 6.4 | 5.9 | 11.8 |
| orbit | 16400 | 5.8 | 4.7 | 9.6 |

By arena, slowest 15 and fastest 5 (battle duration, s; the first battle of a world is always the same teaching map):

| arena | battles | mean | median | p90 |
|---|---|---|---|---|
| Crossfire | 4574 | 16.0 | 14.3 | 27.2 |
| Depot | 14947 | 13.9 | 11.3 | 24.4 |
| Haystacks | 8747 | 13.4 | 11.8 | 21.4 |
| Rooms | 14875 | 12.0 | 9.8 | 20.7 |
| Stacks | 4492 | 11.9 | 9.2 | 22.0 |
| Dynamite | 4630 | 11.6 | 10.5 | 18.7 |
| Loopback | 4429 | 11.2 | 10.3 | 18.2 |
| Church | 8929 | 10.8 | 9.7 | 16.6 |
| Wormhole | 2271 | 10.0 | 8.8 | 15.0 |
| Hollow | 14865 | 9.6 | 8.7 | 14.6 |
| Quarry | 4550 | 9.2 | 8.3 | 15.8 |
| Pendulum | 7481 | 9.2 | 8.3 | 14.2 |
| Sinkhole | 5891 | 9.1 | 8.0 | 13.8 |
| Press | 4472 | 9.0 | 8.0 | 13.7 |
| Assembly | 14781 | 8.9 | 7.9 | 14.0 |
| Binary | 2257 | 4.3 | 3.9 | 5.8 |
| Drift | 4605 | 3.8 | 3.2 | 6.5 |
| Twin Rotors | 4529 | 3.1 | 3.3 | 3.9 |
| Drawbridge | 2196 | 2.2 | 1.9 | 3.9 |
| Chain Sweep | 2246 | 2.0 | 2.0 | 2.3 |

All 47 arenas: mean of arena means 7.7 s, spread (min..max of means) 2.0..16.0 s.

## 8. Kill-fact rates from the product detector (this run; per kill, converted records, self-kills excluded)

297923 kill records.

| fact | rate |
|---|---|
| MELEE | 19.3% |
| BLAST | 3.1% |
| WORLD | 32.6% |
| CLOSE | 79.0% |
| LONG | 2.3% |
| VICTIM_AIR | 71.3% |
| KILLER_AIR | 62.6% |
| REBOUND | 5.3% |
| BLOCK | 22.6% |
| FLAWLESS | 15.4% |

Cause mix: gun 45.0%, world 32.6%, melee 19.3%, blast 3.1%
