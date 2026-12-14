// From game/ run node --import tsx scripts/input-journey-test.ts.
// Traverse the real practice flow and sample live frame inputs without editing the game state.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/controls';
await mkdir(out, { recursive: true });
const app = await createServer({
  cacheDir: out + '/journey-vite',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await app.listen();

async function inspectHud(page: Page, touch: boolean) {
  const known = page.locator('.bf-hud-me .bf-slot.known[data-card]').first();
  const pop = page.locator('.bf-hud .bf-pop');
  await known.waitFor({ timeout: 8_000 });
  const decorations = ['#score', '#world-chip', '#world-banner', '.bf-chip', '.bf-banners',
    '.bf-hud', '.bf-hud-me', '.bf-hud-bot', '.bf-hud-bot .sealed'];
  const occlusions = await page.evaluate(selectors => selectors.filter(selector => {
    const el = document.querySelector(selector);
    return !el || getComputedStyle(el).pointerEvents !== 'none';
  }), decorations);
  assert.deepEqual(occlusions, [], 'Decorative UI would intercept combat input');
  assert.equal(await page.locator('.bf-hud-bot .bf-slots [data-card]').count(), 0, 'Rival hand must stay sealed');
  const toggle = () => touch ? known.tap() : known.click();
  await toggle();
  await pop.waitFor({ timeout: 3_000 });
  assert.equal(await known.getAttribute('aria-expanded'), 'true');
  assert.equal(await pop.locator('strong').textContent(), await known.locator('b').textContent());
  const bounds = (await pop.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= height);
  const textHit = await pop.locator('p').evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
  });
  assert(textHit, 'Card text must absorb input instead of firing through the inspector');
  await page.screenshot({ path: out + '/card-' + width + '.png', scale: 'css' });
  await toggle();
  assert.equal(await pop.count(), 0);
  await toggle();
  const close = pop.getByRole('button', { name: 'Close card details' });
  if (touch) await close.tap(); else await close.click();
  assert.equal(await pop.count(), 0);
  await toggle();
  await page.keyboard.press('Escape');
  assert.equal(await pop.count(), 0);
  assert.equal(await known.getAttribute('aria-expanded'), 'false');
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const idle = await page.evaluate(() => (window as any).__feedback);
  assert.equal(idle.phase, 'fight');
  assert(!idle.jump && !idle.attack && !idle.block && !idle.pre, 'A menu or HUD press leaked into gameplay');
}

async function inspectPause(page: Page, touch: boolean) {
  const trigger=page.locator('#pause-fight');
  const paused=page.locator('#practice-pause[open]');
  const width=page.viewportSize()!.width;
  const frame=()=>page.evaluate(()=>{
    const arena=(window as any).__arena;
    return {phase:arena.phase,elapsed:arena.phaseT,tick:arena.world.time,moves:arena.world.players.map((p:any)=>[p.x,p.y])};
  });
  if (touch) await trigger.tap();
  else await page.keyboard.press('Escape');
  await paused.waitFor({timeout:5000});
  const before=await frame();
  assert.equal(before.phase,'fight');
  assert.equal(await paused.locator('.bf-pocket').count(),8);
  assert.equal(await paused.locator('.bf-starting').count(),0);
  assert.equal(await paused.locator('.bf-pocket.held').count(),1);
  assert.equal(await page.locator('#touch').isVisible(),false);
  assert.ok(await paused.evaluate(el=>el.clientHeight+1>=el.scrollHeight && el.clientWidth+1>=el.scrollWidth));
  const toggle=paused.locator('[data-setting="bf-sounds"]');
  const was=await toggle.getAttribute('aria-pressed');
  await toggle.click();
  assert.notEqual(await toggle.getAttribute('aria-pressed'),was);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'),was);
  await page.screenshot({path:out+'/paused-'+width+'.png',scale:'css'});
  await paused.locator('.bf-pocket.held').first().click();
  await paused.locator('.bf-history').waitFor({timeout:5000});
  await page.keyboard.press('Escape');
  assert.equal(await paused.locator('.bf-history').count(),0);
  assert.ok(await paused.isVisible());
  await page.keyboard.press('Space');
  await page.waitForTimeout(250);
  assert.deepEqual(await frame(),before);
  if (touch) await page.locator('#resume-fight').tap();
  else await page.keyboard.press('p');
  await paused.waitFor({state:'detached',timeout:3500});
  await page.waitForFunction(time=>(window as any).__arena.world.time>time,before.tick);
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await paused.waitFor({timeout:5000});
  await page.keyboard.press('Escape');
  await paused.waitFor({state:'detached',timeout:3500});
  assert.notEqual(await trigger.evaluate(b=>b===document.activeElement),true,'Space must not reopen the dialog');
  await page.waitForFunction(()=>(window as any).__arena.input2.mode==='fight');
  console.log('PASS practice pause stops physics, holds the deck, syncs settings, resumes and handles focus loss',width);
}

async function play(page: Page, touch: boolean) {
  const url = app.resolvedUrls!.local[0];
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().url().startsWith(url)) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  await page.goto(url + '?practice=1&lat=0&seed=913&nolf&onboard=0');
  await page.waitForFunction(() => !!(window as any).__arena);
  await page.evaluate(() => {
    const a = (window as any).__arena;
    const seen = { jump: false, attack: false, block: false, pre: false, phase: '', fullscreen: false };
    if (document.fullscreenEnabled) {
      const el = document.documentElement, request = el.requestFullscreen.bind(el);
      el.requestFullscreen = options => {
        seen.fullscreen = options?.navigationUI === 'hide' && navigator.userActivation.isActive;
        return request(options);
      };
    }
    (window as any).__feedback = seen;
    a.events.on('postupdate', () => {
      seen.phase = a.phase;
      const i = a.lastInput;
      if (a.phase === 'fight') {
        seen.jump ||= i.jumpPressed;
        seen.attack ||= i.fire;
        seen.block ||= i.block;
      } else if (a.phase === 'draft' || a.phase === 'pick' || a.phase === 'intro') {
        seen.pre ||= i.fire || i.jumpPressed || i.block;
      }
    });
  });
  const start = page.locator('#btn-play');
  if (touch) await start.tap(); else await start.click();
  const available = await page.evaluate(() => document.fullscreenEnabled);
  assert.equal(await page.evaluate(() => (window as any).__feedback.fullscreen), touch && available, 'Mobile Play should request fullscreen on the user gesture');
  for (const cat of ['mission']) {
    const row = page.locator(`.bf-draft[data-category="${cat}"]:not(.locked)`);
    const firstCard = row.locator('.bf-cards .cv:enabled').first();
    await firstCard.waitFor();
    if (touch) {
      await firstCard.tap();
      await row.locator('.bf-lock').tap();
    } else {
      await page.keyboard.press('1');
      await page.keyboard.press('Enter');
    }
  }
  await page.waitForFunction(() => (window as any).__arena.phase === 'fight', null, { timeout: 90_000 });
  await inspectHud(page, touch);
  await inspectPause(page, touch);
  const { width, height } = page.viewportSize()!;
  console.log('PASS title, draft, HUD card details and decorative click-through', width, height);
  if (touch) {
    const hits = await page.evaluate(() => {
      const a = (window as any).__arena;
      const sizes = [...document.querySelectorAll<HTMLElement>('#touch .stick, #touch .tbtn')].map(el => {
        const r = el.getBoundingClientRect();
        // The resting stick is a hint; its press area is the left thumb zone underneath it.
        const target = el.id === 'stick-move' ? document.getElementById('stick-zone')! : el;
        return [el.id, r.width, r.height, target.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2))];
      });
      return { sizes, players: a.world.players.map((p:any) => [p.x,p.y]) };
    });
    assert.equal(hits.sizes.length, 4);
    for (const [id, w, h, live] of hits.sizes) assert(live && Number(w) >= 44 && Number(h) >= 44, String(id));
    assert.equal(hits.players.length, 2);
    await page.locator('#btn-jump').tap();
    await page.locator('#btn-block').tap();
    const aim = (await page.locator('#btn-aim').boundingBox())!;
    const move = (await page.locator('#stick-move').boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const one = { id: 1, x: aim.x + aim.width * .88, y: aim.y + aim.height * .58 };
    const two = { id: 2, x: move.x + move.width * .2, y: move.y + move.height * .5 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one, two] });
    assert.equal(await page.locator('#touch [data-held]').count(), 2);
    await page.waitForFunction(() => (window as any).__feedback.attack, null, { timeout: 8_000 });
    await page.screenshot({ path: out + '/play-' + width + '.png', scale: 'css' });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(start => {
      const a = (window as any).__arena;
      return a.phase === 'fight' && a.world.players.every((p:any, i:number) =>
        a.views[i].nameT.visible && Math.hypot(p.x-start[i][0], p.y-start[i][1]) > 1);
    }, hits.players, {timeout:8000});
    console.log('PASS both fighters moved with visible labels; touch targets', hits.sizes);
  } else {
    await page.keyboard.press('w');
    await page.keyboard.press('Shift');
    await page.mouse.click(760, 390);
    await page.waitForFunction(() => (window as any).__feedback.attack, null, { timeout: 8_000 });
    await page.screenshot({ path: out + '/play-' + width + '.png', scale: 'css' });
  }
  const seen = await page.evaluate(() => (window as any).__feedback);
  assert(seen.jump && seen.attack && seen.block && !seen.pre, 'Expected jump, attack and block in first fight');
  const canvas = (await page.locator('#game canvas').boundingBox())!;
  assert(canvas.y >= 0 && canvas.y + canvas.height <= height + 1);
  if (touch) {
    const left = (await page.locator('#stick-move').boundingBox())!;
    const right = (await page.locator('#btn-aim').boundingBox())!;
    assert.deepEqual(canvas,{x:0,y:0,width,height});
    assert(left.x >= 0 && left.x + left.width < right.x && right.x + right.width <= width);
  }
  assert.deepEqual(errors, []);
  console.log('PASS live controls and arena bounds', { width, height, canvas });
}

try {
  // Use hardware rendering on macOS so the real-time practice round does not stall under software WebGL.
  const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--disable-gpu'];
  const browser = await chromium.launch({ args });
  try {
    for (const touch of [true, false]) {
      const page = await browser.newPage({
        viewport: touch ? { width: 844, height: 390 } : { width: 1366, height: 768 },
        hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1,
      });
      try { await play(page, touch); }
      catch (error) {
        await page.screenshot({ path: out + '/journey-failed.png', scale: 'css' });
        throw error;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
} finally { await app.close(); }
