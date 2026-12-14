// Run from game/ with node --import tsx scripts/duel-lobby-test.ts.
// Real local room, SDK queue and browser UI. The test replaces only the SDK's chain port.
// No wallet, RPC, encryption result, transaction receipt or successful sponsorship is simulated.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as socket, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type Plugin } from 'vite';

const loopback = '127.0.0.1';
const game = '0x00000000000000000000000000000000000000d5';
const otherGame = '0x00000000000000000000000000000000000000d6';
const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].map(k => [k, process.env[k] ?? '']));
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];

async function freePort() {
  const server = socket().listen(0, loopback);
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

const offlinePort: Plugin = {
  name: 'offline-duel-port', enforce: 'pre',
  load(id) {
    if (!id.endsWith('/src/chain/sdk/chain.ts')) return;
    // Keep the proof pending. An unfunded account must stop before the SDK can consume it.
    return `
      export function createRealChain() {
        const audit = window.duelAudit;
        audit.opened++;
        return {
          address: '0x' + audit.actor.toString().padStart(40, '0'),
          sessionOwner: async () => true,
          assertCompatible: async () => {},
          balance: async () => 0n,
          gasPrice: async () => 1n,
          latestBlock: async () => 1,
          encrypt8: () => new Promise(() => {}),
          send: async () => { audit.writes++; throw new Error('Offline test.'); },
        };
      }`;
  },
};

type Audit = { actor: number; opened: number; writes: number };
const audit = (p: Page) => p.evaluate(() => (window as unknown as { duelAudit: Audit }).duelAudit);
const ready = '#btn-lobby-ready';
const back = '#btn-lobby-cancel';
const mode = '#btn-invite-sealed';
async function roomCode(page: Page) {
  const code = page.locator('#lobby-code:visible').filter({ hasText: /^[A-Z0-9]{6}$/ });
  await code.waitFor();
  return (await code.innerText()).trim();
}
async function returnToTitle(p: Page) {
  await p.click(back);
  await p.locator('#choose-mode:visible').waitFor();
  await p.click('#choose-mode');
  assert.equal(await p.locator('#screen-lobby:visible').count(), 0);
}

async function exercise(browser: Browser, port: number, cache: string, variant: 'disabled' | 'enabled' | 'mismatch') {
  const local = 'http://' + loopback + ':' + port;
  const mp = 'ws://' + loopback + ':' + port + '/ws';
  const app = await createServer({
    configLoader: 'native', envDir: false, cacheDir: cache, logLevel: 'error', plugins: [offlinePort],
    define: {
      'import.meta.env.VITE_MP_URL': JSON.stringify(mp),
      'import.meta.env.VITE_SEALED_DUELS': JSON.stringify(variant === 'disabled' ? '' : '1'),
      'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify(variant === 'mismatch' ? otherGame : game),
      'import.meta.env.VITE_SPONSOR_URL': JSON.stringify(local),
      'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(local + '/rpc'),
    },
    server: { host: loopback, port: await freePort(), strictPort: true, watch: null, hmr: false },
  });
  let funding = 0, blocked = 0, pageErrors = 0;
  const pages: Page[] = [];
  try {
    await app.listen();
    const web = new URL(app.resolvedUrls!.local[0]);
    async function profile(actor: number) {
      const ctx = await browser.newContext({ viewport: { width: 1040, height: 660 }, serviceWorkers: 'block' });
      await ctx.route('**/*', route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === web.origin && req.method() === 'GET') return route.continue();
        if (url.href === local + '/fund') {
          if (req.method() === 'POST') funding++;
          return route.fulfill({
            status: 200, json: { status: 'denied' },
            headers: { 'access-control-allow-origin': web.origin, 'access-control-allow-headers': 'content-type',
              'access-control-allow-methods': 'POST, OPTIONS' },
          });
        }
        console.log('denied request', req.method(), url.hostname === loopback ? 'loopback' : 'remote', req.resourceType());
        blocked++;
        return route.abort();
      });
      await ctx.routeWebSocket('**/*', route => {
        const path = new URL(route.url());
        if (route.url() === mp || (path.protocol === 'ws:' && path.host === web.host && path.pathname === '/')) {
          route.connectToServer();
          return;
        }
        console.log('denied socket', path.hostname === loopback, path.host === web.host, path.pathname === '/ws');
        blocked++;
        return route.close();
      });
      await ctx.addInitScript(actor => {
        (window as unknown as { duelAudit: Audit }).duelAudit = { actor, opened: 0, writes: 0 };
      }, actor);
      const p = await ctx.newPage();
      pages.push(p);
      p.setDefaultTimeout(45_000);
      p.on('pageerror', () => pageErrors++);
      // Room creation left the home menu (S6); `?rooms` is its deep link.
      await p.goto(web.href + '?rooms', { waitUntil: 'domcontentloaded' });
      await p.waitForSelector('#choose-mode:visible');
      await p.click('#choose-mode');
      await p.waitForSelector('#btn-friend:visible');
      return p;
    }

    const host = await profile(1);
    await host.click('#btn-friend');
    if (variant === 'disabled') {
      await roomCode(host);
      assert.equal(await host.isVisible(mode), false);
      await returnToTitle(host);
    } else if (variant === 'mismatch') {
      await host.click(mode);
      await host.locator('#lobby-status:visible').filter({ hasText: /matching Sepolia build/i }).waitFor();
      assert.equal(await host.isVisible(ready), false);
      await returnToTitle(host);
    } else {
      await host.click('#btn-invite-regular');
      await roomCode(host);
      await returnToTitle(host);
      await host.click('#btn-friend');
      await host.click(mode);
      const code = await roomCode(host);
      const guest = await profile(2);
      await guest.click('#btn-friend');
      await guest.click('#btn-join-code');
      await guest.fill('#lobby-code-in', code);
      await guest.click('#btn-lobby-join');
      for (const page of pages) {
        await page.locator(ready + ':visible').filter({ hasText: /^SEAL ON SEPOLIA$/ }).waitFor();
        assert.equal(await page.isVisible('#arena-stakes'), false);
        assert.match(await page.locator('#lobby-sub').innerText(), /no cups/i);
        assert.equal((await audit(page)).opened, 0);
      }
      assert.equal(funding, 0);
      await host.click(ready);
      await guest.locator('#lobby-seat-1.ready').waitFor();
      assert.equal((await audit(host)).opened, 1);
      assert.equal((await audit(guest)).opened, 0);
      assert.equal(funding, 0);
      await guest.click(ready);
      await host.locator('#lobby-status:visible').filter({ hasText: /funding was not confirmed/i }).waitFor();
      assert.equal(funding, 1);
      await returnToTitle(host);
    }
    for (const page of pages) {
      const counts = await audit(page);
      assert.equal(counts.writes, 0);
      if (variant !== 'enabled') assert.equal(counts.opened, 0);
    }
    assert.equal(funding, variant === 'enabled' ? 1 : 0);
    assert.equal(blocked, 0, 'unexpected network request blocked');
    assert.equal(pageErrors, 0, 'unexpected page error');
    console.log('PASS duel lobby', variant);
  } finally {
    for (const ctx of browser.contexts()) await ctx.close();
    await app.close();
  }
}

const port = await freePort();
const cache = await mkdtemp(join(tmpdir(), 'bf-duel-ui-'));
const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
  cwd: resolve('../server'), stdio: ['ignore', 'pipe', 'ignore'],
  env: { ...clean, HOST: loopback, PORT: String(port), LEAGUE_DB: ':memory:', SEALED_GAME_ADDRESS: game },
});
let browser: Browser | undefined;
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Room startup failed.'); })]);
  browser = await chromium.launch({
    env: clean,
    args: ['--disable-background-networking', '--ignore-gpu-blocklist',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  for (const variant of ['disabled', 'enabled', 'mismatch'] as const) await exercise(browser, port, cache, variant);
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const done = once(server, 'exit');
    server.kill();
    await done;
  }
  await rm(cache, { recursive: true, force: true });
}
