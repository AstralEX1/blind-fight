# Secret League (S6) — contracts, SDK, keeper, deploy

Two contracts. **BlindFightV6** is D5 (`contracts/BlindFight.sol`) plus one settle hook. **SecretLeague** holds the
season: secret daily factions, the 10-start cap, encrypted points, daily reveal and season close.
Source: [BlindFightV6](../contracts/BlindFightV6.sol) and [SecretLeague](../contracts/SecretLeague.sol). See the [two-contract flow](../../.github/assets/contracts.png).

## Game rules on chain

| Rule | Where |
|---|---|
| 7 days from `startSeason()`; `day = (now - seasonStart) / DAY` | `SecretLeague.currentDay` |
| Season never starts on deploy (`seasonStart = 0`); owner starts it once | `startSeason`, `scripts/league-start.ts` |
| One secret faction per player per day (0 Ember, 1 Tide, 2 Volt in the client; other values count as 0) | `pickFaction(externalEuint8, proof)` |
| A rated match is a fresh v6 Bot match of the caller (Active, no report yet), with a pick for today | `startRated(matchId)` |
| Max 10 rated starts per player per season; an aborted match still uses its start | `starts`, `MAX_STARTS` |
| At settle, v6 hands the encrypted D5 total to the league for one tx and the league adds it to the picked faction | v6 `settle` → `credit` |
| Losses credit too. Credit for day d is accepted through `C = dayEnd(d) + GRACE` inclusive; unrated, duplicate, wrong-player, late (`now > C`) and ungranted credits are skipped | `CreditSkipped(id, reason)` |
| Day d is closed strictly after C (`_closed`). Then anyone reveals it: 3 faction totals + 3 pick counts. A settle and a reveal never share a timestamp | `revealDay`, `publishDay` |
| After day 6 is closed anyone reveals per-player faction points | `revealPlayers`, `publishPlayers` |
| `startSeason` reverts `GameNotLinked` unless `BlindFightV6.league()` is this league | `startSeason` |
| Jackpot (1,250 in-game Gems) is computed off chain by the server from published values: skip zero totals and rank positive season points from lowest to highest, the best player of the 1st/2nd/3rd faction gets 600/300/100 (a player counts for the faction where they scored most), 250 for Top Overall, ties split. Pick counts are info only | `server/src/gems.ts` |

Factions are combat-neutral: the faction never changes a fight, only where the points go.

## What stays encrypted, and who can read it

| Value | Type | Readable by |
|---|---|---|
| Player's faction of day d | euint8 | the player only |
| Player's points per faction | euint32 ×3 | the player only, public after the season |
| Day totals per faction: points credited that day, and pick count = distinct addresses that picked the faction that day (whether or not they played; max 65,535 per faction per day) | euint32/euint16 ×3 | nobody until the day is revealed, then public |
| D5 match total | euint16 | as in D5; the league gets a **transient** grant during settle only |

Public metadata: who picked on which day, who started rated matches, match ids and outcomes.

## The hook (BlindFightV6)

```
settle(id, outcome, proof)            // D5 logic unchanged, then:
  if mode == Bot && league has code:
    FHE.allowTransient(total, league)
    require gasleft() >= LEAGUE_GAS + 100k    // else revert NotReady (checked right before the call)
    try league.credit{gas: LEAGUE_GAS}(seatA, id, total) {} catch { emit LeagueCreditFailed(id) }
```

- `owner` (deployer) can only call `setLeague`, which selects the callback recipient. No path to any ciphertext.
- `LEAGUE_GAS = 3,000,000`. EIP-150 needs 47,620 extra to forward 3M. The 100k reserve also covers call setup and
  the catch. The guard makes estimates include the full request. If the guard fails, retry with a fresh estimate.
  After a successful settlement, check `rated(id).credited` separately. The same match cannot settle twice.
- On Sepolia, [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037) charges 97,920 state gas per new storage slot.
  The first credit needs six totals and nine ACL grants (1,468,800 state gas before execution). The old 1.5M cap
  ran out of gas in the eighth grant. The local Hardhat fork uses different gas costs and missed this failure.
- Read-only regression: `npx hardhat compile && npx ts-node -T scripts/league-replay.ts`. This replays Sepolia block
  12334443 with the original code, then with only the V6 runtime replaced and a fresh gas limit. It checks the logs
  and `rated(1).credited` after each simulated settlement. Set `LEAGUE_ARCHIVE_RPC` to change the default dRPC endpoint.
  The RPC must support historical `eth_simulateV1` and `debug_traceCall` with `callTracer` and state overrides.
- PvP settle never calls the league. A reverting league never blocks settlement: callback revert = match settled,
  credit failed (`LeagueCreditFailed`). "Credited" means only the league's result (`Credited`, `rated(id).credited`).
- Skip codes (`CreditSkipped.reason`): 1 Unrated, 2 AlreadyCredited, 3 WrongPlayer, 4 Late, 5 NoGrant.
- The transient ACL grant is enough: the league computes on the handle inside the callback (mock test 1). No
  persistent `FHE.allow` fallback is used, and the league keeps no grant on the game's handle.
- `RULESET_VERSION` stays 5; `LEAGUE_HOOK_VERSION = 1`. EIP-712 domain stays `("BlindFight","1")`.

## Numbers (Hardhat mock, `npx hardhat test`)

| Item | Value |
|---|---|
| BlindFightV6 runtime size | 23,709 bytes (EIP-170 limit 24,576; margin 867) |
| SecretLeague runtime size | 13,354 bytes |
| `pickFaction` | 1.04M–1.27M gas |
| `startRated` | 84k–101k gas |
| `settle` Bot, no league / unrated / rated 1st / 2nd credit | 256k / 292k / 1.31M / 1.41M gas (rated estimate ≈ 4.07M) |
| `revealDay` / `publishDay` | 275k / 321k gas (empty-day reveal 1.19M) |
| `revealPlayers(2)` / `publishPlayers(2)` | 872k / 342k gas |
| `revealPlayers(16)` / `publishPlayers(16)` | 10.66M / 894k gas (EIP-7825 cap 16.78M) |

The sponsor grant (2 × 45M gas per match) covers a rated settle.

## SDK (`client/league.ts`, mirrored to `game/src/chain/sdk/league.ts`)

```ts
const cfg = leagueConfig(import.meta.env);      // null = demo mode (no VITE_SECRET_LEAGUE_ADDRESS)
const lc = new LeagueClient(cfg, walletClient, publicClient, () => fheClient);
await lc.season();          // SeasonState
await lc.pickFaction(1);    // encrypted, waits for the receipt
await lc.startRated(id);    // tx hash or 'skipped'
await lc.creditOf(id);      // 'credited' | 'skipped' | 'pending' (chain state at one block)
await lc.mine();            // user-decrypts own 3 faction points and today's faction
await lc.days();            // 7 × DayResult
```

Writes use nonce `pending` and retry once on "nonce too low" / "replacement underpriced" (the match ledger uses the
same burner). The ABI is `client/league-abi.ts`; `game/src/chain/BlindFight.abi.json` is the v6 ABI (a superset of D5).

## Keeper

```
SECRET_LEAGUE_ADDRESS=0x... LEAGUE_KEEPER_PRIVATE_KEY=*** \
  npx hardhat run scripts/league-keeper.ts --network sepolia     # systemd: blind-fight-keeper
```

Every `KEEPER_INTERVAL_MS` (default 60000): reveal + publish each closed day (same `now > dayEnd + GRACE` rule);
after day 6 is closed, reveal + publish players page by page (16 per page). Idempotent and restart-safe. When all days
and players are published the daemon stops. `KEEPER_ONCE=1` runs one pass and exits 1 if it failed. Use a separate
keeper burner, never the sponsor key.

For a read-only CLI check, keep `SECRET_LEAGUE_ADDRESS` set to the league address. Set `KEEPER_DRY_RUN_HANDLE`
to an **already public** bytes32 handle (for example, the outcome of a settled game). Omit the keeper key. The CLI
initializes FHEVM, requests one public decryption and exits before selecting a signer. It does not reveal or publish.
The SDK can take several minutes to initialize. Allow time for this when scheduling a short rehearsal.

## Deploy (owner, after review)

```
npx hardhat deploy --network sepolia --tags BlindFightV6                     # name BlindFightV6, never BlindFight
LEAGUE_DEPLOY_NAME=SecretLeagueRehearsal LEAGUE_DAY=300 LEAGUE_GRACE=300 \
  npx hardhat deploy --network sepolia --tags SecretLeague                   # also calls v6.setLeague
SECRET_LEAGUE_ADDRESS=<rehearsal> CONFIRM_START=<rehearsal> npx hardhat run scripts/league-start.ts --network sepolia
SECRET_LEAGUE_ADDRESS=<rehearsal> PHASE=play npx hardhat run scripts/league-rehearsal.ts --network sepolia
# when chain time > dayEnd(0) + GRACE (over 10 min after start with 300/300), run it again with PHASE=publish
npx hardhat deploy --network sepolia --tags SecretLeague                     # live 86400/1800, setLeague(live), NOT started
```

Production league `0xD2cFBFE24eE441175DC212c0325e77B250C231C9` started on 2026-12-14 14:42:48 UTC: `startSeason` tx `0x26d065fbece5e30472e8535264350647071a3a7d026498cc0cd62184694f7ffc`, block 12336552, `seasonStart = 1797259368`. The season ends 2026-12-21 14:42:48 UTC.

The [deployment record](league-deploy.json) lists the Season 1 addresses and hashes. Its `rehearsal` section refers to an earlier test. The historical `deployments/sepolia/BlindFight.json` (D5) is unchanged.

## Known limitations

- Combat reports are browser-attested, as in D5; a modified client can fake points. No referee or dispute process.
  The Medium bot difficulty is client-side.
- Burner = identity: more burners give more 10-start allowances. Gems go to one linked address per profile.
- If only one player is credited on a day, that day's public totals show that player's points and faction.
- v6 has an owner who can change the `league` address (liveness/admin power only, no ciphertext access).
- The keeper is a liveness dependency only; anyone can reveal and publish.
- One season per league deployment.

### Checking the Season 1 payout

The server ranks published seven-day totals in ascending order after excluding zero totals. The board's daily crown marks that day’s lowest positive faction total, the same direction as the jackpot; the crown itself pays nothing. The [sample week](https://blindfight.xyz/docs/league) ranks Ember (770), Tide (990), then Volt (1,220). Their eligible leaders receive 600, 300 and 100 Gems. The highest individual total earns a separate 250. These are in-game ledger entries. The contract publishes totals and requires no upgrade for this payout rule.

Run `cd server && npx --no-install tsx test/secret-league.ts` for the payout, tie, empty-faction and ledger tests. Run `cd game && npx --no-install tsx scripts/secret-league-test.ts` from the repository root for the browser checks. After season close, compare published totals with the awards returned by `/api/secret-league` once all player totals are available.
