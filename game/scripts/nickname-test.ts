// Nickname journey: first visit shows the name dialog, OK saves it and renames the league profile,
// a second browser cannot take the same name, a reload does not ask again, and the Menu entry reopens it.
// Local only: Vite dev client + local league server on a temporary database. No Sepolia, no sponsor.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';

const out = 'test-artifacts/nickname';
await mkdir(out, { recursive: true });
const vite = await createServer({ envDir: false, cacheDir: out + '/vite', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  define: { 'import.meta.env.VITE_MP_PORT': JSON.stringify(process.env.MP_PORT ?? '8799') } });
await vite.listen();
const origin = vite.resolvedUrls!.local[0];
const browser = await chromium.launch();
const blocked: string[] = [];
async function open(width: number, height: number, touch = false): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', e => blocked.push('pageerror ' + e.message));
  await p.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') return r.continue();
    blocked.push(r.request().method() + ' ' + u.host);
    return r.abort();
  });
  return p;
}
const NAME = 'Tester ' + String(Date.now() % 100000);
const dialog = (p: Page) => p.locator('#bf-nick');
try {
  // 1. First visit, desktop.
  const a = await open(1440, 900);
  await a.goto(origin + '?nick&nolf');
  await dialog(a).waitFor({ state: 'visible', timeout: 60000 });
  const suggested = await a.locator('#bf-nick-input').inputValue();
  assert.match(suggested, /^[A-Za-z]+\d{2}$/, 'a random name is suggested');
  assert.equal(await a.evaluate(() => document.activeElement?.id), 'bf-nick-input', 'input has focus');
  await a.screenshot({ path: out + '/1440-first.png' });
  // Invalid input disables OK.
  await a.locator('#bf-nick-input').fill('a');
  assert.equal(await a.locator('.bf-nick-ok').isDisabled(), true);
  await a.locator('#bf-nick-input').fill(NAME);
  await a.keyboard.press('Enter');
  await dialog(a).waitFor({ state: 'detached', timeout: 15000 });
  assert.equal(await a.evaluate(() => localStorage.getItem('bf.nick.v1')), NAME);
  assert.equal(await a.evaluate(() => localStorage.getItem('bf.nick.synced.v1')), NAME, 'league copy confirmed');
  // League profile shows the name.
  await a.evaluate(() => (document.querySelector('#btn-league') as HTMLButtonElement).click());
  await a.locator('#bf-league .lg-main').waitFor({ timeout: 15000 });
  assert.ok((await a.locator('#bf-league').innerText()).includes(NAME), 'league board lists the new name');
  await a.keyboard.press('Escape');
  // Reload: no dialog again.
  await a.reload();
  await a.locator('#btn-play').waitFor({ timeout: 60000 });
  await a.waitForTimeout(1500);
  assert.equal(await dialog(a).count(), 0, 'no dialog on a later visit');
  // Menu entry reopens it with the saved name and a close button.
  await a.locator('#open-options').click();
  assert.equal(await a.locator('#bf-name-edit').innerText(), NAME);
  await a.locator('#bf-name-edit').click();
  await dialog(a).waitFor({ state: 'visible' });
  assert.equal(await a.locator('#bf-nick-input').inputValue(), NAME);
  await a.keyboard.press('Escape');
  await dialog(a).waitFor({ state: 'detached' });

  // 2. Second browser, phone portrait with touch: the same name is taken.
  const b = await open(390, 844, true);
  await b.goto(origin + '?nick&nolf');
  await dialog(b).waitFor({ state: 'visible', timeout: 60000 });
  const box = await dialog(b).boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, 'dialog fits the phone');
  await b.locator('#bf-nick-input').fill(NAME.toLowerCase());
  await b.locator('.bf-nick-ok').tap();
  await b.locator('.bf-nick-msg', { hasText: 'is taken' }).waitFor({ timeout: 15000 });
  await b.screenshot({ path: out + '/390-taken.png' });
  // Escape on first visit keeps a valid name instead of closing nameless.
  await b.locator('.bf-nick-dice').tap();
  await b.keyboard.press('Escape');
  await dialog(b).waitFor({ state: 'detached', timeout: 15000 });
  assert.match(String(await b.evaluate(() => localStorage.getItem('bf.nick.v1'))), /^[A-Za-z]+\d{2}$/);

  // 3. Landscape phone layout.
  const c = await open(844, 390, true);
  await c.goto(origin + '?nick&nolf');
  await dialog(c).waitFor({ state: 'visible', timeout: 60000 });
  const cb = await c.locator('.bf-nick-ok').boundingBox();
  assert.ok(cb && cb.y + cb.height <= 390, 'OK visible in landscape');
  await c.screenshot({ path: out + '/844-landscape.png' });

  // 4. Without ?nick an automated browser is not interrupted (other suites).
  const d = await open(1366, 768);
  await d.goto(origin + '?nolf');
  await d.locator('#btn-play').waitFor({ timeout: 60000 });
  await d.waitForTimeout(1500);
  assert.equal(await dialog(d).count(), 0);

  // 5. Escape on a first visit after typing another valid name keeps the shown suggestion, not the typed text.
  const e = await open(1366, 768);
  await e.goto(origin + '?nick&nolf');
  await dialog(e).waitFor({ state: 'visible', timeout: 60000 });
  const shown = await e.locator('#bf-nick-input').inputValue();
  await e.locator('#bf-nick-input').fill('Typed Name');
  await e.keyboard.press('Escape');
  await dialog(e).waitFor({ state: 'detached', timeout: 15000 });
  assert.equal(await e.evaluate(() => localStorage.getItem('bf.nick.v1')), shown);

  // 6. Practice: the dialog works but sends no league traffic; the name stays pending.
  const f = await open(1366, 768);
  let sockets = 0;
  f.on('websocket', ws => { if (!ws.url().includes('/?token') && new URL(ws.url()).port === (process.env.MP_PORT ?? '8799')) sockets++; });
  await f.goto(origin + '?practice=1&lat=0&nick&nolf');
  await dialog(f).waitFor({ state: 'visible', timeout: 60000 });
  await f.keyboard.press('Enter');
  await dialog(f).waitFor({ state: 'detached', timeout: 15000 });
  await f.waitForTimeout(1000);
  assert.equal(sockets, 0, 'no league socket in Practice');
  assert.equal(await f.evaluate(() => localStorage.getItem('bf.nick.synced.v1')), null, 'Practice name stays pending');

  // 7. A pending name is never sent silently: the reload asks to confirm it and the server keeps the newer name meanwhile.
  const newer = 'Newer ' + String(Date.now() % 100000);
  await a.goto(origin + '?nolf');
  await a.locator('#btn-play').waitFor({ timeout: 60000 });
  await a.evaluate(async (n) => {
    const { leagueRequest } = await import('/src/net/client.ts');
    await leagueRequest({ op: 'rename', name: n });
  }, newer);
  await a.evaluate(() => localStorage.setItem('bf.nick.v1', 'Stale Old'));
  await a.goto(origin + '?nolf&nick');
  await dialog(a).waitFor({ state: 'visible', timeout: 60000 });
  assert.equal(await a.locator('#bf-nick-input').inputValue(), 'Stale Old', 'pending name prefilled');
  assert.equal(await a.locator('#bf-nick [data-close]').count(), 0, 'confirmation is mandatory');
  const serverName = await a.evaluate(async () => {
    const { leagueRequest } = await import('/src/net/client.ts');
    return (await leagueRequest({ op: 'view' })).me.name;
  });
  assert.equal(serverName, newer, 'no silent rename');

  // 8. A pending name that someone else took: "is taken" plus a fresh visible suggestion; Escape keeps that suggestion.
  await f.goto(origin + '?nolf&nick');
  await f.evaluate((n) => { localStorage.setItem('bf.nick.v1', n); localStorage.removeItem('bf.nick.synced.v1'); }, newer);
  await f.reload();
  await dialog(f).waitFor({ state: 'visible', timeout: 60000 });
  await f.keyboard.press('Enter');
  await f.locator('.bf-nick-msg', { hasText: 'is taken' }).waitFor({ timeout: 20000 });
  const fresh = await f.locator('#bf-nick-input').inputValue();
  assert.notEqual(fresh, newer, 'fresh suggestion shown');
  await f.keyboard.press('Escape');
  await dialog(f).waitFor({ state: 'detached', timeout: 15000 });
  assert.equal(await f.evaluate(() => localStorage.getItem('bf.nick.synced.v1')), fresh);

  // 9. League server down, name saved via Menu before the automatic prompt: no second prompt in the same visit.
  const g = await open(1366, 768);
  await g.routeWebSocket(/:8799|\/ws/, ws => ws.close());
  await g.goto(origin + '?nick&nolf', { waitUntil: 'commit' });
  await g.waitForFunction(() => {
    const b = document.querySelector<HTMLButtonElement>('#bf-name-edit');
    if (b && !document.querySelector('#bf-nick')) b.click();
    return !!document.querySelector('#bf-nick');
  }, null, { polling: 20, timeout: 60000 });
  await g.locator('#bf-nick-input').fill('Menu Saved');
  await g.keyboard.press('Enter');
  await dialog(g).waitFor({ state: 'detached', timeout: 30000 });
  await g.waitForTimeout(2500);
  assert.equal(await dialog(g).count(), 0, 'no second prompt in the same visit');
  assert.equal(await g.evaluate(() => localStorage.getItem('bf.nick.synced.v1')), null, 'kept as pending');

  assert.deepEqual(blocked.filter(x => x.startsWith('pageerror')), [], 'no page errors');
  console.log('nickname journey OK; external requests blocked:', [...new Set(blocked)].join(', ') || 'none');
} finally {
  await browser.close();
  await vite.close();
}
