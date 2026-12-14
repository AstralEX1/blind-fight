// Real title navigation, both ledgers. Only click PLAY in Practice. No writes or non-local requests.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';

const production = process.argv.includes('--preview');
const out = production ? 'test-artifacts/home-release' : 'test-artifacts/home';
await mkdir(out, {recursive:true});
const vite = production
  ? await preview({envDir:false,preview:{host:'127.0.0.1',port:0}})
  : await createServer({
  envDir:false, cacheDir:out+'/vite',
  define:{'import.meta.env.VITE_BLINDFIGHT_ADDRESS':JSON.stringify('0x'+'1'.repeat(40))},
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false},
});
if ('listen' in vite) await vite.listen();
const origin = vite.resolvedUrls!.local[0];
const browser = await chromium.launch({args:process.platform === 'darwin' ? ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'] : []});
const sizes = [[1366,768],[1440,900],[390,844],[320,568],[568,320],[667,375],[844,390],[768,1024],[1280,720],[1920,1080],[600,750]];
try {
  for (const practice of [false,true]) {
    const p = await browser.newPage({viewport:{width:1366,height:768},hasTouch:true,reducedMotion:'reduce'});
    const issues: string[] = [];
    p.on('pageerror',e=>issues.push(e.name));
    await p.routeWebSocket('**', ws => {
      const socket = new URL(ws.url());
      // Vite may open a same-origin development socket even with hot updates off.
      if (!production && socket.host === new URL(origin).host && socket.pathname === '/') ws.connectToServer();
      else { issues.push('Unexpected game WebSocket'); void ws.close(); }
    });
    await p.route('**/*', route=>{
      if (route.request().method()==='GET' && route.request().url().startsWith(origin)) return route.continue();
      issues.push('Unexpected external request or write');
      return route.abort();
    });
    const shot = (label:string) => p.screenshot({path:out+'/'+(practice?'practice':'standard')+'-'+label+'.png'});
    await p.goto(origin+(practice?'?practice=1&lat=0&nolf':'?nolf'));
    await p.locator('#btn-play').waitFor({timeout:60000});
    await p.evaluate(()=>document.fonts.ready);
    assert.equal(await p.locator('#screen-start :is(button,select,input,a):visible').count(),practice?8:6);
    assert.equal(await p.getByRole('link',{name:'History'}).getAttribute('href'), '?scanner');
    assert.equal(await p.locator('#open-scanner').innerText(),'HISTORY');
    if (!practice) {
      const trigger = p.getByRole('button',{name:'PLAY VS FRIEND',exact:true});
      assert.equal(await trigger.getAttribute('id'),'choose-mode');
      assert.ok(await trigger.locator('svg[aria-hidden="true"]').isVisible());
    }
    assert.equal(await p.locator('#btn-jackpot').isVisible(),!practice);
    assert.equal(await p.locator('#choose-mode').isVisible(),!practice);
    const mode = p.locator('#home-modes .mode-list a#bf-mode');
    assert.ok(await mode.isHidden());
    assert.equal(await mode.evaluate(el=>el.hidden),practice);
    assert.equal(await mode.getAttribute('href'),'?practice=1&lat=0');
    assert.equal(await mode.getAttribute('target'),null);
    assert.equal(await p.locator('#difficulty input:visible').count(),practice?3:0);
    assert.equal(await p.locator('#btn-play').innerText(),'PLAY');
    const inspect = async (label:string) => {
      const bad = await p.evaluate(() => {
        const screen = document.querySelector('.home-sheet[open]') ?? document.querySelector('#screen-start')!;
        const problems: string[] = [];
        const logo = document.querySelector('#screen-start .logo')!.getBoundingClientRect();
        if (Math.abs(logo.left + logo.width/2 - innerWidth/2) > 1 || logo.left < 0 || logo.right > innerWidth ||
            logo.top < 0 || logo.bottom > innerHeight) problems.push('logo clipped or off-center');
        if (screen.scrollWidth > screen.clientWidth+2) problems.push('horizontal scroll');
        if (screen.scrollHeight > screen.clientHeight+2) problems.push('vertical scroll');
        for (const el of screen.querySelectorAll<HTMLElement>('button,select,a,.trackpad-assist')) {
          if (!el.getClientRects().length) continue;
          const r = el.getBoundingClientRect();
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1 ||
              !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) ||
              el.scrollWidth > el.clientWidth+2) problems.push(el.id||el.className);
        }
        return problems;
      });
      if (bad.length) issues.push(label+' '+bad.join(', '));
    };
    for (const [width,height] of sizes) {
      await p.setViewportSize({width,height});
      await shot(String(width));
      await inspect(String(width));
      if (!practice) {
        const layout = await p.locator('.launch-bar > :visible:is(button,a)').evaluateAll(items=>{
          const [collection,friend,play] = items.map(el=>el.getBoundingClientRect());
          const label = items[1].querySelector('span')!;
          const text = label.getBoundingClientRect();
          return {
            ids:items.map(el=>el.id),
            fits:parseFloat(getComputedStyle(label).fontSize)>=12 && text.left>=friend.left && text.right<=friend.right && text.bottom<=friend.bottom,
            aligned:collection.top===friend.top && collection.right<friend.left && play.width>Math.max(collection.width,friend.width),
            stacked:play.top>friend.bottom && play.left===collection.left && play.right===friend.right,
            single:play.top===friend.top && play.left>friend.right,
          };
        });
        assert.deepEqual(layout.ids,['open-collection','choose-mode','btn-play']);
        assert.ok(layout.fits && layout.aligned && (width<=590 && width<=height ? layout.stacked : layout.single),'Launch bar at '+width);
      }
      if (practice && width !== 390) continue;
      for (const id of [...(practice ? [] : ['home-modes','home-jackpot']),'home-collection','home-options']) {
        const trigger=p.locator('[aria-controls="'+id+'"]');
        await trigger.tap();
        const sheet=p.locator('#'+id+'[open]');
        await sheet.waitFor();
        if ([390,568,1366,320].includes(width)) await shot(id+'-'+width);
        await inspect(width+' '+id);
        await sheet.locator('[data-dismiss]').tap();
        await sheet.waitFor({state:'hidden'});
      }
    }
    if (!practice) await p.locator('#choose-mode').click();
    assert.equal(await p.locator('#choose-ranked').isVisible(),!practice);
    assert.equal(await p.locator('#btn-friend').isVisible(),!practice);
    if (!practice) {
      assert.equal(await p.locator('#modes-heading').innerText(),'PLAY VS FRIEND');
      assert.deepEqual(await p.locator('#home-modes .mode-list > :visible').allTextContents(),['Matchmaking','Create room','Practice']);
      assert.equal(await p.getByRole('link',{name:/^practice$/i}).getAttribute('id'),'bf-mode');
      const tip = p.locator('#home-modes #bf-paper-tip');
      const hint = 'Six rounds against a bot. No transactions.';
      await mode.hover();
      assert.equal(await tip.textContent(),hint);
      await p.mouse.move(0,0);
      await p.keyboard.press('Escape');
      assert.ok(await p.locator('#choose-mode').evaluate(el=>el===document.activeElement));
      await p.keyboard.press('Enter');
      for (const id of ['choose-ranked','btn-friend','bf-mode']) {
        await p.keyboard.press('Tab');
        assert.equal(await p.evaluate(()=>document.activeElement?.id),id);
      }
      assert.equal(await tip.textContent(),hint);
      await p.keyboard.press('Shift+Tab');
      await p.locator('#choose-ranked').click();
      assert.ok(await p.locator('#btn-ranked').isVisible());
      assert.ok(await p.locator('#btn-play').isHidden());
      await shot('ranked');
      await p.locator('#btn-lobby-cancel').click();
    } else {
      await p.getByRole('radio',{name:'Hard'}).check();
      assert.equal(await p.locator('#difficulty input:checked').inputValue(),'hard');
    }
    assert.ok(await p.locator('#btn-play').isVisible());
    await p.locator('#open-collection').press('Enter');
    await p.keyboard.press('Escape');
    assert.ok(await p.locator('#open-collection').evaluate(el=>el===document.activeElement));
    await p.locator('#open-options').tap();
    await p.locator('#bf-guide').tap();
    await p.locator('#guide[open]').waitFor();
    assert.equal(await p.locator('.home-sheet[open]').count(),0);
    await p.keyboard.press('Escape');
    await p.locator('#open-collection').tap();
    await p.locator('#btn-chests').tap();
    await p.locator('#loot-panel[open]').waitFor();
    await p.keyboard.press('Escape');
    if (practice) {
      await p.locator('#btn-play').tap();
      await p.locator('.bf-draft').waitFor();
      assert.equal(await p.locator('.home-sheet[open]').count(),0);
    } else {
      await p.locator('#choose-mode').tap();
      await mode.tap();
      assert.equal(await p.locator('#home-modes #bf-paper-tip').textContent(),'Six rounds against a bot. No transactions.');
      await mode.tap();
      await p.waitForURL(origin+'?practice=1&lat=0');
      await p.locator('#home-back').waitFor();
      assert.ok(await p.locator('#difficulty').isVisible());
    }
    assert.deepEqual(issues,[], 'Home failures: ' + issues.join(' / '));
    await p.close();
    console.log('PASS', practice?'practice':'standard', sizes.length, 'viewports');
  }
} finally { await browser.close(); await vite.close(); }
