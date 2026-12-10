# Draft v1 balance results

Source of every number: `game/scripts/balance/results/*.txt` / `.json` / `.csv` (seed 1, n = 800 matches per config, git base a4e75c8 + this commit's changes). Design: `context/10-build/balance/draft-v1.md`. Nothing here is a claim beyond those files.

## What was run

```
cd game
npx tsx scripts/balance/draft-run.ts calibrate --fights 300 --seed 1      # 300 fights per card vs no card, 11 maps, 114 s
sh scripts/balance/run-all.sh                                            # 12 configs, n=800, JOBS=6 (6 m 26 s for the first pass)
ONLY='gg|gr|xg|xr' JOBS=8 sh scripts/balance/run-all.sh                  # second pass, after greedy got noise (see Issues)
# one config by hand:
npx tsx scripts/balance/draft-run.ts match --name xg-N4M3 --pa xray --pb greedy --N 4 --M 3 --q20 nothing --q21 gone --n 800 --seed 1
```

Config: round = first to 2 kills, match = first to 3 rounds, fight timeout 60 s (HP share decides), reward active for the next round only, K = 3 reward cards, Q20 = `nothing`, Q21 = `gone`. Seats alternate by fight (side swap), maps = 11 (`MAPS` + `ROUNDS_MAPS`), bot skill `normal` for both. Draft wall time is modelled as 28 s per round (draft-v1 §1.2), not measured.

Policies: `random` (uniform), `greedy` (ranks by the calibrated single-fight win rate of each card / the per-kill rate of each objective, + uniform noise ±0.08), `xray` (sees the opponent's sealed picks, then picks the first choice that maximises own value minus opponent value after the real collision rule). Card values come from `results/calibration.json`.

## Calibration (card vs no card, 300 fights each)

| card | win rate | card | win rate | reward | win rate |
|---|---|---|---|---|---|
| big_shot | 53.3% | bouncy | 54.7% | phoenix | 70.3% |
| railgun | 42.0% | huge | 63.7% | homing | 63.7% |
| boom | 58.7% | leech | 55.7% | barrage | 41.3% |
| buckshot | 50.7% | shockwave | 46.0% | drill | 54.7% |
| spray | 33.3% | wave | 47.7% | trickster | 52.0% |
| | | freeze | 52.7% | teleport | 46.0% |
| | | double_jump | 47.7% | | |

(n = 300, so ±5.6 pts at 95%.) Per-kill objective rates (all kills of the calibration fights): Zone NW 9.4%, NE 9.4%, SW 16.5%, SE 22.5%, Airborne 37.7%, Close 16.9%, Bounced 1.8%, After block 29.5%, Edge 41.0%, Last bullet 18.2%, Long shot 3.1%, Untouched 26.0%.

## Main table (N=4, M=3, Q20=nothing, Q21=gone)

| config | A / B | A match win | build collision | objective collision | objective completion | snowball P(win match given won R1) | rounds / match |
|---|---|---|---|---|---|---|---|
| rr-N4M3 | random / random | 48.6% [45.2, 52.1] | 24.0% | 34.3% | 20.7% | 69.9% [66.6, 73.0] | 4.02 |
| gg-N4M3 | greedy / greedy | 51.6% [48.2, 55.1] | 61.0% | 89.6% | 27.9% | 65.9% [62.5, 69.1] | 4.07 |
| gr-N4M3 | greedy / random | 83.8% [81.0, 86.1] | 24.7% | 34.4% | n/a (see json) | | 3.89 |
| xg-N4M3 | **x-ray / greedy** | **58.8% [55.3, 62.1]** | 71.5% | 93.6% | 25.4% | 68.5% [65.2, 71.6] | 4.07 |
| xr-N4M3 | x-ray / random | 87.3% [84.8, 89.4] | 25.0% | 33.4% | 25.1% | 67.5% [64.2, 70.7] | 3.81 |

Fight length 34.7 s mean (greedy pair), fight timeouts 3.7%, draws 0.5%. Modelled match time with 28 s drafts: mean 255 s, p90 345 s (3-round-win matches). The 300 s threshold applies to judge mode (first to 2), which was not run; these first-to-3 numbers are not comparable to it.

**X-ray advantage:** 58.8% match win rate vs greedy (CI 55.3–62.1), inside the 58–70% band only at the lower edge (the interval crosses 58%). Versus random it is 87.3%, but greedy beats random by 83.8% too, so most of that number is the policy skill gap, not information. The comparable figure is x-ray vs greedy.

## N / M sweep (random vs random, so collisions are not herding)

| N | M | build collision | objective collision | any collision | objective completion |
|---|---|---|---|---|---|
| 3 | 3 | 33.8% | 33.2% | 55.5% | 20.7% |
| 4 | 3 | 24.0% | 34.3% | 49.7% | 20.7% |
| 5 | 3 | 19.0% | 33.7% | 46.6% | 20.7% |
| 4 | 2 | 24.8% | 50.6% | 62.9% | 19.9% |
| 4 | 4 | 24.4% | 24.2% | 42.6% | 21.0% |

Greedy vs greedy over the same grid (gg-N3M3, N5M3, N4M2, N4M4): build collision 65.9 / 57.0 / 59.3 / 60.5%, objective collision 90.0 / 90.5 / 92.9 / 87.8%, A match win 48.5 / 50.9 / 53.4 / 52.1% (see the txt files). Objective collision stays near 90% because the greedy bot picks the objective with the highest per-kill rate (Airborne, Edge, After block), which both bots see in the same offer.

## Cards (random vs random, round win rate when held; n ≈ 1000 rounds per build card)

Flags: boom 63.5% (+13.5), huge 66.9% (+16.9), spray 38.1% (−11.9), phoenix 84.0% (+34.0, n = 94), homing 61.4% (n = 114), drill 61.9% (n = 113). Reward cards have only 94–136 samples each, so their intervals are wide (±9 pts). Full table: `results/rr-N4M3.txt`, `rr-N4M3-cards.csv`.

Greedy vs greedy pick rates: huge 87.5% (dominant), boom 59.5%, leech 40.6%, bouncy 36.4%, big_shot 29.1%, freeze 24.4%; railgun 1.2%, shockwave 4.9%, spray 0.0% (dead). x-ray vs greedy: huge 93.7%.

## Flags against thresholds

| threshold | result |
|---|---|
| dominant card >80% pick | `huge` 87.5% (gg), 93.7% (xg) |
| dead card <5% pick | spray (0.0%), railgun (1.2% gg, 0.4% xg), shockwave (4.9% gg, 2.6% xg), wave (7.8% gg, 4.3% xg); double_jump 7.9% gg (not below 5%) |
| win-rate delta >10 pts | boom +13.5, huge +16.9, spray −11.9, phoenix +34.0, homing +11.4, drill +11.9 (rr); railgun −16.1 (gg, n = 59) |
| x-ray 58–70% | 58.8% vs greedy: at the lower edge |
| objective completion 10–40% | Bounced bullet 5.0%, Long shot 5.4% (too hard); Edge kill 40.9–44.3%, Airborne 41–49%, After block 41.4% (too easy); Zone NW/NE 7–9% (rr, xray) |
| herding collision >60% (greedy) | gg build collision 61.0% (N=4), 65.9% (N=3); 57.0% at N=5 |
| snowball: first reward → match win >70% | gg 70.8%; xr 82.2% (not comparable: x-ray is much stronger there) |
| fight timeouts <5% | 3.6–4.2% |

## Issues and limits

- **Greedy without noise herds completely.** First pass: two identical greedy bots collided 100% on build and objective, so with Q20 = `nothing` neither got a card (match win 50.4% for every N/M, x-ray 50.4%). The first-pass files were overwritten. Greedy now has ±0.08 noise. The noise size is a free parameter that decides the collision rate; the 61% build collision above is a function of it, not a property of the design.
- The x-ray policy collides on purpose when the opponent's card is worth more than its own best alternative ("deny"). Under Q20 = `nothing` that is a real x-ray weapon; under `leftover` / `backup` the cost of denial differs. Only Q20 = `nothing` and Q21 = `gone` were run. The other rules are implemented (`src/sim/draft.ts`) but unmeasured.
- Card values come from a single fight vs no card. Interactions (e.g. huge vs buckshot) are only seen in the match runs.
- Reward cards are rarely seen (only after a met objective), hence small n.
- x-ray does not change how the fight bot plays; it only sees sealed picks.
- The bots pick the objective but do not steer the fight toward it, so completion rates are what a bot achieves by accident plus its skill. A human who tries for the objective would complete more. Treat completion rates as a lower bound.
- Match length uses the modelled 28 s draft, not measured. Judge mode (first to 2) was not run.
- The old `balance` element cards (boom, wave, freeze, leech) are used for the element slots; the v2 counter rule is not applied in the draft runner.
