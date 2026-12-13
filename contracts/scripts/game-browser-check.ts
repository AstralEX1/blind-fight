// GAME_ROOT=../game npx hardhat test --network hardhat scripts/game-browser-check.ts
// LOCAL ONLY. Chromium plays the game. Its bundled SDK talks to the in-process FHEVM
// plugin through Playwright, never to a live relayer, wallet, sponsor or RPC.
import { ethers, fhevm, network } from "hardhat";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { HardhatPort } from "../test/helpers/hardhatPort";
import type { BlindFight } from "../types";

async function main() {
  assert.equal(network.name, "hardhat");
  assert(fhevm.isMock, "This check is local only");
  const game = resolve(process.env.GAME_ROOT || "../game");
  const fromGame = createRequire(resolve(game, "package.json"));
  const { chromium } = fromGame("playwright") as typeof import("playwright-core");
  const { createServer } = fromGame("vite") as {
    createServer(config: object): Promise<{ listen(): Promise<unknown>; resolvedUrls: { local: string[] }; close(): Promise<void> }>;
  };
  const [signer] = await ethers.getSigners();
  const contract = (await ethers.deployContract("BlindFight")) as BlindFight;
  await contract.waitForDeployment();
  const address = await contract.getAddress();
  const port = new HardhatPort(signer, contract);
  await port.assertCompatible();
  const hashes = new Map<string, string>();
  const calls: string[] = [];
  const allowed = ["balance", "gasPrice", "latestBlock", "chainTime", "encrypt8", "send", "waitReceipt",
    "receiptOf", "readAt", "matchesCreated", "userDecrypt", "publicDecrypt", "assertCompatible"];
  const artifacts = resolve(game, "test-artifacts", "hardhat-browser");
  await mkdir(artifacts, { recursive: true });
  const app = await createServer({
    root: game, cacheDir: resolve(artifacts, "vite"), configFile: resolve(game, "vite.config.ts"), envDir: false, logLevel: "error",
    define: { "import.meta.env.VITE_BLINDFIGHT_ADDRESS": JSON.stringify(address), "import.meta.env.VITE_SPONSOR_URL": '""',
      "import.meta.env.VITE_SEPOLIA_RPC": '"/local-proof"' },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await app.listen();
    const url = app.resolvedUrls!.local[0];
    browser = await chromium.launch({
      args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : [],
    });
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, serviceWorkers: "block" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    await page.exposeFunction("hardhatCall", async (method: string, args: unknown[]) => {
      assert(allowed.includes(method));
      calls.push(method);
      const result = await Reflect.apply(Reflect.get(port, method), port, args);
      if (method === "send") {
        hashes.set(String(result), String(args[0]));
        console.log("Local transaction", hashes.size, args[0]);
      }
      // Ethers v6 Result is an array with named fields. Playwright serializes arrays by index.
      if (method === "readAt" && (args[1] === "getMatch" || args[1] === "getSeat")) {
        return (result as { toObject(): unknown }).toObject();
      }
      return result;
    });
    let external = 0;
    const proofCalls: string[] = [];
    await page.route("**/*", async (r) => {
      const target = r.request().url();
      if (!target.startsWith(url)) { external++; return r.abort(); }
      if (new URL(target).pathname === "/local-proof") {
        // The app expects Sepolia's chain ID. Only this value is simulated here.
        // Read raw receipts, logs and block-pinned state from the in-process Hardhat chain.
        const { id, method, params } = r.request().postDataJSON();
        assert(["eth_chainId", "eth_call", "eth_getTransactionReceipt"].includes(method));
        proofCalls.push(method);
        const result = method === "eth_chainId" ? "0xaa36a7" : await network.provider.send(method, params);
        return r.fulfill({ json: { jsonrpc: "2.0", id, result } });
      }
      if (new URL(target).pathname === "/src/chain/sdk/chain.ts") {
        return r.fulfill({ contentType: "text/javascript", body: `
          export function createRealChain() {
            const port = { address: "${port.address}", sessionOwner: async () => true };
            for (const fn of ${JSON.stringify(allowed)}) port[fn] = (...args) => window.hardhatCall(fn, args);
            return port;
          }
        ` });
      }
      return r.continue();
    });
    await page.goto(url + "?autoplay=1&speed=8&onboard=0&nolf");
    const play = page.locator("#btn-play");
    await play.waitFor({ state: "visible" });
    assert.match(await play.innerText(), /Sepolia/i);
    await page.addStyleTag({ content: 'body::after {content:"LOCAL HARDHAT  /  FHEVM MOCK";position:fixed;bottom:4px;right:6px;background:#13111e;color:#fff;padding:5px;font:bold 12px sans-serif;z-index:99999999;pointer-events:none}' });
    await page.waitForTimeout(1100);
    assert.equal(calls.length, 0, "No chain access before a real click, even with autoplay in the URL");
    const start = Date.now();
    await play.click();
    // Supply only the player's combat input from the game's own practice driver.
    // The actual physics, cards, reports, SDK queue and settlement remain unchanged.
    await page.addScriptTag({ type: "module", content: `
      import { Bot, BOT_PRESETS } from "/src/sim/bot.ts";
      const scene = window.__arena;
      const timer = setInterval(() => {
        if (document.querySelector("#bf-verdict")) clearInterval(timer);
        if ((scene.phase === "intro" || scene.phase === "fight") && !scene.bot0) {
          scene.bot0 = new Bot(0, 2000 + scene.battleN, BOT_PRESETS.normal);
        }
      }, 100);
    ` });
    const verdict = page.locator("#bf-verdict");
    const fail = page.locator(".bf-fail");
    const first = page.locator(".bf-cards .cv:enabled").first();
    const elapsed = () => Math.round((Date.now() - start) / 100) / 10;
    let drafts = 0, lastProgress = -20;
    while (!(await verdict.isVisible())) {
      assert(elapsed() < 420, "Seven minutes without a verdict");
      if (elapsed() - lastProgress >= 20) {
        lastProgress = elapsed();
        const state = await page.evaluate(() => {
          const view = (window as unknown as { __bf?: { phase(): string; round(): number } }).__bf;
          return [view?.round(), view?.phase()];
        });
        console.log("Elapsed", lastProgress, "s, round and phase", ...state, "page errors", errors.length);
        assert.deepEqual(errors, []);
      }
      if (await fail.isVisible()) throw new Error("Blocking game error: " + await fail.locator("h2").innerText());
      if (await first.isVisible()) {
        const card = await first.elementHandle();
        await first.click();
        await page.locator(".bf-lock").click();
        drafts++;
        console.log("Pick", drafts, "at", elapsed(), "s");
        await page.waitForFunction((el) => !el?.isConnected || (el as HTMLButtonElement).disabled, card, { timeout: 5000 });
      }
      await page.waitForTimeout(300);
    }
    console.log("Verdict at", elapsed(), "s");
    assert.equal(drafts, 8);
    assert.equal(await page.locator(".bf-banner").count(), 0);
    await page.waitForFunction(() => /^\d+$/.test(document.querySelector('[data-c="total0"]')?.textContent ?? ""), null, { timeout: 25000 });
    const match = await contract.getMatch(1);
    assert.equal(Number(match.phase), 4);
    assert.equal(Number(match.reportsDone), 6);
    assert(match.dealsPublished && match.breakdownDisclosed);
    const text = await verdict.innerText();
    assert(text.includes(["DRAW", "YOU WIN", "YOU LOSE"][Number(match.outcome)]));
    assert.equal(hashes.size, 17);
    await page.screenshot({ path: resolve(artifacts, "result.png"), animations: "disabled" });
    await page.locator("#bf-receipt").click();
    const rows = page.locator(".bf-txs li");
    assert.equal(await rows.count(), hashes.size);
    for (const [hash, operation] of hashes) {
      const rc = await ethers.provider.getTransactionReceipt(hash);
      assert(rc && rc.status === 1 && rc.to?.toLowerCase() === address.toLowerCase(), operation);
      const row = page.locator('.bf-txs li[data-hash="' + hash + '"]');
      assert.equal(await row.getAttribute("data-status"), "confirmed");
      assert((await row.innerText()).includes("#" + rc.blockNumber));
      assert.equal(await row.locator("a").getAttribute("href"), "https://sepolia.etherscan.io/tx/" + hash);
    }
    const totals = await page.locator('[data-row="total"] td').allTextContents();
    for (const seat of [0, 1]) {
      const state = await contract.getSeat(1, seat);
      const clear = await port.userDecrypt([state.total as `0x${string}`]);
      assert.equal(totals[seat], String(clear[state.total]));
    }
    const href = await page.locator("[data-public-receipt]").getAttribute("href");
    assert(href);
    assert.equal(new URL(href).searchParams.get("tx"), [...hashes].find(([, op]) => op === "settle")?.[0]);
    const sdkCalls = calls.length;
    await page.reload();
    await page.locator("main.verified").waitFor({ timeout: 15000 });
    assert.equal(page.url(), href);
    assert.equal(await page.locator("#verdict").innerText(), ["Draw", "Player wins", "Bot wins"][Number(match.outcome)]);
    assert.equal(calls.length, sdkCalls, "Reload must not submit further commands");
    assert.deepEqual(proofCalls, ["eth_chainId", "eth_getTransactionReceipt", "eth_call", "eth_call"]);
    console.log("PASS read-only reload matched the Hardhat settlement event and contract state.");
    assert.deepEqual(errors, []);
    assert.equal(external, 0);
    console.log("PASS Chromium → SDK → local Hardhat. Reports 6, choices 8, confirmed receipts 17, totals", totals.join("–"), "external requests 0.");
  } finally {
    await browser?.close();
    await app.close();
  }
}

describe("Browser → D5 on local FHEVM", function () {
  this.timeout(480_000);
  it("plays six fights and matches all 17 receipts to Hardhat", main);
});
