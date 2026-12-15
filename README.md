# BLIND FIGHT

[Play the current release](https://blindfight.xyz/) · [Read match 1](https://blindfight.xyz/?receipt=1&contract=0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B&tx=0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755) · [D5 on Sepolia](https://sepolia.etherscan.io/address/0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B)

One client serves the game and public receipts. The primary branch is `AstralEX1/blind-fight` on `main`. The earlier mirror receives no releases.

## What runs where

- **PLAY** starts a six-round match against the Medium bot. When the Secret League season is active, PLAY is a rated match: you pick today's faction first, and the match uses one of your 10 rated starts. Season 1 is live on Sepolia since 2026-12-14 14:42 UTC and runs for seven days. With Sepolia configured, this click starts testnet transactions. The browser runs combat, reports outcomes and signs with a local game account. Zama FHEVM handles private picks and encrypted scoring on Sepolia (chain ID 11155111, ruleset 5). The contract does not independently simulate the fight.
- **PLAY VS FRIENDS** finds a real rival through matchmaking. The room sheet (`?rooms`) still supports **Create room** with links, codes and QR codes. Matchmaking and Classic rooms check commitments after round six. These matches are unranked.
- **Create room → FHE Duel** (through `?rooms` or an invitation link), when enabled, uses two browser accounts on Sepolia. Both players must confirm. A private KO clue can rule out weaknesses and highlight a mission that fits the same KO. Only you can open your own score. Open **TX** to inspect your transactions. [How the encrypted duel works](contracts/docs/COOPERATIVE.md).
- **JACKPOT** (top left) opens the Secret League sheet. From top to bottom it shows the jackpot (1,250 in-game Gems and the season clock), the 7-day board for Ember, Tide and Volt, and **Yours**: rated starts used of 10, your four sealed point chips and **Reveal mine**. Season 1 runs from 2026-12-14 14:42 UTC to 2026-12-21 14:42 UTC; each day's faction totals are revealed 30 minutes after the day ends. Secret League is the only ranking. Gems are in-game rewards, not money or a token. See [the league rules](contracts/docs/LEAGUE.md). **Menu → Profile & clans** keeps profiles, clans and old room records readable. Optional room credits have no cash value and require both players’ consent. See [room rules and storage](server/LEAGUE.md).
- **[PRACTICE](https://blindfight.xyz/?practice=1&lat=0)** is a bot match that lets you choose Easy, Normal or Hard. It runs locally without a wallet or room. Both fighters start empty-handed. Shared equipment drops during play.
- **Collection** groups Cards, Chests and Customize. Open **Menu → Docs** for scoring, arenas and controls. [Your collection](game/CHESTS.md) stays in this browser.
- **[Duel 10](https://blindfight.xyz/?duel=10)** is a read-only Sepolia example. The optional Duel Arena and Mission Cup contracts are disabled for live play in this build.
- **HISTORY** opens the read-only D5 Scanner. Use `?scanner=10` for a specific match. The winner comes from settlement. Round reports, the public deal, accounts and blocks link to Sepolia Etherscan. **Builds** shows up to 100 locally recorded combat builds from settled matches and the reproducible Duel 10 replay. Other matches show the available public cards. Private picks are never archived.
- **Public receipts** load a read-only page. The link above includes the settlement transaction. The page checks the result and the six reports without opening a wallet.

### While Sepolia confirms a match

Play opens an unscored warm-up arena. Move, jump and practise against a bot while the deal is encrypted. The first draft opens automatically. The warm-up never spends a pick, advances the round or submits a combat report.

After round six you can watch the decisive moments from each round, switch to the scorecard or open the receipt. The replay shows public round wins. Secret cards can still change the winner. The client displays the verdict once the contract reaches `Settled`. Portrait screens and devices with reduced motion start on the scorecard.

See [the game guide](game/README.md) for controls, builds and lobby setup, [the contract guide](contracts/README.md) for the deployment, and [asset licenses](assets/LICENSES.md) for attribution.

### Card credits

Card icons made by Lorc, Delapouite, Sbed, Skoll, Caro Asercion and Carl Olsen. Available on [game-icons.net](https://game-icons.net) under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Icons are recoloured and cropped (background square removed). See the [icon list and licences](game/src/flow/v4/CREDITS.md).

Fonts: Titan One (c) 2011 Rodrigo Fuenzalida, Nunito (c) 2014 The Nunito Project Authors; both SIL Open Font License 1.1.

## Build and check

Use Node.js 22.13 or newer and npm. The room server uses the built-in SQLite driver. Run these commands at the repository root. Install Playwright Chromium for browser tests.

```sh
npm --prefix contracts ci
npm --prefix game ci
npm --prefix server ci
(cd game && npx playwright install chromium)
(cd contracts && GAME_ROOT=../game npm test && npm run typecheck:client)
(cd game && npm run typecheck && npm run test:chain && node scripts/chain-parity-test.cjs)
(cd game && npm run test:latency && npm run test:chain:browser)
(cd game && npm run test:match && npm run test:builds && npm run test:build-ui)
(cd server && npm run typecheck && npm test)
npm --prefix game run test:league
npm --prefix game run test:scanner
npm --prefix game run test:home
npm --prefix game run test:docs
npm --prefix game run test:loot
npm --prefix game run test:journey:pvp
./deploy/build-client.sh
./deploy/build-services.sh ./server/dist
```

For local play run `npm --prefix game run dev` with no chain settings. The production script reads the public address from the deployment manifest. It builds the static files in `game/dist`. The service build emits `rooms.mjs` and `sponsor.cjs`. Keep signing material and private environment settings out of the checkout and the client.

## Production handoff

See the [deployment and rollback guide](deploy/OPERATIONS.md) for the dedicated Node.js 24 runtime, database and read-only checks.

The December 13 release serves a single entry point from the `/var/www/blind-fight-league` symlink. The build emits gzip copies alongside the original files. Upload both to a new release directory, verify their checksums and switch the symlink atomically. [The nginx include](deploy/blind-fight.inc) routes old entry URLs to this client. The isolated page and encryption worker require HTTPS and the isolation headers in the include. Keep previous hashed assets available so players with an open tab can finish their matches. The encryption worker has a short cache lifetime and must remain compatible with open tabs.

- The [room service](deploy/blind-fight-league.service) accepts the site's `/v5/ws` traffic on loopback port 21878. The public `/health` endpoint returns `ok`. The league build needs the updated systemd unit and a persistent `/var/lib/blind-fight-rooms` directory. Keep it across upgrades.
- The [gas sponsor](deploy/blind-fight-sponsor.service) accepts same-origin requests via `POST /gas/fund` on loopback port 21877. It uses a separate Sepolia account with a 0.009 ETH aggregate grant cap. State persists in `/var/lib/blind-fight-sponsor`. Preserve this directory across releases.
- Check service status with `systemctl is-active blind-fight-league blind-fight-sponsor nginx`. Service logs stay in the systemd journal. Browser checks write local diagnostics under `game/test-artifacts`. Keep these out of Git.
- For subsequent releases, compare the static checksums, verify sponsor balance and remaining allowance locally on the server, then test a room and a receipt from a clean browser. Retain a working nginx route until those checks pass. Never refill a sponsor automatically.

The deployed bot match is a testnet demo. Public testnet services can delay encryption, funding and settlement. Keep the original tab open until the verdict appears. A receipt can verify a completed game, but cannot resume an unfinished one.

### D5 private build

[Game rules and scoring](game/PRIVATE-BUILD.md) describe the six rounds, private choices and public drafts. Run `npm --prefix game run test:final` for the scoring, equipment and combat checks. The December 13 source baseline reproduced the live HTML and room bundle (SHA-256 prefixes `63e5c2a02e92` and `5cc9fdc20500`) and passed all 56 checks. Keep the room and client rules together. The Sepolia deployment manifest still identifies the original D5 bytecode. The later Solidity optimization is for local testing until a separate deployment is approved.

Warm-up shows the current confirmation step, an explorer link once a transaction exists, and rotating tips. It never awards match points. Run `npm --prefix game run test:latency` and `(cd game && node --import tsx scripts/tx-ui-test.ts)` to check the overlay and transaction panel. Both passed on desktop and touch layouts using synthetic events.

### Scanner and exhibition history

Use `npm --prefix game run test:scanner` to check settlement indexing, seat order, local storage, public bonuses and both recorded duels. Current matches record public powers in rounds 4 and 6 and the curse in round 5. The scanner shows only contract offers when no build is available. It keeps bonus powers separate from the on-chain offers.

The two historical CPU exhibitions use the simulator bundled from `707d7bd` in `game/src/economy/exhibition.mjs`. Only the historical replay loads it. Duel 10 matches all six public rounds. Duel 8 matches its recorded simulation seed but still differs on the published map. To reproduce the frozen module in a checkout with that commit, run `(cd game && node scripts/freeze-duel-replay.mjs)`. Keep this module independent of future combat tuning.
