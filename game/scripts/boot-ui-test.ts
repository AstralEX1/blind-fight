// Run after deploy/build-client.sh. An incomplete atlas must not expose an unready menu.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const app = await preview({ envDir: false, build: { outDir: process.argv[2] || 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
const origin = app.resolvedUrls!.local[0];
const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
try {
  await mkdir('test-artifacts/boot', { recursive: true });
  for (const width of [390, 844, 1360]) {
    const page = await browser.newPage({ viewport: { width, height: width === 844 ? 390 : 800 }, hasTouch: width < 900, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const errors: string[] = [];
    const layers = new Set<string>();
    page.on('pageerror', e => errors.push(e.name));
    await page.route('**/*', r => {
      if (!r.request().url().startsWith(origin) || r.request().method() !== 'GET') { errors.push('unexpected request'); return r.abort(); }
      return r.continue();
    });
    if (width === 390) {
      for (const ext of ['png', 'xml']) {
        const resource = '**/spritesheet_tiles.' + ext;
        await page.route(resource, route => route.abort());
        await page.goto(origin + '?practice=1', { waitUntil: 'domcontentloaded' });
        const retry = page.locator('#bf-load button');
        await page.locator('#bf-load button:visible, #btn-play:visible').first().waitFor({ timeout: 8000 });
        assert(await retry.isVisible(), 'Required ' + ext + ' failed without Retry');
        assert(!await page.locator('#btn-play').isVisible());
        assert(!await page.locator('#bf-load progress').isVisible());
        await page.screenshot({ path: `test-artifacts/boot/error-${ext}.png` });
        await page.unroute(resource);
        await retry.tap();
        await page.locator('#btn-play').waitFor();
        assert.equal(await page.locator('#bf-load').count(), 0);
      }
    }
    let resume!: () => void;
    const gate = new Promise<void>(r => { resume = r; });
    await page.route('**/*', async r => {
      const url = r.request().url();
      if (url.includes('/kenney-abstract/bg/')) layers.add(url);
      if (url.endsWith('/spritesheet_items.xml')) await gate;
      await r.fallback();
    });
    await page.goto(origin + '?practice=1', { waitUntil: 'domcontentloaded' });
    try {
      await page.locator('#bf-load progress').waitFor({ timeout: 5000 });
      await page.waitForFunction(() => {
        const bar = document.querySelector<HTMLProgressElement>('#bf-load progress');
        return bar && bar.position > 0 && bar.position < 1;
      }, null, { timeout: 5000 });
      assert.equal(layers.size, 0, 'Procedural themes do not need legacy backgrounds');
      await page.screenshot({ path: `test-artifacts/boot/bar-${width}.png` });
    } finally { resume(); }
    await page.locator('#btn-play').waitFor();
    await page.locator('#bf-load').waitFor({ state: 'detached' });
    const sheets = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(e => e.name.includes('/kenney-abstract/spritesheet_')).map(e => e.name));
    assert.equal(new Set(sheets).size, 6);
    assert.equal(sheets.length, 6, 'Phaser must reuse all six preloads');
    if (width === 390) {
      await page.goto(origin + '?practice=1&oldbg');
      await page.locator('#btn-play').waitFor();
      assert.equal(layers.size, 12, 'Legacy art remains available when requested');
      await page.goto(origin + '?gallery=1');
      await page.locator('#bf-load').waitFor({ state: 'detached' });
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS loader, assets and menu', width);
  }
} finally { await browser.close(); await app.close(); }