// Move a little Sepolia ETH from the deployer to player B and to a browser burner.
// Usage: node fund.mjs [browserBurnerAddress] [amountEth=0.01]
import { parseEther, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadEnv, clients } from "./lib.mjs";

const env = loadEnv();
const A = clients(env.DEPLOYER_PRIVATE_KEY, env.SEPOLIA_RPC_URL);
const amount = parseEther(process.argv[3] ?? "0.01");
const targets = [privateKeyToAccount(env.PLAYER_B_PRIVATE_KEY).address];
if (process.argv[2]) targets.push(process.argv[2]);
for (const to of targets) {
  const hash = await A.walletClient.sendTransaction({ to, value: amount });
  await A.publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${to} +${formatEther(amount)} ETH tx=${hash}`);
}
console.log("deployer left:", formatEther(await A.publicClient.getBalance({ address: A.account.address })));
process.exit(0);
