// Minimal browser page for the spike: connect, encrypt, send tx, user-decrypt own value.
import { createPublicClient, createWalletClient, custom, http, parseEventLogs } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import { createConfig } from "@zama-fhe/sdk/viem";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";
import abi from "./abi.json";

const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const $ = (id) => document.getElementById(id);
const log = (...a) => {
  const line = a.join(" ");
  console.log(line);
  $("log").textContent += line + "\n";
};
const q = new URLSearchParams(location.search);
$("addr").value = q.get("addr") ?? localStorage.getItem("spike.addr") ?? "";

const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
let walletClient, account, sdk;
window.__spike = { results: [] };

// Vite dev pre-bundling breaks the SDK's built-in worker spawn, so serve the worker
// file from public/ (copied from @zama-fhe/sdk/dist/esm/encrypt.worker.js).
// ?inline=1 keeps the old (main-thread fallback) behaviour for comparison.
const workerOpt = q.get("inline") ? { offloadEncrypt: false } : { offloadWorker: "/encrypt.worker.js" };

function initSdk() {
  const chain = { ...sepoliaFhe, network: RPC };
  const config = createConfig({ chains: [chain], publicClient, walletClient, relayers: { [chain.id]: web(workerOpt) } });
  sdk = new ZamaSDK(config);
  log("account", account);
}

$("connect").onclick = async () => {
  const [a] = await window.ethereum.request({ method: "eth_requestAccounts" });
  await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
  account = a;
  walletClient = createWalletClient({ account: a, chain: sepolia, transport: custom(window.ethereum) });
  initSdk();
};

// Dev-only burner: a throwaway key kept in this browser's localStorage. Never use for real funds.
$("burner").onclick = () => {
  let pk = localStorage.getItem("spike.burner");
  if (!pk) {
    pk = generatePrivateKey();
    localStorage.setItem("spike.burner", pk);
  }
  const acc = privateKeyToAccount(pk);
  account = acc.address;
  walletClient = createWalletClient({ account: acc, chain: sepolia, transport: http(RPC) });
  initSdk();
};

const t = () => performance.now();
async function sendTx(functionName, args) {
  const t0 = t();
  const hash = await walletClient.writeContract({ address: $("addr").value, abi, functionName, args, account: walletClient.account });
  const rc = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 1000 });
  if (rc.status !== "success") throw new Error(`${functionName} reverted ${hash}`);
  return { hash, ms: Math.round(t() - t0), gas: Number(rc.gasUsed), rc };
}

// publicnode is load-balanced; pin reads to the receipt block and retry while a node lags.
async function readAt(rc, functionName, args = []) {
  for (let k = 0; ; k++) {
    try {
      return await publicClient.readContract({ address: $("addr").value, abi, functionName, args, account, blockNumber: rc.blockNumber });
    } catch (e) {
      if (k > 10) throw e;
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
}

async function runOnce() {
  const addr = $("addr").value;
  localStorage.setItem("spike.addr", addr);
  const v = Number($("val").value);
  const r = {};
  const c = await sendTx("createSession", []);
  const id = parseEventLogs({ abi, logs: c.rc.logs, eventName: "SessionCreated" })[0].args.id;
  log(`session ${id} created in ${c.ms} ms (${c.hash})`);

  let t0 = t();
  const enc = await sdk.encrypt({ values: [{ value: BigInt(v), type: "euint8" }], contractAddress: addr, userAddress: account });
  r.encryptMs = Math.round(t() - t0);
  log(`encrypt: ${r.encryptMs} ms`);

  const s = await sendTx("submit", [id, enc.encryptedValues[0], enc.inputProof]);
  r.submitMs = s.ms;
  r.submitGas = s.gas;
  r.submitHash = s.hash;
  log(`submit tx: ${s.ms} ms gas=${s.gas} ${s.hash}`);

  const handle = await readAt(s.rc, "myValue", [id]);
  t0 = t();
  let attempts = 0, clear;
  for (;;) {
    attempts++;
    try {
      const out = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: addr }]);
      clear = out[handle];
      break;
    } catch (e) {
      if (t() - t0 > 120000) throw e;
      await new Promise((res) => setTimeout(res, 1500));
    }
  }
  r.userDecryptMs = Math.round(t() - t0);
  r.userDecryptAttempts = attempts;
  log(`user decrypt: ${r.userDecryptMs} ms attempts=${attempts} → ${clear} (expected ${v}) ${BigInt(clear) === BigInt(v) ? "OK" : "MISMATCH"}`);
  window.__spike.results.push(r);
  return r;
}

// Encrypt-only timing (no tx, no funds): proves WASM + relayer input proof in the browser.
window.__spike.encryptOnly = async (n = 5) => {
  const addr = $("addr").value || "0x000000000000000000000000000000000000dEaD";
  const out = [];
  for (let i = 0; i < n; i++) {
    const t0 = t();
    await sdk.encrypt({ values: [{ value: BigInt(i + 1), type: "euint8" }], contractAddress: addr, userAddress: account });
    out.push(Math.round(t() - t0));
    log(`encrypt-only #${i + 1}: ${out[i]} ms`);
  }
  return out;
};

$("run").onclick = () => runOnce().catch((e) => log("ERROR", e?.message ?? e));
$("loop").onclick = async () => {
  try {
    for (let i = 0; i < 5; i++) {
      $("val").value = String(10 + i * 41);
      log(`--- sample ${i + 1}`);
      await runOnce();
    }
    log("DONE", JSON.stringify(window.__spike.results));
  } catch (e) {
    log("ERROR", e?.message ?? e);
  }
};
