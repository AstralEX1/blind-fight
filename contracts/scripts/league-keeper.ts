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

export const PAGE = 16;
export const COMPLETE = "season complete";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Decrypt = (handles: string[]) => Promise<{ values: bigint[]; proof: string }>;

async function decryptWithRetry(handles: string[], tries = 20, waitMs = 3000) {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fhevm.publicDecrypt(handles);
      return { values: handles.map((h) => BigInt(r.clearValues[h as `0x${string}`] as bigint | number | boolean)), proof: r.decryptionProof };
    } catch (e) {
      last = e;
      if (i + 1 < tries) await sleep(waitMs);
    }
  }
  throw new Error(`publicDecrypt failed: ${String(last).slice(0, 300)}`);
}

async function send(label: string, fn: () => Promise<any>) {
  const rc = await (await fn()).wait();
  log(`${label}: tx=${rc.hash} block=${rc.blockNumber} gas=${rc.gasUsed}`);
  return rc;
}

/**
 * One keeper pass. Returns "idle: season not started", "nothing due", COMPLETE, or the steps it sent.
 * Throws on any failed step. `now` and `decrypt` are injectable for tests.
 */
export async function keeperTick(league: any, opts: { now?: number; decrypt?: Decrypt } = {}): Promise<string> {
  const decrypt = opts.decrypt ?? ((hs: string[]) => decryptWithRetry(hs));
  if (Number(await league.seasonStart()) === 0) return "idle: season not started";
  const t = opts.now ?? Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const grace = Number(await league.GRACE());
  const days = Number(await league.DAYS());
  // Same rule as SecretLeague._closed: strictly after the last second that still accepts credit.
  const closed = async (d: number) => t > Number(await league.dayEnd(d)) + grace;
  const done: string[] = [];

  const revealed = Number(await league.revealedMask());
  const published = Number(await league.publishedMask());
  for (let d = 0; d < days && (await closed(d)); d++) {
    if (!(revealed & (1 << d))) {
      await send(`revealDay(${d})`, () => league.revealDay(d));
      done.push(`reveal ${d}`);
    }
    if (!(published & (1 << d))) {
      const [pts, counts] = await league.dayHandles(d);
      const { values, proof } = await decrypt([...pts, ...counts]);
      await send(`publishDay(${d})`, () => league.publishDay(d, values.slice(0, 3), values.slice(3), proof));
      done.push(`publish ${d}`);
    }
  }
  if (!(await closed(days - 1))) return done.length ? done.join(", ") : "nothing due";

  const n = Number(await league.playerCount());
  for (let from = 0; from < n; from += PAGE) {
    const page: string[] = [];
    for (let i = from; i < Math.min(n, from + PAGE); i++) page.push(await league.players(i));
    const toReveal: string[] = [];
    const toPublish: string[] = [];
    for (const p of page) {
      if (!(await league.playerRevealed(p))) toReveal.push(p);
      if (!(await league.playerPublished(p))) toPublish.push(p);
    }
    if (toReveal.length) {
      await send(`revealPlayers(${toReveal.length})`, () => league.revealPlayers(toReveal));
      done.push(`revealPlayers ${toReveal.length}`);
    }
    if (toPublish.length) {
      const handles: string[] = [];
      for (const p of toPublish) handles.push(...((await league.myHandles(p))[0] as string[]));
      const { values, proof } = await decrypt(handles);
      await send(`publishPlayers(${toPublish.length})`, () => league.publishPlayers(toPublish, values, proof));
      done.push(`publishPlayers ${toPublish.length}`);
    }
  }
  return done.length ? done.join(", ") : COMPLETE;
}

/**
 * The keeper loop. `once`: one pass; its failure is rethrown. Daemon: a failed pass is logged and retried after
 * `intervalMs`; the loop returns after a pass that reports COMPLETE.
 */
export async function runKeeper(
  tick: () => Promise<string>,
  opts: { once: boolean; intervalMs: number; wait?: (ms: number) => Promise<unknown> },
): Promise<string> {
  const wait = opts.wait ?? sleep;
  for (;;) {
    try {
      const status = await tick();
      log(status);
      if (opts.once) return status;
      if (status === COMPLETE) {
        log("all days and players published; keeper stops");
        return status;
      }
    } catch (e) {
      if (opts.once) throw e;
      log("pass failed (retry next pass):", String((e as Error)?.message ?? e).slice(0, 400));
    }
    await wait(opts.intervalMs);
  }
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
