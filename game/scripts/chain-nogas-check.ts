// Default: local RPC and sponsor fixtures, real browser SDK and UI. No external writes.
// --legacy checks the project's previous address against public Sepolia, which must fail before funding.
// --sepolia requires VITE_BLINDFIGHT_ADDRESS for a live v5 read-only no-gas check.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { pad, toEventSelector, toFunctionSelector, toHex, zeroAddress } from 'viem';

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
    'import.meta.env.VITE_SPONSOR_URL': JSON.stringify(live || legacy ? '' : '/fixture-sponsor'),
    'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc),
  },
  server: { host: '127.0.0.1', port: 5181, strictPort: true, watch: null, hmr: false },
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await app.listen();
  const url = app.resolvedUrls!.local[0];
  const out = process.env.GAS_SHOTS ?? 'test-artifacts/chain';
  await mkdir(out, { recursive: true });
  const worker = await fetch(url + 'encrypt.worker.js');
  assert.equal(worker.status, 200);
  assert.equal(worker.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(worker.headers.get('cross-origin-embedder-policy'), 'credentialless');
  assert((await worker.arrayBuffer()).byteLength > 1_000_000);
  browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
  for (const [width, height] of (legacy || live ? [[1440, 900]] : [[1440, 900], [390, 844], [844, 390], [768, 1024]])) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: width < 1000, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
  const capture = (state: string) => page.screenshot({ path: `${out}/gas-${state}-${width}x${height}.png` });
  let grants = 0, burner = '', reads = 0;
  const grant = `0x${'a'.repeat(64)}`, setup = `0x${'b'.repeat(64)}`;
  let confirm = false, confirmations = 0, matchReads = 0, reverted = false;
  const network = page.context();
  const errors: string[] = [], calls: string[] = [];
  let d5 = live, sdkLoads = 0;
  const refused: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  await network.route('**/*', async r => {
    const req = r.request(), target = req.url();
    if (target === url + 'fixture-sponsor/fund') {
      grants++;
      return r.fulfill({ json: grants === 1 ? { status: 'denied', reason: 'spend-cap' } : { status: 'funded', txHash: grant } });
    }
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
    if (!legacy && !live && method === 'eth_getTransactionReceipt') {
      if (params[0] === setup) {
        if (reverted) return r.fulfill({ headers, json: { jsonrpc: '2.0', id,
          result: { status: '0x0', transactionHash: setup, blockNumber: '0x2', gasUsed: '0x1', logs: [] } } });
        if (confirm) confirmations++;
        const result = confirm ? { status: '0x1', transactionHash: setup, blockNumber: '0x2', gasUsed: '0x1',
          logs: [{ address, data: toHex(1, { size: 32 }), topics: [toEventSelector('MatchCreated(uint256,uint8,address,address)'),
            toHex(42, { size: 32 }), pad(burner as `0x${string}`), pad(zeroAddress)] }] } : null;
        return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
      }
      assert.equal(params[0], grant);
      reads++;
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: null } });
    }
    if (reverted && method === 'eth_getTransactionByHash' && params[0] === setup) {
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: { hash: setup, gas: '0x2' } } });
    }
    if (method === 'eth_getBalance') burner = params[0];
    if (!legacy && !live && (method === 'eth_getLogs' || method === 'eth_blockNumber')) {
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: method === 'eth_getLogs' ? [] : '0x2' } });
    }
    if (!legacy && !live && method === 'eth_call' && params[0]?.data === toFunctionSelector('getMatch(uint256)') + toHex(42, { size: 32 }).slice(2)) {
      matchReads++;
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: '0x' } }); // Stop at the contract view, before any decrypts.
    }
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
  assert.equal((await play.innerText()).trim(), 'PLAY');
  assert.match(await play.getAttribute('data-bf-tip') ?? '', /bot match with Sepolia transactions/i);
  await page.waitForTimeout(1200);
  assert.equal(sdkLoads, 0, 'Unsolicited SDK import on the title');
  assert.equal(calls.length, 0);
  assert(await page.evaluate(() => crossOriginIsolated && typeof SharedArrayBuffer === 'function'));
  if (width === 1440) for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => document.fonts.ready);
    const fits = await page.locator('#open-collection, #choose-mode, #btn-play, #open-options, #btn-jackpot, #bf-mode, #open-scanner').evaluateAll(buttons => buttons.length === 7 && buttons.every(b => {
      const box = b.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
    }));
    assert.ok(fits, 'Title actions fit at ' + width);
    await page.click('#open-options');
    const rooms = page.locator('#home-options[open] #room-league');
    assert.equal(await rooms.innerText().then(t => t.toLowerCase()), 'room league & clans');
    assert(await rooms.evaluate(b => {
      const box = b.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    }));
    await page.keyboard.press('Escape');
    if (width === 320) await page.screenshot({ path: out + '/gas-title-320.png' });
  }
  await page.setViewportSize({ width, height });
  if (!legacy && !live) await page.evaluate(() => {
    const start = performance.now.bind(performance), now = Date.now;
    let extra = 0;
    (window as any).skip = (ms: number) => { extra += ms; };
    performance.now = () => start() + extra;
    Date.now = () => now() + extra;
  });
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
    await failure.filter({ hasText: 'Test gas unavailable' }).waitFor({ timeout: 60000 });
    assert.equal(await retry.innerText().then(t => t.toLowerCase()), 'retry');
    assert(await retry.evaluate(b => b === document.activeElement));
    if (!live) {
      assert.equal(grants, 1);
      await retry.click();
      const stage = page.locator('.bf-deal-stage');
      await stage.filter({ hasText: 'Waiting for test gas…' }).waitFor();
      await page.waitForFunction(() => document.querySelector('time')?.textContent?.includes(':'));
      await page.evaluate(() => (window as any).skip(46_000));
      await stage.filter({ hasText: 'Still waiting for test gas' }).waitFor();
      assert((await page.locator('.bf-spar-load > a').getAttribute('href'))?.endsWith(grant));
      await capture('waiting');
      await page.evaluate(() => (window as any).skip(31_000));
      await retry.filter({ hasText: 'Check again' }).waitFor();
      assert.equal(await page.getByRole('dialog', { name: 'Test gas unavailable' }).count(), 1);
      assert(await retry.evaluate(b => b === document.activeElement && !!b.closest(':modal')));
      await page.keyboard.press('Tab');
      assert(await failure.locator('a').evaluate(a => a === document.activeElement));
      await page.keyboard.press('Escape');
      assert(await retry.evaluate(b => b === document.activeElement && !!b.closest(':modal')));
      await page.waitForTimeout(350);
      await capture('failure');
      const before = reads;
      assert(before > 0);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await failure.waitFor({ state: 'detached' });
      assert(await page.evaluate(() => document.activeElement !== document.body));
      await stage.filter({ hasText: 'Waiting for test gas…' }).waitFor();
      await page.waitForTimeout(1100);
      assert(reads > before, 're-read the original transfer');
      await page.evaluate(() => (window as any).skip(76_000));
      await retry.filter({ hasText: 'Check again' }).waitFor();
      assert.equal(grants, 2, 'no second POST while the outcome is unknown');
      console.log(`PASS ${width}×${height} grant pending, late stage, modal focus, Escape, Enter twice checks one grant`);
    }
  }
  const [practice] = await Promise.all([network.waitForEvent('page'), failure.locator('[data-a="practice"]').click()]);
  await practice.waitForURL(/practice=1/);
  await practice.locator('#btn-play').waitFor();
  await practice.waitForTimeout(850);
  assert.equal((await practice.locator('#btn-play').innerText()).trim(), 'PLAY');
  assert.equal((await practice.locator('#difficulty legend').innerText()).trim().toUpperCase(), 'PRACTICE');
  assert.equal(await practice.locator('#difficulty input:visible').count(), 3);
  await practice.click('#open-options');
  assert.equal(await practice.locator('#room-league').isVisible(), false);
  assert.equal(await practice.locator('#btn-league').isVisible(), false);
  assert.doesNotMatch(practice.url(), /autoplay|speed=|journeyResult/);
  await practice.close();
  assert.equal(await failure.count(), 1);
  if (!live && !legacy) {
    assert(burner);
    await page.reload();
    await page.locator('#bf-resume').filter({ hasText: 'Check again' }).waitFor();
    assert.equal(grants, 2);
    // Simulate a page closed between broadcast and indexing. Confirm on the next keyboard check.
    await page.evaluate(({ contract, setup }) => {
      const slot = JSON.parse(localStorage.getItem('blindfight.start.v5:' + contract)!);
      const journal = `blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`;
      const saved = JSON.parse(localStorage.getItem(journal)!);
      localStorage.setItem(journal, JSON.stringify({ ...saved, grant: undefined, hashes: { setup }, startBlock: 1, pads: [1, 2, 3, 4, 5] }));
    }, { contract: address.toLowerCase(), setup });
    await page.locator('#bf-resume').click();
    await retry.filter({ hasText: 'Check again' }).waitFor({ timeout: 30000 });
    assert(await retry.evaluate(b => b === document.activeElement));
    confirm = true;
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForFunction(contract => {
      const slot = JSON.parse(localStorage.getItem('blindfight.start.v5:' + contract)!);
      return JSON.parse(localStorage.getItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`)!).matchId === '42';
    }, address.toLowerCase());
    assert.equal(confirmations, 1);
    assert.equal(grants, 2);
    await page.reload();
    const resume = page.getByRole('button', { name: 'Resume match' });
    await resume.waitFor();
    assert((await resume.boundingBox())!.y < (await play.boundingBox())!.y);
    await capture('resume');
    const before = matchReads;
    await Promise.all([page.waitForRequest(req => req.method() === 'POST' && req.postData()?.includes(toFunctionSelector('getMatch(uint256)')) === true), resume.click()]);
    await page.waitForTimeout(350);
    assert(matchReads > before);
    assert.equal(confirmations, 1);
    assert.equal(grants, 2);
    console.log(`PASS ${width}×${height} late setup confirmation once, Resume reads match 42 without minting`);
    if (width === 1440) {
      // Independent failed-attempt fixture. Only a matching mined failure unlocks Retry.
      reverted = true;
      await page.evaluate(contract => {
        const slot = JSON.parse(localStorage.getItem('blindfight.start.v5:' + contract)!);
        const journal = `blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`;
        const saved = JSON.parse(localStorage.getItem(journal)!);
        localStorage.setItem(journal, JSON.stringify({ ...saved, matchId: undefined }));
      }, address.toLowerCase());
      await page.reload();
      await page.locator('#bf-resume').filter({ hasText: 'Check again' }).click();
      await retry.filter({ hasText: /^Retry$/i }).waitFor();
      assert.match(await failure.innerText(), /reverted the setup/i);
      assert.equal(grants, 2);
      assert.equal(confirmations, 1);
      console.log('PASS mined setup revert offers explicit Retry, no automatic grant or send');
    }
  }
  assert.deepEqual(refused, []);
  assert.deepEqual(errors, []);
  console.log(`PASS ${width}×${height} worker, isolation, manual Play, separate Practice tab, no writes`);
  await network.close();
  }
} finally {
  await browser?.close();
  await app.close();
}
