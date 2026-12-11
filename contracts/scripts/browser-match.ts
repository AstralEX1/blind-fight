// Headless browser run of web/ (one full bot match on Sepolia through the real client SDK) with metrics.
// Usage: npm run match:browser   (needs the deployer key in the Hardhat env for the sponsor top-up)
/* eslint-disable @typescript-eslint/no-explicit-any */
// Output: docs/browser-match-sepolia.json (timings, retries, tx hashes, bundle sizes, WASM load) and a log on stdout.
import { spawn, spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { chromium } from "playwright-core";

const ROOT = path.resolve(__dirname, "..");
const PORT = 5174;
const sh = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  new Promise<{ code: number; out: string }>((res) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => res({ code: code ?? 1, out }));
  });

function walk(dir: string): { file: string; bytes: number }[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [{ file: path.relative(dir, p), bytes: fs.statSync(p).size }];
  });
}

async function main() {
  const result: Record<string, unknown> = { startedAt: new Date().toISOString() };
  const b = spawnSync("npx", ["vite", "build", "--config", "web/vite.config.ts"], { cwd: ROOT, encoding: "utf8" });
  if (b.status !== 0) throw new Error(`vite build failed: ${b.stdout}\n${b.stderr}`);
  const files = walk(path.join(ROOT, "dist-web"));
  result.bundle = {
    files: files.sort((x, y) => y.bytes - x.bytes).slice(0, 12),
    totalBytes: files.reduce((a, f) => a + f.bytes, 0),
    jsBytes: files.filter((f) => f.file.endsWith(".js")).reduce((a, f) => a + f.bytes, 0),
    wasmBytes: files.filter((f) => f.file.endsWith(".wasm")).reduce((a, f) => a + f.bytes, 0),
  };
  console.log("bundle", JSON.stringify(result.bundle));

  const server = spawn("npx", ["vite", "preview", "--config", "web/vite.config.ts"], { cwd: ROOT, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 3000));
  const browser = await chromium.launch({ headless: true });
  const sponsor: unknown[] = [];
  try {
    const page = await (await browser.newContext()).newPage();
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") console.log(`[page ${m.type()}] ${m.text().slice(0, 200)}`);
    });
    await page.exposeFunction("fundBurner", async (to: string, needWei: string) => {
      const r = await sh("npx", ["hardhat", "run", "scripts/funder.ts", "--network", "sepolia"], { TO: to, NEED_WEI: needWei });
      const last = r.out.trim().split("\n").pop() ?? "";
      if (r.code !== 0) throw new Error(`funder failed: ${last.slice(0, 200)}`);
      sponsor.push(JSON.parse(last));
      return (JSON.parse(last) as { hash?: string }).hash ?? "skipped";
    });
    const t0 = Date.now();
    await page.goto(`http://localhost:${PORT}/?auto=1`);
    let printed = 0;
    for (;;) {
      const s = await page.evaluate(() => ({ done: (window as any).__bf.done, error: (window as any).__bf.error, n: (window as any).__bf.log.length }));
      const logText = await page.locator("#log").textContent();
      const lines = (logText ?? "").split("\n");
      for (; printed < lines.length - 1; printed++) console.log(lines[printed]);
      if (s.done || s.error) break;
      if (Date.now() - t0 > 30 * 60_000) throw new Error("browser match did not finish in 30 min");
      await new Promise((r) => setTimeout(r, 2000));
    }
    type Entry = { t: number; name: string; payload: unknown };
    const bf = (await page.evaluate(() => (window as unknown as { __bf: unknown }).__bf)) as {
      log: Entry[];
      marks: Record<string, number>;
      done: boolean;
      error?: string;
      address?: string;
      matchId?: string;
    };
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const res = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((r) => /\.wasm|relayer|zama|tfhe|kms|\.bin/i.test(r.name))
        .map((r) => ({ name: r.name.slice(0, 120), startMs: Math.round(r.startTime), durationMs: Math.round(r.duration), bytes: r.transferSize }));
      return { domContentLoadedMs: Math.round(n.domContentLoadedEventEnd), loadMs: Math.round(n.loadEventEnd), fheResources: res };
    });
    result.wallSeconds = Math.round((Date.now() - t0) / 1000);
    result.address = bf.address;
    result.matchId = bf.matchId;
    result.error = bf.error ?? null;
    result.marks = bf.marks;
    result.navigation = nav;
    result.sponsor = sponsor;
    const ev = (n: string) => bf.log.filter((e) => e.name === n);
    const tx: Record<string, { sentMs?: number; minedMs?: number; hash?: string }> = {};
    for (const [sent, mined, key] of [
      ["pick.sent", "pick.mined", "pick"],
      ["report.sent", "report.mined", "report"],
    ] as const) {
      for (const e of ev(sent)) {
        const p = e.payload as { round: number; hash: string };
        tx[`${key} r${p.round}`] = { sentMs: e.t, hash: p.hash };
      }
      for (const e of ev(mined)) {
        const p = e.payload as { round: number };
        tx[`${key} r${p.round}`] = { ...tx[`${key} r${p.round}`], minedMs: e.t };
      }
    }
    result.txTimeline = tx;
    result.retries = { tx: ev("tx.retry").map((e) => e.payload), decrypt: ev("decrypt.retry").map((e) => e.payload) };
    result.failures = ev("tx.failed").map((e) => e.payload);
    result.events = bf.log.map((e) => ({ t: e.t, name: e.name, payload: e.payload }));
    const ok = !bf.error && ev("settled").length === 1 && ev("breakdown.ready").length === 1;
    result.ok = ok;
    fs.writeFileSync(path.join(ROOT, "docs/browser-match-sepolia.json"), JSON.stringify(result, null, 2));
    console.log(`ok=${ok} match=${bf.matchId} wall=${result.wallSeconds}s poolsReady=${bf.marks.poolsReady}ms error=${bf.error ?? "none"}`);
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
