// Read-only live check: the deployed client opens its room socket on the public domain.
// Usage: LIVE_URL=https://blindfight.xyz/ npx tsx scripts/live-ws-check.ts
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const url = process.env.LIVE_URL ?? 'https://blindfight.xyz/';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const sockets: string[] = [];
  const errors: string[] = [];
  page.on('websocket', (ws) => sockets.push(ws.url()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('**/gas/fund', (r) => r.fulfill({ json: { status: 'denied', reason: 'spend-cap' } }));
  await page.goto(url);
  await page.waitForTimeout(6000);
  const buttons = await page.locator('button:visible').allInnerTexts();
  console.log('buttons', buttons.map((b) => b.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 20));
  const classic = page.getByRole('button', { name: /play vs friend/i }).first();
  if (await classic.count()) { await classic.click(); await page.waitForTimeout(800); }
  // An unused in-memory room; it closes with the socket. No profile, ranking or chain write.
  const create = page.getByRole('button', { name: /create room/i }).first();
  if (await create.count()) { await create.click(); await page.waitForTimeout(800); }
  const classicRoom = page.getByRole('button', { name: /^classic$/i }).first();
  if (await classicRoom.count()) { await classicRoom.click(); await page.waitForTimeout(5000); }
  await page.screenshot({ path: 'test-artifacts/fast-encrypt/live-rooms-1440.png' });
  console.log(JSON.stringify({ sockets, errors }, null, 1));
  assert(sockets.length > 0, 'a room socket opened');
  assert(sockets.every((s) => s.startsWith('wss://blindfight.xyz/')), 'sockets use the public domain');
  assert.deepEqual(errors, []);
  console.log('PASS live client opens wss://blindfight.xyz room socket, no page errors');
} finally {
  await browser.close();
}
