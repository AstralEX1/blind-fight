// Sepolia latency + gas bench for SpikeHidden (spike-only).
// Usage: node bench.mjs <SpikeHiddenAddress> [samples=5]
// Writes results to ../bench-results.json (appends per sample so partial runs survive).
import fs from "node:fs";
import path from "node:path";
import { formatEther, parseEventLogs } from "viem";
import { loadEnv, clients, makeSdk, now, stats, SPIKE } from "./lib.mjs";

const ADDR = process.argv[2];
const N = Number(process.argv[3] ?? 5);
if (!ADDR) throw new Error("usage: node bench.mjs <address> [samples]");
const env = loadEnv();
const RPC = env.SEPOLIA_RPC_URL;
const abi = JSON.parse(fs.readFileSync(path.join(SPIKE, "artifacts/contracts/SpikeHidden.sol/SpikeHidden.json"), "utf8")).abi;

const A = clients(env.DEPLOYER_PRIVATE_KEY, RPC);
const B = clients(env.PLAYER_B_PRIVATE_KEY, RPC);
const sdkA = makeSdk(A, RPC);
const sdkB = makeSdk(B, RPC);
const pc = A.publicClient;
const OUT = path.join(SPIKE, "bench-results.json");
const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { samples: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(results, null, 2));

// publicnode is load-balanced: a node behind the previous receipt can fail gas
// estimation. Retry the estimate (not counted in confirm time), then send with a fixed gas.
let lastRc;
async function send(who, functionName, args = []) {
  let gas, tries = 0;
  for (;;) {
    try {
      gas = await pc.estimateContractGas({ address: ADDR, abi, functionName, args, account: who.account });
      break;
    } catch (e) {
      if (++tries > 10) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const t0 = now();
  const hash = await who.walletClient.writeContract({ address: ADDR, abi, functionName, args, gas: (gas * 13n) / 10n });
  const rc = await pc.waitForTransactionReceipt({ hash, pollingInterval: 1000 });
  const ms = now() - t0;
  if (rc.status !== "success") throw new Error(`${functionName} reverted ${hash}`);
  lastRc = rc;
  console.log(`  tx ${functionName}: ${ms.toFixed(0)} ms gas=${rc.gasUsed} estTries=${tries} ${hash}`);
  return { fn: functionName, hash, gas: Number(rc.gasUsed), confirmMs: Math.round(ms), block: Number(rc.blockNumber) };
}

// Retry while the relayer/coprocessor has not caught up with the latest tx.
async function withRetry(label, fn, maxMs = 120000) {
  const t0 = now();
  let attempts = 0;
  let lastErr;
  while (now() - t0 < maxMs) {
    attempts++;
    try {
      const v = await fn();
      return { v, ms: Math.round(now() - t0), attempts };
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`${label} timed out after ${attempts} attempts: ${lastErr?.message ?? lastErr}`);
}

// Pin reads to the block of the last receipt; retry while a lagging node lacks it.
const read = async (fn, args, account) => {
  for (let k = 0; ; k++) {
    try {
      return await pc.readContract({ address: ADDR, abi, functionName: fn, args, account, blockNumber: lastRc?.blockNumber });
    } catch (e) {
      if (k > 10) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
};

for (const [n, c] of [["A", A], ["B", B]]) {
  console.log(`player ${n} ${c.account.address} balance ${formatEther(await pc.getBalance({ address: c.account.address }))} ETH`);
}

for (let i = 0; i < N; i++) {
  console.log(`sample ${i + 1}/${N}`);
  const s = { i: i + 1, txs: [], t: {} };
  const created = await send(A, "createSession");
  s.txs.push(created);
  const ev = parseEventLogs({ abi, logs: lastRc.logs, eventName: "SessionCreated" });
  const id = ev[0].args.id;
  s.session = Number(id);

  const va = 10 + ((i * 37) % 200), vb = 5 + ((i * 53) % 200);
  for (const [who, sdk, v, label] of [[A, sdkA, va, "A"], [B, sdkB, vb, "B"]]) {
    const t0 = now();
    const enc = await sdk.encrypt({ values: [{ value: BigInt(v), type: "euint8" }], contractAddress: ADDR, userAddress: who.account.address });
    s.t[`encrypt${label}`] = Math.round(now() - t0);
    console.log(`  encrypt ${label}: ${s.t[`encrypt${label}`]} ms`);
    s.txs.push(await send(who, "submit", [id, enc.encryptedValues[0], enc.inputProof]));
  }
  s.txs.push(await send(A, "resolve", [id]));

  const h = await read("handles", [id]);
  const [valueA, , aGreater, maxValue, randA, randB] = h;

  // user decrypt (A: own input + flag + rand, one request); B: own rand
  const ud = await withRetry("userDecrypt A", () =>
    sdkA.decryption.decryptValues([
      { encryptedValue: valueA, contractAddress: ADDR },
      { encryptedValue: aGreater, contractAddress: ADDR },
      { encryptedValue: randA, contractAddress: ADDR },
    ]),
  );
  s.t.userDecryptA = ud.ms;
  s.t.userDecryptA_attempts = ud.attempts;
  if (BigInt(ud.v[valueA]) !== BigInt(va)) throw new Error(`valueA mismatch ${ud.v[valueA]} != ${va}`);
  const expectGt = va > vb;
  if (Boolean(ud.v[aGreater]) !== expectGt) throw new Error(`aGreater mismatch`);
  console.log(`  userDecrypt A (3 handles): ${ud.ms} ms attempts=${ud.attempts} valueA=${ud.v[valueA]} aGt=${ud.v[aGreater]} randA=${ud.v[randA]}`);
  const udb = await withRetry("userDecrypt B", () => sdkB.decryption.decryptValues([{ encryptedValue: randB, contractAddress: ADDR }]));
  s.t.userDecryptB = udb.ms;
  s.t.userDecryptB_attempts = udb.attempts;
  console.log(`  userDecrypt B (randB): ${udb.ms} ms attempts=${udb.attempts} randB=${udb.v[randB]}`);
  if (BigInt(udb.v[randB]) >= 16n) throw new Error("randB out of bound");

  // negative check once: B must NOT decrypt A's input
  if (i === 0) {
    try {
      await sdkB.decryption.decryptValues([{ encryptedValue: valueA, contractAddress: ADDR }]);
      s.aclNegative = "UNEXPECTED: B decrypted A's value";
    } catch (e) {
      s.aclNegative = `refused as expected: ${(e?.message ?? String(e)).slice(0, 160)}`;
    }
    console.log(`  ACL negative: ${s.aclNegative}`);
  }

  // public decrypt
  s.txs.push(await send(A, "revealMax", [id]));
  const pd = await withRetry("publicDecrypt", () => sdkA.decryption.decryptPublicValues([maxValue]));
  s.t.publicDecrypt = pd.ms;
  s.t.publicDecrypt_attempts = pd.attempts;
  const clear = BigInt(pd.v.clearValues[maxValue]);
  console.log(`  publicDecrypt: ${pd.ms} ms attempts=${pd.attempts} max=${clear}`);
  if (clear !== BigInt(Math.max(va, vb))) throw new Error("max mismatch");
  s.txs.push(await send(B, "finalizeMax", [id, Number(clear), pd.v.decryptionProof]));
  const st = await read("status", [id]);
  if (!st[2] || BigInt(st[3]) !== clear) throw new Error("finalize not recorded");

  // single-op gas benches
  s.txs.push(await send(A, "benchGt", [id]));
  s.txs.push(await send(A, "benchSelect", [id]));
  s.txs.push(await send(A, "benchAdd", [id]));
  s.txs.push(await send(A, "benchRand"));

  s.roundMs = s.txs.reduce((a, t) => a + t.confirmMs, 0) + Object.entries(s.t).filter(([k]) => !k.includes("attempts")).reduce((a, [, v]) => a + v, 0);
  results.samples.push(s);
  save();
}

// summary
const S = results.samples;
const col = (f) => S.map(f).filter((x) => x !== undefined);
const summary = {
  encrypt: stats(col((s) => s.t.encryptA).concat(col((s) => s.t.encryptB))),
  userDecryptA_3handles: stats(col((s) => s.t.userDecryptA)),
  userDecryptB_1handle: stats(col((s) => s.t.userDecryptB)),
  publicDecrypt: stats(col((s) => s.t.publicDecrypt)),
};
for (const fn of ["createSession", "submit", "resolve", "revealMax", "finalizeMax", "benchGt", "benchSelect", "benchAdd", "benchRand"]) {
  const txs = S.flatMap((s) => s.txs.filter((t) => t.fn === fn));
  summary[`tx_${fn}_confirmMs`] = stats(txs.map((t) => t.confirmMs));
  summary[`tx_${fn}_gas`] = stats(txs.map((t) => t.gas));
}
results.summary = summary;
save();
console.log(JSON.stringify(summary, null, 1));
process.exit(0);
