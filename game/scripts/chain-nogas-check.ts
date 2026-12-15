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
    // Grant counts below assume PLAY-time funding. Visit prefund has its own check (prefund-browser-check.ts).
    'import.meta.env.VITE_PREFUND': JSON.stringify('0'),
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
  for (const [width, height] of (legacy || live ? [[1440, 900]] : [[1440, 900], [1280, 800], [390, 844], [844, 390], [768, 1024]])) {
  const network = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: width < 1000, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
  const page = await network.newPage();
  const capture = (state: string) => page.screenshot({ path: `${out}/gas-${state}-${width}x${height}.png` });
  let grants = 0, burner = '', reads = 0;
  const grant = `0x${'a'.repeat(64)}`, setup = `0x${'b'.repeat(64)}`;
  let confirm = false, confirmations = 0, matchReads = 0, reverted = false, gasArrived = false, sponsorReverted = false;

  if (!live && !legacy) await network.routeWebSocket('**/*', ws => ws.close());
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
      if (sponsorReverted) return r.fulfill({ headers, json: { jsonrpc: '2.0', id,
        result: { status: '0x0', transactionHash: grant, blockNumber: '0x2', gasUsed: '0x1', logs: [] } } });
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: null } });
    }
    if (sponsorReverted && method === 'eth_getTransactionByHash' && params[0] === grant) {
      return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result: { hash: grant, gas: '0x2' } } });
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
      eth_getBalance: gasArrived ? toHex(10n ** 18n) : '0x0', eth_gasPrice: '0x3b9aca00', eth_maxPriorityFeePerGas: '0x3b9aca00',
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
  // S6 home: PLAY is the Secret League match against the Medium bot (unranked until the season opens).
  assert.match(await play.getAttribute('data-bf-tip') ?? '', /Medium bot\. Sends Sepolia transactions/i);
  const terms = page.locator('#solo-terms');
  assert.equal(await page.locator('#bf-setup').count(), 0, 'no legacy paintTitle target');
  assert.equal(await play.getAttribute('aria-describedby'), 'solo-terms');
  assert.match(await terms.innerText(), /Medium bot · (Season 1|Season not started|Unranked)/i);
  assert(await terms.isVisible());
  await page.waitForTimeout(1200);
  assert.equal(sdkLoads, 0, 'Unsolicited SDK import on the title');
  assert.equal(calls.length, 0);
  assert(await page.evaluate(() => crossOriginIsolated && typeof SharedArrayBuffer === 'function'));
  if (width === 1440) for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => document.fonts.ready);
    const fits = await page.locator('#open-collection, #choose-mode, #open-practice, #btn-play, #open-options, #btn-jackpot, #btn-board, #open-scanner').evaluateAll(buttons => buttons.length === 8 && buttons.every(b => {
      const box = b.getBoundingClientRect();
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
    }));
    assert.ok(fits, 'Title actions fit at ' + width);
    assert(await page.locator('#bf-mode').isHidden());
    // PLAY VS FRIENDS starts matchmaking directly; the old room sheet is only behind `?rooms` now.
    assert.equal(await page.locator('#choose-mode').getAttribute('aria-controls'), null);
    await page.click('#open-options');
    const rooms = page.locator('#home-options[open] #room-league');
    assert.equal(await rooms.innerText().then(t => t.toLowerCase()), 'profile & clans');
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
      assert.match(await failure.innerText(), /Retry may send Sepolia transactions/i);
      await retry.click();
    }
    await failure.filter({ hasText: 'Test gas unavailable' }).waitFor({ timeout: 60000 });
    assert.equal(await retry.innerText().then(t => t.toLowerCase()), 'retry');
    assert.match(await failure.innerText(), /Retry may send Sepolia transactions/i);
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
      assert.match(await failure.innerText(), /read only. no transactions/i);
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
  assert(await practice.locator('#solo-terms').isHidden());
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
    gasArrived = true;
    for (const source of ['modal', 'title']) {
      if (source === 'title') {
        await page.reload();
        await page.locator('#bf-resume').filter({ hasText: 'Check again' }).waitFor();
      }
      const origin = source === 'modal' ? retry : page.locator('#bf-resume');
      const previous = reads;
      await origin.press('Enter');
      await page.keyboard.press('Enter');
      await retry.filter({ hasText: /^Continue$/i }).waitFor();
      assert.match(await failure.innerText(), /Continue may send Sepolia transactions/i);
      assert(await failure.locator('h2').evaluate(b => b === document.activeElement));
      await page.keyboard.press('Enter');
      assert(await failure.isVisible());
      assert(reads > previous);
      assert.equal(grants, 2);
      assert.equal(matchReads, 0);
      assert.deepEqual(refused, []);
      if (source === 'title') assert(await page.locator('#screen-start').isVisible());
      await capture('late-' + source);
    }
    console.log(`PASS ${width}×${height} late balance on modal and title checks, explicit Continue, no write`);
    gasArrived = false;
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
    await retry.filter({ hasText: 'Resume match' }).waitFor();
    assert.match(await failure.innerText(), /Resume match may send Sepolia transactions/i);
    await page.keyboard.press('Enter');
    assert.equal(matchReads, 0, 'a successful check never starts the public deal');
    assert.equal(grants, 2);
    if (width === 1440) {
      await Promise.all([page.waitForRequest(req => req.postData()?.includes(toFunctionSelector('getMatch(uint256)')) === true, { timeout: 12000 }), retry.click()]);
      await failure.waitFor({ state: 'detached' });
      assert.equal(grants, 2);
      assert.equal(confirmations, 1);
    }
    await page.reload();
    const resume = page.getByRole('button', { name: 'Resume match' });
    await resume.waitFor();
    assert.equal(await resume.getAttribute('aria-describedby'), 'solo-terms');
    const notice = (await terms.boundingBox())!;
    const button = (await resume.boundingBox())!;
    assert(button.y >= 0 && button.y + button.height <= notice.y && notice.y + notice.height < (await play.boundingBox())!.y);
    assert((await resume.boundingBox())!.y < (await play.boundingBox())!.y);
    await capture('resume');
    const before = matchReads;
    await Promise.all([page.waitForRequest(req => req.method() === 'POST' && req.postData()?.includes(toFunctionSelector('getMatch(uint256)')) === true), resume.click()]);
    await page.waitForTimeout(350);
    assert(matchReads > before);
    assert.equal(confirmations, 1);
    assert.equal(grants, 2);
    console.log(`PASS ${width}×${height} late setup confirmation once, Resume reads match 42 without minting`);
    if (width >= 1280) { // Desktop recovery fixtures (#23–#25). Mobile layouts are covered above.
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
      assert.match(await failure.innerText(), /Retry may send Sepolia transactions/i);
      assert.equal(grants, 2);
      assert.equal(confirmations, 1);
      console.log('PASS mined setup revert offers explicit Retry, no automatic grant or send');
      // Keep the first page's real Web Lock. A second page can only check this exact slot.
      const index = 'blindfight.start.v5:' + address.toLowerCase();
      await page.evaluate(({ index, grant }) => {
        const slot = JSON.parse(localStorage.getItem(index)!);
        localStorage.setItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`,
          JSON.stringify({ v: 5, mode: 'bot', seat: 0, hashes: {}, grant }));
      }, { index, grant });
      const sends = () => calls.filter(m => m.startsWith('eth_send')).length;
      const peer = await network.newPage();
      // Record Play clicks and account/slot writes in the second tab. The test's own
      // fixture edits set __ignore. Account contents stay in the page; only equality returns.
      await peer.addInitScript(`(() => {
        window.__writes = []; window.__plays = 0; window.__ignore = false;
        const set = Storage.prototype.setItem, del = Storage.prototype.removeItem;
        Storage.prototype.setItem = function(k, v) { if (!window.__ignore) window.__writes.push(k); return set.call(this, k, v); };
        Storage.prototype.removeItem = function(k) { if (!window.__ignore) window.__writes.push('-' + k); return del.call(this, k); };
        document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('#btn-play')) window.__plays++; }, true);
        window.__account = () => localStorage.getItem('blindfight.burner.v1');
      })()`);
      const peerAction = peer.locator('.bf-fail button:enabled');
      const initialReads = reads;
      await peer.goto(url);
      await peer.evaluate('window.__account0 = window.__account()');
      const guarded = async () => peer.evaluate(`({ plays: window.__plays,
        writes: window.__writes.filter(k => /blindfight\\.(burner|start)/.test(k)),
        account: window.__account0 !== null && window.__account() === window.__account0 })`) as Promise<{ plays: number; writes: string[]; account: boolean }>;
      await peer.locator('#bf-resume').press('Enter');
      await peerAction.waitFor();
      const lockedAction = await peerAction.innerText();
      console.log('Locked title:', lockedAction, { requests: grants - 2, sends: sends() });
      if (/check again/i.test(lockedAction)) {
        assert.match(await peer.locator('.bf-fail').innerText(), /another tab[\s\S]*read only. no transactions/i);
        await peerAction.press('Enter');
        await peerAction.waitFor();
        assert.equal(reads, initialReads);
        await page.reload(); // release the original owner without starting Play
        await page.locator('#bf-resume').waitFor();
        gasArrived = true;
        assert.deepEqual(await guarded(), { plays: 0, writes: [], account: true }, 'locked checks never Play or write');
        const original = await peer.evaluate(index => {
          (window as any).__ignore = true;
          const raw = localStorage.getItem(index)!;
          const slot = JSON.parse(raw);
          const journal = localStorage.getItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`)!;
          slot.key += '-other';
          localStorage.setItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`, journal);
          localStorage.setItem(index, JSON.stringify(slot));
          (window as any).__ignore = false;
          return raw;
        }, index);
        await peerAction.click();
        await peerAction.filter({ hasText: 'Check again' }).waitFor();
        assert.equal(reads, initialReads, 'do not follow a replacement slot');
        await peer.evaluate(({ index, original }) => {
          (window as any).__ignore = true;
          localStorage.setItem(index, original);
          (window as any).__ignore = false;
        }, { index, original });
        await peerAction.click();
        await peerAction.filter({ hasText: 'Continue' }).waitFor({ timeout: 10000 });
        assert.equal(reads, initialReads + 1);
        assert(await peer.locator('#screen-start').isVisible());
        assert.match(await peer.locator('.bf-fail').innerText(), /Continue may send Sepolia transactions/i);
        assert.deepEqual([grants, sends()], [2, 0]);
        // Same attempt: no Play, no new account, slot and saved grant unchanged.
        assert.deepEqual(await guarded(), { plays: 0, writes: [], account: true }, 'recheck never Plays or writes');
        assert.equal(await peer.evaluate(index => localStorage.getItem(index), index), original);
        assert.equal(await peer.evaluate(index => {
          const slot = JSON.parse(localStorage.getItem(index)!);
          return JSON.parse(localStorage.getItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`)!).grant;
        }, index), grant);
        console.log('PASS lock release, changed slot refused, original rechecked: 0 requests, 0 sends');
        gasArrived = false;
      }
      await peer.close();
      await page.reload();
      await page.locator('#bf-resume').waitFor();
      await page.evaluate(() => {
        const now = Date.now;
        let extra = 0;
        (window as any).skip = (ms: number) => { extra += ms; };
        Date.now = () => now() + extra;
        (window as any).plays = 0;
        document.addEventListener('click', e => {
          if (e.target instanceof Element && e.target.closest('#btn-play')) (window as any).plays++;
        }, true);
      });
      const plays = () => page.evaluate(() => (window as any).plays as number);
      const cdp = await network.newCDPSession(page);
      // A key event that Chrome marks as auto-repeat, without a fresh press on this element.
      const repeat = (key: 'Enter' | ' ', type: 'keyDown' | 'keyUp') => cdp.send('Input.dispatchKeyEvent', {
        type, key, code: key === ' ' ? 'Space' : 'Enter', windowsVirtualKeyCode: key === ' ' ? 32 : 13,
        autoRepeat: type === 'keyDown', ...(type === 'keyDown' ? { text: key === ' ' ? ' ' : '\r' } : {}),
      });
      const holdUntil = async (key: 'Enter' | ' ', until: () => Promise<unknown>) => {
        await page.keyboard.down(key); // Playwright marks further downs of a held key as repeat.
        const done = until();
        for (let i = 0; i < 12; i++) { await page.keyboard.down(key); await page.waitForTimeout(40); }
        await done;
        for (let i = 0; i < 8; i++) { await page.keyboard.down(key); await page.waitForTimeout(40); }
        await page.keyboard.up(key);
      };
      for (const entry of ['title', 'modal']) {
        sponsorReverted = true;
        const baseline = grants, playsBefore = await plays();
        const origin = entry === 'title' ? page.locator('#bf-resume') : retry;
        // Hold Enter from the status Check across the transition to the revert dialog.
        await origin.focus();
        await holdUntil('Enter', () => retry.filter({ hasText: /^Retry$/i }).waitFor());
        const focus = await page.evaluate(() => document.activeElement?.tagName);
        await holdUntil(' ', () => page.waitForTimeout(200));
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(550);
        console.log('Sponsor revert', entry, { focus, requests: grants - baseline, sends: sends(), plays: await plays() - playsBefore });
        assert.equal(focus, 'H2');
        assert.match(await failure.innerText(), /sponsor[\s\S]*reverted[\s\S]*Retry may send Sepolia transactions/i);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Enter');
        assert(await failure.locator('h2').evaluate(b => b === document.activeElement));
        assert.deepEqual([grants - baseline, sends(), await plays() - playsBefore], [0, 0, 0]);
        // Focus on Retry itself: auto-repeat Enter and a Space without its own press do nothing.
        await page.keyboard.press('Tab');
        assert(await retry.evaluate(b => b === document.activeElement));
        await repeat('Enter', 'keyDown'); await repeat('Enter', 'keyUp');
        await repeat(' ', 'keyDown'); await repeat(' ', 'keyUp');
        await repeat(' ', 'keyUp');
        await page.waitForTimeout(550);
        assert(await retry.isEnabled());
        assert.deepEqual([grants - baseline, sends(), await plays() - playsBefore], [0, 0, 0], 'held keys are not consent');
        sponsorReverted = false;
        const nextRead = page.waitForRequest(r => r.postData()?.includes('eth_getTransactionReceipt') === true);
        await page.keyboard.press('Enter');
        await nextRead;
        await page.evaluate(() => (window as any).skip(76_000));
        await retry.filter({ hasText: 'Check again' }).waitFor();
        // Title Retry needs Play to start the queue; a paused modal retries in place.
        assert.deepEqual([grants - baseline, sends(), await plays() - playsBefore], [1, 0, entry === 'title' ? 1 : 0]);
        console.log('PASS', width, 'held Enter/Space, Escape, repeats ignored; deliberate Retry', entry, '1 request, 0 sends');
      }
      await cdp.detach();
      // The sponsor revert cannot be saved (silent or throwing journal write): stop on
      // Storage unavailable with no Retry. The saved grant still blocks a new request.
      for (const fault of ['silent', 'throw']) {
        await page.reload();
        await page.locator('#bf-resume').waitFor();
        await page.evaluate(`(() => {
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k, v) {
            if (k.startsWith('blindfight.match.v5:') && !JSON.parse(v).grant) {
              if (${JSON.stringify(fault)} === 'throw') throw Error('blocked');
              return;
            }
            return set.call(this, k, v);
          };
        })()`);
        sponsorReverted = true;
        const baseline = grants;
        await page.locator('#bf-resume').click();
        await failure.filter({ hasText: 'Storage unavailable' }).waitFor();
        assert.equal(await retry.count(), 0, 'no Retry on inconsistent storage');
        assert.match(await failure.innerText(), /restore storage and reload[\s\S]*read only. no transactions/i);
        assert(await failure.locator('h2').evaluate(b => b === document.activeElement));
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(350);
        assert.deepEqual([grants - baseline, sends()], [0, 0]);
        assert(await page.evaluate(index => {
          const slot = JSON.parse(localStorage.getItem(index)!);
          return !!JSON.parse(localStorage.getItem(`blindfight.match.v5:${slot.key}:${slot.address.toLowerCase()}`)!).grant;
        }, index));
        sponsorReverted = false;
        console.log('PASS', width, 'sponsor receipt storage', fault, 'fails closed: no Retry, 0 requests, 0 sends');
      }
      assert.match(lockedAction, /check again/i);
      await page.evaluate(() => localStorage.removeItem('blindfight.burner.v1'));
      await page.reload();
      await page.locator('#bf-resume').click();
      await retry.filter({ hasText: 'Check again' }).waitFor();
      assert(await page.evaluate(() => !Object.keys(localStorage).includes('blindfight.burner.v1')));
      assert.deepEqual([grants, sends()], [4, 0]);
      // Corrupt only this isolated fixture origin. Do not inspect account data.
      await page.addInitScript('window.__name = f => f;'); // tsx wraps functions inside page.evaluate.
      for (const fault of ['volatile', 'throw-account', 'silent-account', 'silent-slot', 'changed-slot', 'lost-account']) {
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await play.waitFor();
        await page.evaluate(fault => {
          if (fault === 'volatile') {
            const data = new Map<string, string>();
            Object.defineProperty(window, 'localStorage', { value: {
              getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v),
              removeItem: (k: string) => data.delete(k), clear: () => data.clear(),
            } });
            return;
          }
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k, v) {
            if (k === 'blindfight.burner.v1') {
              if (fault === 'throw-account') throw Error('blocked');
              if (fault === 'silent-account') return;
            }
            if (k.startsWith('blindfight.start.v5:') && fault === 'silent-slot') return;
            write.call(this, k, v);
            if (k.startsWith('blindfight.match.v5:') && JSON.parse(v).grant === 'pending') {
              if (fault === 'changed-slot') this.removeItem('blindfight.start.v5:' + k.split(':')[1]);
              if (fault === 'lost-account') this.removeItem('blindfight.burner.v1');
            }
          };
        }, fault);
        await play.click();
        await failure.waitFor({ timeout: 15000 });
        assert(await failure.locator('[data-a="practice"]').isVisible());
        assert.equal(grants, 4, fault);
        assert.deepEqual(refused, [], fault);
        console.log('PASS storage:', fault, 'no new grant or send; Practice available');
      }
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
