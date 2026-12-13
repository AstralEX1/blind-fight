// Browser check of chain mode against the real Sepolia RPC, with NO gas sponsor: a build with VITE_BLINDFIGHT_ADDRESS
// shows "PLAY ON SEPOLIA", creates a fresh burner, the SDK reads its balance from Sepolia, finds no gas and the game
// shows the funding failure screen with Retry and Play practice instead. The practice link loads practice mode.
// No transaction is sent (the burner has no ETH). Run: npx tsx scripts/chain-nogas-check.ts
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-artifacts', 'chain');
const ADDRESS = '0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0'; // contracts deployments/sepolia/BlindFight.json
let failed = 0;
const check = (n: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? '  ' + info : ''}`); if (!ok) failed++; };
const freePort = () => new Promise<number>((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const port = await freePort();
  const env = { ...process.env, VITE_BLINDFIGHT_ADDRESS: ADDRESS, VITE_SPONSOR_URL: '' };
  const vite = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  vite.stdout?.on('data', (d) => { log += String(d); });
  vite.stderr?.on('data', (d) => { log += String(d); });
  const stop = () => { vite.kill('SIGTERM'); };
  try {
    const url = `http://127.0.0.1:${port}/`;
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(url)).ok; } catch { /* starting */ } if (!up) await new Promise((r) => setTimeout(r, 500)); }
    if (!up) throw new Error(`vite did not start:\n${log.slice(-800)}`);
    const w = await fetch(`${url}encrypt.worker.js`);
    check('dev server serves /encrypt.worker.js', w.ok && (await w.text()).length > 1e6, `status ${w.status}`);
    check('dev server sends COOP/COEP', w.headers.get('cross-origin-embedder-policy') === 'credentialless');
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${url}?onboard=0`);
    await page.waitForSelector('#btn-play', { state: 'visible', timeout: 30000 });
    const play = (await page.textContent('#btn-play'))?.trim();
    check('title button says PLAY ON SEPOLIA', play === 'PLAY ON SEPOLIA', play);
    const label = (await page.textContent('#bf-practice'))?.trim() ?? '';
    check('title label: Sepolia bot match, browser-attested', /Sepolia/.test(label) && /browser-attested/.test(label), label);
    await page.screenshot({ path: join(OUT, 'title-chain.png') });
    await page.waitForTimeout(5000);
    check('Title never starts a funded match or requests gas before Play', !(await page.$('.bf-fail')) && !(await page.$('#bf-setup [data-waiting]')));
    if (await page.$('.bf-fail')) throw new Error('Session started before consent');
    await page.click('#btn-play');
    const t0 = Date.now();
    await page.waitForSelector('.bf-fail', { timeout: 90000 }).catch(() => null);
    const fail = await page.$('.bf-fail');
    const txt = fail ? ((await fail.textContent()) ?? '').replace(/\s+/g, ' ') : '';
    check('no sponsor + empty burner: funding failure screen', !!fail && /NO SEPOLIA GAS/.test(txt), `${((Date.now() - t0) / 1000).toFixed(1)} s: ${txt.slice(0, 160)}`);
    check('failure screen has Retry and Play practice instead', !!(await page.$('.bf-fail [data-a="retry"]')) && !!(await page.$('.bf-fail [data-a="practice"]')));
    await page.screenshot({ path: join(OUT, 'fail-funding-1280.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(OUT, 'fail-funding-390.png') });
    await page.click('.bf-fail [data-a="practice"]');
    await page.waitForSelector('#btn-play', { state: 'visible', timeout: 30000 });
    await page.waitForTimeout(800);
    const p2 = (await page.textContent('#btn-play'))?.trim();
    const l2 = (await page.textContent('#bf-practice'))?.trim() ?? '';
    check('Play practice instead: practice mode, not on chain', page.url().includes('practice=1') && p2 === 'PLAY VS BOT' && /not on chain/.test(l2) && !(await page.$('.bf-fail')), `${p2} | ${l2}`);
    await page.screenshot({ path: join(OUT, 'practice-390.png') });
    const real = errs.filter((e) => !/favicon|Failed to load resource/.test(e));
    check('no page errors', real.length === 0, real.slice(0, 3).join(' | '));
    await browser.close();
  } finally {
    stop();
  }
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nALL CHECKS PASSED');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
