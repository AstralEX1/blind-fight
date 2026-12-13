// Check the real practice opener. Both fighters start empty-handed.
// Only the local position is scripted, after the first public drop lands.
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
    const pickup = await page.evaluate(async origin => {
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
      if (w.players.some((p:any) => p.stats.starter || p.weapon)) throw new Error('Unexpected starting equipment');
      for (let i = 0; i < 6*60 && !w.guns.some((g:any) => g.landed); i++) tick();
      const g = w.guns.find((o:any) => o.landed);
      if (!g || g.kind === 'boost' || g.kind === 'health') throw new Error('Expected playable equipment');
      render(4);
      const p = w.players[0], view = a.views[0];
      p.x = g.x;
      p.y = g.y - p.hh + 6;
      p.vx = p.vy = 0;
      view.reset(p.x,p.y);
      const event = tick().find((e:any) => e.p === 0 && e.t === 'pickup');
      render(4);
      return {
        kind: g.kind, held: p.weapon, announced: event?.weapon, label: view.weaponText?.text,
        visible: view.weaponText?.visible, consumed: !w.guns.includes(g),
      };
    },origin);
    assert.equal(await page.locator('.bf-loadout').count(), 0);
    assert.equal(pickup.held, pickup.kind);
    assert.equal(pickup.announced, pickup.kind);
    assert.ok(pickup.consumed && pickup.visible && pickup.label?.trim());
    await page.screenshot({path:out+'/pickup.png'});
    await page.evaluate(() => {
      const a = (window as any).__arena;
      let clock = performance.now();
      for (let i = 0; i < 65; i++) a.game.step(clock += 1000/60, 1000/60);
    });
    assert.equal(await page.evaluate(() => (window as any).__arena.views[0].weaponText?.visible), false);
    assert.deepEqual(errors,[]);
    console.log('PASS unarmed practice start, first pickup, label and expiry');
  } finally { await browser.close(); }
} finally { await app.close(); }
