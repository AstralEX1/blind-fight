#!/bin/sh
# Pass 3 runs on feat/blind-fight d41909d (cards v2.1). Run from game/:  sh scripts/balance/pass3.sh
OUT=${OUT:-scripts/balance/results/pass3}
JOBS=${JOBS:-9}
mkdir -p "$OUT/x" "$OUT/loadouts" "$OUT/tunes" "$OUT/matches" "$OUT/seat"
par() { i=0; while [ $i -lt $JOBS ]; do "$@" --shard $i/$JOBS & i=$((i+1)); done; wait; }
# 1. detector cross-check, v2 rules (product killfacts.ts vs harness maskV2)
for m in base:31:100 cards:32:100 weapons:33:50; do
  mode=${m%%:*}; r=${m#*:}; seed=${r%%:*}; n=${r#*:}
  par npx tsx scripts/balance/crosscheck.ts --v2 --n $n --seed $seed --mode $mode --out "$OUT/x" --name xv2_$mode
done
# 2. one card / combo at a time (cards v2.1 data as shipped), and tuned sets
par npx tsx scripts/balance/loadout-run.ts --n 100 --seed 21 --out "$OUT/loadouts"
par npx tsx scripts/balance/loadout-run.ts --tune 1 --only p3_phoenix_inv005,p3_huge_115,p3_huge_110,p3_haymaker_13,p3_leech_025,p3_sluggish_060,p3_sluggish_050,p3_leadboots_050,p3_feather_3,p3_rusty_4,p3_kickback_5,p3_slowhands_3,p3_smallmag_033 --n 100 --seed 21 --out "$OUT/tunes"
# 3. full matches through Match + LocalLedger
par npx tsx scripts/balance/match-run.ts --n 20000 --seed 1 --policy uniform --name m_uniform --out "$OUT/matches"
# 4. seat check on the product playBattle
i=0; while [ $i -lt $JOBS ]; do npx tsx scripts/balance/seat3.ts 400 5 $i/$JOBS > "$OUT/seat/seat.shard$i.jsonl" & i=$((i+1)); done; wait
echo PASS3_DONE
