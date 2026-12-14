// A real opening, then a deliberately crowded late-round fixture on the same Phaser canvas.
// Run from game/ with node --import tsx scripts/battle-hud-test.ts.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/battle-hud';
await mkdir(out, { recursive: true });
const server = await createServer({
  configLoader: 'native', envDir: false, cacheDir: out + '/.vite',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
});
await server.listen();
const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--disable-gpu'];
const browser = await chromium.launch({ args });

async function checkBounds(page: Page) {
  const errors = await page.evaluate(() => {
    const issues: string[] = [];
    const boxes = ['#score-0', '#score-1', '.bf-hud-me', '.bf-hud-bot', '#world-chip', '.bf-chip'];
    const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
    if (matchMedia('(pointer:coarse) and (orientation:landscape)').matches &&
        (canvas.top || canvas.left || Math.abs(canvas.width-innerWidth)>1 || Math.abs(canvas.height-innerHeight)>1))
      issues.push('Visible gap around the arena');
    const live = boxes.map(selector => ({selector, r:document.querySelector(selector)!.getBoundingClientRect()}));
    for (const [i, { selector, r }] of live.entries()) {
      if (r.left < -1 || r.right > innerWidth + 1 || r.top < 0 || r.width < 1 || r.height < 1)
        issues.push(selector+' clipped or missing');
      for (const b of live.slice(i+1)) if (r.left < b.r.right - 1 && r.right > b.r.left + 1 && r.top < b.r.bottom - 1 && r.bottom > b.r.top + 1)
        issues.push(selector+' overlaps '+b.selector);
    }
    const ui = (window as any).__arena.ui;
    const status = document.querySelector('#net-status')!;
    ui.netStatus('38 ms');
    if (!status.classList.contains('ping')) issues.push('Missing latency style');
    for (const [text,warn] of [['Connection lost. Reconnecting…',true],['Opponent is back ✓',false]] as const) {
      ui.netStatus(text, warn);
      const r = status.getBoundingClientRect();
      if (status.classList.contains('ping') || live.some(item => item.r.bottom > r.top))
        issues.push('Network message covers score or status');
    }
    ui.netStatus('');
    for (const el of document.querySelectorAll<HTMLElement>('#world-name,.bf-chip span')) {
      if (el.scrollWidth > el.clientWidth + 1) issues.push(el.textContent + ' truncated');
    }
    for (const el of document.querySelectorAll<HTMLButtonElement>('.bf-hud button,#pause-fight')) {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
      if (![r.width,r.height].every(n => n >= 24) || !el.contains(hit)) issues.push(el.getAttribute('aria-label')+' blocked or tiny');
    }
    return issues;
  });
  assert.deepEqual(errors, [], 'HUD at '+JSON.stringify(page.viewportSize()));
}

async function checkSpawn(page: Page) {
  // Freeze the first controllable render before the bot leaves its platform.
  await page.evaluate(() => {
    const a = (window as any).__arena;
    a.game.events.on('postrender', function capture() {
      if (a.phase !== 'fight') return;
      a.game.events.off('postrender', capture);
      a.game.loop.sleep();
    });
  });
  await page.waitForFunction(() => (window as any).__arena.phase === 'fight');
  const issues = await page.evaluate(() => {
    const a = (window as any).__arena;
    const canvas = a.game.canvas, box = canvas.getBoundingClientRect();
    const scale = Math.max(box.width / canvas.width, box.height / canvas.height);
    const [fx, fy] = getComputedStyle(canvas).objectPosition.split(' ').map(parseFloat);
    const cam = a.cameras.main;
    // Phaser's camera matrix maps world points into the backing canvas.
    // object-fit: cover then crops it at the live object-position.
    const screen = (x: number, y: number) => {
      const pt = cam.getViewMatrix().transformPoint(x, y);
      return { x:box.left + pt.x*scale + (box.width - canvas.width*scale)*fx/100,
        y:box.top + pt.y*scale + (box.height - canvas.height*scale)*fy/100 };
    };
    const errors: string[] = [];
    const pads = [...document.querySelectorAll<HTMLElement>('#touch .stick, #touch .tbtn')];
    if (pads.length !== 4 || a.views.length !== 2) throw Error('Missing controls or fighters');
    for (const v of a.views) {
      const name = v.nameT.getBounds(), tag = v.tag;
      // Enclose the unarmed rig, name and health meter in one screen rect.
      const xs = v.rig.pts.map((p: any) => p.x + a.g.x);
      const ys = v.rig.pts.map((p: any) => p.y + a.g.y);
      const lo = screen(Math.min(...xs, name.left, tag.x - 34*tag.scale), Math.min(...ys, name.top));
      const hi = screen(Math.max(...xs, name.right, tag.x + 34*tag.scale),
        Math.max(Math.max(...ys) + 6, name.bottom, tag.y + a.g.y + tag.tail));
      if (!(lo.x >= 0 && hi.x <= innerWidth && lo.y >= 0 && hi.y <= innerHeight)) errors.push(v.nameT.text+' off screen');
      if (!v.nameT.visible || !(lo.x < hi.x && lo.y < hi.y)) throw Error('Invalid fighter bounds');
      for (const pad of pads) {
        const r = pad.getBoundingClientRect();
        if (!r.width || !r.height) throw Error('Missing '+pad.id);
        // Pads sit in the bottom corners like other mobile fighters. A pad over a fighter must fade
        // so the fighter stays readable through it.
        if (lo.x < r.right && hi.x > r.left && lo.y < r.bottom && hi.y > r.top && Number(getComputedStyle(pad).opacity) > .5)
          errors.push(pad.id+' covers '+v.nameT.text+' at spawn without fading');
      }
    }
    // Pads never overlap each other or a visible HUD element.
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const hud = [...document.querySelectorAll<HTMLElement>('.bf-hud *')].filter(el => {
      const b = el.getBoundingClientRect(), cs = getComputedStyle(el);
      return b.width > 0 && b.height > 0 && b.width < innerWidth * .9 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0
        && !el.closest('[hidden]');
    });
    for (const [i, pad] of pads.entries()) {
      const r = pad.getBoundingClientRect();
      for (const other of pads.slice(i + 1)) if (hit(r, other.getBoundingClientRect())) errors.push(pad.id+' overlaps '+other.id);
      for (const el of hud) if (hit(r, el.getBoundingClientRect())) errors.push(pad.id+' overlaps HUD '+(el.id || el.className));
    }
    return errors;
  });
  await page.screenshot({path:out+'/spawn-'+page.viewportSize()!.width+'.png'});
  assert.deepEqual(issues, [], 'Spawn at '+JSON.stringify(page.viewportSize()));
  await page.evaluate(() => (window as any).__arena.game.loop.wake());
  console.log('PASS spawn clearance', page.viewportSize());
}

const phones = [[844,390],[740,360],[667,375],[568,320],[932,430]];
async function exercise(touch: boolean, spawnOnly?: number[]) {
  const sizes = touch ? [...phones,[320,568]] : [[1366,768],[1024,768],[1920,1080]];
  const [width, height] = spawnOnly ?? sizes[0];
  const page = await browser.newPage({ viewport:{width,height}, hasTouch:touch });
  page.setDefaultTimeout(65000);
  const errors: string[] = [];
  page.on('pageerror', e => {
    if (!errors.length) console.error('Browser error:', e.message.slice(0,160));
    errors.push(e.message);
  });
  await page.addInitScript('window.__name = f => f;');
  const address = server.resolvedUrls!.local[0];
  await page.route('**/*', r => r.request().url().startsWith(address) ? r.continue() : r.abort());
  await page.goto(address+'?practice=1&lat=0&nolf&light=0&seed=913&onboard=0&skins=blaze,bolt');
  await page.locator('#btn-play').click();
  for (const category of ['mission']) {
    const row = page.locator(`.bf-draft[data-category="${category}"]:not(.locked)`);
    await row.locator('.bf-cards .cv:enabled').first().waitFor();
    if (touch) await page.evaluate(async()=>{ if(document.fullscreenElement) await document.exitFullscreen(); });
    await row.locator('.bf-cards .cv:enabled').first().click();
    await row.locator('.bf-lock.ready').click();
  }
  if (touch) await checkSpawn(page);
  if (spawnOnly) {
    assert.deepEqual(errors, []);
    await page.close();
    return;
  }
  await page.waitForFunction(() => {
    const a = (window as any).__arena;
    return a.phase === 'fight' && a.phaseT > 0.9 && document.querySelector<HTMLElement>('#world-banner')!.hidden;
  }, null, { timeout:150000 }).catch(async err => {
    console.error('opening', errors.slice(0,3), await page.evaluate(() => {
      const a = (window as any).__arena;
      return [a.phase, a.phaseT, document.querySelector('.bf-screen')?.className];
    }));
    throw err;
  });
  await page.evaluate(() => {
    const a = (window as any).__arena;
    a.scene.pause();
    // Keep the captured duel fixed when exercising the DOM controls and rotating the viewport.
    a.game.loop.sleep();
  });
  await page.screenshot({path:out+'/opening-'+width+'.png'});
  assert.ok(await page.locator('#pause-fight').isVisible(), 'Updating the world must preserve the practice pause control');
  assert.equal(await page.locator('.bf-loadout').count(),0,'Both fighters spawn unarmed');
  const sealed = page.locator('.bf-hud-bot .bf-slots');
  const backs = await sealed.innerHTML();
  assert.equal(await sealed.locator('[data-card],button').count(), 0);
  await checkBounds(page);
  // Fill all six active slots while a pickup is equipped.
  await page.evaluate(() => {
    const a = (window as any).__arena;
    const m = a.flow.model;
    m.match.upgrades = [['upg_leech','upg_blink'],['upg_huge','upg_ricochet']];
    m.match.curse = ['cur_glass_bones','cur_lead_boots'];
    m.slots.vulnerability = {state:'known',card:'vul_glass_jaw'};
    m.slots.mission = {state:'known',card:'mis_brawler'};
    m.slots.intrigue = {state:'known',card:'int_final_blow'};
    m.combatChanged();
    a.ui.setScore([3,2],[1,0],{battlesPerRound:2,roundsToWin:6});
    a.ui.setWorld(6,'TWILIGHT JUNGLE','#9dcada');
    Object.assign(a.world.players[0],{weapon:'swordShield',ammo:3});
    a.render();
  });
  assert.equal(await sealed.innerHTML(), backs, 'Rival secret silhouettes must not depend on round or cards');
  assert.equal(await page.locator('.bf-hud-me button[data-card]').count(), 6);
  assert.equal(await page.locator('.bf-hud-bot button[data-card]').count(), 3);
  assert.equal(await page.locator('#score-0 .won').count(), 3);
  assert.equal(await page.locator('#score-0 .half').count(), 1);
  assert.equal(await page.locator('#score-1 .won').count(), 2);
  const colors = await page.locator('.bf-hud button.cat-upgrade').evaluateAll(els =>
    els.map(el => [el.getAttribute('data-family'),getComputedStyle(el).backgroundColor]));
  assert.deepEqual(colors.map(([family]) => family), ['Rush','Rush','Tank','Aim']);
  assert.equal(colors[0][1], colors[1][1], 'Both Rush upgrades should share one family color');
  assert.equal(new Set(colors.map(([,color]) => color)).size,3,'Different families must be distinguishable');
  for (const [w,h] of sizes) {
    await page.setViewportSize({width:w,height:h});
    await page.evaluate(width => {
      // Reserve the landscape notch on two recent iPhone sizes. Test the portrait layout too,
      // even though a running portrait fight is normally held behind the rotation cue.
      if (width === 844 || width === 932) document.documentElement.style.setProperty('--hud-side','47px');
      else document.documentElement.style.removeProperty('--hud-side');
      (window as any).__arena.scale.refresh();
    }, w);
    await page.waitForTimeout(310);
    await page.screenshot({path:out+'/full-'+w+'.png'});
    await checkBounds(page);
    await page.evaluate(()=>(window as any).__arena.ui.closingSeconds(9.8));
    await checkBounds(page);
    assert.match((await page.locator('#world-name').textContent())!,/^10s/);
    await page.evaluate(()=>(window as any).__arena.ui.closingSeconds(22));
    assert.match((await page.locator('#world-name').textContent())!,/TWILIGHT JUNGLE/);
    console.log('Full build, world name, last 10 seconds and corners', w, h);
    for (const btn of [page.locator('.bf-hud-me [data-card]').last(), page.locator('.bf-hud-bot [data-card]').last()]) {
      if (touch) await btn.tap(); else await btn.click();
      const pop = page.locator('.bf-hud .bf-pop');
      await pop.waitFor({timeout:10000});
      assert.equal(await btn.getAttribute('aria-expanded'), 'true');
      assert.ok(await pop.locator('p').evaluate(el => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), 'Inspector text must absorb input');
      const b = (await pop.boundingBox())!;
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= w + 1 && b.y + b.height <= h+1);
      await page.keyboard.press('Escape');
      assert.equal(await pop.count(),0);
    }
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS fight HUD', touch ? 'touch' : 'desktop', sizes.length, 'sizes');
}

try {
  await exercise(false);
  await exercise(true);
  for (const size of phones.slice(1)) await exercise(true, size);
}
finally { await browser.close(); await server.close(); }
