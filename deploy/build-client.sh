#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -e assets/landfall ]; then
  echo 'Use a clean checkout to build the public client without local audio.' >&2
  exit 1
fi
VITE_BLINDFIGHT_ADDRESS="$(node -p "require('./contracts/deployments/sepolia/BlindFight.json').address")"
export VITE_BLINDFIGHT_ADDRESS
# The public D5 client includes only read-only historical tournament examples.
export VITE_DUEL_ARENA=
export VITE_MISSION_CUP=
export VITE_SEALED_DUELS=1
export VITE_SPONSOR_URL=/gas
export VITE_MP_URL=wss://play.31-77-204-20.sslip.io/v5/ws
npm --prefix game run build
node deploy/compress-client.cjs
