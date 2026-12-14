// A V6 title must inspect an old D5 grant on D5 only. Local fixtures, no funding or sends.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { toFunctionSelector, toHex } from 'viem';

const v6 = '0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416';
const d5 = '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B'.toLowerCase();
const rpc = 'https://rpc.invalid';
const vite = await createServer({ envDir: false, cacheDir: 'test-artifacts/legacy-start/vite', logLevel: 'error',
  define: { 'import.meta.env.VITE_BLINDFIGHT_ADDRESS': JSON.stringify(v6), 'import.meta.env.VITE_SEPOLIA_RPC': JSON.stringify(rpc) },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await vite.listen();
const origin = vite.resolvedUrls!.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const contracts: string[] = [], errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**', ws => ws.close());
  await page.route('**/*', async r => {
    const req = r.request();
    if (req.method() === 'GET' && req.url().startsWith(origin)) return r.continue();
    if (new URL(req.url()).origin !== rpc) { errors.push('unexpected network request'); return r.abort(); }
    const { id, method, params } = req.postDataJSON();
    const reads: Record<string, unknown> = { eth_chainId: '0xaa36a7', eth_call: toHex(5, { size: 32 }),
      eth_getBalance: toHex(10n ** 18n), eth_gasPrice: '0x3b9aca00', eth_maxPriorityFeePerGas: '0x3b9aca00',
      eth_getBlockByNumber: { number: '0x1', baseFeePerGas: '0x3b9aca00', timestamp: '0x1' } };
    if (!(method in reads)) { errors.push(method); return r.abort(); }
    if (method === 'eth_call') {
      if (params[0].data !== toFunctionSelector('RULESET_VERSION()')) errors.push('unexpected getter');
      contracts.push(params[0].to.toLowerCase());
    }
    return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { jsonrpc: '2.0', id, result: reads[method] } });
  });
  await page.goto(origin + '?nolf');
  await page.locator('#btn-play').waitFor();
  const journal = await page.evaluate(async ([contract, mod]) => {
    const { loadBurner } = await import(mod);
    const { address } = loadBurner().account;
    const key = contract + ':old-build';
    localStorage.setItem('blindfight.start.v5:' + contract, JSON.stringify({ key, address }));
    const journal = `blindfight.match.v5:${key}:${address.toLowerCase()}`;
    localStorage.setItem(journal, JSON.stringify({ v: 5, mode: 'bot', seat: 0, grant: 'pending', hashes: {} }));
    return journal;
  }, [d5, '/src/chain/sdk/burner.ts']);
  await page.reload();
  await page.locator('#btn-play').waitFor();
  await page.locator('#bf-resume').waitFor({ timeout: 5000 });
  assert.match(await page.locator('#bf-resume').textContent() ?? '', /D5/);
  assert.deepEqual(contracts, []);
  await page.locator('#bf-resume').click();
  await page.locator('.bf-fail [data-a=retry]').filter({ hasText: /^Continue$/i }).waitFor({ timeout: 10000 });
  assert(contracts.length > 0 && contracts.every(a => a === d5));
  assert(await page.evaluate(([key, current]) => JSON.parse(localStorage.getItem(key)!).grant === 'pending' &&
    !Object.keys(localStorage).some(k => k.includes(current)), [journal, v6.toLowerCase()]));
  // Open, but never activate, the next deployment's port. It must share the tab lock, not the contract.
  await page.evaluate(async ([address, mod]) => { await (await import(mod)).newChainClient({ address, rpcUrl: 'https://rpc.invalid' }, true); },
    [v6, '/src/chain/chain-ledger.ts']);
  assert.equal(contracts.at(-1), v6.toLowerCase());
  assert.deepEqual(errors, []);
  console.log('PASS saved D5 grant: read-only Check, separate journal, next V6 port owns the same tab lock');
} finally { await browser.close(); await vite.close(); }
