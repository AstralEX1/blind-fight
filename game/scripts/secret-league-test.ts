// Secret League client checks (ARCH §8.4). Static + unit checks, then the real home page in a browser with every
// non-local request blocked (demo mode: no league address). `--shots <dir>` also saves desktop screenshots.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { FACTIONS } from '../src/league/factions';
import { boardHtml, demoSource, earnedHtml, factionHtml, jackpotHtml, marksHtml, playDifficulty, playMode, setPlayMode, type LeagueView, type LocalPoints } from '../src/league/secret-league';
import { attachRated } from '../src/league/rated';

const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : '';
if (shots) await mkdir(shots, { recursive: true });
/** The same module URL the app loads, so the page shares its state. */
const SL_MODULE = '/src/league/secret-league.ts';
let passed = 0;
const ok = (name: string) => { passed++; console.log('ok', name); };

// 1. Labels come only from factions.ts.
const files: string[] = ['index.html'];
for (const dir of ['src/league', 'src/ui', 'src/flow', 'src/scanner']) {
  for (const f of await readdir(dir)) if (/\.(ts|css|html)$/.test(f) && f !== 'factions.ts') files.push(join(dir, f));
}
for (const f of files) {
  const text = await readFile(f, 'utf8');
  for (const { label } of FACTIONS) {
    const hit = text.match(new RegExp(`['"\`>]${label}\\b|\\b${label}['"\`<]`));
    assert.equal(hit, null, `${label} label outside factions.ts: ${f}`);
  }
}
assert.equal(FACTIONS.length, 3);
ok('faction labels only in factions.ts');

// 2. Pure builders: preview before the start, 10 marks, Jackpot numbers.
const src = demoSource();
const view: LeagueView = { live: false, season: await src.season(), days: await src.days(), me: await src.mine(), decrypted: false, jackpot: null, address: null };
const marks = marksHtml(3);
assert.equal(marks.match(/<i/g)?.length, 10);
assert.equal(marks.match(/class="used"/g)?.length, 3);
const board = boardHtml(view);
assert.match(board, /PREVIEW · sample data/);
assert.match(board, /Season 1</);
assert.equal(board.match(/class="sl-marks"/g)?.length, 1);
assert.match(board, /sealed/);
const pick = factionHtml(view, null);
assert.match(pick, /Season 1</);
assert.match(pick, /id="sl-lock" class="sl-cta" disabled/);
assert.equal(pick.match(/class="sl-faction"[^>]* disabled/g)?.length, 3);
assert.match(pick, /Locked for today · encrypted/);
const jackpot = jackpotHtml(view);
for (const s of ['1,250', '1,000', '600 · 300 · 100', '250', 'Season 1']) assert.ok(jackpot.includes(s), s);
assert.equal(pick.match(/class="sl-crest"/g)?.length, 3, 'one crest per faction card');
assert.equal(pick.match(/class="sl-yday"/g)?.length, 3, "yesterday's total on each card");
assert.equal(board.match(/class="sl-open sl-win/g)?.length, 2, 'one winner per revealed day');
// Ask 59 (2026-12-15): the day crown marks the LOWEST positive faction total (the underdog), never the highest.
const crowned = (html: string) => [...html.matchAll(/class="sl-open sl-win[^"]*" data-bf-tip="(\w+) · Day (\d) · (\d+) points[^"]*· day winner/g)]
  .map(m => `${m[1]} D${m[2]} ${m[3]}`);
assert.deepEqual(crowned(board), ['Tide D1 54', 'Volt D2 47'], 'crown on the fewest points of each day');
const edgeDays: LeagueView['days'] = [{ day: 0, published: true, pts: [0, 30, 50], counts: [0, 2, 3] }, { day: 1, published: true, pts: [40, 40, 90], counts: [2, 2, 5] }];
assert.deepEqual(crowned(boardHtml({ ...view, days: edgeDays })), ['Tide D1 30'], 'zero totals sit out; a tie for lowest has no crown');
assert.match(pick, /class="sl-yday" data-bf-tip="Yesterday: 47 points[^"]*"><svg class="sl-crown"/, "yesterday's crown on the fewest-points card");
assert.equal(pick.match(/class="sl-crown"/g)?.length, 1, 'one crown on the faction cards');
assert.doesNotMatch(board, /TODAY|sl-col-today/);
assert.doesNotMatch(boardHtml({ ...view, live: true, season: { ...view.season, day: 0 } }), /TODAY|sl-col-today/);
assert.equal(board.match(/class="sl-chipcard/g)?.length, 4, 'three faction chips + overall');
assert.doesNotMatch(board, /is-open/, 'chips start sealed');
assert.match(boardHtml({ ...view, decrypted: true }), /sl-chipcard is-open/);
const live: LeagueView = { ...view, live: true, season: { ...view.season, started: true, active: true, day: 2, seasonStart: 1000 } };
assert.doesNotMatch(factionHtml(live, 1), /disabled/);
assert.match(factionHtml(live, 1), /data-faction="1" aria-pressed="true"/);
assert.doesNotMatch(boardHtml(live), /PREVIEW/);
assert.match(boardHtml(live), /class="sl-today" aria-current="date"/);
ok('preview, marks, board, faction sheet, jackpot');

// 2b. Owner rules 2026-12-14: points-based jackpot copy, honest count wording, own points before the reveal.
for (const s of ['Lowest positive season total. Top eligible player wins 600.', 'Second-lowest positive total. Top eligible player wins 300.',
  'Third-lowest positive total. Top eligible player wins 100.', 'lowest points first', 'Player counts are info only']) assert.ok(jackpot.includes(s), s);
const allCopy = [jackpot, board, pick, boardHtml(live), factionHtml(live, 1)].join('\n');
assert.doesNotMatch(allCopy, /fewest players|smallest faction|largest faction/i, 'no player-count prize copy');
assert.match(board, /players who picked this side that day/, 'cell tooltips say what a count is');
assert.match(pick, /players who picked this side that day/, 'yesterday tooltips say what a count is');
for (const html of [board, pick]) {
  assert.match(html, /A day with a single player reveals that player&#39;s side/);
  assert.match(html, /At season close player points become public, daily picks do not/);
}
const local: LocalPoints[] = [
  { match: '41', season: 0, day: 2, faction: 0, pts: 23, state: 'sealed' },
  { match: '42', season: 0, day: 2, faction: 0, pts: 9, state: 'credited' },
  { match: '43', season: 0, day: 2, faction: 2, pts: 11, state: 'skipped' }];
const pendingBoard = boardHtml({ ...view, local });
assert.equal(pendingBoard.match(/sl-chipcard is-open is-local/g)?.length, 2, 'Ember + Overall show tracked points, Tide/Volt stay sealed');
assert.match(pendingBoard, /<b>32<\/b>/, 'Ember = 23 + 9');
assert.match(pendingBoard, /class="sl-pending"/);
assert.match(pendingBoard, /Sealed: counts in the public daily total after the day is revealed/);
assert.match(pendingBoard, /Not counted: match #43 \(\+11\)/, 'skipped credit warns on its faction chip');
assert.equal(pendingBoard.match(/class="sl-warn"/g)?.length, 2, 'warning on Volt and on Overall');
const openBoard = boardHtml({ ...view, local, decrypted: true });
assert.doesNotMatch(openBoard, /is-local|sl-pending/, 'decrypted chips show the chain value');
assert.match(openBoard, /\+23 still waiting for the league credit/);
const earned = earnedHtml(local[0]);
assert.match(earned, /<b>\+23<\/b><span>to Ember<\/span>/);
assert.match(earned, /<small>sealed<\/small>/);
assert.match(earned, /Sealed: counts in the public daily total after the day is revealed/);
assert.match(earnedHtml(local[2]), /not counted/);
assert.match(earnedHtml(local[2]), /Match #43: the league skipped this credit/);
ok('points-based jackpot copy, count wording, pending own points');

// 3. Rated mode uses the Medium bot preset; attachRated is inert outside rated chain matches.
setPlayMode('rated');
assert.equal(playMode(), 'rated');
assert.equal(playDifficulty(), 'normal');
const calls: string[] = [];
const fakeLedger = { kind: 'simulated', on: () => { calls.push('on'); return () => {}; } } as never;
attachRated(fakeLedger)();
assert.deepEqual(calls, []);
setPlayMode('unranked');
attachRated({ kind: 'chain', on: () => { calls.push('on'); return () => {}; } } as never)();
assert.deepEqual(calls, []);
ok("rated mode passes 'normal'");

// 4. Scanner History stays on D5.
const network = await readFile('src/scanner/network.ts', 'utf8');
assert.match(network, /export const address = __D5_DEPLOYMENT__\.address;/);
assert.doesNotMatch(network, /config\?\.address/);
ok('Scanner pinned to D5');

// 5. Browser: the real home page.
const vite = await createServer({
  envDir: false, cacheDir: 'test-artifacts/secret-league/vite', logLevel: 'error',
  define: { 'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify('0x' + '1'.repeat(40)) },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
await vite.listen();
const origin = vite.resolvedUrls!.local[0];
const browser = await chromium.launch();
const issues: string[] = [];
async function open(width: number, height: number, path = '?nolf'): Promise<Page> {
  const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  p.on('pageerror', e => issues.push('pageerror ' + e.message));
  await p.routeWebSocket('**', ws => { if (new URL(ws.url()).host === new URL(origin).host) ws.connectToServer(); else void ws.close(); });
  await p.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
  await p.goto(origin + path);
  await p.locator('#btn-play').waitFor({ timeout: 60000 });
  await p.evaluate(() => document.fonts.ready);
  return p;
}
const layout = (p: Page) => p.evaluate(() => {
  const root = document.querySelector('.home-sheet[open]') ?? document.querySelector('#screen-start')!;
  const bad: string[] = [];
  if (root.scrollWidth > root.clientWidth + 2) bad.push('horizontal scroll');
  for (const el of root.querySelectorAll<HTMLElement>('button,a,[data-entry],.sl-board td')) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight + 1 || r.right > innerWidth + 1) { bad.push('off-screen ' + (el.id || el.className)); continue; }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(el.contains(hit) || hit.contains(el))) bad.push('covered ' + (el.id || el.className || el.tagName) + (hit ? ' by ' + (hit.id || hit.className || hit.tagName) : ''));
    if (el.scrollWidth > el.clientWidth + 2 && el.tagName !== 'TD') bad.push('clipped ' + (el.id || el.className));
  }
  return bad;
});
try {
  for (const [w, h] of [[1440, 900], [1280, 720]]) {
    const p = await open(w, h);
    const entries = await p.locator('#screen-start [data-entry]:visible').evaluateAll(els => els.map(e => [e.id, e.textContent!.trim()]));
    assert.deepEqual(entries, [['choose-mode', 'PLAY VS FRIENDS'], ['open-practice', 'PRACTICE'], ['btn-play', 'PLAY']]);
    assert.ok(await p.locator('#btn-jackpot').isVisible());
    assert.ok(await p.locator('#btn-board').isVisible());
    assert.equal(await p.locator('#btn-friend:visible, #choose-ranked:visible, #lobby-code-in:visible, [aria-controls="home-modes"]').count(), 0);
    assert.equal(await p.locator('#open-practice').getAttribute('href'), '?practice=1&lat=0');
    assert.equal(await p.locator('#open-scanner').getAttribute('href'), '?scanner');
    assert.equal(await p.locator('#solo-terms').innerText(), 'Medium bot · Season 1');
    const home = await layout(p);
    assert.deepEqual(home, [], `home ${w}: ${home}`);
    if (shots) await p.screenshot({ path: `${shots}/home-${w}x${h}.png` });
    for (const [trigger, id] of [['#btn-board', 'home-board'], ['#btn-jackpot', 'home-jackpot']]) {
      await p.locator(trigger).click();
      await p.locator(`#${id}[open]`).waitFor();
      assert.match(await p.locator(`#${id}`).innerText(), /PREVIEW · sample data/);
      if (id === 'home-board') {
        assert.equal(await p.locator('#home-board .sl-marks i').count(), 10);
        assert.equal(await p.locator('#home-board .sl-board tbody tr').count(), 3);
        assert.equal(await p.locator('#home-board .sl-board tbody td').count(), 21);
      }
      const bad = await layout(p);
      assert.deepEqual(bad, [], `${id} ${w}: ${bad}`);
      if (shots) await p.screenshot({ path: `${shots}/${id.replace('home-', '')}-${w}x${h}.png` });
      await p.locator(`#${id} [data-dismiss]`).click();
      await p.locator(`#${id}`).waitFor({ state: 'hidden' });
    }
    // The faction sheet before the start: preview, disabled CTA.
    await p.evaluate(() => (document.getElementById('home-faction') as HTMLDialogElement).showModal());
    assert.match(await p.locator('#home-faction').innerText(), /Season 1/);
    assert.ok(await p.locator('#sl-lock').isDisabled());
    assert.equal(await p.locator('#home-faction .sl-faction:disabled').count(), 3);
    const sheet = await layout(p);
    assert.deepEqual(sheet, [], `faction ${w}: ${sheet}`);
    if (shots) await p.screenshot({ path: `${shots}/faction-${w}x${h}.png` });
    // Details live in tooltips (hover / focus / tap).
    await p.locator('#home-faction .sl-note').hover();
    await p.locator('#bf-paper-tip').waitFor();
    assert.match(await p.locator('#bf-paper-tip').innerText(), /encrypted/);
    if (shots) await p.screenshot({ path: `${shots}/faction-tip-${w}x${h}.png` });
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !(document.getElementById('home-faction') as HTMLDialogElement).open);
    // Live states rendered with the same builders: a selected faction (CTA enabled) and the board on Day 3.
    await p.evaluate(async url => {
      const m = await import(url) as typeof import('../src/league/secret-league');
      const v = m.currentView()!;
      const live = { ...v, live: true, season: { ...v.season, started: true, active: true, day: 2, seasonStart: 1000 } };
      document.getElementById('home-faction')!.innerHTML = m.factionHtml(live, 1);
      (document.getElementById('home-faction') as HTMLDialogElement).showModal();
      document.querySelector<HTMLElement>('#home-faction .sl-faction[aria-pressed=true]')!.focus();
    }, SL_MODULE);
    assert.ok(await p.locator('#sl-lock').isEnabled());
    assert.equal(await p.locator('#home-faction .sl-faction[aria-pressed=true]').count(), 1);
    await p.mouse.move(2, 2);
    if (shots) await p.screenshot({ path: `${shots}/faction-picked-${w}x${h}.png` });
    const picked = await layout(p);
    assert.deepEqual(picked, [], `faction picked ${w}: ${picked}`);
    await p.locator('#home-faction [data-dismiss]').click();
    await p.locator('#home-faction').waitFor({ state: 'hidden' });
    // Reveal mine flips the sealed chips (demo decrypt is local).
    await p.locator('#btn-board').click();
    await p.locator('#home-board[open]').waitFor();
    assert.equal(await p.locator('#home-board .sl-chipcard.is-open').count(), 0);
    await p.locator('#sl-decrypt').click();
    await p.locator('#home-board .sl-chipcard.is-open').first().waitFor();
    assert.equal(await p.locator('#home-board .sl-chipcard.is-open').count(), 4);
    assert.equal(await p.locator('#sl-decrypt').count(), 0);
    if (shots) await p.screenshot({ path: `${shots}/board-revealed-${w}x${h}.png` });
    await p.locator('#home-board [data-dismiss]').click();
    await p.locator('#home-board').waitFor({ state: 'hidden' });
    // Re-render so the faction sheet is the demo one again.
    await p.evaluate(async url => { await (await import(url) as typeof import('../src/league/secret-league')).refresh(); }, SL_MODULE);
    // PLAY with no season: an unranked Medium-bot match and a short note.
    await p.locator('#btn-play').click();
    await p.waitForFunction(() => document.getElementById('screen-start')!.hidden);
    assert.equal(await p.locator('#sl-toast').textContent(), 'League offline · unranked match');
    assert.equal(await p.evaluate(() => (window as unknown as { __arena: { ui: { difficulty(): string } } }).__arena.ui.difficulty()), 'normal');
    await p.close();
  }
  ok('home has three entries; sheets render without overlap at 1440x900 and 1280x720');

  // Practice keeps its own difficulty and no league entries.
  const p = await open(1440, 900, '?practice=1&lat=0&nolf');
  assert.equal(await p.locator('#screen-start [data-entry]:visible').count(), 1);
  assert.equal(await p.locator('#difficulty input:visible').count(), 3);
  assert.ok(await p.locator('#btn-board').isHidden());
  await p.getByRole('radio', { name: 'Hard' }).check();
  assert.equal(await p.evaluate(() => (window as unknown as { __arena: { ui: { difficulty(): string } } }).__arena.ui.difficulty()), 'hard');
  await p.close();
  ok('practice keeps difficulty');

  // The title model already exists when PLAY selects rated. Hold registration open through the first report.
  {
    const p = await open(1440, 900);
    await p.evaluate('window.__name = f => f');
    const order = await p.evaluate(async url => {
      const sl = await import(url) as typeof import('../src/league/secret-league');
      const ratedModule = '/src/league/rated.ts', modelModule = '/src/flow/model.ts';
      const { rememberPick } = await import(ratedModule);
      const { FlowModel } = await import(modelModule);
      const events: string[] = [];
      sl.setPlayMode('unranked');
      const model = new FlowModel('');
      const ledger = model.ledger;
      if (ledger.kind !== 'chain') throw Error('Expected a chain title model');
      let release!: () => void;
      const gate = new Promise<void>(r => { release = r; });
      const source = sl.currentSource()!;
      source.live = true;
      source.pickFaction = async f => { events.push('pick:' + f); return 'picked'; };
      source.startRated = async id => { events.push('start:' + id); await gate; events.push('registered'); return 'ok'; };
      rememberPick(sl.currentView()!.season.day, 1);
      let emit!: (name: string, payload: unknown) => void;
      ledger.opts.client = async () => ({
        address: '0x' + '1'.repeat(40), onAny: (cb: typeof emit) => { emit = cb; return () => {}; }, prewarm() {},
        createMatch() { emit('match.created', { matchId: '81' }); },
        submitReport(round: number) { events.push('report:' + round); },
      });
      sl.setPlayMode('rated');
      model.activate();
      const report = ledger.reportFight(1, [], 0);
      await new Promise(r => setTimeout(r, 0));
      events.push('release');
      release();
      await report;
      model.dispose();
      return events;
    }, SL_MODULE);
    assert.deepEqual(order, ['pick:1', 'start:81', 'release', 'registered', 'report:1']);
    await p.close();
    ok('cold first PLAY registers before report 1');
  }

  // A rated match: own points show on the results screen at once (sealed), then the board's Yours chips show them as
  // pending; a later skipped credit turns into a warning on that match. Fake ledger + fake live source, no network.
  {
    const p = await open(1440, 900);
    await p.evaluate('window.__name = f => f'); // tsx/esbuild keepNames helper used inside the evaluated function
    await p.evaluate(async ([slUrl, ratedUrl]) => {
      const sl = await import(slUrl) as typeof import('../src/league/secret-league');
      const rated = await import(ratedUrl) as typeof import('../src/league/rated');
      localStorage.clear();
      rated.rememberPick(sl.currentView()!.season.day, 0);
      sl.setPlayMode('rated');
      const w = window as unknown as { __credit: string; __emit: (e: unknown) => void };
      w.__credit = 'pending';
      const listeners: ((e: unknown) => void)[] = [];
      w.__emit = e => listeners.forEach(fn => fn(e));
      // Same structure as the real results screen (view.ts `bf-settle`): the line lands after #bf-verdict.
      const s = document.createElement('section');
      s.className = 'bf-screen bf-settle done';
      s.innerHTML = '<div class="bf-settle-in"><h2 id="bf-settle-title">You win!</h2><p class="bf-sub"><span id="bf-score-summary">4–2 rounds</span></p><div class="bf-verdict" id="bf-verdict" role="status">Score verified on chain</div></div>';
      (document.querySelector('.bf-screen')?.parentElement ?? document.body).append(s);
      document.getElementById('screen-start')!.hidden = true;
      const src = { live: true, pickFaction: async () => '0x1', startRated: async () => '0x2', creditOf: async () => w.__credit } as never;
      rated.attachRated({ kind: 'chain', waitForRegistration() {}, on: (fn: (e: unknown) => void) => { listeners.push(fn); return () => {}; } } as never, () => src);
      w.__emit({ t: 'chain.match', id: '77' });
      w.__emit({ t: 'settled', winner: 0 });
      w.__emit({ t: 'breakdown.ready', lines: { total: [23, 14], roundPts: [12, 6], vuln: [0, 0], mission: [6, 4], bonus: [5, 4], hitsOn: [0, 0] } });
    }, [SL_MODULE, '/src/league/rated.ts']);
    await p.locator('#sl-earned').waitFor();
    assert.equal(await p.locator('#sl-earned').textContent(), '+23to Embersealed');
    assert.equal(await p.locator('#sl-toast').textContent(), '+23 to Ember · sealed');
    await p.locator('#sl-earned').hover();
    await p.locator('#bf-paper-tip').waitFor();
    assert.match(await p.locator('#bf-paper-tip').innerText(), /counts in the public daily total after the day is revealed/);
    if (shots) await p.screenshot({ path: `${shots}/results-earned-1440x900.png` });
    // Board: Yours chips show the tracked points with the pending cue (not decrypted).
    await p.mouse.move(2, 2);
    await p.evaluate(async url => {
      const sl = await import(url) as typeof import('../src/league/secret-league');
      document.getElementById('screen-start')!.hidden = false;
      document.querySelector('.bf-settle')?.setAttribute('hidden', '');
      await sl.refresh();
      sl.openSheet('home-board');
    }, SL_MODULE);
    await p.locator('#home-board[open]').waitFor();
    assert.equal(await p.locator('#home-board .sl-chipcard.is-local').count(), 2);
    assert.equal(await p.locator('#home-board .sl-chipcard.is-local b').first().innerText(), '23');
    // openSheet() focuses the first control, whose focus tooltip would cover cells; check the layout without it.
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await p.locator('#bf-paper-tip').waitFor({ state: 'detached' });
    const pendingLayout = await layout(p);
    assert.deepEqual(pendingLayout, [], `board pending: ${pendingLayout}`);
    await p.locator('#home-board .sl-chipcard.is-local').first().hover();
    await p.locator('#bf-paper-tip').waitFor();
    assert.match(await p.locator('#bf-paper-tip').innerText(), /Tracked in this browser/);
    if (shots) await p.screenshot({ path: `${shots}/board-pending-1440x900.png` });
    // The chain later reports the credit as skipped: a warning on that match (results line and board chip).
    await p.evaluate(() => { (window as unknown as { __credit: string }).__credit = 'skipped'; document.querySelector('.bf-settle')?.removeAttribute('hidden'); });
    await p.locator('#sl-earned.is-warn').waitFor({ timeout: 15000 });
    assert.match(await p.locator('#sl-earned').getAttribute('data-bf-tip') ?? '', /Match #77: the league skipped this credit/);
    await p.evaluate(async url => {
      const sl = await import(url) as typeof import('../src/league/secret-league');
      (document.getElementById('home-board') as HTMLDialogElement).close();
      await sl.refresh();
    }, SL_MODULE);
    await p.locator('#sl-earned').hover();
    await p.locator('#bf-paper-tip').waitFor();
    if (shots) await p.screenshot({ path: `${shots}/results-skipped-1440x900.png` });
    await p.mouse.move(2, 2);
    await p.evaluate(async url => {
      const sl = await import(url) as typeof import('../src/league/secret-league');
      document.querySelector('.bf-settle')?.setAttribute('hidden', '');
      sl.openSheet('home-board');
    }, SL_MODULE);
    await p.locator('#home-board[open]').waitFor();
    assert.equal(await p.locator('#home-board .sl-chipcard.is-warn').count(), 2);
    await p.locator('#home-board .sl-chipcard.is-warn').first().hover();
    await p.locator('#bf-paper-tip').waitFor();
    assert.match(await p.locator('#bf-paper-tip').innerText(), /Not counted: match #77/);
    if (shots) await p.screenshot({ path: `${shots}/board-skipped-1440x900.png` });
    await p.close();
    ok('rated match shows own points at once; board pending chips; skipped credit warns');
  }
  // Jackpot tooltip copy in the browser.
  {
    const p = await open(1440, 900);
    await p.locator('#btn-jackpot').click();
    await p.locator('#home-jackpot[open]').waitFor();
    await p.locator('#home-jackpot .sl-p1').hover();
    await p.locator('#bf-paper-tip').waitFor();
    assert.equal(await p.locator('#bf-paper-tip').innerText(), 'Lowest positive season total. Top eligible player wins 600.');
    if (shots) await p.screenshot({ path: `${shots}/jackpot-tip-1440x900.png` });
    await p.close();
    ok('jackpot tooltip: points, not player counts');
  }
  assert.deepEqual(issues, []);
} finally {
  await browser.close();
  await vite.close();
}
console.log(`secret-league-test: ${passed} passed`);
