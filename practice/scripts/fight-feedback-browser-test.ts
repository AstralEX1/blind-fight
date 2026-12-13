// Browser regression for camera/input alignment and the rendered FX atlas.
// Run in game/ with node --import tsx scripts/fight-feedback-browser-test.ts
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { COLS, ROWS } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { buildStats } from '../src/sim/upgrades';
import { IDLE_INPUT, kill, makeWorld, step } from '../src/sim/world';

// Generate the card events from the real rules so changes to the order of a stacked block are caught.
function powerFixture() {
  const rows = Array.from({ length: ROWS }, () => '.'.repeat(COLS));
  rows[10] = '.........A...........B'.padEnd(COLS, '.');
  rows[12] = '#'.repeat(COLS);
  const w = makeWorld(parseMap('Feedback', rows),
    [buildStats(['upg_shockwave', 'upg_blink', 'upg_leech']), buildStats(['upg_phoenix'])]);
  const [left, right] = w.players;
  left.x = 368; right.x = 840;
  left.y = right.y = 448;
  const events = step(w, [{ ...IDLE_INPUT, block: true }, IDLE_INPUT]);
  kill(w, right, 0, 260, 0, events, { cause: 'melee' });
  return { players: w.players, events };
}

const app = await createServer({ cacheDir: 'test-artifacts/feedback/vite', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await app.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'no-preference' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(app.resolvedUrls!.local[0]) ? route.continue() : route.abort());
  await page.addInitScript('window.__name = function (fn) { return fn; }');
  await page.goto(app.resolvedUrls!.local[0] + '?practice=1&nolf&lat=0&seed=642&autoplay=1&weapon=pistol');
  await page.mouse.move(920, 400);
  // Use the normal practice route and the real first deal. Once the fight begins, drive a deterministic render
  // fixture via the existing Vite-only scene inspector. This fixture never changes any submitted match state.
  await page.waitForFunction(() => {
    const a = (window as any).__arena;
    if (a?.phase !== 'fight') return false;
    a.game.loop.sleep();
    return true;
  }, null, { timeout: 90_000 });
  await mkdir('test-artifacts/feedback', { recursive: true });
  const state = await page.evaluate(() => {
    const a = (window as any).__arena;
    const cam = a.cameras.main, rig = a.camRig, fx = a.fx;
    const [left, right] = a.world.players;
    a.phase = 'between';
    a.world.bullets.length = 0;
    a.world.guns.length = 0;
    a.fx.clear();
    let clock = performance.now();
    const render = (ms: number) => { clock += ms; a.game.step(clock, ms); };
    const names = () => fx.frames.flatMap((frames: string[], i: number) => frames.slice(0, fx.used[i]));
    (window as any).feedbackFixture = { render, names };
    for (const [p, x] of [[left, 440], [right, 840]]) {
      Object.assign(p, { x, y: 448, vx: 0, vy: 0, aim: p.id ? Math.PI : 0, grounded: true, blockT: 0 });
      a.views[p.id].reset(p.x, p.y);
    }
    rig.startBattle();
    for (let i = 0; i < 160; i++) {
      rig.advance(1 / 60);
      rig.present(1 / 60, false);
    }
    render(0);
    const angleErrors: number[] = [];
    const checkAim = () => {
      const m = cam.matrixCombined.matrix;
      const fx = left.x * m[0] + left.y * m[2] + m[4], fy = left.x * m[1] + left.y * m[3] + m[5];
      const ptr = a.input.activePointer;
      const expected = Math.atan2(ptr.y - fy, ptr.x - fx);
      const actual = a.input2.read(left.x, left.y, left.aim).aim;
      angleErrors.push(Math.abs(actual - expected));
    };
    checkAim();
    a.me = 1;
    const before = cam.scrollX;
    a.handleEvents([{ t: 'shot', p: 1, x: right.x, y: right.y, a: Math.PI, recoil: 160, weapon: 'pistol' }]);
    render(0);
    const guestKick = cam.scrollX - before;
    a.me = 0;
    checkAim();
    for (let i = 0; i < 14; i++) { render(1000 / 60); checkAim(); }

    fx.clear();
    fx.shot(0, left.x, left.y, 0, 55, 'minigun');
    render(50);
    const firstFlash = names().includes('cone');
    render(50);
    const expiredFlash = !names().includes('cone');

    fx.clear();
    const hit = { t: 'hit', by: 0, p: 1, x: right.x - 11, y: right.y - 11, vx: 1, vy: 0, dmg: 6 };
    a.handleEvents([hit]);
    const lightCount = fx.count;
    fx.clear();
    a.handleEvents(Array.from({ length: 6 }, (_, n) => ({ ...hit, dmg: 11, y: hit.y + 3 * n })));
    const heavyCount = fx.count;
    a.handleEvents([hit]);
    a.handleEvents([hit]);
    // A second hit should refresh the marker even while hit-stop freezes ordinary particles.
    render(0);
    const contacts = names().filter((n: string) => n === 'contact').length;
    const pointer = [a.input.activePointer.x, a.input.activePointer.y];
    return { guestKick, maxError: Math.max(...angleErrors), pointer, lightCount, heavyCount, contacts, firstFlash, expiredFlash };
  });
  console.log('Contact fixture', state);
  assert(Math.abs(state.guestKick - 10) < 0.1, 'Arena must route the actual local seat to the camera');
  assert(Math.abs(state.pointer[0] - 1380) < 2 && Math.abs(state.pointer[1] - 600) < 2, 'pointer did not land on canvas');
  assert(state.maxError < 1e-5, 'screen-space reticle and world angle diverged');
  assert(state.firstFlash && state.expiredFlash, 'short-lived flashes should render once on a slow frame');
  assert(state.lightCount < state.heavyCount && state.heavyCount < 45, 'expected one weighted contact');
  assert.equal(state.contacts, 1);
  await page.locator('#world-banner').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#fight-pop .ann-word')!).opacity === '0');
  await page.evaluate(() => {
    const { render } = (window as any).feedbackFixture;
    for (let i = 0; i < 5; i++) render(1000 / 60);
  });
  await page.screenshot({ path: 'test-artifacts/feedback/contact.png' });
  const result = await page.evaluate(() => {
    const a = (window as any).__arena;
    const { render, names } = (window as any).feedbackFixture;
    const [left, right] = a.world.players;
    a.fx.clear();
    left.grounded = false;
    left.vy = -900;
    right.blockT = 0.4;
    a.handleEvents([{ t: 'blocked', p: 1, x: right.x - 28, y: right.y }]);
    render(0);
    const guard = names().includes('arc') && names().includes('ring2');
    a.fx.clear();
    right.blockT = 0;
    render(0);
    const speedLines = names().filter((n: string) => n === 'streak').length;
    left.vy = 0;
    const b = { id: 42, kind: 'bullet', x: 600, y: 400, vx: 820, vy: 0, bounces: 0, owner: 0, growRate: 1, growCap: 2, r: 5, age: 0 };
    const head = () => {
      a.fx.render([b], 0);
      return a.fx.pool[0][a.fx.frames[0].indexOf('comet')].scaleY;
    };
    const small = head();
    b.age = 2;
    const grown = head();
    Object.assign(b, { owner: 1, reflected: true, x: 830, vx: -820 });
    head();
    const reflected = names().includes('ring2') && !names().includes('streak');
    a.fx.clear();
    a.fx.update(0);
    for (let i = 0; i < 15; i++) a.fx.render([{ ...b, kind: 'rocket' }], 0);
    return { guard, speedLines, ratio: grown / small, reflected, frozenEmissions: a.fx.count };
  });
  console.log('Guard and projectile fixture', result);
  assert(result.guard && result.reflected && result.speedLines === 2);
  assert.equal(result.ratio, 2);
  assert.equal(result.frozenEmissions, 0);
  const powers = await page.evaluate(({ players, events }) => {
    const a = (window as any).__arena;
    const { render, names } = (window as any).feedbackFixture;
    a.fx.clear();
    a.world.players = players;
    for (const p of players) a.views[p.id].reset(p.x, p.y);
    a.handleEvents(events);
    players[1].invulnT *= 0.65;
    render(50);
    render(50);
    const seen = names();
    return { wings: seen.filter((n: string) => n === 'wing').length, shockwave: seen.filter((n: string) => n === 'wave').length, blink: seen.includes('cap') };
  }, powerFixture());
  console.log('Card powers', powers);
  assert.deepEqual(powers, { wings: 2, shockwave: 12, blink: true });
  await page.screenshot({ path: 'test-artifacts/feedback/powers.png' });
  const collect = await page.evaluate(() => {
    const a = (window as any).__arena;
    const { render, names } = (window as any).feedbackFixture;
    const p = a.world.players[1];
    p.invulnT = 0;
    p.aim = -Math.PI / 2;
    p.weapon = 'pistol';
    p.ammo = 3;
    a.handleEvents([{ t: 'pickup', p: 1, x: p.x + 26, y: p.y + 24, weapon: p.weapon }]);
    render(50);
    const glints = names().filter((n: string) => n === 'star').length;
    const phoenixExpired = !names().includes('wing');
    for (let i = 0; i < 7; i++) render(40);
    const glintsExpired = !names().includes('star');
    a.handleEvents([{ t: 'shot', p: 1, x: p.x, y: p.y, recoil: 160, weapon: p.weapon, a: p.aim }]);
    render(16);
    const tip = a.views[p.id].muzzle(p.weapon);
    const sprites = a.fx.frames[0].slice(0, a.fx.used[0]);
    const flash = a.fx.pool[0][sprites.lastIndexOf('muzzle')];
    const tag = a.views[p.id].tag;
    const belowHud = flash.y - flash.displayWidth * (1 - flash.originX) >= tag.y + tag.tail;
    const clear = belowHud && sprites.filter((n: string) => n === 'muzzle').length === 1;
    return { glints, glintsExpired, phoenixExpired, clear, drift: Math.hypot(flash.x - tip.x, flash.y - tip.y) };
  });
  console.log('Pickup and vertical pose', collect);
  assert.deepEqual(collect, { glints: 3, glintsExpired: true, phoenixExpired: true, clear: true, drift: 0 });
  await page.screenshot({ path: 'test-artifacts/feedback/vertical.png' });
  const leech = await page.evaluate(() => {
    const a = (window as any).__arena;
    const { render } = (window as any).feedbackFixture;
    const [source, target] = a.world.players;
    const plus = () => a.fx.frames[2].slice(0, a.fx.used[2]).filter((n: string) => n === 'rect').length === 4;
    const hit = { t: 'hit', by: 0, p: 1, x: target.x - 8, y: target.y, vx: 1, vy: 0, dmg: 25 };
    a.fx.clear();
    source.blockT = 0;
    render(0);
    a.handleEvents([hit]);
    render(0);
    const full = plus();
    source.hp -= 18;
    render(0);
    source.hp += 8;
    a.handleEvents([hit]);
    render(0);
    return { full, restored: plus() };
  });
  assert.deepEqual(leech, { full: false, restored: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const calm = await page.evaluate(() => {
    const a = (window as any).__arena;
    const { render, names } = (window as any).feedbackFixture;
    const cam = a.cameras.main;
    a.fx.clear();
    const player = a.world.players[0];
    Object.assign(player, { vy: -900, grounded: false });
    a.camRig.startBattle();
    const from = { p: 0, x: player.x - 160, y: player.y };
    a.handleEvents([{ t: 'block', ...from }, { t: 'ability', kind: 'shockwave', ...from },
      { t: 'ability', p: 0, x: player.x, y: player.y, kind: 'teleport' }]);
    render(20);
    const wave = a.fx.pool[0][a.fx.frames[0].indexOf('wave')];
    const staticPowers = !names().includes('cap') && Math.abs(wave.x - from.x - player.stats.shockR) < 0.01;
    a.camRig.event({ t: 'death', p: 0, by: 1, x: 450, y: 140, vx: -610, vy: 60, selfOut: false });
    a.phase = 'dying'; a.phaseT = 0;
    render(40);
    return [cam.zoom, cam.rotation, a.camRig.mapOffsetY, names().includes('streak'), staticPowers];
  });
  assert.deepEqual(calm, [1.5, 0, 0, false, true]);
  assert.deepEqual(errors, []);
  console.log('PASS render feedback, screen-space aim, guest recoil, live reduced motion');
} finally {
  await browser.close();
  await app.close();
}
