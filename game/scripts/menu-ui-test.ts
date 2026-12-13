// Real title, sound preferences, keyboard and touch navigation, fighter colors, live preview and stage restoration.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/menus';
await mkdir(out, { recursive: true });
const server = await createServer({cacheDir:out + '/vite',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await server.listen();
const origin = server.resolvedUrls!.local[0];
const browser = await chromium.launch({args:['--use-angle=metal','--enable-gpu','--disable-background-timer-throttling']});
try {
  for (const touch of [true,false]) {
    const sizes = touch ? [[390,844],[844,390],[667,375],[360,740],[568,320],[1024,768]] : [[1366,768],[1280,720]];
    const page = await browser.newPage({viewport:{width:sizes[0][0],height:sizes[0][1]},hasTouch:touch});
    const problems:string[]=[];
    page.on('pageerror', e => problems.push(e.message));
    page.on('request', req => { if(/^https?:/.test(req.url())&&!req.url().startsWith(origin)) problems.push('Unexpected external request'); });
    const capture = async (name:string)=>page.screenshot({path:out + '/' + name + '-' + page.viewportSize()!.width + '.png'});
    await page.addInitScript('window.__name = f => f');
    await page.goto(origin+'?practice=1&lat=0&seed=642&nolf');
    await page.locator('#btn-play').waitFor({timeout:60000});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(350);
    await capture('title');
    const toggles=['#bf-music','#bf-sounds','#bf-shake'];
    await page.locator('#open-options').click();
    for(const sel of toggles) {
      await page.locator(sel).click();
      assert.equal(await page.locator(sel).getAttribute('aria-pressed'),'false',sel);
    }
    await page.reload();
    await page.locator('#btn-play').waitFor({timeout:60000});
    await page.locator('#open-options').click();
    for(const sel of toggles) {
      assert.equal(await page.locator(sel).getAttribute('aria-pressed'),'false',sel+' persistence');
      await page.locator(sel).click();
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>document.documentElement.classList.contains('bf-calm'));
    assert.equal(await page.locator('#bf-shake').isDisabled(),true);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(()=>!document.documentElement.classList.contains('bf-calm'));
    await page.locator('#bf-guide').click();
    await page.locator('#guide[open]').waitFor();
    assert.equal(await page.locator('#guide-kits:visible').count(),0);
    assert.match(await page.locator('#guide-weakness').innerText(),/costs you 2/i);
    await page.waitForTimeout(260);
    await capture('guide');
    await page.locator('#guide-terms summary').click();
    const terms = await page.locator('#guide-terms').innerText();
    assert.match(terms,/3 tiles/i);
    assert.match(terms,/reflect.*ricochet/i);
    assert.match(terms,/hazard.*never count as close/i);
    assert.equal(await page.locator('#guide').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await page.keyboard.press('Escape');
    await page.locator('#guide').waitFor({state:'hidden'});
    await page.locator('#open-collection').click();
    const customize = page.locator('#btn-customize');
    // Compare settled geometry, independent of the one-time sheet entrance.
    await page.locator('#home-collection').evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished));
    });
    const before = await customize.boundingBox();
    assert.ok(before);
    await page.mouse.move(before.x+before.width/2,before.y+before.height-1);
    await page.waitForTimeout(220);
    assert.deepEqual(await customize.boundingBox(),before,'Hover must keep the button in place after the guide closes');
    await page.locator('#btn-customize').click();
    await page.locator('#screen-builder').waitFor();
    await page.waitForTimeout(570);
    const colors=await page.locator('.bld-tile canvas').evaluateAll(nodes => {
      const distinct = new Set<string>();
      for (const el of nodes as HTMLCanvasElement[]) {
        const pixels = el.getContext('2d')!.getImageData(0,0,el.width,el.height).data;
        const counts = new Map<string, number>();
        for (let i=0;i<pixels.length;i+=4) if (pixels[i+3]===255) {
          const color = pixels.slice(i,i+3).join('/');
          counts.set(color,(counts.get(color)??0)+1);
        }
        distinct.add([...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]);
      }
      return distinct.size;
    });
    assert.ok(colors>=8,'skin tiles must show distinct body colors, got '+colors);
    await page.locator('.bld-tile[data-id=bolt]').click();
    for (const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      await page.waitForTimeout(510);
      const misses=await page.evaluate(()=>{
        const misses:string[]=[];
        const rect=(sel:string)=>document.querySelector(sel)!.getBoundingClientRect();
        const stage=rect('#bld-stage');
        const c=rect('#game canvas');
        const area=(Math.min(c.bottom,stage.bottom)-Math.max(c.top,stage.top))*(Math.min(c.right,stage.right)-Math.max(c.left,stage.left));
        if(area<stage.width*stage.height*.44) misses.push('stage clipped '+Math.round(area/(stage.width*stage.height)*100)+'%');
        for(const btn of document.querySelectorAll<HTMLElement>('.bld-tab,#bld-bar .btn')) {
          const r=btn.getBoundingClientRect();
          if(!btn.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) misses.push('blocked '+btn.textContent);
          if(r.bottom>innerHeight+1||r.right>innerWidth+1||btn.scrollWidth>btn.clientWidth+1) misses.push('overflow '+btn.textContent);
        }
        for(const tile of document.querySelectorAll<HTMLElement>('.bld-tile')) {
          const label=tile.querySelector('span')!.getBoundingClientRect();
          if(label.bottom>tile.getBoundingClientRect().bottom+1) misses.push('clipped tile '+tile.textContent);
        }
        return misses;
      });
      if ([390,844,1366,568].includes(width)) await capture('builder');
      if (misses.length) problems.push(width+' '+misses.join(', '));
    }
    await page.locator('.bld-tab[data-tab=skin]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.bld-tab.on').getAttribute('data-tab'),'hat');
    await page.locator('.bld-tile[data-id=cap]').click();
    await page.locator('#bld-swatches [aria-label=Red]').click();
    assert.equal(await page.locator('#bld-swatches .on').getAttribute('aria-label'),'Red');
    await page.waitForTimeout(450);
    await capture('outfit');
    assert.ok(await page.locator('#bld-grid').evaluate(el=>el.scrollHeight>el.clientHeight), 'hat rows scroll instead of compressing');
    assert.equal(await page.locator('.bld-tile').evaluateAll(tiles=>tiles.filter(tile=>tile.querySelector('span')!.getBoundingClientRect().bottom>tile.getBoundingClientRect().bottom+1).length), 0);
    await page.keyboard.press('Escape');
    await page.locator('#screen-builder').waitFor({state:'hidden',timeout:2500});
    await page.locator('#open-collection').click();
    await page.locator('#btn-customize').waitFor();
    await page.locator('#btn-customize').click();
    await page.locator('.bld-tile[data-id=bolt][aria-selected="true"]').waitFor();
    await page.locator('#bld-random').click();
    await page.locator('#bld-done').click();
    await page.locator('#screen-start').waitFor();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('body.building').count(),0);
    assert.deepEqual(problems,[]);
    console.log('PASS',touch?'touch':'desktop',sizes.length,'layouts, title, sound, calm mode, guide,',colors,'colors, dressing room, keyboard, reopen');
    await page.close();
  }
} finally {await browser.close();await server.close();}
