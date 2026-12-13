// Verify the same vector paths used by the Phaser renderer and the reward tiles.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { FINISHES } from '../src/loot/finishes';

assert.equal(new Set(FINISHES.map(f => f.id)).size, 12);
assert.ok(!FINISHES.some(f => f.id === 'none'));
for (const tier of ['common', 'rare', 'epic', 'legendary']) {
  assert.ok(FINISHES.some(f => f.rarity === tier));
}
const out = 'test-artifacts/finishes';
await mkdir(out, { recursive: true });
const app = await createServer({
  configFile: false, envDir: false, cacheDir: out + '/vite', optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();
try {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1032, height: 700 } });
    const origin = app.resolvedUrls!.local[0];
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === origin) return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    await page.addInitScript('window.__name = f => f');
    await page.goto(origin);
    const count = await page.evaluate(async origin => {
      const { drawWeapon, drawFinishThumb, WEAPON_ART } = await import(origin + 'src/render/weapons.ts');
      const { CanvasGfx } = await import(origin + 'src/render/alien/gfx.ts');
      const { FINISHES } = await import(origin + 'src/loot/finishes.ts');
      const { FighterView } = await import(origin + 'src/render/fighter.ts');
      const { starterLook } = await import(origin + 'src/loot/catalog.ts');
      const { seasonLook } = await import(origin + 'src/league/skin.ts');
      const { COLS, ROWS, MOVE } = await import(origin + 'src/sim/constants.ts');
      const { parseMap } = await import(origin + 'src/sim/map.ts');
      const { makePlayer } = await import(origin + 'src/sim/world.ts');
      const all = [{ id: 'none', name: 'Original' }, ...FINISHES];
      const canvas = document.createElement('canvas');
      canvas.width = 242;
      canvas.height = 110;
      const ctx = canvas.getContext('2d')!;
      for (const kind of Object.keys(WEAPON_ART)) {
        const render = (id?: string, flash = false) => {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          drawWeapon(new CanvasGfx(ctx), kind, 65, 55, -.2, 2.4, 1, flash, id);
          return canvas.toDataURL();
        };
        const original = render(), white = render(undefined, true);
        if (render('none') !== original || render('unknown') !== original) throw Error(kind + ' missing fallback');
        const variants = new Set();
        for (const { id } of all) {
          variants.add(render(id));
          if (render(id, true) !== white) throw Error(kind + ' lost flash for ' + id);
        }
        if (variants.size !== all.length) throw Error(kind + ' reused a finish');
      }

      const map = parseMap('preview', Array.from({ length: ROWS }, (_, r) =>
        r === 9 ? 'A' + '.'.repeat(COLS - 2) + 'B' : (r >= 10 ? '#' : '.').repeat(COLS)));
      const p = makePlayer(0, 100, 400 - MOVE.hh);
      p.grounded = true;
      p.weapon = 'rocket';
      const originalState = JSON.stringify(p);
      const view = new FighterView(0x44ddff, 0x1d3377, p.x, p.y);
      view.showHud = false;
      const rig = new CanvasGfx(ctx);
      for (const seasonal of [false, true]) {
        for (const { id, base } of FINISHES) {
          view.setLook(seasonLook({ ...starterLook('blue'), finish: id }, seasonal));
          view.reset(p.x, p.y);
          view.update(p, map, 1 / 60);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.save();
          ctx.translate(0, 60 - p.y);
          view.draw(rig, p, 0);
          ctx.restore();
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let visible = false;
          for (let i = 0; i < pixels.length; i += 4) {
            if ((pixels[i] << 16 | pixels[i+1] << 8 | pixels[i+2]) === base) visible = true;
          }
          if (!visible) throw Error('Missing equipped color for ' + id + ', season=' + seasonal);
          if (JSON.stringify(p) !== originalState) throw Error('Cosmetics changed match state');
        }
      }

      document.body.style.cssText = 'background:#16142b;color:white;font:700 18px system-ui;' +
        'display:grid;grid-template-columns:repeat(4,1fr);gap:12px;align-content:start;margin:20px';
      for (const { id, name } of all) {
        const cell = document.createElement('div');
        cell.style.cssText = 'background:#302859;text-align:center;padding:14px;border-radius:14px';
        const thumb = document.createElement('canvas');
        thumb.width = 400;
        thumb.height = 240;
        thumb.style.cssText = 'display:block;width:200px;margin:auto';
        drawFinishThumb(thumb, id);
        const data = thumb.getContext('2d')!.getImageData(0, 0, thumb.width, thumb.height).data;
        let covered = 0;
        for (let i = 3; i < data.length; i += 4) {
          if (!data[i]) continue;
          covered++;
          const p = (i - 3) / 4, x = p % thumb.width, y = Math.floor(p / thumb.width);
          if (x < 2 || x > thumb.width - 3 || y < 2 || y > thumb.height - 3) throw Error(id + ' clips');
        }
        if (covered < .12 * thumb.width * thumb.height) throw Error(id + ' thumbnail missing or too small');
        cell.append(thumb, name);
        document.body.append(cell);
      }
      return Object.keys(WEAPON_ART).length;
    }, origin);
    await page.screenshot({ path: out + '/gallery.png', fullPage: true });
    console.log('PASS 12 finishes, original art, fallback and hit flash across ' + count +
      ' silhouettes, equipped under both base and season looks with unchanged match state');
  } finally { await browser.close(); }
} finally { await app.close(); }
