// Browser proof for the battle, not a draft mock. The real sim awards both
// pickups and expires the loan. Only the local fighter's position is scripted.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/starter-field';
await mkdir(out,{recursive:true});
const app = await createServer({ configLoader:'native', envDir:false, cacheDir:out+'/vite',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false} });
await app.listen();
try {
  const browser = await chromium.launch({args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:720}, reducedMotion:'reduce'});
    const origin = app.resolvedUrls!.local[0];
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
    await page.addInitScript('window.__name = f => f');
    await page.goto(origin+'?practice=1&lat=0&seed=641&onboard=0&nolf&autoplay=1&map=Meadow');
    await page.waitForFunction(() => {
      const arena = (window as any).__arena;
      if (arena?.phase !== 'fight') return false;
      arena.game.loop.sleep();
      return true;
    },null,{timeout:120000}).catch(async cause => {
      const phase = await page.evaluate(()=>(window as any).__arena?.phase ?? 'loading');
      await page.screenshot({path:out+'/stalled.png'});
      assert.deepEqual(errors,[]);
      throw new Error('Starter browser check stalled during '+phase,{cause});
    });
    const starter = await page.evaluate(async origin => {
      const a = (window as any).__arena;
      const {step,IDLE_INPUT} = await import(origin+'src/sim/world.ts');
      const w = a.world;
      a.phase = 'between';
      let clock = performance.now();
      const render = (frames = 1) => {
        for (let n = 0; n < frames; n++) a.game.step(clock += 1000/60, 1000/60);
      };
      const tick = () => {
        const e = step(w,[IDLE_INPUT,IDLE_INPUT]);
        a.fx.update(1/60);
        a.handleEvents(e);
        return e;
      };
      const collect = (boost: boolean) => {
        const g = w.guns.find((o:any) => (o.kind === 'boost') === boost);
        if (!g) throw new Error('Drop never reached the arena');
        const p = w.players[0];
        p.x = g.x;
        p.y = g.y - p.hh + 6;
        p.vx = p.vy = 0;
        a.views[0].reset(p.x,p.y);
        const events = tick();
        render(4);
        return events.some((e:any) => e.p === 0 && e.t === (boost ? 'boost' : 'pickup'));
      };
      const waitDrop = (boost: boolean) => {
        for (let i = 0; i < 6*60; i++) {
          tick();
          if (w.guns.some((g:any) => g.landed && (g.kind === 'boost') === boost)) break;
        }
        render(5);
      };
      (window as any).__kitTest = {tick,render,collect,waitDrop};
      waitDrop(true);
      return w.players[0].stats.starter;
    },origin);
    const slot = page.locator('.bf-loadout[data-seat="0"]');
    assert.ok(starter);
    assert.equal(await slot.getAttribute('data-starter'),starter);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#fight-pop .ann-word')!).opacity === '0');
    await page.screenshot({path:out+'/bolt.png'});
    assert.ok(await page.evaluate(()=>(window as any).__kitTest.collect(true)));
    assert.equal(await slot.getAttribute('data-boosted'),'');
    await page.screenshot({path:out+'/charged.png'});
    assert.ok(await page.evaluate(()=>{
      const f = (window as any).__kitTest;
      f.waitDrop(false);
      return f.collect(false);
    }));
    assert.equal(await slot.getAttribute('data-borrowing'),'');
    assert.equal(await slot.getAttribute('data-boosted'),'');
    await page.screenshot({path:out+'/borrowed.png'});
    await page.evaluate(()=>{
      const f = (window as any).__kitTest;
      for(let i=0;i<301;i++)f.tick();
      f.render(5);
    });
    assert.equal(await slot.getAttribute('data-borrowing'),null);
    assert.equal(await slot.getAttribute('data-boosted'),'');
    assert.deepEqual(errors,[]);
    console.log('PASS real practice bolt, charged socket, ordinary loan, expiry and kit return');
  } finally { await browser.close(); }
} finally { await app.close(); }
