#!/bin/sh
# Q20 x Q21 grid: greedy-vs-greedy (gg) and x-ray-vs-greedy (xg) for all 20 combinations. Run from game/.
#   sh scripts/balance/rules-grid.sh     (env: N_MATCHES=800 SEED=1 JOBS=8)
# Needs scripts/balance/results/rules-grid/calibration.json:
#   npx tsx scripts/balance/draft-run.ts calibrate --fights 300 --seed 1 --out scripts/balance/results/rules-grid
N=${N_MATCHES:-800}
SEED=${SEED:-1}
JOBS=${JOBS:-8}
OUT=scripts/balance/results/rules-grid
mkdir -p $OUT
for q21 in gone loser_wins_ties loser_second_build loser_extra_card loser_only_build; do
  for q20 in nothing leftover backup loser; do
    echo "gg-$q20-$q21 greedy greedy $q20 $q21"
    echo "xg-$q20-$q21 xray greedy $q20 $q21"
  done
done | xargs -P $JOBS -L 1 sh -c 'npx tsx scripts/balance/rules-grid.ts --name $0 --pa $1 --pb $2 --q20 $3 --q21 $4 --n '$N' --seed '$SEED' --out '$OUT
