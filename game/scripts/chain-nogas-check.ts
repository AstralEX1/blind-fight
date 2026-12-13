// Default: local RPC responses, real browser SDK and UI. No sponsor, extension or Sepolia writes.
// --legacy checks the project's previous address against public Sepolia, which must fail before funding.
// --sepolia requires VITE_BLINDFIGHT_ADDRESS for a live v5 read-only no-gas check.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { toFunctionSelector, toHex } from 'viem';

const legacy = process.argv.includes('--legacy');
const live = process.argv.includes('--sepolia');
assert(!(legacy && live));
const address = legacy ? '0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0' :
  live ? process.env.VITE_BLINDFIGHT_ADDRESS : '0x' + '1'.repeat(40);
assert(address && /^0x[0-9a-fA-F]{40}$/.test(address), 'Pass a deployed D5 address via VITE_BLINDFIGHT_ADDRESS');
const rpc = 'https://ethereum-sepolia-rpc.publicnode.com';
const app = await createServer({
  envDir: false, cacheDir: 'test-artifacts/chain/vite', logLevel: 'error',
  define: {
    'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify(address),
    'import.meta.env.VITE_SPONSOR_URL': '""',
    'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc),
  },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await app.listen();
  const url = app.resolvedUrls!.local[0];
  const out = 'test-artifacts/chain';
  await mkdir(out, { recursive: true });
  const worker = await fetch(url + 'encrypt.worker.js');
  assert.equal(worker.status, 200);
  assert.equal(worker.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(worker.headers.get('cross-origin-embedder-policy'), 'credentialless');
  assert((await worker.arrayBuffer()).byteLength > 1_000_000);
  browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const errors: string[] = [], calls: string[] = [];
  let d5 = live, sdkLoads = 0;
  const refused: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  await page.route('**/*', async r => {
    const req = r.request(), target = req.url();
    if (target.startsWith(url)) {
      if (target.includes('/src/chain/sdk/chain.ts')) sdkLoads++;
      return r.continue();
    }
    // Only fixed public RPC reads can reach the network, and only in the two opt-in modes.
    if (new URL(target).origin !== rpc) return r.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    if (req.method() !== 'POST') return r.abort();
    const { method, params, id } = req.postDataJSON();
    calls.push(method);
    const fixtures: Record<string, unknown> = {
      eth_chainId: '0xaa36a7', eth_call: toHex(d5 ? 5 : 4, { size: 32 }),
      eth_getBalance: '0x0', eth_gasPrice: '0x3b9aca00', eth_maxPriorityFeePerGas: '0x3b9aca00',
      eth_getBlockByNumber: { number: '0x1', baseFeePerGas: '0x3b9aca00', timestamp: '0x1' },
    };
    if (!Object.hasOwn(fixtures, method) || (method === 'eth_call' &&
      (params?.[0]?.to?.toLowerCase() !== address.toLowerCase() || params?.[0]?.data !== toFunctionSelector('RULESET_VERSION()')))) {
      // The optional FHE prewarm can read protocol configuration in parallel with the gas check.
      // Reject all unrelated reads and fail if a write or an unknown RPC method was attempted.
      if (method !== 'eth_call' && method !== 'eth_blockNumber' && method !== 'eth_getCode') refused.push(method);
      return r.abort();
    }
    if (legacy || live) {
      const res = await r.fetch({ maxRedirects: 0 });
      const json = await res.json();
      if (method === 'eth_call' && legacy) {
        assert(json.result === '0x' || /revert/i.test(json.error?.message ?? ''), 'Expect an explicit v5 getter rejection');
      } else assert(json.result !== undefined, 'RPC read failed');
      return r.fulfill({ headers, json });
    }
    return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: fixtures[method] } });
  });
  await page.goto(url + '?autoplay=1&journeyResult=win&speed=8&onboard=0');
  const play = page.locator('#btn-play');
  await play.waitFor();
  assert.equal((await play.innerText()).trim().replace(/\s+/g,' '), 'PLAY ON SEPOLIA');
  await page.waitForTimeout(1200);
  assert.equal(sdkLoads, 0, 'Unsolicited SDK import on the title');
  assert.equal(calls.length, 0);
  assert(await page.evaluate(() => crossOriginIsolated && typeof SharedArrayBuffer === 'function'));
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => document.fonts.ready);
    const fits = await page.locator('#open-collection, #choose-mode, #btn-play, #open-options, #btn-league').evaluateAll(buttons => buttons.length === 5 && buttons.every(b => {
      const box = b.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
    }));
    assert.ok(fits, 'Title actions fit at ' + width);
    if (width === 320) await page.screenshot({ path: out + '/title-320.png' });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await play.click();
  const failure = page.locator('.bf-fail');
  const retry = failure.locator('[data-a="retry"]');
  await failure.waitFor({ timeout: 90000 });
  if (!live) {
    assert.match(await failure.innerText(), /cannot verify blind fight v5/i);
    assert.deepEqual(calls.filter(m => m !== 'eth_call' && m !== 'eth_chainId'), []);
    assert(calls.includes('eth_call'));
    console.log('PASS', legacy ? 'Sepolia legacy' : 'Local v4 fixture', 'rejected before gas, no autoplay');
  }
  if (!legacy) {
    if (!live) {
      d5 = true;
      await retry.click();
    }
    await failure.filter({ hasText: 'NO SEPOLIA GAS' }).waitFor({ timeout: 60000 });
    const n = calls.filter(m => m === 'eth_getBalance').length;
    assert(n > 0);
    await retry.click();
    await failure.filter({ hasText: 'NO SEPOLIA GAS' }).waitFor({ timeout: 60000 });
    assert(calls.filter(m => m === 'eth_getBalance').length > n);
    console.log('PASS', live ? 'Sepolia v5' : 'Local D5 fixture', 'zero balance, repeated retry');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: out + '/failure-390.png' });
  await failure.locator('[data-a="practice"]').click();
  await page.waitForURL(/practice=1/);
  await play.waitFor();
  await page.waitForTimeout(850);
  assert.equal((await play.innerText()).trim(), 'PLAY');
  assert.equal((await page.locator('#mode-name').innerText()).trim(), 'PRACTICE');
  assert.equal(await page.locator('#btn-league').isVisible(), false);
  assert.doesNotMatch(page.url(), /autoplay|speed=|journeyResult/);
  assert.equal(await failure.count(), 0);
  assert.deepEqual(refused, []);
  assert.deepEqual(errors, []);
  console.log('PASS worker, cross-origin isolation, manual Play, practice fallback, no writes');
} finally {
  await browser?.close();
  await app.close();
}
