# PROOF: BLIND FIGHT contract on Sepolia

Generated from `docs/sepolia-match.json` (written by `npm run match:sepolia`, `scripts/sepolia-match.ts`). Values are measured, not estimated.

## Deployment

- Contract `BlindFight`: [`0x268959B69f33800eF062Ce2DdE9A5F62Ea509CD5`](https://sepolia.etherscan.io/address/0x268959B69f33800eF062Ce2DdE9A5F62Ea509CD5)
- Deploy tx: [0x39affc41af7ede72b18cd34c5a00d0c349f062ab0e9ec631cc8a9825ff69fa2d](https://sepolia.etherscan.io/tx/0x39affc41af7ede72b18cd34c5a00d0c349f062ab0e9ec631cc8a9825ff69fa2d), gas 37,693,565
- Source: branch `feat/contracts-scaffold`, commit `c13d868` (cards `cards-v2`, verbatim copy of `context/10-build/cards/cards.json`)
- Network: Sepolia, Zama FHEVM coprocessor; relayer `https://relayer.testnet.zama.org`
- Earlier deployments (superseded): `0xcaFFAa3Fe9A9a07FbBF8964CFABd4F025B7B7fdD` (placeholder cards), `0xb84271A0A02152518476e481711A7a0149D40532` (cards-v2 with allInFail 4 / jackpot 5)

## One full bot match (match 1, started 2026-12-11T06:34:55.598Z)

Result: all 6 fights, drafts, Curse, settlement and KMS-verified `settle` succeeded. Phase 4 = Settled.

- Secret deal (user-decrypted by the player only): Vulnerability pool [6, 1, 0], Mission pool [6, 7, 4, 5], Intrigue pool [0, 3, 2, 5]
- Public deal (public decrypt + `publishPublicDeals`, verified against the local shuffle: True): Upgrade R3 [14, 8, 4, 13], R5 [2, 0, 7, 9], Curse pool [1, 7, 3]
- Player cards: Vulnerability `vul_clipped_wings`, Mission `mis_dive_bomb` (burned: mis_daredevil), Intrigue `int_all_in`, Curse `cur_lead_boots`
- Bot: style `careful` (public at round 2), Curse `cur_kickback`, cards after the match: {'vulnerability': 'vul_parried', 'mission': 'mis_skeet'}
- Hints (bit k = the player's kill k hit the bot's Vulnerability): {'r1': '0', 'r3': '0', 'r4': '0', 'r5': '0', 'r6': '10'}; equal to the plaintext model: True
- Outcome 2 (2 = bot wins), player total 16, bot total 18

HCU values come from the FHEVM hardhat plugin (`computeTransactionHCU` on the Sepolia receipt logs).

| Step | Tx | Gas | HCU | HCU depth | Seconds |
|---|---|---|---|---|---|
| encrypt 3 pads | (off chain) | | | | 10.6 |
| createBotMatch | [0x21b95e67…](https://sepolia.etherscan.io/tx/0x21b95e67de977fe76c72c166d61c031cfd2446e85eb5a11ec3d2603e493689b0) | 3,663,377 | 72,064 | 24,000 | 14.8 |
| userDecrypt secretSeed | (off chain) | | | | 5.6 |
| publicDecrypt publicSeed | (off chain) | | | | 2.8 |
| publishPublicDeals | [0x767f8f86…](https://sepolia.etherscan.io/tx/0x767f8f8627d4ac673e17e03b9bd0c1146104802d4914a1dddc1445c34b2b28b6) | 385,413 | 0 | 0 | 3.6 |
| draft r1 (Vulnerability ban) | [0x9b261d43…](https://sepolia.etherscan.io/tx/0x9b261d4399b245a3971091e87c268317ea8c9304f72746b7974f0bb5cf5950c6) | 2,508,012 | 3,387,768 | 1,087,000 | 12.2 |
| userDecrypt Vulnerability | (off chain) | | | | 8.1 |
| report r1 (3 kills) | [0x9fbe266c…](https://sepolia.etherscan.io/tx/0x9fbe266c8fe5413eaebdb4d688b064910562340195b3022b2916eb4e313383a9) | 1,098,277 | 703,160 | 291,032 | 3.9 |
| userDecrypt hint r1 | (off chain) | | | | 4.2 |
| draft r2 (Mission) | [0x916a15e4…](https://sepolia.etherscan.io/tx/0x916a15e47d6d425778639f1ccaf7ed51d23461ad49c2897a0b77935f7ea20dbd) | 3,169,674 | 3,192,768 | 839,032 | 7.0 |
| publicDecrypt Mission burn | (off chain) | | | | 5.7 |
| publicDecrypt bot style | (off chain) | | | | 9.6 |
| userDecrypt Mission | (off chain) | | | | 3.4 |
| report r2 (2 kills) | [0x2e438758…](https://sepolia.etherscan.io/tx/0x2e438758fced46a3beb380d9d6796fc1d8d6f10f3bdb5ce7bfc900dffc1395ce) | 644,226 | 812,128 | 291,032 | 5.3 |
| lockCurseBan (ban slot 2) | [0x210d0acc…](https://sepolia.etherscan.io/tx/0x210d0acc727fa7931a32dfdddf8e9f02b4ee06e20f17c65bb157450e155620c4) | 1,350,750 | 1,025,160 | 484,032 | 12.2 |
| publicDecrypt my Curse slot | (off chain) | | | | 3.8 |
| publicDecrypt bot Curse slot | (off chain) | | | | 2.8 |
| report r3 (3 kills) | [0x2b35f596…](https://sepolia.etherscan.io/tx/0x2b35f596243a266a7d3d4387d390a66b09d9618cb5b2d14fac1064f7bc281214) | 1,067,280 | 906,192 | 291,032 | 3.8 |
| userDecrypt hint r3 | (off chain) | | | | 8.8 |
| report r4 (3 kills) | [0xea20886f…](https://sepolia.etherscan.io/tx/0xea20886fa0db9d70f969ea6611bad6448dc26a218da0d7c069b4fc24152ddbfa) | 1,425,040 | 1,250,224 | 291,032 | 2.8 |
| userDecrypt hint r4 | (off chain) | | | | 5.7 |
| report r5 (2 kills) | [0xbe88776d…](https://sepolia.etherscan.io/tx/0xbe88776dc92acfd16730b6737fb793498e65c5579190a074a8e5a6a2c67cdac4) | 1,066,601 | 906,192 | 291,032 | 6.8 |
| userDecrypt hint r5 | (off chain) | | | | 3.9 |
| draft r6 (Intrigue) | [0xffed58e7…](https://sepolia.etherscan.io/tx/0xffed58e7144177d63b405eace70880876d91faba0b3597a0a6c77e8a11ffdb8d) | 2,665,224 | 2,645,800 | 731,032 | 20.3 |
| prepareScore (background) | [0x5cf36c6f…](https://sepolia.etherscan.io/tx/0x5cf36c6ff6eebff680135a4efdcfd970ca57175900d85749c30a98c3857732b1) | 5,035,443 | 1,936,608 | 198,032 | 11.1 |
| userDecrypt Intrigue | (off chain) | | | | 4.0 |
| report r6 (3 kills) | [0x53a0623e…](https://sepolia.etherscan.io/tx/0x53a0623e80a6fb57d3aaa65089b9654a1a90d928cc384cd727a4eabe4655b9c3) | 1,641,009 | 1,250,224 | 291,032 | 8.0 |
| userDecrypt hint r6 | (off chain) | | | | 6.2 |
| finalize | [0x71efdda6…](https://sepolia.etherscan.io/tx/0x71efdda68d0320eb539e4075b249b098e476301252671a7e396e80fd75938f00) | 3,961,768 | 3,939,644 | 866,064 | 5.8 |
| publicDecrypt outcome | (off chain) | | | | 5.8 |
| discloseBreakdown | [0x3d0a47c4…](https://sepolia.etherscan.io/tx/0x3d0a47c49894763950d451331fb0a999050af5b0d5bc927696e92771a7650c2f) | 1,633,991 | 0 | 0 | 18.0 |
| settle (checkSignatures) | [0x0981b0d1…](https://sepolia.etherscan.io/tx/0x0981b0d1e91b3f8333117151c96ba3eb387c4fab7a70b2f0494e14f7d162e435) | 375,737 | 0 | 0 | 12.3 |
| userDecrypt my total | (off chain) | | | | 3.9 |
| publicDecrypt bot total | (off chain) | | | | 2.7 |
| publicDecrypt bot Vulnerability | (off chain) | | | | 2.9 |
| publicDecrypt bot Mission | (off chain) | | | | 2.7 |

## Summary

- Script start-up (relayer SDK init on Node): 304.0 s, one time; the browser SDK prewarms on page load.
- Max gas per tx: 5,035,443. Max HCU per tx: 3,939,644 (Sepolia FHEVM limit per tx: 20M HCU, assumed from docs, not looked up in this run).
- Tx send-to-receipt: 2.8-20.3 s. Decrypts (user and public): 2.7-9.6 s.
- Wall clock, setup to settled: 255 s, all txs serial in one script. In the game the txs run in the background during fights.
- Bot mode: the fight-1 report is its own tx (A4 ask A1-1); the round-1 hint decrypt finished 4-9 s after it.

## Reproduce

```
cd contracts
npm run deploy:sepolia   # only for a new deployment
npm run match:sepolia    # one full bot match against deployments/sepolia/BlindFight.json
```
