# contracts

FHEVM v0.14 Hardhat project for the Zama S5 game. Status: **skeleton**. `SealedBuildRegistry` is a design-agnostic placeholder until the architecture review is done.

## Install

```bash
cd contracts
npm install
cp .env.example .env   # fill DEPLOYER_PRIVATE_KEY, PLAYER_B_PRIVATE_KEY, SEPOLIA_RPC_URL (never commit .env)
```

## Test (mock FHEVM, no network)

```bash
npx hardhat compile
npx hardhat test
npm run typecheck:client   # type-checks client/fhe.ts
```

## Deploy (Sepolia)

```bash
npx hardhat deploy --network sepolia --tags SealedBuildRegistry
```

Needs a funded deployer key in `.env`. Not run by CI or by the scaffold.

## Client

`client/fhe.ts` has `initFhe`, `encryptBuild`, `userDecrypt`, `publicDecrypt`. In a browser, run `npm run copy-worker`, serve `public/encrypt.worker.js`, and pass `offloadWorker: "/encrypt.worker.js"`. Send the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`. Use a single-backend RPC (Alchemy/Infura), not the public one.

Versions: see `context/10-build/spike-report.md`.
