# BLIND FIGHT contracts and browser SDK

The [D5 contract](https://sepolia.etherscan.io/address/0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B) runs on Ethereum Sepolia, chain ID 11155111. [Deployment](https://sepolia.etherscan.io/tx/0x9744a49a49ad185db58654c993312f65adca46c930820442959b643441ba51e2) succeeded in block 12325698. The client requires `RULESET_VERSION() == 5` and six rounds. The [deployment manifest](deployments/sepolia/BlindFight.json) records the public address and ABI.

## Live check

The [first public game](https://play.31-77-204-20.sslip.io/?receipt=1&contract=0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B&tx=0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755) completed eight picks and six fights. A second browser verified the settlement at [block 12325777](https://sepolia.etherscan.io/tx/0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755) without a wallet. All 17 game transactions returned successful receipts. [Public transaction hashes and gas measurements](docs/d5-match.json) include the final disclosure.

## Code and trust model

- `contracts/BlindFight.sol` implements the protocol. The browser reports the combat facts. Private card choices and scoring use FHEVM. A valid result establishes how those reports were scored. It does not establish that the browser played fairly.
- `cards/cards.json` defines the card table. `npm run gen:cards` regenerates its bindings. See [the report encoding](docs/WIRE.md).
- `client/` holds the TypeScript client. The game imports its corresponding adapter from `../game/src/chain/`. Keep the ABI and rule tests aligned when changing the contract.
- `sponsor/` provides limited testnet funding to a browser-local account. See [sponsor settings](sponsor/DEPLOY.md). The production sponsor runs separately from the deployment account.
- The live client uses Sepolia for bot games. Room PvP uses the simulated ledger. The protocol's two-party signing interface is available separately for integration tests.

## Local checks

From this directory with Node.js 22 and the sibling game dependencies installed, run

```sh
npm ci
npm run compile
GAME_ROOT=../game npm test
npm run typecheck:client
(cd ../game && node scripts/chain-parity-test.cjs)
```

These checks use the local Hardhat network and mock FHEVM. They require no funded account. For the deployed game, follow [the release guide](../README.md).
