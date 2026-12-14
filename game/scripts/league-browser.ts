// Two isolated browser profiles on disposable local rooms. No wallets, no production requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer as freeSocket, type AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { League } from '../../server/src/league';

const tmp = mkdtempSync(join(tmpdir(), 'bf-league-ui-'));
const out = resolve('test-artifacts');
mkdirSync(out, {recursive:true});
const db = join(tmp,'league.sqlite');
const port = freeSocket().listen(0,'127.0.0.1');
await once(port,'listening');
const mp = (port.address() as AddressInfo).port;
port.close();
await once(port,'close');
const app = await createServer({
  configLoader:'native',envDir:false,cacheDir:join(tmp,'vite'),
  define: {
    'import.meta.env.VITE_MP_URL':JSON.stringify('ws://127.0.0.1:' + mp + '/ws'),
    'import.meta.env.VITE_BLINDFIGHT_ADDRESS':JSON.stringify(''),
  },
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false},
});
const launchRooms = async () => {
  const server = spawn(process.execPath, ['--import','tsx','src/server.ts'],{
    cwd:resolve('../server'), env:{ PATH: process.env.PATH, LEAGUE_DB:db, PORT:String(mp), HOST:'127.0.0.1' },
    stdio:['ignore','pipe','inherit'],
  });
  await once(server.stdout,'data');
  return server;
};
let rooms = await launchRooms();
const stop = async () => { const done = once(rooms, 'exit'); rooms.kill(); await done; };
await app.listen();
const web = app.resolvedUrls!.local[0];
const browser = await chromium.launch({args:[...(process.platform === 'darwin' ? ['--use-angle=metal','--enable-gpu'] : []),'--ignore-gpu-blocklist','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
const shot = (p:Page, label:string) => p.screenshot({path:join(out, 'league-' + label + '.png'),animations:'disabled'});
const errors:string[] = [];
async function profile(width:number, height:number) {
  const ctx = await browser.newContext({viewport:{width,height}});
  await ctx.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => errors.push(e.name));
  await p.goto(web);
  // Allow a cold Vite compile and first texture upload. Keep the shorter UI interaction timeout.
  await p.waitForSelector('#btn-jackpot:visible', {timeout:60000});
  return p;
}
async function standings(p:Page) {
  await p.click('#btn-jackpot');
  const preview = p.locator('#home-jackpot[open]');
  assert.match(await preview.innerText(), /Season not started/i);
  assert.equal(await preview.locator('#standings, #btn-league, .lg-time, .lg-row').count(), 0);
  await preview.locator('[data-dismiss]').click();
  await p.click('#open-options');
  await p.getByRole('button', {name:'Room league & clans',exact:true}).click();
  assert.equal(await p.locator('.home-sheet[open]').count(),0);
  await idle(p);
}
async function idle(p:Page) {
  await p.locator('#bf-league[open]:not([aria-busy]) .lg-main').waitFor();
}
async function action(p:Page, selector:string) {
  await p.locator('#bf-league ' + selector).first().click();
  await idle(p);
}
async function rename(p:Page, name:string) {
  await standings(p);
  await action(p,'.lg-self');
  await action(p,'[data-action=rename]');
  await p.fill('[data-op=rename] input',name);
  await action(p,'[data-op=rename] button');
  assert.equal(await p.textContent('.lg-profile h3'),name);
  await action(p,'[data-action=back]');
}
try {
  const a = await profile(1360, 810);
  const b = await profile(390, 844);
  await shot(a,'title');
  await shot(b,'mobile-title');
  await rename(a,'Nova');
  await action(a,'[data-tab=Clans]');
  await action(a,'[data-action=create]');
  await a.fill('[data-op=create] input','Sun Chasers');
  await action(a,'[data-op=create] button');
  await rename(b,'Дракон');
  await action(b,'[data-tab=Clans]');
  await action(b,'.lg-row[data-clan]');
  await action(b,'[data-join]');
  await action(a,'[data-action=refresh]');
  assert.equal(await a.locator('#bf-league li').count(),2);
  await shot(b,'mobile-clan');
  await shot(a,'roster');
  await action(b,'.lg-row[data-player="1"]');
  assert.equal(await b.textContent('.lg-profile h3'),'Nova');
  assert.equal(await b.locator('.lg-recent,[data-action=rename],.lg-device').count(),0);
  await shot(b,'mobile-rival');
  await action(b,'.lg-member');
  assert.equal(await b.textContent('.lg-clan h3'),'Sun Chasers');
  await b.keyboard.press('Escape'); await idle(b);
  assert.equal(await b.textContent('.lg-profile h3'),'Nova');
  await action(b,'[data-action=back]');
  await action(b,'[data-action=leave]');
  await action(b,'[data-action=confirm-leave]');
  await action(b,'[data-action=create]');
  await b.fill('[data-op=create] input','Night Owls');
  await action(b,'[data-op=create] button');
  await action(b,'[data-action=back]');
  await action(b,'[data-tab=Fighters]');
  await action(b,'[data-action=search]');
  await b.fill('[data-op=search] input','Nova');
  await action(b,'[data-op=search] button');
  assert.equal(await b.locator('.lg-row .lg-person').count(),1);
  await action(b,'.lg-row');
  await action(b,'[data-action=back]');
  assert.equal(await b.inputValue('[data-op=search] input'),'Nova');
  assert.equal(await b.locator('.lg-row').count(),1);
  await action(b,'[data-tab=Season]');
  await shot(b,'mobile-season');
  await b.click('.lg-close');
  await a.click('.lg-close');
  await b.setViewportSize({width:844,height:390});
  // Cut one socket after queue admission but before the first lobby reaches its player.
  // The client has no seat yet, so it must remember and retry its queue request.
  let dropped = false;
  await a.routeWebSocket('**/ws', socket => {
    const upstream = socket.connectToServer();
    upstream.onMessage(data => {
      if (!dropped && JSON.parse(String(data)).t === 'lobby') {
        dropped = true;
        void upstream.close();
        void socket.close();
        return;
      }
      socket.send(data);
    });
  });
  await a.click('#choose-mode');
  await a.click('#choose-ranked');
  await a.click('#btn-ranked');
  await a.waitForSelector('#screen-lobby:not([hidden])');
  await a.waitForFunction(() => (window as any).__net?.opens >= 2 && !!(window as any).__net.session.code);
  assert.equal(dropped, true);
  await standings(b);
  assert.equal(await b.locator('.lg-queued').count(),1);
  await shot(b,'queue');
  await b.click('.lg-close');
  await b.click('#choose-mode');
  await b.click('#choose-ranked');
  await b.click('#btn-ranked');
  for (const p of [a,b]) {
    await p.waitForSelector('#btn-lobby-ready:visible');
    assert.equal(await p.locator('.lg-seat').count(),2);
  }
  await shot(b,'mobile-pair');
  await b.click('#btn-lobby-cancel');
  await a.click('#btn-lobby-cancel');
  await stop();
  // Exercise a real season change using only this suite's disposable store.
  const now = new Date();
  const month = Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1);
  const league = new League(db, () => month+1000);
  const ids = [1,2];
  for (const name of ['Umbra','Mochi','Orbit','Cinder','Kite','Eclipse','Starlight','Blitz','Two Moons','Quartz']) {
    const id = league.identify('browser-fixture-' + name);
    league.request(id,{op:'rename',name});
    if (id <= 4) league.request(id,{op:'create',name:id === 3 ? 'Drifters' : 'The Eclipse'});
    else if (id < 11) league.request(id,{op:'join',clanId: id % 4 + 1});
    ids.push(id);
  }
  for (const id of ids.slice(1)) league.finish(league.start([1,id]),{reason:'settled',winner:0,rounds:6});
  // Backdate only this fixture's season marker so the real rooms clock can close a completed month.
  // Production never reads client-provided dates.
  league.close();
  const { DatabaseSync } = await import('node:sqlite');
  const fixture = new DatabaseSync(db);
  fixture.prepare('UPDATE season SET month=?').run(new Date(month-1).toISOString().slice(0,7));
  fixture.close();
  const second = new League(db);
  assert.equal(second.request(1,{op:'view'}).prizes.length,1);
  for (const id of ids) for (const rival of ids.slice(id)) {
    second.finish(second.start([id,rival]),{reason:'settled',winner:(id+rival)%5===0?1:0,rounds:6});
  }
  second.close();
  rooms = await launchRooms();
  await a.reload();
  await standings(a);
  assert.equal(await a.textContent('.lg-self b'),'Nova');
  await shot(a,'fighters');
  await action(a,'.lg-self');
  assert.equal(await a.textContent('.lg-profile h3'),'Nova');
  assert.equal(await a.locator('.lg-record dd').count(),8);
  assert.equal(await a.locator('.lg-recent .lg-line').count(),5);
  await shot(a,'profile');
  await action(a,'[data-action=back]');
  const before = await a.locator('.lg-scroll').evaluate(x => x.scrollTop=x.scrollHeight-x.clientHeight);
  assert.ok(before>0);
  await action(a,'.lg-row[data-player="12"]');
  assert.equal(await a.locator('.lg-recent,.lg-device,[data-action=rename],[data-action=equip],.arena-fund').count(),0);
  await shot(a,'rival');
  await action(a,'[data-action=back]');
  assert.equal(await a.locator('.lg-scroll').evaluate(x=>x.scrollTop),before);
  await action(a,'[data-tab=Clans]');
  await shot(a,'clans');
  await action(a,'.lg-row.lg-you');
  assert.equal(await a.locator('.lg-banners svg').count(),1);
  await shot(a,'banner');
  await action(a,'[data-action=back]');
  await action(a,'[data-tab=Season]');
  await action(a,'[data-action=equip]');
  assert.equal(await a.textContent('[data-action=equip]'),'Unequip');
  await shot(a,'season');
  await action(a,'[data-action=rules]');
  await a.locator('.lg-rules').waitFor();
  await action(a,'[data-action=back]');
  await a.locator('#league-mission').scrollIntoViewIfNeeded();
  await shot(a,'mission-cup');
  await a.click('.lg-close');
  await a.reload();
  await standings(a);
  assert.equal(await a.locator('.lg-you .solar-crown').count(),1);
  for (const [width,height] of [[844,390],[390,844],[320,568]]) {
    await a.setViewportSize({width,height});
    await shot(a,'fighters-' + width);
    assert.ok(await a.locator('#bf-league').evaluate(el => el.scrollWidth <= el.clientWidth+1));
  }
  await action(a,'.lg-self');
  await shot(a,'profile-320');
  await action(a,'[data-action=rename]');
  await a.fill('[data-op=rename] input','WWWWWWWWWWWWWWWW');
  await action(a,'[data-op=rename] button');
  for (const sel of ['#bf-league','.lg-profile','.lg-scroll']) {
    assert.ok(await a.locator(sel).evaluate(el => el.scrollWidth <= el.clientWidth+1), sel + ' overflows the phone');
  }
  assert.ok(await a.locator('#bf-league header h2').evaluate(el=>el.clientHeight<32),'profile heading fits one line');
  await shot(a,'long-320');
  await action(a,'[data-action=back]');
  await action(a,'[data-tab=Clans]');
  await shot(a,'clans-320');
  await action(a,'[data-tab=Season]');
  await shot(a,'season-320');
  assert.ok(await a.locator('.lg-scroll').evaluate(el => el.scrollWidth <= el.clientWidth+1));
  await a.goto(web+'?practice=1');
  await a.waitForSelector('#btn-play:visible');
  assert.equal(await a.locator('#btn-league').isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS League browser · rename, join, leave, roster, search, queue, season, reward, reload, phone, practice');
} finally {
  await browser.close();
  await app.close();
  if (rooms.exitCode === null && !rooms.signalCode) await stop();
  rmSync(tmp,{recursive:true,force:true});
}
