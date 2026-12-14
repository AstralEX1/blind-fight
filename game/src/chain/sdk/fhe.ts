// D5 source: contracts/client/fhe.ts. Sync changes from the contract workspace.
// Framework-agnostic FHE client (viem + @zama-fhe/sdk alpha). Ported from spike/web (see
// context/10-build/spike-report.md, sections 8 and 9). No React, no DOM globals required
// except when running in a browser (worker offload).
import type { Hex, PublicClient, TransactionReceipt, WalletClient } from "viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import { createConfig } from "@zama-fhe/sdk/viem";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";

/** Public Sepolia RPC. It is load-balanced and returns stale state; use a keyed RPC in production. */
export const DEFAULT_SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

export interface FhevmClient {
  sdk: ZamaSDK;
  publicClient: PublicClient;
  walletClient?: WalletClient;
}

export interface InitFheOptions {
  publicClient: PublicClient;
  /** Needed for user decrypt (EIP-712 permit signature). Optional for encrypt/public decrypt. */
  walletClient?: WalletClient;
  rpcUrl?: string;
  /**
   * URL of the encrypt worker file. Under Vite dev the SDK's built-in worker spawn breaks and the
   * ZK proof falls back to the main thread (UI freeze ~5 s). Copy
   * `node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js` to `public/` (`npm run copy-worker`)
   * and pass "/encrypt.worker.js". Pass `false` to force the main-thread fallback.
   * Serve the page with COOP: same-origin and COEP: credentialless (2x faster encrypt).
   */
  offloadWorker?: string | false;
  /** Pre-fetched key and CRS bytes (FheEncryptionKeyBytes). The SDK verifies them against KMSGeneration. */
  fheEncryptionKey?: unknown;
}

export function initFhe(opts: InitFheOptions): FhevmClient {
  const rpc = opts.rpcUrl ?? DEFAULT_SEPOLIA_RPC;
  const chain = { ...sepoliaFhe, network: rpc };
  const workerOpt = opts.offloadWorker === false ? { offloadEncrypt: false } : { offloadWorker: opts.offloadWorker };
  const keyOpt = opts.fheEncryptionKey ? { fheEncryptionKey: opts.fheEncryptionKey } : {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const config = (createConfig as any)({
    chains: [chain],
    publicClient: opts.publicClient,
    walletClient: opts.walletClient,
    relayers: { [chain.id]: web({ ...workerOpt, ...keyOpt } as never) },
  });
  return { sdk: new ZamaSDK(config), publicClient: opts.publicClient, walletClient: opts.walletClient };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retry helper. Used for coprocessor lag (0-18 s after an FHE tx) and stale RPC reads. */
export async function withRetry<T>(fn: () => Promise<T>, opts: { timeoutMs?: number; intervalMs?: number } = {}) {
  const { timeoutMs = 120_000, intervalMs = 1_500 } = opts;
  const t0 = Date.now();
  let attempts = 0;
  for (;;) {
    attempts++;
    try {
      return { value: await fn(), attempts, ms: Date.now() - t0 };
    } catch (e) {
      if (Date.now() - t0 > timeoutMs) throw e;
      await sleep(intervalMs);
    }
  }
}

export interface EncryptedBuild {
  /** One bytes32 handle per card slot, in order. */
  handles: Hex[];
  inputProof: Hex;
}

/** Encrypt N card slots (euint8) in one input proof for `contractAddress` and `userAddress`. */
export async function encryptBuild(
  c: FhevmClient,
  contractAddress: Hex,
  userAddress: Hex,
  cards: readonly number[],
): Promise<EncryptedBuild> {
  const enc = await c.sdk.encrypt({
    values: cards.map((v) => ({ value: BigInt(v), type: "euint8" as const })),
    contractAddress,
    userAddress,
  });
  return { handles: enc.encryptedValues as unknown as Hex[], inputProof: enc.inputProof as unknown as Hex };
}

/**
 * User-decrypt handles the caller is allowed to read. Retries because the coprocessor can lag
 * 0-18 s behind a confirmed tx. Returns clear values keyed by handle.
 */
export async function userDecrypt(
  c: FhevmClient,
  contractAddress: Hex,
  handles: readonly Hex[],
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<{ values: Record<string, bigint>; attempts: number; ms: number }> {
  const r = await withRetry(
    () => c.sdk.decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress }))),
    opts,
  );
  const values: Record<string, bigint> = {};
  for (const h of handles) values[h] = BigInt((r.value as Record<string, unknown>)[h] as bigint | number | string);
  return { values, attempts: r.attempts, ms: r.ms };
}

/** Public-decrypt handles that the contract made publicly decryptable. */
export async function publicDecrypt(
  c: FhevmClient,
  handles: readonly Hex[],
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<{ clearValues: Record<string, bigint>; decryptionProof: Hex; attempts: number; ms: number }> {
  const r = await withRetry(() => c.sdk.decryption.decryptPublicValues([...handles]), opts);
  const res = r.value as { clearValues: Record<string, unknown>; decryptionProof: Hex };
  const clearValues: Record<string, bigint> = {};
  for (const h of handles) clearValues[h] = BigInt(res.clearValues[h] as bigint | number | string);
  return { clearValues, decryptionProof: res.decryptionProof, attempts: r.attempts, ms: r.ms };
}

/**
 * Read a contract view pinned to a receipt's block, with retry. Needed on load-balanced public
 * RPCs that return stale state right after a receipt (spike gotcha 8). Prefer reading ids from
 * the receipt's event logs.
 */
export async function readAtReceipt<T = unknown>(
  publicClient: PublicClient,
  receipt: TransactionReceipt,
  params: { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; account?: Hex },
): Promise<T> {
  const r = await withRetry(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (publicClient as any).readContract({ ...params, blockNumber: receipt.blockNumber }),
    { timeoutMs: 22_000, intervalMs: 2_000 },
  );
  return r.value as T;
}
