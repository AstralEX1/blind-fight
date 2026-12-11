
### variant v1: scoring model with measured masks (n=20000 matches per tau=0 row, half for tilted rows, seed 1); skill gap = hard-vs-normal bots, hard wins 59.4% of fights

| roundWin | world schedule | skill | targeting (tau_m, tau_h, tau_d) | hidden share | 3-3 ties | winner by 1 round loses | by 2 | by 3 | by 4 | all decided | match decided by hidden points (tie or flip) | kills per match | Vuln hits per player | Mission kills counted per player |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3 | tier | equal | (0, 0, 0) | 52% | 31% | - | 9.9% (n=9398) | - | 0.2% (n=3779) | 6.8% | 36% | 15.0 | 2.87 | 1.99 |
| 3 | pooled | equal | (0, 0, 0) | 52% | 32% | - | 9.6% (n=9432) | - | 0.3% (n=3644) | 6.7% | 36% | 15.0 | 2.91 | 2.00 |
| 3 | tier | gap | (0, 0, 0) | 52% | 24% | - | 9.3% (n=8570) | - | 0.2% (n=5075) | 5.3% | 28% | 14.9 | 2.89 | 1.98 |
| 3 | tier | equal | (0.7, 0, 0) | 54% | 31% | - | 9.2% (n=4628) | - | 0.1% (n=1940) | 6.2% | 36% | 15.0 | 2.96 | 2.29 |
| 3 | tier | equal | (1.5, 0.7, 0) | 59% | 31% | - | 8.4% (n=4628) | - | 0.1% (n=1940) | 5.7% | 35% | 15.0 | 3.93 | 2.61 |
| 3 | tier | equal | (1.5, 0.7, 0.7) | 56% | 31% | - | 8.9% (n=4628) | - | 0.1% (n=1940) | 6.0% | 35% | 15.0 | 3.07 | 2.59 |
| 4 | tier | equal | (0, 0, 0) | 45% | 31% | - | 5.8% (n=9398) | - | 0.0% (n=3779) | 3.9% | 34% | 15.0 | 2.87 | 1.99 |
| 4 | pooled | equal | (0, 0, 0) | 45% | 32% | - | 5.3% (n=9432) | - | 0.0% (n=3644) | 3.7% | 34% | 15.0 | 2.91 | 2.00 |
| 4 | tier | gap | (0, 0, 0) | 45% | 24% | - | 5.3% (n=8570) | - | 0.0% (n=5075) | 3.0% | 27% | 14.9 | 2.89 | 1.98 |
| 4 | tier | equal | (0.7, 0, 0) | 47% | 31% | - | 5.3% (n=4628) | - | 0.0% (n=1940) | 3.6% | 34% | 15.0 | 2.96 | 2.29 |
| 4 | tier | equal | (1.5, 0.7, 0) | 52% | 31% | - | 4.0% (n=4628) | - | 0.0% (n=1940) | 2.7% | 33% | 15.0 | 3.93 | 2.61 |
| 4 | tier | equal | (1.5, 0.7, 0.7) | 49% | 31% | - | 5.1% (n=4628) | - | 0.0% (n=1940) | 3.4% | 34% | 15.0 | 3.07 | 2.59 |
| 5 | tier | equal | (0, 0, 0) | 39% | 31% | - | 3.1% (n=9398) | - | 0.0% (n=3779) | 2.1% | 32% | 15.0 | 2.87 | 1.99 |
| 5 | pooled | equal | (0, 0, 0) | 40% | 32% | - | 2.8% (n=9432) | - | 0.0% (n=3644) | 2.0% | 33% | 15.0 | 2.91 | 2.00 |
| 5 | tier | gap | (0, 0, 0) | 39% | 24% | - | 2.6% (n=8570) | - | 0.0% (n=5075) | 1.5% | 25% | 14.9 | 2.89 | 1.98 |
| 5 | tier | equal | (0.7, 0, 0) | 41% | 31% | - | 2.7% (n=4628) | - | 0.0% (n=1940) | 1.8% | 33% | 15.0 | 2.96 | 2.29 |
| 5 | tier | equal | (1.5, 0.7, 0) | 47% | 31% | - | 1.9% (n=4628) | - | 0.0% (n=1940) | 1.3% | 32% | 15.0 | 3.93 | 2.61 |
| 5 | tier | equal | (1.5, 0.7, 0.7) | 43% | 31% | - | 2.2% (n=4628) | - | 0.0% (n=1940) | 1.5% | 32% | 15.0 | 3.07 | 2.59 |
| 6 | tier | equal | (0, 0, 0) | 35% | 31% | - | 1.4% (n=9398) | - | 0.0% (n=3779) | 0.9% | 32% | 15.0 | 2.87 | 1.99 |
| 6 | pooled | equal | (0, 0, 0) | 35% | 32% | - | 1.4% (n=9432) | - | 0.0% (n=3644) | 1.0% | 32% | 15.0 | 2.91 | 2.00 |
| 6 | tier | gap | (0, 0, 0) | 35% | 24% | - | 1.1% (n=8570) | - | 0.0% (n=5075) | 0.6% | 25% | 14.9 | 2.89 | 1.98 |
| 6 | tier | equal | (0.7, 0, 0) | 37% | 31% | - | 1.0% (n=4628) | - | 0.0% (n=1940) | 0.7% | 32% | 15.0 | 2.96 | 2.29 |
| 6 | tier | equal | (1.5, 0.7, 0) | 42% | 31% | - | 0.6% (n=4628) | - | 0.0% (n=1940) | 0.4% | 32% | 15.0 | 3.93 | 2.61 |
| 6 | tier | equal | (1.5, 0.7, 0.7) | 39% | 31% | - | 0.8% (n=4628) | - | 0.0% (n=1940) | 0.6% | 32% | 15.0 | 3.07 | 2.59 |

### variant v1: Intrigue payout, roundWin=4, tier schedule, equal skill, random play (holder holds X, foe holds nothing; n=20000)

| Intrigue | mean points gained | P(gain >= 4) | P(gain = 0) | P(it changes the match winner) | P(it turns a loss into a win) | best of 4 random shown (hindsight) |
|---|---|---|---|---|---|---|
| comeback | 1.37 | 34% | 66% | 2.3% | 2.3% | 10% of matches |
| insurance | 0.00 | 0% | 100% | 4.3% | 4.3% | 1% of matches |
| all_in | 4.01 | 66% | 18% | 10.9% | 9.4% | 30% of matches |
| sabotage | 0.00 | 0% | 100% | 6.0% | 6.0% | 1% of matches |
| final_blow | 1.49 | 0% | 50% | 2.8% | 2.8% | 9% of matches |
| bounty | 2.86 | 35% | 19% | 6.2% | 6.2% | 19% of matches |
| clean_sheet | 0.74 | 19% | 81% | 1.5% | 1.5% | 5% of matches |
| jackpot | 3.50 | 50% | 12% | 8.9% | 8.9% | 25% of matches |

### variant v1: per-match Mission and Vulnerability stats (roundWin=4, tier schedule, equal skill, random play, one seat holds the card)

| Card | per-kill rate | P(at least 1 per match) | mean kills counted per match | P(reaches the cap of 3) |
|---|---|---|---|---|
| Clipped Wings (vuln) | 72% | 100% | 5.33 | 93% |
| Glass Jaw (vuln) | 77% | 100% | 5.83 | 96% |
| Vertigo (vuln) | 38% | 94% | 2.62 | 50% |
| Brittle (vuln) | 18% | 77% | 1.41 | 16% |
| Blindside (vuln) | 7% | 36% | 0.44 | 1% |
| Outclassed (vuln) | 14% | 65% | 1.01 | 7% |
| Parried (vuln) | 20% | 80% | 1.52 | 19% |
| Dive-Bombed (vuln) | 65% | 100% | 4.84 | 90% |
| Skeet (miss) | 72% | 99% | 2.82 | 86% |
| Dive Bomb (miss) | 65% | 99% | 2.74 | 81% |
| Brawler (miss) | 77% | 99% | 2.87 | 90% |
| Ring Out (miss) | 39% | 91% | 2.01 | 41% |
| Trick Shot (miss) | 7% | 36% | 0.45 | 1% |
| Riposte (miss) | 20% | 72% | 1.19 | 12% |
| Flawless (miss) | 14% | 57% | 0.81 | 4% |
| Daredevil (miss) | 94% | 100% | 2.95 | 96% |

### variant v2: scoring model with measured masks (n=20000 matches per tau=0 row, half for tilted rows, seed 1); skill gap = hard-vs-normal bots, hard wins 59.4% of fights

| roundWin | world schedule | skill | targeting (tau_m, tau_h, tau_d) | hidden share | 3-3 ties | winner by 1 round loses | by 2 | by 3 | by 4 | all decided | match decided by hidden points (tie or flip) | kills per match | Vuln hits per player | Mission kills counted per player |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3 | tier | equal | (0, 0, 0) | 49% | 31% | - | 2.1% (n=9398) | - | 0.0% (n=3779) | 1.5% | 32% | 15.0 | 2.31 | 1.93 |
| 3 | pooled | equal | (0, 0, 0) | 49% | 32% | - | 2.2% (n=9432) | - | 0.0% (n=3644) | 1.5% | 33% | 15.0 | 2.32 | 1.94 |
| 3 | tier | gap | (0, 0, 0) | 49% | 24% | - | 1.9% (n=8570) | - | 0.0% (n=5075) | 1.1% | 25% | 14.9 | 2.36 | 1.92 |
| 3 | tier | equal | (0.7, 0, 0) | 52% | 31% | - | 1.6% (n=4628) | - | 0.0% (n=1940) | 1.1% | 32% | 15.0 | 2.41 | 2.46 |
| 3 | tier | equal | (1.5, 0.7, 0) | 59% | 31% | - | 2.4% (n=4628) | - | 0.0% (n=1940) | 1.6% | 32% | 15.0 | 3.61 | 2.79 |
| 3 | tier | equal | (1.5, 0.7, 0.7) | 54% | 31% | - | 2.5% (n=4628) | - | 0.0% (n=1940) | 1.7% | 32% | 15.0 | 2.53 | 2.79 |
| 4 | tier | equal | (0, 0, 0) | 41% | 31% | - | 0.7% (n=9398) | - | 0.0% (n=3779) | 0.5% | 31% | 15.0 | 2.31 | 1.93 |
| 4 | pooled | equal | (0, 0, 0) | 42% | 32% | - | 0.8% (n=9432) | - | 0.0% (n=3644) | 0.6% | 32% | 15.0 | 2.32 | 1.94 |
| 4 | tier | gap | (0, 0, 0) | 42% | 24% | - | 0.7% (n=8570) | - | 0.0% (n=5075) | 0.4% | 25% | 14.9 | 2.36 | 1.92 |
| 4 | tier | equal | (0.7, 0, 0) | 45% | 31% | - | 0.5% (n=4628) | - | 0.0% (n=1940) | 0.4% | 32% | 15.0 | 2.41 | 2.46 |
| 4 | tier | equal | (1.5, 0.7, 0) | 52% | 31% | - | 0.8% (n=4628) | - | 0.0% (n=1940) | 0.5% | 32% | 15.0 | 3.61 | 2.79 |
| 4 | tier | equal | (1.5, 0.7, 0.7) | 47% | 31% | - | 0.9% (n=4628) | - | 0.0% (n=1940) | 0.6% | 32% | 15.0 | 2.53 | 2.79 |
| 5 | tier | equal | (0, 0, 0) | 36% | 31% | - | 0.2% (n=9398) | - | 0.0% (n=3779) | 0.1% | 31% | 15.0 | 2.31 | 1.93 |
| 5 | pooled | equal | (0, 0, 0) | 36% | 32% | - | 0.2% (n=9432) | - | 0.0% (n=3644) | 0.1% | 32% | 15.0 | 2.32 | 1.94 |
| 5 | tier | gap | (0, 0, 0) | 36% | 24% | - | 0.2% (n=8570) | - | 0.0% (n=5075) | 0.1% | 24% | 14.9 | 2.36 | 1.92 |
| 5 | tier | equal | (0.7, 0, 0) | 39% | 31% | - | 0.2% (n=4628) | - | 0.0% (n=1940) | 0.1% | 31% | 15.0 | 2.41 | 2.46 |
| 5 | tier | equal | (1.5, 0.7, 0) | 46% | 31% | - | 0.1% (n=4628) | - | 0.0% (n=1940) | 0.1% | 31% | 15.0 | 3.61 | 2.79 |
| 5 | tier | equal | (1.5, 0.7, 0.7) | 41% | 31% | - | 0.2% (n=4628) | - | 0.0% (n=1940) | 0.1% | 31% | 15.0 | 2.53 | 2.79 |
| 6 | tier | equal | (0, 0, 0) | 32% | 31% | - | 0.0% (n=9398) | - | 0.0% (n=3779) | 0.0% | 31% | 15.0 | 2.31 | 1.93 |
| 6 | pooled | equal | (0, 0, 0) | 32% | 32% | - | 0.0% (n=9432) | - | 0.0% (n=3644) | 0.0% | 32% | 15.0 | 2.32 | 1.94 |
| 6 | tier | gap | (0, 0, 0) | 32% | 24% | - | 0.0% (n=8570) | - | 0.0% (n=5075) | 0.0% | 24% | 14.9 | 2.36 | 1.92 |
| 6 | tier | equal | (0.7, 0, 0) | 35% | 31% | - | 0.0% (n=4628) | - | 0.0% (n=1940) | 0.0% | 31% | 15.0 | 2.41 | 2.46 |
| 6 | tier | equal | (1.5, 0.7, 0) | 42% | 31% | - | 0.0% (n=4628) | - | 0.0% (n=1940) | 0.0% | 31% | 15.0 | 3.61 | 2.79 |
| 6 | tier | equal | (1.5, 0.7, 0.7) | 37% | 31% | - | 0.0% (n=4628) | - | 0.0% (n=1940) | 0.0% | 31% | 15.0 | 2.53 | 2.79 |

### variant v2: Intrigue payout, roundWin=4, tier schedule, equal skill, random play (holder holds X, foe holds nothing; n=20000)

| Intrigue | mean points gained | P(gain >= 4) | P(gain = 0) | P(it changes the match winner) | P(it turns a loss into a win) | best of 4 random shown (hindsight) |
|---|---|---|---|---|---|---|
| comeback | 1.37 | 34% | 66% | 1.2% | 1.2% | 12% of matches |
| insurance | 0.00 | 0% | 100% | 5.0% | 5.0% | 1% of matches |
| all_in | 3.86 | 66% | 11% | 9.9% | 9.2% | 31% of matches |
| sabotage | 0.00 | 0% | 100% | 5.9% | 5.9% | 1% of matches |
| final_blow | 1.49 | 0% | 50% | 2.7% | 2.7% | 9% of matches |
| bounty | 2.30 | 20% | 10% | 5.5% | 5.5% | 15% of matches |
| clean_sheet | 0.38 | 10% | 90% | 0.5% | 0.5% | 3% of matches |
| jackpot | 3.50 | 50% | 12% | 9.2% | 9.2% | 27% of matches |

### variant v2: per-match Mission and Vulnerability stats (roundWin=4, tier schedule, equal skill, random play, one seat holds the card)

| Card | per-kill rate | P(at least 1 per match) | mean kills counted per match | P(reaches the cap of 3) |
|---|---|---|---|---|
| Clipped Wings (vuln) | 38% | 95% | 2.79 | 55% |
| Glass Jaw (vuln) | 28% | 90% | 2.16 | 37% |
| Vertigo (vuln) | 38% | 94% | 2.64 | 51% |
| Brittle (vuln) | 18% | 77% | 1.41 | 16% |
| Blindside (vuln) | 25% | 88% | 1.99 | 32% |
| Outclassed (vuln) | 37% | 95% | 2.80 | 55% |
| Parried (vuln) | 32% | 92% | 2.40 | 43% |
| Dive-Bombed (vuln) | 32% | 91% | 2.27 | 40% |
| Skeet (miss) | 38% | 92% | 2.04 | 42% |
| Dive Bomb (miss) | 32% | 88% | 1.78 | 31% |
| Brawler (miss) | 30% | 86% | 1.72 | 29% |
| Ring Out (miss) | 39% | 92% | 2.04 | 42% |
| Trick Shot (miss) | 25% | 82% | 1.55 | 22% |
| Riposte (miss) | 32% | 89% | 1.82 | 32% |
| Flawless (miss) | 37% | 92% | 2.02 | 42% |
| Daredevil (miss) | 49% | 97% | 2.45 | 63% |
