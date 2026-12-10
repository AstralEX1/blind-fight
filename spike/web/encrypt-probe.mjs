// Encrypt-only probe against the live Sepolia relayer (needs no funds, sends no tx).
import { loadEnv, clients, makeSdk, now, stats } from "./lib.mjs";

const env = loadEnv();
const c = clients(env.DEPLOYER_PRIVATE_KEY, env.SEPOLIA_RPC_URL);
const sdk = makeSdk(c, env.SEPOLIA_RPC_URL);
const target = process.argv[2] ?? "0x000000000000000000000000000000000000dEaD";
const N = Number(process.argv[3] ?? 5);
const t = [];
for (let i = 0; i < N; i++) {
  const t0 = now();
  const r = await sdk.encrypt({
    values: [{ value: BigInt(10 + i), type: "euint8" }],
    contractAddress: target,
    userAddress: c.account.address,
  });
  t.push(now() - t0);
  console.log(`encrypt #${i + 1}: ${(now() - t0).toFixed(0)} ms handle=${r.encryptedValues[0].slice(0, 18)}… proofBytes=${(r.inputProof.length - 2) / 2}`);
}
console.log("encrypt (node) ms:", JSON.stringify(stats(t)), "first call includes key fetch:", t[0].toFixed(0));
process.exit(0);
