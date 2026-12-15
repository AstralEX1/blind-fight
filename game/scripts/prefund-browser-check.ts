// FAST-START in Chromium: local fixtures only. No real sponsor, RPC or transaction.
// npx tsx scripts/prefund-browser-check.ts [local Vite preview root URL, built with VITE_SPONSOR_URL=/gas and a deployment address]
import assert from 'node:assert/strict';
import { argv } from 'node:process';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const rpc = 'https://ethereum-sepolia-rpc.publicnode.com';
const preview = argv[2];
if (preview) assert.match(preview, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/);
const app = preview ? undefined : await createServer({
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
  await app?.listen();
  const url = preview || app!.resolvedUrls!.local[0];
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await ctx.routeWebSocket('**/*', ws => ws.close());
  let balance = 0n;
  const posts: { address: string; invite: string }[] = [];
  const methods: string[] = [], addresses: string[] = [], errors: string[] = [];
  let hold: Promise<void> | undefined;
  let start = performance.now();
  const marks = new Map<string, number>();
  const mark = (label: string) => { if (!marks.has(label)) marks.set(label, Math.round(performance.now() - start)); };
  ctx.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/sfx\//.test(path)) mark('sfx');
    if (/\/music\//.test(path)) mark('music');
    if (path === '/fhe/keys.json') mark('mirror');
    if (/\/main[-.]/.test(path)) mark('main');
    if (/\/burner[-.]/.test(path)) mark('burner module');
    if (path.endsWith('/fund')) mark('fund');
  });
  await ctx.route('**/*', async r => {
    const req = r.request(), target = req.url();
    if (target === url + (preview ? 'gas/fund' : 'fixture-sponsor/fund')) {
      posts.push(req.postDataJSON());
      await hold;
      return r.fulfill({ json: { status: 'funded', txHash: '0x' + 'a'.repeat(64) } });
    }
    // Vite serves the game at / rather than production's /play/.
    if (target === url + 'play/') return r.fulfill({ status: 302, headers: { location: url } });
    if (target.startsWith(url)) return r.continue();
    if (new URL(target).origin !== rpc) return r.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    const { method, params, id } = req.postDataJSON();
    methods.push(method);
    if (method === 'eth_getBalance') { addresses.push(params[0]); mark('balance'); }
    const result = method === 'eth_getBalance' ? '0x' + balance.toString(16)
      : method === 'eth_getBlockByNumber' ? { number: '0x1', baseFeePerGas: '0x3b9aca00', timestamp: '0x1', transactions: [] }
      : method === 'eth_maxPriorityFeePerGas' ? '0x5f5e100' : method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_blockNumber' ? '0x1' : null;
    if (result === null) return r.fulfill({ headers, json: { jsonrpc: '2.0', id, error: { code: -32601, message: 'fixture' } } });
    return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  const burner = (p: Page) => p.evaluate(() => Object.keys(localStorage).includes('blindfight.burner.v1'));
  const title = async (p: Page) => { await p.goto(url); await p.locator('#bf-load').waitFor({ state: 'detached' }); };
  const passive = async () => {
    await page.waitForTimeout(2500);
    assert.equal(posts.length, 0, 'passive load: no POST');
    assert.equal(await burner(page), false, 'passive load: no identity');
  };

  await title(page);
  await passive();
  mark('keydown');
  await page.keyboard.press('Shift');
  await page.waitForTimeout(5000);
  console.log('Title requests (ms)', Object.fromEntries(marks));
  assert.equal(posts.length, 1, 'keydown: exactly one sponsor POST');
  assert.equal(await burner(page), true);
  assert.match(posts[0].address, /^0x[0-9a-fA-F]{40}$/);
  const audioAfterInput = ['sfx', 'music'].every(name => marks.get(name)! >= marks.get('keydown')! && marks.get(name)! > marks.get('mirror')!);
  balance = 10n ** 18n;
  addresses.length = 0;
  await title(page);
  await page.mouse.move(200, 200);
  await page.waitForTimeout(1500);
  assert.equal(posts.length, 1, 'funded reload: no second POST');
  assert.deepEqual(addresses, [posts[0].address], 'reload checked the same public address');

  await page.evaluate(() => localStorage.clear());
  balance = 0n;
  posts.length = 0;
  addresses.length = 0;
  marks.clear();
  start = performance.now();
  await page.goto(url + 'landing.html', { waitUntil: 'domcontentloaded' });
  const play = page.locator('.heroBody a.big.gold');
  assert.equal(await play.getAttribute('href'), 'https://blindfight.xyz/play/');
  // Model the production same-origin link, without ever navigating to production.
  await play.evaluate(a => a.setAttribute('href', '/play/'));
  await play.hover();
  await passive();
  // A scroll starting on PLAY fires both primary pointerdown and touchstart, but no click.
  const touch = await ctx.newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const box = (await play.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 100 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await page.waitForTimeout(1200);
  assert.equal(posts.length, 0, 'scroll starting on PLAY: no POST');
  assert.equal(await burner(page), false, 'scroll starting on PLAY: no identity');
  await play.hover();
  let release!: () => void;
  hold = new Promise(resolve => { release = resolve; });
  mark('pointerdown');
  await page.mouse.down();
  await page.waitForTimeout(1200);
  console.log('Landing requests (ms)', Object.fromEntries(marks));
  assert(audioAfterInput, 'both SFX and music load after input and the mirror request');
  assert.equal(posts.length, 1, 'landing prefunds on PLAY pointerdown, before navigation');
  assert.equal(await burner(page), true);
  const popup = ctx.waitForEvent('page');
  await page.mouse.up();
  const game = await popup;
  game.on('pageerror', e => errors.push(String(e)));
  await game.waitForURL(url);
  await game.locator('#bf-load').waitFor({ state: 'detached' });
  await game.keyboard.press('Shift');
  await game.waitForTimeout(1000);
  assert.equal(posts.length, 1, 'no double request while the landing holds the prefund lock');
  // In dev we can also exercise the exact barrier PLAY awaits before opening its SDK session.
  if (app) {
    await game.evaluate(async path => {
      const { settlePrefund } = await import(path);
      // Keep real Web Locks, but model Safari 15's missing timeout helper until reload.
      Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
      void settlePrefund().then(() => { document.body.dataset.settled = 'yes'; });
    }, '/src/chain/prefund.ts');
    await game.waitForFunction(async () => (await navigator.locks.query()).pending?.some(l => l.name === 'blind-fight-prefund'), null, { timeout: 3000 });
    assert.equal(await game.locator('body').getAttribute('data-settled'), null);
  }
  balance = 10n ** 18n;
  release();
  if (app) await game.waitForSelector('body[data-settled]', { timeout: 3000 });
  await title(game);
  await game.keyboard.press('Shift');
  await game.waitForTimeout(1500);
  assert.deepEqual(addresses, [posts[0].address, posts[0].address], 'game reuses landing identity');
  assert.equal(posts.length, 1);
  await game.close();
  await page.evaluate(() => localStorage.clear());
  posts.length = 0;
  balance = 0n;
  for (const q of ['?practice=1', '?receipt=0x' + 'c'.repeat(64), '?lobby=ABCDEF', '?rooms']) {
    await page.goto(url + q);
    await page.waitForTimeout(1500);
    await page.mouse.move(400, 300);
    await page.keyboard.press('Shift');
    await page.waitForTimeout(4000);
    assert.equal(posts.length, 0, `${q}: no sponsor POST`);
    assert.equal(await burner(page), false, `${q}: no burner`);
  }
  assert(!methods.some(m => m.startsWith('eth_send')), 'no transactions');
  assert.deepEqual(errors, []);
  console.log('PASS visit prefund, deferred audio, no transaction', [...new Set(methods)]);
} finally {
  await browser?.close();
  await app?.close();
}
