# BLIND FIGHT — game client

## Bot practice

```
cd game && npm install && npm run dev
```

Open [Practice](http://localhost:5180/?practice=1&lat=0&nolf), choose Easy, Normal or Hard, then press **PLAY**. Practice runs locally. Without a configured contract, the main screen uses the standard deal with simulated scoring.

### The home screen

- **PLAY** starts a match against the Medium bot. While the Secret League season is active, it is a rated match: pick today's faction first, and the match uses one of your 10 rated starts. Season 1 is live on Sepolia since 2026-12-14 14:42 UTC and runs for seven days. On a Sepolia build this starts testnet transactions.
- **PLAY VS FRIENDS** opens matchmaking against a real player. These matches are unranked. Rooms, codes and FHE invitations stay reachable through `?rooms`, `?room=` and `?invite=` links.
- **PRACTICE** is a bot match with a difficulty choice. It sends no transactions.
- **HISTORY** opens the read-only Scanner for earlier matches. For a Season 1 result, open **Receipt** after the match. **Menu** includes settings, Docs and **Profile & clans**.
- **JACKPOT** (top left) opens the Secret League sheet: the jackpot strip (1,250 in-game Gems, season clock), the 7-day faction board (Ember, Tide, Volt; each day stays sealed until it ends) and **Yours** (rated starts used of 10, your four sealed point chips, **Reveal mine**). Season 1 is live until 2026-12-21 14:42 UTC. Secret League is the only ranking.

### Cards, Docs and your collection

Open **Collection → Cards** to inspect the deck for the current mode. The Docs button on a card jumps to its rules. Close Docs to return to the same card. From the title, **Menu → Docs** also covers controls, scoring and the arena atlas.

Finish all six rounds to earn [chests](CHESTS.md). The client awards one for finishing and one per round won, up to five. In a Sepolia bot match, one slot is reserved for a verified weakness hit. Open chests in results or later in **Collection → Chests**. Clearing site data removes your local inventory.

### Building a fighter

Both fighters start empty-handed. Pick up equipment in the arena. Use number keys or arrows to preview a card, then Enter to lock it in. On touch, tap a card and then **Lock In**. In Practice, the die previews a random choice. Tap a build slot to inspect it.

| Before round | Standard and rooms | Practice | Scoring change |
| --- | --- | --- | --- |
| 1 | Mission, weakness | Mission | Standard activates the weakness. Practice starts mission scoring. |
| 2 | Twist | Weakness, twist | Both the mission and weakness now count. |
| 3 | Weakness II | Weakness II | The first weakness still applies. |
| 4 | Mission II, power | Mission II, power | The second weakness replaces the first. |
| 5 | Curse | Debuff | The second mission replaces the first. Each player gives the other a penalty. |
| 6 | Power II | Power II | Powers stack. The twist resolves after the last fight. |

Standard power hands have four D5 offers and one client-side option: Double Shot, Grow or Drill. Press **5** to preview that option. Practice offers four powers. Both players can take the same power.

Win two fights for a round worth +4. The first three matching KOs across both missions earn +2 each. In [BlindFightV6](../contracts/contracts/BlindFightV6.sol), a KO matching your weakness gives your rival 2 points. Twists can change these amounts. Self-outs do not trigger secret cards. Ties go to more rounds, then the final round.

### Local checks

The startup screen preloads the three required image and XML pairs while the engine downloads. It shows arena progress until the menu is ready. Failed downloads show Retry. The warm-up bar indicates waiting, not a network completion estimate. In portrait, local play pauses but room time continues.

Run `sh ../deploy/build-client.sh` from a clean `game/` checkout, then `node --import tsx scripts/boot-ui-test.ts` and `npm run test:home -- --preview`. Inspect `test-artifacts/boot/` for progress and recovery captures. These checks do not measure Sepolia latency. After publishing, check the public menu and Practice again.

Run in `game/` with the existing dependencies and a local Playwright Chromium browser.

```sh
npm run typecheck
npm run test:latency
npm run test:home
npm run test:docs
node --import tsx scripts/render-art-test.ts
npm run test:loot
npm run test:loot:browser
npm run test:chain
npm run test:builds
npm run test:build-ui
npm run test:build-match
npm run balance:builds -- 40 735610 random,focus,tank,hybrid paired-kits
```

The balance tool plays six-round matches with two Normal bots and writes aggregate results under `test-artifacts/balance`. Use `800` instead of `40` to run 12,800 matches. With `paired-kits`, each seed is shared by all starts and strategies, so compare changes per seed. The three combat checks in `scripts/starter-balance.ts`, `scripts/practice-opportunities.ts` and `scripts/power-balance.ts` isolate individual matchups, scoring conditions and power effects.

## Bot match on Sepolia

Set the public build variables `VITE_BLINDFIGHT_ADDRESS` (a Sepolia contract returning 5 from
`RULESET_VERSION()`) and `VITE_SPONSOR_URL` (the sponsor base URL). `VITE_SEPOLIA_RPC` is optional.
The old curse-ban deployment is incompatible. Confirm the version on chain before using a manifest.
Only public values belong in the browser bundle. Serve over HTTPS with the isolation headers from `vite.config.ts`
and serve `/encrypt.worker.js` as JavaScript. The default build without an address supports practice.

With Sepolia configured, **PLAY** starts a warm-up against a bot while the deal is prepared. You can move, jump, attack and
block. Warm-up knockouts have no effect on the match. The first draft opens as soon as the cards are ready.

After round six, select a round in HIGHLIGHTS to replay its finish or choose SCORECARD to review public
round wins. Portrait and reduced-motion layouts open the scorecard first. A replay uses an in-memory
snapshot and recorded inputs. The simulation runs separately from the match and submits no reports.
The verified result replaces the replay automatically.

On the title screen the browser can fetch static files from this site. Only a deliberate click starts a session. A browser-local account submits the moves.
The client checks compatibility before requesting gas. Retry can recheck a failed connection, tab lock or funding
request. PLAY PRACTICE INSTEAD opens a local match. The browser reports combat, and the contract handles deals,
sealed picks and encrypted scoring. The verified verdict can arrive before the optional score details.
The SDK in `src/chain/sdk/` mirrors `contracts/client/` for D5. The browser polls the exact transaction
hash every second. After 36 seconds without a receipt the queue reconciles contract state and rechecks
the hash for up to 12 seconds. A replacement for a pending transaction requires its original nonce.
These intervals govern recovery. They do not predict when Sepolia will confirm a transaction.

Open RECEIPT after the final fight for the public read-only match link. It can be opened in another browser
without a wallet. When supplied, the settlement hash is checked against the event and match state at its block.
Refreshing the result screen reopens the read-only view when session storage is available. It cannot finish an
incomplete transaction or recover a game in progress. A pending match may need the original tab.

## Private duel on Sepolia

Open [Rooms](https://blindfight.xyz/play/?rooms), choose **Create room → FHE Duel** and share the room link. The option requires `VITE_SEALED_DUELS=1`, a configured contract and sponsor, and the league server. Use separate browser profiles. Both players must press **Seal on Sepolia** before play. Keep both tabs open. The **Read** tray uses private answers about your own KOs. It shows how a clue fits your current mission. You cannot pick a new card in the tray. A new weakness in round four clears the previous deductions. Practice simulates the same mechanic locally. [Rules and limits](../contracts/docs/COOPERATIVE.md).

## PvP on two devices (same Wi-Fi)

One command starts the room server (`../server`, port 8787) and the client (port 5180), both bound to `0.0.0.0`:

```
cd server && npm install   # once
cd ../game && npm install  # once
npm run dev:pvp
```

It prints the LAN address, for example:

```
  open on this computer and on the phone (same Wi-Fi):  http://192.168.1.23:5180/
```

1. Open that LAN URL (not `localhost`) on the computer. Choose **PvP → Create room**, then **Classic** if prompted. The screen shows a link, a six-character room code and a QR code.
2. On the phone, scan the QR code, open the link or choose **PvP → Create room → Join by code** and enter the code.
3. Both screens show OPPONENT CONNECTED. Both press READY. The match is the same six-round card match as the bot mode.

Ports: `MP_PORT=9000 WEB_PORT=5200 npm run dev:pvp`. The firewall of the computer must allow incoming connections on both ports.

Classic rooms use simulated scoring. The room receives commitments during play and checks the revealed choices after round 6. FHE Duel is a separate, opt-in mode.

## Tests

```
npm run typecheck && npm run build
npm run test:cards && npm run test:killfacts && npm run test:match
npm run test:chain          # adapter parity and SDK recovery with a local test port
npm run test:chain:browser  # Chromium, local RPC fixtures, UI and receipt checks
node --import tsx scripts/chain-nogas-check.ts --sepolia  # read-only, requires exported VITE_BLINDFIGHT_ADDRESS
npm run test:journey        # bot match journeys in a real browser
npm run test:journey:pvp    # two browsers (desktop + phone landscape) play a full PvP match; then a forfeit run
cd ../server && npm test    # room server: determinism, unit, network harness, WebSocket end to end
```

For a full browser match with a local contract, run the following from the contracts package with dependencies
installed in both packages. Set `GAME_ROOT` to the absolute game directory when using separate checkouts.

```
GAME_ROOT="${GAME_ROOT:-../game}" ./node_modules/.bin/hardhat test --network hardhat scripts/game-browser-check.ts
```

After compiling the contract, run the deterministic cross-check from the contracts directory:

```
node "${GAME_ROOT:-../game}/scripts/chain-parity-test.cjs" "$PWD"
```

It checks the ABI, SDK mirror, card definitions, wire encoding and 10,000 synthetic matches.

The browser match exercises the SDK and deployed local bytecode using Hardhat's FHEVM mock. A separate live Sepolia
match is needed to validate sponsorship, relayer responses, finality and public explorer links.
