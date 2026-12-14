// Secret League keeper logic without Hardhat imports (ARCH §6). Used by scripts/league-keeper.ts (Hardhat) and by
// keeper/keeper-node.ts (the small standalone bundle that runs on the VPS).
// Each pass:
//   - each closed day d (chain time > dayEnd(d) + GRACE): revealDay(d) -> publicDecrypt -> publishDay(d)
//   - after day 6 is closed, players page by page (16): revealPlayers(page) -> publicDecrypt -> publishPlayers(page)
// Every step re-checks chain state, so restarts and a second keeper are harmless.

export const PAGE = 16;
export const COMPLETE = "season complete";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Decrypt = (handles: string[]) => Promise<{ values: bigint[]; proof: string }>;
export type PublicDecryptFn = (handles: string[]) => Promise<{ clearValues: Record<string, unknown>; decryptionProof: string }>;

export async function decryptWithRetry(publicDecrypt: PublicDecryptFn, handles: string[], tries = 20, waitMs = 3000) {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await publicDecrypt(handles);
      return { values: handles.map((h) => BigInt(r.clearValues[h] as bigint | number | boolean)), proof: r.decryptionProof };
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
 * Throws on any failed step. `now` reads chain time; `decrypt` does the public decryption.
 */
export async function keeperTickCore(league: any, opts: { now: () => Promise<number>; decrypt: Decrypt }): Promise<string> {
  if (Number(await league.seasonStart()) === 0) return "idle: season not started";
  const t = await opts.now();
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
      const { values, proof } = await opts.decrypt([...pts, ...counts]);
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
      const { values, proof } = await opts.decrypt(handles);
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
