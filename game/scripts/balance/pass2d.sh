#!/bin/sh
# Pass 2 part 2c: cards-v2 numbers (context cards.json) for the cards the product has a rule for. Run from game/.
OUT=${OUT:-scripts/balance/results/pass2/loadouts_ctx}
for cfg in upg_huge cur_glass_bones cur_sluggish combo_huge_phoenix_leech combo_phoenix_huge combo_huge_leech combo_huge_leech_vs_glass; do
  npx tsx scripts/balance/loadout-run.ts --cards ctx --only $cfg --n 100 --seed 21 --out $OUT/$cfg --shard 0/1 &
done
wait
