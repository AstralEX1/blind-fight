# BLIND FIGHT — game client

## Bot practice

```
cd game && npm install && npm run dev
```

Open http://localhost:5180/ and press PLAY VS BOT.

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

The PvP match runs on the SIMULATED ledger until the chain ledger exists (every screen says so): secret picks stay in
the browser, the room sees only a commitment hash, and both browsers settle the same result after round 6.

## Tests

```
npm run typecheck && npm run build
npm run test:cards && npm run test:killfacts && npm run test:match
npm run test:journey        # bot match journeys in a real browser
npm run test:journey:pvp    # two browsers (desktop + phone landscape) play a full PvP match; then a forfeit run
cd ../server && npm test    # room server: determinism, unit, network harness, WebSocket end to end
```
