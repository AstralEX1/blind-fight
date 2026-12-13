// Local, wallet-free UI journey. Run from game with node --import tsx scripts/loot-browser.ts.
// No test rewards or special flags in the app. The FHE UI fixture runs only after real play.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import type { Inventory } from '../src/loot/rewards';

const out = 'test-artifacts/loot';
await mkdir(out, { recursive: true });
const server = await createServer({ configLoader: 'native', envDir: false, cacheDir: out + '/vite',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await server.listen();
const origin = server.resolvedUrls!.local[0];
const browser = await chromium.launch({ args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist','--disable-background-timer-throttling'] });
const page = await browser.newPage({viewport: { width: 1366, height: 768 }});
const errors: string[] = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(15000);
await page.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
await page.addInitScript('window.__name = f => f');
const loc = (s: string) => page.locator(s);
const click = (s: string) => loc(s).first().click();
const action = (s: string) => click('#loot-panel footer [data-do=' + s + ']');
const saved = () => page.evaluate((): Inventory => JSON.parse(localStorage.getItem('bf.wardrobe.v1')!));
const look = () => page.evaluate(() => JSON.parse(localStorage.getItem('sealed.look.v1')!));
const snap = async (name: string) => {
  await page.waitForTimeout(450);
  await page.screenshot({path: out + '/' + name + '.png'});
};
const layout = async (name: string) => {
  for (const [width,height] of [[390,844],[844,390],[568,320],[320,568],[1366,768]]) {
    await page.setViewportSize({width,height});
    await snap(name + '-' + width);
    const errors = await page.evaluate(() => {
      const errors: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('#loot-panel[open],#loot-panel header,#loot-panel footer,#loot-panel footer button,.loot-content')) {
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth + 2) errors.push(el.className || el.tagName);
        if (el.tagName==='BUTTON' && !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) errors.push('blocked ' + el.textContent);
      }
      return errors;
    });
    assert.deepEqual(errors, [], name + ' at ' + width + ': ' + errors.join(', '));
  }
};
async function draft() {
  await click('.bf-cards .cv');
  // Some rounds go directly to another draft with its own lock button.
  const lock = await loc('.bf-lock').elementHandle();
  await lock.click();
  await lock.waitForElementState('hidden');
}
try {
  await page.goto(origin + '?practice=1&lat=0&seed=642&nolf&speed=5');
  await loc('#open-collection').waitFor({timeout:60000});
  await page.evaluate(() => document.fonts.ready);
  await snap('menu');
  await click('#open-collection');
  await click('#btn-chests');
  assert.equal(await loc('.loot-rates article').count(),4);
  await snap('chances');
  await action('close');
  await click('#btn-play');
  await click('.bf-kit');
  await click('.bf-kit-lock');
  await draft();
  await loc('#loot-panel[open]').waitFor({timeout:90000});
  assert.equal((await saved()).earned,1);
  assert.equal((await saved()).pending[0].tier,'legendary');
  assert.deepEqual((await saved()).owned,['hat:cap','body:scarf']);
  console.log('First scored fight passed');
  await layout('first-chest');
  await action('open');
  await loc('.loot-card').first().waitFor();
  assert.equal(await loc('.loot-card').count(),6);
  assert.equal((await saved()).owned.length,8);
  await layout('reveal');
  await action('set');
  assert.equal(await loc('.loot-card[aria-pressed=true]').count(),6);
  assert.ok(['aurora','solstice'].includes((await look()).finish));
  await snap('equipped');
  await action('close');
  await loc('#pause-fight:visible').waitFor();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('bf.wardrobe.v1')!).earned >= 2, null, {timeout:90000});
  assert.equal((await saved()).pending.length,1);
  console.log('Second scored fight passed');
  await snap('second-receipt');
  // Play the full match with actual card buttons. The local training player stands still.
  const finish = Date.now() + 300000;
  while (Date.now() < finish && !await loc('.bf-settle').count()) {
    if (await loc('.bf-cards .cv:visible').count()) await draft();
    else if (await loc('#pause-fight:visible').count()) {
      await click('#pause-fight');
      await click('#loot-paused');
      await page.keyboard.press('Escape');
      await loc('#loot-panel').waitFor({state:'hidden'});
      assert.equal(await loc('#practice-pause[open]').count(),1);
      await click('#resume-fight');
      break;
    } else await page.waitForTimeout(120);
  }
  while (Date.now() < finish && !await loc('.bf-settle').count()) {
    if (await loc('.bf-cards .cv:visible').count()) await draft();
    else await page.waitForTimeout(180);
  }
  await loc('.bf-settle.done #loot-results:visible').waitFor({timeout:45000});
  const earned = (await saved()).earned;
  assert.ok(earned >= 12 && earned <= 18, 'one per scored fight, got ' + earned);
  await snap('result');
  // A chest must stay reachable alongside the rematch and menu on small phones.
  for (const [width,height] of [[520,320],[568,320],[390,844],[1366,768]]) {
    await page.setViewportSize({width,height});
    await snap('result-actions-' + width);
    const actions = loc('.bf-sbtns button:visible');
    assert.equal(await actions.count(), 3);
    const clipped = await actions.evaluateAll(buttons => buttons.filter(el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      return r.width < 44 || r.height < 44 || r.left < -1 || r.right > innerWidth+1 ||
        r.top < -1 || r.bottom > innerHeight+1 || el.scrollWidth > el.clientWidth+2 || !el.contains(hit);
    }).map(el => el.id));
    assert.deepEqual(clipped, [], 'Result controls at ' + width);
    assert.match(await loc('#loot-results').getAttribute('aria-label') ?? '', /^Open .*chest/i);
  }
  await click('#loot-results');
  await click('#loot-panel .loot-close');
  await page.reload();
  await loc('#open-collection').waitFor({timeout:60000});
  assert.equal((await saved()).pending.length, earned - 1);
  await click('#open-collection');
  await click('#btn-chests');
  await action('all');
  await loc('.loot-card').first().waitFor();
  assert.equal((await saved()).pending.length,0);
  await snap('bulk');
  await action('close');
  console.log('Full match, pause, reload and bulk opening passed, fights:', earned);
  // Fixture checks only presentation and local inventory. D5 itself is tested by ChestBridge.ts.
  await page.evaluate(async () => {
    const path = '/src/loot/store.ts';
    const { wardrobe } = await import(path);
    await wardrobe.grant({ source: 'deal', finish: 'aurora' });
    await wardrobe.grant({ source: 'hit', finish: 'taxi' });
  });
  await click('#open-collection');
  await click('#btn-chests');
  await click('.loot-picker [data-tier=legendary]');
  await layout('fhe-draw');
  await action('open');
  await loc('[data-gear="finish:aurora"]').waitFor();
  await snap('fhe-items');
  await action('next');
  assert.match(await loc('.loot-kicker').innerText(), /FHE.*secret hit/i);
  await snap('fhe-hit');
  await action('open');
  await loc('[data-gear="finish:taxi"]').waitFor();
  await action('close');
  await click('#open-collection');
  await click('#btn-customize');
  await click('[data-tab=finish]');
  await snap('collection');
  const before = await look();
  // Credit enough cosmetic shards for any single locked item, without touching gameplay balances.
  await click('[data-tab=hat]');
  const locked = loc('.bld-tile.locked').first();
  const id = await locked.getAttribute('data-id');
  await locked.click();
  assert.deepEqual(await look(),before);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('bf.wardrobe.v1')!);
    state.shards = 900;
    localStorage.setItem('bf.wardrobe.v1',JSON.stringify(state));
  });
  await click('#bld-random');
  await snap('unlock');
  await action('buy');
  await loc('#loot-panel').waitFor({state:'hidden'});
  assert.ok((await saved()).owned.includes('hat:' + id));
  assert.ok((await saved()).shards < 900);
  assert.equal((await look()).hat,id);
  assert.deepEqual(errors,[]);
  console.log('FHE presentation, locked preview and shard unlock passed');
} catch (e) {
  await snap('failure');
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  await server.close();
}
