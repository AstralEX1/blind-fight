#!/bin/sh
# Pass 2 part 5b: the 'never the top card' bot policy. Run from game/.
OUT=${OUT:-scripts/balance/results/pass2}
JOBS=${JOBS:-9}
for pair in human:dodge0 dodge0:human; do
  nm=pol_$(echo $pair | tr ':' '_')
  i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/match-run.ts --n 2700 --seed 8 --name $nm --out "$OUT/$nm" --shard $i/$JOBS --policy $pair & i=$((i+1)); done; wait
done
