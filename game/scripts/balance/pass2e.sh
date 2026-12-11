#!/bin/sh
# Extra Phoenix tuning runs. Run from game/.
OUT=${OUT:-scripts/balance/results/pass2/tune3}
i=0
for cfg in t_phoenix_m75_r20 t_phoenix_m65_r30 t_phoenix_m60_r25; do
  npx tsx scripts/balance/loadout-run.ts --tune 1 --only $cfg --n 100 --seed 21 --out $OUT/$cfg --shard 0/1 &
done
wait
