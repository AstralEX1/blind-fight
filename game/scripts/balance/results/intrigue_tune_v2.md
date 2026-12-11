variant v2, n=20000, random play, roundWin=4
Mission kills counted (uncapped) distribution: {0: 0.103, 1: 0.242, 2: 0.275, 3: 0.206, 4: 0.11, 5: 0.048, 6: 0.013, 7: 0.003, 8: 0.0, 9: 0.0}
Hits on own Vulnerability distribution: {0: 0.096, 1: 0.225, 2: 0.272, 3: 0.207, 4: 0.12, 5: 0.056, 6: 0.019, 7: 0.005, 8: 0.001, 9: 0.0}
P(Mission kills <=0, <=1, <=2): [0.103, 0.344, 0.619]
P(hits on me <=0, <=1, <=2): [0.096, 0.321, 0.592]

All In: gain = (mult-1) x Mission points when kills >= thr; foe gets failpen when kills < thr
| mult | thr | fail pen | P(fail) | holder EV (own gain - foe gain) | P(own gain>=4) |
|---|---|---|---|---|---|
| x2 | 1 | 4 | 10% | +3.46 | 66% |
| x2 | 1 | 3 | 10% | +3.56 | 66% |
| x2 | 2 | 4 | 34% | +2.01 | 66% |
| x2 | 2 | 3 | 34% | +2.35 | 66% |
| x2 | 3 | 4 | 62% | -0.19 | 38% |
| x2 | 3 | 3 | 62% | +0.43 | 38% |
| x1.5 | 1 | 4 | 10% | +1.52 | 0% |
| x1.5 | 1 | 3 | 10% | +1.63 | 0% |
| x1.5 | 2 | 4 | 34% | +0.31 | 0% |
| x1.5 | 2 | 3 | 34% | +0.66 | 0% |
| x1.5 | 3 | 4 | 62% | -1.33 | 0% |
| x1.5 | 3 | 3 | 62% | -0.71 | 0% |

Clean Sheet: bonus if hits on me <= H
  H=0 B=4: P=10% EV=0.38
  H=0 B=5: P=10% EV=0.48
  H=0 B=6: P=10% EV=0.58
  H=1 B=4: P=32% EV=1.28
  H=1 B=5: P=32% EV=1.60
  H=1 B=6: P=32% EV=1.93

Jackpot uniform 0..J: EV = {5: 2.5, 6: 3.0, 7: 3.5}
Bounty (extra per Vulnerability hit by me on foe): EV = bonus x mean hits on foe = {1: 2.31, 2: 4.61}
