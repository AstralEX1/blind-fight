import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const d = await hre.deployments.deploy("SealedBuildRegistry", { from: deployer, log: true });
  console.log(`SealedBuildRegistry: ${d.address} tx=${d.transactionHash} gas=${d.receipt?.gasUsed}`);
};
export default func;
func.id = "deploy_sealedBuildRegistry";
func.tags = ["SealedBuildRegistry"];
