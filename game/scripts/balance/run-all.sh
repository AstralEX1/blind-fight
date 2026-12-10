#!/bin/sh
# Draft-v1 balance sweep. Run from game/ :  sh scripts/balance/run-all.sh
# 1. calibrate once (card values for greedy and x-ray), 2. run the match configs in parallel, 3. results in scripts/balance/results/.
# Env: N_MATCHES (default 800), SEED (default 1), JOBS (default 6), ONLY (regex on config names, e.g. 'gg|xg').
set -e
N=${N_MATCHES:-800}
SEED=${SEED:-1}
JOBS=${JOBS:-6}
RUN="npx tsx scripts/balance/draft-run.ts"
OUT=scripts/balance/results
mkdir -p $OUT

if [ ! -f $OUT/calibration.json ]; then
  $RUN calibrate --fights 300 --seed $SEED
fi

# name | flags. Default config: N=4 M=3 K=3 q20=nothing q21=gone firstTo=3 kills=2 reward=round.
cat > $OUT/configs.txt <<EOF
rr-N4M3 --pa random --pb random --N 4 --M 3
rr-N3M3 --pa random --pb random --N 3 --M 3
rr-N5M3 --pa random --pb random --N 5 --M 3
rr-N4M2 --pa random --pb random --N 4 --M 2
rr-N4M4 --pa random --pb random --N 4 --M 4
gg-N4M3 --pa greedy --pb greedy --N 4 --M 3
gg-N3M3 --pa greedy --pb greedy --N 3 --M 3
gg-N5M3 --pa greedy --pb greedy --N 5 --M 3
gg-N4M2 --pa greedy --pb greedy --N 4 --M 2
gg-N4M4 --pa greedy --pb greedy --N 4 --M 4
gr-N4M3 --pa greedy --pb random --N 4 --M 3
xr-N4M3 --pa xray --pb random --N 4 --M 3
xg-N4M3 --pa xray --pb greedy --N 4 --M 3
EOF

# one job per line, $JOBS at a time
while read -r name flags; do
  echo "$name $flags"
done < $OUT/configs.txt | grep -E "^(${ONLY:-.*})[^ ]* " | xargs -P $JOBS -L 1 sh -c 'name=$0; npx tsx scripts/balance/draft-run.ts match --name $name "$@" --n '$N' --seed '$SEED' > '$OUT'/$name.txt 2>&1; echo finished $name'
