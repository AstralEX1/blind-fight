# BLIND FIGHT contracts and client SDK

FHEVM (Zama, Sepolia) contract and browser SDK for BLIND FIGHT, a 2D fighting game with sealed cards. Hidden cards, bot picks and scores are encrypted values. The contract draws them with `FHE.rand` and scores them on encrypted data. At `finalize` the encrypted outcome becomes publicly decryptable; `settle` checks the Zama KMS signatures on the decrypted outcome on chain. So the outcome is verified at settlement, but it is not secret until settlement.

This release contains D5 source and local tests only. The prior Sepolia deployment is incompatible. Do not use it for this client. The notes below describe the earlier prototype; run `GAME_ROOT=../game npm test -- --network hardhat` for the current local tests.

## Modes

- **Bot practice** (the judge path). Label: "Bot practice · browser-reported fights · on-chain encrypted scoring". The browser reports the fights without signatures, so a player can report any kill facts and round winners. The chain verifies these parts: the deals and the bot's picks are drawn on chain; no account has ACL access to the bot's secrets before settlement; scoring runs on encrypted values; `settle` checks the KMS signatures on the outcome. The outcome is computed from the browser-reported fights, so it is a practice result. Hints can reveal the bot's Vulnerability by design (they are the hint mechanic).
- **PvP.** Every fight report carries the EIP-712 signatures of both seats. Two cooperating signers can still sign a false report. The contract does not derive deaths, the 3 s self-out window or the round winner; it scores the reported `winner` field. The contract does not commit to the Combat Build (Upgrade, Curse effects). A seat that refuses to sign blocks a result; after the report window anyone can `abort` (no win, no stakes, no gas refund).

Details and every public value: `docs/DESIGN.md` §0 and §5.

## Files

- `contracts/BlindFight.sol` — the game contract. `contracts/CardTable.sol` is generated from `cards/cards.json` (`npm run gen:cards`).
- `client/` — browser SDK: `sdk.ts` commands, `events.ts` events, `chain.ts` viem + `@zama-fhe/sdk` port and the Web Locks tab lock, `gas.ts` gas headroom, `queue.ts` retry queue, `blindfight.ts` shared encoding and the plaintext score model.
- `sponsor/` — a small HTTP service that funds burner wallets (`POST /fund {address, invite}`, `GET /health`; separate low-balance key, quotas, rate limit, global cap). Not deployed. Setup: `sponsor/DEPLOY.md`.
- `web/` — a browser harness that plays one bot match through the SDK with fixed scripted reports. It is not the game. It funds the burner through the sponsor (`VITE_SPONSOR_URL` and `?invite=`); without a sponsor it shows the burner address to fund by hand.
- `docs/DESIGN.md` (design as built), `docs/WIRE.md` (kill word format), `docs/SDK.md` (PvP interface), `docs/PROOF.md` (Sepolia runs: gas, HCU, timings).

## Commands

```bash
npm install
npx hardhat test              # mock FHEVM, no chain; a fresh checkout may first download the solc 0.8.27 compiler (needs network)
npm run deploy:sepolia        # needs a funded deployer key in .env (never commit .env)
npm run match:sepolia         # scripted bot match on Sepolia: gas and HCU per tx
npm run match:browser         # headless Chromium runs the web harness (fixed reports) through the SDK
npm run pvp:sepolia           # scripted two-client PvP match on Sepolia (temporary seat B wallet)
npx ts-node -T scripts/gen-proof.ts   # rewrites docs/PROOF.md from the recorded runs
```

What the Sepolia runs show: the contract, the SDK, the relayer and the KMS complete a full match on the network. They do not verify gameplay: the reports are scripted, and the PvP run is two clients in one Node process, not browser multiplayer. Numbers are in `docs/PROOF.md`; gas and HCU values there are observed samples, not bounds.

Browser headers: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless` (threaded WASM encrypt).
