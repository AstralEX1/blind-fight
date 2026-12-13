// Browser regression for the two actual HUD stacks, including guest identity, close contact and the camera edges.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const app = await createServer({
  configLoader: 'native', envDir: false, cacheDir: 'test-artifacts/.vite-fighter-labels',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();
try {
  const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--disable-gpu'];
  const browser = await chromium.launch({ args });
  try {
    for (const [width, height] of [[1280, 720], [844, 390], [568, 320]]) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
      await page.addInitScript('window.__name = (f) => f;');
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
      await page.goto(app.resolvedUrls!.local[0] + '?practice=1&nolf&light=0&skins=blaze,bolt');
      await page.waitForFunction(() => !!(window as any).__arena);
      const results = await page.evaluate(() => {
        const s = (window as any).__arena;
        const [p0, p1] = s.world.players;
        const cam = s.cameras.main;
        s.me = 1; // Simulate a guest perspective, without entering a room.
        s.rounds = [1, 0];
        const result = [];
        for (const [ax, ay, bx, by, zoom, raised, guard] of [
          [633, 450, 645, 450, 1.5], [674, 450, 638, 450, 1.63],
          [24, 525, 38, 520, 1.5], [1220, 488, 1232, 490, 1.5],
          [618, 70, 636, 65, 1.5], [626, 402, 626, 442, 1.74],
          [580, 250, 880, 250, 1.5],
          [640, 70, 640, 266, 1.5], [640, 290, 640, 96, 1.7],
          [640, 120, 640, 400, 1.7], [640, 200, 640, 445, 1.74],
          [640, 230, 640, 550, 1.74], [500, 550, 800, 550, 1.5, 1],
          [500, 475, 800, 475, 1.5, 0, 1], [500, 175, 800, 175, 1.5, 0, 1],
          [520, 430, 720, 430, 1.5, 2], [628, 430, 648, 440, 1.65, 2],
          [22, 412, 1232, 520, 1.62, 2],
        ]) {
          cam.setZoom(zoom).centerOn(640, 360);
          for (const p of [p0, p1]) {
            p.x = p.id ? bx : ax;
            p.y = p.id ? by : ay;
            // Check both a vertical pose and the broad weapon silhouettes during a jump.
            p.weapon = raised === 2 ? (p.id ? 'hammer' : 'chainsaw') : raised ? (p.id ? 'spear' : 'rocket') : 'pistol';
            const angle = raised === 2 ? .55 : 1.54;
            p.aim = (p.id ? -Math.PI : 0) + (raised ? (p.id ? angle : -angle) : 0);
            p.blockT = guard ? 0.2 : 0;
            p.ammo = p.id === 1 ? 0 : 1;
            p.reloadT = p.id === 1 ? 0.45 : 0;
            const v = s.views[p.id];
            v.reset(p.x, p.y);
            for (let i = 0; i < (raised ? 30 : 1); i++) v.update(p, s.world.map, 1 / 60);
            if (raised === 2) {
              v.onJump();
              for (let n = 0; n < 4; n++) v.update(p, s.world.map, 1 / 60);
            }
            v.onPickup(p.weapon);
          }
          s.render();
          // The only persistent text over a fighter is its identity and a real ammo count.
          const groups = s.views.map((v: any, seat: number) => {
            const player = s.world.players[seat];
            if (v.ammoT?.text !== String(player.ammo)) throw Error('expected remaining ammo, got ' + v.ammoT?.text);
            const canvas = s.game.canvas;
            const size = parseFloat(v.ammoT.style.fontSize) * v.ammoT.scaleY * cam.zoom * canvas.getBoundingClientRect().width / canvas.width;
            if (size < 8.9) throw Error('ammo text too small: '+size.toFixed(2)+' CSS px');
            const labels = [v.nameT, v.ammoT, v.weaponText].map(t => {
              const b = t.getBounds();
              return { text: t.text, visible: t.visible, x: b.x, y: b.y, r: b.right, b: b.bottom };
            });
            // The action meter is drawn on the shared graphics object. Include the entire occupied
            // interval in the camera-edge and paired-overlap checks, even when a cooldown is empty.
            const tag = v.tag;
            const top = tag.y + s.g.y - (tag.below ? 0 : Math.min(9 * tag.scale, Math.abs(tag.x - player.x) * 9 / 40));
            const meter = { text: 'gauges', visible: true, x: tag.x - 34 * tag.scale, r: tag.x + 34 * tag.scale,
              y: top - 2 * tag.scale, b: top + tag.tail };
            if (guard) {
              const center = player.y + s.g.y;
              if (tag.below ? labels[2].y < center + 60 : meter.b > center - 60)
                throw Error('Shield burst covers fighter status');
            }
            return [...labels, meter];
          });
          if (raised) {
            for (const p of [p0, p1]) {
              const v = s.views[p.id];
              const hand = v.rig.pts[4], head = v.rig.pts[2];
              if (raised === 2) {
                const edge = hand.y - 8 * Math.sin(.55) - (p.id ? 17 : 16);
                const top = v.xfOn ? v.xfY + (edge - v.xfY) * v.xfSy : edge;
                if (!v.tag.below && groups[p.id][3].b > top + s.g.y) throw Error('weapon crosses the action row');
                continue;
              }
              if (Math.abs(hand.x - head.x) < v.dim.head) throw Error('raised prop covers the face');
              if (groups[p.id][3].b > v.muzzle(p.weapon).y + s.g.y) throw Error('raised prop crosses the action row');
            }
          }
          const hw = cam.width / (2 * zoom), hh = cam.height / (2 * zoom);
          result.push({ groups, bounds: [640 - hw, 640 + hw, 360 - hh, 360 + hh] });
        }
        // Reusing the fighters across battles must hide the old ribbon and the ammo row.
        for (const p of [p0, p1]) {
          p.weapon = null;
          s.views[p.id].reset(p.x, p.y);
          s.views[p.id].update(p, s.world.map, 1 / 60);
        }
        s.render();
        for (const v of s.views) if (v.ammoT.visible || v.weaponText.visible) throw Error('stale weapon status after reset');
        return result;
      });
      for (const [i, { groups, bounds }] of results.entries()) {
        const [left, right, top, bottom] = bounds;
        const note = width + ' case ' + i;
        for (const a of groups[0]) for (const b of groups[1]) {
          assert.ok(a.x >= b.r || b.x >= a.r || a.y >= b.b || b.y >= a.b, note + ' overlapping ' + a.text + ' and ' + b.text);
        }
        assert.equal(groups[1][0].text, 'YOU', note + ' guest label');
        assert.notEqual(groups[0][0].text, 'YOU', note + ' host label');
        for (const [name, ammo, pickup, meter] of groups) {
          assert.ok(name.b <= meter.y && ammo.y >= meter.y && ammo.b <= meter.b + 1 && pickup.b <= name.y, note + ' stacked labels overlap');
          for (const el of [name, ammo, pickup, meter]) {
            assert.ok(el.visible && el.x >= left && el.r <= right && el.y >= top && el.b <= bottom, note + ' clipped: ' + JSON.stringify(el));
          }
        }
      }
      assert.deepEqual(errors, []);
      console.log('PASS fighter labels', width, height, results.length, 'paired poses');
      await page.close();
    }
  } finally { await browser.close(); }
} finally { await app.close(); }
