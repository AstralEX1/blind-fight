// Loaded on demand from League → Season. Public checks never request a wallet.
import { createPublicClient, createWalletClient, custom, http, isAddress, zeroAddress,
  type Address, type EIP1193Provider, type PublicClient, type WalletClient } from 'viem';
import { sepolia } from 'viem/chains';
import { chainConfig, ETHERSCAN } from '../chain/config';
import { inspectDuel, submitDuel, publicRoll, DUEL, type ArenaAction, type DuelView, type Tournament } from './tournament';
import { cleanStake, quote, DRAW_SIZE } from './types';

const labels: Record<ArenaAction, string> = {
  propose: 'Offer stake', accept: 'Accept stake', cancel: 'Cancel offer', settle: 'Prove roll',
  resolve: 'Resolve duel', claimSeason: 'Claim clan prize', abort: 'Close expired match',
};

function status(v: DuelView) {
  const q = quote(v.stake);
  switch (v.phase) {
    case DUEL.None: return 'No offer. Agree before seat B joins.';
    case DUEL.Offered: return `Seat A offers ${v.stake} each. No credits held.`;
    case DUEL.Locked: return `${q.pot} held. Roll sealed until a winner is confirmed.`;
    case DUEL.Revealing: return `${q.payout} paid to winner. ${v.prize} jackpot awaits proof.`;
    case DUEL.Paid: return `Winner ${v.winner.slice(0,6)}…${v.winner.slice(-4)} · ${q.payout} base + ${v.bonus} jackpot. Roll ${v.roll} · Hit below ${v.threshold}.`;
    case DUEL.Refunded: return 'Full refund. Roll stays sealed.';
  }
}

export function mountTournament(target: HTMLElement) {
  const game = chainConfig('');
  const cup = import.meta.env?.VITE_MISSION_CUP?.trim();
  const arena = import.meta.env?.VITE_DUEL_ARENA?.trim();
  if (!game || !cup || !arena || !isAddress(arena) || !isAddress(cup) || [arena,cup].includes(zeroAddress)) return;
  const cfg: Tournament = {game:game.address,cup,arena,rpcUrl:game.rpcUrl};
  const rpc = createPublicClient({chain:sepolia,transport:http(cfg.rpcUrl)}) as PublicClient;
  const root = document.createElement('details');
  root.className = 'arena-cup';
  root.innerHTML = `<summary>Sepolia PvP · Sealed jackpot</summary>
    <p>D5 PvP · Public wallets, balances and stakes. Tournament credits have no cash value.</p>
    <div class="arena-controls"><input aria-label="Duel match number" placeholder="Match #" inputmode="numeric" maxlength="78" />
      <button type="button" data-read data-bf-tip="Read the duel without connecting a wallet.">Check</button><button type="button" data-wallet>Connect wallet</button></div>
    <p role="status" aria-live="polite"></p>
    <div class="arena-choices"></div>
    <a href="${ETHERSCAN}/address/${arena}" target="_blank" rel="noopener">Duel contract ↗</a>`;
  target.append(root);
  const input = root.querySelector('input')!;
  const message = root.querySelector<HTMLElement>('[role=status]')!;
  const choices = root.querySelector<HTMLElement>('.arena-choices')!;
  let wallet: WalletClient | undefined;
  let member: Address | undefined;
  let busy = false;
  function button(label: string, task: () => Promise<void>) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => void run(task);
    choices.append(b);
    return b;
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    input.disabled = true;
    root.querySelectorAll('button').forEach(b => b.disabled = true);
    try { await task(); }
    catch {
      choices.replaceChildren();
      message.textContent = 'Unconfirmed. Use Check to refresh before retrying.';
    } finally {
      root.querySelectorAll('button').forEach(b => b.disabled = false);
      input.disabled = false;
      busy = false;
    }
  }
  async function refresh(minBlock=0n) {
    const raw = input.value.trim();
    choices.replaceChildren();
    if (!/^[1-9]\d{0,77}$/.test(raw) || BigInt(raw)>=1n<<256n) {
      message.textContent = 'Enter a positive D5 match number.';
      return;
    }
    message.textContent = 'Reading Sepolia…';
    const v = await inspectDuel(rpc,cfg,BigInt(raw),member,minBlock);
    message.textContent = `${status(v)} Jackpot ${v.jackpot} · Cup ${v.pool}` +
      (member ? ` · ${member.slice(0,6)}…${member.slice(-4)} has ${v.balance} credits` : '');
    if (v.phase >= DUEL.Locked) {
      const proof = document.createElement('details');
      proof.innerHTML = '<summary>Draw handle</summary>';
      const handle = document.createElement('code');
      handle.textContent = v.handle;
      proof.append(handle);
      choices.append(proof);
    }
    if (v.phase === DUEL.Paid) {
      button('Recheck public roll', async () => {
        message.textContent = 'Checking the published Zama result…';
        const proof = await publicRoll(rpc,cfg,v.handle);
        if (Number(proof.roll)!==v.roll) throw Error('Receipt mismatch');
        message.textContent = `Zama roll matches block ${v.blockNumber}. ${status(v)}`;
      });
    }
    if (!v.actions.length) return;
    const amounts = document.createElement('select');
    if (v.actions.includes('propose')) {
      amounts.setAttribute('aria-label','Credits per player');
      for (const amount of [50,100,200]) amounts.add(new Option(amount + ' each',String(amount)));
      choices.append(amounts);
    }
    const info = document.createElement('p');
    const choosingStake = v.actions.includes('propose') || v.actions.includes('accept');
    const update = () => {
      const amount = v.stake || cleanStake(Number(amounts.value));
      const q = quote(amount);
      info.textContent = (choosingStake && amount ? `${amount} each · ${q.payout} to winner · ${q.jackpot} jackpot · ${q.season} to Cup · ${(q.threshold*100/DRAW_SIZE).toFixed(2)}% on win. ` : '') +
        'Each wallet confirmation uses test ETH for one Sepolia transaction.';
    };
    amounts.onchange = update;
    update();
    choices.append(info);
    for (const action of v.actions) {
      button(labels[action],async () => {
        if (!wallet) return;
        const amount = v.stake || cleanStake(Number(amounts.value));
        message.textContent = 'Checking terms before your wallet confirmation…';
        const tx = await submitDuel(rpc,wallet,cfg,v,action,amount);
        message.textContent = 'Confirmed. Reading the updated match…';
        await refresh(tx.block);
      });
    }
  }
  input.oninput = () => { choices.replaceChildren(); message.textContent = ''; };
  root.querySelector<HTMLButtonElement>('[data-read]')!.onclick = () => void run(() => refresh());
  root.querySelector<HTMLButtonElement>('[data-wallet]')!.onclick = () => void run(async () => {
    const provider = (window as Window & {ethereum?:EIP1193Provider}).ethereum;
    if (!provider) { message.textContent='Use a browser with a Sepolia wallet.'; return; }
    const [player] = await provider.request({method:'eth_requestAccounts'});
    if (!player || Number(await provider.request({method:'eth_chainId'}))!==sepolia.id) {
      wallet = member = undefined;
      choices.replaceChildren();
      message.textContent = 'Select your D5 player wallet on Sepolia.';
      return;
    }
    member = player;
    wallet = createWalletClient({account:player,chain:sepolia,transport:custom(provider)}) as WalletClient;
    await refresh();
  });
}
