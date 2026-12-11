#!/bin/sh
# Pass 2 part 5: bot draft policies against a model of a person ('human' = value-weighted softmax, tau 0.35). Run from game/ after values.json exists.
OUT=${OUT:-scripts/balance/results/pass2}
JOBS=${JOBS:-9}
for pair in human:uniform uniform:human human:soft1 soft1:human human:dodge dodge:human human:greedy greedy:human human:human dodge:dodge; do
  nm=pol_$(echo $pair | tr ':' '_')
  i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/match-run.ts --n 2700 --seed 8 --name $nm --out "$OUT/$nm" --shard $i/$JOBS --policy $pair & i=$((i+1)); done; wait
done
