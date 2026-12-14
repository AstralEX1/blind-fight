// BlindFight v6 = D5 + the SecretLeague settle hook. Deployed under the hardhat-deploy name "BlindFightV6" so it
// never overwrites deployments/<network>/BlindFight.json (D5 history, game/vite.config.ts __D5_DEPLOYMENT__).
//   npx hardhat deploy --network sepolia --tags BlindFightV6
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const d = await hre.deployments.deploy("BlindFightV6", { contract: "BlindFightV6", from: deployer, log: true });
  console.log(`BlindFightV6: ${d.address} tx=${d.transactionHash} gas=${d.receipt?.gasUsed ?? "reused"}`);
};
export default func;
func.id = "deploy_blindFightV6";
func.tags = ["BlindFightV6"];
