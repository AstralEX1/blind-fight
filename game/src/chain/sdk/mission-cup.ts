// D5 source: contracts/client/mission-cup.ts. Sync changes from the contract workspace.
// Optional D5 PvP extension. Keep the public ladder usable without any wallet access or transactions.
import {
  isAddressEqual,
  keccak256,
  parseAbi,
  stringToHex,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import type { BlindFightClient } from "./sdk";

const cupAbi = parseAbi([
  "function GAME() view returns (address)",
  "function clanOf(address) view returns (uint8)",
  "function clanId(uint8) view returns (bytes32)",
  "function contributed(uint256,address) view returns (bool)",
  "function entryFor(uint256,address) view returns (address acl, bytes32 handle)",
  "function enter(uint256)",
  "function settled() view returns (bool)",
  "function champion() view returns (bytes32)",
]);
const aclAbi = parseAbi(["function isAllowed(bytes32,address) view returns (bool)", "function allow(bytes32,address)"]);

/** Bind a public ladder clan to its season. Clan names can change without changing the prize recipient. */
export function missionClanId(season: string, clanId: number): Hex {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(season) || !Number.isSafeInteger(clanId) || clanId <= 0) {
    throw new Error("Expected a UTC season (YYYY-MM) and a positive numeric clan ID");
  }
  return keccak256(stringToHex(`BLIND FIGHT/MissionCup/${season}/${clanId}`));
}

export interface MissionCupOptions {
  /** Pin all four values from a trusted season manifest, never from a room invite. */
  chainId: number;
  game: Address;
  cup: Address;
  acl: Address;
  season: string;
  clanId: number;
  publicClient: PublicClient;
  walletClient: WalletClient;
}

/** Invoke only after the player opts in and the D5 PvP score breakdown has landed.
 * Repeating this after a lost receipt skips steps that already landed.
 */
export async function submitMissionCupEntry(
  client: Pick<BlindFightClient, "address" | "matchId" | "mode">,
  options: MissionCupOptions,
): Promise<void> {
  const { chainId, game, cup, acl, season, clanId, publicClient: rpc, walletClient: wallet } = options;
  const { account, chain } = wallet;
  if (client.mode !== "pvp" || !client.matchId) throw new Error("The Mission Cup requires a D5 PvP match");
  const id = BigInt(client.matchId);
  const member = client.address;
  const expected = missionClanId(season, clanId);
  if (!account || !isAddressEqual(account.address, member)) throw new Error("Use the wallet that played the match");
  if (chain?.id !== chainId || (await rpc.getChainId()) !== chainId || (await wallet.getChainId()) !== chainId) {
    throw new Error("Wrong Mission Cup network");
  }
  const event = { address: cup, abi: cupAbi } as const;
  const [source, slot, entered] = await Promise.all([
    rpc.readContract({ ...event, functionName: "GAME" }),
    rpc.readContract({ ...event, functionName: "clanOf", args: [member] }),
    rpc.readContract({ ...event, functionName: "contributed", args: [id, member] }),
  ]);
  if (!isAddressEqual(source, game)) throw new Error("Wrong Mission Cup game");
  if (!slot || (await rpc.readContract({ ...event, functionName: "clanId", args: [slot] })) !== expected) {
    throw new Error("This player is outside the season roster");
  }
  if (entered) return;
  // The pinned Cup checks both PvP seats, settlement, time window and disclosure against its pinned D5 source.
  const [registry, handle] = await rpc.readContract({ ...event, functionName: "entryFor", args: [id, member] });
  if (!isAddressEqual(registry, acl) || handle === zeroHash) throw new Error("Invalid Mission Cup grant");
  const grant = { address: acl, abi: aclAbi, args: [handle, cup] } as const;
  async function mined(hash: Hex) {
    const receipt = await rpc.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("Mission Cup transaction failed");
  }
  if (!(await rpc.readContract({ ...grant, functionName: "isAllowed" }))) {
    await mined(await wallet.writeContract({ ...grant, account, chain, functionName: "allow" }));
  }
  await mined(await wallet.writeContract({ ...event, account, chain, functionName: "enter", args: [id] }));
}

/** The public trophy board only needs this verified result. No user decryption or wallet is needed. */
export async function readMissionCupResult(rpc: PublicClient, cup: Address): Promise<Hex | "pending" | "draw"> {
  const event = { address: cup, abi: cupAbi } as const;
  if (!(await rpc.readContract({ ...event, functionName: "settled" }))) return "pending";
  const champion = await rpc.readContract({ ...event, functionName: "champion" });
  return champion === zeroHash ? "draw" : champion;
}
