// Secret League keeper (ARCH §6): reveals and publishes results so nobody has to click.
// Run on the VPS (systemd unit blind-fight-keeper):
//   SECRET_LEAGUE_ADDRESS=0x... LEAGUE_KEEPER_PRIVATE_KEY=*** npx hardhat run scripts/league-keeper.ts --network sepolia
// Each pass (every KEEPER_INTERVAL_MS, default 60000):
//   - each closed day d (chain time > dayEnd(d) + GRACE): revealDay(d) -> fhevm.publicDecrypt -> publishDay(d)
//   - after day 6 is closed, players page by page (16): revealPlayers(page) -> publicDecrypt -> publishPlayers(page)
// Every step re-checks chain state, so restarts and a second keeper are harmless. When all days and all players are
// published, the daemon stops (a restart checks again). KEEPER_ONCE=1 runs one pass and exits non-zero if it failed.
// The key is never printed. The keeper is a liveness helper only: anyone may call reveal and publish.
import { ethers, fhevm } from "hardhat";
import type { Signer } from "ethers";
import { COMPLETE, PAGE, decryptWithRetry as decryptCore, keeperTickCore, log, runKeeper, type Decrypt } from "./keeper-core";

export { COMPLETE, PAGE, runKeeper, type Decrypt };

const decryptWithRetry = (handles: string[]) =>
  decryptCore((hs) => fhevm.publicDecrypt(hs) as unknown as ReturnType<Parameters<typeof decryptCore>[0]>, handles);

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * One keeper pass. Returns "idle: season not started", "nothing due", COMPLETE, or the steps it sent.
 * Throws on any failed step. `now` and `decrypt` are injectable for tests. The logic lives in keeper-core.ts.
 */
export async function keeperTick(league: any, opts: { now?: number; decrypt?: Decrypt } = {}): Promise<string> {
  return keeperTickCore(league, {
    now: async () => opts.now ?? Number((await ethers.provider.getBlock("latest"))!.timestamp),
    decrypt: opts.decrypt ?? decryptWithRetry,
  });
}

async function keeperSigner(): Promise<Signer> {
  const key = process.env.LEAGUE_KEEPER_PRIVATE_KEY;
  if (key) return new ethers.Wallet(key, ethers.provider);
  if (!fhevm.isMock) throw new Error("Set LEAGUE_KEEPER_PRIVATE_KEY (a separate keeper burner, not the sponsor key)");
  return (await ethers.getSigners())[0];
}

async function main() {
  const probe = process.env.KEEPER_DRY_RUN_HANDLE;
  if (probe !== undefined && !ethers.isHexString(probe, 32)) throw new Error("KEEPER_DRY_RUN_HANDLE must be bytes32");
  const addr = process.env.SECRET_LEAGUE_ADDRESS;
  if (!addr || !ethers.isAddress(addr)) throw new Error("Set SECRET_LEAGUE_ADDRESS");
  const intervalMs = Number(process.env.KEEPER_INTERVAL_MS ?? 60_000);
  if (!Number.isInteger(intervalMs) || intervalMs < 1000) throw new Error("KEEPER_INTERVAL_MS must be an integer >= 1000");
  // Even isMock reads the provider. Initialize before keeperSigner or publicDecrypt.
  await fhevm.initializeCLIApi();
  if (probe !== undefined) {
    // Only use an already public handle. Never construct a signer or enter the write loop in this mode.
    const { proof } = await decryptWithRetry([probe]);
    log(`dry run: publicDecrypt OK (${ethers.dataLength(proof)} proof bytes); no transactions`);
    return;
  }
  const signer = await keeperSigner();
  const league = await ethers.getContractAt("SecretLeague", addr, signer);
  log(`keeper ${await signer.getAddress()} league ${addr} chain ${(await ethers.provider.getNetwork()).chainId} every ${intervalMs} ms`);
  await runKeeper(() => keeperTick(league), { once: process.env.KEEPER_ONCE === "1", intervalMs });
}

if (process.env.LEAGUE_KEEPER_NO_MAIN !== "1") {
  // The SDK can keep Node alive after a one-shot pass or initialization failure.
  main().then(() => process.exit(0)).catch((e) => {
    console.error("keeper failed:", String((e as Error)?.message ?? e).slice(0, 400));
    process.exit(1);
  });
}
