# Secret League release

New bot matches and FHE Duel invitations use BlindFightV6 on Sepolia (11155111). D5 remains available for historical receipts and pending verifications. The room service handles league profiles, matchmaking, clans and play credits. Opening inventory does not sign another transaction. Ordinary room results and practice are separate from Sepolia settlement. The public tournament examples are historical, read-only records. The build disables the optional Duel Arena and Mission Cup addresses.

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
- Keep [the public page routes](blindfight-xyz-routes.inc) in the blindfight.xyz server block alongside the dedicated game routes. They serve the guide at /docs and /docs/* and the landing sections at /history, /league and related paths. Legacy bookmarks retain their fragment on redirect. Check a direct visit to /docs/controls/phone and a refresh on /docs/cards/jackpot when changing nginx.
- The old host `play.31-77-204-20.sslip.io` redirects page loads to the new domain and still serves `/v5/ws`, `/ws`, `/gas/fund`, `/health` and `/assets` for open tabs.
- `/fhe/` holds a copy of the relayer's public FHE key and CRS. `deploy/build-client.sh` refreshes it through `deploy/mirror-fhe-keys.cjs`. The client uses it only while the relayer names the same key ids, and the SDK verifies it against KMSGeneration. A missing copy only removes the speed-up.
- The [league unit](blind-fight-league.service) pins Node 24.22.0 to this service. Its working directory is `/opt/blind-fight/league-current`. The [nginx include](blind-fight.inc) sends `/health`, `/api/secret-league` and `/v5/ws` to loopback port 21878. Keep `/stats` local.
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

Retain the previous site include, unit, client and matching room bundle. If verification fails, follow the [rollback drain rule](#cutover-with-the-season-inactive) before switching the client and server back together. Preserve league data even if the rollback client cannot display it. The last pre-league release was `45025cb` on port 21876. Its static root was `/var/www/blind-fight-static-681919c5`. The previous systemd unit was `blind-fight-rooms.service`.

For a check against built assets, run `npm --prefix game run test:home -- --preview` after the client build. It covers mobile and desktop menu layout, including the logo position after CSS minification.

## Sealed duel checks

The browser build enables VITE_SEALED_DUELS, keeps both optional tournament addresses empty and uses the existing sponsor. Do not install the sponsor bundle on a room-only update.

Run the checks above plus these tests. Browser tests use isolated accounts and a local room. Hardhat uses its mock FHEVM. A successful test does not establish that two live accounts have completed a new match on Sepolia.

```sh
(cd game && npm run test:duel && npm run test:duel:ui && node --import tsx scripts/tx-ui-test.ts)
(cd contracts && GAME_ROOT=../game npm test -- --network hardhat test/SealedMatch.ts test/DuelCreditParity.ts)
```

For a contract change, follow the [cutover checklist](#cutover-with-the-season-inactive) in both directions. Preserve `pending_duels` and the rest of the database. For diagnostics consult the local unit journal without exporting it.

## Secret League update (S6)

Secret League on Sepolia is the only ranking. The room server no longer writes cups, room standings, careers or clan contributions, and the monthly Cup rollover is off. The old tables, balances, clans, inventory, cosmetics, chests, credits and match history stay in the database. Credit stakes still settle on the room winner.

Environment:

| Variable | Where | Value |
|---|---|---|
| `VITE_BLINDFIGHT_ADDRESS` | client build | the **BlindFightV6** address (new matches). History, Scanner and `?duel=8/10` stay on D5. |
| `VITE_SECRET_LEAGUE_ADDRESS` | client build | the live SecretLeague address. Empty = demo mode with mock data. |
| `SECRET_LEAGUE_ADDRESS` | league unit | the same live SecretLeague address. Empty = `/api/secret-league` answers `{"season":null,"days":[],"jackpot":null}`. |
| `SECRET_LEAGUE_RPC` | league unit | read-only Sepolia RPC for `eth_call`. Defaults to `SEALED_RESULTS_RPC`. |
| `SEALED_GAME_ADDRESS` | league unit | BlindFightV6 `0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416`. Must match the client. Only this address accepts new sealed rooms. |
| `LEGACY_SEALED_GAME_ADDRESSES` | league unit | Optional comma-separated addresses. Keep D5 `0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B` for pending receipts only. |
| `SEALED_RESULTS_RPC` | league unit | Read-only Sepolia RPC for both current and legacy receipts. Each proof uses only its recorded game. |

The room process reads the league views every 60 s and serves `GET /api/secret-league` → `{season, days, jackpot}`. It sends no transactions and holds no key. The nginx include must route `/api/secret-league` to loopback port 21878, like `/health`. After the season ends and every player is published, the server computes the 1,250 Gem jackpot once and stores it in `gem_awards`. Rank positive seven-day faction totals from lowest to highest, skipping zeros. The top eligible player in each receives 600/300/100 respectively, and the top overall player gets 250. Ties split. Gems are in-game only, never money. A profile links its burner address with the league `wallet` action (EIP-191 signature over the connection's challenge). Gems for an address that is not linked yet are credited when it links. One address per profile, permanent.

### Cutover with the season inactive

1. Check the client and unit against the production SecretLeague `0xD2cFBFE24eE441175DC212c0325e77B250C231C9`, not a rehearsal. Confirm the reciprocal `league()` and `GAME()` links and `seasonStart() == 0`. Do not start the season.
2. Stop new D5 invites. Drain waiting and playing rooms before stopping the old writer. Zero rooms in `/stats` does not mean zero pending receipts. If legacy cup awards are required, finish those receipts on the old writer first. S6 verifies remaining D5 receipts without awarding cups. Keep D5 configured until all receipts finish or expire two hours after enqueue, not two hours after restart.
3. Switch the room bundle and unit together. Reload systemd, start the single writer, and check loopback after the first successful RPC refresh. Install the exact API route from `blind-fight.inc`, run `nginx -t`, then switch nginx and the matching client. Repeat the check over HTTPS.

```sh
curl -fsS http://127.0.0.1:21878/api/secret-league
curl -fsS https://blindfight.xyz/api/secret-league
```

4. Both responses must contain a non-null `season` with `seasonStart: 0`, `started: false`, `active: false`, and seven unpublished entries in `days` (0–6). HTTP 200 with `season: null` is not a pass. Wait for the initial refresh or check the unit and RPC. Reload old tabs and confirm both clients see V6 in a new FHE Duel invitation. Check a D5 receipt separately.
5. For rollback, stop intake and drain rooms again. Before restoring a D5-only writer, let pending V6 receipts finish or expire. Otherwise use a compatible writer with V6 on the legacy list and D5 active. Restore the matching client and route together. Never run two writers.

### Keeper unit `blind-fight-keeper`

The keeper reveals and publishes each closed day and, after the season, every player (`contracts/scripts/keeper-core.ts`). It is a liveness helper only; anyone can send the same calls. It runs as a small standalone bundle (`contracts/keeper/keeper-node.ts`: ethers + `@zama-fhe/relayer-sdk`, no Hardhat). `contracts/scripts/league-keeper.ts` runs the same core under Hardhat for local use.

Installed on the VPS on 2026-12-15 (Season 1):

- Bundle: `/opt/blind-fight/keeper-0e9a51e385ee` (`keeper.mjs` + `package.json`, `npm install --omit=dev`), symlink `/opt/blind-fight/keeper-current`.
- Burner: `0x5A88EaDdd6cd66C1E8B658bDB30D306D3CBdb3AE`, generated on the VPS, funded with 0.05 Sepolia ETH from the deployer. Never reuse the sponsor key (nonce clashes).
- Key file: `/etc/blind-fight/keeper.env` (root, 0600) with `LEAGUE_KEEPER_PRIVATE_KEY`, `SECRET_LEAGUE_ADDRESS`, `SEPOLIA_RPC_URL`. Never put the key on a command line, in the unit file, in logs or in chat.
- Gas per call: `revealDay` about 2.3M, `publishDay` about 0.4M.

Build and stage a new bundle:

```sh
cd contracts && npx esbuild keeper/keeper-node.ts --bundle --platform=node --format=esm --target=node22 \
  --external:ethers --external:@zama-fhe/relayer-sdk --outfile=keeper/dist/keeper.mjs
# copy keeper/dist/keeper.mjs and keeper/package.json to /opt/blind-fight/keeper-<sha12>/, then npm install --omit=dev there
# decrypt-only smoke test (no key, no transactions):
SECRET_LEAGUE_ADDRESS=0x... KEEPER_DRY_RUN_HANDLE=0x<published handle> node keeper.mjs
```

`/etc/systemd/system/blind-fight-keeper.service`:

```ini
[Unit]
Description=Blind Fight Secret League keeper (reveal + publish days and players)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/blind-fight/keeper-current
EnvironmentFile=/etc/blind-fight/keeper.env
Environment=KEEPER_INTERVAL_MS=60000
ExecStart=/opt/node-v24.22.0-linux-x64/bin/node keeper.mjs
Restart=on-failure
RestartSec=30
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```sh
systemctl daemon-reload && systemctl enable --now blind-fight-keeper
systemctl is-active blind-fight-keeper
journalctl -u blind-fight-keeper -n 50 --no-pager   # logs status and tx hashes, never the key
```

A pass logs `nothing due` while the current day is open. After every day and player is published it logs `season complete` and exits 0; `Restart=on-failure` leaves it stopped then. A failed pass (for example a lagging RPC node right after a reveal) is logged and retried on the next pass. All steps are idempotent, so a restart or a second keeper is harmless. Stop it with `systemctl stop blind-fight-keeper`; reveals then wait until it or anyone else sends them (`KEEPER_ONCE=1 node keeper.mjs` runs one pass by hand). The end-to-end check ran on a disposable league (`scripts/keeper-e2e-deploy.ts`, DAY 120 s): all 7 days revealed and published. Rollback of the room bundle needs no keeper change. The `league_wallets`, `gem_awards` and `gems` tables are additive; a rollback bundle ignores them.
