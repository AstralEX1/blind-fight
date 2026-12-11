# facts_agg output for scripts/balance/results/pass1

## 1. Samples

- main: fights 28200, kills 28327, timeouts 7 (0.0%), self-kills 0, own-blast credited to foe 32, same-step double deaths 134, mean fight time 7.6s
- replica: fights 9400, kills 9446, timeouts 2 (0.0%), self-kills 0, own-blast credited to foe 7, same-step double deaths 48, mean fight time 7.6s
- skill: fights 14100, kills 14144, timeouts 6 (0.0%), self-kills 0, own-blast credited to foe 16, same-step double deaths 50, mean fight time 7.6s
- w_pistol: fights 4700, kills 4724, timeouts 4 (0.1%), self-kills 0, own-blast credited to foe 4, same-step double deaths 28, mean fight time 9.3s
- w_shotgun: fights 4700, kills 4745, timeouts 0 (0.0%), self-kills 0, own-blast credited to foe 2, same-step double deaths 45, mean fight time 6.3s
- w_sniper: fights 4700, kills 4741, timeouts 2 (0.0%), self-kills 0, own-blast credited to foe 4, same-step double deaths 43, mean fight time 6.3s
- w_uzi: fights 4700, kills 4718, timeouts 1 (0.0%), self-kills 0, own-blast credited to foe 4, same-step double deaths 19, mean fight time 7.5s
- w_minigun: fights 4700, kills 4198, timeouts 523 (11.1%), self-kills 0, own-blast credited to foe 5, same-step double deaths 21, mean fight time 16.7s
- w_rocket: fights 4700, kills 4645, timeouts 68 (1.4%), self-kills 0, own-blast credited to foe 30, same-step double deaths 13, mean fight time 9.0s
- w_grenade: fights 4700, kills 4710, timeouts 5 (0.1%), self-kills 0, own-blast credited to foe 36, same-step double deaths 15, mean fight time 9.0s
- w_sword: fights 4700, kills 4589, timeouts 121 (2.6%), self-kills 0, own-blast credited to foe 0, same-step double deaths 10, mean fight time 6.1s

## 2. Kill-fact rates


### main: normal vs normal, natural gun drops, all 47 arenas, victim/killer air = state at the START of the kill tick (recommended) (kills n=28327)

| Fact | Bit | A2 estimate | Measured per kill [95% CI] |
|---|---|---|---|
| MELEE | 0 | 12% |  17.5% [17.0,17.9] |
| BLAST | 1 | 10% |   0.8% [ 0.7, 0.9] |
| WORLD | 2 | 33% |  37.8% [37.3,38.4] |
| CLOSE | 3 | 32% |  76.6% [76.1,77.1] |
| LONG | 4 | 9% |   4.2% [ 3.9, 4.4] |
| VICTIM_AIR | 5 | 47% |  72.2% [71.6,72.7] |
| KILLER_AIR | 6 | 33% |  65.4% [64.9,66.0] |
| REBOUND | 7 | 7% |   2.5% [ 2.3, 2.7] |
| BLOCK | 8 | 25% |  19.8% [19.4,20.3] |
| FLAWLESS | 9 | 28% |  13.9% [13.5,14.3] |
| (no cause bit = gunshot) | - | 45% |  43.9% [43.3,44.5] |

### main, air = state AFTER the tick (what kill() sees today: the hit has already set grounded=false) (kills n=28327)

| Fact | Bit | A2 estimate | Measured per kill [95% CI] |
|---|---|---|---|
| MELEE | 0 | 12% |  17.5% [17.0,17.9] |
| BLAST | 1 | 10% |   0.8% [ 0.7, 0.9] |
| WORLD | 2 | 33% |  37.8% [37.3,38.4] |
| CLOSE | 3 | 32% |  76.6% [76.1,77.1] |
| LONG | 4 | 9% |   4.2% [ 3.9, 4.4] |
| VICTIM_AIR | 5 | 47% | 100.0% [100.0,100.0] |
| KILLER_AIR | 6 | 33% |  66.0% [65.5,66.6] |
| REBOUND | 7 | 7% |   2.5% [ 2.3, 2.7] |
| BLOCK | 8 | 25% |  19.8% [19.4,20.3] |
| FLAWLESS | 9 | 28% |  13.9% [13.5,14.3] |
| (no cause bit = gunshot) | - | 45% |  43.9% [43.3,44.5] |

### replica (other seed) (kills n=9446)

| Fact | Bit | A2 estimate | Measured per kill [95% CI] |
|---|---|---|---|
| MELEE | 0 | 12% |  17.6% [16.8,18.4] |
| BLAST | 1 | 10% |   0.8% [ 0.6, 0.9] |
| WORLD | 2 | 33% |  38.0% [37.0,39.0] |
| CLOSE | 3 | 32% |  77.4% [76.6,78.2] |
| LONG | 4 | 9% |   4.2% [ 3.8, 4.6] |
| VICTIM_AIR | 5 | 47% |  72.3% [71.4,73.2] |
| KILLER_AIR | 6 | 33% |  65.1% [64.2,66.1] |
| REBOUND | 7 | 7% |   2.5% [ 2.2, 2.9] |
| BLOCK | 8 | 25% |  20.2% [19.4,21.0] |
| FLAWLESS | 9 | 28% |  13.4% [12.7,14.1] |
| (no cause bit = gunshot) | - | 45% |  43.7% [42.7,44.7] |

### Cause detail (main)

| cause | source | kills | share |
|---|---|---|---|
| world | edge | 7608 | 26.9% |
| gun | pistol | 7183 | 25.4% |
| melee | fist | 4664 | 16.5% |
| gun | pistol? | 3427 | 12.1% |
| world | ball | 1030 | 3.6% |
| world | slab | 607 | 2.1% |
| world | bar | 600 | 2.1% |
| gun | shotgun | 394 | 1.4% |
| melee | sword | 284 | 1.0% |
| world | spikes|well | 271 | 1.0% |
| gun | fist? | 262 | 0.9% |
| gun | sniper? | 259 | 0.9% |
| world | laser | 244 | 0.9% |
| gun | shotgun? | 238 | 0.8% |
| gun | uzi | 235 | 0.8% |
| gun | sniper | 229 | 0.8% |
| world | saw | 203 | 0.7% |
| blast | barrel | 120 | 0.4% |
| world | box | 101 | 0.4% |
| gun | minigun | 97 | 0.3% |
| blast | rocket | 96 | 0.3% |
| gun | uzi? | 67 | 0.2% |
| world | crush | 48 | 0.2% |
| gun | thrown | 25 | 0.1% |
| blast | grenade | 19 | 0.1% |
| gun | minigun? | 15 | 0.1% |
| gun | rocket? | 1 | 0.0% |

World kills by source: edge:bottom 5299, edge:left 1145, ball 1030, edge:top 761, slab 607, bar 600, edge:right 403, spikes|well 271, laser 244, saw 203, box 101, crush 48

Self-kills in main: 0 of 28327 records (0.0%); own rocket/grenade blast that the sim credits to the FOE: 32 (0.1% of records).
Killer's weapon at the kill (before the step): pistol 48%, fists 45%, shotgun 2%, sniper 2%, sword 1%, uzi 1%, minigun 0%, rocket 0%, grenade 0%

## 3. Per-card per-kill rates (main, default thresholds)

| Card | Pattern | A2 est | Measured [95% CI] | replica | hard-vs-normal: by hard / by normal |
|---|---|---|---|---|---|
| Vuln: Clipped Wings | VICTIM_AIR | 46% |  72.2% [71.6,72.7] | 72.3% | 71% / 75% |
| Vuln: Glass Jaw | CLOSE | 33% |  76.6% [76.1,77.1] | 77.4% | 76% / 77% |
| Vuln: Vertigo | WORLD | 33% |  37.8% [37.3,38.4] | 38.0% | 37% / 39% |
| Vuln: Brittle | MELEE / BLAST | 22% |  18.3% [17.9,18.8] | 18.3% | 21% / 17% |
| Vuln: Blindside | LONG / REBOUND | 16% |   6.6% [ 6.3, 6.9] | 6.7% | 7% / 5% |
| Vuln: Outclassed | FLAWLESS | 28% |  13.9% [13.5,14.3] | 13.4% | 16% / 12% |
| Vuln: Parried | BLOCK | 25% |  19.8% [19.4,20.3] | 20.2% | 23% / 20% |
| Vuln: Dive-Bombed | KILLER_AIR | 33% |  65.4% [64.9,66.0] | 65.1% | 65% / 66% |
| Miss: Skeet | VICTIM_AIR | 46% |  72.2% [71.6,72.7] | 72.3% | 71% / 75% |
| Miss: Dive Bomb | KILLER_AIR | 33% |  65.4% [64.9,66.0] | 65.1% | 65% / 66% |
| Miss: Brawler | MELEE / CLOSE | 33% |  76.6% [76.1,77.1] | 77.4% | 76% / 77% |
| Miss: Ring Out | WORLD / BLAST | 43% |  38.6% [38.1,39.2] | 38.7% | 38% / 40% |
| Miss: Trick Shot | REBOUND / LONG / BLAST | 25% |   7.4% [ 7.1, 7.8] | 7.5% | 8% / 5% |
| Miss: Riposte | BLOCK | 25% |  19.8% [19.4,20.3] | 20.2% | 23% / 20% |
| Miss: Flawless | FLAWLESS | 28% |  13.9% [13.5,14.3] | 13.4% | 16% / 12% |
| Miss: Daredevil | CLOSE / KILLER_AIR | 55% |  93.7% [93.4,94.0] | 93.9% | 94% / 94% |

Missions matching one kill (main): 0 Missions: 0%, 1 Missions: 1%, 2 Missions: 15%, 3 Missions: 20%, 4 Missions: 32%, 5 Missions: 24%, 6 Missions: 7%
Vulnerabilities matching one kill (main): 0: 0%, 1: 6%, 2: 23%, 3: 34%, 4: 28%, 5: 8%, 6: 1%

Pair overlaps per kill: CLOSE&MELEE 17%, WORLD&VICTIM_AIR 35%, BLAST&WORLD 0%, KILLER_AIR&VICTIM_AIR 55%, FLAWLESS&BLOCK 3%, CLOSE&LONG 0%

## 4. By world (main; per kill; kills n per world in the first column)

| World | n | fights/timeouts | MELEE | BLAST | WORLD | CLOSE | LONG | VICTIM | KILLER | REBOUN | BLOCK | FLAWLE |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| canyon | 3013 | 3000/0 | 15% | 4% | 13% | 85% | 4% | 62% | 60% | 3% | 18% | 13% |
| castle | 3071 | 3000/0 | 15% | 0% | 62% | 69% | 19% | 74% | 68% | 2% | 10% | 12% |
| factory | 3022 | 3000/0 | 28% | 0% | 41% | 73% | 10% | 71% | 64% | 2% | 11% | 5% |
| frost | 3004 | 3000/0 | 18% | 0% | 42% | 71% | 2% | 74% | 67% | 2% | 22% | 15% |
| grass | 2404 | 2400/0 | 18% | 1% | 29% | 80% | 0% | 69% | 60% | 3% | 22% | 15% |
| jungle | 2401 | 2400/0 | 14% | 0% | 36% | 72% | 0% | 75% | 68% | 2% | 22% | 14% |
| orbit | 3003 | 3000/0 | 7% | 0% | 59% | 68% | 0% | 92% | 81% | 1% | 26% | 23% |
| skyfall | 3006 | 3000/0 | 13% | 1% | 42% | 80% | 1% | 69% | 60% | 3% | 28% | 14% |
| switch | 2999 | 3000/7 | 21% | 1% | 21% | 87% | 2% | 68% | 62% | 3% | 22% | 12% |
| volcano | 2404 | 2400/0 | 26% | 0% | 27% | 82% | 0% | 68% | 64% | 3% | 18% | 16% |

## 5. Per-arena spread of the Mission and Vulnerability rates (main)

| Card | min arena | max arena | share of arenas inside 30-50% |
|---|---|---|---|
| Clipped Wings | 30% (Castle 2) | 98% (Station) | 2/47 |
| Glass Jaw | 1% (Twin Rotors) | 100% (Laser Hall) | 2/47 |
| Vertigo | 1% (Hollow) | 100% (Chain Sweep) | 14/47 |
| Brittle | 0% (Chain Sweep) | 75% (Castle 2) | 2/47 |
| Blindside | 0% (Chain Sweep) | 86% (Drawbridge) | 1/47 |
| Outclassed | 0% (Chain Sweep) | 40% (Binary) | 5/47 |
| Parried | 0% (Chain Sweep) | 49% (Balance) | 4/47 |
| Dive-Bombed | 26% (Castle 2) | 95% (Chain Sweep) | 3/47 |
| Skeet | 30% (Castle 2) | 98% (Station) | 2/47 |
| Dive Bomb | 26% (Castle 2) | 95% (Chain Sweep) | 3/47 |
| Brawler | 1% (Twin Rotors) | 100% (Laser Hall) | 2/47 |
| Ring Out | 2% (Hollow) | 100% (Chain Sweep) | 15/47 |
| Trick Shot | 0% (Chain Sweep) | 86% (Drawbridge) | 1/47 |
| Riposte | 0% (Chain Sweep) | 49% (Balance) | 4/47 |
| Flawless | 0% (Chain Sweep) | 40% (Binary) | 5/47 |
| Daredevil | 64% (Twin Rotors) | 100% (Laser Hall) | 0/47 |

## 6. By weapon (forced start weapon, both fighters; kills attributed to the weapon that did the killing damage)

| Start weapon | fights | kills | timeouts | mean s | gun | melee | blast | world | CLOSE | LONG | REBOUND | VICTIM_AIR | KILLER_AIR | BLOCK | FLAWLESS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pistol | 4700 | 4724 | 4 | 9.3 | 68% | 2% | 1% | 29% | 56% | 7% | 7% | 70% | 65% | 31% | 16% |
| shotgun | 4700 | 4745 | 0 | 6.3 | 61% | 7% | 1% | 31% | 67% | 6% | 4% | 78% | 68% | 33% | 19% |
| sniper | 4700 | 4741 | 2 | 6.3 | 66% | 3% | 0% | 31% | 31% | 21% | 7% | 73% | 67% | 35% | 38% |
| uzi | 4700 | 4718 | 1 | 7.5 | 55% | 13% | 1% | 31% | 75% | 3% | 7% | 77% | 68% | 36% | 14% |
| minigun | 4700 | 4198 | 523 | 16.7 | 52% | 6% | 1% | 41% | 65% | 6% | 6% | 84% | 67% | 37% | 19% |
| rocket | 4700 | 4645 | 68 | 9.0 | 40% | 11% | 6% | 43% | 64% | 8% | 3% | 75% | 66% | 22% | 22% |
| grenade | 4700 | 4710 | 5 | 9.0 | 37% | 17% | 2% | 44% | 69% | 5% | 3% | 74% | 65% | 20% | 18% |
| sword | 4700 | 4589 | 121 | 6.1 | 0% | 71% | 0% | 28% | 86% | 5% | 0% | 56% | 51% | 11% | 30% |

## 7. Threshold sweeps (main)

CLOSE distance (px): fact CLOSE | Glass Jaw | Brawler | Daredevil
- 120: 56% | 56% | 56% | 87%
- 160: 65% | 65% | 65% | 90%
- 200: 72% | 72% | 72% | 92%
- 240: 77% | 77% | 77% | 94%
- 280: 81% | 81% | 81% | 95%
- 320: 84% | 84% | 84% | 96%
- 400: 88% | 88% | 88% | 97%

LONG distance (px): fact LONG | Blindside | Trick Shot
- 400: 12% | 14% | 15%
- 480: 8% | 11% | 11%
- 560: 6% | 8% | 9%
- 640: 4% | 7% | 7%
- 720: 3% | 6% | 7%
- 800: 2% | 4% | 5%

BLOCK window (s): fact BLOCK | Parried | Riposte
- 0.25: 12% | 12% | 12%
- 0.5: 15% | 15% | 15%
- 0.75: 17% | 17% | 17%
- 1.0: 20% | 20% | 20%
- 1.5: 26% | 26% | 26%
- 2.0: 32% | 32% | 32%
- 3.0: 41% | 41% | 41%

FLAWLESS (killer HP at least this share of max): fact | Outclassed | Flawless
- 1.0: 14% | 14% | 14%
- 0.9: 14% | 14% | 14%
- 0.75: 24% | 24% | 24%
- 0.5: 55% | 55% | 55%

If an own-blast kill is a self-kill (spec, mask 0) and not a kill by the foe: kills n=28327 (was 28327); BLAST 0.7% (was 0.8%)

## 8. Skill gap run (hard vs normal, 300 fights per arena, sides swapped)

Fights with a result 14094; hard wins 8373 ( 59.4% [58.6,60.2]); normal wins 5721.
- kills by hard: n=8401; MELEE 20%, BLAST 1%, WORLD 37%, CLOSE 76%, LONG 4%, VICTIM_AIR 71%, KILLER_AIR 65%, REBOUND 3%, BLOCK 23%, FLAWLESS 16%
- kills by normal: n=5743; MELEE 16%, BLAST 1%, WORLD 39%, CLOSE 77%, LONG 2%, VICTIM_AIR 75%, KILLER_AIR 66%, REBOUND 2%, BLOCK 20%, FLAWLESS 12%

## 9. Upgrade and Curse probes (stat changes the main sim already has; fighter A has the card, B is base; normal vs normal bots; n fights per probe)

A win rate is a balance check only (bot win rate does not show a card is fun). Fact columns: share of kills BY A with the fact (A's own kills), then share of A's DEATHS with the fact.
| Probe | fights | A wins [95% CI] | mean s | A kills n | MELEE | WORLD | CLOSE | VICTIM_AIR | KILLER_AIR | REBOUND | BLOCK | FLAWLESS | A deaths n | WORLD | VICTIM_AIR |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| double_jump | 4700 |  51.2% [49.8,52.7] | 7.6 | 2413 | 17% | 39% | 78% | 74% | 70% | 2% | 20% | 14% | 2306 | 39% | 75% |
| ricochet | 4700 |  49.4% [47.9,50.8] | 7.4 | 2327 | 19% | 37% | 77% | 73% | 66% | 4% | 18% | 13% | 2373 | 37% | 73% |
| knockout | 4700 |  54.3% [52.9,55.8] | 8.0 | 2557 | 11% | 42% | 72% | 74% | 66% | 2% | 20% | 16% | 2156 | 42% | 77% |
| huge_hp | 4700 |  70.3% [68.9,71.6] | 8.6 | 3302 | 20% | 40% | 76% | 74% | 66% | 3% | 19% | 9% | 1397 | 29% | 71% |
| huge_hp_13 | 4700 |  63.9% [62.6,65.3] | 8.2 | 3004 | 19% | 41% | 76% | 74% | 67% | 3% | 18% | 10% | 1698 | 26% | 71% |
| glass_bones | 4700 |  34.9% [33.6,36.3] | 6.5 | 1649 | 16% | 40% | 75% | 74% | 66% | 2% | 18% | 19% | 3068 | 31% | 70% |
| glass_bones_08 | 4700 |  40.2% [38.8,41.6] | 6.8 | 1898 | 17% | 39% | 77% | 74% | 66% | 2% | 18% | 16% | 2818 | 32% | 71% |
| slow_hands | 4700 |  45.7% [44.3,47.1] | 7.9 | 2155 | 21% | 42% | 75% | 74% | 65% | 3% | 21% | 13% | 2558 | 36% | 73% |
| small_mag | 4700 |  48.6% [47.2,50.0] | 7.7 | 2289 | 20% | 39% | 76% | 72% | 65% | 3% | 20% | 13% | 2424 | 37% | 73% |
| sluggish | 4700 |  49.8% [48.4,51.2] | 7.8 | 2347 | 17% | 40% | 74% | 72% | 65% | 3% | 19% | 17% | 2363 | 34% | 71% |

Baseline for the same columns (main, kills by either seat): MELEE 17%, WORLD 38%, CLOSE 77%, VICTIM_AIR 72%, KILLER_AIR 65%, REBOUND 2%, BLOCK 20%, FLAWLESS 14%
