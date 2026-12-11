# BlindFight SDK and contract interface for multiplayer (PvP)

This document is for the agent that builds the PvP flow in the game. It lists the contract calls, views, events and signatures of a PvP match, and the client SDK commands that wrap them. Source of truth: `contracts/BlindFight.sol`, `client/sdk.ts`, `client/blindfight.ts`, `docs/WIRE.md`. Deployment: `deployments/sepolia/BlindFight.json` (address and ABI).

## 1. Life of a PvP match

1. Seat A calls `createPvP(address seatB, externalEuint8[3] pads, bytes proof)`. Phase becomes `WaitingForB` (1). Event `MatchCreated(id, mode = 2, seatA, seatB)`.
2. Seat B calls `joinPvP(uint256 id, externalEuint8[3] pads, bytes proof)` within `JOIN_WINDOW` (600 s). Only the `seatB` address of step 1 can join. The contract draws all deals now. Phase becomes `Active` (2). Event `MatchJoined(id, seatB)`.
3. Rounds 1, 2 and 6 have a secret draft: each seat calls `lockPick(id, round, uint8 masked)`. The second lock resolves the draft (event `DraftResolved`). After `LOCK_WINDOW` (120 s, from `openedAt`) anyone may call `forceLock(id, round)`: a missing pick becomes a sealed random pick.
4. Each fight ends with `report(id, round, winner, uint16[] kills, sigA, sigB)`. Both signatures are required (section 3). Anyone may send it. Event `ReportAccepted`.
5. Each seat may call `lockCurseBan(id, ban)` (ban 0..2) until the report of fight 3. A seat that did not ban gets a sealed random ban at report 4. Event `CurseResolved`.
6. After the round-6 draft: `prepareScore(id)`. After report 6: `finalize(id)` (phase `Finalized`, 3). Then `publishPublicDeals` (if not done) and `settle(id, outcome, proof)` (phase `Settled`, 4; event `MatchSettled(id, outcome, winner)`). Then `discloseBreakdown(id)` grants each seat its own score rows.
7. Stall: after `JOIN_WINDOW` (no join) or `REPORT_WINDOW` (600 s after the last draft or report) a report reverts and anyone may call `abort(id)` (phase `Aborted`, 5). There are no stakes.

`openedAt` resets after every draft and report. Windows use the block timestamp, not the wall clock.

## 2. Reading a match

- `matchCount()`: the highest match id (ids start at 1).
- `getMatch(id)` returns `MatchView`: `mode` (1 bot, 2 PvP), `phase` (0 None, 1 WaitingForB, 2 Active, 3 Finalized, 4 Settled, 5 Aborted), `seatA`, `seatB`, `reportsDone`, `drafted` (bit r set = draft of round r resolved), `winsA`, `winsB`, `lastKiller`, `round6Winner`, `dealsPublished`, `publicSeedClear`, `scorePrepared`, `breakdownDisclosed`, `outcome` (0 draw, 1 seat A, 2 seat B), `openedAt`, and the handles `publicSeed`, `secretSeed`, `privateDraws`, `burnedMission`, `burnedIntrigue`, `botStyle`, `outcomeHandle`.
- Which seat am I: `seatA == me` -> seat 0, `seatB == me` -> seat 1.
- `getSeat(id, seat)` returns `SeatView`: card handles (`vulnCard`, `missionCard`, `intrigueCard`), `curseSlot`, `curseLocked`, score row handles (`vulnPts`, `missionPts`, `bonus`, `total`, `paidHitsOn`). A seat can user-decrypt only its own handles.
- `hintOf(id, round, seat)`: this seat's hint handle for a fight (bit k = own credited kill k hit the foe's Vulnerability). Zero handle = no hint.
- `upgradePool(id, 3 | 5)`, `cursePool(id)`: the public pools after `publishPublicDeals`.
- Find matches for an address: filter `MatchCreated` by the indexed `seatA` or `seatB` topic.

Read views at the block of the last receipt (`blockTag`). Public RPCs are load-balanced; a read at "latest" can be a few blocks old.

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

See `docs/WIRE.md`. Summary: `uint16`, facts bits 0-9, reserved bits 10-13 (must be 0), self-out bit 14, killer seat bit 15. At most `MAX_KILLS` (4) words per report, in kill order. Use `encodeKill` / `decodeKill` from `client/blindfight.ts`.

## 5. Masked picks

Each seat imports three encrypted pads (one per secret draft) in its setup tx. A pick is sent as the public byte `masked = (slot - pad) mod 256`; the contract computes `slot = (pad + masked) & 3`. Use `maskPick(slot, pad)` from `client/blindfight.ts`. The SDK keeps the pads (persisted per contract and burner).

## 6. Client SDK commands (client/sdk.ts)

All commands return at once and never throw; results arrive as events (`client/events.ts`).

| Seat | Command | Contract calls |
|---|---|---|
| A | `createPvpMatch(seatB)` | `createPvP`; waits for the join, then reveals the deals |
| B | `joinPvpMatch(matchId)` | `joinPvP` |
| both | `submitPick(round, slot)` | `lockPick`; waits for the other lock; sends `forceLock` after the window (chain time) |
| both | `signReport(round, winner, kills)` | returns this seat's EIP-712 signature (async) |
| both | `submitReport(round, winner, kills, { a, b })` | `report`; if the other seat already sent it, the SDK sees `reportsDone >= round` and does not re-send |
| both | `lockCurseBan(ban)` | `lockCurseBan` |
| both | `finalize()` | `finalize`, outcome decrypt, `settle`, `discloseBreakdown`; each skipped when already on chain |
| both | `resume()` | rebuilds a persisted match after a reload |
| both | `abort()` | `abort` (after the windows) |

Events of interest for PvP: `match.created`, `match.joined` (seat A), `deals.secretReady`, `deals.publicReady`, `pick.resolved`, `card.ready`, `burn.revealed`, `curse.ready` (per seat), `hint.ready`, `outcome.ready` (`winner`: "me" / "foe" / "draw", `verified: false`), `settled` (`verified: true`), `breakdown.ready` (`bot: null` in PvP), `tx.retry`, `tx.failed`, `funding.needed`.

Tested: `test/ClientOnMock.ts` plays a full PvP match between two SDK clients against the real contract on the FHEVM mock, and a forced draft after the lock window.
