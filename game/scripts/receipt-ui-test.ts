// Component test, not a Sepolia run. Inject SDK events into the browser adapter; never activate a wallet.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

process.env.VITE_BLINDFIGHT_ADDRESS = '0x' + '1'.repeat(40);
const app = await createServer({ envDir: false, cacheDir: 'test-artifacts/open/vite', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await app.listen();
const browser = await chromium.launch();
try {
  const url = app.resolvedUrls!.local[0];
  await mkdir('test-artifacts/open', { recursive: true });
  for (const [width, height] of [[1280, 800], [390, 844], [844, 390]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => {
      if (!r.request().url().startsWith(url)) return r.abort();
      if (r.request().isNavigationRequest()) return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      return r.continue();
    });
    await page.addInitScript('window.__name = (f) => f;'); // tsx may wrap functions in page.evaluate.
    await page.goto(url + 'component-test');
    await page.evaluate(async () => {
      const [, { FlowView }, { FlowModel }, { dealTable }] = await Promise.all(
        ['/src/style.css', '/src/flow/view.ts', '/src/flow/model.ts', '/src/sim/carddata.ts'].map(path => import(path)));
      const model = new FlowModel('?practice=1&lat=0');
      await model.matchReady;
      const view = new FlowView({ autoplay: false, sound() {} });
      view.attach(model);
      const ids = dealTable('vulnerability').slice(0, 3).map((c: { id: string }) => c.id);
      Object.assign(window, { view, FlowModel, dealTable });
      // Do not start the resolve beat: a PvP peer can still be choosing.
      void view.choose({ cat: 'vulnerability', ids, key: 1, round: 2, secs: 40, worldName: 'Grasslands', onboard: [] });
      await document.fonts.ready;
    });
    const choose = async (index: number) => {
      const card = page.locator('.bf-cards .cv').nth(index);
      if (width < 1000) await card.tap(); else await card.click();
      const status = await page.locator('.bf-status').innerText();
      assert.ok(status.includes(await card.locator('.cv-name').innerText()));
      assert.match(status, width < 1000 ? /tap lock in/i : /enter to lock in/i);
    };
    await choose(0);
    await choose(1);
    const privateName = await page.locator('.bf-cards .cv.is-picked .cv-name').innerText();
    assert.equal(await page.locator('.lock-stamp, .is-sealed').count(), 0);
    await page.waitForFunction(() => Number(document.querySelector('.bf-timer b')?.textContent) > 0);
    await page.screenshot({ path: `test-artifacts/open/draft-${width}.png`, animations: 'disabled' });
    // The selected face must still show its points. The draft scrollport must not cut off Hints.
    const overlap = await page.evaluate(() => {
      const issues: string[] = [];
      const area = document.querySelector('.bf-body')!.getBoundingClientRect();
      const hints = document.querySelector('.bf-ticker h3')!.getBoundingClientRect();
      if (hints.left < area.left - 1 || hints.right > area.right + 1) issues.push(`Hints ${hints.left} outside ${area.left}..${area.right}`);
      const face = document.querySelector('.cv.is-picked .cv-front')!;
      if (face.querySelector('.cv-key')) issues.push('Selected card shows a pick number');
      const score = face.querySelector('.cv-num')!.getBoundingClientRect();
      const flip = face.closest('.cv-flip')!;
      const badge = getComputedStyle(flip, '::after');
      const bounds = flip.getBoundingClientRect();
      const x = bounds.right - parseFloat(badge.right) - parseFloat(badge.width);
      const y = bounds.top + parseFloat(badge.top) + parseFloat(badge.height);
      if (badge.content !== 'none' && Number(badge.opacity) > 0 && x < score.right && y > score.top) issues.push('Check covers the point value');
      return issues;
    });
    const lockChoice = async () => {
      const button = page.locator('.bf-lock');
      if (width < 1000) await button.tap(); else await button.click();
    };
    await lockChoice();
    assert.equal(await page.locator('.lock-stamp.is-sealed').count(), 0, 'the selected face remains visible while waiting');
    await page.evaluate(() => { void (window as any).view.beatSecretPick({ cat: 'vulnerability', slot: 1 }); });
    const lock = page.locator('.lock-stamp.is-sealed .cv-seal .cv-seal-mark');
    await lock.waitFor({ timeout: 1500 });
    assert.equal(await page.locator('.lock-stamp').count(), 1);
    assert.equal(await page.locator('.lock-stamp').getAttribute('data-hotkey'), '2');
    assert.match(await page.locator('.bf-head .bf-tag').innerText(), /private · simulated/i);
    assert.match(await page.locator('.lock-stamp .cv-back').innerText(), /locked\s+private card/i);
    assert.doesNotMatch(await page.locator('.lock-stamp .cv-back').innerText(), /confirmed|verified|encrypted/i);
    assert.equal(await lock.evaluate(el => getComputedStyle(el).animationName), width === 390 ? 'none' : 'bf-lock-stamp');
    await page.locator('.lock-stamp').evaluate(async el => {
      await Promise.all(el.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished));
    });
    // Fast reads update the player's HUD, not a second message over the draft.
    await page.evaluate(() => {
      const model = (window as any).view.model;
      model.lockSecret('vulnerability', 1);
      model.onChain({ t: 'card.ready', round: 1, kind: 'vulnerability', card: (window as any).dealTable('vulnerability')[1].id });
    });
    assert.equal(await page.locator('.bf-banner').count(), 0, 'the seal is the only private lock feedback');
    assert.equal(await page.locator('.bf-hud-me .bf-slot.known b').textContent(), privateName);
    const checkFit = async (count: number) => {
      const cards = page.locator('.bf-cards .cv');
      assert.equal(await cards.count(), count);
      const clipped = await cards.evaluateAll(nodes => nodes.flatMap(card => {
        const area = card.closest('.bf-body')!.getBoundingClientRect();
        const face = card.querySelector(card.classList.contains('is-sealed') ? '.cv-back' : '.cv-front')!;
        const box = face.getBoundingClientRect();
        if (box.top < area.top - 1 || box.bottom > area.bottom + 1 || box.left < area.left - 1 || box.right > area.right + 1 || face.scrollHeight > face.clientHeight + 1) {
          return [{ face: face.className, top: box.top, bottom: box.bottom, start: area.top, end: area.bottom, overflow: face.scrollHeight - face.clientHeight }];
        }
        return [];
      }));
      assert.deepEqual(clipped, [], `${width}: all ${count} cards fit the draft`);
    };
    await checkFit(3);
    await page.screenshot({ path: `test-artifacts/open/locked-${width}.png` });
    await page.evaluate(() => {
      const w = window as any;
      // Exercise the standard D5 labels. Kits have their own family names in offline practice.
      const chain = new w.FlowModel('');
      w.view.attach(chain);
      const ids = w.dealTable('upgrade').slice(0, 4).map((c: { id: string }) => c.id);
      ids.push('upg_double_shot');
      void w.view.choose({ cat: 'upgrade', ids, round: 4, secs: 25, worldName: 'Grasslands', onboard: [] });
    });
    if (width < 1000) {
      await choose(0);
      await lockChoice();
    } else {
      await page.keyboard.press('1');
      await page.keyboard.press('Enter');
    }
    assert.equal(await page.locator('.bf-cards .cv.is-picked:disabled').count(), 1);
    assert.equal(await page.locator('.lock-stamp, .is-sealed').count(), 0, 'public picks stay face up');
    const publicName = await page.locator('.bf-cards .cv.is-picked .cv-name').innerText();
    assert.equal(await page.locator('.bf-status').innerText(), `${publicName} locked in.`,
      'a locked pick must not prompt for a second tap');
    await page.locator('.bf-cards').evaluate(async el => {
      await Promise.all(el.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished));
    });
    await checkFit(5);
    assert.deepEqual(await page.locator('.bf-cards .cv-cat').allTextContents(), ['PASSIVE', 'PASSIVE', 'PASSIVE', 'ACTIVE', 'PASSIVE']);
    const conflicts = await page.locator('.bf-cards .cv-front').evaluateAll(faces => faces.flatMap(face => {
      const tag = face.querySelector('.cv-tag')?.getBoundingClientRect();
      const rules = face.querySelector('.cv-text')!.getBoundingClientRect();
      const top = face.querySelector('.cv-top')!;
      const problems: string[] = [];
      if (top.querySelector('.cv-key')) problems.push('Public card shows a pick number');
      if (tag && tag.height && tag.bottom > rules.top && tag.top < rules.bottom) problems.push('Skill tag covers rules');
      if (top.scrollWidth > top.clientWidth + 1) problems.push('Public card header overflows');
      return problems;
    }));
    await page.screenshot({ path: `test-artifacts/open/public-${width}.png`, animations: 'disabled' });
    assert.deepEqual([...overlap, ...conflicts], [], `${width}: card labels and hints`);
    // A delayed R3 report may fail while the R4 replacement pick is already on screen.
    if (width === 390) {
      await page.evaluate(() => {
        const w = window as any;
        const model = new w.FlowModel('');
        model.ledger.started = true;
        w.view.attach(model);
        const ids = w.dealTable('mission').slice(0, 4).map((c: { id: string }) => c.id);
        w.choice = null;
        void w.view.choose({ cat: 'mission', ids, key: 5, round: 4, secs: 2, worldName: 'Grasslands', onboard: [] })
          .then((answer: unknown) => { w.choice = answer; });
        model.ledger.onSdk('tx.failed', { jobId: 'r3', kind: 'tx', label: 'report r3', error: 'test timeout' });
        w.pausedModel = model;
        w.frozenClock = model.playClock();
      });
      await page.locator('.bf-fail').waitFor();
      await page.keyboard.press('2');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(3100);
      assert.ok(await page.evaluate(() => {
        const w = window as any;
        return w.choice === null && w.pausedModel.playClock() === w.frozenClock;
      }), 'no hidden selection or time-out under the retry dialog');
      await page.evaluate(() => (window as any).pausedModel.onChain({ t: 'chain.ok' }));
      await page.locator('.bf-fail').waitFor({ state: 'detached' });
      await choose(2);
      await lockChoice();
      assert.deepEqual(await page.evaluate(() => (window as any).choice), { slot: 2, auto: false });
      console.log('PASS R4 draft pauses across a blocking report timeout and accepts manual input after recovery');
    }
    await page.evaluate(() => {
      const w = window as any;
      const model = new w.FlowModel('');
      const ledger = model.ledger;
      if (ledger.kind !== 'chain') throw new Error('Missing test ledger');
      ledger.started = true;
      w.view.attach(model);
      w.emitSdk = ledger.onSdk.bind(ledger);
      w.emitSdk('match.created', { matchId: '7' });
      model.banner('hint', true, 'Previous hint', 'test');
      w.view.settlement({ wins: [4, 2], again() {} });
      model.banner('hint', true, 'Late hint', 'test');
      w.emitSdk('outcome.ready', { outcome: 2, verified: false });
      w.tx = (status: string, block?: number) => w.emitSdk('tx.progress', { operation: 'settle', hash: '0x' + '2'.repeat(64), status, block });
      w.tx('submitted');
    });
    assert.ok(await page.locator('#bf-verdict').isVisible(), 'KMS verdict appears before settlement');
    assert.equal(await page.locator('#bf-verdict').innerText(), 'YOU LOSE');
    assert.equal(await page.locator('.bf-victory').count(), 0);
    assert.match(await page.locator('#bf-score-summary').innerText(), /Rounds 4–2/i);
    assert.equal(await page.locator('#bf-settle-title').innerText(), 'MATCH RESULT');
    assert.equal(await page.locator('#bf-verify').innerText(), 'Recording on chain…');
    assert.ok(await page.locator('#bf-verify[data-waiting] .bf-spin').isVisible());
    assert.equal(await page.locator('#bf-again').isVisible(), false, 'cannot abandon the pending settlement');
    assert.deepEqual(await page.locator('[data-row=total] td').allTextContents(), ['Sealed', 'Sealed']);
    assert.equal(await page.getByRole('link', { name: /Receipt/i }).count(), 1);
    assert.equal(await page.getByRole('button', { name: /^transactions$/i }).count(), 1);
    assert.equal(await page.locator('#bf-chain').isVisible(), false);
    assert.doesNotMatch(await page.locator('.bf-ledger').innerText(), /0x/i);
    assert.match(await page.locator('.bf-chip').innerText(), /submitted/i);
    await page.locator('#bf-receipt').click();
    const first = page.locator('.bf-txs li').first();
    assert.match(await first.innerText({ timeout: 2500 }), /submitted/i);
    assert.equal(await first.locator('a').getAttribute('href'), `https://sepolia.etherscan.io/tx/0x${'2'.repeat(64)}`);
    await first.locator('a').focus();
    await page.evaluate(() => {
      const w = window as any;
      w.tx('unknown');
      w.emitSdk('settled', { outcome: 1, verified: true, hash: '0x' + '2'.repeat(64) });
    });
    await page.locator('#bf-verdict').waitFor({ timeout: 1600 });
    assert.match(await page.locator('#bf-verdict').innerText(), /you win/i);
    assert.match(await page.locator('#bf-verify').innerText(), /score verified/i);
    assert.equal(await page.locator('.bf-banner').count(), 0, 'late hints never cover the result');
    assert.match(await first.innerText(), /unknown/i);
    const stateOnly = new URL((await page.locator('[data-public-receipt]').getAttribute('href'))!);
    assert.deepEqual([...stateOnly.searchParams.keys()], ['receipt', 'contract']);
    assert.equal(await page.locator('#bf-again').isEnabled(), true);
    await page.evaluate(() => {
      const w = window as any;
      w.tx('confirmed', 321);
      w.emitSdk('tx.progress', { operation: 'discloseBreakdown', hash: '0x' + '3'.repeat(64), status: 'submitted' });
    });
    await page.locator('.bf-txs li').nth(1).waitFor({ timeout: 1500 });
    assert.match(await first.innerText(), /confirmed.*321/i);
    assert.ok(await first.locator('a').evaluate(el => document.activeElement === el));
    assert.equal(await page.locator('.bf-txs li').count(), 2);
    const proof = new URL((await page.locator('[data-public-receipt]').getAttribute('href'))!);
    assert.equal(proof.searchParams.get('receipt'), '7');
    assert.equal(proof.searchParams.get('tx'), '0x' + '2'.repeat(64));
    assert.deepEqual([...proof.searchParams.keys()], ['receipt', 'contract', 'tx']);
    await page.evaluate(() => {
      const w = window as any;
      w.emitSdk('tx.progress', { operation: 'discloseBreakdown', hash: '0x' + '3'.repeat(64), status: 'failed', block: 322 });
      w.emitSdk('tx.failed', { jobId: 'b', label: 'discloseBreakdown', kind: 'tx', error: 'test-only failure' });
    });
    await page.locator('.bf-txs li').filter({ hasText: /failed/i }).waitFor({ timeout: 1500 });
    assert.equal(await page.locator('#bf-again').isVisible(), true);
    assert.equal(await page.locator('.bf-fail').count(), 0);
    assert.doesNotMatch(await page.locator('#bf-chain').innerText(), /test-only failure/);
    assert.match(await page.locator('#bf-score-summary').innerText(), /score details unavailable/i);
    assert.equal(await page.locator('[data-c=total0]').innerText(), '—');
    assert.equal(await page.locator('.bf-settle').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.locator('#bf-receipt').click();
    await page.evaluate(() => {
      const w = window as any;
      w.tx('unknown');
      w.emitSdk('breakdown.ready', {
        mine: { total: 18, vulnPts: 2, missionPts: 0, bonus: 0, paidHitsOn: 0 },
        bot: { total: 8, vulnPts: 0, missionPts: 0, bonus: 0, paidHitsOn: 1 },
      });
    });
    await page.locator('[data-c=total0]').filter({ hasText: /^\d+$/ }).waitFor({ timeout: 1500 });
    assert.deepEqual(await page.locator('[data-row=total] td').allTextContents(), ['16', '6'],
      '4–2 wins and a −2 penalty to the player whose weakness triggered');
    assert.equal(await page.locator('#bf-chain').isVisible(), false, 'late events must not reopen a receipt');
    assert.match(await page.locator('#bf-score-summary').innerText(), /round lead holds/i);
    assert.ok(await page.locator('[data-public-receipt]').isVisible(), 'receipt stays visible with transactions collapsed');
    assert.doesNotMatch(await page.locator('[data-row=mission]').innerText(), /kill/i);
    assert.match(await page.locator('#bf-verdict').innerText(), /you win/i);
    assert.equal(await page.locator('.bf-settle').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.screenshot({ path: `test-artifacts/open/result-component-${width}.png`, animations: 'disabled' });
    const visible = await page.locator('#bf-verdict, #bf-again, #bf-verify').evaluateAll(els => els.length === 3 && els.every(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight && box.height > 0;
    }));
    assert.ok(visible, `${width}: verdict, replay and verification fit after closing the receipt`);
    assert.equal(await page.locator('.bf-victory').count(), width === 390 ? 0 : 1,
      'a corrected win adds one spark set unless motion is reduced');

    // A reverted settle can reach the receipt list before the blocking retry dialog.
    await page.evaluate(() => {
      const w = window as any;
      const model = new w.FlowModel('');
      model.ledger.started = true;
      w.view.attach(model);
      w.emitSdk = model.ledger.onSdk.bind(model.ledger);
      w.emitSdk('match.created', { matchId: '8' });
      w.view.settlement({ wins: [3, 3], again() {} });
      w.emitSdk('outcome.ready', { outcome: 1, verified: false });
      w.tx('failed', 323);
    });
    const verify = page.locator('#bf-verify');
    const beforeDialog = await verify.innerText();
    await page.evaluate(() => (window as any).emitSdk('tx.failed', {
      jobId: 's', kind: 'tx', label: 'settle', error: 'test revert',
    }));
    assert.ok(await page.locator('dialog.bf-fail[open] [data-a=retry]').isVisible());
    assert.equal(await page.locator('#bf-verdict').innerText(), 'YOU WIN');
    assert.equal(await page.locator('#bf-again').isVisible(), false);
    assert.match(await verify.innerText(), /not recorded yet.*retry/i);
    assert.equal(beforeDialog, await verify.innerText());
    assert.equal(await page.locator('#bf-verify.ok, #bf-verify[data-waiting], #bf-verify .bf-spin').count(), 0);
    await page.evaluate(() => {
      const w = window as any;
      w.view.model.onChain({ t: 'chain.ok' });
      w.emitSdk('tx.progress', { operation: 'settle', hash: '0x' + '4'.repeat(64), status: 'submitted' });
    });
    assert.equal(await page.locator('.bf-fail').count(), 0);
    assert.equal(await verify.innerText(), 'Recording on chain…');
    assert.ok(await page.locator('#bf-verify[data-waiting] .bf-spin').isVisible());

    assert.deepEqual(errors, []);
    console.log(`PASS ${width}×${height}: practice stamp, receipt states, verified winner, late optional failure, stable focus`);
    await page.close();
  }
} finally { await browser.close(); await app.close(); }
