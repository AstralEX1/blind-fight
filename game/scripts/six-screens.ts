// node --import tsx scripts/six-screens.ts — real Flow and local ledgers, deterministic fight inputs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = 'test-results/six-screens';
const app = await createServer({ envDir:false, cacheDir:out+'/vite', server:{host:'127.0.0.1', port:0, watch:null, hmr:false} });
await app.listen();
const browser = await chromium.launch({ args:['--disable-background-timer-throttling'] });
try {
  const origin = app.resolvedUrls!.local[0];
  const html = (await readFile('index.html','utf8')).replace('<script type="module" src="/src/entry.ts"></script>', `
    <script type="module">
      import {Flow} from '/src/flow/flow.ts';
      import {chainConfig} from '/src/chain/config.ts';
      import '/src/style.css';
      import '/src/ui/title.css';
      document.querySelector('#bf-load')?.remove();
      if (chainConfig(location.search)) throw Error('Local ledgers only');
      const flow = new Flow({autoplay:false, sound:()=>{}},location.search);
      window.screensSeen = [];
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node.matches?.('.bf-draft:not(.dealing)')) window.screensSeen.push(node.querySelector('.bf-stage-tag b').textContent);
        }
      }).observe(document.body,{childList:true,subtree:true});
      flow.newMatch();
      await flow.model.matchReady;
      for(let i=0; i<6; i++) {
        await flow.draft('Grasslands');
        while(flow.phase==='fight') await flow.battle({records:[],points:i%2?[0,1]:[1,0]});
      }
      flow.settlement(()=>{},()=>{});
    </script>`);
  await Promise.all(['standard','practice'].map(async mode => {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.route('**/fixture.html*', r => r.fulfill({contentType:'text/html',body:html}));
    await page.goto(`${origin}fixture.html?lat=0&seed=642&onboard=0${mode==='practice'?'&practice=1':''}`);
    const schedule = mode==='practice' ? [['MISSION'],['WEAKNESS','TWIST']] : [['MISSION','WEAKNESS'],['TWIST']];
    schedule.push(['WEAKNESS II'],['MISSION II','POWER'],[mode==='practice'?'DEBUFF':'CURSE'],['POWER']);
    const screen = page.locator('.bf-draft:not(.locked):not(.dealing)');
    let held = 0;
    for (const [i, titles] of schedule.entries()) {
      await screen.waitFor({timeout:15000});
      assert.deepEqual(await screen.locator('.bf-head h2').allTextContents(), titles, `${mode} R${i+1}`);
      const hands = screen.locator('.bf-cards');
      assert.equal(await hands.count(), titles.length);
      assert.equal(await screen.getByRole('button',{name:'LOCK IN',exact:true}).count(),1);
      assert.equal(await screen.locator('.bf-timer').count(),1);
      assert.equal(await screen.locator('.bf-build-label b').textContent(),`${held} / 8`);
      if (titles.length === 2) {
        assert.equal(await screen.locator('.bf-timer b').textContent(),'30');
        assert.equal(await screen.locator('.bf-lock').isDisabled(),true);
        await page.waitForTimeout(800);
        for (const [width,height] of [[1440,900],[1280,720],[390,844]]) {
          await page.setViewportSize({width,height});
          await page.waitForTimeout(150);
          await page.screenshot({path:`${out}/${mode}-r${i+1}-${width}x${height}.png`});
          const clipped = await screen.evaluate(el => {
            const foot = el.querySelector('.bf-foot')!.getBoundingClientRect();
            return [...el.querySelectorAll('.cv,.bf-head,.bf-lock,.bf-status,.bf-timer,.bf-tag,.bf-rule')].filter(item => {
              const b = item.getBoundingClientRect();
              return !b.width || !b.height || b.left < 0 || b.right > innerWidth+1 || b.top < 0 || b.bottom > innerHeight+1 ||
                (item.matches('.cv,.bf-head') && b.bottom > foot.top) ||
                (item.matches('.cv,.bf-lock') && !item.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)));
            }).map(item => item.className);
          });
          assert.deepEqual(clipped, [], `${mode} R${i+1} at ${width}`);
        }
        await page.setViewportSize({width:1440,height:900});
        await page.keyboard.press(String(await hands.first().locator('.cv').count()+1));
        await page.keyboard.press('ArrowRight');
        assert.equal(await hands.last().locator('.cv').nth(1).getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Enter');
        assert.ok(await screen.locator('.bf-lock').isDisabled());
        assert.match((await screen.locator('.bf-status').textContent())!,new RegExp(titles[0],'i'));
      }
      await page.keyboard.press('1');
      assert.equal(await hands.locator('.cv.is-picked').count(),titles.length);
      assert.ok(await screen.locator('.bf-lock').isEnabled());
      await page.keyboard.press('Enter');
      held += titles.length;
      console.log(mode,'R'+(i+1),titles.join(' + '));
    }
    await page.locator('.bf-settle.done').waitFor();
    assert.deepEqual(await page.evaluate(() => (window as any).screensSeen),schedule.map((_,i)=>`ROUND ${i+1} / 6`));
    assert.equal(await page.locator('.bf-settle .bf-pocket.held:not(.sealed)').count(),8);
    assert.equal(await page.locator('.bf-settle .bf-build-label b').textContent(),'8 / 8');
    assert.deepEqual(errors,[]);
    console.log('PASS',mode,'6 screens, 8 cards, 2 pairs, one LOCK IN per screen');
  }));
} finally { await browser.close(); await app.close(); }
