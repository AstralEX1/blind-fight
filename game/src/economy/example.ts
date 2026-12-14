// Read-only exhibition page, with no wallet, sponsor or private card data.
import { createPublicClient, http, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { ETHERSCAN } from '../chain/config';
import { cleanStake, quote } from './types';
import { checkExample } from './check-example';
import './example.css';
import { installTooltips } from '../ui/tooltips';
import '../ui/semantics.css';

async function showExample() {
  const first = new URLSearchParams(location.search).get('duel') === '8';
  const record = first ? (await import('./duel-8.json')).default : (await import('./duel-10.json')).default;
  const q = quote(cleanStake(record.stake));
  const other = first ? 10 : 8;
  const link = (action: string, title: string) => {
    const tx = record.transactions.find(t => t.label === action);
    return tx ? `<a href="${ETHERSCAN}/tx/${tx.hash}" rel="noreferrer" target="_blank">${title} ↗</a>` : '';
  };
  const main = document.createElement('main');
  document.title = 'Duel #' + record.matchId + ' · BLIND FIGHT';
  main.innerHTML = `
    <header><a class="wordmark" href="./">BLIND FIGHT</a><span>SEPOLIA · TEST CUP</span></header>
    <article>
      <div class="duel-id"><span>DUEL #${record.matchId}</span><span>2 CPU PLAYERS</span></div>
      <h1>Sealed jackpot</h1>
      <p>Both players put up ${record.stake} tournament credits. The draw stayed hidden until the winner was known. A visible draw would let the second player skip misses.</p>
      <div class="split">
        <div><b>${q.payout}</b>To player ${record.outcome === 1 ? 'A' : 'B'}</div>
        <div><b>${q.jackpot}</b>To jackpot</div>
        <div><b>${q.season}</b>To the Cup</div>
      </div>
      <div class="road">
        <section><i>1</i><div><h2>Locked before entry</h2>
          <p>The contract generated an encrypted draw. Both seats had to play without seeing it.</p>
          ${link('Accept 100 and seal jackpot','Stake locked')} ${link('Join D5','Second player joined')}</div></section>
        <section><i>2</i><div><h2>Six signed rounds</h2>
          <p id="combat" role="status">Checking replay…</p>
          <p class="caution" ${record.mapReproducible ? 'hidden' : ''}>The first test used an outdated map. The public map gives different fights.</p>
          ${link('Publish public deals','Map')} ${link('Settle D5','Final score')}</div></section>
        <section><i>3</i><div><h2>${record.bonus ? 'Jackpot won' : 'Jackpot carried over'}</h2>
          <p>Draw <b>${record.roll.toLocaleString('en-US')}</b> · Hit below ${q.threshold}. The contract froze ${record.initialJackpot + q.jackpot} credits before it revealed the number.</p>
          ${link('Resolve duel','Prize frozen')} ${link('Prove jackpot','Draw transaction')}</div></section>
      </div>
      <div id="check">
        <button type="button">Check Sepolia</button>
        <span id="chain" role="status">Saved receipt</span>
      </div>
      <p id="cup" hidden></p>
      <details><summary>Encrypted draw and match data</summary>
        <p>Draw handle</p><code>${record.handle}</code>
        <p>Public map seed ${record.publicSeed} · CPU seed ${record.simulationSeed}</p>
        <p>A and B signed each round. The Zama proof verifies the decryption. The game contract trusts both players for combat.</p>
        <a href="${ETHERSCAN}/address/${record.arena}" target="_blank" rel="noreferrer">Duel contract ↗</a>
        <a href="${ETHERSCAN}/address/${record.cup}" target="_blank" rel="noreferrer">Mission Cup ↗</a>
      </details>
    </article>
    <nav><a href="?duel=${other}">Compare duel #${other} →</a><a href="./">Play Blind Fight →</a></nav>
    <footer>Tournament credits have no cash value. Regular rooms use a server draw and a separate balance.</footer>`;
  document.body.append(main);
  const get = (selector: string) => main.querySelector<HTMLElement>(selector)!;
  const combat = get('#combat');
  installTooltips();
  const button = main.querySelector<HTMLButtonElement>('#check > button')!;
  const tag = (label: string, tip: string) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'proof-tag';
    el.textContent = label;
    el.dataset.tipButton = '';
    el.dataset.bfTip = tip;
    return el;
  };
  const chain = get('#chain');
  const cup = get('#cup');
  // The check reads contract state at old blocks, so it needs an archive node. Public RPCs differ:
  // try each in order and accept the first full verification. Each provider checks the same events.
  const rpcs = ['https://sepolia.gateway.tenderly.co', 'https://sepolia.drpc.org', 'https://ethereum-sepolia-rpc.publicnode.com']
    .map(url => createPublicClient({chain:sepolia,transport:http(url,{batch:{batchSize:4},timeout:12000,retryCount:1})}) as PublicClient);
  async function check() {
    button.disabled = true;
    chain.dataset.state = 'checking';
    chain.textContent = 'Checking draw…';
    cup.hidden = true;
    try {
      let proof: Awaited<ReturnType<typeof checkExample>> | undefined;
      for (const rpc of rpcs) {
        try { proof = await checkExample(rpc,record); break; } catch { /* next provider */ }
      }
      if (!proof) throw Error('unverified');
      chain.dataset.state = 'verified';
      chain.replaceChildren(
        tag('Draw verified', `The same draw was sealed in block ${proof.lockedBlock} and opened in ${proof.revealBlock}. This does not verify combat.`),
        tag(`${proof.rounds} signed reports`, 'Both seats signed the round reports. Replay is a separate local check.'),
      );
      if (proof.championSlot !== null) {
        cup.textContent = (proof.championSlot ? 'Clan ' + proof.championSlot + ' won the Cup.' : 'The Cup ended in a tie.') +
          ' Season awards · A +' + proof.awards[0] + ' · B +' + proof.awards[1] + ' credits.';
        cup.hidden = false;
      }
    } catch {
      chain.dataset.state = 'unverified';
      chain.replaceChildren(tag('Draw unverified', 'Could not check Sepolia. Retry or inspect the linked transactions.'), 'Saved receipt');
    } finally { button.disabled = false; button.textContent = 'Check again'; }
  }
  button.onclick = () => void check();
  void check();
  try {
    const { replayExample } = await import('./replay');
    const result = await replayExample(record);
    combat.replaceChildren(
      tag(`${result.publicSeedRoundsMatched}/6 public map`, 'Rounds that match when replayed with the published map seed.'),
      tag(`${result.simulationRoundsMatched}/6 recorded replay`, 'Rounds that match the signed reports using the recorded CPU seed. This does not verify the draw.'),
    );
  } catch {
    combat.textContent = 'The local replay could not confirm the recorded fights.';
  }
}
void showExample();
