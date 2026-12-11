#!/bin/sh
# Pass 2 runs, part 2-3. Run from game/:  sh scripts/balance/pass2.sh   (crosscheck.sh is separate)
OUT=${OUT:-scripts/balance/results/pass2}
JOBS=${JOBS:-9}
mkdir -p "$OUT"
i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/loadout-run.ts --n 100 --seed 21 --out "$OUT/loadouts" --shard $i/$JOBS & i=$((i+1)); done; wait
i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/match-run.ts --n 20000 --seed 1 --policy uniform --name m_uniform --out "$OUT/matches" --shard $i/$JOBS & i=$((i+1)); done; wait
