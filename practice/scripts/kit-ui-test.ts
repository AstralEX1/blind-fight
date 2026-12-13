// Check the kit deal on the real page, including the subsequent signed weakness and build socket.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const out = 'test-artifacts/kits';
await mkdir(out,{recursive:true});
const app=await createServer({cacheDir:out+'/vite',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await app.listen();
const browser = await chromium.launch({args:['--disable-background-timer-throttling','--disable-gpu']});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors:string[]=[];
  const origin=app.resolvedUrls!.local[0];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('request', r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))errors.push('external request');});
  await page.goto(origin+'?practice=1&lat=0&seed=456&onboard=0&nolf');
  await page.locator('#btn-play').click({timeout:60000});
  await page.locator('.bf-kit, .bf-draft:not(.dealing)').first().waitFor();
  assert.equal(await page.locator('.bf-kit').count(),4,'First pick must show four starter kits.');
  const shots = [[1440,900],[390,844],[320,568],[844,390],[568,320],[768,1024],[1280,720],[1024,600],[1920,1080]];
  await page.evaluate(()=>document.fonts.ready);
  await page.locator('.bf-kit-roll').click();
  const selected = page.locator('.bf-kit[aria-pressed="true"]');
  const first = await selected.getAttribute('data-kit');
  await page.locator('.bf-kit-roll').click();
  assert.notEqual(await selected.getAttribute('data-kit'),first);
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('1');
  await page.keyboard.press('ArrowDown');
  assert.equal(await selected.getAttribute('data-kit'),'pistol');
  await page.keyboard.press('4');
  assert.equal(await page.locator('.bf-kit[aria-pressed="true"]').getAttribute('data-kit'),'sniper');
  for(const [width,height] of shots) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(110);
    const issues=await page.evaluate(()=>{
      const bad:string[]=[];
      for(const el of document.querySelectorAll<HTMLElement>('.bf-kit,.bf-kit-lock,.bf-kit strong,.bf-kit p,.bf-kit-note,.bf-kit-stat')){
        const r=el.getBoundingClientRect();
        if(r.width<1||r.height<1||r.left<0||r.right>innerWidth+1||r.bottom>innerHeight+1||r.top<0) bad.push(el.className+' outside');
        if(el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)bad.push(el.className+' clipped');
        if(el.matches('button')&&!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))bad.push(el.className+' blocked');
      }
      return bad;
    });
    await page.screenshot({path:out+'/kit-'+width+'.png'});
    assert.deepEqual(issues,[],width+'px: '+issues);
  }
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.bf-kit[aria-pressed="true"]').getAttribute('data-kit'),'fists');
  await page.keyboard.press('Enter');
  await page.locator('.bf-cards .cv:enabled').first().waitFor();
  await page.waitForTimeout(600);
  const slots=page.locator('.bf-build-path');
  assert.equal(await slots.locator('[data-pick]').count(),8);
  assert.equal(await slots.locator('[data-starter]').getAttribute('data-starter'),'fists');
  const cards=page.locator('.bf-cards .cv');
  assert.equal(await cards.count(),3);
  assert.deepEqual(await cards.locator('.cv-num').allTextContents(),['−2','−2','−2']);
  for(const c of await cards.all()){
    assert.match((await c.getAttribute('aria-label'))!,/−2/);
    assert.equal(await c.locator('.cv-win .cv-num').count(),0);
    assert.doesNotMatch(await c.innerText(),/pays|they score|foe scores/i);
  }
  await slots.locator('[data-starter]').click();
  assert.match(await page.locator('.bf-history').innerText(),/Fists/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.bf-history').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS kits in',shots.length,'sizes, keyboard picks, build socket, weakness penalty and active controls.');
} finally { await browser.close(); await app.close(); }
