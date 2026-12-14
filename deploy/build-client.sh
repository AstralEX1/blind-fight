#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Owner decision 2026-12-14: the six main Stick Fight songs may ship for the testnet MVP.
# Every other local Landfall file (SFX, other music) must stay out of the public client.
if [ -e assets/landfall ] && [ -n "$(find assets/landfall -type f ! -path 'assets/landfall/music/stickfight_0[1-6]_*.ogg' | head -1)" ]; then
  echo 'Only assets/landfall/music/stickfight_01..06 may be present when building the public client.' >&2
  exit 1
fi
# New matches (bot, Secret League, sealed duels) run on BlindFightV6. History, Scanner and ?duel=8/10 stay on D5
# (BlindFight.json, read at build time by vite.config.ts).
VITE_BLINDFIGHT_ADDRESS="$(node -p "require('./contracts/deployments/sepolia/BlindFightV6.json').address")"
VITE_SECRET_LEAGUE_ADDRESS="$(node -p "require('./contracts/deployments/sepolia/SecretLeague.json').address")"
export VITE_BLINDFIGHT_ADDRESS VITE_SECRET_LEAGUE_ADDRESS
export VITE_SECRET_LEAGUE_API=https://blindfight.xyz
# The public D5 client includes only read-only historical tournament examples.
export VITE_DUEL_ARENA=
export VITE_MISSION_CUP=
export VITE_SEALED_DUELS=1
export VITE_SPONSOR_URL=/gas
export VITE_MP_URL=wss://blindfight.xyz/v5/ws
npm --prefix game run build
# Same-origin copy of the public FHE key and CRS: the first encryption skips the slow S3 download.
node deploy/mirror-fhe-keys.cjs
node deploy/compress-client.cjs
