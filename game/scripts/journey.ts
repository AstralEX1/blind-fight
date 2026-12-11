// Journey test: plays full bot matches in a real browser (Playwright) from the title to the WIN / LOSE screen.
//   npm run test:journey            runs lat=0 (real time), lat=40 and fail=1, then a 390x844 phone run
//   JOURNEY_FAST=1 npm run test:journey   all runs at ?speed=4 (sim speed only, chain latency stays real)
// Starts its own Vite dev server on a free port and stops it at the end. Screenshots go to game/test-artifacts/.
import { chromium, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-artifacts');
mkdirSync(OUT, { recursive: true });
const FAST = process.env.JOURNEY_FAST === '1';
const EXPECT_ORDER = ['VULNERABILITY', 'MISSION', 'UPGRADE', 'CURSE', 'UPGRADE', 'INTRIGUE'];

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

async function startServer(): Promise<{ url: string; proc: ChildProcess }> {
  const port = await freePort();
  const proc = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout?.on('data', (d) => { out += String(d); });
  proc.stderr?.on('data', (d) => { out += String(d); });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(url + '/')).ok) return { url, proc }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  proc.kill();
  throw new Error('dev server did not start: ' + out.slice(-400));
}

/** Injected before the page scripts: logs screens in order and measures waiting elements that have no motion. */
const INIT = () => {
  const w = window as unknown as Record<string, unknown>;
  const log: { t: number; kind: string; title: string }[] = [];
  const t0 = performance.now();
  let lastKey = '';
  const idle = { max: 0, since: 0 as number, where: '' };
  const consoleErrors: string[] = [];
  w.__j = { log, idle, consoleErrors, t0 };
  window.addEventListener('unhandledrejection', (e) => consoleErrors.push('unhandledrejection: ' + String(e.reason)));
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  setInterval(() => {
    const sc = document.querySelector('.bf-screen');
    const kind = sc ? (sc.classList.contains('bf-settle') ? 'settle' : sc.classList.contains('bf-count') ? 'count' : sc.classList.contains('dealing') ? 'dealing' : 'draft') : '';
    const title = sc?.querySelector('h2')?.textContent ?? '';
    const key = kind + '|' + title;
    if (kind && key !== lastKey) log.push({ t: (performance.now() - t0) / 1000, kind, title });
    lastKey = kind ? key : '';
    // Waiting elements must move: a running CSS animation on the element or inside it.
    const anims = document.getAnimations().filter((a) => a.playState === 'running');
    let bad = '';
    for (const el of Array.from(document.querySelectorAll('[data-waiting]'))) {
      if (!visible(el)) continue;
      const moving = anims.some((a) => { const tg = (a.effect as KeyframeEffect | null)?.target; return !!tg && (el === tg || el.contains(tg)); });
      if (!moving) { bad = el.className || el.tagName; break; }
    }
    const now = performance.now() / 1000;
    if (bad) { if (!idle.since) { idle.since = now; idle.where = bad; } idle.max = Math.max(idle.max, now - idle.since); } else idle.since = 0;
  }, 100);
};

interface RunCfg { name: string; query: string; viewport: { width: number; height: number }; maxS: number }
interface RunResult { name: string; ok: boolean; totalS: number; fightS: number; order: string[]; verdict: string; errors: string[]; maxIdle: number; idleWhere: string; shots: number }

async function shot(page: Page, cfg: RunCfg, label: string, seen: Set<string>): Promise<void> {
  if (seen.has(label)) return;
  seen.add(label);
  await page.screenshot({ path: join(OUT, `${cfg.name}-${cfg.viewport.width}x${cfg.viewport.height}-${String(seen.size).padStart(2, '0')}-${label}.png`) });
}

async function playMatch(base: string, cfg: RunCfg): Promise<RunResult> {
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: cfg.viewport });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.addInitScript('window.__name = (f) => f;'); // tsx wraps functions with __name; the page has no such helper
  await page.addInitScript(INIT);
  const seen = new Set<string>();
  const start = Date.now();
  await page.goto(`${base}/?${cfg.query}`);
  await page.waitForSelector('#screen-start:not([hidden])', { timeout: 15000 }).catch(() => undefined);
  await shot(page, cfg, 'title', seen);
  let fightMs = 0;
  let last = Date.now();
  let fightShot = 0;
  let statsOk = true;
  let statsInfo = '';
  const stable: Record<string, number> = {};
  let done = false;
  while (Date.now() - start < cfg.maxS * 1000) {
    await page.waitForTimeout(150);
    const st = await page.evaluate(() => {
      const bf = (window as unknown as { __bf?: { phase(): string; round(): number; live(): { flow: unknown; world: unknown } } }).__bf;
      const sc = document.querySelector('.bf-screen');
      const phase = bf?.phase() ?? '?';
      let live: { flow: unknown; world: unknown } | null = null;
      if (phase === 'fight' || phase === 'intro') { try { live = bf!.live(); } catch { live = null; } }
      return {
        phase, round: bf?.round() ?? 0, cls: sc?.className ?? '', h2: sc?.querySelector('h2')?.textContent ?? '',
        cards: sc ? sc.querySelectorAll('.cv').length : 0, done: !!document.querySelector('.bf-settle.done'),
        banner: !!document.querySelector('.bf-banner.in'), live,
      };
    });
    const now = Date.now();
    if (st.phase === 'fight' || st.phase === 'intro' || st.phase === 'dying') fightMs += now - last;
    last = now;
    if (st.live) {
      const same = JSON.stringify(st.live.flow) === JSON.stringify(st.live.world);
      if (!same && statsOk) { statsOk = false; statsInfo = `round ${st.round}`; }
    }
    // Screenshots of each screen once its content has settled.
    const key = st.cls.includes('bf-settle') ? (st.done ? 'settle-done' : 'settle-sealed') : st.cls.includes('bf-count') ? '' : st.cls.includes('dealing') ? 'dealing' : st.cls ? `draft${st.round}-${st.h2.toLowerCase()}` : '';
    if (key) {
      stable[key] = (stable[key] ?? 0) + 1;
      const need = key.startsWith('settle') ? 4 : 8;
      if (stable[key] === need) await shot(page, cfg, key, seen);
    }
    if (st.phase === 'fight' && !st.cls) {
      const k = `fight-r${st.round}`;
      stable[k] = (stable[k] ?? 0) + 1;
      if (stable[k] === 14 && fightShot < 6) { fightShot++; await shot(page, cfg, k, seen); }
    }
    if (st.done) { done = true; break; }
  }
  const totalS = (Date.now() - start) / 1000;
  const j = await page.evaluate(() => {
    const x = (window as unknown as { __j: { log: { t: number; kind: string; title: string }[]; idle: { max: number; where: string }; consoleErrors: string[] } }).__j;
    return { log: x.log, idle: x.idle, ce: x.consoleErrors, verdict: document.querySelector('.bf-verdict')?.textContent ?? '' };
  });
  await shot(page, cfg, 'result', seen);
  await browser.close();
  const order = j.log.filter((l) => l.kind === 'draft').map((l) => l.title);
  const settle = j.log.some((l) => l.kind === 'settle');
  const all = [...errors, ...j.ce];
  const r: RunResult = { name: cfg.name, ok: done, totalS, fightS: fightMs / 1000, order, verdict: j.verdict, errors: all, maxIdle: j.idle.max, idleWhere: j.idle.where, shots: seen.size };
  check(`${cfg.name}: result screen reached`, done, `${totalS.toFixed(1)} s`);
  check(`${cfg.name}: six drafts in order, then settlement`, JSON.stringify(order) === JSON.stringify(EXPECT_ORDER) && settle, order.join(' > ') + (settle ? ' > SETTLEMENT' : ''));
  check(`${cfg.name}: verdict shown`, /YOU (WIN|LOSE)/.test(j.verdict), j.verdict);
  check(`${cfg.name}: no console error / unhandled rejection`, all.length === 0, all.slice(0, 3).join(' | '));
  check(`${cfg.name}: no waiting state without motion > 2 s`, j.idle.max <= 2, `max ${j.idle.max.toFixed(2)} s ${j.idle.where}`);
  check(`${cfg.name}: Upgrades and Curses reach the live fighter Stats`, statsOk, statsInfo);
  check(`${cfg.name}: screenshots taken`, seen.size >= 10, `${seen.size}`);
  return r;
}

const server = await startServer();
const results: RunResult[] = [];
try {
  const sp = FAST ? '&speed=4' : '';
  const big = { width: 1920, height: 1080 };
  const cfgs: RunCfg[] = [
    { name: 'lat0', query: `autoplay=1&lat=0${sp}`, viewport: big, maxS: 600 },
    { name: 'lat40', query: `autoplay=1&lat=40&speed=4`, viewport: big, maxS: 600 },
    { name: 'fail1', query: `autoplay=1&lat=3&fail=1&speed=4`, viewport: big, maxS: 600 },
    { name: 'phone', query: `autoplay=1&lat=3&fail=1&speed=4`, viewport: { width: 390, height: 844 }, maxS: 600 },
  ];
  for (const c of cfgs) {
    console.log(`--- run ${c.name}: ?${c.query} at ${c.viewport.width}x${c.viewport.height}`);
    try { results.push(await playMatch(server.url, c)); } catch (e) { check(`${c.name}: run finished`, false, String(e)); }
  }
} finally {
  server.proc.kill('SIGTERM');
}
const lat0 = results.find((r) => r.name === 'lat0');
if (lat0) console.log(`lat0 match time: ${lat0.totalS.toFixed(1)} s total, ${(lat0.totalS / 6).toFixed(1)} s per fight incl. its draft; fights only ${(lat0.fightS / 6).toFixed(1)} s avg (speed ${FAST ? 4 : 1})`);
writeFileSync(join(OUT, 'journey-report.json'), JSON.stringify(results, null, 2));
console.log(failed ? `${failed} check(s) FAILED` : 'all journey checks passed');
process.exit(failed ? 1 : 0);
