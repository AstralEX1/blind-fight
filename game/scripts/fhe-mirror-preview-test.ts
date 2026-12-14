// Built-client check for the FHE key mirror. Serves game/dist with vite preview (COOP/COEP headers).
// Title: only same-origin requests (worker hint and /fhe/ mirror); no Sepolia RPC or relayer before Play.
// After Play: the sponsor fixture denies gas, so no transaction can be sent. The real relayer still
// checks the input proof for the new in-browser burner, which measures Play -> encrypted.
import { chromium } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

const out = 'test-artifacts/fast-encrypt';
mkdirSync(out, { recursive: true });
// LIVE_URL=https://blindfight.xyz/ runs the same read-only check against a deployment (gas is still denied).
const live = process.env.LIVE_URL;
const server = live ? undefined : await preview({ preview: { host: '127.0.0.1', port: 5188, strictPort: true }, logLevel: 'error' });
const url = live ?? server!.resolvedUrls!.local[0];
const browser = await chromium.launch();
const log: { t: number; kind: string; url: string; status?: number }[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  await page.route('**/gas/fund', (r) => r.fulfill({ json: { status: 'denied', reason: 'spend-cap' } }));
  page.on('request', (q) => { if (!q.url().startsWith(url + 'assets/')) log.push({ t: at(), kind: 'req ' + q.method(), url: q.url().slice(0, 120) }); });
  page.on('response', (r) => { if (/\/fhe\/|relayer|input-proof|keyurl/.test(r.url())) log.push({ t: at(), kind: 'res', url: r.url().slice(0, 120), status: r.status() }); });
  await page.goto(url);
  await page.waitForTimeout(9000);
  const title = log.filter((e) => e.kind.startsWith('req'));
  const origin = new URL(url).origin;
  const foreign = title.filter((e) => new URL(e.url).origin !== origin);
  assert.deepEqual(foreign.map((e) => e.url), [], 'no external request before Play');
  assert(title.some((e) => e.url.endsWith('/fhe/keys.json')), 'mirror manifest preloaded');
  assert(title.some((e) => /\/fhe\/crs-\d+\.bin$/.test(e.url)), 'CRS preloaded');
  await page.screenshot({ path: `${out}/${live ? 'live-' : ''}title-1440.png` });
  const playAt = at();
  await page.locator('#btn-play').click();
  const stages: { t: number; text: string }[] = [];
  let encryptedAt = 0;
  page.on('response', (r) => { if (/input-proof/.test(r.url()) && r.request().method() === 'GET' && !encryptedAt) void r.text().then((b) => { if (/succeeded/.test(b)) encryptedAt = at(); }); });
  for (let i = 0; i < 120 && !encryptedAt; i++) {
    const text = await page.evaluate(() => document.body.innerText.match(/Encrypting your deal|Connecting to Sepolia|Waiting for test gas[^\n]*|Sending to Sepolia|Still waiting for test gas/)?.[0] ?? '');
    if (text && stages.at(-1)?.text !== text) stages.push({ t: at() - playAt, text });
    if (i === 4) await page.screenshot({ path: `${out}/${live ? 'live-' : ''}encrypting-1440.png` });
    await page.waitForTimeout(500);
  }
  const usedRelayerKey = log.some((e) => /amazonaws\.com/.test(e.url));
  const result = { playToEncryptedMs: encryptedAt ? encryptedAt - playAt : null, stages, s3Download: usedRelayerKey,
    relayer: log.filter((e) => /relayer|amazonaws/.test(e.url)).map((e) => ({ t: e.t - playAt, kind: e.kind, url: e.url, status: e.status })) };
  writeFileSync(`${out}/${live ? 'live' : 'preview'}-run.json`, JSON.stringify({ url, at: new Date().toISOString(), titleRequests: title.length, ...result }, null, 1));
  console.log(JSON.stringify(result, null, 1));
  assert(encryptedAt, 'relayer accepted the input proof');
  assert(!usedRelayerKey, 'mirror used instead of S3 key download');
  console.log('PASS mirror preloaded on title without external requests; Play encrypted with the mirrored key');
} finally {
  await browser.close();
  if (server) await new Promise<void>((r) => server.httpServer.close(() => r()));
}
