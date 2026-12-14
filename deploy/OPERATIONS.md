# D5 league release

The public bot uses the existing BlindFight D5 contract on Sepolia. The local room service handles league profiles, matchmaking, clans and play credits. A cosmetic chest can use an existing D5 draw or hint. Opening inventory does not sign another transaction. Both ordinary room results and practice are separate from Sepolia settlement. The public tournament examples are historical, read-only records. A separate FHE Duel invitation uses the live D5 contract. The build disables the optional Duel Arena and Mission Cup addresses.

## Build and test

Use Node 22.13 or later. Install the three npm lockfiles. Run browser suites one at a time. Playwright Chromium must be available. Keep local sound packs, credentials and runtime data outside the source and static release.

```sh
npm --prefix game ci
npm --prefix server ci
npm --prefix contracts ci
(cd contracts && GAME_ROOT=../game npm test -- --network hardhat && npm run typecheck:client)
(cd game && npm run test:chain && node scripts/chain-parity-test.cjs && npm run test:match && npm run test:builds)
(cd game && npm run test:loot && npm run test:docs && npm run test:league)
(cd game && npm run test:latency && npm run test:chain:browser && npm run test:journey:pvp)
(cd server && npm run typecheck && npm test)
./deploy/build-client.sh
./deploy/build-services.sh ./server/dist
```

## Production layout

- The public entry point is [BLIND FIGHT](https://blindfight.xyz/). Nginx serves `/var/www/blind-fight-league`. Preserve original files and their build-time gzip siblings. Keep prior hashed chunks reachable until existing tabs have finished.
- The old host `play.31-77-204-20.sslip.io` redirects page loads to the new domain and still serves `/v5/ws`, `/ws`, `/gas/fund`, `/health` and `/assets` for open tabs.
- `/fhe/` holds a copy of the relayer's public FHE key and CRS. `deploy/build-client.sh` refreshes it through `deploy/mirror-fhe-keys.cjs`. The client uses it only while the relayer names the same key ids, and the SDK verifies it against KMSGeneration. A missing copy only removes the speed-up.
- The [league unit](blind-fight-league.service) pins Node 24.22.0 to this service. Its working directory is `/opt/blind-fight/league-current`. The [nginx include](blind-fight.inc) sends `/health` and `/v5/ws` to loopback port 21878. Only these routes expose the new room process.
- Systemd owns `/var/lib/blind-fight-rooms/league.sqlite`. Keep a single writer and preserve that state, including any WAL files. A new database initializes on first start. Use an isolated database for test players. The service stores room state in memory, so drain rooms before changing the process.
- The existing gas sponsor stays on loopback port 21877 with its own state. A client or room deployment has no reason to replace the sponsor or use its account.

## Switch and rollback

Stage verified artifacts under versioned paths. Match the public index and server bundle to the release manifest. On the first migration from the old stateless room unit, start the league unit on its own loopback port and verify it before changing nginx. Never start another writer against an existing league database. For later releases that need a room restart, wait until both room counts at the local stats URL reach zero and stop the old writer first.

```sh
/opt/node-v24.22.0-linux-x64/bin/node deploy/check-league.cjs
nginx -t
/opt/node-v24.22.0-linux-x64/bin/node deploy/check-league.cjs https://blindfight.xyz
systemctl is-active blind-fight-league blind-fight-sponsor nginx
```

Run the local check before cutover and the HTTPS check after cutover. They check a room ping and league challenge without sending an identity proof or creating a profile. Verify a historical D5 receipt and a clean practice entry separately. Keep diagnostic output in the service journal and test screenshots in ignored directories.

Retain the previous site include, client and matching room bundle. If verification fails, route the previous client and server together after confirming the old server is healthy. Preserve league data even if the rollback client cannot display it. The last pre-league release was `45025cb` on port 21876. Its static root was `/var/www/blind-fight-static-681919c5`. The previous systemd unit was `blind-fight-rooms.service`.

For a check against built assets, run `npm --prefix game run test:home -- --preview` after the client build. It covers mobile and desktop menu layout, including the logo position after CSS minification.

## D5 duel update

The previous release is de5245d plus the four-file transaction display update. Its client was blind-fight-static-bceff0452cb4 and its room bundle was delivery-de5245d2a3b6. Keep both on the host. The new unit adds a public Sepolia D5 address and a read-only RPC. The browser build enables VITE_SEALED_DUELS, keeps both optional tournament addresses empty and uses the existing sponsor. Do not install the sponsor bundle on a room-only update.

Run the checks above plus these tests. Browser tests use isolated accounts and a local room. Hardhat uses its mock FHEVM. A successful test does not establish that two live accounts have completed a new match on Sepolia.

```sh
(cd game && npm run test:duel && npm run test:duel:ui && node --import tsx scripts/tx-ui-test.ts)
(cd contracts && GAME_ROOT=../game npm test -- --network hardhat test/SealedMatch.ts test/DuelCreditParity.ts)
```

With no active rooms, stop the league service, switch its bundle and matching unit, reload systemd and start it. Verify loopback before switching static files. If checks fail, restore the previous unit, bundle and static target without replacing the database. The additional pending_duels table is additive. For diagnostics consult the local unit journal without exporting it. Restore the previous build to turn off new duel invitations.
