// A separate, opt-in on-chain event. A room profile never opens a wallet or submits a result.
import type { Address, EIP1193Provider, PublicClient, WalletClient } from 'viem';
import { chainConfig } from '../chain/config';
import type { Standings } from './types';

const seal = `<svg viewBox="0 0 76 76" aria-hidden="true" fill="none" stroke="#191332" stroke-width="4" stroke-linejoin="round">
  <path fill="#7ceaff" d="M38 4 68 15v20q0 22-30 37Q8 57 8 35V15Z"/>
  <path fill="#3e4ba3" stroke-width="2" d="m38 12 23 8v15q0 16-23 29-23-13-23-29V20Z"/>
  <path stroke-width="11" d="M27 35v-5a11 11 0 1 1 22 0v5"/>
  <path stroke="#fff5c1" stroke-width="5" d="M27 35v-5a11 11 0 1 1 22 0v5"/>
  <rect fill="#ffbd32" x="20" y="32" width="36" height="24" rx="6"/>
  <path stroke="#ffeb84" stroke-linecap="round" d="M26 37h22"/>
  <circle fill="#191332" cx="38" cy="43" r="2"/><path d="M38 43v7"/>
</svg>`;

interface EventConfig { game: Address; cup: Address; season: string; clans: number[]; rpcUrl?: string }
function pinnedEvent(): EventConfig | null {
  // Deliberately ignore location, invites and browser storage, including for contract addresses.
  const env = import.meta.env;
  const cfg = chainConfig('');
  const cup = env?.VITE_MISSION_CUP?.trim();
  const season = env?.VITE_MISSION_SEASON?.trim();
  const clans = String(env?.VITE_MISSION_CLANS ?? '').split(',').map(Number);
  if (!cfg || !cup || !/^0x[0-9a-fA-F]{40}$/.test(cup) || /^0x0{40}$/.test(cup) ||
      !season || !/^\d{4}-(0[1-9]|1[0-2])$/.test(season) || clans.length < 2 || clans.length > 8 ||
      clans.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(clans).size !== clans.length) return null;
  return { game: cfg.address, cup: cup as Address, season, clans, rpcUrl: cfg.rpcUrl };
}

export function mountMissionCup(target: HTMLElement, board: Standings): void {
  target.querySelector('[data-mission-cup]')?.remove();
  const card = document.createElement('article');
  card.className = 'lg-gift';
  card.dataset.missionCup = '';
  card.innerHTML = `${seal}<div><h3>Mission Cup</h3><h4 aria-live="polite"></h4>
    <details><summary>Zama FHE</summary><p>Best mission per fighter. Scores stay private. Wallets, match numbers and the Cup result are public.</p>
    <small>Sepolia PvP only. Room matches and bots don’t count.</small></details></div>`;
  target.append(card);
  const status = card.querySelector('h4')!;
  const event = pinnedEvent();
  if (!event) {
    status.textContent = 'Event unavailable';
    return;
  }
  status.textContent = 'Checking Sepolia…';
  void displayEvent(card.querySelector('div')!, status, event, board).catch(() => {
    status.textContent = 'Could not verify the Cup. Refresh to retry.';
  });
}

async function displayEvent(box: HTMLElement, status: HTMLElement, event: EventConfig, board: Standings) {
  const [{ createPublicClient, createWalletClient, custom, http, parseAbi, isAddressEqual }, { sepolia }, adapter] =
    await Promise.all([import('viem'), import('viem/chains'), import('../chain/sdk/mission-cup')]);
  const { game, cup, season, clans, rpcUrl } = event;
  const rpc = createPublicClient({
    chain: sepolia, transport: http(rpcUrl ?? 'https://ethereum-sepolia-rpc.publicnode.com', { retryCount: 1, timeout: 10_000 }),
  }) as PublicClient;
  const contract = { address: cup, abi: parseAbi([
    'function GAME() view returns (address)',
    'function ENDS_AT() view returns (uint64)',
    'function CLAN_COUNT() view returns (uint8)',
    'function clanId(uint8) view returns (bytes32)',
    'function clanOf(address) view returns (uint8)',
    'function contributed(uint256,address) view returns (bool)',
    'function entryFor(uint256,address) view returns (address,bytes32)',
  ]) } as const;
  if (await rpc.getChainId() !== sepolia.id) throw Error('Wrong network');
  const [source, ends, count, result, latest] = await Promise.all([
    rpc.readContract({ ...contract, functionName: 'GAME' }),
    rpc.readContract({ ...contract, functionName: 'ENDS_AT' }),
    rpc.readContract({ ...contract, functionName: 'CLAN_COUNT' }),
    adapter.readMissionCupResult(rpc, cup),
    rpc.getBlock(),
  ]);
  if (!isAddressEqual(source, game) || count !== clans.length) throw Error('Wrong deployment');
  const ids = await Promise.all(clans.map((_, i) => rpc.readContract({ ...contract, functionName: 'clanId', args: [i + 1] })));
  if (ids.some((id, i) => id !== adapter.missionClanId(season, clans[i]))) throw Error('Wrong roster');
  const name = (id: number) => board.clans.find(c => c.id === id)?.name ?? 'Clan #' + id;
  if (result !== 'pending') {
    if (result === 'draw') status.textContent = season + ' · Draw';
    else {
      const index = ids.indexOf(result);
      if (index < 0) throw Error('Unknown champion');
      status.textContent = season + ' · Champion · ' + name(clans[index]);
    }
    return;
  }
  if (latest.timestamp >= ends) {
    status.textContent = season + ' · Closed · Awaiting verified result';
    return;
  }
  status.textContent = 'Open until ' + new Date(Number(ends) * 1000).toUTCString();
  const controls = document.createElement('div');
  controls.innerHTML = `<form><input required inputmode="numeric" aria-label="D5 PvP match number" placeholder="Match #" maxlength="78">
    <button type="submit">Check wallet</button></form><small aria-live="polite">Use the wallet that played a settled D5 PvP match.</small>`;
  box.append(controls);
  const form = controls.querySelector('form')!;
  const input = form.querySelector('input')!;
  const check = form.querySelector('button')!;
  const message = controls.querySelector('small')!;
  let submit: (() => Promise<void>) | undefined;
  const reset = () => { submit = undefined; check.textContent = 'Check wallet'; input.disabled = false; };
  input.oninput = () => { reset(); message.textContent = 'Check eligibility before submitting.'; };
  form.onsubmit = async e => {
    e.preventDefault();
    e.stopPropagation();
    if (check.disabled) return;
    const matchId = input.value.trim();
    if (!/^[1-9]\d{0,77}$/.test(matchId) || BigInt(matchId) >= 1n << 256n) {
      message.textContent = 'Enter a valid D5 match number.';
      return;
    }
    check.disabled = input.disabled = true;
    const confirmed = submit;
    try {
      if (confirmed) {
        message.textContent = 'Confirm in your wallet. Waiting for Sepolia…';
        await confirmed();
        message.textContent = 'Encrypted score entered for match #' + matchId + '.';
        form.remove();
        return;
      }
      const provider = (window as Window & { ethereum?: EIP1193Provider }).ethereum;
      if (!provider) {
        message.textContent = 'Open this page in the wallet browser used for the match.';
        return;
      }
      message.textContent = 'Checking match and roster. No transaction yet.';
      const [member] = await provider.request({ method: 'eth_requestAccounts' });
      const wallet = createWalletClient({ account: member, chain: sepolia, transport: custom(provider) }) as WalletClient;
      if (!member || await wallet.getChainId() !== sepolia.id) {
        message.textContent = 'Select the match wallet on Sepolia and try again.';
        return;
      }
      const id = BigInt(matchId);
      const slot = await rpc.readContract({ ...contract, functionName: 'clanOf', args: [member] });
      if (!slot || !clans[slot-1]) { message.textContent = 'This wallet is outside the Cup roster.'; return; }
      if (await rpc.readContract({ ...contract, functionName: 'contributed', args: [id, member] })) {
        message.textContent = 'This match has already been entered.';
        return;
      }
      // The pinned Cup requires a settled D5 PvP seat with its private breakdown available.
      const [registry] = await rpc.readContract({ ...contract, functionName: 'entryFor', args: [id, member] });
      const { sepolia: zama } = await import('@zama-fhe/sdk/chains');
      const acl = zama.aclContractAddress as Address;
      if (!isAddressEqual(acl, registry)) throw Error('Wrong ACL');
      const clanId = clans[slot-1];
      submit = () => adapter.submitMissionCupEntry({ address: member, matchId, mode: 'pvp' }, {
        chainId: sepolia.id, game, cup, acl, season, clanId, publicClient: rpc, walletClient: wallet,
      });
      check.textContent = 'Confirm entry';
      message.textContent = `Match #${matchId} for ${name(clanId)}. Grant the Cup access to the encrypted score and enter it. Up to two Sepolia transactions use test ETH. Your wallet and match number will be public.`;
    } catch {
      reset();
      message.textContent = confirmed ? 'Entry not confirmed. Check again before retrying.' : 'Could not verify this wallet’s match. Check the number and settlement.';
    } finally {
      check.disabled = input.disabled = false;
    }
  };
}
