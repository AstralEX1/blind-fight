// UI fixture. The contract tests separately cover encryption on the local FHEVM.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const app = await createServer({ envDir:false, cacheDir:'test-artifacts/read/vite',
  server:{ host:'127.0.0.1', port:0, watch:null, hmr:false } });
await app.listen();
const browser = await chromium.launch();
try {
  const url = app.resolvedUrls!.local[0];
  await mkdir('test-artifacts/read', { recursive:true });
  const page = await browser.newPage({ reducedMotion:'reduce', viewport:{width:1320,height:800} });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => {
    if (!r.request().url().startsWith(url)) return r.abort();
    if (r.request().isNavigationRequest()) return r.fulfill({ contentType: 'text/html', body:'<!doctype html><body></body>' });
    return r.continue();
  });
  await page.addInitScript('window.__name = f => f');
  await page.goto(url + 'read-component');
  await page.evaluate(async () => {
    const [, { FlowView }, { FlowModel }, { FACT_BIT }, { ChainLedger }] = await Promise.all(
      ['/src/style.css','/src/flow/view.ts','/src/flow/model.ts','/src/sim/carddata.ts','/src/chain/chain-ledger.ts'].map(path => import(path)));
    await import('/src/ui/' + 'title.css');
    const model = new FlowModel('?practice=1&lat=0', 13);
    await model.matchReady;
    const view = new FlowView({ autoplay:false, sound(){} });
    view.attach(model);
    const ids = ['upg_blink','upg_leech','upg_huge','upg_ricochet'];
    model.picks.set(2,'mis_skeet');
    // No rival-picked index is supplied, only offers and public KO facts.
    Object.assign(model.match.pools, { vulnerability:[0,1,2], vulnerability2:[3,4,5] });
    const draft = (r: number, secret = false) => {
      model.match.round = r;
      void view.choose({ cat:secret ? 'vulnerability' : 'upgrade', key:secret ? 4 : r, ids:secret ? model.match.privateHand(4, 'vulnerability') : ids,
        round:r, secs:40, worldName:'Grasslands' });
    };
    const report = (names: string[], hints: unknown[]) => {
      const mask = names.reduce((m, key) => m | (1 << FACT_BIT[key]), 0);
      model.hints.set(2, { round:2, kills:1, bits:[], since:0, state:'pending',
        recs:[{killer:1,victim:0,selfOut:false,mask}, {killer:0,victim:1,selfOut:false,mask}] });
      model.onChain({t:'hint.ready', round:2, hints});
    };
    const hit = (names = ['CLOSE']) => report(names, [{kill:1,role:'killer',vulnHit:true}]);
    Object.assign(window,{ model, view, report, hit, draft, ChainLedger, FlowModel });
    draft(3);
    await document.fonts.ready;
  });
  const ticker = page.locator('.bf-ticker');
  const linked = page.locator('.bf-read-trigger b');
  assert.equal(await linked.count(), 0);
  await page.evaluate(() => (window as any).hit(['VICTIM_AIR']));
  assert.match(await ticker.innerText(), /2 possible/i);
  assert.equal(await linked.count(), 1, 'a shared trigger across both remaining cards');
  await page.evaluate(() => (window as any).hit(['VICTIM_AIR','CLOSE']));
  assert.equal(await linked.count(), 0, 'multi-fact hit cannot force a single cause');
  for (const h of [[],[{kill:1,role:'killer'}],[{kill:0,role:'killer',vulnHit:false}]]) {
    await page.evaluate(hints => (window as any).report(['CLOSE'], hints), h);
    assert.match(await ticker.innerText(), /No reading/i);
    assert.equal(await linked.count(), 0);
  }
  await page.evaluate(() => { const w=window as any; w.model.picks.set(2,'mis_brawler'); w.hit(); });
  assert.match(await ticker.innerText(), /Glass Jaw/i);
  assert.match(await linked.innerText(), /LINK/);
  assert.match(await ticker.innerText(), /Up close/i);
  assert.equal(await page.locator('.is-picked').count(), 0);
  for (const [width,height] of [[1320,800],[390,844],[844,390],[320,640]]) {
    await page.setViewportSize({width,height});
    if (width < 900) {
      const label = await ticker.locator('h3').evaluate(node => getComputedStyle(node, '::after').content);
      assert.match(label, /READ 1\/3/);
    }
    await page.screenshot({ path:'test-artifacts/read/draft-'+width+'.png', animations:'disabled' });
    await ticker.click();
    await page.locator('.bf-ticker.open .bf-options').first().waitFor();
    assert.equal(await ticker.locator('s').count(), 2);
    assert.match(await ticker.innerText(), /Glass Jaw/i);
    const layout = await page.evaluate(() => {
      const rect = (q: string) => document.querySelector(q)!.getBoundingClientRect();
      const a = rect('.bf-ticker'), mark = rect('.bf-read-trigger');
      return a.x >= 0 && a.right <= innerWidth+1 && a.top >= 0 && a.bottom <= innerHeight+1 && mark.right <= a.right + 1;
    });
    assert.ok(layout, 'read layout '+width);
    await page.screenshot({ path:'test-artifacts/read/clues-'+width+'.png', animations:'disabled' });
    await page.keyboard.press('Escape');
  }
  await ticker.click();
  assert.match(await ticker.innerText(), /Up close fits both Brawler/i);
  assert.equal(await page.locator('.bf-cards .is-picked').count(),0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).draft(3, true));
  const clue = page.locator('.bf-head .bf-clue');
  assert.match(await clue.innerText(), /Simulated clue · Hit · Up close/);
  await page.keyboard.press('1');
  assert.equal(await page.locator('.bf-cards .is-picked').count(), 1);
  assert.ok(await clue.isVisible(), 'the card preview must not replace the clue');
  await page.evaluate(() => (window as any).report(['CLOSE'], []));
  assert.match(await clue.innerText(), /Unavailable/);
  await page.evaluate(() => (window as any).hit());
  assert.match(await clue.innerText(), /Hit · Up close/);
  await page.evaluate(() => (window as any).draft(4));
  assert.match(await clue.innerText(), /New weakness/);
  await page.evaluate(() => {
    const w = window as any;
    w.draft(5);
    w.hit();
  });
  assert.equal(await linked.count(),0, 'first half arrival cannot affect second hand');
  assert.doesNotMatch(await ticker.textContent() ?? '', /Glass Jaw/i);
  await page.evaluate(() => {
    const w = window as any;
    w.model.pvp = true;
    w.draft(3);
    w.hit();
  });
  assert.equal(await linked.count(),0, 'classic rooms never provide this read');
  assert.equal(await clue.count(), 0);
  await page.evaluate(() => {
    const w = window as any;
    w.view.closeScreen();
    const ledger = new w.ChainLedger({address:'0x'+'1'.repeat(40)}, {client:async () => {throw Error('Unexpected SDK start');}});
    const model = new w.FlowModel('', 17, {ledger});
    w.view.attach(model);
    w.view.settlement({ wins:[4,2], again(){} });
    model.onChain({t:'outcome.ready', winner:0, draw:false});
  });
  assert.equal(await page.locator('#bf-verdict').isVisible(), false, 'a sealed duel still waits for settlement');
  assert.doesNotMatch(await page.locator('#bf-verify').innerText(), /verified/i);
  await page.evaluate(() => {
    const model = (window as any).view.model;
    model.onChain({t:'settled', winner:0, draw:false});
    model.onChain({t:'breakdown.private', mine:{total:24,vulnPts:2,missionPts:4,bonus:2,paidHitsOn:1}});
    model.onChain({t:'card.ready',kind:'intrigue',round:6,card:'int_final_blow'});
  });
  await page.waitForFunction(() => document.querySelector('[data-c=total0]')?.textContent === '20');
  assert.equal(await page.locator('[data-c=vuln0]').textContent(),'−2');
  assert.equal(await page.locator('#bf-verdict').innerText(), 'YOU WIN');
  assert.match(await page.locator('#bf-verify').innerText(), /Score verified on chain/);
  assert.equal(await page.locator('[data-c=total1]').textContent(),'Sealed');
  assert.equal(await page.locator('#bf-again').isVisible(),false);
  assert.equal(await page.locator('#league-home').isVisible(),true);
  assert.doesNotMatch(await page.locator('.bf-settle').innerText(), /bot practice|simulated/i);
  await page.screenshot({ path:'test-artifacts/read/score-320.png', animations:'disabled' });
  assert.deepEqual(errors,[]);
  console.log('PASS private draft, ambiguous and late clues, owner-only result, four viewports');
} finally {
  await browser.close();
  await app.close();
}
