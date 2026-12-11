#!/bin/sh
# Objective-aware draft matches (x-ray vs greedy, N=4 M=3, Q20=nothing, Q21=gone). From game/:
#   sh scripts/balance/objective-matches.sh [n] [seed]
N=${1:-800}
SEED=${2:-1}
OUT=scripts/balance/results/objective
mkdir -p $OUT
cp -n scripts/balance/results/calibration.json $OUT/calibration.json
run() {
  name=$1; pa=$2; pb=$3
  npx tsx scripts/balance/draft-run.ts match --name $name --pa $pa --pb $pb --N 4 --M 3 --q20 nothing --q21 gone --n $N --seed $SEED --out $OUT > $OUT/$name.txt 2>&1
  echo finished $name
}
run xg-base xray greedy &
run xgo-own xray-objective greedy-objective &
run xgo-deny xray-objective-deny greedy-objective &
run ggo greedy-objective greedy &
wait
