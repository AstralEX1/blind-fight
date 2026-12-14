// Fund the keeper burner from the deployer (Sepolia test ETH). Key comes from the environment; never printed.
//   KEEPER_ADDRESS=0x.. FUND_ETH=0.05 node fund-keeper.mjs
import { JsonRpcProvider, Wallet, formatEther, parseEther } from "ethers";
const p = new JsonRpcProvider(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com");
const w = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, p);
const to = process.env.KEEPER_ADDRESS;
console.log("deployer", w.address, "balance", formatEther(await p.getBalance(w.address)));
const fee = await p.getFeeData();
console.log("gasPrice gwei", Number(fee.gasPrice) / 1e9);
const tx = await w.sendTransaction({ to, value: parseEther(process.env.FUND_ETH || "0.05") });
const rc = await tx.wait();
console.log("fund tx", rc.hash, "block", rc.blockNumber, "keeper balance", formatEther(await p.getBalance(to)));
process.exit(0);
