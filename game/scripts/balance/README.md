# Balance harness

Headless bot-vs-bot fights for the 9 cards (red = heavy, yellow = spray, blue = guard). Pure sim, no Phaser.

## Run

```
cd game
npx tsx scripts/balance/run.ts --suite <colors1|colors3|skill|draft|all> --n 400 --seed 1 --out <dir> [--workers 8] [--tuning tuning.json] [--colors1-n 200]
npx tsx scripts/balance/effects-test.ts      # unit checks for the card effects
```

- Work is sharded over `--workers` child processes (`npx tsx`); fight `i` goes to worker `i % workers`.
- Results are deterministic for a given `--seed`, `--n`, tuning and code.
- `--tuning` is a JSON file that overrides numbers of `CARD_TUNING` (src/sim/cards.ts), e.g. `{"armor":{"armor":15},"boom":{"explodeDmg":25}}`.
- Output in `--out`: `<suite>.json` (all numbers, seed, n, command, git sha, tuning), CSV per matrix, `summary.md`.
- Every fight: both bots `BOT_PRESETS.normal` (unless the suite says otherwise), 60 s cap (timeout: higher HP fraction wins), maps cycle through `ROUNDS_MAPS`, sides swap every other fight (side A = player 0 on even fights).

## Suites

- `colors1`: every single card vs every single card (9x9 matrix), the 3x3 colour matrix (mean of the card cells), each card vs no cards, per-card visibility and fight time.
- `colors3`: mono 3-card builds per colour (red = big_shot+railgun+boom, yellow = buckshot+bouncy+minigun, blue = armor+flicker+regen), 3x3 including mirrors.
- `skill`: checks that the colour triangle (red > blue > yellow > red, `BEATS` in run.ts) still holds when the countered colour is played by a HARD bot against a NORMAL bot. Runs for 1-card builds (aggregated over all card pairs) and 3-card mono builds, plus a hard-none vs normal-none baseline. Pass = countering side wins >= 55%.
- `draft`: best-of-3 matches. Before each round both players get the same row from `drawRow` (1 red, 1 yellow, 1 blue) and pick secretly; the build grows by one card per round. Pickers: `random`, `counter` (sees the opponent's pick, takes the colour that beats it), `lock:<colour>`. Pairs: counter vs random, random vs random, lock:red/yellow/blue vs random. At least 400 matches each.
- `all`: all of the above.

## Flags in summary.md

Any colour/card cell > 70% or < 30%; mirror outside 47-53%; skill check < 55%; card visibility (share of fights where the holder's fx event fired) < 60%; mean fight time outside 4-25 s. At n = 400 the 95% CI of a win rate is about +-4.9 pp, so mirror flags can be noise.

## Files

- `fight.ts`: `runFight({ map, builds, skills, seed, tuning?, maxTime=60 })`.
- `run.ts`: CLI, suites, statistics, report writer.
- `effects-test.ts`: unit checks.
