// Local, wallet-free UI journey. Run from game with node --import tsx scripts/loot-browser.ts.
// Exercise controlled knockouts and end-of-match rewards with the regular game UI.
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
  await page.goto(origin + '?practice=1&lat=0&seed=642&nolf');
  await loc('#open-collection').waitFor({timeout:60000});
  await page.evaluate(() => document.fonts.ready);
  await snap('menu');
  await click('#open-collection');
  await click('#btn-chests');
  assert.equal(await loc('.loot-rates article').count(),4);
  await snap('chances');
  await action('close');
  await click('#btn-play');
  for (const category of ['mission']) {
    const row = loc(`.bf-draft[data-category="${category}"]:not(.locked)`);
    await row.locator('.bf-cards .cv:enabled').first().click();
    await row.locator('.bf-lock:enabled').click();
  }
  const snapshots = new Set<string>();
  const finish = Date.now() + 90000;
  // Deterministic KO fixtures exercise the real end-of-battle path, including the shared cap.
  while (Date.now() < finish && !await loc('.bf-settle').count()) {
    if (await loc('.bf-draft:not(.locked):not(.dealing) .cv:enabled').count()) {
      await draft();
      continue;
    }
    const outcome = await page.evaluate(() => {
      const a = (window as any).__arena;
      if (a.phase === 'intro') a.introLen = 0;
      if (a.phase !== 'fight') return;
      if (a.battleN === 1 && a.world.players.some((p:any) => p.weapon || p.stats.starter)) throw Error('Armed on spawn');
      if (document.querySelector('#loot-panel[open]') || JSON.parse(localStorage.getItem('bf.wardrobe.v1') ?? '{}').earned)
        throw Error('Rewards before settlement');
      const victim = a.flow.round === 2 ? 0 : 1;
      const player = a.world.players[victim];
      Object.assign(player, {alive:false, hp:0, deadAt:a.world.time});
      a.world.kills.push({killer:1-victim, victim, tick:1, cause:'melee', mask:1023, selfOut:false});
      const sounds: string[] = [];
      const play = a.sound.play;
      a.sound.play = function(key: string, ...args: unknown[]) {
        sounds.push(key);
        return play.call(this,key,...args);
      };
      try {
        a.handleEvents([{t:'jump',p:victim,kind:'air',x:player.x,y:player.y},
          {t:'land',p:victim,speed:400,x:player.x,y:player.y},
          {t:'death',p:victim,vx:0,vy:0,selfOut:false}]);
      } finally { a.sound.play = play; }
      return { battle:a.battleN, insured:a.flow.model.planned.get(6) === 'int_insurance',sounds };
    });
    if (outcome) {
      const kind = outcome.battle === 3 && outcome.insured ? 'saved' : [3,4].includes(outcome.battle) ? 'loss' : outcome.battle <= 5 ? 'gain' : '';
      // Only the card trigger should play a sound, with no jump, landing or KO jingle.
      assert.deepEqual(outcome.sounds.map(key => key.replace(/_[0-9]+$/, '')),
        kind ? [kind === 'gain' ? 'coin_stake' : kind === 'saved' ? 'card_land' : 'ui_error'] : []);
      if (kind) {
        const cue = loc('.bf-card-cue.' + kind);
        await cue.locator('.bf-turn').waitFor({timeout:1200});
        if (kind !== 'saved') assert.match(await cue.innerText(), kind === 'gain' ? /[+]2/ : /[−-]2/);
        if (!snapshots.has(kind)) {
          assert.equal(await cue.evaluate(el => getComputedStyle(el).animationDuration),'2.46s');
          await snap(kind);
          snapshots.add(kind);
        }
        if (outcome.battle === 2) {
          await page.waitForTimeout(1450);
          assert.ok(await cue.isVisible());
          assert.equal(await loc('.bf-draft').count(),0);
        }
      } else assert.equal(await loc('.bf-card-cue.gain').count(),0);
      await page.evaluate(() => {
        const a=(window as any).__arena;
        if (a.phase==='dying') a.phaseT=1.5;
      });
    }
    await page.waitForTimeout(90);
  }
  assert.ok(snapshots.has('gain') && snapshots.has('loss'));
  await loc('.bf-settle.done #loot-results:visible').waitFor({timeout:15000});
  const earned = (await saved()).earned;
  assert.equal(earned,5);
  assert.equal((await saved()).pending[0].tier,'legendary');
  assert.deepEqual((await saved()).owned,['hat:cap','body:scarf']);
  // A chest from another match belongs to the collection, outside this result.
  await page.evaluate(async () => {
    const path='/src/loot/store.ts';
    const { wardrobe } = await import(path);
    await wardrobe.grant();
  });
  assert.match(await loc('#loot-results').getAttribute('aria-label') ?? '', /5 chest/i);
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
  assert.match(await loc('#loot-panel [data-do=all]').innerText(), /5/);
  await layout('first-chest');
  await action('open');
  await loc('.loot-card').first().waitFor();
  assert.equal(await loc('.loot-card').count(),2);
  assert.equal((await saved()).owned.length,4);
  await layout('reveal');
  await action('set');
  assert.equal(await loc('.loot-card[aria-pressed=true]').count(),2);
  assert.ok(['aurora','solstice'].includes((await look()).finish));
  await snap('equipped');
  await action('close');
  await page.reload();
  await loc('#open-collection').waitFor({timeout:60000});
  assert.equal((await saved()).pending.length, earned);
  await click('#open-collection');
  await click('#btn-chests');
  await action('all');
  await loc('.loot-card').first().waitFor();
  assert.equal((await saved()).pending.length,0);
  await snap('bulk');
  await action('close');
  console.log('Full match, private cues, reload and bulk opening passed, chests:', earned);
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
