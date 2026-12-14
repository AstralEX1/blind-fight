// Check the mission deal on the real page, including the subsequent signed weakness and build socket.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const out = 'test-artifacts/kits';
await mkdir(out,{recursive:true});
const app=await createServer({cacheDir:out+'/vite',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await app.listen();
const browser = await chromium.launch({args:['--disable-background-timer-throttling',...(process.platform==='darwin'?['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']:[])]});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors:string[]=[];
  const origin=app.resolvedUrls!.local[0];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('request', r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))errors.push('external request');});
  await page.goto(origin+'?practice=1&lat=0&speed=6&seed=456&onboard=0&nolf');
  await page.locator('#btn-play').click({timeout:60000});
  await page.locator('.bf-draft[data-category=mission] .cv:enabled').first().waitFor();
  assert.equal(await page.locator('.bf-kit,.bf-starting').count(),0);
  assert.match(await page.locator('.bf-draft .bf-tag').innerText(),/simulated/i);
  assert.deepEqual(await page.locator('.bf-cards .cv-num').allTextContents(),['+2','+2','+2','+2']);
  const shots = [[1440,900],[390,844],[320,568],[844,390],[568,320],[768,1024],[1280,720],[1024,600],[1920,1080]];
  await page.evaluate(()=>document.fonts.ready);
  await page.locator('.bf-roll').click();
  const selected = page.locator('.bf-cards .cv.is-picked');
  const first = await selected.getAttribute('data-hotkey');
  await page.locator('.bf-roll').click();
  assert.notEqual(await selected.getAttribute('data-hotkey'),first);
  await page.keyboard.press('4');
  assert.equal(await selected.getAttribute('data-hotkey'),'4');
  assert.ok(await page.locator('.bf-rule .bf-forecast').isVisible());
  for(const [width,height] of shots) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(110);
    const issues=await page.evaluate(()=>{
      const bad:string[]=[];
      for(const el of document.querySelectorAll<HTMLElement>('.bf-cards .cv,.bf-lock,.bf-forecast,.bf-cards .cv-name,.bf-cards .cv-text')){
        const r=el.getBoundingClientRect();
        if(r.width<1||r.height<1||r.left<0||r.right>innerWidth+1||r.bottom>innerHeight+1||r.top<0) bad.push(el.className+' outside');
        if(!el.matches('.cv') && (el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1))bad.push(el.className+' clipped');
        if(el.matches('button')&&!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))bad.push(el.className+' blocked');
      }
      return bad;
    });
    await page.screenshot({path:out+'/mission-'+width+'.png'});
    assert.deepEqual(issues,[],width+'px: '+issues);
  }
  await page.setViewportSize({width:1280,height:720});
  await page.keyboard.press('ArrowRight');
  assert.equal(await selected.getAttribute('data-hotkey'),'1');
  const name=await selected.locator('.cv-name').innerText();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).__arena.phase === 'fight');
  assert.equal(await page.evaluate(() => (window as any).__arena.flow.model.planned.size),1);
  await page.locator('.bf-draft[data-category=vulnerability] .cv:enabled').first().waitFor({timeout:90000});
  const slots=page.locator('.bf-build-path');
  assert.equal(await slots.locator('[data-pick]').count(),8);
  assert.equal(await slots.locator('[data-starter]').count(),0);
  const cards=page.locator('.bf-cards .cv-vulnerability');
  assert.equal(await cards.count(),3);
  assert.deepEqual(await cards.locator('.cv-num').allTextContents(),['−2','−2','−2']);
  for(const c of await cards.all()){
    assert.match((await c.getAttribute('aria-label'))!,/−2/);
    assert.equal(await c.locator('.cv-win .cv-num').count(),0);
    assert.doesNotMatch(await c.innerText(),/pays|they score|foe scores/i);
  }
  await slots.locator('.held').first().click();
  assert.ok((await page.locator('.bf-history').innerText()).includes(name));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.bf-history').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS mission first in',shots.length,'sizes, keyboard picks, build socket, weakness penalty and active controls.');
} finally { await browser.close(); await app.close(); }
