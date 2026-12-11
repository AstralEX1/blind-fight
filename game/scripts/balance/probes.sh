#!/bin/sh
# Only the probe block of facts.sh. Run from game/:  sh scripts/balance/probes.sh   (PROBES="a b" to choose)
OUT=${OUT:-scripts/balance/results/pass1}
JOBS=${JOBS:-9}
PROBES=${PROBES:-double_jump ricochet knockout huge_hp huge_hp_13 glass_bones glass_bones_08 slow_hands small_mag sluggish}
mkdir -p "$OUT"
run() { name=$1; shift; i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/facts-run.ts --name "$name" --out "$OUT" --shard $i/$JOBS "$@" & i=$((i+1)); done; wait; }
for pr in $PROBES; do
  run p_$pr --n 100 --seed 4 --skills normal,normal --probe $pr
done
