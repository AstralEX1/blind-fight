// Read-only: the public duel pages verify the sealed draw on Sepolia, several times in fresh pages.
// Usage: npx tsx scripts/duel-verify-check.ts [base-url]   (default: local vite preview of dist/)
import { chromium } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const base = process.argv[2];
const server = base ? undefined : await preview({ preview: { host: '127.0.0.1', port: 5189, strictPort: true }, logLevel: 'error' });
const url = base ?? server!.resolvedUrls!.local[0];
const browser = await chromium.launch();
const results: string[] = [];
try {
  for (const duel of [10, 8, 10, 8, 10, 8]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const t = Date.now();
    await page.goto(`${url}?duel=${duel}`);
    await page.waitForFunction(() => ['verified', 'unverified'].includes(document.querySelector<HTMLElement>('#chain')?.dataset.state ?? ''), null, { timeout: 90_000 });
    const state = await page.locator('#chain').getAttribute('data-state');
    results.push(`duel ${duel}: ${state} ${Date.now() - t} ms`);
    await page.close();
  }
  console.log(results.join('\n'));
  assert(results.every((r) => r.includes(': verified')), 'every duel page verified the draw');
  console.log('PASS duel pages verified the draw 6/6');
} finally {
  await browser.close();
  if (server) await new Promise<void>((r) => server.httpServer.close(() => r()));
}
