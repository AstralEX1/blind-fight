// Read-only D5 bot result. No extension, burner, sponsor, relayer or transaction submission.
import { createPublicClient, http, parseEventLogs, zeroAddress, type Abi, type Hex } from 'viem';
import { sepolia } from 'viem/chains';
import { chainConfig, ETHERSCAN } from './config';
import abiJson from './BlindFight.abi.json';
import './receipt.css';

type MatchView = {
  mode: number; phase: number; seatA: Hex; reportsDone: number; winsA: number; winsB: number;
  drafted: number; scorePrepared: boolean; dealsPublished: boolean; outcome: number;
};
const abi = abiJson as Abi;
const config = chainConfig('');
const query = new URLSearchParams(location.search);
const id = query.get('receipt') ?? '';
const tx = query.get('tx');
const main = document.createElement('main');
document.title = 'Match receipt · BLIND FIGHT';
document.body.append(main);
main.innerHTML = `
  <header><strong>BLIND FIGHT</strong><span>SEPOLIA · V5</span></header>
  <section aria-live="polite" aria-atomic="true">
    <div id="match">MATCH RECEIPT</div><h1 id="verdict"></h1>
    <p id="evidence"></p><dl hidden>
      <div><dt>Fights won</dt><dd id="wins"></dd></div>
      <div><dt>Reports</dt><dd id="reports"></dd></div>
      <div><dt>Block</dt><dd id="block"></dd></div>
    </dl>
    <p id="scope">The browser reports the fights. The contract checks the encrypted score and verifies the winner. Private score details stay off this page.</p>
  </section>
  <nav><button type="button">Check again</button><a id="play">Play Blind Fight</a></nav>
  <footer></footer>`;
const get = (selector: string) => main.querySelector<HTMLElement>(selector)!;
const button = main.querySelector('button')!;
main.querySelector<HTMLAnchorElement>('#play')!.href = location.pathname;
function link(text: string, path: string) {
  const a = document.createElement('a');
  a.href = ETHERSCAN + path;
  a.textContent = text + ' ↗';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  get('footer').append(a);
}

function status(title: string, explanation: string, verified = false) {
  get('#verdict').textContent = title;
  get('#evidence').textContent = explanation;
  main.classList.toggle('verified', verified);
}

async function check() {
  button.disabled = true;
  get('dl').hidden = true;
  get('footer').replaceChildren();
  status('Checking…', 'Reading the contract on Sepolia.');
  try {
    if (!config || query.get('contract')?.toLowerCase() !== config.address.toLowerCase() ||
        !/^[1-9]\d{0,77}$/.test(id) || BigInt(id) >= 1n << 256n || (tx !== null && !/^0x[0-9a-f]{64}$/i.test(tx))) {
      status('Receipt unavailable', 'This link does not match the current deployment. Check the game link and match number.');
      return;
    }
    const address = config.address;
    const client = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl ?? 'https://ethereum-sepolia-rpc.publicnode.com', { retryCount: 1, timeout: 12000 }) });
    if (await client.getChainId() !== sepolia.id) throw new Error('Wrong network');
    const receipt = tx ? await client.getTransactionReceipt({ hash: tx as Hex }) : undefined;
    const blockNumber = receipt?.blockNumber ?? await client.getBlockNumber();
    const at = { address, abi, blockNumber };
    const version = await client.readContract({ ...at, functionName: 'RULESET_VERSION' });
    if (version !== 5) throw new Error('Wrong version');
    const match = await client.readContract({ ...at, functionName: 'getMatch', args: [BigInt(id)] }) as MatchView;
    if (match.mode !== 1) {
      status('Match unavailable', 'No bot match with this number was found on the configured contract.');
      return;
    }
    get('#match').textContent = 'BOT MATCH #' + id;
    if (receipt) {
      const logs = parseEventLogs({ abi, logs: receipt.logs, eventName: 'MatchSettled', strict: true });
      if (receipt.transactionHash.toLowerCase() !== tx!.toLowerCase() || receipt.status !== 'success' ||
          receipt.to?.toLowerCase() !== address.toLowerCase() || match.phase !== 4 ||
          !logs.some(log => {
            const args = log.args as unknown as { id: bigint; outcome: number; winner: Hex };
            const winner = match.outcome === 1 ? match.seatA : zeroAddress;
            return log.address.toLowerCase() === address.toLowerCase() && args.id === BigInt(id) &&
              args.outcome === match.outcome && args.winner.toLowerCase() === winner.toLowerCase();
          })) throw new Error('Settlement event mismatch');
    }
    link('Contract', '/address/' + address);
    if (match.phase === 5) { status('Match closed', 'This match ended without a verified result.'); return; }
    if (match.phase !== 4) {
      status('Pending', 'No settled winner yet. This page only reads the chain. It cannot submit missing steps.');
      return;
    }
    if (match.reportsDone !== 6 || match.drafted !== 0b1110110 || !match.dealsPublished ||
        !match.scorePrepared || ![0, 1, 2].includes(match.outcome)) throw new Error('Incomplete result');
    if (tx) link('Settlement transaction', '/tx/' + tx);
    get('#wins').textContent = `Player ${match.winsA} – ${match.winsB} Bot`;
    get('#reports').textContent = '6 / 6';
    get('#block').textContent = '#' + blockNumber;
    get('dl').hidden = false;
    status(['Draw', 'Player wins', 'Bot wins'][match.outcome], receipt
      ? 'Verified. The settlement event matches the contract result at this block.'
      : 'Settled on chain. Read directly from the contract without a transaction link.', true);
  } catch {
    status('Not verified', 'The network did not return a matching result. Check the link or try again.');
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => void check());
void check();
