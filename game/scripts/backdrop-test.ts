// Run from game/ with tsx scripts/backdrop-test.ts. Uses the local map preview, no ledger or external services.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { WORLDS } from '../src/sim/worlds';
import { budgetErrors } from '../src/render/light/looks';

assert.deepEqual(budgetErrors(), [], 'lighting must stay within the per-world brightness budget');
const app = await createServer({
  configLoader: 'native', envDir: false, cacheDir: 'test-artifacts/.vite-backdrop',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();

async function sample(page: Page, landmark: string) {
  return page.evaluate(async (key) => {
    const scene = (window as any).__arena;
    const read = () => {
      const atmosphere = scene.bgLayer.list.map((o: any) => [o.x, o.y, o.rotation, o.alpha, o.tilePositionX]);
      const subject = scene.bgLayer.list.filter((o: any) => o.texture?.key === key)
        .map((o: any) => [o.x, o.y, o.rotation]);
      const particles = [scene.ambient.farLayer, scene.ambient.nearLayer].flatMap((l: any) =>
        l.visible ? l.list.filter((o: any) => o.visible).map((o: any) => [o.x, o.y, o.alpha]) : []);
      return { atmosphere, particles, subject };
    };
    // Compare across real Phaser updates, including on a slow software renderer.
    const tick = () => new Promise<void>(resolve => scene.events.once('postupdate', () => resolve()));
    await tick();
    const a = read();
    await tick();
    await tick();
    const b = read();
    return { backdrop: JSON.stringify(a.atmosphere) !== JSON.stringify(b.atmosphere),
      landmark: JSON.stringify(a.subject) !== JSON.stringify(b.subject),
      particles: JSON.stringify(a.particles) !== JSON.stringify(b.particles) };
  }, landmark);
}

try {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 }, reducedMotion: 'no-preference' });
    // tsx keeps nested function names using this helper, which does not otherwise exist in a browser.
    await page.addInitScript('window.__name = (f) => f;');
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
    await page.goto(app.resolvedUrls!.local[0] + '?practice=1&nolf&light=0');
    await page.waitForFunction(() => typeof (window as any).__showArena === 'function');
    const tour = await page.evaluate((worlds) => {
      const win = window as any;
      const s = win.__arena;
      const listeners = () => [s.bgLayer.listenerCount('destroy'), s.events.listenerCount('update')];
      const start = listeners();
      const all = worlds.map(({ theme, maps }) => {
        for (const map of maps) {
          win.__showArena(map);
          if (s.map.name !== map || s.cur.theme !== theme) throw Error('wrong stage for ' + map);
          if (String(listeners()) !== String(start)) throw Error(map + ' leaked a scene listener');
        }
        const keys: string[] = s.bgLayer.list.map((o: any) => o.texture?.key);
        const sky = s.textures.get('bd_' + theme + '_sky').getContext();
        const rgba = sky.getImageData(0, 0, sky.canvas.width, sky.canvas.height).data;
        let opaque = true, hash = 0;
        for (let i = 0; i < rgba.length; i += 64) {
          opaque &&= rgba[i + 3] === 255;
          hash = (Math.imul(hash, 31) + rgba[i] * 65536 + rgba[i + 1] * 256 + rgba[i + 2]) | 0;
        }
        return { theme, visible: keys.includes('bd_' + theme + '_sky'), hash, opaque };
      });
      const fog = s.textures.get('e_fog').getContext();
      const maxAlpha = (y: number, height = 1) => {
        const pixels = fog.getImageData(0, y, fog.canvas.width, height).data;
        let max = 0;
        for (let i = 3; i < pixels.length; i += 4) max = Math.max(max, pixels[i]);
        return max;
      };
      return { all, fog: [maxAlpha(0), maxAlpha(fog.canvas.height / 4, fog.canvas.height / 2), maxAlpha(fog.canvas.height - 1)] };
    }, WORLDS.map(w => ({ theme: w.theme, maps: w.maps.map(m => m.name) })));
    for (const map of tour.all) assert.ok(map.opaque && map.visible, map.theme + ' sky must cover the viewport');
    assert.equal(new Set(tour.all.map(m => m.hash)).size, WORLDS.length, 'each world needs its own sky');
    assert.ok(tour.fog[0] === 0 && tour.fog[1] > 100 && tour.fog[2] === 0, 'fog must dissolve at both edges');
    for (const [map, key] of [['Meadow', 'bd_mill_sails'], ['Snow', 'bd_cabin'], ['Bookends', 'bd_balloon']]) {
      await page.evaluate((name) => (window as any).__showArena(name), map);
      for (const on of [true, false, true]) {
        await page.emulateMedia({ reducedMotion: on ? 'no-preference' : 'reduce' });
        assert.deepEqual(await sample(page, key), { backdrop: on, landmark: on, particles: on }, map + ' motion=' + on);
      }
    }
    // The in-game switch must also work on a device that allows full motion.
    for (const quiet of [true, false]) {
      await page.evaluate(async (value) => {
        const modulePath = '/src/render/camera.ts';
        const { setReduceShake } = await import(modulePath);
        setReduceShake(value);
      }, quiet);
      assert.deepEqual(await sample(page, 'bd_balloon'), { backdrop: !quiet, landmark: !quiet, particles: !quiet });
    }
    assert.deepEqual(errors, []);
    console.log('PASS', WORLDS.flatMap(w => w.maps).length, 'maps,', tour.all.length,
      'distinct backdrops, stable scene listeners, soft fog, motion preference changes');
  } finally { await browser.close(); }
} finally { await app.close(); }
