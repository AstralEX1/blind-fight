# BlindFight SDK and contract interface for multiplayer (PvP)

This document is for the agent that builds the PvP flow in the game. It lists the contract calls, views, events and signatures of a PvP match, and the client SDK commands that wrap them. Source of truth: `contracts/BlindFight.sol`, `client/sdk.ts`, `client/events.ts`, `client/blindfight.ts`, `docs/WIRE.md`. Deployment: `deployments/sepolia/BlindFight.json` (address `0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0` and ABI).

## 1. Life of a PvP match

1. Seat A calls `createPvP(address seatB, externalEuint8[3] pads, bytes proof)`. Phase becomes `WaitingForB` (1). Event `MatchCreated(id, mode = 2, seatA, seatB)`.
2. Seat B calls `joinPvP(uint256 id, externalEuint8[3] pads, bytes proof)` within `JOIN_WINDOW` (600 s). Only the `seatB` address of step 1 can join. The contract draws the three setup seeds now. Phase becomes `Active` (2). Event `MatchJoined(id, seatB)`.
3. Rounds 1, 2 and 6 have a secret draft: each seat calls `lockPick(id, round, uint8 masked)` until `openedAt + LOCK_WINDOW` (120 s). The second lock resolves the draft (event `DraftResolved`). Between `openedAt + LOCK_WINDOW` and `openedAt + REPORT_WINDOW` (600 s) anyone may call `forceLock(id, round)`: a missing pick becomes a sealed random pick. After the report window `forceLock` reverts `DeadlinePassed`; only `abort` is valid then.
4. Each fight ends with `report(id, round, winner, uint16[] kills, sigA, sigB)`. Both signatures are required (section 3). Anyone may send it. Event `ReportAccepted`.
5. Curse (round-4 screen): each seat may call `lockCurseBan(id, ban)` (ban 0..2) only while `reportsDone == 3`, i.e. after report 3 and before report 4. At any other time it reverts `BadRound`. The ban is public; the result slot is publicly decryptable at once. A seat that did not ban gets a sealed random ban in the report-4 tx. Event `CurseResolved(id, seat, ban, slotHandle)` (`ban` = 255 for a sealed ban).
6. After the round-6 draft: `prepareScore(id)`. After report 6: `finalize(id)` (phase `Finalized`, 3). The outcome handle is publicly decryptable from now on. Then `publishPublicDeals` (if not done) and `settle(id, outcome, proof)` (phase `Settled`, 4; event `MatchSettled(id, outcome, winner)`). Then `discloseBreakdown(id)` grants each seat its own score rows. Then each seat may call `disclose(id)` (opt-in, section 2).
7. Stall: after `JOIN_WINDOW` (no join) or after `REPORT_WINDOW` (600 s after the last resolved draft or report) a report reverts `DeadlinePassed` and anyone may call `abort(id)` (phase `Aborted`, 5). `abort` reverts `BadPhase` once all 6 reports are in (then anyone can `finalize`). After an abort, `publishPublicDeals` and `settle` revert. There are no stakes and no gas refund.

`openedAt` resets after every resolved draft and every report. Windows use the block timestamp, not the wall clock.

Limits of PvP (see `docs/DESIGN.md` §0): the contract does not derive deaths, the 3 s self-out window or the round winner; it scores the signed `winner` field. Two cooperating signers can sign a false report. The contract does not commit to the Combat Build (Upgrade, Curse effects). A seat that refuses to sign blocks a result; the other seat can only abort after the window (no win).

## 2. Reading a match

- `matchCount()`: the highest match id (ids start at 1).
- `getMatch(id)` returns `MatchView`: `mode` (1 bot, 2 PvP), `phase` (0 None, 1 WaitingForB, 2 Active, 3 Finalized, 4 Settled, 5 Aborted), `seatA`, `seatB`, `reportsDone`, `drafted` (bit r set = draft of round r resolved), `winsA`, `winsB`, `lastKiller`, `round6Winner`, `dealsPublished`, `publicSeedClear`, `scorePrepared`, `breakdownDisclosed`, `outcome` (0 draw, 1 seat A, 2 seat B; set by `settle`), `openedAt`, and the handles `publicSeed`, `secretSeed`, `privateDraws`, `burnedMission`, `burnedIntrigue`, `botStyle`, `outcomeHandle`.
- Which seat am I: `seatA == me` -> seat 0, `seatB == me` -> seat 1.
- `getSeat(id, seat)` returns `SeatView`: `pad`, card handles (`vulnCard`, `missionCard`, `intrigueCard`), props handles, `curseSlot`, `curseLocked`, `curseBan`, counters `hitsOn`, `missionKills`, and score row handles (`paidHitsOn`, `vulnPts`, `missionPts`, `bonus`, `total`).
- Who can decrypt what, by phase:
  - Own pads and own `secretSeed`: from setup. Own cards: from the draft of that round.
  - Public from the start or from the tx that writes them: `publicSeed`, `burnedMission`, `burnedIntrigue`, each `curseSlot`, `outcomeHandle` (from `finalize`).
  - Own score rows: only after `discloseBreakdown` (after `Settled`).
  - After a seat's opt-in `disclose`: that seat's three cards and its counters `hitsOn` and `missionKills` are public.
  - Props handles, `privateDraws` and the prepared rule inputs: nobody.
  - Note: a seat's own score rows can imply the opponent's cards (for example `vulnPts` with the public kill facts).
- `hintOf(id, round, seat)`: this seat's hint handle for a fight. Bit `k` refers to index `k` in the **full** kill list of that report (not in a list of own kills): set = that kill of this seat hit the foe's Vulnerability. The contract writes the handle only when this seat made at least one credited kill with facts ≠ 0 in that report. Otherwise the handle is zero.
- `upgradePool(id, 3 | 5)`, `cursePool(id)`: the public pools after `publishPublicDeals`. A seat's Curse card = `cursePool(id)[slot]`, with `slot` the public decrypt of `curseSlot`.
- Find matches for an address: filter `MatchCreated` by the indexed `seatA` or `seatB` topic.

Pin view reads at a block at or after the last receipt you saw (`blockNumber`). Public RPCs are load-balanced; a read at "latest" can be a few blocks old. The SDK does this.

## 3. Fight report signatures (EIP-712)

Domain:

```
name: "BlindFight"
version: "1"
chainId: 11155111 (Sepolia)
verifyingContract: <BlindFight address from deployments/sepolia/BlindFight.json>
```

Type:

```
FightReport(uint256 matchId,uint8 round,uint8 winner,bytes32 killsHash)
```

- `winner`: 0 seat A, 1 seat B, 2 draw.
- `killsHash = keccak256(abi.encodePacked(uint16[] kills))`. Solidity pads each array element to 32 bytes, so in TypeScript use `killsHash(words)` from `client/blindfight.ts` (it encodes each word as `uint256`; an empty list hashes `0x`).
- `sigA` must recover to `seatA`, `sigB` to `seatB` (OpenZeppelin ECDSA, high-s rejected). Each seat signs with its burner key; the two signatures are exchanged off chain (the multiplayer channel). Then any one seat sends `report`.

## 4. Kill words

See `docs/WIRE.md`. Summary: `uint16`, facts bits 0-9, reserved bits 10-13 (must be 0), self-out bit 14, killer seat bit 15. At most `MAX_KILLS` (4) words per report, in kill order. Use `encodeKill` / `decodeKill` from `client/blindfight.ts`. The contract checks the encoding only; whether a death was a self-out is decided by the game.

## 5. Masked picks

Each seat imports three encrypted pads (one per secret draft) in its setup tx. A pick is sent as the public byte `masked = (slot - pad) mod 256`; the contract computes `slot = (pad + masked) & 3`. Use `maskPick(slot, pad)` from `client/blindfight.ts`. The SDK keeps the pads (persisted per contract and burner).

## 6. Client SDK commands (client/sdk.ts)

Commands return a `Command` (`{ jobId }`) at once. Input errors and failures arrive as events (`tx.failed`, `client/events.ts`); a command does not throw. Exceptions to this rule:
- `signReport` is `async` and returns a `Promise<Hex>`. The promise rejects when there is no match yet or the signer fails. Handle it with `try`/`catch`.
- `awaitCurse` returns a `Promise<"ready" | "late">`; it does not reject.
- `retry(jobId)` returns a boolean; `whenIdle()` returns a promise.

| Seat | Command | Contract calls |
|---|---|---|
| A | `createPvpMatch(seatB)` | `createPvP`; waits for the join, then reveals the deals |
| B | `joinPvpMatch(matchId)` | `joinPvP` |
| both | `submitPick(round, slot)` | `lockPick`; waits for the other lock; sends `forceLock` after the lock window (chain time) |
| both | `signReport(round, winner, kills)` | none; returns this seat's EIP-712 signature (async) |
| both | `submitReport(round, winner, kills, { a, b })` | `report`. Before the send the SDK reads `reportsDone`; if the report is already on chain it does not send. If both seats send at the same time, one tx reverts (`BadRound`, costs gas) and the SDK counts the step as done from state. |
| both | `lockCurseBan(ban)` | `lockCurseBan`. Call it after `submitReport(3)`. The SDK rejects it locally before `submitReport(3)` and after report 4 is queued. If report 4 is already on chain, the sealed ban counts. |
| both | `awaitCurse(timeoutMs = 20000)` | none; resolves `"ready"` on this seat's `curse.ready`, else emits `curse.late` and resolves `"late"` |
| both | `finalize()` | `finalize`, outcome decrypt, `settle`, `discloseBreakdown`; each step is skipped when it is already on chain. (`prepareScore` is queued after `submitPick(6)`; `publishPublicDeals` is queued after the public seed decrypt at setup.) |
| both | `retrySettlement()` | runs outcome decrypt -> `settle` -> breakdown again (after `settle.pending`) |
| both | `resume()` | rebuilds a persisted match after a reload (see limits below) |
| both | `abort()` | `abort` (bot: seat A while `Active`; PvP: after the windows) |

Round-4 flow in the game: `submitReport(3, ...)`, show the Curse pool, `lockCurseBan(ban)`, then `awaitCurse(20000)`. Show the roll and start fight 4 on time. On `"late"` the Curse applies from fight 5, never mid-fight.

Behavior the game can rely on (confirmed by `test/ClientSdk.ts`):
- Gas: each write estimates gas and adds 25% + 50,000 (cap 10,000,000). A gas-exhausted receipt is resent with 1.5× and then 2× the limit (`MAX_GAS_BUMPS` = 2, event `tx.gasBump`).
- Nonces: the nonce of each write is persisted. On reload a stuck tx is replaced with the same nonce. A nonce already used is never sent again.
- Settle waits for `dealsPublished` on chain (done by any account) up to `settleWaitMs` (default 300 s), then emits `settle.pending`.
- `settled` (`verified: true`) is emitted only after a read shows phase `Settled`.
- A zero hint handle when this seat made credited kills with facts ≠ 0 gives `hint.unavailable`, never a negative hint.
- Retries: one absolute deadline per job (decrypt 90 s), each attempt cut at the time left, ±25% jitter; ACL-denial errors count as lag for 45 s and are final after that.
- One tab owns the burner session (Web Locks). A second tab gets `session.locked` and is read-only: its commands and writes fail with a read-only error.

Limits:
- `resume()` needs the saved state in the same storage (default `localStorage`). Blocked or private storage cannot resume. `resume()` re-queues the saved steps that are not on chain: reports 1-3, then the saved Curse ban, then reports 4-6. It stops while the match is still `WaitingForB`; seat A must reload after seat B joined.
- A failed serial job (`tx.failed` with a `jobId`) stalls later writes until `retry(jobId)` succeeds.

Events of interest for PvP: `session.locked`, `match.created`, `match.joined` (seat A), `deals.secretReady`, `deals.publicReady`, `pick.resolved`, `card.ready`, `burn.revealed`, `curse.ready` (`{seat, slot, card}`, per seat), `curse.late` (`{seat, appliesFromFight: 5}`), `hint.ready`, `hint.unavailable`, `outcome.ready` (`winner`: "me" / "foe" / "draw", `verified: false`), `settle.pending`, `settled` (`verified: true`), `breakdown.ready` (`bot: null` in PvP), `tx.retry`, `tx.gasBump`, `tx.failed`, `decrypt.retry`, `funding.needed`.

Tested: `test/ClientOnMock.ts` plays a full PvP match between two SDK clients against the real contract on the FHEVM mock, and a forced draft after the lock window. `npm run pvp:sepolia` (`scripts/sepolia-pvp.ts`) plays a scripted two-client PvP match on Sepolia with a temporary seat B wallet; results in `docs/PROOF.md`. Neither is a browser multiplayer session.
