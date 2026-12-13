// Browser regression: a visitor sees a real local deal, controls and a direct pick, without a chain request.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const app = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await app.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--disable-background-timer-throttling'] });
try {
  const url = app.resolvedUrls!.local[0];
  await mkdir('test-artifacts/open', { recursive: true });
  for (const [width, height] of [[1280, 800], [390, 844], [844, 390]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
    const errors: string[] = [];
    // Capture actual Web Audio starts, not just successful asset requests.
    await page.addInitScript(() => {
      const durations: number[] = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args);
        if (this.buffer) durations.push(this.buffer.duration);
      };
      Object.assign(window, { playedDurations: durations });
    });
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/\/fund$|sepolia|relayer\.zama/.test(r.url())) errors.push('practice made a chain request'); });
    await page.goto(`${url}?practice=1&lat=0&onboard=1&seed=642`);
    await page.locator('#btn-play').waitFor({ timeout: 30000 });
    await page.screenshot({ path: `test-artifacts/open/title-${width}.png` });
    // Observe short-lived phases in the page. Compositor stalls must not hide them from Playwright.
    await page.evaluate(() => {
      const watcher = new MutationObserver(() => {
        const el = document.querySelector('.bf-controls');
        if (el && /jump/i.test(el.textContent ?? '')) document.body.dataset.sawControls = 'yes';
        if (document.querySelector('.bf-count')) document.body.dataset.sawCount = 'yes';
      });
      watcher.observe(document.body, { childList: true, subtree: true });
    });
    await page.locator('#btn-play').click();
    await page.locator('body[data-saw-controls]').waitFor();
    await page.locator('.bf-kit[data-kit="pistol"]').click();
    await page.locator('.bf-kit-lock').click();
    const row = page.locator('.bf-draft:not(.dealing)');
    await row.waitFor();
    await page.waitForFunction(() => Number(document.querySelector('.bf-timer b')?.textContent) >= 30, null, { timeout: 10000, polling: 80 }).catch(async err => { console.error(errors, await page.evaluate(() => document.querySelector('.bf-screen')?.textContent?.slice(0,400))); throw err; });
    assert.doesNotMatch(await row.innerText(), /\bban\b|\bburn\b|encrypted card/i);
    assert.equal(await row.locator('.bf-lock').innerText(), 'LOCK IN');
    assert.ok(await row.locator('.bf-build-path').isVisible());
    const card = row.locator('.cv').first();
    await card.click();
    await page.screenshot({ path: `test-artifacts/open/draft-${width}.png` });
    for (const el of [...await row.locator('.bf-cards .cv').all(), row.locator('.bf-lock')]) {
      const b = await el.boundingBox();
      assert.ok(b && b.y >= 0 && b.x >= 0 && b.x+b.width <= width+1 && b.y+b.height <= height+1, `${width}: ${JSON.stringify(b)}`);
    }
    await row.locator('.bf-lock').click();
    await page.locator('body[data-saw-count]').waitFor();
    await page.locator('.bf-count').waitFor({ state: 'detached' });
    await page.waitForTimeout(950);
    await page.screenshot({ path: `test-artifacts/open/fight-${width}.png` });
    const audio = await page.evaluate(() => {
      const cache = (window as any).__arena.cache.audio;
      const plays: number[] = (window as any).playedDurations;
      return ['music_', 'card_shuffle_', 'card_deal_', 'card_pick_', 'card_slide_', 'card_land_'].map(prefix =>
        cache.getKeys().filter((k: string) => k.startsWith(prefix) && plays.includes(cache.get(k).duration)));
    });
    assert.ok(audio.every(keys => keys.length > 0), `Missing playback: ${JSON.stringify(audio)}`);
    console.log('Web Audio starts:', audio.flat().join(', '));
    assert.deepEqual(errors, []);
    console.log('PASS opening', width, height);
    await page.close();
  }
} finally { await browser.close(); await app.close(); }
