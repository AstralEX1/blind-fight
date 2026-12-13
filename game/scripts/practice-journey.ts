// Run against a local production preview: node --import tsx scripts/practice-journey.ts 5264
// Click every pick. Accelerate combat only; do not inject picks, results or ledger events.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Locator } from 'playwright';
import { PRACTICE_CARDS } from '../src/sim/practice-cards';

const port = process.argv[2] ?? '4173';
assert.match(port, /^\d{1,5}$/);
const origin = `http://127.0.0.1:${port}`;
const dir = 'test-artifacts/practice';
const order = ['VULNERABILITY','MISSION','UPGRADE','VULNERABILITY','CURSE','MISSION','UPGRADE','INTRIGUE'];
const rounds = [1,2,3,4,4,5,5,6];
const counts = [3,4,4,3,3,4,4,4];
const extras = new Set(PRACTICE_CARDS.map(c => c.name));
const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'] : [] });
try {
  await mkdir(dir, { recursive: true });
  for (const touch of [false, true]) {
    const label = touch ? 'phone' : 'desktop';
    if (process.argv[3] && process.argv[3] !== label) continue;
    const viewport = touch ? {width:390,height:844} : {width:1440,height:900};
    const p = await browser.newPage({ viewport, hasTouch: touch, reducedMotion: touch ? 'reduce' : 'no-preference' });
    const press = (el: Locator) => touch ? el.tap() : el.click();
    const shot = (name: string) => p.screenshot({path:`${dir}/${label}-${name}.png`});
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', e => { if (e.type() === 'error') errors.push(e.text().slice(0,160)); });
    p.on('websocket', () => errors.push('Unexpected socket in offline bundle'));
    const failed=new Map<string,number>();
    p.on('requestfailed',req=>{
      const kind=req.resourceType()+' '+(req.failure()?.errorText??'unknown');
      failed.set(kind,(failed.get(kind)??0)+1);
    });
    await p.route('**/*', route => {
      const r = route.request();
      if (new URL(r.url()).origin === origin && r.method() === 'GET' && !r.url().includes('/fund')) return route.continue();
      errors.push('Unexpected external request, funding or write');
      return route.abort();
    });
    try {
      await p.goto(`${origin}/?practice=1&nolf&lat=0&speed=4&seed=642`);
      await p.bringToFront();
      console.log(label,'local practice bundle loaded');
      await p.locator('#btn-play').waitFor();
      assert.match(await p.locator('#bf-practice').innerText(), /not verified/i);
      await press(p.locator('#open-collection'));
      await press(p.locator('#open-library'));
      await p.locator('#card-library[open]').waitFor();
      const example=p.locator('.library-idea');
      await press(p.locator('.library-mini').last());
      assert.match(await example.innerText(),/Tank Sniper/i);
      await press(example.locator('.library-switch'));
      assert.match(await example.innerText(),/Air Sniper/i);
      await press(example.locator('[data-id="mis_trick_shot"]'));
      assert.equal(await p.locator('.library-view').getAttribute('data-id'),'mis_trick_shot');
      await press(p.locator('.library-tabs .cat-starter'));
      assert.match(await example.innerText(),/Air Sniper/i);
      await press(example.locator('.library-switch'));
      await p.waitForTimeout(250);
      await shot('builds');
      await press(p.locator('.library-close'));
      await press(p.locator('#btn-play'));
      assert.deepEqual([...failed.entries()],[],'Local assets must load before the draft');
      await press(p.locator(touch?'.bf-kit[data-kit=fists]':'.bf-kit[data-kit=sniper]'));
      await p.waitForTimeout(240);
      await shot('starter');
      await press(p.locator('.bf-kit-lock'));
      for (const [i, cat] of order.entries()) {
        const row = p.locator('.bf-draft[data-category="'+cat.toLowerCase()+'"]:not(.dealing)');
        await row.waitFor({timeout:120000});
        if (touch) await p.setViewportSize(viewport);
        await p.waitForFunction(() => Number(document.querySelector('.bf-timer b')?.textContent) > 0);
        const cards = row.locator('.bf-cards .cv');
        const names = await cards.locator('.cv-name').allTextContents();
        assert.equal(names.length, counts[i], `${cat}: ${names}`);
        const index = names.findIndex(n => extras.has(n));
        assert.equal(index >= 0, !['UPGRADE','CURSE'].includes(cat), `${cat}: ${names}`);
        const family = rounds[i]===3?'Tank':(touch?'Rush':'Aim');
        const card = cat==='UPGRADE' ? row.locator('.bf-cards .cv[data-family="'+family+'"]') : cards.nth(Math.max(0,index));
        await p.waitForTimeout(510);
        await press(card);
        assert.equal(await card.getAttribute('aria-pressed'), 'true');
        const lock = row.locator('.bf-lock');
        const bounds = await row.locator('.bf-cards .cv, .bf-lock').evaluateAll(items => items.filter(item => {
          const b = item.getBoundingClientRect();
          return b.top < -1 || b.left < -1 || b.right > innerWidth+1 || b.bottom > innerHeight+1 || !b.width;
        }).map(item => item.getAttribute('aria-label') ?? item.textContent));
        assert.deepEqual(bounds, [], `${label} ${cat} off screen: ${bounds}`);
        await p.waitForTimeout(200);
        const clearAward=await card.evaluate(el=>{
          const flip=el.querySelector<HTMLElement>('.cv-flip')!;
          const tick=getComputedStyle(flip,'::after');
          const box=flip.getBoundingClientRect();
          const top=box.top+parseFloat(tick.top), size=parseFloat(tick.width);
          const award=el.querySelector('.cv-award')!.getBoundingClientRect();
          return size>0 && top+size<award.top && award.bottom<=innerHeight+1;
        });
        assert.ok(clearAward,label+' selection mark must leave point value visible');
        await shot(`pick-${i+1}`);
        await press(lock);
        console.log(label, rounds[i], cat, cat==='UPGRADE'?family:names[Math.max(0,index)]);
        if (rounds[i+1] === rounds[i]) continue;
        if (touch) {
          await p.locator('#rotate').waitFor();
          await p.setViewportSize({width:844,height:390});
          await p.locator('#rotate').waitFor({state:'hidden'});
        }
        await p.waitForFunction(r => {
          const probe = (window as unknown as {__bf:{phase():string;round():number}}).__bf;
          return probe.phase()==='fight' && probe.round()===r;
        }, rounds[i]);
        if (touch) {
          const clear = await p.evaluate(() => {
            const b = document.querySelector('#game canvas')!.getBoundingClientRect();
            const controls = [...document.querySelectorAll('#touch .stick, #touch .tbtn')].map(el => el.getBoundingClientRect());
            return b.left >= 0 && b.right <= innerWidth+1 && b.top >= 53 && b.bottom <= innerHeight && controls.length === 4 &&
              controls.every(c => c.width > 0 && (c.right <= b.left+1 || c.left >= b.right-1));
          });
          assert.ok(clear, `${label} round ${rounds[i]}: arena or touch gutters`);
          await press(p.locator('#btn-jump'));
        } else await p.keyboard.press('Space', {delay:90});
        await shot(`round-${rounds[i]}`);
        if (i === 0) {
          // First scored fight on a clean device. Opening the reward must resume this match.
          const chest = p.locator('#loot-panel[open]');
          await chest.waitFor({ timeout: 120000 });
          await shot('welcome');
          await press(chest.locator('footer [data-do=open]'));
          await chest.locator('.loot-card').first().waitFor();
          assert.equal(await chest.locator('.loot-card').count(), 6);
          await shot('reward');
          await press(chest.locator('footer [data-do=close]'));
          await chest.waitFor({ state: 'hidden' });
        }
      }
      await p.locator('.bf-settle.done #bf-again').waitFor({timeout:120000});
      if (touch) await p.setViewportSize(viewport);
      assert.ok(await p.locator('#bf-result-practice').isHidden());
      assert.match(await p.locator('#bf-verify').innerText(), /not verified.*not on chain/i);
      assert.ok(await p.locator('#loot-results').isVisible(), 'Match rewards remain available alongside the rematch');
      const button = await p.locator('#bf-again').boundingBox();
      assert.ok(button && button.y >= 0 && button.y+button.height<=p.viewportSize()!.height+1,'Replay must be visible without scrolling');
      assert.ok(await p.locator('#bf-receipt').isHidden());
      assert.match(await p.locator('#bf-score-summary').innerText(),/^Rounds \d+ – \d+\./);
      const verdict = await p.locator('.bf-verdict b').innerText();
      assert.match(verdict, /^(YOU WIN|YOU LOSE|DRAW)$/);
      const totals = [];
      for (const seat of [0,1]) {
        const cells = await p.locator(`.bf-ledger [data-c$="${seat}"]`).allTextContents();
        const values = cells.map(x => parseInt(x.replace('−','-'),10));
        assert.equal(values.length,5);
        assert.ok(values.every(Number.isFinite));
        assert.equal(values[4],values[0]+values[1]+values[2]+values[3]);
        totals.push(values[4]);
      }
      if (totals[0] !== totals[1]) assert.equal(verdict,totals[0]>totals[1] ? 'YOU WIN' : 'YOU LOSE');
      await shot('result');
      await press(p.locator('#bf-again'));
      await press(p.locator('.bf-kit-roll'));
      await press(p.locator('.bf-kit-lock'));
      await p.locator('.bf-draft:not(.dealing) .cv-vulnerability').first().waitFor();
      assert.equal(await p.locator('.bf-draft .bf-pocket.held').count(),0);
      assert.deepEqual(errors,[]);
      console.log('PASS',label,'six rounds, eight picks, local totals',totals,verdict,'and rematch; no errors, writes or sockets');
    } catch (e) {
      console.error(label,errors.length,'browser errors',[...failed.entries()]);
      await shot('failure');
      throw e;
    } finally { await p.close(); }
  }
} finally { await browser.close(); }
