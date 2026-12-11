// Operator top-up using the configured Hardhat signer. Do not use this signer for the public sponsor service.
// Usage: TO=0x... NEED_WEI=123 npx hardhat run scripts/funder.ts --network sepolia
// NEED_WEI is the shortfall, not the target balance.
import { ethers } from "hardhat";

const MIN = ethers.parseEther("0.001");
const CAP = ethers.parseEther("0.01");

async function main() {
  const to = process.env.TO ?? "";
  const need = process.env.NEED_WEI ?? "0";
  if (!ethers.isAddress(to)) throw new Error("TO must be an address");
  if (!/^\d+$/.test(need)) throw new Error("NEED_WEI must be a nonnegative shortfall in wei");
  const shortfall = BigInt(need);
  const have = await ethers.provider.getBalance(to);
  const target = have + shortfall;
  if (have >= target) {
    console.log(JSON.stringify({ skipped: true, balance: have.toString() }));
    return;
  }
  let amount = (shortfall * 3n + 1n) / 2n;
  if (amount < MIN) amount = MIN;
  if (amount > CAP) amount = CAP;
  const [sponsor] = await ethers.getSigners();
  const tx = await sponsor.sendTransaction({ to, value: amount });
  const rc = await tx.wait();
  console.log(JSON.stringify({ hash: tx.hash, block: rc?.blockNumber, amountWei: amount.toString() }));
}

main().then(() => process.exit(0), (error: unknown) => {
  // Provider errors may include sensitive request details.
  if (error instanceof Error && (error.message === "TO must be an address" ||
      error.message === "NEED_WEI must be a nonnegative shortfall in wei")) {
    console.error(error.message);
  } else {
    console.error("Operator top-up failed");
  }
  process.exit(1);
});
