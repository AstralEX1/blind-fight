// Browser regression: a visitor sees a real local deal, controls and a direct pick, without a chain request.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const app = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await app.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling'] });
try {
  const url = app.resolvedUrls!.local[0];
  await mkdir('test-artifacts/open', { recursive: true });
  for (const [width, height] of [[844, 390], [390, 844], [1280, 800]]) {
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
    await page.goto(`${url}?practice=1&lat=0&onboard=1&seed=642&nolf`);
    await page.waitForFunction(() => !!(window as any).__arena);
    await page.locator('#btn-play').waitFor({ timeout: 30000 });
    await page.screenshot({ path: `test-artifacts/open/title-${width}.png` });
    // Observe short-lived phases in the page. Compositor stalls must not hide them from Playwright.
    await page.evaluate(() => {
      const watcher = new MutationObserver(() => {
        const el = document.querySelector('.bf-controls');
        if (el && /jump/i.test(el.textContent ?? '')) document.body.dataset.sawControls = 'yes';
        if (document.querySelector('.bf-count')) document.body.dataset.sawCount = 'yes';
        const seconds = Number(document.querySelector('.bf-timer b')?.textContent);
        if (seconds > 0 && !document.body.dataset.firstTimer) document.body.dataset.firstTimer = String(seconds);
        const stamp = document.querySelector('.bf-cards .cv.is-picked.is-sealed .cv-seal');
        if (stamp && stamp.closest('.cv')?.classList.contains('lock-stamp')) {
          document.body.dataset.stamped = stamp.closest('.cv-back')!.textContent!.trim();
          if (document.querySelector('.bf-banner')) document.body.dataset.extraBanner = 'yes';
        }
      });
      watcher.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    await page.locator('#btn-play').click();
    await page.locator('body[data-saw-controls]').waitFor();
    await page.locator('.bf-draft[data-category="mission"]').waitFor();
    assert.equal(await page.locator('.bf-kit').count(),0);
    const row = page.locator('.bf-draft:not(.dealing)');
    await row.waitFor();
    await page.locator('body[data-first-timer]').waitFor({ timeout: 10000 });
    const seconds = Number(await page.locator('body').getAttribute('data-first-timer'));
    assert.ok(seconds >= 30 && seconds <= 40, `${width}: first choice starts with ${seconds}s`);
    assert.doesNotMatch(await row.innerText(), /\bban\b|\bburn\b|encrypted card/i);
    assert.equal(await row.locator('.bf-lock').innerText(), 'LOCK IN');
    assert.ok(await row.locator('.bf-build-path').isVisible());
    const card = row.locator('.cv').first();
    await card.click();
    assert.equal(await row.locator('.lock-stamp').count(), 0, 'selection is reversible until LOCK IN');
    assert.match(await page.locator('.bf-chip').innerText(), /practice/i);
    const bounds = await row.locator('.bf-cards .cv, .bf-lock').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().toJSON()));
    assert.equal(bounds.length, 5);
    for (const b of bounds) assert.ok(b.width > 0 && b.height > 0 && b.y >= 0 && b.x >= 0 && b.right <= width+1 && b.bottom <= height+1, `${width}: ${JSON.stringify(b)}`);
    // Checking the viewport alone misses text clipped by the draft's scroll container.
    const clipped = await row.locator('.bf-cards .cv-text, .bf-cards .cv-name').evaluateAll(nodes => nodes.flatMap(el => {
      const area = el.closest('.bf-body')!.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return b.top < area.top - 1 || b.bottom > area.bottom + 1 || b.right > area.right + 1 || b.left < area.left - 1
        ? [{ text: el.textContent, top: b.top, bottom: b.bottom, limit: area.bottom }] : [];
    }));
    assert.deepEqual(clipped, [], `clipped card copy at ${width}: ${JSON.stringify(clipped)}`);
    // Do not hold the click behind a full-frame PNG encode while the draft clock runs.
    await row.locator('.bf-lock').click();
    await page.locator('body[data-saw-count]').waitFor();
    const stamp = await page.locator('body').getAttribute('data-stamped');
    assert.match(stamp ?? '', /private/i, 'LOCK IN stamps the chosen private card');
    assert.doesNotMatch(stamp ?? '', /sepolia|confirmed|encrypted|verified/i);
    assert.equal(await page.locator('body').getAttribute('data-extra-banner'), null,
      'a fast private read must not cover the scoring rule or repeat the pick above the seal');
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
