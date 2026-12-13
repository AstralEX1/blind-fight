// Run with: npx tsx scripts/season-skin-test.ts
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { seasonLook, setSolarCrown, solarCrownPreview } from '../src/league/skin';
import { noTints, validLook, type Look } from '../src/render/alien/cosmetics';

const original: Look = { skin: 'blue', hat: 'cap', face: 'glasses', mouth: 'none', body: 'scarf', hands: 'none', back: 'fairy', tint: { ...noTints(), hat: 1 } };
const base = structuredClone(original);
assert.equal(seasonLook(original), original);
setSolarCrown(true);
const prize = seasonLook(original);
assert.equal(prize.solarCrown, true);
assert.equal(prize.skin, original.skin);
assert.equal(prize.tint.hat, 0);
assert.equal(seasonLook(original, false), original, 'a room can override the local profile');
assert.deepEqual(original, base, 'equipping must leave the saved builder look alone');
assert.equal(validLook({ ...base, solarCrown: true })?.solarCrown, undefined, 'storage cannot grant a reward');
setSolarCrown(false);
assert.deepEqual(seasonLook(original), base);
assert.equal(seasonLook(original, true).solarCrown, true, 'opponent equipment is independent');
assert.match(solarCrownPreview, /^<svg/);

const app = await createServer({
  configLoader: 'native', envDir: false, cacheDir: 'test-artifacts/.vite-season-skin',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();
try {
  const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.addInitScript('window.__name = (f) => f;');
    await page.goto(app.resolvedUrls!.local[0] + '?practice=1&nolf&light=0&skins=blue,blaze');
    await page.waitForFunction(() => !!(window as any).__arena);
    const counts = await page.evaluate(async ({ original, prize, solarCrownPreview }) => {
      const scene = (window as any).__arena;
      const { CanvasGfx } = await import('/src/render/alien/gfx.ts');
      const v = scene.views[0];
      const p = scene.world.players[0];
      const snapshot = JSON.stringify(p);
      const rig = v.rig;
      const cv = document.createElement('canvas');
      cv.width = 720; cv.height = 384;
      const ctx = cv.getContext('2d')!;
      const art = new CanvasGfx(ctx);
      const mount = document.createElement('div');
      mount.id = 'season-art';
      mount.style.cssText = 'position:fixed;left:0;top:0;display:flex;align-items:center;z-index:99999;background:#1b1932;padding:16px';
      mount.append(cv);
      mount.insertAdjacentHTML('beforeend', solarCrownPreview);
      document.body.append(mount);
      const counts: number[] = [];
      for (const [index, look] of [original, prize, original].entries()) {
        v.setLook(look);
        if (v.rig !== rig) throw Error('Cosmetics changed the body rig');
        v.reset(p.x, p.y);
        v.update(p, scene.world.map, 1 / 60);
        scene.render();
        if (v.tag.headTop > v.cfx.lastHat.y - 10) throw Error('Crown overlaps HUD');
        if (JSON.stringify(p) !== snapshot) throw Error('Drawing changed the simulation');
        v.showHud = false;
        ctx.save();
        ctx.translate(120 + index * 240, 205);
        ctx.scale(4, 4);
        ctx.translate(-p.x, -p.y);
        v.draw(art, p, 0);
        ctx.restore();
        v.showHud = true;
        const pixels = ctx.getImageData(index * 240, 0, 240, 384).data;
        let gold = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 255 && pixels[i+1] === 207 && pixels[i+2] === 55) gold++;
        counts.push(gold);
        if (index === 1) {
          v.die(100, -400);
          if (!v.cfx.piece) throw Error('Crown did not detach on knockout');
          scene.render();
        }
      }
      return counts;
    }, { original, prize, solarCrownPreview });
    await page.locator('#season-art').screenshot({ path: 'test-artifacts/solar-crown.png' });
    assert.ok(counts[1] > 100 && counts[0] === 0 && counts[2] === 0, `gold pixels: ${counts}`);
    assert.deepEqual(errors, []);
    console.log('PASS Solar Crown equip, both seats, persistence isolation, arena, HUD, knockout, unequip');
  } finally { await browser.close(); }
} finally { await app.close(); }
