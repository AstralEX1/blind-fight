# Two-player D5 settlement

Both browsers set `cooperativePvp: true` on their own `BlindFightClient`. The default remains off. This option does not change bot matches, D5 scoring, the signature domain, contract bytecode or decryption rights.

## Before playing

Use the configured Sepolia contract and the checked-in D5 ABI. Keep one fresh SDK session per match. Each browser knows the ordered pair of burner addresses from the lobby.

1. A creates a D5 PvP match for B. B calls `verifyPvpMatch(id, [addressA, addressB], "waiting")` before joining.
2. Both wait for their deals, then call `verifyPvpMatch(id, [addressA, addressB], "active")` before the first draft. Cancel the pairing on failure. This check pins D5 and the match view to one block, checks the SDK's own seat and rejects a resolved draft, a reported round, a closed window or an unexpected party. The clock is chain time.
3. Each player submits their own pick. Both sign an identical report in **contract seat order** and submit it to their SDK. Both call `finalize()` after the sixth report.

## Who writes

A normally publishes the public deals, reports six rounds, prepares the score, finalizes, settles and discloses the breakdown. B waits up to 30 seconds per shared step by default. The client shortens that wait near a deadline. Configure `cooperativeGraceMs` between 0 and 60,000 and use `pollMs` for the polling cadence. B can submit the same step when the grace period runs out. Each report still needs both signatures.

The observer checks a pinned postcondition, a matching contract event and the actual successful transaction receipt. For each report it compares the round, winner and hash of the ordered kill words. D5 verifies the two signatures. The browser reads up to ten pages of ten blocks per lookup. A delayed receipt or an event outside this live window cannot generate a verified receipt. The SDK can retry a failed observation. A race during takeover can still cost gas if two transactions land, but only one state transition can succeed.

The `tx.progress` stream covers the local account's own transactions. Both players can receive the same public hashes in `report.mined`, `deals.publicVerified`, `final.mined` and `settled`. Only the verified on-chain settlement confirms the outcome. Each player decrypts only their own hints and score rows. The signatures attest agreement on the submitted reports. The contract does not replay the combat simulation.

## Local verification

Run `npm test -- --network hardhat test/CooperativePvP.ts` from `contracts/`. The two-client mock test records 17 submitted transactions from A and 6 from B in a normal match, including five individual locks each. This is a local count. It makes no prediction about Sepolia latency, gas fees or retries.

## What changes during play

The room carries public identities, a match reference, public drafts, battle reports and signatures. It never needs a sealed slot, decrypted hit bit or a private breakdown. The two browsers independently verify the public seed and replay the fight before signing. D5 grants the killer access to an encrypted yes/no answer per credited KO. The browser combines it with the recorded facts and the three offered weaknesses. A positive answer on a multi-fact KO cannot prove which fact matched. The tray marks a mission only when one trigger fits it and every surviving weakness. No extra contract query is needed. This is intentional partial disclosure. Several answers can identify the weakness. The rival's final private score stays sealed.

A new hand starts in round four. Old clues never cross that boundary. An unavailable, late or ambiguous result never forces a card selection. Late lock replacement is shown after the actual pick decrypts. The SDK requires at least 65 seconds on the first lock clock. Leaving cancels new submissions from that client. A transaction already handed to the wallet or a report already signed by both players can still finish.

## Release scope

The production client pins the existing Sepolia D5 address. The Solidity [optimization measurements](BLIND-EFFICIENCY.md) cover a prospective rebuild with the same ABI. The live bytecode remains the original deployment. Use [the original source](https://github.com/AstralEX1/blind-fight/blob/de5245d2a3b64fb49623011d459968f0f04c8ae7/contracts/contracts/BlindFight.sol) for the baseline. The server verifies cups separately using [public D5 evidence](../../server/LEAGUE.md). A receipt can validate the result after a reload, but the client does not recover an interrupted game from a new tab.
