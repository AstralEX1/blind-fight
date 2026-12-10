// Split encrypt latency into local proof work vs relayer HTTP time (Node, no funds needed).
import { loadEnv, clients, makeSdk, now } from "./lib.mjs";

const reqs = [];
const origFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  const t0 = now();
  const r = await origFetch(input, init);
  reqs.push({ url: url.replace(/^https:\/\/[^/]+/, "").slice(0, 60), method: init?.method ?? "GET", status: r.status, ms: Math.round(now() - t0) });
  return r;
};
const env = loadEnv();
const c = clients(env.DEPLOYER_PRIVATE_KEY, env.SEPOLIA_RPC_URL);
const sdk = makeSdk(c, env.SEPOLIA_RPC_URL);
for (let i = 0; i < 4; i++) {
  reqs.length = 0;
  const t0 = now();
  await sdk.encrypt({ values: [{ value: 7n, type: "euint8" }], contractAddress: "0x000000000000000000000000000000000000dEaD", userAddress: c.account.address });
  const total = Math.round(now() - t0);
  const relayer = reqs.filter((r) => !/s3|amazonaws/.test(r.url));
  const http = reqs.reduce((a, r) => a + r.ms, 0);
  console.log(`#${i + 1} total=${total} ms, http=${http} ms (${reqs.length} req), local≈${total - http} ms`);
  for (const r of reqs) console.log(`   ${r.method} ${r.url} ${r.status} ${r.ms} ms`);
}
process.exit(0);
