// Start the Secret League season (owner only, once). Run ONLY on Alex's explicit signal.
//   SECRET_LEAGUE_ADDRESS=0x... CONFIRM_START=0x... npx hardhat run scripts/league-start.ts --network sepolia
// CONFIRM_START must repeat the league address, so a stray run cannot start the wrong league.
import { ethers } from "hardhat";

async function main() {
  const addr = process.env.SECRET_LEAGUE_ADDRESS ?? "";
  if (!ethers.isAddress(addr)) throw new Error("Set SECRET_LEAGUE_ADDRESS");
  if ((process.env.CONFIRM_START ?? "").toLowerCase() !== addr.toLowerCase()) {
    throw new Error("Refusing to start: set CONFIRM_START to the same league address");
  }
  const [signer] = await ethers.getSigners();
  const league = await ethers.getContractAt("SecretLeague", addr, signer);
  if ((await league.owner()).toLowerCase() !== (await signer.getAddress()).toLowerCase()) throw new Error("Signer is not the league owner");
  if ((await league.seasonStart()) !== 0n) throw new Error(`Already started at ${await league.seasonStart()}`);
  const game = await ethers.getContractAt("BlindFightV6", await league.GAME());
  // startSeason also enforces this pairing on chain (GameNotLinked); fail early with a clear message.
  if ((await game.league()).toLowerCase() !== addr.toLowerCase()) throw new Error("BlindFightV6.league points elsewhere: run deploy-league (setLeague) first");
  const rc = await (await league.startSeason()).wait();
  const start = await league.seasonStart();
  console.log(`startSeason: tx=${rc?.hash} block=${rc?.blockNumber} seasonStart=${start} (${new Date(Number(start) * 1000).toISOString()}) DAY=${await league.DAY()} GRACE=${await league.GRACE()}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
