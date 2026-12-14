// FAST-START visit prefund in a real browser (local fixtures, no external requests or writes):
//  - the title waits for a human input; then it creates a burner and sends exactly one sponsor POST for it,
//    and no Sepolia transaction;
//  - a reload with a funded burner sends no POST and keeps the same burner;
//  - practice, receipt and room pages send no POST and create no burner, even after input.
// Run: npx tsx scripts/prefund-browser-check.ts   (part of npm run test:chain:browser)
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const rpc = 'https://ethereum-sepolia-rpc.publicnode.com';
const app = await createServer({
  envDir: false, cacheDir: 'test-artifacts/chain/vite-prefund', logLevel: 'error',
  define: {
    'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify('0x' + '1'.repeat(40)),
    'import.meta.env.VITE_SPONSOR_URL': JSON.stringify('/fixture-sponsor'),
    'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc),
  },
  server: { host: '127.0.0.1', port: 5183, strictPort: true, watch: null, hmr: false },
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await app.listen();
  const url = app.resolvedUrls!.local[0];
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await ctx.routeWebSocket('**/*', ws => ws.close());
  let balance = 0n;
  const posts: { address: string; invite: string }[] = [];
  const methods: string[] = [];
  await ctx.route('**/*', async r => {
    const req = r.request(), target = req.url();
    if (target === url + 'fixture-sponsor/fund') {
      posts.push(req.postDataJSON());
      return r.fulfill({ json: { status: 'funded', txHash: '0x' + 'a'.repeat(64) } });
    }
    if (target.startsWith(url)) return r.continue();
    if (new URL(target).origin !== rpc) return r.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    const { method, id } = req.postDataJSON();
    methods.push(method);
    const result = method === 'eth_getBalance' ? '0x' + balance.toString(16)
      : method === 'eth_getBlockByNumber' ? { number: '0x1', baseFeePerGas: '0x3b9aca00', timestamp: '0x1', transactions: [] }
      : method === 'eth_maxPriorityFeePerGas' ? '0x5f5e100' : method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_blockNumber' ? '0x1' : null;
    if (result === null) return r.fulfill({ headers, json: { jsonrpc: '2.0', id, error: { code: -32601, message: 'fixture' } } });
    return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  const burner = () => page.evaluate(() => localStorage.getItem('blindfight.burner.v1'));
  const settle = () => page.waitForTimeout(4000);

  // Read-only pages first, on a clean profile.
  const touch = async () => { await page.mouse.move(200, 200); await page.mouse.move(400, 300); await page.keyboard.press('Shift'); };
  for (const q of ['?practice=1', '?receipt=0x' + 'c'.repeat(64), '?lobby=ABCDEF', '?rooms']) {
    await page.goto(url + q);
    await page.waitForTimeout(1500);
    await touch();
    await settle();
    assert.equal(posts.length, 0, `${q}: no sponsor POST`);
    assert.equal(await burner(), null, `${q}: no burner`);
  }

  await page.goto(url);
  await settle();
  assert.equal(posts.length, 0, 'title without input: no POST');
  assert.equal(await burner(), null, 'title without input: no burner');
  await touch();
  await page.waitForFunction(() => !!localStorage.getItem('blindfight.burner.v1'), null, { timeout: 15_000 });
  await settle();
  assert.equal(posts.length, 1, 'title: exactly one sponsor POST');
  const key = await burner();
  assert.match(posts[0].address, /^0x[0-9a-fA-F]{40}$/);
  assert(!methods.includes('eth_sendRawTransaction') && !methods.includes('eth_sendTransaction'), 'title sends no transaction');

  balance = 10n ** 18n; // the sponsor's grant has landed
  await page.reload();
  await touch();
  await settle();
  assert.equal(posts.length, 1, 'funded reload: no second POST');
  assert.equal(await burner(), key, 'reload keeps the burner');
  assert.deepEqual(errors, []);
  console.log('PASS visit prefund: one POST for a new burner, none before input or for funded/practice/receipt/room pages, no transaction', { address: posts[0].address, methods: [...new Set(methods)] });
} finally {
  await browser?.close();
  await app.close();
}
