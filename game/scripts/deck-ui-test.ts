// Draft a real eight-pick practice match with public fight fixtures. Physics and end-to-end runs live in journey.ts.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/deck';
await mkdir(out, {recursive:true});
const app = await createServer({ envDir:false, cacheDir: out + '/vite', server:{host:'127.0.0.1', port:0, watch:null, hmr:false} });
await app.listen();
const browser = await chromium.launch({args:['--disable-gpu','--disable-background-timer-throttling']});
const dims = [[1366,768],[390,844],[844,390],[360,740],[1920,1080],[667,375]];
const errors: string[] = [];
const shot = async (page: Page, label: string) => page.screenshot({path:out + '/' + label + '.png'});
try {
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  await page.addInitScript('window.__name = f => f');
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => r.request().url().startsWith(app.resolvedUrls!.local[0]) ? r.continue() : r.abort());
  page.on('request', r => { if (!r.url().startsWith(app.resolvedUrls!.local[0]) && !r.url().startsWith('data:')) errors.push('unexpected external request'); });
  const html = (await readFile('index.html','utf-8')).replace('<script type="module" src="/src/entry.ts"></script>',`
    <script>document.getElementById("bf-load")?.remove()</script>
    <script type="module">
      import {Flow} from '/src/flow/flow.ts';
      import {chainConfig} from '/src/chain/config.ts';
      import '/src/style.css';
      import '/src/ui/title.css';
      // Freeze the very first deal mid-flight so the input regression is deterministic.
      const freeze = new MutationObserver(() => {
        const sheets = document.querySelectorAll('.bf-deal-sheet');
        if (!sheets.length) return;
        freeze.disconnect();
        for (const sheet of sheets) for (const animation of sheet.getAnimations()) {
          animation.pause();
          animation.currentTime = 45;
        }
      });
      const standard = location.search === '?standard';
      if (!standard) freeze.observe(document.body, { childList: true, subtree: true });
      const cues = [];
      const search = standard ? '?lat=0&seed=642&onboard=1' : '?practice=1&lat=0&seed=642&onboard=1';
      if (chainConfig(search)) throw new Error('This test requires a simulated ledger');
      const flow = new Flow({autoplay:false, sound:key => cues.push(key)}, search);
      flow.newMatch();
      await flow.model.matchReady;
      Object.assign(window, {flow, cues});
      for (let i=0; i<6; i++) {
        await flow.draft('Grasslands');
        while(flow.phase==='fight') await flow.battle({records:[],points:i%2 ? [0,1] : [1,0]});
      }
      flow.settlement(()=>{},()=>{});
    </script>`);
  await page.route('**/fixture.html*', r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto(app.resolvedUrls!.local[0] + 'fixture.html');
  await page.locator('.bf-shuffle').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await shot(page,'shuffle');
  assert.equal(await page.locator('.bf-kit').count(),0);
  const schedule=[['mission'],['vulnerability','intrigue'],['vulnerability'],['mission','upgrade'],['curse'],['upgrade']];
  let i = 0;
  for (const kinds of schedule) {
    const kind = kinds[0];
    const paired = kinds.length === 2;
    const row=page.locator('.bf-draft:not(.dealing)');
    await row.locator('.bf-cards .cv-' + kind + ':enabled').first().waitFor({timeout:12000});
    await page.waitForFunction(()=>Number(document.querySelector('.bf-timer b')?.textContent)>1);
    const build=row.locator('.bf-build-path');
    assert.equal(await build.locator('[data-pick]').count(),8);
    assert.equal(await build.locator('.bf-build-label b').textContent(),i+' / 8');
    assert.match((await build.locator('[aria-current="step"]').getAttribute('aria-label'))!,new RegExp('^Pick '+(i+1)+','));
    assert.equal(await build.locator('[aria-current="step"]').getAttribute('data-pick'),String(i));
    assert.equal(await build.locator('.held').count(),i);
    if (i === 0) {
      const third = row.locator('.bf-cards .cv').nth(2);
      assert.equal(await row.locator('.bf-deal-sheet').count(), 4);
      const bounds = (await third.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await row.evaluate(root => root.querySelectorAll('.bf-deal-sheet').forEach(el => el.getAnimations().forEach(a => a.finish())));
      await page.mouse.up();
      assert.equal(await third.getAttribute('aria-pressed'), 'true', 'release after the deal must keep the pressed slot');
      assert.equal(await row.locator('.bf-lock.ready').count(), 1);
    }
    if (i === 1) {
      await build.locator('button.held').first().click();
      assert.ok(await row.locator('.bf-history').isVisible());
      await page.keyboard.press('Escape');
      assert.equal(await row.locator('.bf-history').count(),0);
    }
    const die = row.getByRole('button',{name:'Pick a random card'});
    await die.click({timeout:3500});
    const roll = row.locator('.bf-cards').first().locator('.cv.is-picked');
    const rolled = await roll.getAttribute('data-hotkey');
    if (paired) {
      assert.ok(await row.locator('.bf-lock').isDisabled());
      await die.click();
      assert.equal(await roll.getAttribute('data-hotkey'),rolled);
      assert.equal(await row.locator('.bf-cards .cv.is-picked').count(),2);
    }
    await die.click();
    assert.notEqual(await roll.getAttribute('data-hotkey'),rolled,'Another roll changes the preview without locking');
    assert.equal(await row.locator('.bf-lock:enabled').count(),1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('2');
    assert.equal(await roll.getAttribute('data-hotkey'),'2');
    if (kinds.includes('upgrade')) {
      assert.equal(await row.locator('.bf-cards .cv-upgrade').count(),4);
      await page.keyboard.press('5');
      assert.equal(await roll.getAttribute('data-hotkey'),'2');
      if (paired) assert.equal(await row.locator('.cv-upgrade.is-picked').getAttribute('data-hotkey'),'5');
    }
    assert.equal(await build.locator('.current.preview').count(),kinds.length);
    const publicPick = kinds.includes('upgrade') || kind === 'curse';
    assert.equal(await row.locator('.bf-forecast:visible').count(),kinds.length);
    if(publicPick){
      assert.equal(await row.locator('.bf-forecast b').textContent(),kind === 'curse' ? 'Rival' : 'You');
      assert.match(await row.locator('.bf-forecast strong').textContent() ?? '',/^→ .+/);
    }
    for (const [width,height] of dims) {
      await page.setViewportSize({width,height});
      await page.waitForTimeout(110);
      const issues=await row.evaluate(node=>{
        const problems: string[]=[];
        const rect=(s:string)=>node.querySelector(s)!.getBoundingClientRect();
        for(const el of node.querySelectorAll<HTMLElement>('.bf-cards .cv,.bf-lock,.bf-build-path,.bf-timer,.bf-status,.bf-roll')){
          const r=el.getBoundingClientRect();
          if(r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.width < 1 || r.height < 1)
            problems.push(el.className + ' out of bounds ' + [r.left,r.top,r.width,r.height].map(Math.round));
          if(el.matches('.cv') && r.bottom>rect('.bf-foot').top+1) problems.push('footer overlap');
        }
        for(const el of node.querySelectorAll<HTMLElement>('.bf-cards .cv-text,.bf-cards .cv-name')){
          if(el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1||parseFloat(getComputedStyle(el).fontSize)<12)
            problems.push('text clipped: ' +el.innerText);
        }
        const preview=node.querySelector('.bf-forecast')?.getBoundingClientRect();
        if(preview)for(const child of node.querySelectorAll('.bf-forecast > *')){
          const r=child.getBoundingClientRect();
          const cards=child.closest('.bf-hand')?.querySelector('.bf-cards') ?? node.querySelector('.bf-body')!;
          if(r.left < 0 || r.right > innerWidth || r.bottom > cards.getBoundingClientRect().top + 2) problems.push('forecast clipped');
        }
        if(rect('.bf-body').bottom > rect('.bf-foot').top+1) problems.push('body/footer');
        const lock=rect('.bf-lock');
        if(!node.querySelector('.bf-lock')!.contains(document.elementFromPoint(lock.left+lock.width/2,lock.top+lock.height/2))) problems.push('lock blocked');
        return problems;
      });
      if(issues.length) errors.push(i+' '+width+' '+issues.join(', '));
      if ([0,1,2,4,6,7].includes(i) && (width===1366 || width===390 || width===844 || issues.length)) await shot(page, i+'-'+width);
    }
    await page.setViewportSize({width:1366,height:768});
    if(i%2) await page.keyboard.press('Enter');
    else await row.locator('.bf-lock').click();
    if (paired) {
      await row.locator('.bf-pocket.landed').first().waitFor();
      assert.equal(await build.locator('.bf-build-label b').textContent(),(i+1)+' / 8');
    }
    if (publicPick) {
      const mine=row.locator('.cv.my-pick:not(.cv-secret)'), bot=row.locator('.cv.bot-pick');
      await bot.waitFor();
      assert.equal(await bot.getAttribute('data-rival'),'BOT');
      await page.waitForTimeout(1050);
      assert.ok(await mine.isVisible() && await bot.isVisible(),'both public choices stay visible');
      // Do not encode a full-page PNG here: on busy runners it outlasts the reveal.
    }
    // The public reveal leaves only a short window between landing and countdown.
    // Observe visibility and progress on the same animation frame, before unmount.
    const landing = await page.waitForFunction(count => {
      const path = document.querySelector('.bf-draft:not(.dealing) .bf-build-path');
      const slot = path?.querySelectorAll('.landed')[count-1];
      if (!slot || !slot.checkVisibility() || !slot.getBoundingClientRect().width || !slot.getBoundingClientRect().height) return false;
      return path!.querySelector('.bf-build-label b')!.textContent;
    }, kinds.length, {timeout:2400, polling:'raf'});
    assert.equal(await landing.jsonValue(),(i+kinds.length)+' / 8');
    if(i===0) await shot(page, 'landed');
    console.log('pick', i+1,kinds,'verified');
    i += kinds.length;
  }
  await page.locator('#bf-skip:enabled').click();
  await page.locator('.bf-settle.done').waitFor({timeout:12000});
  await page.waitForTimeout(450);
  await shot(page,'result');
  assert.equal(await page.locator('.bf-settle .bf-pocket.held').count(),8);
  assert.equal(await page.locator('.bf-settle .bf-pocket.retired').count(),2);
  for(const [width,height] of dims) {
    await page.setViewportSize({width,height});
    const problems=await page.locator('.bf-settle').evaluate(root=>{
      const issues:string[]=[];
      for(const sel of ['.bf-verdict b','.bf-ledger','.bf-sbtns','#bf-again','#bf-settings','.bf-build-path','#bf-verify']){
        const r = root.querySelector(sel)!.getBoundingClientRect();
        if(r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1 || r.width < 1) issues.push(sel + ' outside ' + [r.left,r.top,r.width,r.height].map(Math.round));
      }
      return issues;
    });
    if(problems.length) errors.push('result ' + width + ' ' + problems.join(', '));
    if([390,844,667].includes(width)) await shot(page,'result-'+width);
    await page.locator('.bf-settle .bf-pocket').last().click();
    const detail = await page.locator('.bf-settle .bf-history').boundingBox();
    if(!detail || detail.x < -1 || detail.y < -1 || detail.y+detail.height>height+1 || detail.x+detail.width>width+1) errors.push('result popup '+width+' '+ JSON.stringify(detail));
    await page.keyboard.press('Escape');
  }
  assert.match(await page.locator('#bf-verify').innerText(),/not on chain/i);
  assert.equal(await page.locator('#bf-result-practice').isVisible(),false,'One local scoring notice is enough.');
  const cues=await page.evaluate(()=> (window as any).cues as string[]);
  assert.equal(cues.filter(c=>c==='card_pick').length,8,'Five private and three public choices');
  assert.equal(cues.filter(c=>c==='card_land').length,8);
  // Use the actual standard deal, including its fifth client-side option.
  await page.goto(app.resolvedUrls!.local[0] + 'fixture.html?standard');
  const draft = page.locator('.bf-draft:not(.locked):not(.dealing)');
  for (const kinds of [['mission','vulnerability'],['intrigue'],['vulnerability']]) {
    for (const kind of kinds) await draft.locator('.bf-cards .cv-' + kind + ':enabled').first().click();
    await draft.locator('.bf-lock.ready').click();
  }
  await draft.locator('.cv-mission').first().click();
  const powers = draft.locator('.bf-cards .cv-upgrade:enabled');
  await powers.nth(4).waitFor();
  assert.equal(await powers.count(),5);
  await page.keyboard.press('9');
  assert.equal(await powers.nth(4).getAttribute('aria-pressed',{timeout:1500}),'true');
  assert.equal(await draft.locator('.bf-lock.ready:enabled').count(),1);
  assert.equal(await page.evaluate(() => (window as any).flow.model.match.upgrades[0].length),0);
  await shot(page,'standard-fifth-preview');
  await page.keyboard.press('Enter');
  await page.locator('.bf-draft.locked .cv-upgrade.my-pick[data-hotkey="9"]').waitFor();
  assert.equal(await page.evaluate(() => (window as any).flow.model.match.upgrades[0].length),1);
  console.log('PASS key 9 previews the fifth standard power; only Enter commits it');
  assert.deepEqual(errors,[]);
  console.log('PASS 8 choices, 6 layouts, deck inspection, landing cues, local verdict');
} finally { await browser.close(); await app.close(); }
