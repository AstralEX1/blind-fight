// Journey test: plays full bot matches in a real browser (Playwright) from the title to the WIN / LOSE screen.
//   npm run test:journey            runs real-time lat=0, delayed/retried ledgers and phone layouts
//   JOURNEY_FAST=1 npm run test:journey   all runs at ?speed=4 (sim speed only, ledger latency stays real)
//   JOURNEY_RUN=phone-small,lose npm run test:journey   repeat a subset while debugging
// Starts its own Vite dev server on a free port and stops it at the end. Screenshots go to game/test-artifacts/.
import { chromium, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORLD_H, WORLD_W } from '../src/sim/constants';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-artifacts');
mkdirSync(OUT, { recursive: true });
const FAST = process.env.JOURNEY_FAST === '1';
const EXPECT_ORDER = ['MISSION', 'WEAKNESS + TWIST', 'WEAKNESS II', 'MISSION II + POWER', 'DEBUFF', 'POWER'];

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

interface DraftLayout {
  clear: boolean; hints: boolean; n: number; inside: boolean; minFont: number; bars: boolean;
}

/** Injected before the page scripts: logs screens in order and measures waiting elements that have no motion. */
const INIT = () => {
  const w = window as unknown as Record<string, unknown>;
  const log: { t: number; kind: string; title: string }[] = [];
  const t0 = performance.now();
  let lastKey = '';
  const idle = { max: 0, since: 0 as number, where: '', observed: 0 };
  const consoleErrors: string[] = [];
  const layouts: Record<string, DraftLayout> = {};
  w.__j = { log, idle, consoleErrors, t0, layouts };
  window.addEventListener('unhandledrejection', (e) => consoleErrors.push('unhandledrejection: ' + String(e.reason)));
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  setInterval(() => {
    const sc = document.querySelector('.bf-screen');
    const kind = sc?.matches('.bf-draft:not(.dealing)') ? 'draft' : sc?.matches('.dealing') ? 'dealing'
      : sc?.matches('.bf-shuffle') ? 'shuffle' : sc?.matches('.bf-count') ? 'count' : sc?.matches('.bf-settle') ? 'settle' : '';
    const title = sc ? Array.from(sc.querySelectorAll('h2'), h => h.textContent).join(' + ') : '';
    const key = kind + '|' + title;
    if (kind && key !== lastKey && !(kind === 'settle' && lastKey.startsWith('settle|'))) log.push({ t: (performance.now() - t0) / 1000, kind, title });
    lastKey = kind ? key : '';
    // A screenshot can take longer than autoplay's whole pick. Probe the live hand atomically
    // here, after deal-in and before the chosen card starts its journey into the rail.
    const size = `${innerWidth}x${innerHeight}`;
    if (sc?.matches('.bf-draft[data-category="mission"]:not(.locked)') && !layouts[size]) {
      const cards = Array.from(sc.querySelectorAll('.bf-cards .cv'));
      if (cards.length && cards.every(c => !c.getAnimations().some(a => a.playState === 'running' && !(a instanceof CSSTransition)))) {
        const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
        const body = rect('.bf-body'), foot = rect('.bf-foot'), chip = rect('.bf-chip'), head = rect('.bf-head');
        const lock = sc.querySelector('.bf-lock')!;
        const b = lock.getBoundingClientRect(), timer = rect('.bf-timer');
        const panel = sc.querySelector('.bf-ticker')!;
        const boxes = cards.map(c => c.getBoundingClientRect());
        const fonts = Array.from(sc.querySelectorAll('.bf-cards .cv-text'), e => parseFloat(getComputedStyle(e).fontSize));
        layouts[size] = {
          clear: body.bottom <= foot.top && (chip.bottom <= head.top || head.right <= chip.left) &&
            lock.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) && b.bottom <= innerHeight,
          hints: panel.getBoundingClientRect().right < boxes[0].left &&
            Array.from(panel.children).every(line => parseFloat(getComputedStyle(line).fontSize) >= 14),
          n: cards.length, minFont: fonts.length === cards.length ? Math.min(...fonts) : 0,
          inside: boxes.every(r => r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= Math.min(innerHeight, foot.top) && r.height > 0),
          bars: b.bottom <= innerHeight && timer.bottom <= innerHeight && b.top >= 0,
        };
      }
    }
    // Waiting elements must move: a running CSS animation on the element or inside it.
    const anims = document.getAnimations().filter((a) => a.playState === 'running');
    let bad = '';
    for (const el of Array.from(document.querySelectorAll('[data-waiting]'))) {
      if (!visible(el)) continue;
      idle.observed++;
      const moving = anims.some((a) => { const tg = (a.effect as KeyframeEffect | null)?.target; return !!tg && (el === tg || el.contains(tg)); });
      if (!moving) { bad = el.className || el.tagName; break; }
    }
    const now = performance.now() / 1000;
    if (bad) { if (!idle.since) { idle.since = now; idle.where = bad; } idle.max = Math.max(idle.max, now - idle.since); } else idle.since = 0;
  }, 100);
};

interface RunCfg { name: string; query: string; viewport: { width: number; height: number }; maxS: number; rotate?: boolean; verdict?: 'WIN' | 'LOSE'; tied?: boolean }
interface RunResult { name: string; ok: boolean; totalS: number; fightS: number; order: string[]; verdict: string; errors: string[]; maxIdle: number; idleWhere: string; shots: number }

async function shot(page: Page, cfg: RunCfg, label: string, seen: Set<string>): Promise<void> {
  if (seen.has(label)) return;
  seen.add(label);
  const viewport = page.viewportSize()!;
  await page.screenshot({ path: join(OUT, `${cfg.name}-${viewport.width}x${viewport.height}-${String(seen.size).padStart(2, '0')}-${label}.png`) });
}

async function playMatch(base: string, cfg: RunCfg): Promise<RunResult> {
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: cfg.viewport, hasTouch: cfg.name.startsWith('phone') });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.addInitScript('window.__name = (f) => f;'); // tsx wraps functions with __name; the page has no such helper
  await page.addInitScript(INIT);
  const seen = new Set<string>();
  const start = Date.now();
  try {
  await page.goto(`${base}/?practice=1&${cfg.query}`);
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
    if (cfg.rotate && await page.locator('#rotate').isVisible()) {
      const firstRotate = !seen.has('rotate');
      await shot(page, cfg, 'rotate', seen);
      const before = st.phase;
      if (firstRotate) await page.waitForTimeout(600);
      if (firstRotate) check(`${cfg.name}: portrait fight stays paused`, await page.evaluate(() => (window as unknown as { __bf: { phase(): string } }).__bf.phase()) === before);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.locator('#rotate').waitFor({ state: 'hidden' });
      // Do not count overlay wait time as combat. Return to portrait on the next draft.
      last = Date.now();
    } else if (cfg.rotate && (st.cls.includes('bf-draft') || st.cls.includes('bf-settle')) && page.viewportSize()?.width !== cfg.viewport.width) {
      await page.setViewportSize(cfg.viewport);
    }
    const now = Date.now();
    if (st.phase === 'fight' || st.phase === 'intro' || st.phase === 'dying') fightMs += now - last;
    last = now;
    if (st.live) {
      const same = JSON.stringify(st.live.flow) === JSON.stringify(st.live.world);
      if (!same && statsOk) { statsOk = false; statsInfo = `round ${st.round}`; }
    }
    // Screenshots of each screen once its content has settled.
    const key = st.cls.includes('bf-settle') ? (st.done ? 'settle-done' : 'settle-sealed') : st.cls.includes('bf-count') ? '' : st.cls.includes('bf-shuffle') ? 'shuffle' : st.cls.includes('dealing') ? 'dealing' : st.cls ? `draft${st.round}-${st.h2.toLowerCase()}` : '';
    if (key) {
      stable[key] = (stable[key] ?? 0) + 1;
      const need = key.startsWith('draft') ? 3 : key.startsWith('settle') ? 4 : 2;
      if (stable[key] === need) await shot(page, cfg, key, seen);
    }
    if (st.phase === 'fight' && !st.cls) {
      const k = `fight-r${st.round}`;
      stable[k] = (stable[k] ?? 0) + 1;
      if (stable[k] === 7 && fightShot < 6) {
        fightShot++;
        await shot(page, cfg, k, seen);
        if (fightShot === 1 && cfg.name.startsWith('phone')) {
          const clear = await page.evaluate(() => {
            const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
            return ['#score', '.bf-hud-me', '.bf-hud-bot', '#world-chip', '.bf-chip']
              .every((sel) => rect(sel).bottom <= rect('#game canvas').top);
          });
          check(`${cfg.name}: landscape HUD above arena`, clear);
          // Touch controls sit in the side gutters: none covers either spawn area or a fighter, none overlaps the arena.
          const sizes = cfg.name === 'phone-land' ? [[844, 390], [740, 360], [932, 430]] : [[page.viewportSize()!.width, page.viewportSize()!.height]];
          for (const [vw, vh] of sizes) {
            if (page.viewportSize()!.width !== vw || page.viewportSize()!.height !== vh) { await page.setViewportSize({ width: vw, height: vh }); await page.waitForTimeout(400); }
            const t = await page.evaluate(([W, H]) => {
              const bf = (window as unknown as { __bf: { spawns(): { x: number; y: number }[]; fighters(): { x: number; y: number }[] } }).__bf;
              const c = document.querySelector('#game canvas')!.getBoundingClientRect();
              const sx = c.width / W, sy = c.height / H;
              // Spawn area: 2 tiles wide, 3.5 tiles tall around the spawn point (a standing fighter plus its name tag).
              const box = (p: { x: number; y: number }) => ({ l: c.left + (p.x - 40) * sx, r: c.left + (p.x + 40) * sx, t: c.top + (p.y - 100) * sy, b: c.top + (p.y + 40) * sy });
              const areas = [...bf.spawns(), ...bf.fighters()].map(box);
              const ctrls = [...document.querySelectorAll('#touch .stick, #touch .tbtn')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
              const hit = (r: DOMRect, a: { l: number; r: number; t: number; b: number }) => r.left < a.r && r.right > a.l && r.top < a.b && r.bottom > a.t;
              return {
                n: ctrls.length,
                spawnHits: ctrls.filter((r) => areas.some((a) => hit(r, a))).length,
                arenaHits: ctrls.filter((r) => hit(r, { l: c.left, r: c.right, t: c.top, b: c.bottom })).length,
              };
            }, [WORLD_W, WORLD_H]);
            check(`${cfg.name}: at ${vw}x${vh} no touch control covers a spawn area or a fighter, none overlaps the arena`, t.n === 4 && t.spawnHits === 0 && t.arenaHits === 0, JSON.stringify(t));
            if (cfg.name === 'phone-land' && vw !== cfg.viewport.width) await page.screenshot({ path: join(OUT, `${cfg.name}-${vw}x${vh}-fight-touch.png`) });
          }
          if (page.viewportSize()!.width !== sizes[0][0]) await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });
        }
      }
    }
    if (st.done) {
      await page.locator('.bf-verdict b').waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelector('.bf-verdict b')!.getAnimations().every((a) => a.playState === 'finished'));
      done = true;
      break;
    }
  }
  const totalS = (Date.now() - start) / 1000;
  const j = await page.evaluate(() => {
    const x = (window as unknown as { __j: { log: { t: number; kind: string; title: string }[]; idle: { max: number; where: string; observed: number }; consoleErrors: string[]; layouts: Record<string, DraftLayout> } }).__j;
    return { log: x.log, layouts: x.layouts, idle: x.idle, ce: x.consoleErrors, verdict: document.querySelector('.bf-verdict')?.textContent ?? '' };
  });
  if (done) {
    await shot(page, cfg, 'result', seen);
    const result = await page.evaluate(() => {
      const fullyVisible = (sel: string) => { const r = document.querySelector(sel)!.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; };
      return {
        fit: ['.bf-verdict', '.bf-ledger', '.bf-sbtns'].every(fullyVisible),
        local: document.querySelector('#bf-verify')!.textContent === 'Local score · Not verified · Not on chain' && (document.querySelector('#bf-receipt') as HTMLElement).hidden,
        score: document.querySelector('#bf-score-summary')!.textContent ?? '',
      };
    });
    if (cfg.viewport.width === 1920) check(`${cfg.name}: verdict, table and buttons fit without scrolling`, result.fit);
    check(`${cfg.name}: simulated result, no receipt`, result.local);
    if (cfg.tied) check(`${cfg.name}: 3-3 tiebreak copy`, /Rounds 3–3\..*tie/i.test(result.score), result.score);
  }
  const size = `${cfg.viewport.width}x${cfg.viewport.height}`;
  const fit = j.layouts[size];
  check(`${cfg.name}: draft footer tappable and header clear`, !!fit?.clear, fit ? '' : 'no stable hand measured');
  if (cfg.viewport.height > cfg.viewport.width) {
    check(`${cfg.name}: four cards inside the ${size} viewport without scrolling, text >= 12px, timer and LOCK IN visible`,
      fit?.n === 4 && fit.inside && fit.minFont >= 12 && fit.bars, JSON.stringify(fit));
  }
  if (cfg.viewport.width === 1920) check(`${cfg.name}: hints align beside cards with text at least 14px`, !!fit?.hints);
  check(`${cfg.name}: shuffle before drafting`, j.log[0]?.kind === 'shuffle');
  const order = j.log.filter((l) => l.kind === 'draft').map((l) => l.title);
  const settle = j.log.some((l) => l.kind === 'settle');
  const all = [...errors, ...j.ce];
  const r: RunResult = { name: cfg.name, ok: done, totalS, fightS: fightMs / 1000, order, verdict: j.verdict, errors: all, maxIdle: j.idle.max, idleWhere: j.idle.where, shots: seen.size };
  check(`${cfg.name}: result screen reached`, done, `${totalS.toFixed(1)} s`);
  check(`${cfg.name}: six drafts in order, then settlement`, JSON.stringify(order) === JSON.stringify(EXPECT_ORDER) && settle, order.join(' > ') + (settle ? ' > SETTLEMENT' : ''));
  check(`${cfg.name}: verdict shown`, cfg.verdict ? j.verdict.includes('YOU ' + cfg.verdict) : /YOU (WIN|LOSE)/.test(j.verdict), j.verdict);
  check(`${cfg.name}: no console error / unhandled rejection`, all.length === 0, all.slice(0, 3).join(' | '));
  check(`${cfg.name}: no waiting state without motion > 2 s`, j.idle.max <= 2, `max ${j.idle.max.toFixed(2)} s ${j.idle.where}`);
  if (cfg.name === 'lat40') check('lat40: waiting motion probe saw waiting elements', j.idle.observed > 0, `${j.idle.observed} observations`);
  check(`${cfg.name}: Upgrades and Curses reach the live fighter Stats`, statsOk, statsInfo);
  check(`${cfg.name}: screenshots taken`, seen.size >= 10, `${seen.size}`);
  return r;
  } finally { await browser.close(); }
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
    { name: 'phone', query: 'autoplay=1&lat=0&speed=4', viewport: { width: 390, height: 844 }, maxS: 600, rotate: true },
    { name: 'phone-small', query: 'autoplay=1&lat=0&speed=4&journeyResult=win', viewport: { width: 360, height: 740 }, maxS: 180, rotate: true, verdict: 'WIN' },
    { name: 'phone-land', query: 'autoplay=1&lat=0&speed=4&journeyResult=tie', viewport: { width: 844, height: 390 }, maxS: 180, tied: true },
    { name: 'lose', query: 'autoplay=1&lat=0&speed=4&journeyResult=lose', viewport: big, maxS: 180, verdict: 'LOSE' },
  ];
  const selected = process.env.JOURNEY_RUN;
  const runs = selected ? cfgs.filter((c) => selected.split(',').includes(c.name)) : cfgs;
  if (runs.length === 0) throw new Error('No matching JOURNEY_RUN');
  for (const c of runs) {
    console.log(`--- run ${c.name}: ?${c.query} at ${c.viewport.width}x${c.viewport.height}`);
    try { results.push(await playMatch(server.url, c)); } catch (e) { check(`${c.name}: run finished`, false, String(e)); }
  }
} finally {
  if (server.proc.exitCode === null && server.proc.signalCode === null) {
    await new Promise<void>((resolve) => {
      server.proc.once('exit', () => resolve());
      server.proc.kill('SIGTERM');
    });
  }
}
const lat0 = results.find((r) => r.name === 'lat0');
if (lat0) console.log(`lat0 match time: ${lat0.totalS.toFixed(1)} s total, ${(lat0.totalS / 6).toFixed(1)} s per fight incl. its draft; fights only ${(lat0.fightS / 6).toFixed(1)} s avg (speed ${FAST ? 4 : 1})`);
writeFileSync(join(OUT, 'journey-report.json'), JSON.stringify(results, null, 2));
console.log(failed ? `${failed} check(s) FAILED` : 'all journey checks passed');
process.exit(failed ? 1 : 0);
