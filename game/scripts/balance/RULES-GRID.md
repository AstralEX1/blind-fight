# Rules grid: Q20 (collision outcome) x Q21 (loser rule)

Facts only. No winner, no recommendation. Card numbers and card pool are unchanged (code at feat/draft-balance a890506 plus the three grid scripts added in the same commit).

## Setup

- Fixed: N=4 build cards, M=3 objectives, K=3 reward cards, 2 kills win a round, first to 3 round wins takes the match (`firstTo 3`, so 3 to 5 rounds), reward lasts one round, fight bots `normal`, 60 s fight cap. These are the draft runner defaults.
- Every cell: n = 800 matches, seed 1 (full n, not reduced). Two runs per cell: greedy vs greedy (gg, gives all columns except x-ray) and x-ray (player A) vs greedy (xg, gives the x-ray column).
- Calibration regenerated at this commit (`--fights 300 --seed 1`); the older `results/calibration.json` (sha a4e75c8) was not used.
- Intervals are 95% Wilson (proportions) in brackets.
- "Modelled s/match" = fight seconds + 28 s of draft per round.
- "No new card" = share of player-rounds in which the player received no build card and no reward card.
- "Reward to previous-round winner" = of reward cards given, the share given to the player who won the round before.
- "Reward holder wins round" = share of rounds with a reward card in which its holder won the round.
- Q21 `loser_wins_ties` forces the Q20 rule `loser` inside the code (`effectiveQ20`), so its four rows are the same simulation and give identical numbers. The first Q21=gone / Q20=loser row is the same rule set as those four rows.
- Build collision % is measured on rounds where both players pick a build card. Under `loser_only_build` that is round 1 only, so its n is much smaller (wider interval than the others).

## Commands (from `game/`)

```
npx tsx scripts/balance/draft-run.ts calibrate --fights 300 --seed 1 --out scripts/balance/results/rules-grid
JOBS=9 N_MATCHES=800 SEED=1 sh scripts/balance/rules-grid.sh
npx tsx scripts/balance/rules-grid-table.ts
```

`rules-grid.sh` runs, for each of the 20 (q20, q21) pairs, two processes of
`npx tsx scripts/balance/rules-grid.ts --name <gg|xg>-<q20>-<q21> --pa <greedy|xray> --pb greedy --q20 <q20> --q21 <q21> --n 800 --seed 1 --out scripts/balance/results/rules-grid`.
Total wall time about 25 min on 10 cores. Result files: `results/rules-grid/{gg,xg}-<q20>-<q21>.json` (full report, config, command, sha), `table.md`, `table2.md`, `table.csv`, `run.log`, `calibration.json`.

## Facts table

| Q20 | Q21 | x-ray beats greedy, match win % | snowball P(win match given won R1) % | comeback (R1 loser wins match) % | build coll. % | obj coll. % | rounds/match | modelled s/match | no new card, % of player-rounds | reward to previous-round winner % | reward holder wins round % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| nothing | gone | 58.8 [55.3-62.1] | 65.9 [62.5-69.1] | 34.1 [30.9-37.5] | 61.0 [59.3-62.6] | 89.6 [88.5-90.6] | 4.07 | 255 | 59.8 [58.6-61.0] | 76.3 [68.5-82.6] | 62.6 [54.3-70.2] |
| leftover | gone | 55.0 [51.5-58.4] | 69.8 [66.5-72.8] | 30.3 [27.2-33.5] | 63.0 [61.3-64.7] | 89.9 [88.8-90.9] | 4.03 | 255 | 0.0 [0.0-0.1] | 78.4 [75.3-81.1] | 64.0 [60.6-67.3] |
| backup | gone | 57.6 [54.2-61.0] | 68.9 [65.6-72.0] | 31.1 [28.0-34.4] | 62.6 [60.9-64.2] | 90.2 [89.2-91.2] | 3.99 | 244 | 0.0 [0.0-0.1] | 77.1 [74.3-79.6] | 66.0 [63.0-68.9] |
| loser | gone | 62.7 [59.3-66.0] | 61.9 [58.5-65.2] | 38.1 [34.8-41.5] | 58.6 [57.0-60.3] | 90.2 [89.2-91.2] | 4.25 | 268 | 31.4 [30.3-32.5] | 80.6 [77.5-83.3] | 69.8 [66.4-73.1] |
| (any of the 4) | loser_wins_ties | 62.7 [59.3-66.0] | 61.9 [58.5-65.2] | 38.1 [34.8-41.5] | 58.6 [57.0-60.3] | 90.2 [89.2-91.2] | 4.25 | 268 | 31.4 [30.3-32.5] | 80.6 [77.5-83.3] | 69.8 [66.4-73.1] |
| nothing | loser_second_build | 60.3 [56.8-63.6] | 66.8 [63.4-69.9] | 33.3 [30.1-36.6] | 79.7 [78.3-81.0] | 90.3 [89.2-91.3] | 4.12 | 254 | 45.7 [44.5-46.9] | 78.0 [70.0-84.3] | 66.1 [57.5-73.8] |
| leftover | loser_second_build | 57.8 [54.3-61.1] | 66.9 [63.5-70.0] | 33.1 [30.0-36.5] | 81.8 [80.5-83.1] | 89.6 [88.5-90.6] | 4.12 | 260 | 2.4 [2.1-2.8] | 78.1 [75.0-80.8] | 61.3 [57.8-64.6] |
| backup | loser_second_build | 61.0 [57.6-64.3] | 69.8 [66.5-72.8] | 30.3 [27.2-33.5] | 81.9 [80.6-83.2] | 90.0 [89.0-91.0] | 4.08 | 250 | 14.6 [13.8-15.5] | 78.1 [75.4-80.6] | 62.5 [59.5-65.5] |
| loser | loser_second_build | 53.6 [50.2-57.1] | 55.0 [51.5-58.4] | 45.0 [41.6-48.5] | 79.0 [77.6-80.3] | 89.9 [88.8-90.8] | 4.28 | 264 | 38.8 [37.6-39.9] | 83.1 [80.2-85.6] | 71.5 [68.1-74.6] |
| nothing | loser_extra_card | 59.9 [56.4-63.2] | 65.5 [62.1-68.7] | 34.5 [31.3-37.9] | 53.1 [51.4-54.8] | 89.8 [88.7-90.8] | 4.13 | 259 | 52.2 [50.9-53.4] | 76.8 [69.1-83.1] | 63.0 [54.7-70.6] |
| leftover | loser_extra_card | 56.8 [53.3-60.1] | 66.9 [63.5-70.0] | 33.1 [30.0-36.5] | 52.9 [51.2-54.6] | 89.2 [88.1-90.2] | 4.01 | 254 | 0.0 [0.0-0.1] | 78.2 [75.2-81.0] | 65.5 [62.1-68.7] |
| backup | loser_extra_card | 60.0 [56.6-63.3] | 67.6 [64.3-70.8] | 32.4 [29.2-35.7] | 54.2 [52.5-55.9] | 89.5 [88.4-90.5] | 4.10 | 251 | 0.0 [0.0-0.1] | 78.0 [75.4-80.4] | 64.9 [62.0-67.7] |
| loser | loser_extra_card | 64.4 [61.0-67.6] | 57.3 [53.8-60.6] | 42.8 [39.4-46.2] | 50.6 [48.9-52.2] | 88.4 [87.2-89.4] | 4.24 | 266 | 28.0 [26.9-29.1] | 83.0 [80.0-85.6] | 70.2 [66.7-73.4] |
| nothing | loser_only_build | 56.0 [52.5-59.4] | 59.6 [56.2-63.0] | 40.4 [37.0-43.8] | 58.1 [54.7-61.5] | 90.4 [89.3-91.3] | 4.25 | 271 | 50.4 [49.2-51.6] | 77.1 [69.2-83.5] | 61.8 [53.3-69.7] |
| leftover | loser_only_build | 54.9 [51.4-58.3] | 56.9 [53.4-60.3] | 43.1 [39.7-46.6] | 58.1 [54.7-61.5] | 90.2 [89.2-91.2] | 4.25 | 274 | 28.7 [27.6-29.7] | 78.5 [75.5-81.1] | 64.3 [60.9-67.4] |
| backup | loser_only_build | 59.0 [55.6-62.4] | 62.3 [58.8-65.5] | 37.8 [34.5-41.2] | 58.1 [54.7-61.5] | 90.3 [89.2-91.2] | 4.20 | 266 | 25.6 [24.6-26.7] | 78.0 [75.5-80.4] | 65.0 [62.1-67.8] |
| loser | loser_only_build | 56.8 [53.3-60.1] | 59.1 [55.7-62.5] | 40.9 [37.5-44.3] | 58.1 [54.7-61.5] | 90.2 [89.2-91.2] | 4.28 | 273 | 43.4 [42.2-44.6] | 81.5 [78.5-84.2] | 68.8 [65.3-72.1] |

Column notes: x-ray column from the xg runs (x-ray = player A, n = 800); all other columns from the gg runs (n = 800). Comeback = 100 − snowball by definition (the match is won by one of the two players). The four `loser_wins_ties` rows are collapsed into one because they are the same simulation (verified: identical numbers in all four result files).

Extra detail (split of "no new card", cards received, rewards, fight time):

| Q20 | Q21 | cards/player-round | no card when round winner % | no card when round loser % | rewards given per match | fight s/match |
| --- | --- | --- | --- | --- | --- | --- |
| nothing | gone | 0.41 | 59.4 [57.8-61.1] | 60.1 [58.4-61.8] | 0.17 | 141 |
| leftover | gone | 1.12 | 0.0 [0.0-0.1] | 0.0 [0.0-0.1] | 0.98 | 142 |
| backup | gone | 1.15 | 0.0 [0.0-0.1] | 0.0 [0.0-0.1] | 1.23 | 132 |
| loser | gone | 0.75 | 29.2 [27.7-30.8] | 33.5 [31.9-35.1] | 0.91 | 149 |
| nothing | loser_second_build | 0.60 | 46.0 [44.3-47.7] | 45.4 [43.7-47.1] | 0.16 | 139 |
| leftover | loser_second_build | 1.44 | 2.7 [2.2-3.3] | 2.2 [1.8-2.8] | 0.99 | 145 |
| backup | loser_second_build | 1.31 | 14.3 [13.2-15.6] | 14.9 [13.7-16.2] | 1.22 | 136 |
| loser | loser_second_build | 1.03 | 37.0 [35.4-38.7] | 40.5 [38.9-42.2] | 0.92 | 144 |
| nothing | loser_extra_card | 0.49 | 51.7 [50.0-53.4] | 52.6 [50.9-54.3] | 0.17 | 144 |
| leftover | loser_extra_card | 1.12 | 0.0 [0.0-0.1] | 0.0 [0.0-0.1] | 0.98 | 141 |
| backup | loser_extra_card | 1.16 | 0.0 [0.0-0.1] | 0.0 [0.0-0.1] | 1.30 | 136 |
| loser | loser_extra_card | 0.78 | 26.5 [25.0-28.0] | 29.5 [27.9-31.0] | 0.88 | 147 |
| nothing | loser_only_build | 0.50 | 50.1 [48.5-51.8] | 50.7 [49.0-52.4] | 0.16 | 152 |
| leftover | loser_only_build | 0.74 | 27.4 [26.0-29.0] | 29.9 [28.4-31.4] | 1.04 | 155 |
| backup | loser_only_build | 0.78 | 24.8 [23.4-26.3] | 26.5 [25.0-28.0] | 1.34 | 148 |
| loser | loser_only_build | 0.59 | 41.7 [40.0-43.3] | 45.1 [43.4-46.8] | 0.89 | 153 |
| (any of the 4) | loser_wins_ties | 0.75 | 29.2 [27.7-30.8] | 33.5 [31.9-35.1] | 0.91 | 149 |

## What each rule changes (measured deltas vs baseline Q20=nothing / Q21=gone)

Baseline: x-ray 58.8%, snowball 65.9%, comeback 34.1%, build collision 61.0%, objective collision 89.6%, 4.07 rounds, 255 s, no-new-card 59.8%, 0.17 rewards/match, reward holder wins round 62.6%.

Noise: at n = 800 the 95% interval of a proportion is about ±3.4 pp (x-ray, snowball, comeback); a difference between two cells under about 4.8 pp is inside combined noise. Deltas below are point differences; "outside noise" is marked where the gap exceeds that.

Q20 (with Q21 = gone):
- `leftover`: x-ray −3.8 pp (55.0), snowball +3.9 pp, comeback −3.8 pp, build collision +2.0 pp, objective collision +0.3 pp, rounds −0.04, seconds ±0. No-new-card 59.8% → 0.0%. Rewards per match 0.17 → 0.98. Reward holder wins round +1.4 pp. All win-rate deltas inside noise.
- `backup`: x-ray −1.2 pp, snowball +3.0 pp, comeback −3.0 pp, build collision +1.6 pp, rounds −0.08, seconds −11. No-new-card → 0.0%. Rewards per match 1.23. Reward holder wins round +3.4 pp. Inside noise.
- `loser` (collision card goes to last round's loser, winner gets nothing): x-ray +3.9 pp (62.7), snowball −4.0 pp (61.9), comeback +4.0 pp (38.1), build collision −2.4 pp, rounds +0.18, seconds +13. No-new-card 59.8% → 31.4% (outside noise). Rewards per match 0.91. Reward holder wins round +7.2 pp (69.8), reward to previous-round winner +4.3 pp. Win-rate deltas near the edge of noise; no-card and rewards-per-match deltas are far outside it.
- Objective collision stays 88–90% in every cell; Q20 changes what a collision gives, not how often it happens.
- Under `nothing`, a collided objective is dropped for both players, which is why rewards per match is 0.17 (0.16–0.17 in all Q21 rows with `nothing`) against 0.88–1.34 for the other three Q20 rules.

Q21 (with Q20 = nothing):
- `loser_wins_ties`: forces Q20 = loser, so it equals the Q20=loser/Q21=gone cell exactly (same numbers as above, +3.9 pp x-ray, −4.0 pp snowball, no-new-card 31.4%). Q20 has no separate effect when this rule is on.
- `loser_second_build` (loser picks 2 build cards): x-ray +1.5 pp, snowball +0.9 pp, comeback −0.8 pp, build collision +18.7 pp (79.7%), rounds +0.05, seconds −1. No-new-card 59.8% → 45.7%. Cards per player-round 0.41 → 0.60. Inside noise on win rates; build collision delta is outside noise.
- `loser_extra_card` (loser sees one private extra card): x-ray +1.1 pp, snowball −0.4 pp, comeback +0.4 pp, build collision −7.9 pp (53.1%), rounds +0.06, seconds +4. No-new-card 59.8% → 52.2%. Collision delta outside noise, win-rate deltas inside.
- `loser_only_build` (only the loser picks a build card): x-ray −2.8 pp, snowball −6.3 pp (59.6, outside noise), comeback +6.3 pp (40.4), rounds +0.18, seconds +16. No-new-card 59.8% → 50.4%. Build collision −2.9 pp but measured on round 1 only (small n).

Interactions (Q20 x Q21), selected:
- Lowest snowball / highest comeback cell: `loser` + `loser_second_build` (55.0% / 45.0%); there x-ray is 53.6%, the lowest x-ray value in the grid. Highest x-ray: `loser` + `loser_extra_card` 64.4%.
- Highest snowball: `leftover`/gone and `backup`/loser_second_build (69.8%).
- Grid range: x-ray 53.6–64.4%; snowball 55.0–69.8%; rounds/match 3.99–4.28; modelled seconds 244–274; build collision 50.6–81.9%.
- With `loser_second_build`, `leftover` and `backup` still leave some player-rounds without a card (2.4%, 14.6%) because a second pick can collide and back-ups can collide too; with `gone`/`loser_extra_card` they leave 0.0%.

Limits: bot-vs-bot with `greedy` pickers (calibrated on win rate vs no card); one seed; the policies do not model human reactions to a rule (e.g. avoiding a collision once the rule is known).
