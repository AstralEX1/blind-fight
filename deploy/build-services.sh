#!/bin/sh
set -eu
# Run from the repository root, after installing the three lockfiles.
out="${1:?Supply an output directory}"
mkdir -p "$out"
game/node_modules/.bin/esbuild server/src/server.ts --platform=node --target=node22 --bundle --format=esm --banner:js="import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);" --outfile="$out/rooms.mjs"
game/node_modules/.bin/esbuild contracts/sponsor/server.ts --platform=node --target=node20 --bundle --format=cjs --outfile="$out/sponsor.cjs"
