// Validate the public verifier with ABI-encoded responses, never accessing a wallet or a live chain.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { encodeEventTopics, encodeAbiParameters, encodeFunctionResult, toFunctionSelector, toHex, zeroAddress, zeroHash, type Abi } from 'viem';
import abi from '../src/chain/BlindFight.abi.json';
const v6 = '0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416';
const historical = JSON.parse(await readFile('../contracts/docs/d5-match.json', 'utf8'));
assert.equal(historical.chainId, 11155111);
assert.equal(historical.matchId, 1);
let contract = v6, matchId = 7, hash = '0x' + '2'.repeat(64);
const player = ('0x' + '3'.repeat(40)) as `0x${string}`;
const rival = ('0x' + '4'.repeat(40)) as `0x${string}`;
const rpc = 'https://rpc.invalid';
const app = await createServer({
  envDir: false, cacheDir: 'test-artifacts/proof/vite', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  define: {
    'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify(contract),
    'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc),
  },
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await app.listen();
  const base = app.resolvedUrls!.local[0];
  const link = base + '?receipt=7&contract=' + contract;
  const full = link + '&tx=' + hash;
  const output = 'test-artifacts/proof';
  await mkdir(output, { recursive: true });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  let calls = 0;
  let mode = 'player';
  await page.route('**/*', async r => {
    const req = r.request(), url = new URL(req.url());
    if (url.href.startsWith(base)) {
      if (/\/src\/(main|scenes|chain\/sdk)|phaser|encrypt\.worker/.test(url.pathname)) errors.push('unexpected game/SDK load');
      return r.continue();
    }
    // The page falls back to these public archive RPCs; treat them as unreachable so the stub stays the only answer.
    if (['https://sepolia.gateway.tenderly.co', 'https://sepolia.drpc.org', 'https://ethereum-sepolia-rpc.publicnode.com'].includes(url.origin)) return r.abort();
    if (url.origin !== rpc) { errors.push('external request'); return r.abort(); }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    calls++;
    const { id, method, params } = req.postDataJSON();
    const duel = mode.startsWith('duel');
    const outcome = mode.endsWith('draw') ? 0 : mode === 'bot' || mode.endsWith('-b') ? 2 : 1;
    let result: unknown;
    switch (method) {
      case 'eth_chainId': result = mode === 'wrong-chain' ? '0x1' : '0xaa36a7'; break;
      case 'eth_blockNumber': result = '0x2a'; break;
      case 'eth_getTransactionReceipt': {
        if (params[0] !== hash) errors.push('wrong transaction hash requested');
        const topics = encodeEventTopics({ abi: abi as Abi, eventName: 'MatchSettled', args: { id: mode === 'wrong-match' ? 8n : BigInt(matchId) } });
        const data = encodeAbiParameters([{ type: 'uint8' }, { type: 'address' }], [mode === 'wrong-outcome' ? 2 : outcome, outcome === 1 && mode !== 'wrong-winner' ? player : outcome === 2 && duel && mode !== 'duel-wrong-b' ? rival : zeroAddress]);
        result = {
          transactionHash: hash, blockNumber: '0x2a', blockHash: zeroHash, transactionIndex: '0x0', from: player, to: mode === 'cross-tx' ? v6 : contract,
          status: mode === 'reverted' ? '0x0' : '0x1', gasUsed: '0x1', cumulativeGasUsed: '0x1', type: '0x2',
          logs: [{ address: mode === 'wrong-emitter' ? player : mode === 'cross-log' ? v6 : contract, data, topics, transactionHash: hash, blockNumber: '0x2a', logIndex: '0x0' }],
        };
        break;
      }
      case 'eth_call': {
        if (params[0].to.toLowerCase() !== contract.toLowerCase() || params[1] !== '0x2a') errors.push('wrong contract or unpinned block');
        if (params[0].data === toFunctionSelector('RULESET_VERSION()')) result = toHex(mode === 'legacy' ? 4 : 5, { size: 32 });
        else if (params[0].data === toFunctionSelector('getMatch(uint256)') + toHex(matchId, { size: 32 }).slice(2)) {
          result = encodeFunctionResult({ abi: abi as Abi, functionName: 'getMatch', result: {
            mode: mode === 'absent' ? 0 : duel ? 2 : 1, phase: mode === 'pending' ? 3 : 4, seatA: player, seatB: mode === 'duel-zero' ? zeroAddress : mode === 'duel-same' ? player : duel ? rival : zeroAddress,
            reportsDone: mode === 'partial' ? 5 : 6, drafted: 118, winsA: 3, winsB: 3, lastKiller: 0, round6Winner: 0,
            dealsPublished: true, publicSeedClear: 1, scorePrepared: true, breakdownDisclosed: false,
            outcome, openedAt: 1n, publicSeed: zeroHash, secretSeed: zeroHash, privateDraws: zeroHash, outcomeHandle: zeroHash,
          } });
        } else errors.push('unexpected call');
        break;
      }
      default: errors.push('non-read request'); return r.abort();
    }
    return r.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  const check = async (scenario: string, title: string, url = full) => {
    mode = scenario;
    await page.goto(url);
    await page.locator('#verdict').filter({ hasText: title }).waitFor({ timeout: 8000 });
    assert.equal(await page.locator('#verdict').innerText(), title);
    assert.equal(await page.locator('.verified').count(), ['Player wins', 'Bot wins', 'Player A wins', 'Player B wins', 'Draw'].includes(title) ? 1 : 0);
  };
  await check('invalid', 'Receipt unavailable', link.replace('receipt=7', 'receipt=0'));
  await check('wrong-contract', 'Receipt unavailable', link.replace(contract, player));
  assert.equal(calls, 0);
  await check('absent', 'Match unavailable', link);
  await check('pending', 'Pending', link);
  for (const scenario of ['legacy', 'wrong-chain', 'wrong-match', 'wrong-emitter', 'wrong-outcome', 'wrong-winner', 'reverted', 'partial']) await check(scenario, 'Not verified');
  await check('duel-a', 'Player A wins');
  await check('duel-b', 'Player B wins');
  assert.equal(await page.locator('footer a').count(), 4);
  assert.doesNotMatch(await page.locator('main').innerText(), /\bbot\b/i);
  await check('duel-draw', 'Draw');
  await check('duel-wrong-b', 'Not verified');
  await check('duel-zero', 'Not verified');
  await check('duel-same', 'Not verified');
  await check('duel-b', 'Player B wins', link);
  await check('draw', 'Draw');
  await check('bot', 'Bot wins');
  assert.equal(await page.locator('footer a').count(), 2);
  assert(await page.locator('#scan').isHidden(), 'D5 scanner must not show an unrelated match for V6');
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.screenshot({ path: output + '/readback-' + width + '.png', fullPage: true });
  }
  await check('player', 'Player wins', link);
  assert.equal(await page.locator('footer a').count(), 1);
  contract = historical.contract;
  hash = historical.settlement;
  matchId = historical.matchId;
  const oldLink = base + `?receipt=${matchId}&contract=${contract}&tx=${hash}`;
  await check('cross-tx', 'Not verified', oldLink);
  await check('cross-log', 'Not verified', oldLink);
  await check('player', 'Player wins', oldLink);
  assert.equal(await page.locator('#scan').getAttribute('href'), '?scanner=1');
  // A hard refresh on the original game URL must read the remembered D5 receipt without resending a step.
  await page.evaluate(() => {
    sessionStorage.setItem('blindfight.result.v5', location.search);
    history.replaceState(null, '', location.pathname);
  });
  await page.reload();
  await page.locator('.verified').waitFor({ timeout: 10000 });
  assert.equal(page.url(), oldLink);
  assert.deepEqual(errors, []);
  console.log('PASS D5 receipt fixture + reload, V6 receipt, unknown address and cross-deployment tx/log rejected, no wallet or writes');
} finally {
  await browser?.close();
  await app.close();
}
