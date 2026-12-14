// Run from game/ with node --import tsx scripts/tx-ui-test.ts.
// Mount FlowView alone. Synthetic SDK events exercise the real ledger without activating a client.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import type { TxProgress } from '../src/chain/sdk/events';

const out = 'test-artifacts/tx';
const chip = '.bf-chip.tx-live';
const button = chip + ' button.tx-toggle';
const hash = (n: number) => ('0x' + n.toString(16).padStart(64, '0')) as `0x${string}`;
const explorer = (n: number) => 'https://sepolia.etherscan.io/tx/' + hash(n);

async function checkLayout(page: Page, phase: 'warmup' | 'draft' | 'fight') {
  const issues = await page.locator(button).evaluate((toggle, phase) => {
    const errors: string[] = [];
    const rect = toggle.getBoundingClientRect();
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    if (rect.width > Math.min(innerWidth * .8, 300) || rect.height > 56) errors.push('oversized toggle');
    if (rect.top < 0 || rect.right > innerWidth + 1 || innerWidth - rect.right > 40 ||
        rect.top > Math.max(120, innerHeight * .3)) errors.push('toggle outside upper right');
    if (phase === 'fight') {
      const bottom = Math.max(box('.bf-hud-bot').bottom, box('#score-1').bottom);
      if (rect.top < bottom - 1 || rect.top > bottom + 40) errors.push('toggle must sit just below the rival HUD');
    }
    if (phase === 'warmup') {
      const title = box('.bf-spar-label b');
      if (rect.right > title.left && rect.left < title.right && rect.top < title.bottom && rect.bottom > title.top)
        errors.push('toggle overlaps warmup title');
      const stage = box('.bf-deal-stage');
      if (rect.right > stage.left && rect.left < stage.right && rect.top < stage.bottom && rect.bottom > stage.top)
        errors.push('toggle overlaps the deal status');
    }
    if (!toggle.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)))
      errors.push('toggle cannot receive input');
    return errors;
  }, phase);
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: `${out}/${phase}-${width}.png`, animations: 'disabled' });
  assert.deepEqual(issues, [], `${width} ${phase} transaction indicator`);
}

await mkdir(out, { recursive: true });
process.env.VITE_BLINDFIGHT_ADDRESS = '0x' + '1'.repeat(40);
const app = await createServer({
  envDir: false, cacheDir: out + '/vite', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();
try {
  const url = app.resolvedUrls!.local[0];
  const browser = await chromium.launch();
  try {
    for (const [width, height] of [[1366, 768], [844, 390], [390, 844]]) {
      const touch = width < 1000;
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, serviceWorkers: 'block' });
      page.setDefaultTimeout(6000);
      let outside = 0, errors = 0;
      page.on('pageerror', () => { errors++; });
      await page.context().route('**/*', r => {
        if (!r.request().url().startsWith(url)) { outside++; return r.abort(); }
        if (!r.request().isNavigationRequest()) return r.continue();
        return r.fulfill({ contentType: 'text/html', body: `<!doctype html><body>
          <div id="hud" hidden>
            <div id="score"><div id="score-0" class="dots p0" data-side="own" data-player="YOU" data-points="0"></div>
              <div id="score-1" class="dots p1" data-side="rival" data-player="BOT" data-points="0"></div></div>
            <div id="world-chip"><span id="world-name">WORLD 1</span></div>
          </div></body>` });
      });
      await page.addInitScript('window.__name = f => f;');
      await page.goto(url + 'tx-component');
      await page.evaluate(async () => {
        const [, { FlowView }, { FlowModel }, { dealTable }] = await Promise.all(
          ['/src/style.css', '/src/flow/view.ts', '/src/flow/model.ts', '/src/sim/carddata.ts'].map(path => import(path)));
        const view = new FlowView({ autoplay: false, sound() {} });
        const model = new FlowModel('?seed=913');
        const ledger = model.ledger;
        if (ledger.kind !== 'chain' || ledger.started) throw Error('Expected an inactive fixture ledger');
        ledger.started = true; // Set the UI flag only. Never call activate().
        view.attach(model);
        view.warmup();
        Object.assign(window, { view, FlowModel, dealTable, ledger });
      });
      const emit = (tx: TxProgress) => page.evaluate(event => {
        (window as any).ledger.onSdk('tx.progress', event);
      }, tx);
      const toggle = page.locator(button);
      const list = page.locator(chip + ' .tx-list');
      const link = (n: number) => list.locator(`a[href="${explorer(n)}"]`);
      const open = async () => {
        if (touch) await toggle.tap(); else await toggle.click();
        await list.waitFor({ state: 'visible' });
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      };
      const closed = async () => {
        assert.ok(await list.evaluate(el => el.hasAttribute('hidden')));
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      };
      const first = { operation: 'createBotMatch', hash: hash(1) } as const;
      const second = { operation: 'draft', round: 1, hash: hash(2) } as const;
      const stage = page.locator('.bf-deal-stage');
      const direct = page.locator('.bf-spar-load > a');
      const tip = page.locator('.bf-spar-tip');
      assert.ok(await stage.evaluate(el => {
        const r = el.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2 && r.top < innerHeight / 4;
      }), 'Loading stage is centered above play');
      assert.equal(await direct.isVisible(), false, 'No explorer link before broadcast');
      const startup = (stage: string) => page.evaluate(stage => {
        (window as any).ledger.emit({ t: 'chain.startup', stage });
      }, stage);
      await startup('encrypting');
      assert.match(await stage.innerText(), /encrypting/i);
      const firstTip = await tip.innerText();
      await startup('funding');
      await startup('encrypted');
      assert.match(await stage.innerText(), /gas/i);
      await startup('funded');
      assert.match(await stage.innerText(), /sending.*sepolia/i);
      assert.equal(await toggle.count(), 0);
      await emit({ ...first, status: 'submitted' });
      await toggle.waitFor();
      await page.evaluate(async () => { await document.fonts.ready; });
      await closed();
      assert.equal(await toggle.getAttribute('data-status'), 'submitted');
      assert.equal(await link(1).getAttribute('data-status'), 'submitted');
      await checkLayout(page, 'warmup');
      assert.match(await stage.innerText(), /confirming/i);
      assert.equal(await direct.getAttribute('href'), explorer(1));
      assert.equal(await direct.getAttribute('target'), '_blank');
      assert.match(await direct.getAttribute('rel') ?? '', /noopener/);
      assert.equal(await tip.innerText(), firstTip);
      // Exercise native link activation, intercepting the click before navigation.
      await direct.evaluate(el => el.addEventListener('click', event => {
        event.preventDefault(); el.setAttribute('data-activated', 'yes');
      }, { once:true }));
      if (touch) await direct.tap(); else await direct.press('Enter');
      assert.equal(await direct.getAttribute('data-activated'), 'yes');
      await emit({ ...first, status: 'unknown' });
      assert.match(await stage.innerText(), /rechecking/i);
      if (!touch) {
        await page.waitForFunction(text => document.querySelector<HTMLElement>('.bf-spar-tip')?.innerText !== text,
          firstTip, {timeout: 8000});
        assert.ok(await direct.evaluate(el => el === document.activeElement), 'Tip rotation keeps link focus');
      }
      await page.emulateMedia({ reducedMotion:'reduce' });
      assert.deepEqual(await page.locator('.bf-warmup').evaluate(el => el.getAnimations({subtree:true}).map(a =>
        a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : a.id)), []);
      assert.equal(await toggle.getAttribute('data-status'), 'unknown');
      await page.evaluate(() => {
        const { view, dealTable } = window as any;
        const ids = dealTable('vulnerability').slice(0, 3).map((c: { id: string }) => c.id);
        void view.choose({ cat: 'vulnerability', ids, round: 1, secs: 60, worldName: 'Grasslands', onboard: [] });
      });
      await page.locator('.bf-draft:not(.dealing) .cv:enabled').first().waitFor();
      assert.equal(await tip.count(), 0);
      assert.equal(await direct.count(), 0);
      await page.emulateMedia({ reducedMotion:'no-preference' });
      await emit({ ...second, status: 'submitted' });
      await checkLayout(page, 'draft');
      await open();
      assert.equal(await link(1).getAttribute('data-status'), 'unknown');
      assert.equal(await link(1).getAttribute('target'), '_blank');
      assert.match(await link(1).getAttribute('rel') ?? '', /noopener/);
      await link(1).focus();
      await emit({ ...first, status: 'confirmed', block: 101 });
      await emit({ ...first, status: 'unknown' }); // Stale notification cannot undo confirmation.
      assert.equal(await link(1).getAttribute('data-status'), 'confirmed');
      assert.ok(await link(1).evaluate(el => el === document.activeElement));
      assert.equal(await toggle.getAttribute('data-status'), 'submitted', 'Late update displaced the latest transaction');
      await emit({ ...second, status: 'failed', block: 102 });
      assert.equal(await toggle.getAttribute('data-status'), 'failed');
      assert.equal(await link(2).getAttribute('data-status'), 'failed');
      assert.equal(await list.locator('a').count(), 2);
      assert.equal(await toggle.locator('.tx-total').textContent(), 'TX 2');
      await page.keyboard.press('Escape');
      await closed();
      assert.ok(await toggle.evaluate(el => el === document.activeElement), 'Escape restores toggle focus');
      await page.evaluate(() => {
        const { view } = window as any;
        view.closeScreen();
        document.getElementById('hud')!.hidden = false;
        view.showHud(true);
      });
      await emit({ operation: 'report', round: 1, hash: hash(3), status: 'confirmed', block: 103 });
      assert.equal(await toggle.getAttribute('data-status'), 'confirmed');
      await checkLayout(page, 'fight');
      await open();
      assert.ok(await list.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1;
      }), 'Open transaction list fits the viewport');
      for (const row of await list.locator('a').all()) {
        assert.ok(await row.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }), 'A transaction link must not be clipped by the HUD');
      }
      await page.screenshot({ path: `${out}/list-${width}.png`, animations: 'disabled' });
      if (touch) await page.touchscreen.tap(8, height - 8); else await page.mouse.click(8, height - 8);
      await closed();
      await page.evaluate(async () => {
        const { view, FlowModel } = window as any;
        const practice = new FlowModel('?practice=1&lat=0&seed=913');
        await practice.matchReady;
        view.attach(practice);
      });
      await emit({ ...second, hash: hash(4), status: 'submitted' });
      assert.equal(await page.locator('.tx-live, .tx-toggle, .tx-list').count(), 0, 'Practice cannot inherit live receipts');
      assert.match(await page.locator('.bf-chip').innerText(), /practice/i);
      assert.equal(outside, 0, 'Unexpected external requests');
      assert.equal(errors, 0, 'Unexpected page errors');
      await page.close();
      console.log(`PASS ${width}×${height} transaction history, controls and layout`);
    }
  } finally { await browser.close(); }
} finally { await app.close(); }
