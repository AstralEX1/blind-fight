// A real Phaser scene with a gated local deal. No network, session or signer.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

process.env.VITE_BLINDFIGHT_ADDRESS = '0x' + '1'.repeat(40);
const dir = 'test-artifacts/latency';
const receipt = JSON.parse(await readFile('../contracts/docs/d5-match.json', 'utf8')).receipts[0];
await mkdir(dir, { recursive: true });
const app = await createServer({
  envDir: false, cacheDir: dir + '/vite', logLevel: 'error',
  define: { 'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify('0x' + '1'.repeat(40)) },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const url = app.resolvedUrls!.local[0];
  for (const [width, height] of [[1360, 860], [844, 390], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 900, serviceWorkers:'block' });
    let errors = 0, outside = 0;
    page.on('pageerror', () => { errors++; });
    await page.route('**/*', r => {
      if (r.request().url().startsWith(url)) return r.continue();
      outside++;
      return r.abort();
    });
    await page.addInitScript('window.__name = (f) => f;');
    await page.goto(url + '?seed=913&onboard=0', {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => !!(window as any).__arena?.flow, null, {timeout: 20000});
    await page.evaluate(async () => {
      const w = window as any, a = w.__arena, m = a.flow.model;
      if (m.ledger.kind !== 'chain') throw Error('Missing test address');
      const other = new m.constructor('?practice=1&lat=0&seed=913');
      const match = await other.matchReady;
      m.activate = () => { m.ledger.started = true; };
      m.matchReady = new Promise(resolve => {
        w.deal = () => { m.match = match; resolve(match); };
      });
    });
    await page.locator('#btn-play').click();
    await page.locator('.bf-warmup').waitFor({ timeout: 1750 });
    assert.equal(await page.locator('.bf-timer').count(), 0);
    await page.locator('#touch').waitFor({ state: width < 900 ? 'visible' : 'hidden', timeout: 1500 });
    await page.evaluate(({tx, block}) => {
      const a = (window as any).__arena;
      a.flow.model.onChain({ t: 'match.setupSent' });
      a.flow.model.ledger.onSdk('tx.progress', { operation: 'createBotMatch', hash:tx, status:'confirmed', block });
      a.flow.model.onChain({ t: 'match.created' });
      if (a.phase !== 'warmup') throw Error('Warm-up must be playable');
    }, receipt);
    assert.match(await page.locator('.bf-deal-stage').innerText(), /shuffling/i);
    assert.equal(await page.locator('.bf-spar-load > a').getAttribute('href'), 'https://sepolia.etherscan.io/tx/' + receipt.tx);
    if (width < 900) assert.ok(await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const tip = box('.bf-spar-tip');
      return tip.top >= box('.bf-spar-load > a').bottom && tip.bottom < innerHeight * .36;
    }), 'Touch tips must stay below the transaction and above the platforms');
    assert.equal(await page.locator('#rotate').isVisible(), false);
    if (width < 900) {
      // Chromium only lets Playwright resize a window after leaving native fullscreen.
      await page.waitForFunction(() => document.fullscreenElement === document.documentElement, null, { timeout: 2000 });
      await page.evaluate(() => document.exitFullscreen());
    }
    if (width === 390) {
      for (const w of [320, 390]) {
        await page.setViewportSize({width:w, height:height});
        assert.ok(await page.evaluate(() => {
          const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
          const jump = box('#btn-jump');
          return box('#stick-move').right < jump.left && jump.right < box('#btn-aim').left;
        }), 'Thumb controls do not overlap in portrait');
      }
    }
    await page.keyboard.down('KeyD');
    await page.keyboard.press('Space');
    await page.waitForTimeout(550);
    await page.keyboard.up('KeyD');
    await page.screenshot({ path: dir + '/warmup-' + width + '.png' });
    const before = await page.evaluate(() => {
      const a = (window as any).__arena;
      const result = { active: a.world.time > 0, battle: a.battleN, reports: a.flow.model.hints.size };
      a.world.players[1].alive = false;
      a.world.players[1].deadAt = a.world.time;
      return result;
    });
    assert.deepEqual(before, { active: true, battle: 0, reports: 0 });
    await page.waitForFunction(() => (window as any).__arena.world.players.every((p:any) => p.alive), null, { timeout: 3200 });
    assert.deepEqual(await page.evaluate(() => (window as any).__bf.wins()), [0, 0]);
    await page.evaluate(() => (window as any).deal());
    await page.locator('.bf-draft:not(.dealing) .cv:enabled').first().waitFor({ timeout: 1000 });
    assert.equal(await page.locator('.bf-warmup').count(), 0);
    assert.equal(await page.locator('#touch').isVisible(), false);
    if (width === 390) await page.setViewportSize({width:844, height:390});
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', repeat:true})));
    assert.equal(await page.locator('.bf-cards .cv.is-picked').count(), 0, 'Held warm-up inputs cannot select a card');
    for (const category of ['mission','vulnerability']) {
      await page.locator(`.bf-cards[data-category="${category}"] .cv:enabled`).first().click();
    }
    await page.locator('.bf-draft .bf-lock:enabled').click();
    await page.waitForFunction(() => (window as any).__bf.phase() === 'fight');
    await page.waitForTimeout(850);
    await page.evaluate(() => {
      const a = (window as any).__arena, m = a.flow.model;
      if (a.battleN !== 1 || m.match.round !== 1 || m.hints.size) throw Error('Warm-up leaked into match');
      // Short local clip, repeated for the six buttons. The end-to-end journey covers real independent rounds.
      for (let r = 1; r <= 6; r++) {
        if (r > 1) {
          a.startBattle();
          a.phase = 'fight';
          for (let i = 0; i < 10; i++) a.update(i * 17, 17);
        }
        const winner = r % 2;
        a.highlights.finish(r, winner);
        m.match.roundWinners.push(winner);
      }
      m.match.wins = [3, 3];
      a.phase = 'over';
      a.flow.view.settlement({ wins:[3,3], again() {} });
    });
    await page.locator('.bf-round-recap').waitFor({ timeout: 2000 });
    assert.equal(await page.locator('[data-replay-round]').count(), 6);
    await page.locator('[data-replay-round="1"]').click();
    await page.waitForTimeout(180);
    await page.screenshot({ path: dir + '/replay-' + width + '.png' });
    assert.equal(await page.locator('[data-replay-round="1"]').getAttribute('aria-pressed'), 'true');
    if (width < 900) {
      for (const w of [667, 640, 844]) {
        await page.setViewportSize({width:w, height:375});
        assert.ok(await page.evaluate(() => {
          const menu = document.querySelector('.bf-round-recap nav')!.getBoundingClientRect();
          const buttons = document.querySelector('.bf-settle .bf-sbtns')!.getBoundingClientRect();
          return menu.right <= buttons.left || menu.bottom <= buttons.top;
        }), 'Replay controls overlap at narrow widths');
      }
    }
    await page.locator('#bf-receipt').click();
    assert.equal(await page.locator('#bf-chain').isVisible(), true);
    await page.locator('[data-toggle-replay]').click();
    assert.equal(await page.locator('#bf-receipt').getAttribute('aria-expanded'), 'false');
    await page.locator('#bf-receipt').click();
    assert.equal(await page.locator('#bf-chain').isVisible(), true);
    await page.locator('#bf-receipt').click();
    assert.equal(await page.locator('.bf-ledger').isVisible(), true);
    await page.locator('[data-toggle-replay]').click();
    assert.equal(await page.locator('#bf-verdict').isVisible(), false);
    const control = page.locator(width === 1360 ? '[data-toggle-replay]' : '[data-replay-round="1"]');
    await control.focus();
    assert.ok(await control.evaluate(el => el === document.activeElement));
    const outcome = width === 390 ? 0 : 1;
    await page.evaluate(outcome => (window as any).__arena.flow.model.ledger.onSdk('outcome.ready', {
      outcome, winner: outcome ? 'me' : 'draw', signatures: 3, verified: false,
    }), outcome);
    assert.ok(await page.locator('#bf-verdict').isVisible(), 'decryption replaces highlights immediately');
    assert.equal(await page.locator('#bf-verdict').innerText(), outcome ? 'YOU WIN' : 'DRAW');
    assert.equal(await page.locator('.bf-victory').count(), outcome ? 1 : 0);
    const earlyFocus = await page.evaluate(() => document.activeElement?.id);
    assert.equal(await page.locator('#bf-verify').innerText(), 'Recording on chain…');
    assert.doesNotMatch(await page.locator('#bf-verify').innerText(), /verified/i);
    await page.screenshot({ path: dir + '/pending-' + width + '.png', animations: 'disabled' });
    const hash = '0x' + '2'.repeat(64);
    await page.evaluate(hash => (window as any).__arena.flow.model.ledger.onSdk('tx.progress', {
      operation: 'settle', hash, status: 'confirmed', block: 321,
    }), hash);
    assert.equal(await page.locator('#bf-verify').innerText(), 'Recording on chain…', 'mining alone is not verification');
    const settled = width === 1360 ? 2 : outcome;
    await page.evaluate(({ outcome, hash }) => (window as any).__arena.flow.model.ledger.onSdk('settled', {
      outcome, hash, verified: true,
    }), { outcome: settled, hash });
    assert.match(await page.locator('#bf-verify.ok').innerText(), /✓\s*Score verified on chain/);
    assert.equal(await page.locator('#bf-verdict').innerText(), ['DRAW', 'YOU WIN', 'YOU LOSE'][settled]);
    assert.equal(await page.locator('.bf-victory').count(), settled === 1 ? 1 : 0);
    assert.equal(earlyFocus, 'bf-receipt', 'removing the recap must keep focus on the result screen');
    assert.equal(await page.locator('.bf-round-recap').count(), 0);
    assert.equal(await page.locator('.bf-ledger').isVisible(), true);
    assert.equal(errors, 0);
    assert.equal(outside, 0);
    await page.close();
    console.log('PASS playable warm-up, clean draft, highlight controls and verified settlement', width);
  }
} finally {
  await browser.close();
  await app.close();
}
