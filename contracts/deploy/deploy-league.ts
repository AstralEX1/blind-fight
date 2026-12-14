// SecretLeague for BlindFightV6, then v6.setLeague(league). NEVER starts the season (scripts/league-start.ts does,
// only on Alex's explicit signal).
//   Live:      npx hardhat deploy --network sepolia --tags SecretLeague
//   Rehearsal: LEAGUE_DEPLOY_NAME=SecretLeagueRehearsal LEAGUE_DAY=300 LEAGUE_GRACE=300 npx hardhat deploy --network sepolia --tags SecretLeague
// LEAGUE_SET_HOOK=0 deploys without pointing v6 at the new league (startSeason then reverts GameNotLinked).
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const v6 = await hre.deployments.get("BlindFightV6");
  const name = process.env.LEAGUE_DEPLOY_NAME ?? "SecretLeague";
  const day = Number(process.env.LEAGUE_DAY ?? 86400);
  const grace = Number(process.env.LEAGUE_GRACE ?? 1800);
  if (!Number.isInteger(day) || day <= 0 || !Number.isInteger(grace) || grace < 0) throw new Error("bad LEAGUE_DAY / LEAGUE_GRACE");
  const d = await hre.deployments.deploy(name, {
    contract: "SecretLeague",
    from: deployer,
    args: [v6.address, day, grace],
    log: true,
  });
  console.log(`${name}: ${d.address} day=${day} grace=${grace} tx=${d.transactionHash} gas=${d.receipt?.gasUsed ?? "reused"}`);
  if (process.env.LEAGUE_SET_HOOK === "0") return;
  const signer = await hre.ethers.getSigner(deployer);
  const game = await hre.ethers.getContractAt("BlindFightV6", v6.address, signer);
  if ((await game.league()).toLowerCase() !== d.address.toLowerCase()) {
    const rc = await (await game.setLeague(d.address)).wait();
    console.log(`BlindFightV6.setLeague(${d.address}): tx=${rc?.hash} gas=${rc?.gasUsed}`);
  } else {
    console.log("BlindFightV6.league already points at this league");
  }
  const league = await hre.ethers.getContractAt("SecretLeague", d.address);
  if ((await league.seasonStart()) !== 0n) console.log("WARNING: season already started on this league");
};
export default func;
func.id = "deploy_secretLeague";
func.tags = ["SecretLeague"];
func.dependencies = ["BlindFightV6"];
