# BLIND FIGHT — game client

## December 13 release

The default page opens `/practice/?practice=1&lat=0`. The `practice/` client includes starter kits, extra arenas and local scoring. Multiplayer opens `/standard/`, built from `game/`. Its six-round D5 rules match `server/`. The room uses the same origin at `/ws`. Neither mode verifies scores on Sepolia in this release.

Run `npm ci` in each package. Build both clients with `npm run build` and no Landfall directory or chain environment. Keep the two HTML entry points separate. Share only byte-identical paths at the origin, including the encryption worker. Run `npm run test:builds` in `practice/`, the game checks below and `npm test` in `server/`. Verify receipts locally before configuring a separate version 5 deployment and sponsor.

## Bot practice

```
cd game && npm install && npm run dev
```

Open http://localhost:5180/ and press PLAY VS BOT.

## Bot match on Sepolia

Set the public build variables `VITE_BLINDFIGHT_ADDRESS` (a Sepolia contract returning 5 from
`RULESET_VERSION()`) and `VITE_SPONSOR_URL` (the sponsor base URL). `VITE_SEPOLIA_RPC` is optional.
The old curse-ban deployment is incompatible. Confirm the version on chain before using a manifest.
Only public values belong in the browser bundle. Serve over HTTPS with the isolation headers from `vite.config.ts`
and serve `/encrypt.worker.js` as JavaScript. The default build without an address supports practice.

A deliberate PLAY ON SEPOLIA click starts a bot match. A browser-local account submits the moves.
The client checks compatibility before requesting gas. Retry can recheck a failed connection, tab lock or funding
request. PLAY PRACTICE INSTEAD opens a local match. The browser reports combat, and the contract handles deals,
sealed picks and encrypted scoring. The verified verdict can arrive before the optional score details.
The SDK in `src/chain/sdk/` mirrors `contracts/client/` for D5.

Open RECEIPT after the final fight for the public read-only match link. It can be opened in another browser
without a wallet. When supplied, the settlement hash is checked against the event and match state at its block.
Refreshing the result screen reopens the read-only view when session storage is available. It cannot finish an
incomplete transaction or recover a game in progress. A pending match may need the original tab.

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
