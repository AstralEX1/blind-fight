# D5 encrypted scoring costs

The contract now derives the encrypted Intrigue kind with `card + 1`. The generator requires kinds 1 through 8 in deal
order before producing either table. Safety Net is on the bench. Its storage slot remains reserved, and scoring skips
its unused encrypted value. Changing the playable Intrigue set requires revisiting both rules.

Deal keys reuse one byte per category. Both seats share the public table constants and select their own cards
independently. The bot already draws Vulnerabilities modulo three. Reports reuse the encrypted hit bit for the counter
and the existing killer-only hint. No new disclosure is granted. When public round results decide the tie-break, one
encrypted comparison suffices. A possible draw still uses two.

## Local measurements

Each row covers a complete six-round match through settlement and disclosure. The fixture uses the same five picks, four
kill records per round, alternating round winners and signed PvP reports on both versions. Deployment is excluded.

| Workload               | Executor events | Total modeled HCU | Peak transaction HCU depth | Median mock gas |
| ---------------------- | --------------: | ----------------: | -------------------------: | --------------: |
| Bot, 17 writes, before |             594 |        24,509,604 |                  1,472,064 |      39,944,681 |
| Bot, 17 writes, after  |             469 |        21,833,460 |                  1,362,064 |      34,360,579 |
| PvP, 23 writes, before |             603 |        23,833,572 |                    944,000 |      41,725,309 |
| PvP, 23 writes, after  |             478 |        21,377,300 |                    944,000 |      36,877,479 |

The PvP lock resolving round six fell from 66 to 24 executor events and from 2,451,608 to 1,270,096 modeled HCU. The
deployed bytecode in the artifact grew from 22,794 to 22,936 bytes, leaving 1,640 bytes below the 24,576-byte limit. The
compiled ABI matches both the baseline and the browser ABI exactly.

Three fresh local Hardhat processes per version gave bot gas ranges of 38,852,268–40,080,023 before and
34,123,824–34,597,391 after. PvP ranged from 41,566,067–41,979,943 before and 36,660,492–36,937,173 after. Deals and
encrypted inputs vary between runs. Event counts include conversions, input verification and trivial encryption. The
plugin estimates homomorphic computation units (HCU). Totals sum separate transactions. The in-process mock uses
cleartext emulation, so gas figures cannot predict live fees, coprocessor latency or wallet wait time. No deployment was
made.

## Reproduction

Run from `contracts/` with the installed dependencies. The measured configuration used Solidity 0.8.27, Cancun,
optimizer runs 1, Hardhat 2.28.6, `@fhevm/hardhat-plugin` 0.13.0-1 and `@fhevm/mock-utils` 0.4.2.

```sh
node_modules/.bin/hardhat test --network hardhat test/BlindEfficiency.ts test/D5Coverage.ts
BLIND_BENCH=1 node_modules/.bin/hardhat test --network hardhat --no-compile test/BlindEfficiency.ts --grep 'measures all six'
```

The second command prints aggregate counters and per-transaction costs. Repeat it three times for the median. The
fixture prints counters before enforcing the new cost ceilings. The baseline source SHA-256 for
`contracts/BlindFight.sol` was `6084f60f6187c5bbc83f6e0285f7ca71c5992b6806ce714e72036f05b0223f37`.
