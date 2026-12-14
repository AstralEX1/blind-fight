// From game/: node scripts/rotate-render-test.mjs (Node 22.23+, Vite dev hooks).
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { realpathSync } from 'node:fs';

const server = await createServer({
  configLoader: 'native', cacheDir: 'test-artifacts/rotate-cache',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false,
    fs: { allow: [process.cwd(), '../assets', realpathSync('node_modules')] } },
});
let browser;
try {
  await server.listen();
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
  const portrait = { width: 390, height: 844 };
  const page = await browser.newPage({ viewport: portrait, hasTouch: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto(origin + '?practice=1&nolf&lat=0&seed=642');
  await page.locator('#btn-play').tap();
  await page.locator('.bf-draft:not(.dealing)').waitFor();
  await page.evaluate(async () => { if (document.fullscreenElement) await document.exitFullscreen(); });
  await page.waitForFunction(() => Number(document.querySelector('.bf-timer b')?.textContent) > 0);
  await page.locator('.bf-cards .cv').first().tap();
  await page.locator('.bf-lock').tap();
  await page.locator('#rotate').waitFor();
  await page.evaluate(() => {
    const game = window.__game, arena = game.scene.getScene('arena');
    const renderer = game.renderer, render = renderer.render;
    window.draws = 0;
    renderer.render = function (...args) {
      if (args[0] === arena) window.draws++;
      return render.apply(this, args);
    };
  });
  const samples = [];
  for (const stage of ['intro', 'fight', 'paused']) {
    await page.setViewportSize(portrait);
    await page.locator('#rotate').waitFor();
    const sample = await page.evaluate(async () => {
      const game = window.__game, arena = game.scene.getScene('arena');
      const state = () => JSON.stringify([arena.phase, arena.phaseT, window.__bf.fighters()]);
      const before = state(), frame = game.loop.frame, draws = window.draws;
      await new Promise(resolve => setTimeout(resolve, 600));
      return { map: arena.map.name, phase: arena.phase, stable: before === state(),
        frames: game.loop.frame - frame, renders: window.draws - draws };
    });
    console.log(stage, sample);
    samples.push(sample);
    assert.equal(sample.phase, stage === 'intro' ? 'intro' : 'fight');
    assert(sample.stable && sample.frames > 0 && await page.locator('#rotate').isVisible());
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('#rotate').waitFor({ state: 'hidden' });
    const draws = await page.evaluate(() => window.draws);
    await page.waitForFunction(n => window.draws > n + 1, draws, { timeout: 3000 });
    if (stage === 'intro') await page.locator('#pause-fight').waitFor();
    if (stage === 'fight') await page.locator('#pause-fight').tap();
    if (stage === 'paused') {
      await page.locator('#practice-pause[open]').waitFor();
      await page.locator('#resume-fight').tap();
      await page.locator('#practice-pause').waitFor({ state: 'hidden' });
    }
  }
  assert.deepEqual(errors, []);
  assert(samples.every(s => s.renders === 0), 'Arena must not draw behind the opaque rotate prompt');
} finally {
  await browser?.close();
  await server.close();
}
