#!/bin/sh
# Pass 2 runs, part 2b/4/5: raw kill records, match-length what-ifs, draft policies. Run from game/ after pass2.sh and match_agg.py --values.
OUT=${OUT:-scripts/balance/results/pass2}
JOBS=${JOBS:-9}
run() { # name, n, seed, extra args...
  name=$1; n=$2; seed=$3; shift 3
  i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/match-run.ts --n $n --seed $seed --name "$name" --out "$OUT/$name" --shard $i/$JOBS "$@" & i=$((i+1)); done; wait
}
run raw 9000 5 --raw 1
run wi_t30 2500 6 --timeout 30
run wi_t20 2500 6 --timeout 20
run wi_target1 2500 6 --target 1
run wi_hp70 2500 6 --hp 0.7
run wi_hp50 2500 6 --hp 0.5
run wi_hp70_t30 2500 6 --hp 0.7 --timeout 30
run wi_target3 2500 6 --target 3
for pair in greedy:uniform uniform:greedy soft1:uniform uniform:soft1 human:uniform uniform:human greedy:human human:greedy human:human; do
  nm=pol_$(echo $pair | tr ':' '_')
  run $nm 3000 8 --policy $pair
done
