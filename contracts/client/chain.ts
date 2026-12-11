// Real ChainPort: viem (burner account, Sepolia) + @zama-fhe/sdk through the helpers of fhe.ts.
// Kept apart from sdk.ts so the SDK logic and its tests never load the browser FHE stack.
import { createPublicClient, createWalletClient, http, parseEventLogs } from "viem";
import type { Abi, Hex, PublicClient, WalletClient } from "viem";
import { sepolia } from "viem/chains";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";
import { loadBurner } from "./burner";
import type { KeyStore } from "./burner";
import { DEFAULT_SEPOLIA_RPC, encryptBuild, initFhe } from "./fhe";
import { BlindFightClient } from "./sdk";
import type { ChainPort, ClientOptions, TxReceipt } from "./sdk";

export interface RealChainOptions {
  /** Deployed BlindFight address (deployments/sepolia/BlindFight.json). */
  contract: Hex;
  /** Contract ABI (artifacts/contracts/BlindFight.sol/BlindFight.json -> abi). */
  abi: Abi;
  rpcUrl?: string;
  /** Defaults to localStorage, falling back to memory. */
  storage?: KeyStore;
  /** See InitFheOptions.offloadWorker. */
  offloadWorker?: string | false;
}

const ACL_ABI = [
  { type: "function", name: "persistAllowed", stateMutability: "view", inputs: [{ name: "handle", type: "bytes32" }, { name: "account", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isAllowedForDecryption", stateMutability: "view", inputs: [{ name: "handle", type: "bytes32" }], outputs: [{ type: "bool" }] },
] as const;

export function createRealChain(opts: RealChainOptions): ChainPort {
  const rpc = opts.rpcUrl ?? DEFAULT_SEPOLIA_RPC;
  const { account } = loadBurner(opts.storage);
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc) }) as PublicClient;
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpc) }) as WalletClient;
  const fhe = initFhe({ publicClient, walletClient, rpcUrl: rpc, offloadWorker: opts.offloadWorker });
  const address = account.address;

  return {
    address,
    balance: () => publicClient.getBalance({ address }),
    async encrypt8(values) {
      const e = await encryptBuild(fhe, opts.contract, address, values);
      return { handles: e.handles, proof: e.inputProof };
    },
    send: (fn, args) =>
      walletClient.writeContract({ address: opts.contract, abi: opts.abi, functionName: fn, args: args as unknown[], account, chain: sepolia } as never),
    async waitReceipt(hash): Promise<TxReceipt> {
      const rc = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (rc.status !== "success") throw new Error(`tx reverted: ${hash}`);
      const logs = parseEventLogs({ abi: opts.abi, logs: rc.logs });
      const events = logs.map((l) => ({ name: String((l as { eventName?: string }).eventName), args: ((l as { args?: unknown }).args ?? {}) as Record<string, unknown> }));
      return { hash, blockNumber: Number(rc.blockNumber), events };
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readAt: (block, fn, args) => (publicClient as any).readContract({ address: opts.contract, abi: opts.abi, functionName: fn, args, blockNumber: BigInt(block) }),
    async userDecrypt(handles) {
      const r = (await fhe.sdk.decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress: opts.contract })))) as Record<string, unknown>;
      const out: Record<string, bigint> = {};
      for (const h of handles) out[h] = BigInt(r[h] as bigint | number | string);
      return out;
    },
    async publicDecrypt(handles) {
      const r = (await fhe.sdk.decryption.decryptPublicValues([...handles])) as { clearValues: Record<string, unknown>; decryptionProof: Hex };
      const clearValues: Record<string, bigint> = {};
      for (const h of handles) clearValues[h] = BigInt(r.clearValues[h] as bigint | number | string);
      return { clearValues, proof: r.decryptionProof };
    },
    async aclStatus(handle, addresses) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pc = publicClient as any;
      const acl = sepoliaFhe.aclContractAddress as Hex;
      const publicDecryptable = (await pc.readContract({ address: acl, abi: ACL_ABI, functionName: "isAllowedForDecryption", args: [handle] })) as boolean;
      const allowed: Record<string, boolean> = {};
      for (const a of addresses) allowed[a] = (await pc.readContract({ address: acl, abi: ACL_ABI, functionName: "persistAllowed", args: [handle, a] })) as boolean;
      return { publicDecryptable, allowed };
    },
  };
}

/** Browser entry: burner session + real chain + client. Call `.prewarm()` and `.createMatch()` on page load. */
export function createBlindFightClient(opts: RealChainOptions, clientOpts?: ClientOptions): BlindFightClient {
  return new BlindFightClient(createRealChain(opts), clientOpts);
}
