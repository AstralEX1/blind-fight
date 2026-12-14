import { createPublicClient, http, type Hex, type Log } from 'viem';
import { sepolia } from 'viem/chains';
import { chainConfig } from '../chain/config';
import { indexMatches } from './history';

declare const __D5_DEPLOYMENT__: { address: Hex; block: number };
const config = chainConfig('');
// History indexes the live D5 contract (ARCH §5). VITE_BLINDFIGHT_ADDRESS may point at v6; v6 matches are out of scope here.
export const address = __D5_DEPLOYMENT__.address;
const first = BigInt(__D5_DEPLOYMENT__.block);
// History reads old logs. Some public nodes can report the head but prune older blocks.
const providers = config?.rpcUrl
  ? [config.rpcUrl]
  : ['https://sepolia.gateway.tenderly.co', 'https://ethereum-sepolia-rpc.publicnode.com'];
const clients = providers.map((url) =>
  createPublicClient({ chain: sepolia, transport: http(url, { timeout: 12000, retryCount: 0 }) }),
);

async function readPage(olderThan?: bigint) {
  for (const client of clients) {
    try {
      if ((await client.getChainId()) !== sepolia.id) continue;
      const toBlock = olderThan === undefined ? await client.getBlockNumber({ cacheTime: 0 }) : olderThan - 1n;
      if (toBlock < first) continue;
      const fromBlock = toBlock - first >= 30000n ? toBlock - 29999n : first;
      const logs = await client.getLogs({ address, fromBlock, toBlock });
      return { fromBlock, logs };
    } catch {
      // Retry the entire page on the next reader. Only complete pages enter the archive.
    }
  }
  throw new Error('Sepolia history unavailable');
}

// Bound each request and keep consecutive ranges together, including matches
// opened before the page boundary and settled after it.
export class Archive {
  private logs: Log[] = [];
  private start = first;
  get older() {
    return this.start > first;
  }

  async load(older = false) {
    const { fromBlock, logs } = await readPage(older ? this.start : undefined);
    const next = older ? [...logs, ...this.logs] : logs;
    const matches = indexMatches(address, next);
    this.logs = next;
    this.start = fromBlock;
    return matches;
  }
}
