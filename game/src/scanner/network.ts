import { createPublicClient, http, type Hex, type Log } from 'viem';
import { sepolia } from 'viem/chains';
import { chainConfig } from '../chain/config';
import { indexMatches } from './history';

declare const __D5_DEPLOYMENT__: { address: Hex; block: number };
const config = chainConfig('');
// History indexes the live D5 contract (ARCH §5). VITE_BLINDFIGHT_ADDRESS may point at v6; v6 matches are out of scope here.
export const address = __D5_DEPLOYMENT__.address;
const first = BigInt(__D5_DEPLOYMENT__.block);
const client = createPublicClient({
  chain: sepolia,
  transport: http(config?.rpcUrl ?? 'https://ethereum-sepolia-rpc.publicnode.com', {
    timeout: 12000,
    retryCount: 1,
  }),
});

// Bound each request and keep consecutive ranges together, including matches
// opened before the page boundary and settled after it.
export class Archive {
  private logs: Log[] = [];
  private start = first;
  private head = 0n;
  get older() {
    return this.start > first;
  }

  async load(older = false) {
    if (!older) {
      const [network, block] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 })]);
      if (network !== sepolia.id || block < first) throw new Error('Wrong chain');
      this.head = block;
    }
    const toBlock = older ? this.start - 1n : this.head;
    const fromBlock = toBlock - first >= 30000n ? toBlock - 29999n : first;
    const logs = await client.getLogs({ address, fromBlock, toBlock });
    const next = older ? [...logs, ...this.logs] : logs;
    const matches = indexMatches(address, next);
    this.logs = next;
    this.start = fromBlock;
    return matches;
  }
}
