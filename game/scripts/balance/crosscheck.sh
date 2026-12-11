#!/bin/sh
# Pass 2, part 1: product detector vs harness classifier. Run from game/:  sh scripts/balance/crosscheck.sh
OUT=${OUT:-scripts/balance/results/pass2/x}
JOBS=${JOBS:-9}
mkdir -p "$OUT"
run() { name=$1; shift; i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/crosscheck.ts --name "$name" --out "$OUT" --shard $i/$JOBS "$@" & i=$((i+1)); done; wait; }
run x_base    --mode base    --n 150 --seed 11
run x_cards   --mode cards   --n 300 --seed 12
run x_weapons --mode weapons --n 100 --seed 13
