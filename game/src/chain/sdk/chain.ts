// D5 source: contracts/client/chain.ts. Sync changes from the contract workspace.
// Real ChainPort: viem (burner account, Sepolia) + @zama-fhe/sdk through the helpers of fhe.ts.
// Kept apart from sdk.ts so the SDK logic and its tests never load the browser FHE stack.
import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseEventLogs, TransactionNotFoundError, TransactionReceiptNotFoundError } from "viem";
import type { Abi, Hex, PublicClient, TransactionReceipt, WalletClient } from "viem";
import { sepolia } from "viem/chains";
import { sepolia as sepoliaFhe } from "@zama-fhe/sdk/chains";
import { browserStore, loadBurner } from "./burner";
import type { KeyStore } from "./burner";
import { DEFAULT_SEPOLIA_RPC, encryptBuild, initFhe } from "./fhe";
import type { FhevmClient } from "./fhe";
import { RULESET_VERSION, reportDomain, reportTypes } from "./blindfight";
import { NonRetryable } from "./queue";
import { gasWithHeadroom } from "./gas";
import { BlindFightClient, MinedRevert } from "./sdk";
import type { ChainPort, ClientOptions, TxReceipt } from "./sdk";

export interface RealChainOptions {
  /** Deployed BlindFight address (deployments/sepolia/BlindFight.json). */
  contract: Hex;
  /** Contract ABI (artifacts/contracts/BlindFight.sol/BlindFight.json -> abi). */
  abi: Abi;
  rpcUrl?: string;
  /** Browser sessions require localStorage, including after reload. */
  storage?: KeyStore;
  existingOnly?: boolean;
  /** See InitFheOptions.offloadWorker. */
  offloadWorker?: string | false;
  /**
   * Optional mirrored key bytes (src/chain/fhe-key.ts), requested on the first encryption only.
   * Used only for the Sepolia relayer it names. Undefined keeps the SDK's own key download.
   */
  fheKey?: () => Promise<{ metadata: { relayerUrl: string; chainId: number } } | undefined>;
}

const ACL_ABI = [
  { type: "function", name: "persistAllowed", stateMutability: "view", inputs: [{ name: "handle", type: "bytes32" }, { name: "account", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "isAllowedForDecryption", stateMutability: "view", inputs: [{ name: "handle", type: "bytes32" }], outputs: [{ type: "bool" }] },
] as const;

/** Read only decoded, match-indexed events of the configured deployment. */
export function pvpWriteReader(
  publicClient: Pick<PublicClient, "getLogs">,
  { contract, abi }: Pick<RealChainOptions, "contract" | "abi">,
): NonNullable<ChainPort["matchWrite"]> {
  return async (id, event, throughBlock, round) => {
    const ev = abi.find(x => x.type === "event" && x.name === event);
    if (ev?.type !== "event" || !ev.inputs.some(i => i.indexed && i.name === "id")) throw new NonRetryable("missing indexed D5 event");
    // Live steps normally appear in the first page. Small bounded pages also work
    // on public RPCs that restrict getLogs spans. Never fall back to an unbound scan.
    for (let end = throughBlock; end >= 1 && end > throughBlock - 100; end -= 10) {
      const logs = await publicClient.getLogs({
        address: contract, event: ev, args: { id }, strict: true,
        fromBlock: BigInt(Math.max(1, end - 9)), toBlock: BigInt(end),
      });
      for (const log of logs) {
        const args = log.args as { id?: bigint; round?: number };
        if (!log.removed && log.eventName === event && log.address.toLowerCase() === contract.toLowerCase() && args.id === id &&
            (round === undefined || Number(args.round) === round)) {
          return { hash: log.transactionHash, block: Number(log.blockNumber) };
        }
      }
    }
    return null;
  };
}

export async function assertD5Deployment(publicClient: PublicClient, contract: Hex): Promise<void> {
  await assertSepolia(publicClient);
  await assertRuleset(publicClient, contract);
}

async function assertSepolia(publicClient: PublicClient): Promise<void> {
  const chainId = await publicClient.getChainId();
  if (chainId !== sepolia.id) throw new NonRetryable(`expected Sepolia (${sepolia.id}), got chain ${chainId}`);
}

async function assertRuleset(publicClient: PublicClient, contract: Hex): Promise<void> {
  const version = await publicClient.readContract({
    address: contract,
    abi: [{ type: "function", name: "RULESET_VERSION", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] }],
    functionName: "RULESET_VERSION",
  });
  if (version !== RULESET_VERSION) throw new NonRetryable(`expected BlindFight ruleset ${RULESET_VERSION}, got ${version}`);
}

export function assertD5Abi(abi: Abi): void {
  const find = (name: string) => abi.find((item) => item.type === "function" && item.name === name);
  const matchesPads = (name: string, at: number) => {
    const fn = find(name);
    return fn?.type === "function" && fn.inputs[at]?.type === "bytes32[5]";
  };
  const seat = find("getSeat");
  const tuple = seat?.type === "function" ? seat.outputs[0] : undefined;
  const fields: readonly { name?: string; type: string }[] = tuple && "components" in tuple && Array.isArray(tuple.components) ? tuple.components : [];
  if (!matchesPads("createBotMatch", 0) || !matchesPads("createPvP", 1) || !matchesPads("joinPvP", 1)
    || !["firstVulnCard", "firstMissionCard", "vulnCard", "missionCard", "intrigueCard"].every((name) => fields.some((field) => field.name === name && field.type === "bytes32"))) {
    throw new NonRetryable("a regenerated BlindFight D5 ABI is required");
  }
}

/** A node may announce the head before its receipt index catches up. Check the exact
 * hash directly so that a delayed receipt never has to wait for another block.
 * The SDK owns replacement, retries and reconciliation. This loop only reads. */
export async function pollMinedReceipt<T extends Pick<TransactionReceipt, "transactionHash" | "blockNumber" | "status" | "gasUsed">>(
  hash: Hex,
  read: () => Promise<T>,
  outOfGas: (hash: Hex, gasUsed: bigint) => Promise<boolean>,
  timeoutMs: number,
  pollMs = 1000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const bounded = async <R>(request: () => Promise<R>): Promise<R> => {
    const left = deadline - Date.now();
    if (!(left > 0 && Number.isFinite(left))) throw new Error("receipt timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("receipt timeout")), left);
    });
    try {
      return await Promise.race([request(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
  for (;;) {
    let rc: T;
    try {
      rc = await bounded(read);
    } catch (e) {
      if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("receipt timeout");
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(left, pollMs)));
      // Timers can wake a fraction early. A full poll interval no longer fits.
      if (left <= pollMs) throw new Error("receipt timeout");
      continue;
    }
    const block = Number(rc.blockNumber);
    if (rc.transactionHash.toLowerCase() !== hash.toLowerCase() || !Number.isSafeInteger(block) || block <= 0) {
      throw new Error("receipt does not match the submitted transaction");
    }
    if (rc.status === "success") return rc;
    if (rc.status !== "reverted") throw new Error("invalid receipt status");
    const exhausted = await bounded(() => outOfGas(hash, rc.gasUsed)).catch(() => false);
    throw new MinedRevert(hash, block, exhausted);
  }
}

/** True when the SDK rejected provided key bytes (searches the wrapped error chain). */
function keyRejected(error: unknown): boolean {
  for (let e = error, depth = 0; e && depth < 6; e = (e as { cause?: unknown }).cause, depth++) {
    if (/FheEncryptionKeyVerification/.test(String((e as Error).name) + ' ' + String((e as Error).message))) return true;
  }
  return false;
}

// D5 and V6 bind different contracts, but the Web Lock belongs to the burner for this page's lifetime.
const pageWriters = new Map<Hex, Promise<boolean>>();
function pageWriter(address: Hex): Promise<boolean> {
  const existing = pageWriters.get(address);
  if (existing) return existing;
  const pending = acquireSessionLock(address).then(owned => {
    if (!owned) pageWriters.delete(address);
    return owned;
  });
  pageWriters.set(address, pending);
  return pending;
}

/** Price the exact limits used for signing. A fixed-gas child is a new nonce, not a replacement. */
export function transactionLimits(
  estimate: bigint,
  fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  opts?: Parameters<ChainPort["send"]>[2],
  budget?: { balance: bigint; parentCost: bigint },
) {
  const gas = opts?.gas ?? gasWithHeadroom(estimate, opts?.gasMultiplier ?? 1);
  const factor = opts?.replacement && opts.nonce !== undefined && opts.gas === undefined ? 2n : 1n;
  const maxFeePerGas = fees.maxFeePerGas * factor;
  if (opts?.gas !== undefined && (!budget || budget.balance < budget.parentCost + gas * maxFeePerGas)) {
    throw new Error("insufficient balance for both pending transactions");
  }
  return { gas, maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas * factor };
}

export function createRealChain(opts: RealChainOptions): ChainPort {
  assertD5Abi(opts.abi);
  if (!/^0x[0-9a-fA-F]{40}$/.test(opts.contract) || /^0x0{40}$/.test(opts.contract)) {
    throw new NonRetryable("an explicit D5 BlindFight deployment address is required");
  }
  const rpc = opts.rpcUrl ?? DEFAULT_SEPOLIA_RPC;
  const store = opts.storage ?? browserStore();
  const { account } = loadBurner(store, opts.existingOnly);
  const verifyAccount = () => {
    if (browserStore() !== store || loadBurner(store, true).account.address !== account.address) {
      throw new NonRetryable("Saved account changed");
    }
  };
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc) }) as PublicClient;
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpc) }) as WalletClient;
  const fhe = initFhe({ publicClient, walletClient, rpcUrl: rpc, offloadWorker: opts.offloadWorker });
  // Encryption client. Read-only checks (Check again, Resume) never ask for the key.
  let encClient: Promise<FhevmClient> | undefined;
  const encryptor = () => encClient ??= (async () => {
    const key = await opts.fheKey?.().catch(() => undefined);
    const ok = key?.metadata.relayerUrl === sepoliaFhe.relayerUrl && key.metadata.chainId === sepoliaFhe.id;
    return ok ? initFhe({ publicClient, walletClient, rpcUrl: rpc, offloadWorker: opts.offloadWorker, fheEncryptionKey: key }) : fhe;
  })();
  const address = account.address;
  const writer = pageWriter(address);
  const sent = new Map<Hex, { nonce: number; cost: bigint }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pc = publicClient as any;
  // A reverted receipt that used its whole gas limit ran out of gas (R2-2).
  const outOfGas = async (hash: Hex, gasUsed: bigint) => (await publicClient.getTransaction({ hash })).gas === gasUsed;
  const parse = (rc: { transactionHash: Hex; blockNumber: bigint; logs: unknown[] }): TxReceipt => {
    const emitted = rc.logs.filter(log => (log as { address?: string }).address?.toLowerCase() === opts.contract.toLowerCase());
    const logs = parseEventLogs({ abi: opts.abi, logs: emitted as never });
    const events = logs.map((l) => ({ name: String((l as { eventName?: string }).eventName), args: ((l as { args?: unknown }).args ?? {}) as Record<string, unknown> }));
    return { hash: rc.transactionHash, blockNumber: Number(rc.blockNumber), events };
  };

  return {
    address,
    balance: (block) => publicClient.getBalance({ address, blockNumber: block === undefined ? undefined : BigInt(block) }),
    async gasPrice() {
      const f = await publicClient.estimateFeesPerGas();
      return f.maxFeePerGas ?? f.gasPrice ?? 0n;
    },
    latestBlock: async () => Number(await publicClient.getBlockNumber()),
    chainTime: async () => Number((await publicClient.getBlock()).timestamp),
    async encrypt8(values) {
      const client = await encryptor();
      try {
        const e = await encryptBuild(client, opts.contract, address, values);
        return { handles: e.handles, proof: e.inputProof };
      } catch (error) {
        // The SDK keeps a rejected provided key for the client's lifetime. Use the plain client,
        // which downloads and verifies the key itself (rejected bytes never enter the shared cache).
        if (client === fhe || !keyRejected(error)) throw error;
        encClient = Promise.resolve(fhe);
        const e = await encryptBuild(fhe, opts.contract, address, values);
        return { handles: e.handles, proof: e.inputProof };
      }
    },
    sessionOwner: () => writer,
    verifyAccount,
    async proveDuelSeat(challenge) {
      if (!(await writer) || !/^0x[0-9a-f]{64}$/i.test(challenge)) throw new Error("Missing duel challenge");
      return walletClient.signTypedData({
        account,
        domain: { name: "BlindFight Duel", version: "1", chainId: sepolia.id, verifyingContract: opts.contract },
        primaryType: "DuelSeat",
        types: { DuelSeat: [{ name: "challenge", type: "bytes32" }] },
        message: { challenge },
      });
    },
    async enterMissionCup({ matchId, cup, season, clanId }) {
      if (!(await writer)) throw new Error("Game session in use");
      await assertD5Deployment(publicClient, opts.contract);
      const { submitMissionCupEntry } = await import("./mission-cup");
      await submitMissionCupEntry({ matchId, address, mode: "pvp" }, {
        chainId: sepolia.id, game: opts.contract, acl: sepoliaFhe.aclContractAddress as Hex,
        publicClient, walletClient, cup, season, clanId,
      });
    },
    assertCompatible: () => assertD5Deployment(publicClient, opts.contract),
    async send(fn, args, o) {
      if (!(await writer)) throw new Error("this burner is in use in another tab (one writer per burner)");
      await assertSepolia(publicClient);
      const call = { address: opts.contract, abi: opts.abi, functionName: fn, args: args as unknown[], account } as never;
      // One round trip for independent reads. A write still needs all checks, in nonce order.
      const parent = o?.parentHash && sent.get(o.parentHash);
      const [, estimate, nonce, fees, balance] = await Promise.all([
        assertRuleset(publicClient, opts.contract),
        o?.gas ?? publicClient.estimateContractGas(call),
        o?.nonce ?? publicClient.getTransactionCount({ address, blockTag: "pending" }),
        publicClient.estimateFeesPerGas(),
        parent ? publicClient.getBalance({ address }) : undefined,
      ]);
      const limits = transactionLimits(estimate, fees, o, parent && parent.nonce + 1 === nonce && balance !== undefined
        ? { balance, parentCost: parent.cost } : undefined);
      let hash: Hex;
      if (o?.gas !== undefined || o?.journalHash) {
        // Sign locally so even a lost RPC response leaves the exact hash in the journal.
        const data = encodeFunctionData({ abi: opts.abi, functionName: fn, args });
        const serializedTransaction = await account.signTransaction({
          type: "eip1559", to: opts.contract, data, chainId: sepolia.id, nonce, ...limits,
        });
        hash = keccak256(serializedTransaction);
        verifyAccount();
        o.beforeSend?.(nonce, hash);
        const accepted = await walletClient.sendRawTransaction({ serializedTransaction });
        if (accepted.toLowerCase() !== hash) throw new Error("unexpected transaction hash");
      } else {
        verifyAccount();
        o?.beforeSend?.(nonce);
        hash = await walletClient.writeContract({
          ...(call as object), chain: sepolia, chainId: sepolia.id, nonce, ...limits,
        } as never);
      }
      sent.set(hash, { nonce, cost: limits.gas * limits.maxFeePerGas });
      return hash;
    },
    async transactionByHash(hash) {
      try {
        const tx = await publicClient.getTransaction({ hash });
        if (tx.hash.toLowerCase() !== hash.toLowerCase()) throw new Error("unexpected transaction hash");
        return { nonce: tx.nonce, pending: tx.blockNumber === null };
      } catch (e) {
        if (e instanceof TransactionNotFoundError) return null;
        throw e;
      }
    },
    async txNonce(hash) {
      const known = sent.get(hash)?.nonce;
      if (known !== undefined) return known;
      try {
        return (await publicClient.getTransaction({ hash })).nonce;
      } catch {
        return null;
      }
    },
    accountNonce: (block) => publicClient.getTransactionCount({ address, blockNumber: block === undefined ? undefined : BigInt(block) }),
    pendingNonce: () => publicClient.getTransactionCount({ address, blockTag: "pending" }),
    async waitReceipt(hash, timeoutMs = 120_000): Promise<TxReceipt> {
      const rc = await pollMinedReceipt(hash, () => publicClient.getTransactionReceipt({ hash }), outOfGas, timeoutMs);
      return parse(rc);
    },
    async receiptOf(hash) {
      try {
        const rc = await publicClient.getTransactionReceipt({ hash });
        if (rc.status === "success") return parse(rc as never);
        if (rc.status !== "reverted") throw new Error("invalid receipt status");
        return new MinedRevert(rc.transactionHash, Number(rc.blockNumber), await outOfGas(rc.transactionHash, rc.gasUsed).catch(() => false));
      } catch (e) {
        if (e instanceof TransactionReceiptNotFoundError) return null;
        throw e;
      }
    },
    readAt: (block, fn, args) => pc.readContract({ address: opts.contract, abi: opts.abi, functionName: fn, args, blockNumber: BigInt(block) }),
    matchWrite: pvpWriteReader(publicClient, opts),
    async matchesCreated(fromBlock) {
      const ev = (opts.abi as readonly { type: string; name?: string }[]).find((x) => x.type === "event" && x.name === "MatchCreated");
      const logs = await pc.getLogs({ address: opts.contract, event: ev, args: { seatA: address }, fromBlock: BigInt(fromBlock), toBlock: "latest" });
      return (logs as { args: { id: bigint }; blockNumber: bigint; transactionHash: Hex }[]).map((l) => ({ id: l.args.id, block: Number(l.blockNumber), hash: l.transactionHash }));
    },
    signReport: (matchId, round, winner, kh) =>
      account.signTypedData({
        domain: reportDomain(sepolia.id, opts.contract),
        types: { FightReport: [...reportTypes.FightReport] },
        primaryType: "FightReport",
        message: { matchId, round, winner, killsHash: kh },
      }),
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
      const acl = sepoliaFhe.aclContractAddress as Hex;
      const publicDecryptable = (await pc.readContract({ address: acl, abi: ACL_ABI, functionName: "isAllowedForDecryption", args: [handle] })) as boolean;
      const allowed: Record<string, boolean> = {};
      for (const a of addresses) allowed[a] = (await pc.readContract({ address: acl, abi: ACL_ABI, functionName: "persistAllowed", args: [handle, a] })) as boolean;
      return { publicDecryptable, allowed };
    },
  };
}

/** The part of the Web Locks API the session lock uses (injectable for tests). */
export interface LockManagerLike {
  request: (name: string, opts: object, cb: (lock: unknown) => Promise<void>) => Promise<unknown>;
}

/**
 * One owner per burner session (S10, R2-8): two tabs would share the nonce stream, the decrypt loops and the persisted
 * match. The Web Locks API holds an exclusive lock for the page lifetime; a second tab gets false and the SDK runs it
 * read-only (event `session.locked`). Without the API (old browsers, Node) the lock is assumed.
 */
export function acquireSessionLock(address: string, lockManager?: LockManagerLike): Promise<boolean> {
  const locks = lockManager ?? (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  if (!locks) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    void locks.request(`blindfight.burner.${address.toLowerCase()}`, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return Promise.resolve();
      }
      resolve(true);
      return new Promise<void>(() => undefined); // held until the page closes
    });
  });
}

/** Browser entry. Prewarm may run at load; call createMatch only after Play. */
export function createBlindFightClient(opts: RealChainOptions, clientOpts?: ClientOptions): BlindFightClient {
  return new BlindFightClient(createRealChain(opts), { store: opts.storage ?? browserStore(), storeKey: opts.contract, ...clientOpts });
}
