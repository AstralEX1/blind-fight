import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { SLOTS } from '../src/render/alien/cosmetics';
import { GEAR } from '../src/loot/catalog';
import { emptyInventory, RULES, unlock } from '../src/loot/rewards';
import { LOOT_KEY } from '../src/loot/store';
import { GUN } from '../src/sim/constants';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-artifacts');
mkdirSync(OUT, { recursive: true });

const LOOK = {
  skin: 'green', hat: 'wizard', face: 'glasses', mouth: 'mustache', body: 'armor', back: 'angel', hands: 'gauntlet',
  tint: { hat: 0, face: 0, mouth: 0, body: 0, back: 0, hands: 0 },
};
const ALT = {
  skin: 'blue', hat: 'beanie', face: 'shades', mouth: 'goatee', body: 'scarf', back: 'cape', hands: 'bands',
  tint: { hat: 0, face: 0, mouth: 0, body: 0, back: 0, hands: 0 },
};

// Use the real catalog and unlock checks in an isolated test inventory. Leave all
// other gear locked so the preview cannot pass by unlocking the entire wardrobe.
const inventory = emptyInventory();
for (const look of [LOOK, ALT]) for (const slot of SLOTS) {
  const key = `${slot}:${look[slot]}`;
  if (inventory.owned.includes(key)) continue;
  const item = GEAR.get(key);
  if (!item) throw new Error(`Unknown fixture item: ${key}`);
  inventory.shards = RULES[item.rarity].price;
  assert.ok(unlock(inventory, key), key);
}

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failed++;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function startServer(): Promise<{ url: string; proc: ChildProcess }> {
  const port = await freePort();
  const proc = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  proc.stdout?.on('data', (data) => { output += String(data); });
  proc.stderr?.on('data', (data) => { output += String(data); });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(url)).ok) return { url, proc }; } catch { /* wait for Vite */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  proc.kill();
  throw new Error(`Vite did not start: ${output.slice(-500)}`);
}

async function pageFor(browser: Browser, viewport: { width: number; height: number }, touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch });
  await context.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
  await context.addInitScript('window.__name = f => f');
  await context.addInitScript(({look, inventory, key}) => {
    localStorage.setItem(key, JSON.stringify(inventory));
    localStorage.setItem('sealed.look.v1', JSON.stringify(look));
  }, {look: LOOK, inventory, key: LOOT_KEY});
  return context.newPage();
}

async function builderPreview(browser: Browser, base: string, name: string, viewport: { width: number; height: number }): Promise<void> {
  const page = await pageFor(browser, viewport, false);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${base}/?skins=stick`);
    await page.locator('#screen-start:not([hidden])').waitFor({ timeout: 20000 });
    await page.locator('#open-collection').click();
    await page.locator('#btn-customize').click();
    await page.waitForFunction(() => {
      const game = (window as unknown as { __game?: { scene: { getScene(name: string): unknown } } }).__game;
      return !!(game?.scene.getScene('builder') as any)?.v?.cfx.lastHat;
    }, undefined, { timeout: 15000 });
    await page.waitForTimeout(500);

    const state = await page.evaluate(() => {
      const game = (window as unknown as { __game: { scene: { getScene(name: string): any } } }).__game;
      const view = game.scene.getScene('builder').v;
      return {
        headRadius: view.dim.head,
        rigHeadRadius: view.rig.dim.head,
        hatAnchor: view.cfx.lastHat,
        head: view.rig.pts[2],
        look: view.look,
        tileViewport: document.querySelector('#bld-grid')!.getBoundingClientRect().toJSON(),
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    check(`${name}: builder preview uses stick proportions`, state.headRadius <= 10 && state.rigHeadRadius <= 10, `head=${state.headRadius}, rig=${state.rigHeadRadius}`);
    check(`${name}: hat anchor follows the head`, !!state.hatAnchor && Math.hypot(state.hatAnchor.x - state.head.x, state.hatAnchor.y - state.head.y) >= 4 && Math.hypot(state.hatAnchor.x - state.head.x, state.hatAnchor.y - state.head.y) <= 8);
    check(`${name}: full Look remains attached to the preview`, SLOTS.every(slot => state.look[slot] === LOOK[slot]));
    check(`${name}: builder fits viewport without horizontal overflow`, !state.overflow, JSON.stringify(state.tileViewport));

    const selected: string[] = [];
    for (const slot of SLOTS) {
      const chosen = LOOK[slot], alternate = ALT[slot];
      await page.locator(`.bld-tab[data-tab="${slot}"]`).click();
      const tile = page.locator(`.bld-tile[data-id="${chosen}"]`);
      selected.push(`${slot}:${await tile.evaluate((el) => el.classList.contains('on'))}`);
      await page.locator(`.bld-tile[data-id="${alternate}"]`).click();
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sealed.look.v1') ?? 'null'));
      check(`${name}: ${slot} cosmetic remains selectable`, stored?.[slot] === alternate, `saved=${stored?.[slot]}`);
      await page.locator(`.bld-tile[data-id="${chosen}"]`).click();
    }
    check(`${name}: all selected cosmetic slots appear in their picker`, selected.every((x) => x.endsWith(':true')), selected.join(', '));
    await page.locator('.bld-tab[data-tab="hat"]').click();
    const locked = page.locator('.bld-tile.locked').first();
    const id = await locked.getAttribute('data-id');
    if (!id || inventory.owned.includes('hat:' + id)) throw new Error('Expected a locked hat');
    await locked.click();
    const preview = await page.evaluate(key => ({
      hat: (window as any).__game.scene.getScene('builder').v.look.hat,
      saved: JSON.parse(localStorage.getItem('sealed.look.v1')!),
      inventory: JSON.parse(localStorage.getItem(key)!),
    }), LOOT_KEY);
    assert.deepEqual(preview.inventory, inventory);
    check(`${name}: locked hat previews without equipping`, preview.hat === id && preview.saved.hat === LOOK.hat &&
      await locked.getAttribute('aria-selected') === 'false', id);
    await page.locator('.bld-tab[data-tab="face"]').click();
    assert.equal(await page.evaluate(() => (window as any).__game.scene.getScene('builder').v.look.hat), LOOK.hat);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(OUT, `${name}-builder.png`) });
    check(`${name}: no browser page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await page.context().close();
  }
}

async function fightRender(browser: Browser, base: string, name: string, viewport: { width: number; height: number }, touch = false): Promise<void> {
  const page = await pageFor(browser, viewport, touch);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${base}/?rig=1&skins=stick`);
    await page.waitForFunction(() => !!(window as unknown as { __rig?: unknown }).__rig, undefined, { timeout: 20000 });
    await page.evaluate(({ look, alt }) => {
      const scene = (window as unknown as { __rig: any }).__rig;
      scene.fighters[0].setLook(look);
      scene.fighters[1].setLook(alt);
      scene.sim.players[0].weapon = 'pistol';
    }, { look: LOOK, alt: ALT });
    await page.waitForTimeout(250);

    const state = await page.evaluate(gun => {
      const scene = (window as unknown as { __rig: any }).__rig;
      const view = scene.fighters[0];
      const p = scene.sim.players[0];
      const g = scene.g;
      // Sample one real rig frame without advancing the timers. Only capture the
      // translated, scaled gauge for player zero, not the nameplate or rival.
      function sample(reloadT: number) {
        const {translateCanvas, scaleCanvas, fillRect, restore} = g;
        let active = false, top = NaN, scale = NaN;
        const rects: number[][] = [];
        g.translateCanvas = (x: number, y: number) => {
          active = x === p.x && y === view.tag.y;
          if (active) top = y;
          return translateCanvas.call(g, x, y);
        };
        g.scaleCanvas = (x: number, y: number) => {
          if (active && x === y) scale = x;
          return scaleCanvas.call(g, x, y);
        };
        g.fillRect = (x: number, y: number, w: number, h: number) => {
          if (active) rects.push([x, y, w, h]);
          return fillRect.call(g, x, y, w, h);
        };
        g.restore = () => { active = false; return restore.call(g); };
        try {
          p.weapon = 'pistol'; p.reloadT = reloadT; p.cooldown = gun.cooldown / 2;
          scene.update(0, 0);
          return {top, scale, rects, count:view.ammoT?.text, headTop:view.tag.headTop};
        } finally { Object.assign(g, {translateCanvas, scaleCanvas, fillRect, restore}); }
      }
      const reload = sample(gun.reload / 2), firing = sample(0);
      return {
        headRadius: view.dim.head,
        rigHeadRadius: view.rig.dim.head,
        selected: view.look,
        hatAnchor: view.cfx.lastHat,
        head: view.rig.pts[2],
        rival: scene.fighters[1].look,
        reload, firing,
      };
    }, GUN);
    check(`${name}: combat view stays a stick figure`, state.headRadius <= 10 && state.rigHeadRadius <= 10, `head=${state.headRadius}, rig=${state.rigHeadRadius}`);
    const hatDistance = state.hatAnchor ? Math.hypot(state.hatAnchor.x - state.head.x, state.hatAnchor.y - state.head.y) : null;
    check(`${name}: hats track the live head pose`, hatDistance !== null && hatDistance >= 4 && hatDistance <= 8, JSON.stringify({ hatAnchor: state.hatAnchor, head: state.head, hatDistance }));
    for (const [phase, hud] of Object.entries({reload:state.reload, firing:state.firing})) {
      const {rects, scale, top} = hud;
      const ammo = rects.filter(([,y,,h]) => y === 11 && h === 6);
      const sweep = rects.filter(([,y,,h]) => y === 20 && h === 2.5);
      const hp = rects.find(([x,y,w,h]) => x === -18 && y === 1 && w === 48 && h === 5);
      check(`${name}: ${phase} rows clear the head and each other`, scale > 0 && !!hp && ammo.length > 0 &&
        hp[1]+hp[3] < ammo[0][1] && ammo[0][1]+ammo[0][3] < (sweep[0]?.[1] ?? Infinity) &&
        rects.every(([,y,,h]) => top + (y+h)*scale < hud.headTop), `scale=${scale}`);
      if (phase === 'reload') {
        assert.deepEqual(ammo, [[-29,11,42,6],[-29,11,21,6]]);
        check(`${name}: half reload hides attack cooldown`, !rects.some(([,y]) => y >= 19));
      } else {
        // The rig tops up the pistol on every update. Each loaded cell overlays a track.
        assert.equal(hud.count, String(GUN.ammo));
        assert.equal(ammo.length, GUN.ammo * 2);
        assert.equal(new Set(ammo.map(([x]) => x)).size, GUN.ammo);
        assert.deepEqual(sweep, [[-27,20,54,2.5],[-27,20,27,2.5]]);
        check(`${name}: ammo cells and half cooldown are separate`, ammo.every(([,,w]) => w > 0 && w < 42));
      }
    }
    check(`${name}: both combat looks match all slots`, SLOTS.every(slot => state.selected[slot] === LOOK[slot] && state.rival[slot] === ALT[slot]));
    await page.screenshot({ path: join(OUT, `${name}-fight-standing.png`) });
    await page.keyboard.press('K');
    await page.waitForTimeout(350);
    const fallen = await page.evaluate(() => {
      const view = (window as unknown as { __rig: any }).__rig.fighters[0];
      return { dead: view.dead, hatPiece: view.cfx.piece?.id ?? null, look: view.look };
    });
    check(`${name}: fallen figure keeps cosmetics while the hat tumbles`, fallen.dead && fallen.hatPiece === LOOK.hat && SLOTS.every(slot => fallen.look?.[slot] === LOOK[slot]), JSON.stringify(fallen));
    await page.screenshot({ path: join(OUT, `${name}-fight-fallen.png`) });

    check(`${name}: no browser page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await page.context().close();
  }
}

const server = await startServer();
let browser: Browser | null = null;
try {
  browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  await builderPreview(browser, server.url, 'desktop', { width: 1280, height: 720 });
  await builderPreview(browser, server.url, 'mobile-portrait', { width: 390, height: 844 });
  await fightRender(browser, server.url, 'desktop', { width: 1280, height: 720 });
  await fightRender(browser, server.url, 'mobile-landscape', { width: 844, height: 390 }, true);
} finally {
  await browser?.close();
  if (server.proc.exitCode === null && server.proc.signalCode === null) {
    await new Promise<void>((resolve) => {
      server.proc.once('exit', () => resolve());
      server.proc.kill('SIGTERM');
    });
  }
}

assert.equal(failed, 0, `${failed} render-art check(s) failed`);
console.log('all render-art checks passed');