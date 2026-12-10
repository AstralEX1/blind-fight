// Shared Node helpers for the Sepolia spike (spike-only; not product code).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SPIKE = path.resolve(here, "..");

export function loadEnv() {
  const p = path.join(SPIKE, ".env");
  const out = {};
  for (const line of fs.readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

export function clients(pk, rpc) {
  const account = privateKeyToAccount(pk);
  const transport = http(rpc, { retryCount: 5, retryDelay: 800 });
  const publicClient = createPublicClient({ chain: sepolia, transport });
  const walletClient = createWalletClient({ account, chain: sepolia, transport });
  return { account, publicClient, walletClient };
}

export function makeSdk({ publicClient, walletClient }, rpc) {
  const chain = { ...sepoliaFhe, network: rpc };
  const config = createConfig({
    chains: [chain],
    publicClient,
    walletClient,
    relayers: { [chain.id]: node() },
  });
  return new ZamaSDK(config);
}

export const now = () => performance.now();
export function stats(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { n: s.length, median: +med.toFixed(0), max: +s[s.length - 1].toFixed(0), min: +s[0].toFixed(0) };
}
