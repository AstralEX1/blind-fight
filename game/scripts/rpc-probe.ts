// Probe: which public Sepolia RPCs pass the duel #10 / #8 public check repeatedly (read-only).
import { createPublicClient, http, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { checkExample } from '../src/economy/check-example';
import d10 from '../src/economy/duel-10.json';
import d8 from '../src/economy/duel-8.json';

const urls = process.argv.slice(2);
for (const url of urls) {
  const rpc = createPublicClient({ chain: sepolia, transport: http(url, { batch: { batchSize: 4 }, timeout: 12000, retryCount: 0 }) }) as PublicClient;
  const out: string[] = [];
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    try { await checkExample(rpc, (i % 2 ? d8 : d10) as never); out.push('ok ' + (Date.now() - t)); }
    catch (e) { out.push('FAIL ' + String((e as Error).message).split('\n')[0].slice(0, 90)); }
  }
  console.log(url, JSON.stringify(out));
}
