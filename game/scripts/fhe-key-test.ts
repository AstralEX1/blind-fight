// Unit check for src/chain/fhe-key.ts with a stubbed fetch: fail fast, id match, same-origin options.
import assert from 'node:assert/strict';

type Reply = { status: number; body?: unknown; delayMs?: number; bytes?: number };
let routes: Record<string, Reply> = {};
const seen: { url: string; init?: RequestInit }[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  seen.push({ url, init });
  const r = routes[url] ?? { status: 404 };
  if (r.delayMs) await new Promise((ok) => setTimeout(ok, r.delayMs));
  if (r.bytes !== undefined) return new Response(new Uint8Array(r.bytes), { status: r.status });
  return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status });
}) as typeof fetch;

const RELAYER = 'https://relayer.testnet.zama.org';
const manifest = { relayerUrl: RELAYER, chainId: 11155111, publicKey: { id: '11', file: 'pk-11.bin', size: 3 }, crs: { id: '22', capacity: 2048, file: 'crs-22.bin', size: 5 } };
const live = (pk: string, crs: string) => ({ status: 200, body: { response: { fheKeyInfo: [{ fhePublicKey: { dataId: pk } }], crs: { 2048: { dataId: crs } } } } });
const fresh = async () => (await import(`../src/chain/fhe-key.ts?${Math.random()}`)) as typeof import('../src/chain/fhe-key');

// 1. Mirror missing (404) while the relayer hangs: returns at once, not after the relayer timeout.
routes = { [RELAYER + '/v2/keyurl']: { ...live('11', '22'), delayMs: 5000 } };
let mod = await fresh();
let t = Date.now();
assert.equal(await mod.mirroredFheKey(RELAYER, 11155111, 25_000), undefined);
assert(Date.now() - t < 500, 'missing mirror fails fast: ' + (Date.now() - t));

// 2. Relayer fails at once while the mirror is slow: returns at once.
routes = { '/fhe/keys.json': { status: 200, body: manifest, delayMs: 5000 }, [RELAYER + '/v2/keyurl']: { status: 503 } };
mod = await fresh();
t = Date.now();
assert.equal(await mod.mirroredFheKey(RELAYER, 11155111, 25_000), undefined);
assert(Date.now() - t < 500, 'relayer failure fails fast');

// 3. Matching ids: key offered with copies of the bytes; all mirror requests same-origin, no redirects.
routes = { '/fhe/keys.json': { status: 200, body: manifest }, '/fhe/pk-11.bin': { status: 200, bytes: 3 }, '/fhe/crs-22.bin': { status: 200, bytes: 5 }, [RELAYER + '/v2/keyurl']: live('11', '22') };
seen.length = 0;
mod = await fresh();
const key = await mod.mirroredFheKey(RELAYER, 11155111);
assert.equal(key?.publicKeyBytes.id, '11');
assert.equal(key?.crsBytes.bytes.byteLength, 5);
for (const s of seen.filter((s) => s.url.startsWith('/fhe/'))) assert.deepEqual([s.init?.mode, s.init?.redirect], ['same-origin', 'error']);

// 4. The relayer rotated its key: mirror refused.
routes[RELAYER + '/v2/keyurl'] = live('12', '22');
mod = await fresh();
assert.equal(await mod.mirroredFheKey(RELAYER, 11155111), undefined);

// 5. Wrong size or a timeout: refused.
routes[RELAYER + '/v2/keyurl'] = live('11', '22');
routes['/fhe/crs-22.bin'] = { status: 200, bytes: 4 };
mod = await fresh();
assert.equal(await mod.mirroredFheKey(RELAYER, 11155111), undefined);
routes['/fhe/crs-22.bin'] = { status: 200, bytes: 5, delayMs: 3000 };
mod = await fresh();
t = Date.now();
assert.equal(await mod.mirroredFheKey(RELAYER, 11155111, 200), undefined);
assert(Date.now() - t < 1000, 'waitMs honored');
console.log('PASS fhe-key: fail fast, id match, size check, waitMs, same-origin fetch');
process.exit(0);
