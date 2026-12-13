// On a landscape phone the arena fills the viewport. Desktop keeps its HUD space.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await server.listen();
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const dir = 'test-artifacts/practice';
const maps = ['Bookends', 'Footprints', 'High Five', 'Turnstile', 'Trapdoor Derby'];
try {
  await mkdir(dir, {recursive:true});
  for (const hasTouch of [true, false]) {
    const page = await browser.newPage({viewport:{width:844,height:390}, hasTouch});
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${server.resolvedUrls!.local[0]}?practice=1&nolf&map=Bookends`);
    await page.waitForFunction(() => '__showArena' in window);
    // Only the terrain preview uses the dev hook. Do not change the canvas, game root or touch insets.
    await page.addStyleTag({content:'#screen-start { visibility: hidden; }'});
    for (const [width,height] of [[844,390],[390,844],[740,360],[932,430],[1280,800]]) {
      await page.setViewportSize({width,height});
      await page.waitForFunction(() => {
        const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
        const stage = document.querySelector('#game')!.getBoundingClientRect();
        if (document.body.classList.contains('touch') && matchMedia('(pointer: coarse) and (orientation: landscape)').matches) {
          return canvas.left === 0 && canvas.top === 0 && canvas.right === innerWidth && canvas.bottom === innerHeight;
        }
        return canvas.width > 0 && canvas.height > 0 && Math.abs(canvas.left + canvas.right - innerWidth) <= 3 &&
          canvas.top >= 0 && canvas.bottom <= innerHeight + 1 && canvas.left >= stage.left - 1 && canvas.right <= stage.right + 1 &&
          (innerHeight > 490 || innerWidth < innerHeight || (canvas.top >= 53 && canvas.bottom <= innerHeight - 9));
      }, null, {timeout:4500}).catch(async e => {
        console.error({hasTouch, width, height}, await page.locator('#game canvas').boundingBox()); throw e;
      });
      if ((hasTouch && width === 844) || (!hasTouch && width === 1280)) {
        for (const name of maps) {
          const shown = await page.evaluate(n => {
            const w = window as unknown as {__showArena(n:string):string[]; __arena:{map:{name:string}}};
            w.__showArena(n);
            return w.__arena.map.name;
          }, name);
          assert.equal(shown, name);
          await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
          await page.screenshot({path:`${dir}/${name.replaceAll(' ', '-')}-${width}.png`});
        }
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS stage fits through rotation and resize, five maps rendered; touch:', hasTouch);
  }
} finally { await browser.close(); await server.close(); }
