# BLIND FIGHT — game client

## Bot practice

```
cd game && npm install && npm run dev
```

For solo builds open [practice](http://localhost:5180/?practice=1&lat=0&nolf) and press **Play**. The default simulator, room play and live ledger keep their existing deals and scoring.

### The home screen

Select the mode tile beside **Play** to change bot difficulty, switch to Ranked, invite a friend, enter a room code or open local practice. Choosing Ranked waits for a separate **Play** click. In the standard solo mode **Play on Sepolia** starts testnet transactions. The trophy opens League. The top-right menu contains audio, camera shake, aim assist and Docs.

### Cards, Docs and your collection

Open **Collection → Cards** to inspect the deck for the current mode. The Docs button on a card jumps to its rules. Close Docs to return to the same card. From the title, **Menu → Docs** also covers controls, scoring and the arena atlas.

Your first scored fight in solo play introduces [chests](CHESTS.md). Open the reward now or save it for later. During an online match rewards queue without pausing play. The wardrobe and cosmetics stay in this browser. Clearing site data removes them.

### Building a fighter

Start each fight with Fists (Rush), Blade (Impact), Pistol (Tempo) or Sniper (Aim). A mint lightning bolt powers up your starter until this fight ends. Other items replace it for up to five seconds or until empty. The starter comes back with its charge intact. On longer fights the drops speed up.

In Cards, open Starter and pick a kit. The yellow build button switches between two examples. Tap either power or the mission to see its full rules. Return to Starter to keep exploring. Examples are suggestions and never change the draw.

Choose two powers, in rounds 3 and 5. Each offer has a Tank option, the starter family and two other families. The second offer also supports your last choice. Both players can take the same power. Mix Tank with Aim for a tougher sniper, or take Rush and Impact to close the gap on foot. The die selects a random card for review. Lock In confirms it. Tap a build slot to inspect it. Pause with Esc or Ⅱ.

Win two fights for a round worth +4. Your two missions share a cap of three scoring KOs at +2 each. A KO matching your current weakness costs you 2 points. New cards in rounds 4 and 5 replace their predecessors going forward. The last twist can change these amounts. Self-outs do not trigger secret cards. Ties go to more rounds, then the final round.

### Local checks

Run in `game/` with the existing dependencies and a local Playwright Chromium browser.

```sh
npm run typecheck
npm run test:latency
npm run test:home
npm run test:docs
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

PLAY ON SEPOLIA starts a warm-up against a bot while the deal is prepared. You can move, jump, attack and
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

Choose **Mode → Invite Friend → FHE Duel** in the live build and share the room link. Use separate browser profiles. Both players must press **Seal on Sepolia** before play. Keep both tabs open. The **Read** tray uses private answers about your own KOs. Select a linked mission from the tray and confirm the pick yourself. A new weakness in round four clears the previous deductions. Practice simulates the same mechanic locally. [Rules and limits](../contracts/docs/COOPERATIVE.md).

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

1. Open that LAN URL (not `localhost`) on the computer, press PLAY VS FRIEND. The screen shows a link, a 6-letter room code and a QR code.
2. On the phone, scan the QR code (or open the link, or press JOIN BY CODE and type the code).
3. Both screens show OPPONENT CONNECTED. Both press READY. The match is the same six-round card match as the bot mode.

Ports: `MP_PORT=9000 WEB_PORT=5200 npm run dev:pvp`. The firewall of the computer must allow incoming connections on both ports.

The PvP match runs on the SIMULATED ledger (every screen says so; PvP on Sepolia is not wired yet and needs the gas
sponsor for both seats): secret picks stay in
the browser, the room sees only a commitment hash, and both browsers settle the same result after round 6.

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
