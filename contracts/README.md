# BLIND FIGHT contracts and client SDK

FHEVM (Zama, Sepolia) contract and browser SDK for BLIND FIGHT, a 2D fighting game with sealed cards. Hidden cards, bot picks and scores are encrypted values; the contract draws them with `FHE.rand` and scores them on encrypted data. The outcome is decrypted by the Zama KMS and checked on chain (`settle`).

## Modes

- **Bot practice** (the judge path). Label: "Bot practice · browser-reported fights · on-chain encrypted scoring". The browser reports the fights without signatures, so a player can report any kill facts and round winners. The chain guarantees: the deals and the bot's picks are drawn on chain, no account has ACL access to the bot's secrets before settlement, scoring runs on encrypted values, and the outcome is KMS-verified. Hints can reveal the bot's Vulnerability by design (they are the hint mechanic).
- **PvP.** Every fight report carries the EIP-712 signatures of both seats. A seat that refuses to sign can stall the match until the report window ends; then anyone can `abort` (no stakes).

## Files

- `contracts/BlindFight.sol` — the game contract. `contracts/CardTable.sol` is generated from `cards.json` (`npm run gen:cards`).
- `client/` — browser SDK (`sdk.ts` commands, `events.ts` events, `chain.ts` viem + `@zama-fhe/sdk` port, `blindfight.ts` shared encoding).
- `docs/DESIGN.md` (design; §0 is as built), `docs/WIRE.md` (kill word format), `docs/SDK.md` (PvP interface), `docs/PROOF.md` (Sepolia evidence).
- `web/` — a browser harness that plays one bot match through the SDK.

## Commands

```bash
npm install
npx hardhat test              # mock FHEVM, no network; output in TEST_OUTPUT.txt
npm run deploy:sepolia        # needs a funded deployer key in .env (never commit .env)
npm run match:sepolia         # scripted bot match on Sepolia: gas and HCU per tx
npm run match:browser         # headless Chromium bot match through the SDK
npx ts-node -T scripts/gen-proof.ts   # rewrites docs/PROOF.md from the two runs
```

Browser headers: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless` (threaded WASM encrypt).
