import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { Chain, DEFAULT_TRANSFER_FEE_CAP, Hex, Sponsor, SponsorState, sponsorFees, transferLimit } from "./core";
import { createSponsorServer, isRecord } from "./http";

class ConfigError extends Error {}
const isWei = (value: unknown): value is string => typeof value === "string" && /^\d+$/.test(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function wei(name: string, fallback: bigint) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  if (!isWei(raw)) throw new ConfigError(`${name} must be a nonnegative integer in wei`);
  return BigInt(raw);
}

function count(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!isCount(value) || value === 0) throw new ConfigError(`${name} must be a positive integer`);
  return value;
}

function loadState(file: string): SponsorState | undefined {
  try {
    const state: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isRecord(state) && isWei(state.spentWei) && isCount(state.day) &&
      isRecord(state.addresses) && Object.entries(state.addresses).every(([key, entry]) =>
        /^0x[0-9a-f]{40}$/.test(key) && isRecord(entry) && isWei(entry.wei) && isCount(entry.grants)) &&
      isRecord(state.invites) && Object.entries(state.invites).every(([key, entry]) =>
        /^[0-9a-f]{64}$/.test(key) && isCount(entry)) &&
      isRecord(state.pending) && Object.entries(state.pending).every(([key, entry]) =>
        /^0x[0-9a-f]{40}$/.test(key) && isRecord(entry) && (entry.txHash === undefined ||
          (typeof entry.txHash === "string" && /^0x[0-9a-f]{64}$/.test(entry.txHash))))) {
      return state as unknown as SponsorState;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
  }
  throw new ConfigError("Cannot load SPONSOR_STATE_FILE");
}

async function main() {
  const privateKey = process.env.SPONSOR_PRIVATE_KEY as Hex | undefined;
  const rpc = process.env.SPONSOR_RPC_URL;
  const invites = new Set((process.env.SPONSOR_INVITES ?? "").split(",").map((code) => code.trim()).filter(Boolean));
  const open = process.env.SPONSOR_OPEN === "1";
  const origin = process.env.SPONSOR_ALLOW_ORIGIN;
  const trustProxy = process.env.SPONSOR_TRUST_PROXY === "1";
  const stateFile = process.env.SPONSOR_STATE_FILE;
  const port = count("SPONSOR_PORT", 8787);
  const host = process.env.SPONSOR_HOST ?? "127.0.0.1";
  if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new ConfigError("Set SPONSOR_PRIVATE_KEY");
  if (!rpc || !/^https?:\/\//i.test(rpc)) throw new ConfigError("Set SPONSOR_RPC_URL to an HTTP(S) Sepolia RPC");
  if (!open && !invites.size) throw new ConfigError("Set SPONSOR_INVITES or explicitly opt in to SPONSOR_OPEN");
  if (port > 65535) throw new ConfigError("SPONSOR_PORT is out of range");
  if (origin && origin !== "*") {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { throw new ConfigError("Invalid SPONSOR_ALLOW_ORIGIN"); }
    if (parsed.origin !== origin || !/^https?:$/.test(parsed.protocol)) throw new ConfigError("Invalid SPONSOR_ALLOW_ORIGIN");
  }

  const account = privateKeyToAccount(privateKey);
  const options = {
    wallet: account.address, invites, open,
    floorWei: wei("SPONSOR_FLOOR_WEI", parseEther("0.0005")),
    maxGrantWei: wei("SPONSOR_MAX_GRANT_WEI", parseEther("0.005")),
    capWei: wei("SPONSOR_CAP_WEI", parseEther("0.05")),
    lowWei: wei("SPONSOR_LOW_WEI", parseEther("0.005")),
    addressGrants: count("SPONSOR_ADDRESS_GRANTS", 2),
    addressWei: wei("SPONSOR_ADDRESS_WEI", parseEther("0.01")),
    inviteGrants: count("SPONSOR_INVITE_GRANTS", 5),
    ipRequests: count("SPONSOR_IP_REQUESTS", 12),
  };
  if (options.floorWei > options.maxGrantWei) throw new ConfigError("SPONSOR_FLOOR_WEI exceeds SPONSOR_MAX_GRANT_WEI");
  const initialState = stateFile ? loadState(stateFile) : undefined;
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc, { timeout: 5_000, retryCount: 0 }), cacheTime: 0 });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(rpc, { timeout: 5_000, retryCount: 0 }) });
  if (await publicClient.getChainId() !== sepolia.id) throw new ConfigError("SPONSOR_RPC_URL must use Sepolia");
  let nextNonce: number | undefined;
  const feeCap = wei("SPONSOR_MAX_FEE_PER_GAS_WEI", DEFAULT_TRANSFER_FEE_CAP);
  const chain: Chain = {
    getBalance: (address) => publicClient.getBalance({ address, blockTag: address === account.address ? "pending" : "latest" }),
    async getFees() {
      const [block, priority] = await Promise.all([publicClient.getBlock(), publicClient.estimateMaxPriorityFeePerGas()]);
      if (block.baseFeePerGas == null) throw new Error("Missing Sepolia base fee");
      return sponsorFees(block.baseFeePerGas, priority, feeCap);
    },
    async sendValue(to, value, quote) {
      try {
        const nonce = nextNonce ?? await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
        const gas = transferLimit(await publicClient.estimateGas({ account: account.address, to, value }));
        const hash = await wallet.sendTransaction({ to, value, nonce, gas, ...quote });
        nextNonce = nonce + 1;
        return hash;
      } catch (error) {
        nextNonce = undefined;
        throw error;
      }
    },
    async waitReceipt(hash) {
      try {
        return (await publicClient.waitForTransactionReceipt({ hash, timeout: 20_000, checkReplacement: false })).status;
      } catch (error) {
        nextNonce = undefined;
        throw error;
      }
    },
  };
  const sponsor = new Sponsor(chain, options, Date.now, initialState, (state) => {
    if (!stateFile) return;
    const tmp = `${stateFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flush: true });
    renameSync(tmp, stateFile);
  }, (message) => console.warn(message));
  if (!(await sponsor.health()).ok) throw new ConfigError("Cannot check sponsor wallet balance");
  const server = createSponsorServer(sponsor, origin, trustProxy);
  server.on("error", () => { console.error("Sponsor HTTP server failed"); process.exitCode = 1; });
  server.listen(port, host, () => console.log("Sponsor HTTP server listening"));
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error instanceof ConfigError ? error.message : "Sponsor startup failed; check configuration and RPC");
    process.exitCode = 1;
  });
}
