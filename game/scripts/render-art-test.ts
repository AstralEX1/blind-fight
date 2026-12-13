import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';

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
  await context.addInitScript((look) => localStorage.setItem('sealed.look.v1', JSON.stringify(look)), LOOK);
  return context.newPage();
}

async function builderPreview(browser: Browser, base: string, name: string, viewport: { width: number; height: number }): Promise<void> {
  const page = await pageFor(browser, viewport, false);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${base}/?skins=stick`);
    await page.locator('#screen-start:not([hidden])').waitFor({ timeout: 20000 });
    await page.locator('#btn-customize').click();
    await page.waitForFunction(() => {
      const game = (window as unknown as { __game?: { scene: { getScene(name: string): unknown } } }).__game;
      return !!game?.scene.getScene('builder');
    }, { timeout: 15000 });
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
    check(`${name}: full Look remains attached to the preview`, ['hat', 'face', 'mouth', 'body', 'back', 'hands'].every((slot) => state.look[slot] === LOOK[slot as keyof typeof LOOK]));
    check(`${name}: builder fits viewport without horizontal overflow`, !state.overflow, JSON.stringify(state.tileViewport));

    const selected: string[] = [];
    for (const [slot, chosen, alternate] of [
      ['hat', 'wizard', 'beanie'], ['face', 'glasses', 'shades'], ['mouth', 'mustache', 'goatee'],
      ['body', 'armor', 'scarf'], ['back', 'angel', 'cape'], ['hands', 'gauntlet', 'bands'],
    ]) {
      await page.locator(`.bld-tab[data-tab="${slot}"]`).click();
      const tile = page.locator(`.bld-tile[data-id="${chosen}"]`);
      selected.push(`${slot}:${await tile.evaluate((el) => el.classList.contains('on'))}`);
      await page.locator(`.bld-tile[data-id="${alternate}"]`).click();
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sealed.look.v1') ?? 'null'));
      check(`${name}: ${slot} cosmetic remains selectable`, stored?.[slot] === alternate, `saved=${stored?.[slot]}`);
      await page.locator(`.bld-tile[data-id="${chosen}"]`).click();
    }
    check(`${name}: all selected cosmetic slots appear in their picker`, selected.every((x) => x.endsWith(':true')), selected.join(', '));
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
    await page.waitForFunction(() => !!(window as unknown as { __rig?: unknown }).__rig, { timeout: 20000 });
    await page.evaluate(({ look, alt }) => {
      const scene = (window as unknown as { __rig: any }).__rig;
      scene.fighters[0].setLook(look);
      scene.fighters[1].setLook(alt);
      const p = scene.sim.players[0];
      p.weapon = 'pistol'; p.ammo = 1; p.reloadT = 1.2; p.cooldown = 0.22;
      (window as unknown as { __renderHudTimer?: number }).__renderHudTimer = window.setInterval(() => {
        p.weapon = 'pistol'; p.reloadT = 1.2; p.cooldown = 0.22;
      }, 30);
      const graphics = scene.g;
      const original = graphics.fillRect;
      const rects: number[][] = [];
      graphics.fillRect = function (x: number, y: number, w: number, h: number) {
        rects.push([graphics.scene.game.loop.frame, x, y, w, h]);
        return original.call(this, x, y, w, h);
      };
      (window as unknown as { __renderRects: number[][]; __restoreRects: () => void }).__renderRects = rects;
      (window as unknown as { __restoreRects: () => void }).__restoreRects = () => { graphics.fillRect = original; };
    }, { look: LOOK, alt: ALT });
    await page.waitForTimeout(250);

    const state = await page.evaluate(() => {
      const scene = (window as unknown as { __rig: any }).__rig;
      const view = scene.fighters[0];
      const p = scene.sim.players[0];
      const head = view.rig.pts[2];
      const rects = (window as unknown as { __renderRects: number[][] }).__renderRects;
      const frame = Math.max(...rects.map(([f]) => f));
      const frameRects = rects.filter(([f]) => f === frame);
      const canvas = scene.g.scene.sys.game.canvas as HTMLCanvasElement;
      const screenScale = canvas.getBoundingClientRect().width / canvas.width * scene.cameras.main.zoom;
      const hudScale = Math.max(1, Math.min(2.6, 1 / screenScale));
      const barW = 42 * hudScale;
      const barH = 5 * hudScale;
      const rows = frameRects.filter(([, x, y, w, h]) => Math.abs(x + w / 2 - p.x) < 3 && Math.abs(w - barW) < 1 && Math.abs(h - barH) < 1 && y < head.y - view.dim.head);
      return {
        headRadius: view.dim.head,
        rigHeadRadius: view.rig.dim.head,
        selected: view.look,
        hatAnchor: view.cfx.lastHat,
        head,
        statusRows: [...new Set(rows.map((r) => r[2]))].sort((a, b) => a - b),
        statusBarHeight: barH,
        rectCount: rects.length,
      };
    });
    check(`${name}: combat view stays a stick figure`, state.headRadius <= 10 && state.rigHeadRadius <= 10, `head=${state.headRadius}, rig=${state.rigHeadRadius}`);
    const hatDistance = state.hatAnchor ? Math.hypot(state.hatAnchor.x - state.head.x, state.hatAnchor.y - state.head.y) : null;
    check(`${name}: hats track the live head pose`, hatDistance !== null && hatDistance >= 4 && hatDistance <= 8, JSON.stringify({ hatAnchor: state.hatAnchor, head: state.head, hatDistance }));
    check(`${name}: ammo and attack cooldown have separate overhead rows`, state.statusRows.length >= 2, `rows=${state.statusRows.join(',')}, rects=${state.rectCount}`);
    check(`${name}: overhead rows do not overlap`, state.statusRows.length >= 2 && state.statusRows.slice(1).every((y, i) => y - state.statusRows[i] >= state.statusBarHeight + 1), state.statusRows.join(', '));
    check(`${name}: selected cosmetics remain on the fight view`, ['wizard', 'glasses', 'mustache', 'armor', 'angel', 'gauntlet'].every((slot) => state.selected[slot] === LOOK[slot as keyof typeof LOOK]));
    await page.screenshot({ path: join(OUT, `${name}-fight-standing.png`) });
    await page.keyboard.press('K');
    await page.waitForTimeout(350);
    const fallen = await page.evaluate(() => {
      const view = (window as unknown as { __rig: any }).__rig.fighters[0];
      return { dead: view.dead, hatPiece: view.cfx.piece?.id ?? null, look: view.look };
    });
    check(`${name}: fallen figure keeps cosmetics while the hat tumbles`, fallen.dead && fallen.hatPiece === LOOK.hat && ['hat', 'face', 'mouth', 'body', 'back', 'hands'].every((slot) => fallen.look?.[slot] === LOOK[slot as keyof typeof LOOK]), JSON.stringify(fallen));
    await page.screenshot({ path: join(OUT, `${name}-fight-fallen.png`) });
    await page.evaluate(() => {
      const w = window as unknown as { __renderHudTimer?: number; __restoreRects?: () => void };
      if (w.__renderHudTimer) clearInterval(w.__renderHudTimer);
      w.__restoreRects?.();
    });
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