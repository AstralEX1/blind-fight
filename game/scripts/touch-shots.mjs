// From game/: node scripts/touch-shots.mjs OUT_PREFIX — landscape phone captures of the touch fight layout.
import { chromium, devices } from 'playwright';
import { createServer } from 'vite';
import { realpathSync, mkdirSync } from 'node:fs';

const out = process.argv[2] ?? 'test-artifacts/touch/now';
mkdirSync(out.replace(/\/[^/]*$/, ''), { recursive: true });
const server = await createServer({
  configLoader: 'native', cacheDir: 'test-artifacts/touch-cache',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false,
    fs: { allow: [process.cwd(), '../assets', realpathSync('node_modules')] } },
});
let browser;
try {
  await server.listen();
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
  for (const [name, vp] of [['iphone', { width: 844, height: 390 }], ['small', { width: 667, height: 375 }], ['tablet', { width: 1180, height: 820 }]]) {
    const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await page.goto(origin + '?practice=1&nolf&lat=0&seed=642');
    await page.locator('#btn-play').tap();
    await page.locator('.bf-draft:not(.dealing)').waitFor();
    await page.waitForFunction(() => Number(document.querySelector('.bf-timer b')?.textContent) > 0);
    await page.locator('.bf-cards .cv').first().tap();
    await page.locator('.bf-lock').tap();
    await page.waitForFunction(() => window.__game?.scene.getScene('arena')?.phase === 'fight', null, { timeout: 30000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}-${name}-idle.png` });
    // Put a thumb on the left half and drag right; the stick should appear under the thumb.
    const cdp = await ctx.newCDPSession(page);
    const tp = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const sx = vp.width * 0.22, sy = vp.height * 0.55;
    await tp('touchStart', [{ x: sx, y: sy, id: 1 }]);
    for (let i = 1; i <= 6; i++) { await tp('touchMove', [{ x: sx + i * 9, y: sy, id: 1 }]); await page.waitForTimeout(30); }
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}-${name}-drag.png` });
    const info = await page.evaluate(() => {
      // Every visible HUD control must still receive its own taps (nothing covers it).
      const blocked = [...document.querySelectorAll('button, a, [role="button"], select, input')].filter(el => {
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height || getComputedStyle(el).visibility === 'hidden') return false;
        if (el.closest('#touch')) return false;
        const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
        if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return false;
        const hit = document.elementFromPoint(cx, cy);
        return hit && !el.contains(hit);
      }).map(el => `${el.id || el.className}@${Math.round(el.getBoundingClientRect().left)},${Math.round(el.getBoundingClientRect().top)}->${document.elementFromPoint(el.getBoundingClientRect().left + el.getBoundingClientRect().width/2, el.getBoundingClientRect().top + el.getBoundingClientRect().height/2)?.id}`);
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height), getComputedStyle(e).display]; };
      return { blocked, stick: r('#stick-move'), aim: r('#btn-aim'), jump: r('#btn-jump'), block: r('#btn-block'), hud: r('.bf-hud'), fs: !!document.fullscreenElement,
        x: window.__bf?.fighters?.()[0]?.x };
    });
    await tp('touchEnd', []);
    // Regression: a press at the top edge of the thumb zone keeps the ring below the HUD strip.
    const zoneTop = await page.evaluate(() => document.querySelector('#stick-zone').getBoundingClientRect().top);
    await tp('touchStart', [{ x: 40, y: zoneTop + 2, id: 1 }]);
    await page.waitForTimeout(80);
    info.topPress = await page.evaluate(top => {
      const r = document.querySelector('#stick-move').getBoundingClientRect();
      const hud = [...document.querySelectorAll('.bf-hud *')].filter(el => {
        const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
        return b.width && b.height && b.width < innerWidth * .9 && cs.visibility !== 'hidden' && +cs.opacity > 0 && !el.closest('[hidden]')
          && b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom;
      }).map(el => el.id || el.className);
      return { ringTop: Math.round(r.top), zoneTop: Math.round(top), overlaps: hud };
    }, zoneTop);
    await tp('touchEnd', []);
    if (info.topPress.ringTop < info.topPress.zoneTop || info.topPress.overlaps.length) process.exitCode = 1;
    // Crop smoothness: largest per-frame jump of the canvas window while the fighter jumps.
    const jumpBox = await page.locator('#btn-jump').boundingBox();
    const sampling = page.evaluate(() => new Promise(resolve => {
      const ys = []; const t0 = performance.now();
      const f = () => { const p = getComputedStyle(document.querySelector('#game canvas')).objectPosition.split(' ').map(parseFloat); ys.push(p[1]);
        if (performance.now() - t0 < 2500) requestAnimationFrame(f); else {
          let max = 0; for (let i = 1; i < ys.length; i++) max = Math.max(max, Math.abs(ys[i] - ys[i-1]));
          resolve({ frames: ys.length, maxStepPct: +max.toFixed(2), range: [Math.min(...ys), Math.max(...ys)] }); } };
      requestAnimationFrame(f);
    }));
    for (let i = 0; i < 4; i++) { await page.touchscreen.tap(jumpBox.x + jumpBox.width / 2, jumpBox.y + jumpBox.height / 2); await page.waitForTimeout(120); await page.touchscreen.tap(jumpBox.x + jumpBox.width / 2, jumpBox.y + jumpBox.height / 2); await page.waitForTimeout(450); }
    info.crop = await sampling;
    console.log(name, JSON.stringify(info), errors.length ? errors : '');
    await ctx.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
