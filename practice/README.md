# BLIND FIGHT — game client

## Bot practice

```
cd game && npm install && npm run dev
```

For solo builds open [practice](http://localhost:5180/?practice=1&lat=0&nolf) and press PLAY VS BOT. The default simulator, room play and live ledger keep their existing deals and scoring.

### Building a fighter

Start each fight with Fists (Rush), Blade (Impact), Pistol (Tempo) or Sniper (Aim). A mint lightning bolt powers up your starter until this fight ends. Other items replace it for up to five seconds or until empty. The starter comes back with its charge intact. On longer fights the drops speed up.

In Cards, open Starter and pick a kit. The yellow build button switches between two examples. Tap either power or the mission to see its full rules. Return to Starter to keep exploring. Examples are suggestions and never change the draw.

Choose two powers, in rounds 3 and 5. Each offer has a Tank option, the starter family and two other families. The second offer also supports your last choice. Both players can take the same power. Mix Tank with Aim for a tougher sniper, or take Rush and Impact to close the gap on foot. The die selects a random card for review. Lock In confirms it. Tap a build slot to inspect it. Pause with Esc or Ⅱ.

Win two fights for a round worth +4. Your two missions share a cap of three scoring KOs at +2 each. A KO matching your current weakness costs you 2 points. New cards in rounds 4 and 5 replace their predecessors going forward. The last twist can change these amounts. Self-outs do not trigger secret cards. Ties go to more rounds, then the final round.

### Local checks

Run in `game/` with the existing dependencies and a local Playwright Chromium browser.

```sh
npm run typecheck
npm run test:builds
npm run test:build-ui
npm run test:build-match
npm run balance:builds -- 40 735610 random,focus,tank,hybrid paired-kits
```

The balance tool plays six-round matches with two Normal bots and writes aggregate results under `test-artifacts/balance`. Use `800` instead of `40` to run 12,800 matches. With `paired-kits`, each seed is shared by all starts and strategies, so compare changes per seed. The three combat checks in `scripts/starter-balance.ts`, `scripts/practice-opportunities.ts` and `scripts/power-balance.ts` isolate individual matchups, scoring conditions and power effects.

## Bot match on Sepolia

The game plays the bot match on the BlindFight contract when the build has its address. Copy `.env.example` to
`.env.local` and set `VITE_BLINDFIGHT_ADDRESS` (see `zama-s5-contracts` `contracts/deployments/sepolia/BlindFight.json`)
and `VITE_SPONSOR_URL` (the gas sponsor service). The title then shows PLAY ON SEPOLIA. The browser uses a burner key
(no wallet popup); the sponsor funds it. Without gas the game shows a failure screen with RETRY and PLAY PRACTICE
INSTEAD. `?practice=1` forces practice mode. The adapter is `src/chain/chain-ledger.ts`; the SDK in `src/chain/sdk/`
is a copy of `zama-s5-contracts@dca2e0e` `contracts/client/`. Fights are simulated and reported by the browser
(practice, browser-attested); the chain gives the random deals, the sealed cards and the verified scoring.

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
npm run test:chain          # chain adapter over a fake SDK client (card parity, calls, events, failure + retry)
npx tsx scripts/chain-nogas-check.ts  # browser, real Sepolia RPC, no sponsor: funding screen + practice fallback
npm run test:journey        # bot match journeys in a real browser
npm run test:journey:pvp    # two browsers (desktop + phone landscape) play a full PvP match; then a forfeit run
cd ../server && npm test    # room server: determinism, unit, network harness, WebSocket end to end
```
