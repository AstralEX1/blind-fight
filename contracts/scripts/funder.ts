// Sponsor top-up (review S2): sends Sepolia ETH from the deployer account to a burner.
// Usage: TO=0x... NEED_WEI=123 npx hardhat run scripts/funder.ts --network sepolia
// Sends max(3 x NEED_WEI, 0.001 ETH), capped at 0.01 ETH, and only when the burner is below NEED_WEI.
// The key comes from the Hardhat config (environment); this script never prints it.
import { ethers } from "hardhat";

const MIN = ethers.parseEther("0.001");
const CAP = ethers.parseEther("0.01");

async function main() {
  const to = process.env.TO ?? "";
  const need = BigInt(process.env.NEED_WEI ?? "0");
  if (!ethers.isAddress(to)) throw new Error("TO must be an address");
  const [sponsor] = await ethers.getSigners();
  const have = await ethers.provider.getBalance(to);
  if (have >= need && need > 0n) {
    console.log(JSON.stringify({ skipped: true, balance: have.toString() }));
    return;
  }
  let amount = need * 3n;
  if (amount < MIN) amount = MIN;
  if (amount > CAP) amount = CAP;
  const tx = await sponsor.sendTransaction({ to, value: amount });
  const rc = await tx.wait();
  console.log(JSON.stringify({ hash: tx.hash, block: rc?.blockNumber, amountWei: amount.toString() }));
}

main().catch((e) => {
  console.error(String(e).slice(0, 300));
  process.exit(1);
});
