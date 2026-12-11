# Pass 3 match report: 20000 matches, files results/pass3/matches

Re-settlement in Python vs LocalLedger: 20000 of 20000 agree (totals and winner).

## Wire checks (bit 14 and the 4-record cap)

- Records: 300073; self-out records (bit 14 = 1): 39332 (13.1%).
- Records that break the rule (bit 14 set iff selfOut, facts 0 when bit 14 is set, bit 15 = credited seat, facts = sim mask): 0. Reserved bits 10-13 set: 0.
- Records per round report: 1: 151, 2: 59960, 3: 59554, 4: 335. Max = 4.

## Seat fairness (seat 0 = the match seat that the bot draft and settlement call seat A)

- Matches won by seat 0: 57.3% [56.6, 58.0].
- Rounds won by seat 0: 53.6% [53.4, 53.9].
- Decided battles won by seat 0: 52.3% [52.2, 52.5] (of 297246); double kills 1572, no-point battles 138.
- Seat 0 spawned left: wins 54.0% [53.7, 54.2]; spawned right: 50.6% [50.4, 50.9].
- Rounds decided by the first-scorer rule after a 2-2 double kill: 336 (0.28% of rounds); seat 0 won 190 of them.

Per arena, battles in full matches (seat-0 share of decided battles, 95% CI; arenas outside 40-60% flagged):

| Arena | battles | seat 0 wins | double | mean fight s | flag |
|---|---|---|---|---|---|
| Castle 2 | 2916 | 61.1% [59.3, 62.9] | 18 | 8.2 | HIGH |
| Laser Hall | 4590 | 60.2% [58.7, 61.6] | 77 | 6.5 | HIGH |
| Lifts | 4481 | 59.1% [57.7, 60.6] | 49 | 8.3 | >50 |
| Gauntlet | 2199 | 57.2% [55.1, 59.3] | 12 | 5.6 | >50 |
| Hollow | 14908 | 57.1% [56.3, 57.9] | 124 | 9.8 | >50 |
| Rooms | 14940 | 54.3% [53.5, 55.2] | 99 | 15.8 | >50 |
| Hailstorm | 15025 | 53.9% [53.1, 54.7] | 92 | 7.4 | >50 |
| Haystacks | 8898 | 53.3% [52.3, 54.4] | 32 | 13.4 | >50 |
| Meadow | 23306 | 53.2% [52.6, 53.9] | 63 | 7.2 | >50 |
| Ladder | 5915 | 53.2% [51.9, 54.4] | 22 | 6.7 | >50 |
| Singularity | 2303 | 53.1% [51.0, 55.1] | 8 | 7.1 | >50 |
| Snow | 4598 | 52.9% [51.4, 54.3] | 19 | 7.1 | >50 |
| Pit | 7745 | 52.8% [51.7, 53.9] | 21 | 6.9 | >50 |
| Church | 8912 | 52.7% [51.6, 53.7] | 39 | 8.6 | >50 |
| Crystals | 4505 | 52.5% [51.1, 54.0] | 24 | 7.5 | >50 |
| Glass Bridge | 4621 | 52.4% [50.9, 53.8] | 17 | 6.3 | >50 |
| Sinkhole | 5871 | 52.3% [51.0, 53.6] | 15 | 8.5 | >50 |
| Powder | 4603 | 52.3% [50.8, 53.7] | 26 | 7.1 | >50 |
| Relay | 4531 | 52.2% [50.7, 53.6] | 28 | 7.8 | >50 |
| Collapse | 4476 | 51.9% [50.4, 53.4] | 23 | 5.8 | >50 |
| Depot | 14945 | 51.9% [51.1, 52.7] | 73 | 13.8 | >50 |
| Dynamite | 4587 | 51.8% [50.3, 53.3] | 72 | 11.4 | >50 |
| Pendulum | 7499 | 51.7% [50.6, 52.8] | 34 | 9.1 | >50 |
| Assembly | 14974 | 51.7% [50.9, 52.5] | 68 | 8.4 | >50 |
| Chain Sweep | 2270 | 51.4% [49.3, 53.5] | 27 | 2.1 |  |
| Crossfire | 4563 | 51.4% [49.9, 52.8] | 22 | 15.1 |  |
| Canopy | 15594 | 51.3% [50.5, 52.1] | 50 | 5.7 | >50 |
| Pistons | 4554 | 51.3% [49.9, 52.8] | 19 | 7.3 |  |
| Press | 4649 | 51.3% [49.8, 52.7] | 29 | 8.4 |  |
| Binary | 2251 | 51.2% [49.2, 53.3] | 3 | 4.4 |  |
| Sawmill | 2357 | 51.1% [49.1, 53.1] | 9 | 5.9 |  |
| Whiteout | 4461 | 51.1% [49.6, 52.5] | 23 | 8.5 |  |
| Loopback | 4545 | 50.8% [49.3, 52.2] | 36 | 10.2 |  |
| Station | 2258 | 50.7% [48.7, 52.8] | 7 | 6.2 |  |
| Sandbridge | 4695 | 50.7% [49.3, 52.1] | 15 | 8.7 |  |
| Crumble | 4606 | 50.6% [49.2, 52.1] | 20 | 5.8 |  |
| Stacks | 4485 | 50.6% [49.1, 52.1] | 21 | 12.7 |  |
| Drift | 4660 | 50.5% [49.1, 52.0] | 16 | 4.4 |  |
| Forge | 2915 | 50.5% [48.7, 52.3] | 7 | 5.1 |  |
| Lianas | 5894 | 50.5% [49.2, 51.7] | 9 | 7.3 |  |
| Wormhole | 2337 | 50.0% [47.9, 52.0] | 6 | 8.1 |  |
| Twin Rotors | 4422 | 49.9% [48.4, 51.4] | 37 | 2.9 |  |
| Balance | 7499 | 49.8% [48.6, 50.9] | 23 | 4.0 |  |
| Quarry | 4490 | 49.7% [48.3, 51.2] | 27 | 11.0 |  |
| Caldera | 2929 | 49.4% [47.6, 51.2] | 12 | 7.8 |  |
| Drawbridge | 2284 | 48.4% [46.3, 50.5] | 88 | 2.4 |  |
| Mushroom Hill | 8890 | 43.9% [42.9, 45.0] | 11 | 6.5 | <50 |

## Hidden share and upsets by roundWin (same fights, re-settled)

| roundWin | hidden share | 3-3 ties | fight winner loses (of non-tied) | fight winner loses (of all) | hidden points decide (ties + flips) |
|---|---|---|---|---|---|
| 3 | 55.1% | 30.2% | 3.29% | 2.30% | 32.5% |
| 4 | 47.9% | 30.2% | 1.68% | 1.18% | 31.3% |
| 5 | 42.4% | 30.2% | 0.73% | 0.51% | 30.7% |
| 6 | 38.0% | 30.2% | 0.32% | 0.22% | 30.4% |

At roundWin 4: fight winner loses 1.2% [1.0, 1.3] of all matches, 1.7% [1.5, 1.9] of non-tied.

## Kill facts and card rates per kill (all 300073 records; self-outs count as mask 0)

| Fact | per kill |
|---|---|
| MELEE | 15.0% |
| BLAST | 2.5% |
| WORLD | 19.3% |
| CLOSE | 28.5% |
| LONG | 19.6% |
| VICTIM_AIR | 45.3% |
| KILLER_AIR | 40.9% |
| REBOUND | 5.4% |
| BLOCK | 39.1% |
| FLAWLESS | 33.1% |
| self-out | 13.1% |
| no fact at all (self-outs included) | 14.5% |

Vulnerability (design band 25-40% per kill) and Mission (30-50% per kill; per match: holder from round 2):

| Card | name | per kill | band | per match (holder): P(>=1) / mean / P(cap 3) |
|---|---|---|---|---|
| vul_clipped_wings | Clipped Wings | 45.3% | HIGH | hits on holder per match: mean 3.41, P(>=1) 97.5% (n=4996) |
| vul_glass_jaw | Glass Jaw | 28.5% | in | hits on holder per match: mean 2.11, P(>=1) 88.6% (n=4912) |
| vul_vertigo | Vertigo | 50.0% | HIGH | hits on holder per match: mean 3.76, P(>=1) 98.3% (n=4927) |
| vul_brittle | Bulletproof | 36.9% | in | hits on holder per match: mean 2.76, P(>=1) 93.6% (n=5110) |
| vul_blindside | Blindside | 42.5% | HIGH | hits on holder per match: mean 3.20, P(>=1) 96.8% (n=4994) |
| vul_outclassed | Outclassed | 33.1% | in | hits on holder per match: mean 2.51, P(>=1) 92.9% (n=4915) |
| vul_parried | Parried | 39.1% | in | hits on holder per match: mean 2.95, P(>=1) 96.2% (n=5125) |
| vul_dive_bombed | Dive-Bombed | 40.9% | HIGH | hits on holder per match: mean 3.05, P(>=1) 96.3% (n=5021) |
| mis_skeet | Skeet | 45.3% | in | 95.1% / 2.79 / 55.3% (n=4993) |
| mis_dive_bomb | Dive Bomb | 40.9% | in | 93.9% / 2.54 / 47.7% (n=4958) |
| mis_brawler | Brawler | 30.2% | in | 85.1% / 1.83 / 26.4% (n=4995) |
| mis_ring_out | No Bullets | 36.9% | in | 90.9% / 2.33 / 42.1% (n=4966) |
| mis_trick_shot | Trick Shot | 53.6% | HIGH | 97.7% / 3.37 / 68.7% (n=5076) |
| mis_riposte | Riposte | 39.5% | in | 92.4% / 2.43 / 44.4% (n=5035) |
| mis_flawless | Untouched | 44.7% | in | 94.8% / 2.79 / 55.6% (n=4947) |
| mis_daredevil | Daredevil | 49.6% | in | 96.9% / 3.11 / 62.7% (n=5030) |

## Intrigue (roundWin 4; swing = holder margin with the card minus margin with no Intrigue, foe card unchanged)

| Intrigue | held | mean swing | swing < 0 | turns a loss into a win | holder wins match | hindsight best when shown |
|---|---|---|---|---|---|---|
| int_comeback | 3780 | +1.42 | 0.0% | 1.0% | 46.7% | 22.8% |
| int_insurance | 3690 | +2.04 | 0.0% | 4.9% | 51.1% | 14.7% |
| int_all_in | 3801 | +1.09 | 54.7% | 4.6% | 48.6% | 33.7% |
| int_sabotage | 3716 | +2.73 | 0.0% | 6.5% | 53.2% | 36.7% |
| int_final_blow | 3775 | +1.47 | 0.0% | 2.8% | 48.7% | 13.2% |
| int_bounty | 3791 | +2.84 | 0.0% | 7.0% | 53.3% | 34.5% |
| int_clean_sheet | 3818 | +0.99 | 0.0% | 1.5% | 47.4% | 15.7% |
| int_jackpot | 3723 | +2.00 | 0.0% | 4.5% | 51.1% | 28.6% |

"Hindsight best when shown" = share of (seat, pool) cases with the card in the shown 4 where it gives the best margin (ties split); uniform = 25%. Pools: 40000.
Burns per match: intrigue 0.248, mission 0.250, upgrade 0.500.

## Match length (bots; overhead per battle 0.55 s intro + 1.55 s kill-cam, 1.05 s per round, plus 100 s draft and settlement pauses as in pass 2)

- Battles per match: mean 14.95, median 15, p90 16.
- Fight time per battle: mean 8.4 s, median 7.1, p90 14.1, p99 29.5; timeouts 455 (0.15%).
- Fight time per match: median 123 s, p90 157 s.
- Whole match with overhead: median 261 s, p90 296 s; share at or under 300 s: 91.9%.
