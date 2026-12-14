// Real two-context room journey. Run against a local points-enabled stack with its own test DB.
// node --import tsx scripts/arena-pvp.ts http://127.0.0.1:5180 [paid|decline|forfeit|layout]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { quote, type ArenaReceipt } from '../src/economy/types';

const local = new URL(process.argv[2] ?? 'http://127.0.0.1:5180');
assert(['localhost','127.0.0.1'].includes(local.hostname));
const mode = process.argv[3] ?? 'paid';
const output = 'test-artifacts/arena-' + mode;
mkdirSync(output, { recursive:true });
const browser = await chromium.launch({args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--use-angle=metal']});
const receipts: ArenaReceipt[] = [], errors: string[] = [];
const screenshot = (p: Page, name: string) => p.screenshot({path:output+'/'+name+'.png',scale:'css'});
async function open(i: number) {
  const ctx = await browser.newContext(i ? {viewport:{width:844,height:390},hasTouch:true,isMobile:true} : {viewport:{width:1366,height:768}});
  const page = await ctx.newPage();
  // Keep autoplay for the six draft screens only. Ready needs an explicit Playwright click per seat.
  await page.addInitScript(() => document.addEventListener('click', e => {
    if (!e.isTrusted && (e.target as HTMLElement)?.id === 'btn-lobby-ready') e.stopImmediatePropagation();
  },true));
  page.on('pageerror', e => errors.push(e.name));
  page.on('websocket', ws => ws.on('framereceived', ({payload}) => {
    const m = JSON.parse(String(payload));
    if (m.t === 'cups') receipts[i] = m.award.extension;
  }));
  return page;
}
try {
  const a = await open(0), b = await open(1);
  await a.goto(local.origin+'/?autoplay=1&pvp=host');
  await a.waitForFunction(() => (document.getElementById('lobby-link') as HTMLInputElement)?.value.includes('lobby='));
  const invite = new URL(await a.locator('#lobby-link').inputValue());
  assert.equal(invite.origin, local.origin);
  invite.searchParams.set('autoplay','1');
  await b.goto(invite.href);
  for (const p of [a,b]) {
    await p.locator('#arena-stakes').waitFor({state:'visible',timeout:15000});
    assert.equal(await p.locator('.arena-options [aria-pressed=true]').textContent(), 'FREE');
  }
  await a.click('[data-stake="100"]');
  assert.match(await a.locator('.arena-quote').innerText(),/Win \+94/);
  await screenshot(a, 'offer');
  await a.click('#btn-lobby-ready');
  await b.getByText('RIVAL · 100').waitFor({state:'visible'});
  assert(await b.locator('[data-stake="200"]').isDisabled());
  assert(await b.locator('[data-stake="0"]').isEnabled());
  await screenshot(b, 'choice');
  if (mode !== 'decline') await b.click('[data-stake="100"]');
  await screenshot(b, 'confirm');
  if (mode === 'layout') {
    for (const [width,height] of [[390,844],[667,375],[568,320],[1024,768],[1280,720]]) {
      await b.setViewportSize({width,height});
      await b.waitForTimeout(350);
      await screenshot(b,'size-'+width);
      const clip = await b.locator('#btn-lobby-ready').boundingBox();
      assert(clip && clip.y >= 0 && clip.y + clip.height <= height+1, 'Ready clipped at ' + width);
    }
    console.log('PASS · responsive layout and both choices');
  } else {
    await b.click('#btn-lobby-ready');
    const expected = mode === 'decline' ? 'No credits held · Playing free' : '100 credits each · 200 in play';
    await Promise.all([a,b].map(async page => {
      const note = page.locator('#arena-confirmed');
      await note.waitFor({state:'visible',timeout:8000});
      assert.equal(await note.textContent(),expected);
    }));
    await screenshot(a,'held');
    console.log('Ready confirmed',mode);
    if (mode === 'forfeit') {
      await b.waitForFunction(() => (window as any).__bf?.round() === 2 && (window as any).__bf?.phase() === 'fight',null,{timeout:150000});
      await b.context().close();
    }
    if (mode === 'paid') {
      await b.waitForFunction(() => (window as any).__bf?.round() === 3 && (window as any).__bf?.phase() === 'fight',null,{timeout:240000});
      await b.evaluate(() => (window as any).__net.ws.close());
    }
    for (const page of mode === 'forfeit' ? [a] : [a,b]) {
      await page.locator('.arena-result').waitFor({state:'visible',timeout:480000});
      await screenshot(page,page === a ? 'host' : 'guest');
    }
    assert.equal(receipts.length,mode === 'forfeit' ? 1 : 2);
    const r = receipts[0];
    if (mode === 'forfeit') {
      assert.equal(r.result, 'forfeit');
      assert.equal(r.net,100);
      assert.equal(r.roll,null);
    } else {
      assert.equal(r.result,receipts[1].result);
      assert.equal(r.roll,receipts[1].roll);
      assert.equal(r.bonus,receipts[1].bonus);
      if (mode==='decline') assert.equal(r.result,'unmatched');
      else if (r.result==='paid') {
        const q = quote(100);
        assert(r.roll !== null && (r.roll<q.threshold) === (r.bonus>0));
        assert.deepEqual(receipts.map(x=>x.net).sort((x,y)=>x-y),[-100,94+r.bonus]);
      } else assert.equal(r.result,'refund');
    }
    if (mode !== 'forfeit') {
      await a.click('#league-home');
      await a.click('#btn-league');
      await a.locator('#bf-league .lg-self').click(); // Credits moved from the retired Season tab to your profile.
      await a.locator('.arena-fund').waitFor({state:'visible'});
      if (mode==='paid') await a.getByText('Recent duels').click();
      await screenshot(a,'season');
      const wallet = await a.locator('.arena-totals b').first().textContent();
      assert.equal(wallet,r.balance.toLocaleString('en-US'));
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',mode,r.result,'net',receipts.map(x=>x.net),'bonus',r.bonus);
  }
} finally { await browser.close(); }
