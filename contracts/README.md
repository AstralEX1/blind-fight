# Blind Fight contracts and browser SDK

## Season 1 on Sepolia

The game uses two contracts on Ethereum Sepolia (chain ID `11155111`). The [deployment record](docs/league-deploy.json) lists their addresses and the transactions that connected them and started the season.

| Contract | What to inspect | Deployment | Tests |
| --- | --- | --- | --- |
| [BlindFightV6](contracts/BlindFightV6.sol) | `_deal` draws cards on-chain. `report` accepts combat facts. `finalize` computes the verdict on encrypted scores. `settle` verifies the signed result. | [Address and ABI](deployments/sepolia/BlindFightV6.json) | [Match tests](test/BlindFightV6.ts) |
| [SecretLeague](contracts/SecretLeague.sol) | `pickFaction` records an encrypted choice. `credit` adds the encrypted score to the chosen faction. `publishDay` checks the proof for daily totals. | [Address and ABI](deployments/sepolia/SecretLeague.json) | [League tests](test/SecretLeague.ts) |

The browser reports the fight. In a ranked bot match, the contract checks the caller and report format, not whether the reported moves happened. In an FHE duel both players sign each report. See the [sequence diagram](../.github/assets/contracts.png), [league rules and limits](docs/LEAGUE.md) and [public receipt guide](https://blindfight.xyz/docs/receipts).

## Earlier deployment

The [D5 contract](https://sepolia.etherscan.io/address/0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B) runs on Ethereum Sepolia, chain ID 11155111. [Deployment](https://sepolia.etherscan.io/tx/0x9744a49a49ad185db58654c993312f65adca46c930820442959b643441ba51e2) succeeded in block 12325698. The client requires `RULESET_VERSION() == 5` and six rounds. The [deployment manifest](deployments/sepolia/BlindFight.json) records the public address and ABI.

### Historical check

The [first public game](https://blindfight.xyz/?receipt=1&contract=0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B&tx=0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755) completed eight picks and six fights. A second browser verified the settlement at [block 12325777](https://sepolia.etherscan.io/tx/0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755) without a wallet. All 17 game transactions returned successful receipts. [Public transaction hashes and gas measurements](docs/d5-match.json) include the final disclosure.

### Earlier code and trust model

- `contracts/BlindFight.sol` implements the protocol. The browser reports the combat facts. Private card choices and scoring use FHEVM. A valid result establishes how those reports were scored. It does not establish that the browser played fairly.
- `cards/cards.json` defines the card table. `npm run gen:cards` regenerates its bindings. See [the report encoding](docs/WIRE.md).
- `client/` holds the TypeScript client. The game imports its corresponding adapter from `../game/src/chain/`. Keep the ABI and rule tests aligned when changing the contract.
- `sponsor/` provides limited testnet funding to a browser-local account. See [sponsor settings](sponsor/DEPLOY.md). The production sponsor runs separately from the deployment account.
- For the current client, see [single-player and multiplayer modes](../game/README.md) and [cooperative duels](docs/COOPERATIVE.md).

## Local checks

From this directory with Node.js 22 and the sibling game dependencies installed, run

```sh
npm ci
npm run compile
GAME_ROOT=../game npm test
npm run typecheck:client
(cd ../game && node scripts/chain-parity-test.cjs)
```

These checks use the local Hardhat network and mock FHEVM. They require no funded account. To inspect a deployed result, use the [receipt guide](https://blindfight.xyz/docs/receipts).

See [third-party notices](../THIRD_PARTY_NOTICES.md) for the source licenses in the compiler inputs.
