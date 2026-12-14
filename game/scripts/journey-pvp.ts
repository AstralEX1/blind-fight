// PvP journey: two real browsers play a full six-round match through a lobby link (Playwright, headless).
//   npm run test:journey:pvp
//   A: desktop 1920x1080 creates the room. B: phone landscape 844x390 with touch joins by the invite link.
//   Checks: six drafts in order on both, consistent win/loss or draw on both, no secret pick of the other seat in any
//   WebSocket frame before settlement, no console errors, a socket drop of B in round 3 that resumes, and a second run
//   where B closes its tab in round 2 and A gets the forfeit screen. Starts its own room server and Vite on free ports
//   and stops both at the end. Screenshots: game/test-artifacts/pvp-*.png.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-artifacts');
mkdirSync(OUT, { recursive: true });
const EXPECT_ORDER = ['MISSION + WEAKNESS', 'TWIST', 'WEAKNESS II', 'MISSION II + POWER', 'CURSE', 'POWER'];
const ONLY = (process.env.PVP_RUN ?? '').split(',').filter(Boolean);

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}
async function waitUp(url: string, proc: ChildProcess, log: () => string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try { await fetch(url); return; } catch { /* not up yet */ }
    if (proc.exitCode !== null) break;
    await sleep(500);
  }
  throw new Error(`${url} did not start: ${log().slice(-400)}`);
}
async function startStack(): Promise<{ web: string; procs: ChildProcess[] }> {
  const mp = await freePort(), web = await freePort();
  let out = '';
  const srv = spawn(process.execPath, ['--import', 'tsx', join(ROOT, '../server/src/server.ts')], { cwd: join(ROOT, '../server'), env: { ...process.env, PORT: String(mp), HOST: '127.0.0.1', BATTLE_TIMEOUT_S: '30', LEAGUE_DB: ':memory:' }, stdio: ['ignore', 'pipe', 'pipe'] });
  // Offline practice intentionally disables rooms. Run the local server with all chain settings cleared.
  const vite = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(web), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, env: { ...process.env, VITE_MP_PORT: String(mp), VITE_MP_URL: '', VITE_BLINDFIGHT_ADDRESS: '', VITE_SPONSOR_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const p of [srv, vite]) { p.stdout?.on('data', (d) => { out += String(d); }); p.stderr?.on('data', (d) => { out += String(d); }); }
  await waitUp(`http://127.0.0.1:${mp}/`, srv, () => out);
  await waitUp(`http://127.0.0.1:${web}/`, vite, () => out);
  return { web: `http://127.0.0.1:${web}`, procs: [srv, vite] };
}

/** Injected before page scripts: the order of flow screens (draft titles) and console errors. */
const INIT = () => {
  const w = window as unknown as Record<string, unknown>;
  const drafts: string[] = [];
  const errors: string[] = [];
  w.__pj = { drafts, errors };
  window.addEventListener('unhandledrejection', (e) => errors.push('unhandledrejection: ' + String(e.reason)));
  let last = '';
  setInterval(() => {
    const sc = document.querySelector('.bf-screen');
    const isDraft = !!sc?.matches('.bf-draft:not(.dealing)');
    const cat = isDraft ? Array.from(sc!.querySelectorAll('.bf-head h2'), h => h.textContent).join(' + ') : '';
    if (cat && cat !== last) drafts.push(cat);
    last = cat || (sc ? last : '');
  }, 100);
};

interface Side {
  name: 'A' | 'B';
  ctx: BrowserContext;
  page: Page;
  /** Frames received from the room server, in order, with the time. */
  inFrames: { t: number; m: Record<string, unknown> }[];
  outFrames: { t: number; m: Record<string, unknown> }[];
  errors: string[];
  shots: Set<string>;
}

async function openSide(browser: Browser, name: 'A' | 'B'): Promise<Side> {
  const ctx = name === 'A'
    ? await browser.newContext({ viewport: { width: 1920, height: 1080 } })
    : await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  // tsx (esbuild keepNames) wraps named inner functions in __name(): define it in the page for evaluate().
  await ctx.addInitScript({ content: 'window.__name = (f) => f;' });
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const side: Side = { name, ctx, page, inFrames: [], outFrames: [], errors: [], shots: new Set() };
  page.on('console', (m) => { if (m.type() === 'error') side.errors.push(m.text()); });
  page.on('pageerror', (e) => side.errors.push('pageerror: ' + e.message));
  let seq = 0;
  let category = '';
  page.on('websocket', (ws) => {
    const parse = (p: string | Buffer) => { try { return JSON.parse(String(p)) as Record<string, unknown>; } catch { return null; } };
    // R4 through R6 have a secret and a public draft each. Track the actual category and only keep test metadata.
    ws.on('framereceived', (f) => {
      const m = parse(f.payload);
      if (!m) return;
      if (m.t === 'draft') category = String(m.category);
      if (m.t === 'drafted' || m.t === 'done' || m.t === 'reveal') {
        side.inFrames.push({ t: ++seq, m: { t: m.t, round: m.round, category, hasPicks: m.picks !== null } });
      }
    });
    ws.on('framesent', (f) => {
      const m = parse(f.payload);
      if (!m || (m.t !== 'lock' && m.t !== 'commit' && m.t !== 'reveal')) return;
      const hashOnly = /^0x[0-9a-f]{64}$/.test(String(m.c)) && Object.keys(m).every(key => ['t', 'kind', 'c'].includes(key));
      side.outFrames.push({ t: ++seq, m: { t: m.t, kind: m.kind, category, hasSlot: 'slot' in m, hashOnly } });
    });
  });
  return side;
}

async function shot(s: Side, label: string): Promise<void> {
  if (s.shots.has(label)) return;
  s.shots.add(label);
  await s.page.screenshot({ path: join(OUT, `pvp-${label}-${s.name}.png`) }).catch(() => undefined);
}

const stateOf = (p: Page) => p.evaluate(() => {
  const vis = (sel: string) => { const el = document.querySelector(sel) as HTMLElement | null; return !!el && !el.hidden && el.getBoundingClientRect().width > 0; };
  const sc = document.querySelector('.bf-screen');
  return {
    lobby: vis('#screen-lobby'),
    paired: document.querySelector('#screen-lobby')?.classList.contains('paired') ?? false,
    draft: !!sc?.matches('.bf-draft:not(.dealing)'),
    settle: !!sc && sc.classList.contains('bf-settle'),
    verdict: (document.querySelector('.bf-verdict b') as HTMLElement | null)?.textContent ?? '',
    over: vis('#screen-over'),
    overText: (document.querySelector('#screen-over') as HTMLElement | null)?.innerText ?? '',
    phase: ((window as unknown as { __arena?: { phase: string } }).__arena?.phase) ?? '',
    round: ((window as unknown as { __arena?: { flow: { round: number } } }).__arena?.flow.round) ?? 0,
    drafts: ((window as unknown as { __pj: { drafts: string[] } }).__pj.drafts).slice(),
    errors: ((window as unknown as { __pj: { errors: string[] } }).__pj.errors).slice(),
    dbg: (() => { const a = (window as unknown as { __arena?: Record<string, unknown> & { net?: { session: { phase: string } } } }).__arena; return a ? `pt ${String(a.phaseT)} il ${String(a.introLen)} np ${a.net?.session.phase} lp ${String((a as { netLater?: unknown[] }).netLater?.length)} db ${String(a.draftBusy)} fp ${String((a.flow as { phase?: string })?.phase)}` : ''; })(),
    opens: ((window as unknown as { __net?: { opens: number } }).__net?.opens) ?? 0,
  };
});

/** A host room + guest join through the invite link. Returns both sides on the paired/started screens. */
async function pair(browser: Browser, web: string): Promise<[Side, Side]> {
  const A = await openSide(browser, 'A');
  await A.page.goto(`${web}/?autoplay=1&pvp=host`);
  await A.page.waitForFunction(() => (document.querySelector('#lobby-link') as HTMLInputElement | null)?.value.includes('lobby='), null, { timeout: 20000 });
  await A.page.waitForSelector('#lobby-qr svg', { timeout: 5000 });
  const link = await A.page.$eval('#lobby-link', (el) => (el as HTMLInputElement).value);
  const code = await A.page.$eval('#lobby-code', (el) => el.textContent ?? '');
  check('lobby: link, 6-letter code and QR code on the host', /lobby=[A-Z0-9]{6}/.test(link) && /^[A-Z0-9]{6}$/.test(code));
  await shot(A, 'lobby');
  const B = await openSide(browser, 'B');
  await B.page.goto(link + '&autoplay=1');
  await A.page.waitForFunction(() => document.querySelector('#screen-lobby')?.classList.contains('paired') || !!document.querySelector('.bf-screen'), null, { timeout: 20000 });

  const t = await A.page.$eval('#lobby-title', (el) => el.textContent ?? '').catch(() => '');
  check('lobby: both see "opponent connected" before READY', t === 'OPPONENT CONNECTED' || (await stateOf(A.page)).draft, t);
  return [A, B];
}

async function fullMatch(browser: Browser, web: string): Promise<void> {
  const [A, B] = await pair(browser, web);
  const sides = [A, B];
  const t0 = Date.now();
  let dropped = false, resumed = false;
  let st = await Promise.all(sides.map((s) => stateOf(s.page)));
  while (Date.now() - t0 < 900e3) {
    st = await Promise.all(sides.map((s) => stateOf(s.page)));
    for (let i = 0; i < 2; i++) {
      const s = sides[i], x = st[i];
      if (x.draft && x.drafts.length === 1) await shot(s, 'draft');
      if (x.draft && x.drafts.length === 5) await shot(s, 'draft-curse');
      if (x.phase === 'fight' && x.round === 1) await shot(s, 'fight');
      if (x.phase === 'fight' && x.round === 5) await shot(s, 'fight-r5');
      if (x.settle && !x.verdict) await shot(s, 'settle');
    }
    // Round 3: drop B's socket mid-fight; the client must reconnect and resume its seat.
    if (!dropped && st[1].phase === 'fight' && st[1].round === 3) {
      dropped = true;
      // B goes offline for 3 s (a phone losing Wi-Fi): the socket drops and reconnect attempts fail until it is back.
      await B.ctx.setOffline(true);
      await B.page.evaluate(() => (window as unknown as { __net: { ws: WebSocket } }).__net.ws.close());
      await sleep(1500);
      await shot(B, 'reconnecting');
      await shot(A, 'opponent-away');
      await sleep(1500);
      await B.ctx.setOffline(false);
    }
    if (dropped && !resumed && st[1].opens >= 2) resumed = true;
    if (st[0].verdict && st[1].verdict) break;
    if (process.env.PVP_DEBUG && Date.now() % 5000 < 300) console.log('state', JSON.stringify(st.map((x) => ({ ...x, overText: x.overText.slice(0, 60) }))));
    await sleep(250);
  }
  await sleep(1500);
  for (const s of sides) await shot(s, 'result');
  st = await Promise.all(sides.map((s) => stateOf(s.page)));
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  for (let i = 0; i < 2; i++) check(`${sides[i].name}: six drafts in order`, JSON.stringify(st[i].drafts) === JSON.stringify(EXPECT_ORDER), st[i].drafts.join(' > '));
  const v = st.map((x) => x.verdict).sort().join(' / ');
  check('full match: verdicts agree on both seats', v === 'YOU LOSE / YOU WIN' || v === 'DRAW / DRAW', `${v} after ${mins} min`);
  check('reconnect in round 3: B resumed its seat and the match went on', dropped && resumed && !!st[1].verdict, `dropped ${dropped}, socket opens ${st[1].opens}, verdict on B: ${st[1].verdict}`);

  for (const s of sides) {
    // Secret League is the only ranking (S6): room matches award no cups and show no cup line.
    const award = await s.page.locator('#league-shift').textContent({ timeout: 3000 });
    check(s.name + ': no cup line after a room match', !/cups/i.test(award ?? ''), award ?? '');
  }

  // Secrets: the only frames that carry a secret slot are the settlement reveals, and they come after the room's `done`.
  for (const [s, o] of [[A, B], [B, A]] as const) {
    const doneAt = s.inFrames.find((f) => f.m.t === 'done')?.t ?? Infinity;
    const secret = (f: Side['inFrames'][number]) => ['mission', 'vulnerability', 'intrigue'].includes(String(f.m.category));
    const received = s.inFrames.filter(f => f.m.t === 'drafted' && secret(f));
    const locked = s.outFrames.filter(f => f.m.t === 'lock' && secret(f));
    const commits = s.outFrames.filter(f => f.m.t === 'commit');
    const kinds = [...new Set(commits.map(f => String(f.m.kind)))].sort().join(',');
    const reveals = s.inFrames.filter(f => f.m.t === 'reveal');
    const sent = s.outFrames.filter(f => f.m.t === 'reveal');
    check(`${s.name} keeps all five D5 secret picks private until settlement with ${o.name}`,
      received.length === 6 && locked.length === 6 && !received.some(f => f.m.hasPicks) && !locked.some(f => f.m.hasSlot) &&
      commits.every(f => f.m.hashOnly) && kinds === 'intrigue,mission,mission2,vulnerability,vulnerability2' &&
      sent.length === 1 && sent[0].t > doneAt && reveals.length === 1 && reveals[0].t > doneAt,
      `secret drafts ${received.length}, locks ${locked.length}, commitments ${commits.length}, reveals ${reveals.length}`);
  }
  for (const s of sides) {
    const errs = [...s.errors, ...(await stateOf(s.page)).errors].filter((e) => !/WebSocket is closed|ERR_CONNECTION|websocket/i.test(e) || !dropped);
    check(`${s.name}: no console errors`, errs.length === 0, errs.slice(0, 3).join(' | '));
  }
  await A.page.click('#league-home');
  await A.page.click('#open-options');
  await A.page.click('#room-league');
  await A.page.waitForSelector('#bf-league .lg-row');
  check('server profiles survive leaving the match', await A.page.locator('#bf-league .lg-row').count() === 2);
  await A.page.click('#bf-league .lg-self');
  await A.page.waitForSelector('#bf-league .lg-profile');
  check('own profile records no cup history', await A.page.locator('.lg-recent .lg-line, .lg-score').count() === 0);
  for (const s of sides) await s.ctx.close();
}

async function forfeitRun(browser: Browser, web: string): Promise<void> {
  const [A, B] = await pair(browser, web);
  const t0 = Date.now();
  let left = false;
  while (Date.now() - t0 < 300e3) {
    const sa = await stateOf(A.page);
    const sb = left ? null : await stateOf(B.page);
    if (!left && sb && sb.round === 2 && sb.phase === 'fight') {
      left = true;
      await B.ctx.close(); // the tab is gone: after the 30 s grace the room forfeits seat B
      await sleep(1500);
      await shot(A, 'opponent-left');
    }
    if (sa.over) break;
    await sleep(300);
  }
  await sleep(1200);
  await shot(A, 'forfeit');
  const sa = await stateOf(A.page);
  check('forfeit: B leaves in round 2, A gets the forfeit screen', left && sa.over && /forfeit/i.test(sa.overText), `${((Date.now() - t0) / 1000).toFixed(0)} s, "${sa.overText.replace(/\s+/g, ' ').slice(0, 120)}"`);
  check('round-two forfeit shows no cup line', !/cups/i.test((await A.page.locator('#league-over').textContent()) ?? ''));
  const errs = [...A.errors, ...sa.errors];
  check('forfeit: A has no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await A.ctx.close();
}

const stack = await startStack();
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { for (const p of stack.procs) p.kill(); process.exit(1); });
// Two pages in one headless browser throttle each other's frames: no background throttling (the devices are separate in real life).
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
try {
  if (!ONLY.length || ONLY.includes('match')) await fullMatch(browser, stack.web);
  if (!ONLY.length || ONLY.includes('forfeit')) await forfeitRun(browser, stack.web);
} catch (e) {
  check('journey ran without an exception', false, String(e));
} finally {
  await browser.close();
  for (const p of stack.procs) p.kill();
}
console.log(failed ? `RESULT: PvP journey FAILED (${failed} check(s))` : 'RESULT: PvP journey passed');
process.exit(failed ? 1 : 0);
