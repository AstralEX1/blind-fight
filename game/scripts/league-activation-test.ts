// Local RPC fixtures and a disposable, real LeagueConnection. Never connect to Sepolia or the room service.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { decodeFunctionData, toHex } from 'viem';
import { SECRET_LEAGUE_ABI as abi } from '../src/chain/sdk/league-abi';
import { League } from '../../server/src/league';
import { LeagueConnection } from '../../server/src/league-connection';

const rpc = 'https://rpc.invalid', socket = 'ws://league.invalid/ws';
const vite = await createServer({ envDir: false, cacheDir: 'test-artifacts/league-activation/vite', logLevel: 'error',
  define: { 'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify('0x' + '1'.repeat(40)),
    'import.meta.env.VITE_SECRET_LEAGUE_ADDRESS': JSON.stringify('0x' + '2'.repeat(40)),
    'import.meta.env.VITE_MP_URL': JSON.stringify(socket), 'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc) },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await vite.listen();
const origin = vite.resolvedUrls!.local[0];
const league = new League(':memory:');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [], reads: number[] = [];
  let active = false, actions = 0, balance = 0, linked = '';
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**', ws => {
    if (new URL(ws.url()).host === new URL(origin).host) return ws.connectToServer(); // Vite dev client
    if (ws.url() !== socket) { errors.push('unexpected socket: ' + new URL(ws.url()).host); return ws.close(); }
    const connection = new LeagueConnection(league, msg => {
      if (msg.t === 'league-error') errors.push(msg.message);
      if (msg.t === 'league' && msg.board.wallet) { balance = msg.board.gems!; linked = msg.board.wallet; }
      ws.send(JSON.stringify(msg));
    });
    ws.onMessage(raw => {
      const msg = JSON.parse(String(raw));
      if (msg.t === 'league' && msg.action.op === 'wallet') actions++;
      connection.handle(msg);
    });
  });
  await page.route('**/*', r => {
    const req = r.request();
    if (req.method() === 'GET' && req.url().startsWith(origin)) return r.continue();
    if (new URL(req.url()).origin !== rpc) { errors.push('unexpected network request'); return r.abort(); }
    const { id, method, params } = req.postDataJSON();
    const reply = (body: object) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { jsonrpc: '2.0', id, ...body } });
    const now = Math.floor(Date.now() / 1000);
    if (method === 'eth_getBlockByNumber') return reply({ result: { number: '0x1', timestamp: toHex(now) } });
    if (method !== 'eth_call') { errors.push(method); return r.abort(); }
    const { functionName } = decodeFunctionData({ abi, data: params[0].data });
    if (functionName === 'seasonStart') {
      reads.push(Date.now());
      if (reads.length < 3) return reply({ error: { code: 3, message: 'fixture: temporary outage' } });
    }
    const result: Record<string, string> = { seasonStart: toHex(active ? now - 60 : 0, { size: 32 }), DAY: toHex(86400, { size: 32 }),
      GRACE: toHex(1800, { size: 32 }), dayResult: '0x' + '0'.repeat(7 * 64), myHandles: '0x' + '0'.repeat(6 * 64) };
    if (!result[functionName]) errors.push(functionName);
    return reply({ result: result[functionName] });
  });
  await page.goto(origin + '?nolf&mp=ws://other.invalid/ws');
  await page.locator('#btn-play').waitFor();
  await page.locator('#btn-board small').filter({ hasText: 'Soon' }).waitFor({ timeout: 15000 });
  assert(reads[1] - reads[0] >= 900 && reads[2] - reads[1] >= 1900, 'retry without exponential backoff');
  assert.equal(await page.locator('.sl-today').count(), 0);
  // A foreground tab can hit PLAY between the season start and the next scheduled poll.
  active = true;
  await page.evaluate(async mod => {
    const sl = await import(mod);
    await sl.beginPlay(() => { throw Error('First PLAY bypassed faction selection'); });
  }, '/src/league/secret-league.ts');
  await page.locator('#home-faction[open]').waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.locator('#rated-starts').waitFor({ timeout: 5000 });
  const previous = reads.length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  for (let i = 0; i < 30 && reads.length === previous; i++) await page.waitForTimeout(100);
  assert(reads.length > previous, 'visibility must trigger a fresh season read');
  assert.equal(await page.locator('.sl-today').count(), 1);
  assert.equal(actions, 0);
  await page.click('#btn-jackpot');
  await page.keyboard.press('Escape');
  const address = await page.evaluate(async mod => {
    const burner = (await import(mod)).loadBurner();
    if (!burner.created) throw Error('Opening the jackpot created a wallet');
    return burner.account.address;
  }, '/src/chain/sdk/burner.ts');
  assert.equal(actions, 0, 'opening with no burner must not create a wallet');
  league.gems.award('fixture', { awards: [{ address, amount: 250, reason: 'overall', faction: null }] });
  await page.click('#btn-jackpot');
  for (let i = 0; i < 50 && !linked; i++) await page.waitForTimeout(100);
  assert.equal(linked, address.toLowerCase(), errors.join('\n'));
  assert.equal(balance, 250);
  await page.keyboard.press('Escape');
  await page.click('#btn-jackpot');
  await page.waitForTimeout(300);
  assert.equal(actions, 1);
  // After a reload the same profile also links on chain.match, with no extra Gems for the same award.
  await page.reload();
  await page.locator('#rated-starts').waitFor();
  await page.evaluate('window.__name = f => f');
  await page.evaluate(async ([slPath, ratedPath, burner]) => {
    const sl = await import(slPath), rated = await import(ratedPath);
    const src = sl.currentSource();
    src.pickFaction = async () => 'fixture';
    src.startRated = async () => 'fixture';
    sl.setPlayMode('rated');
    rated.rememberPick(sl.currentView().season.day, 0);
    const handlers = new EventTarget();
    let registered: Promise<boolean> | undefined;
    rated.attachRated({ kind: 'chain', waitForRegistration(p: Promise<boolean>) { registered = p; },
      on(cb: (event: unknown) => void) { handlers.addEventListener('match', () => cb({ t: 'chain.match', id: '11', burner })); } });
    handlers.dispatchEvent(new Event('match'));
    if (!await registered) throw Error('Missing rated start');
  }, ['/src/league/secret-league.ts', '/src/league/rated.ts', address]);
  for (let i = 0; i < 50 && actions < 2; i++) await page.waitForTimeout(100);
  assert.equal(actions, 2);
  assert.equal(balance, 250);
  assert.deepEqual(errors, []);
  console.log('PASS retry with backoff, stale tab activation, jackpot and rated links verified by LeagueConnection, 250 fixture Gems claimed once');
} finally { await browser.close(); await vite.close(); league.close(); }
