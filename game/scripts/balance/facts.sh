#!/bin/sh
# Pass 1 balance runs (BALANCE.md section 2). Run from game/:  sh scripts/balance/facts.sh
# Env: OUT (default scripts/balance/results/pass1), JOBS (default 9).
set -e
OUT=${OUT:-scripts/balance/results/pass1}
JOBS=${JOBS:-9}
mkdir -p "$OUT"
run() { # name, extra args
  name=$1; shift
  i=0
  while [ $i -lt $JOBS ]; do
    npx tsx scripts/balance/facts-run.ts --name "$name" --out "$OUT" --shard $i/$JOBS "$@" &
    i=$((i+1))
  done
  wait
}
run main    --n 600 --seed 1 --skills normal,normal
run replica --n 200 --seed 7 --skills normal,normal
run skill   --n 300 --seed 2 --skills hard,normal
for wp in pistol shotgun sniper uzi minigun rocket grenade sword; do
  run w_$wp --n 100 --seed 3 --skills normal,normal --weapon $wp
done
# Upgrade and Curse probes (stats only): fighter A (skill index 0, seats swapped every other fight) gets the stat change, B stays base.
for pr in double_jump ricochet knockout huge_hp huge_hp_13 glass_bones glass_bones_08 slow_hands small_mag sluggish; do
  run p_$pr --n 100 --seed 4 --skills normal,normal --probe $pr
done
