# Netcode spike: server-authoritative 1v1 on the existing pure-TS sim

Branch `spike/netcode` (worktree `../zama-s5-netcode`), throwaway. Sim imported **unchanged** by path from `game/src/sim` (committed HEAD d2169b6, not the dirty main tree). Zero sim edits.

## Answer
Simplest netcode: **plain `ws` server + hand-written prediction/reconciliation, ~250 lines total** (`src/core.ts`, `src/server.ts`). Colyseus 0.18 is not needed for this sim.

Why not Colyseus (docs.colyseus.io/netcode, checked 2026-12-10; npm `colyseus` 0.18.12, `@colyseus/core` 0.18.30): its `predict.reconciler` mirrors flat scalar fields of one entity and replays a per-entity `step(ctx, state, cmd)`. Our sim is one coupled `step(world, [in0, in1])` (two players + bullets + ~30 fields per player, nested `stats`). Fitting that into a schema and per-entity step means rewriting the sim API or using `predict.sim` adopt/pose hooks. The docs call 0.18 `predict.*` new, and the official Phaser tutorial itself does prediction by hand. Colyseus gives rooms/matchmaking, which is about 40 lines here. Reconsider it only if we want its matchmaking/reconnect/Cloud hosting. Cost: Colyseus Cloud has no free tier.

## Design
- Server: one 60 Hz accumulator ticker (`DT` from constants) steps all rooms. Rooms of 2, or 1 human + server-side `Bot` (`?bot=1`). Snapshot every 2 ticks (30 Hz), full state as JSON, no deltas. Round resets 2 s after a death.
- Input: client sends one input per 60 Hz tick with a seq, batched 2 per message (30 msg/s). Server consumes 1 per tick through an adaptive jitter buffer (`want` grows on starvation, decays; consumes 2 when far behind; ORs `jumpPressed`). Starved tick: repeat last input without a new press edge.
- Snapshot carries: server tick, `ack` = last consumed input seq of that client, other player's last input, full world state (stats sent once in `hello`).
- Client (`Predictor`): runs the same `step()` locally on a world copy. On snapshot: apply state, drop acked inputs, replay unacked ones (remote input held at last known), then fold the position error into a 100 ms decaying visual offset. Error over 120 px snaps. No clock sync is needed (ack-based).
- Remote player: interpolated 80 ms behind from arrival times. Bullets are drawn from the predicted world, so they run about RTT/2 ahead of the server. Hits and damage are always decided by the server.
- `src/web/main.ts`: canvas debug client with WASD/mouse, on-screen touch buttons, `?lag=ms` artificial delay. Not tested on a physical phone. 60 Hz fixed input steps are decoupled from display rate for 120 Hz phones.

## Numbers (localhost, `npm run harness`; bots on both sides, link simulated per direction)
Loss is modelled as TCP behaves: a lost segment stalls that message by RTT+200 ms and blocks everything behind it.

| scenario | down KB/s/client | up KB/s | starved ticks | corrections: zero | p95 | p99 | max |
|---|---|---|---|---|---|---|---|
| RTT 0 | 29.5 | 1.5 | 1% | 97.1% | 0 px | 10 px | 339 px* |
| RTT 100 ±10 ms, 0% loss | 31.4 | 1.5 | 1% | 98.5% | 0 px | 7.6 px | 579 px* |
| RTT 100 ±10 ms, 2% loss | 30.4 | 1.5 | 15% | 89% | 13 px | 78 px | 267 px |
| RTT 200 ±20 ms, 2% loss (before jitter-buffer fix: 58.6% zero, p95 38 px) | 28.8 | 1.5 | n/a | | | | |

\* startup/round-reset snaps, counted once. Correction = distance the predicted local player moves when a snapshot is applied; 8 px is about a third of the body width, visibly a nudge.
- Bandwidth: about 1 KB per snapshot (uncompressed JSON, ws framing excluded), 30 KB/s down, 1.5 KB/s up per client. About 100 MB/h on mobile data. Estimate (not measured): rounding floats, dropping constants and a binary layout would give 3-4x less.
- Server CPU: 25 rooms (50 bot clients, 2% loss): 18.5% of one core, i.e. 0.74% per room (0.07 ms per room-tick, worst tick 23 ms from GC/timer jitter). The 1-room runs show about 6% total, which is process baseline (4 ms timer, JSON, bots), not per-room cost. About 100+ rooms per core is plausible. Not a constraint.
- Latency felt locally: zero (prediction). Remote player is shown about 80 ms plus one-way delay behind. Shots land on what the server sees.

## Determinism
`npm run determinism`: same inputs give identical state for 3600 ticks (3 seeds, random inputs incl. fire/block/crouch). Restoring from the wire snapshot (JSON round trip) every 7 ticks and continuing gives identical state, so the snapshot is complete and `step` is a pure function of (state, inputs). Good enough for prediction.
**Cross-engine caveat:** a hash of the full state run in Node 22 and in headless Chrome 158 (both V8) matched through 3300 ticks and differed by tick 3400 of the same random-input run (not root-caused; probably `Math.hypot`/`sin`/`cos`/`atan2`). Safari/JavaScriptCore is untested and more likely to differ. Server authority makes this a rare small correction, not a desync, but there is no lockstep or rollback here and none should be added.

## Sim changes needed
None. Spike-side helpers only: `serializeWorld`/`applyWorld` (state minus `stats`/`map`), input packing/quantisation (mx to 0.01, aim to 0.001 rad, applied to local prediction too). Things the real game will need: cards must set `Stats` before the round on both sides (`hello` already carries stats); anything random in the sim must use a seeded RNG stored in the snapshot (none today).

## Risks
1. **WebSocket = TCP head-of-line blocking.** On lossy mobile links one lost packet freezes input and snapshots for 200-400 ms. At 2% loss p99 correction is 78 px and the buffer deepens. Mitigation: ws is acceptable for a judging demo; WebTransport/WebRTC datagrams are the real fix but add hosting risk.
2. Prediction of the remote's bullets/hits: remote bullets run ahead of the server's. Fine for the demo; render remote bullets from interpolated snapshots if it looks wrong.
3. Cross-engine float drift (above); small, self-healing.
4. Jitter buffer is crude (no tuning against real mobile traces); the synthetic link is not a real network.
5. Touch controls and aim on a phone are only a stub, untested on hardware.

## Hosting (not deployed; from the existing research file and vendor pricing as noted there, not re-verified)
Needs one always-on Node process with WebSockets and a TLS endpoint (`wss://`; required when the page is https).
- **Fly.io**: shared-cpu-1x 256 MB about $2.19/month, card required; $5 free usage per research/01. Machines can auto-stop, then a cold start of a few seconds on the first connection. Keep one machine always on for judging.
- **Render free web service**: WebSockets supported, but free instances idle-sleep (cold start tens of seconds, A: from research/01, unverified). A judge hitting a sleeping instance is a bad failure; ping before submission or pay.
- **Railway**, small **VPS** ($5): always on, no cold start. The VPS is the lowest-risk option for the judging window; one core hosts the expected load.
- Static client can sit on any CDN; server URL fixed at build time. Server memory/CPU is tiny, so the smallest plan is enough.

## Recommended next step
Adopt this design for the game: move `core.ts`/`server.ts` into `game/` (server package next to Vite app), have `Arena.ts` use `Predictor` for the local fighter and `Interp` for the remote one (ragdoll stays client-side cosmetic from `SimEvent`s, already delivered in `snap.ev`). Before that: (a) 1-hour test on two real devices over cellular, (b) compact the snapshot, (c) decide whether the card pick phase runs as server messages, since cards must be applied to `Stats` on the server (anti-cheat doc option B).

## How to run
```
cd spike/netcode && npm i
npm run determinism                      # determinism + snapshot checks
npx tsx src/harness.ts --rtt=100 --jitter=10 --loss=0.02 --rooms=1 --secs=20   # prints JSON; --rooms=25 for CPU
npm run build && PORT=8080 npm run server
# open http://localhost:8080/?bot=1  (vs server bot)   or two tabs/devices on http://<lan-ip>:8080/ (auto-paired); ?lag=50 adds 50 ms each way
```
Keys: A/D move, W/Space jump, S crouch, E block, mouse aim+click fire; touch buttons on screen. Background browser tabs throttle `requestAnimationFrame`, so use two windows or two devices for human-vs-human.
