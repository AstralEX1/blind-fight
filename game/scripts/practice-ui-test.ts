// Exercise the explicit offline entry. No chain provider or opponent is required.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { PRACTICE_CARDS } from '../src/sim/practice-cards';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await server.listen();
const browser = await chromium.launch({ args:process.platform==='darwin'?['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']:[] });
try {
  const url = server.resolvedUrls!.local[0];
  const dir = 'test-artifacts/practice';
  await mkdir(dir, { recursive: true });
  const page = await browser.newPage({ viewport: {width:1280,height:800} });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // Vite opens a development socket even with hmr:false. Exempt only its own protocol.
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        const target = new URL(this.url);
        if (protocols !== 'vite-hmr' || target.host !== location.host || target.pathname !== '/') {
          throw new Error('unexpected game socket in practice');
        }
      }
    };
  });
  page.on('request', r => { if (/\/fund$|sepolia|relayer\.zama/.test(r.url())) errors.push('unexpected chain call'); });
  await page.goto(`${url}?practice=1&lobby=ABCDEF&pvp=host&lat=0&seed=642&onboard=0&nolf`);
  await page.locator('#btn-play:visible,#screen-lobby:visible').first().waitFor({timeout:45000});
  const entry = await page.evaluate(() => ['btn-play','btn-friend','btn-join-code','stake-toggle','screen-lobby'].map(id=>!!document.getElementById(id)?.getClientRects().length));
  const art = await page.evaluate(async rows => {
    const mod = '/src/flow/cardview.ts';
    const { CardView } = await import(/* @vite-ignore */ mod);
    return rows.map(({id, category}) => {
      const {el} = new CardView({id,category,offline:true});
      return {id, art: el.querySelector('.cv-art')?.innerHTML, points:el.querySelector('.cv-num')?.textContent};
    });
  }, PRACTICE_CARDS.map(({id,category})=>({id,category})));
  console.log('Practice actions',entry,'missing art',art.filter(x=>!x.art).map(x=>x.id));
  assert.deepEqual(entry,[true,false,false,false,false]);
  assert.ok(art.every(x => x.art && x.points === (x.id.startsWith('int_') ? '+3' : x.id.startsWith('vul_') ? '−2' : '+2')));
  assert.equal(new Set(art.map(x=>x.art)).size,art.length);
  assert.match(await page.locator('#bf-practice').innerText(),/not verified/i);
  await page.locator('#btn-play').click();
  await page.locator('.bf-draft[data-category=mission]').waitFor();
  assert.equal(await page.locator('.bf-kit').count(),0);
  const cards = page.locator('.bf-draft:not(.dealing) .bf-cards .cv');
  await cards.first().waitFor();
  await page.evaluate(()=>document.fonts.ready);
  for (const [width,height] of [[1280,800],[390,844],[844,390],[360,740]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(() => document.querySelectorAll('.bf-cards .cv .cv-art').length === 4, null, {timeout:4500});
    await page.screenshot({path:`${dir}/cards-${width}.png`});
    const overflow = await cards.evaluateAll(els => els.flatMap(el => [...el.querySelectorAll<HTMLElement>('.cv-text,.cv-name')].filter(a=>a.scrollHeight>a.clientHeight+1 || a.scrollWidth>a.clientWidth+1).map(a=>a.innerText)));
    assert.deepEqual(overflow,[],`clipped at ${width}: ${overflow}`);
    const overlaps = await cards.evaluateAll(els => {
      const foot = document.querySelector('.bf-foot')!.getBoundingClientRect();
      return els.filter(el => el.querySelector('.cv-text')!.getBoundingClientRect().bottom > foot.top + 1).length;
    });
    assert.equal(overlaps,0,`footer obscures card rules at ${width}`);
  }
  await cards.first().click();
  await page.locator('.bf-lock').click();
  await page.locator('#rotate').waitFor();
  await page.setViewportSize({width:844,height:390});
  await page.locator('#rotate').waitFor({state:'hidden'});
  await page.waitForFunction(() => (window as any).__arena.phase === 'fight');
  assert.equal(await page.evaluate(() => (window as any).__arena.flow.model.planned.size),1);
  assert.deepEqual(errors,[]);
  console.log('PASS offline entry, ten distinct illustrations, awards, four draft sizes, selection and lock');
} finally { await browser.close(); await server.close(); }
