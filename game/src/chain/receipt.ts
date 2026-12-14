// Read-only D5 and V6 results. No extension, burner, sponsor, relayer or transaction submission.
import { createPublicClient, http, parseEventLogs, zeroAddress, type Abi, type Hex } from 'viem';
import { sepolia } from 'viem/chains';
import { chainConfig, D5_ADDRESS, ETHERSCAN } from './config';
import abiJson from './BlindFight.abi.json';
import './receipt.css';

type MatchView = {
  mode: number; phase: number; seatA: Hex; seatB: Hex; reportsDone: number; winsA: number; winsB: number;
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
  <header><strong>BLIND FIGHT</strong><span>SEPOLIA</span></header>
  <section aria-live="polite" aria-atomic="true">
    <div id="match">MATCH RECEIPT</div><h1 id="verdict"></h1>
    <p id="evidence"></p><dl hidden>
      <div><dt>Fights won</dt><dd id="wins"></dd></div>
      <div><dt>Reports</dt><dd id="reports"></dd></div>
      <div><dt>Block</dt><dd id="block"></dd></div>
    </dl>
    <p id="scope">Only the result and public rounds appear here.</p>
  </section>
  <nav><button type="button">Check again</button><a id="scan" hidden>Match scanner</a><a id="play">Play Blind Fight</a></nav>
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
    const requested = query.get('contract')?.toLowerCase();
    const address = [config?.address, D5_ADDRESS].find(pin => pin && pin.toLowerCase() === requested);
    if (!address ||
        !/^[1-9]\d{0,77}$/.test(id) || BigInt(id) >= 1n << 256n || (tx !== null && !/^0x[0-9a-f]{64}$/i.test(tx))) {
      status('Receipt unavailable', 'Check the game link and match number.');
      return;
    }
    // Old receipts need an archive node; publicnode prunes them. Accept the first provider that completes the full check.
    const urls = [...new Set([config?.rpcUrl, ...RECEIPT_RPCS].filter((u): u is string => !!u))];
    for (const [i, url] of urls.entries()) {
      try { return await verify(createPublicClient({ chain: sepolia, transport: http(url, { retryCount: 1, timeout: 12000 }) }), address); }
      catch (e) { if (i === urls.length - 1) throw e; }
    }
  } catch {
    status('Not verified', 'The network did not return a matching result. Check the link or try again.');
  } finally {
    button.disabled = false;
  }
}

const RECEIPT_RPCS = ['https://sepolia.gateway.tenderly.co', 'https://sepolia.drpc.org', 'https://ethereum-sepolia-rpc.publicnode.com'];

async function verify(client: ReturnType<typeof createPublicClient>, address: Hex) {
  {
    get('footer').replaceChildren(); // a failed provider may have added links already
    if (await client.getChainId() !== sepolia.id) throw new Error('Wrong network');
    const receipt = tx ? await client.getTransactionReceipt({ hash: tx as Hex }) : undefined;
    const blockNumber = receipt?.blockNumber ?? await client.getBlockNumber();
    const at = { address, abi, blockNumber };
    const version = await client.readContract({ ...at, functionName: 'RULESET_VERSION' });
    if (version !== 5) throw new Error('Wrong version');
    const match = await client.readContract({ ...at, functionName: 'getMatch', args: [BigInt(id)] }) as MatchView;
    const duel = match.mode === 2;
    if (!duel && match.mode !== 1) {
      status('Match unavailable', 'Unknown match on this contract.');
      return;
    }
    if (match.seatA === zeroAddress || (duel && (match.seatB === zeroAddress || match.seatA === match.seatB)) ||
        (!duel && match.seatB !== zeroAddress)) throw new Error('Invalid seats');
    get('#match').textContent = (duel ? 'SEALED DUEL #' : 'BOT MATCH #') + id;
    get('#scope').textContent = duel ? 'Both players sign each round. Scores and cards stay private.'
      : 'The browser reports the fights. The contract checks the score.';
    if (receipt) {
      const logs = parseEventLogs({ abi, logs: receipt.logs, eventName: 'MatchSettled', strict: true });
      if (receipt.transactionHash.toLowerCase() !== tx!.toLowerCase() || receipt.status !== 'success' ||
          receipt.to?.toLowerCase() !== address.toLowerCase() || match.phase !== 4 ||
          !logs.some(log => {
            const args = log.args as unknown as { id: bigint; outcome: number; winner: Hex };
            const winner = match.outcome === 1 ? match.seatA : match.outcome === 2 ? match.seatB : zeroAddress;
            return !log.removed && log.transactionHash?.toLowerCase() === tx!.toLowerCase() && log.blockNumber === blockNumber &&
              log.address.toLowerCase() === address.toLowerCase() && args.id === BigInt(id) &&
              args.outcome === match.outcome && args.winner.toLowerCase() === winner.toLowerCase();
          })) throw new Error('Settlement event mismatch');
    }
    link('Contract', '/address/' + address);
    const scan = main.querySelector<HTMLAnchorElement>('#scan')!;
    scan.href = '?scanner=' + id;
    scan.hidden = address.toLowerCase() !== D5_ADDRESS?.toLowerCase();
    if (match.phase === 5) { status('Match closed', 'This match ended without a verified result.'); return; }
    if (match.phase !== 4) {
      status('Pending', 'No settled winner yet. This page only reads the chain. It cannot submit missing steps.');
      return;
    }
    if (match.winsA + match.winsB !== 6 || match.reportsDone !== 6 || match.drafted !== 0b1110110 || !match.dealsPublished ||
        !match.scorePrepared || ![0, 1, 2].includes(match.outcome)) throw new Error('Incomplete result');
    if (tx) link('Settlement transaction', '/tx/' + tx);
    get('#wins').textContent = duel ? `A ${match.winsA} – ${match.winsB} B` : `Player ${match.winsA} – ${match.winsB} Bot`;
    if (duel) {
      const short = (s: Hex) => s.slice(0, 6) + '…' + s.slice(-4);
      link('A · ' + short(match.seatA), '/address/' + match.seatA);
      link('B · ' + short(match.seatB), '/address/' + match.seatB);
    }
    get('#reports').textContent = '6 / 6';
    get('#block').textContent = '#' + blockNumber;
    get('dl').hidden = false;
    const titles = duel ? ['Draw', 'Player A wins', 'Player B wins'] : ['Draw', 'Player wins', 'Bot wins'];
    status(titles[match.outcome], receipt
      ? 'Verified. The settlement event matches the contract result at this block.'
      : 'Settled on chain. Read directly from the contract without a transaction link.', true);
  }
}

button.addEventListener('click', () => void check());
void check();
