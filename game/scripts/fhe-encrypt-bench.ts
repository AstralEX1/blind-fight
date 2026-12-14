// Measures the real Sepolia encrypt path in Chromium: key download, worker init, ZK proof and relayer check.
// Read-only: no funds, no transaction. A random user address is used for the input proof.
// Usage: npx tsx scripts/fhe-encrypt-bench.ts [--mirror]
//   --mirror serves game/dist/fhe/ (deploy/mirror-fhe-keys.cjs) at /fhe/ and passes the key to the SDK.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { existsSync, readFileSync } from 'node:fs';

const mirror = process.argv.includes('--mirror');
const address = JSON.parse(readFileSync('../contracts/deployments/sepolia/BlindFight.json', 'utf8')).address as string;
const app = await createServer({
  envDir: false, cacheDir: 'test-artifacts/bench/vite', logLevel: 'error',
  server: { host: '127.0.0.1', port: 5187, strictPort: true, watch: null, hmr: false },
});
await app.listen();
const url = app.resolvedUrls!.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (/warn|error/.test(m.type()) && !m.text().includes('GL Driver')) console.log('[page]', m.type(), m.text().slice(0, 300)); });
  let served = 0;
  await page.route('**/fhe/**', (r) => {
    const file = 'dist/fhe/' + new URL(r.request().url()).pathname.split('/').pop();
    if (!mirror || !existsSync(file)) return r.fulfill({ status: 404 });
    served++;
    return r.fulfill({ status: 200, body: readFileSync(file) });
  });
  await page.goto(url + '?practice=1');
  let result: unknown;
  for (let attempt = 0; ; attempt++) {
    try {
      result = await page.evaluate(async ([contract, m]) => {
        const mod = await import('/scripts/fhe-bench-page.ts' as string);
        return mod.bench(contract, m);
      }, [address, mirror] as const);
      break;
    } catch (e) {
      // Vite reloads the page once while it optimizes newly discovered dependencies.
      if (attempt >= 3 || !/context was destroyed|navigation|Outdated|dynamically imported/i.test(String(e))) throw e;
      await page.waitForLoadState('load');
      await page.waitForTimeout(1500);
    }
  }
  console.log(JSON.stringify({ mirror, served, result }, null, 1));
} finally {
  await browser.close();
  await app.close();
}
