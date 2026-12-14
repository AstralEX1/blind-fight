// Verify the real title, catalog and modal stack offline. Never activate a wallet.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { pagesFor } from '../src/ui/catalog';

const out = 'test-artifacts/docs';
await mkdir(out,{recursive:true});
// Open the room chooser without starting a room, a sponsor request or a wallet.
const app = await createServer({envDir:false, cacheDir:out+'/vite', define:{
  'import.meta.env.VITE_BLINDFIGHT_ADDRESS':JSON.stringify('0x'+'1'.repeat(40)),
  'import.meta.env.VITE_SPONSOR_URL':JSON.stringify('/fixture-only'),
  'import.meta.env.VITE_SEALED_DUELS':JSON.stringify('1'),
},server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await app.listen();
const url = app.resolvedUrls!.local[0];
const browser = await chromium.launch({args:['--use-angle=metal','--enable-gpu']});
try {
  for (const practice of [false,true]) {
    const page = await browser.newPage({viewport:{width:1366,height:768}, reducedMotion:'reduce'});
    const errors: string[] = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(url) ? r.continue() : r.abort());
    // Exercise only the local lobby and code validator. Never open a real room.
    await page.routeWebSocket('**/*', () => {});
    await page.addInitScript('window.__name = f => f');
    await page.goto(url+(practice ? '?practice=1&lat=0&nolf' : '?lat=0&nolf'));
    await page.waitForSelector('#open-options',{timeout:60000});
    await page.evaluate(()=>document.fonts.ready);
    const shot = (name:string) => page.screenshot({path:out+'/'+name+(practice?'-kits':'')+'.png'});
    const guide = page.locator('#guide');
    const open = async () => { await page.click('#open-options'); await page.click('#bf-guide'); };
    const goto = (id:string) => guide.locator(`[data-docs="${id}"]`).click();
    const close = async () => {
      await page.keyboard.press('Escape');
      await guide.waitFor({state:'hidden',timeout:2500});
    };
    await shot('menu');
    assert.equal(await page.locator('#btn-play').innerText(),'PLAY');
    assert.equal(await page.locator('#rated-starts').isVisible(),false);
    assert.equal(await page.locator('#difficulty').isVisible(),practice);
    assert.equal(await page.locator('#choose-mode').isVisible(),!practice);
    assert.ok(await page.locator('#bf-mode').isHidden());
    assert.equal(await page.locator('#open-scanner').getAttribute('href'),'?scanner');
    assert.equal(await page.locator('#btn-jackpot').isVisible(),!practice);
    await page.hover('#open-options');
    await page.waitForSelector('#bf-paper-tip');
    await shot('tip');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#bf-paper-tip').count(),0);
    await open();
    await guide.waitFor();
    assert.match(await guide.locator('#guide-weakness').innerText(),/costs you 2/);
    await shot('guide');
    await goto('controls');
    assert.match(await guide.locator('article').innerText(),/Number keys \/ Arrows/i);
    await goto('league');
    assert.match(await guide.locator('article').innerText(),/Secret League on the home screen is the only ranking/i);
    const ids = pagesFor(practice).flatMap(p => p[4].map(item => item.id));
    await goto('cards');
    assert.match(await guide.locator('article').innerText(),/3 matching KOs across both missions/i);
    const visible = guide.locator('.docs-card:visible');
    assert.deepEqual(await visible.evaluateAll(items=>items.map(i=>i.getAttribute('data-id'))),ids);
    const search = guide.locator('input[type=search]');
    await search.fill('sHoCkWaVe');
    assert.equal(await visible.count(),1);
    await search.fill('unknown-card');
    assert.equal(await visible.count(),0);
    await guide.locator('[data-group=upgrade]').click();
    assert.equal(await visible.count(),pagesFor(practice).find(([cat])=>cat==='upgrade')![4].length);
    await shot('powers');
    await goto('arenas');
    const worlds = guide.locator('.bf-atlas');
    assert.ok(await worlds.count() >= 10);
    await worlds.first().locator('summary').click();
    await shot('maps');
    assert.ok(await guide.locator('.bf-atlas-maps li svg').count() >= 49);
    const overflow: string[] = [];
    const sections = await guide.locator('nav button').evaluateAll(els=>els.map(e=>e.dataset.docs!));
    for (const [width,height] of [[1366,768],[390,844],[320,640],[844,390],[568,320]]) {
      await page.setViewportSize({width,height});
      for (const id of sections) {
        await goto(id);
        if (width===390 && ['start','cards','controls','arenas'].includes(id)) await shot('mobile-'+id);
        const issues = await guide.evaluate(el=>{
          el.querySelectorAll('details').forEach(d=>d.open=true);
          const page = el.querySelector('article')!;
          const r = page.getBoundingClientRect();
          const list = [page,...page.querySelectorAll('h2,h3,h4,p,li,summary,dl,dd,dt,input')];
          return list.filter(e=>e.getClientRects().length && (e.scrollWidth>e.clientWidth+2 || e.getBoundingClientRect().right>r.right+1))
            .map(e=>e.tagName+'.'+e.className).slice(0,3);
        });
        if (issues.length) overflow.push(width+' '+id+' '+issues.join(','));
      }
      await close();
      await page.mouse.move(0,0);
      await shot('menu-'+width);
      await open();
    }
    await close();
    await page.setViewportSize({width:1366,height:768});
    await page.click('#open-collection');
    await page.click('#open-library');
    await page.click('.library-tabs .cat-upgrade');
    await page.locator('.library-mini').last().click();
    const selected = await page.locator('.library-view').getAttribute('data-id');
    await shot('library');
    await page.click('.library-docs');
    assert.equal(await guide.locator('.docs-target').getAttribute('data-id'),selected);
    await close();
    assert.equal(await page.locator('.library-view').getAttribute('data-id'),selected);
    await page.click('.library-close');
    if (!practice) {
      // The room sheet left the home menu (S6). `?rooms` is its deep link.
      await page.goto(url+'?rooms&lat=0&nolf');
      await page.waitForSelector('#choose-mode:visible',{timeout:60000});
      await page.click('#choose-mode');
      assert.ok(await page.locator('#home-modes[open] #bf-mode').isVisible());
      await page.click('#btn-friend');
      await page.click('#btn-join-code');
      await page.fill('#lobby-code-in','abc');
      await page.click('#btn-lobby-join');
      assert.equal(await page.locator('#lobby-code-in').getAttribute('aria-invalid'),'true');
      assert.match(await page.locator('#lobby-status').innerText(),/Enter all 6 characters/);
      await shot('lobby');
      await page.click('#btn-lobby-cancel');
    }
    assert.deepEqual(errors,[]);
    console.log('Checked',ids.length,'cards,',sections.length,'sections, five viewports. Overflow:',overflow);
    assert.deepEqual(overflow,[]);
    await page.close();
  }
} finally { await browser.close(); await app.close(); }
