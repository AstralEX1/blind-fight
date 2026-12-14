// Standalone Secret League keeper for the VPS: same logic as scripts/league-keeper.ts (scripts/keeper-core.ts),
// but without Hardhat, so it runs from a small bundle (ethers + @zama-fhe/relayer-sdk only).
// Env (from a root-owned EnvironmentFile, never the command line):
//   SECRET_LEAGUE_ADDRESS, LEAGUE_KEEPER_PRIVATE_KEY, SEPOLIA_RPC_URL (optional),
//   KEEPER_INTERVAL_MS (default 60000), KEEPER_ONCE=1 (one pass), KEEPER_DRY_RUN_HANDLE=0x.. (decrypt only, no signer).
// The key is never printed.
import { Contract, JsonRpcProvider, Wallet, dataLength, isAddress, isHexString } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { decryptWithRetry, keeperTickCore, log, runKeeper, type PublicDecryptFn } from "../scripts/keeper-core";

export const LEAGUE_ABI = [
  "function DAYS() view returns (uint8)",
  "function GRACE() view returns (uint64)",
  "function dayEnd(uint8 d) view returns (uint64)",
  "function dayHandles(uint8 d) view returns (bytes32[3] pts, bytes32[3] counts)",
  "function myHandles(address player) view returns (bytes32[3] pts, bytes32 todayFaction, uint8 startsUsed, uint8 picked)",
  "function playerCount() view returns (uint256)",
  "function playerPublished(address player) view returns (bool published)",
  "function playerRevealed(address player) view returns (bool revealed)",
  "function players(uint256) view returns (address)",
  "function publishDay(uint8 d, uint32[3] pts, uint16[3] counts, bytes proof)",
  "function publishPlayers(address[] batch, uint32[] pts, bytes proof)",
  "function publishedMask() view returns (uint8)",
  "function revealDay(uint8 d)",
  "function revealPlayers(address[] batch)",
  "function revealedMask() view returns (uint8)",
  "function seasonStart() view returns (uint64)",
];

async function main() {
  const rpc = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const addr = process.env.SECRET_LEAGUE_ADDRESS ?? "";
  const probe = process.env.KEEPER_DRY_RUN_HANDLE;
  if (probe !== undefined && !isHexString(probe, 32)) throw new Error("KEEPER_DRY_RUN_HANDLE must be bytes32");
  if (!isAddress(addr)) throw new Error("Set SECRET_LEAGUE_ADDRESS");
  const intervalMs = Number(process.env.KEEPER_INTERVAL_MS ?? 60_000);
  if (!Number.isInteger(intervalMs) || intervalMs < 1000) throw new Error("KEEPER_INTERVAL_MS must be an integer >= 1000");

  const provider = new JsonRpcProvider(rpc, 11155111, { staticNetwork: true });
  const fhe = await createInstance({ ...SepoliaConfig, network: rpc });
  const publicDecrypt: PublicDecryptFn = async (hs) => {
    const r = await fhe.publicDecrypt(hs);
    return { clearValues: r.clearValues as Record<string, unknown>, decryptionProof: r.decryptionProof };
  };
  const decrypt = (hs: string[]) => decryptWithRetry(publicDecrypt, hs);

  if (probe !== undefined) {
    const { values, proof } = await decrypt([probe]);
    log(`dry run: publicDecrypt OK value=${values[0]} (${dataLength(proof)} proof bytes); no transactions`);
    return;
  }
  const key = process.env.LEAGUE_KEEPER_PRIVATE_KEY;
  if (!key) throw new Error("Set LEAGUE_KEEPER_PRIVATE_KEY (a separate keeper burner, not the sponsor key)");
  const signer = new Wallet(key, provider);
  const league = new Contract(addr, LEAGUE_ABI, signer);
  log(`keeper ${signer.address} league ${addr} chain 11155111 every ${intervalMs} ms`);
  const now = async () => Number((await provider.getBlock("latest"))!.timestamp);
  await runKeeper(() => keeperTickCore(league, { now, decrypt }), { once: process.env.KEEPER_ONCE === "1", intervalMs });
}

// The SDK can keep Node alive after a one-shot pass or initialization failure.
main().then(() => process.exit(0)).catch((e) => {
  console.error("keeper failed:", String((e as Error)?.message ?? e).slice(0, 400));
  process.exit(1);
});
