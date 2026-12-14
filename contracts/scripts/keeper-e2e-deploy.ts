// Disposable end-to-end check for the standalone keeper: a throwaway BlindFightV6 + SecretLeague pair with a short day.
// Never touches the production V6 or league. Prints addresses only.
//   E2E_DAY=120 E2E_GRACE=30 npx hardhat run scripts/keeper-e2e-deploy.ts --network sepolia
import { ethers } from "hardhat";

async function main() {
  const day = Number(process.env.E2E_DAY ?? 120);
  const grace = Number(process.env.E2E_GRACE ?? 30);
  const v6 = await (await ethers.getContractFactory("BlindFightV6")).deploy();
  await v6.waitForDeployment();
  const league = await (await ethers.getContractFactory("SecretLeague")).deploy(await v6.getAddress(), day, grace);
  await league.waitForDeployment();
  await (await v6.setLeague(await league.getAddress())).wait();
  const rc = await (await league.startSeason()).wait();
  console.log(`e2e v6=${await v6.getAddress()} league=${await league.getAddress()} day=${day} grace=${grace} start tx=${rc?.hash} seasonStart=${await league.seasonStart()}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
