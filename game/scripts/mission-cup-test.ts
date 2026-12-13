// Run in game/ with npx tsx scripts/mission-cup-test.ts. All browser requests are fulfilled locally.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { padHex, toFunctionSelector, toHex, zeroHash, type Hex } from 'viem';
import { sepolia as home } from '@zama-fhe/sdk/chains';
import { missionClanId } from '../src/chain/sdk/mission-cup';

const sdk = readFileSync('src/chain/sdk/mission-cup.ts', 'utf8').replace(/^\/\/ D5 source:.*\n/, '');
assert.equal(sdk, readFileSync('../contracts/client/mission-cup.ts', 'utf8'), 'D5 Mission Cup mirror drift');
const season = '2026-12';
const game = '0x' + '1'.repeat(40);
const cup = '0x' + '2'.repeat(40);
const now = 1797000000;
const manifest = {
  VITE_BLINDFIGHT_ADDRESS: game, VITE_MISSION_CUP: cup, VITE_MISSION_SEASON: season,
  VITE_MISSION_CLANS: '5,9', VITE_SEPOLIA_RPC: 'https://fixture.invalid/rpc',
};
async function bundled(values: Record<string, string>) {
  const result = await build({
    entryPoints: ['src/league/mission-cup.ts'], bundle: true, write: false, minify: true,
    format: 'iife', globalName: 'Mission', target: 'es2022', define: { 'import.meta.env': JSON.stringify(values) },
  });
  return result.outputFiles[0].text;
}
const [offline, online] = await Promise.all([bundled({}), bundled(manifest)]);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 660 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  let state: 'open' | 'won' | 'draw' | 'closed' | 'invalid' = 'open';
  let reads = 0;
  const word = (v: number | Hex) => padHex(typeof v === 'number' ? toHex(v) : v, { size: 32 });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'https://fixture.invalid') { errors.push('external request'); return route.abort(); }
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html', body: '<main id="bf-league" style="width:320px"><section><span>Other event</span></section></main>',
    });
    if (url.pathname !== '/rpc') { errors.push('unexpected route'); return route.abort(); }
    reads++;
    const { id, method, params } = request.postDataJSON();
    let result: unknown;
    if (method === 'eth_chainId') result = toHex(11155111);
    else if (method === 'eth_getBlockByNumber') result = { timestamp: toHex(now), number: '0x20', transactions: [] };
    else if (method === 'eth_call' && params[0].to.toLowerCase() === cup) {
      const data = params[0].data;
      switch (data.slice(0, 10)) {
        case toFunctionSelector('GAME()'): result = word(game as Hex); break;
        case toFunctionSelector('ENDS_AT()'): result = word(now + (state === 'open' ? 3000 : -1)); break;
        case toFunctionSelector('CLAN_COUNT()'): result = word(2); break;
        case toFunctionSelector('clanId(uint8)'):
          result = missionClanId(season, state === 'invalid' ? 8 : data.endsWith('1') ? 5 : 9); break;
        case toFunctionSelector('clanOf(address)'): result = word(2); break;
        case toFunctionSelector('contributed(uint256,address)'): result = word(0); break;
        case toFunctionSelector('entryFor(uint256,address)'): result = word(home.aclContractAddress as Hex) + word(7).slice(2); break;
        case toFunctionSelector('settled()'): result = word(Number(state === 'won' || state === 'draw')); break;
        case toFunctionSelector('champion()'): result = state === 'draw' ? zeroHash : missionClanId(season, 9); break;
        default: errors.push('unexpected contract call'); return route.abort();
      }
    } else { errors.push('unexpected RPC method'); return route.abort(); }
    return route.fulfill({ json: { jsonrpc: '2.0', id, result } });
  });
  await page.addInitScript('window.__name = f => f');
  await page.goto('https://fixture.invalid/?cup=' + cup + '&season=' + season);
  await page.addStyleTag({ content: readFileSync('src/league/panel.css','utf8') });
  await page.addScriptTag({ content: offline });
  async function render(text: string) {
    await page.evaluate(`Mission.mountMissionCup(document.querySelector('section'), {
      season: '2026-12', clans: [{id:9, name:'Strikers <I>'}]
    })`);
    await page.locator('article h4').filter({ hasText: text }).waitFor({ timeout: 6000 });
    assert.equal(await page.locator('article').count(), 1);
    assert.equal(await page.locator('section > span').textContent(), 'Other event');
    assert.equal(await page.locator('article').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'phone overflow');
  }
  await render('Event unavailable');
  assert.equal(reads, 0, 'an unconfigured event must do no network work');
  assert.equal(await page.locator('button').count(), 0);
  await page.addScriptTag({ content: online });
  await render('Open until');
  await page.getByRole('textbox').fill('0');
  await page.getByRole('button', {name: 'Check wallet'}).click();
  await page.getByText('Enter a valid D5 match number.').waitFor();
  await page.getByRole('textbox').fill('1');
  await page.getByRole('button', {name: 'Check wallet'}).click();
  await page.getByText('Open this page in the wallet browser used for the match.').waitFor();
  // A disclosed sealed-room match uses its own game session. No external wallet, no transaction on check.
  await page.evaluate(({game,cup}) => {
    const w = window as any;
    const target = document.createElement('aside');
    document.body.append(target);
    const match = { id:'57', contract:game, burner:'0x'+'4'.repeat(40) };
    w.submissions = 0;
    const submit = async (address:string, season:string, clan:number) => {
      if (address !== cup || season !== '2026-12' || clan !== 9) throw Error('Unexpected Cup request');
      ++w.submissions;
    };
    w.Mission.offerDuelEntry(target,{...match,contract:cup},submit);
    if (target.childNodes.length) throw Error('Wrong contract accepted');
    w.Mission.offerDuelEntry(target,match,submit);
    w.Mission.offerDuelEntry(target,match,submit);
  }, {game,cup});
  const entry = page.locator('[data-duel-entry]');
  assert.equal(await entry.count(),1);
  await entry.getByRole('button',{name:'Mission Cup'}).click();
  await entry.getByText(/two Sepolia transactions/).waitFor();
  assert.equal(await page.evaluate(() => (window as any).submissions),0);
  await entry.getByRole('button',{name:'Confirm entry'}).click();
  await entry.getByText('Entered · Clan #9').waitFor();
  assert.equal(await page.evaluate(() => (window as any).submissions),1);
  state = 'closed'; await render('Awaiting verified result');
  assert.equal(await page.locator('button').count(), 0);
  state = 'won'; await render('Champion · Strikers <I>');
  assert.equal(await page.locator('h4 i').count(), 0);
  state = 'draw'; await render('Draw');
  state = 'invalid'; await render('Could not verify');
  assert.equal(await page.locator('button').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS Mission Cup · mirror parity, no config, eligibility form, close, champion, draw, invalid roster, mobile');
} finally { await browser.close(); }
