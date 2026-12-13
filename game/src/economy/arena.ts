// This layer renders server receipts. It never decides a winner, a roll or a balance.
import { leagueRequest, leagueUrl, serverUrl } from '../net/client';
import type { SeatInfo } from '../net/protocol';
import type { CupResult, Standings } from '../league/types';
import { STAKES, cleanStake, DRAW_SIZE, quote, type ArenaBalance, type ArenaReceipt, type Stake } from './types';
import './arena.css';

type Seat = 0 | 1;
type Lobby = { code: string; seat: Seat; seats: [SeatInfo | null, SeatInfo | null] };
const points = (n: number) => n.toLocaleString('en-US');
const delta = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + points(Math.abs(n));

function renderBalance(target: HTMLElement, board: Standings) {
  const b = board.extension as ArenaBalance | undefined;
  if (!b) return;
  target.innerHTML = `<section class="arena-fund">
    <div class="arena-totals">
      <div><small>CREDITS</small><b>${points(b.available)}</b></div>
      <div><small>JACKPOT</small><b>${points(b.jackpot)}</b></div>
      <div><small>PRIZE POOL</small><b>${points(b.seasonPool)}</b></div>
    </div>
    <div class="arena-lines"></div>
    <p>Room credits · No cash value</p>
    ${document.querySelector('[data-docs="start"]') ? '' : `<details><summary>How do credits work?</summary>
      <p>Start with 1,000 credits. Free and staked wins earn the same cups. Both players must choose the same stake and press Ready. Rematches are free.</p>
      <p>A complete win pays 97% of the pot. The jackpot, fighter pool and clan pool get 1% each. Only the winner gets a server draw. Sepolia tournaments are separate.</p>
      <p>Draws and void games return both stakes. After one full round a forfeit pays the other player the pot without a draw or fee.</p>
      <p>At month end the top 10 fighters and top 3 clans split their pools by rank. Win a full ranked duel to qualify. For a clan share, win for it and be a member when the month ends. With no eligible winners the pool rolls over.</p>
    </details>`}
  </section>`;
  const lines = target.querySelector('.arena-lines')!;
  const add = (text: string, tone = '') => {
    const line = document.createElement('div');
    line.className = tone;
    line.textContent = text;
    lines.append(line);
  };
  if (b.seasonPool) add(`Fighters ${points(b.fighterPool)} · Clans ${points(b.clanPool)}`);
  if (b.reserved) add(`${points(b.reserved)} held for a duel`, 'arena-cost');
  for (const p of b.prizes) add(`${p.season} · ${p.kind === 'player' ? 'Fighter' : 'Clan'} #${p.rank} · +${points(p.amount)} credits`, 'arena-gain');
  if (b.recent.length) {
    const history = document.createElement('details');
    history.innerHTML = '<summary>Recent duels</summary>';
    for (const r of b.recent) {
      const row = document.createElement('p');
      row.textContent = `#${r.matchId.slice(0,8)} · ${r.stake} each · ${describe(r)}` +
        (r.roll === null ? '' : ` · Server roll ${r.roll} / ${DRAW_SIZE}. Hit below ${quote(r.stake).threshold}.`);
      history.append(row);
    }
    lines.append(history);
  }
}

function describe(r: ArenaReceipt) {
  switch (r.result) {
    case 'unmatched': return 'Different stakes · Played free';
    case 'ineligible': return 'Unranked duel · Played free';
    case 'unavailable': return 'Stake unavailable · Played free';
    case 'recovered': return 'Room restarted · Stake returned';
    case 'refund': return `${r.stake} credits returned · No fee`;
    default: return `${delta(r.net)} credits${r.result === 'forfeit' ? ' · Forfeit' : ''}${r.bonus && r.net > 0 ? ' incl. ' + points(r.bonus) + ' jackpot' : ''} · ${points(r.balance)} left`;
  }
}

function showResult(award: CupResult) {
  const r = award.extension as ArenaReceipt | undefined;
  if (!r) return;
  const over = !document.getElementById('screen-over')?.hidden;
  const host = document.getElementById(over ? 'league-over' : 'league-shift');
  if (!host) return;
  const receipt = document.createElement('span');
  receipt.className = 'arena-result' + (r.bonus && r.net > 0 ? ' arena-hit' : r.net > 0 ? ' arena-gain' : r.net < 0 ? ' arena-cost' : '');
  receipt.textContent = describe(r);
  if (r.result === 'paid' && r.roll !== null) {
    const proof = document.createElement('small');
    const q = quote(r.stake);
    proof.textContent = `Server roll ${r.roll} · Jackpot below ${q.threshold}`;
    receipt.append(proof);
  }
  receipt.setAttribute('role','status');
  host.append(receipt);
}

function installLobby() {
  const root = document.getElementById('screen-lobby')!;
  const ready = document.getElementById('btn-lobby-ready') as HTMLButtonElement;
  const block = document.createElement('div');
  block.id = 'arena-stakes';
  block.hidden = true;
  ready.before(block);
  let lobby: Lobby | null = null, balance: ArenaBalance | undefined;
  let selection: Stake = 0, generation = 0;
  const reset = () => {
    generation++;
    lobby = null;
    balance = undefined;
    selection = 0;
    block.hidden = true;
    ready.textContent = 'READY';
  };
  // A new guest in the same room requires fresh consent. A normal Ready update keeps it.
  new MutationObserver(() => {
    if (lobby && (root.hidden || !root.classList.contains('paired'))) reset();
  }).observe(root, { attributes: true, attributeFilter: ['hidden', 'class'] });

  function render() {
    if (!lobby || !balance) return;
    const { seat, seats } = lobby;
    const me = seats[seat]!, other = seats[1-seat]!;
    const offered = cleanStake(other.choice);
    if (me.ready) selection = cleanStake(me.choice);
    else if ((other.ready && selection !== offered) || selection > balance.available || balance.reserved) selection = 0;
    const q = quote(selection);
    block.hidden = false;
    block.innerHTML = `<div class="arena-caption">
        <span>${points(balance.available)} CREDITS</span>
        <b>JACKPOT <strong>${points(balance.jackpot)}</strong></b>
        <span class="arena-offer"></span>
      </div>
      <div class="arena-options" role="group" aria-label="Your stake in room credits"></div>
      <div aria-live="polite" class="arena-quote"></div>
      <div class="arena-hint"></div>`;
    block.querySelector('.arena-offer')!.textContent = other.ready
      ? (offered ? 'RIVAL · ' + offered : 'RIVAL · FREE') : 'STAKE';
    for (const stake of STAKES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = !!me.ready || (!!stake && (stake > balance.available || !!balance.reserved || (!!other.ready && stake !== offered)));
      button.setAttribute('aria-pressed',String(stake === selection));
      button.textContent = stake ? String(stake) : 'FREE';
      button.dataset.stake = String(stake);
      button.dataset.bfTip = stake
        ? `Both players must match. A draw returns your ${stake} credits.`
        : 'Earn the same cups without risking credits.';
      if (other.ready && offered === stake && stake) button.classList.add('arena-offered');
      button.onclick = () => {
        selection = stake;
        render();
        block.querySelector<HTMLButtonElement>(`[data-stake="${stake}"]`)?.focus({preventScroll:true});
      };
      block.querySelector('.arena-options')!.append(button);
    }
    block.querySelector('.arena-quote')!.innerHTML = selection
      ? `<b class="arena-gain">Win +${q.payout - selection}</b> · <b class="arena-cost">Lose −${selection}</b> · Jackpot <b class="arena-odds">${(100*q.threshold / DRAW_SIZE).toFixed(2)}%</b> on win`
      : !block.querySelector('.arena-options button:enabled:not([data-stake="0"])') ? 'Free play · No credits at risk'
      : other.ready && offered ? `Match ${offered} credits or play free` : 'Match stakes or play free';
    const limited = selection > 0 && balance.available < selection * 5;
    block.querySelector('.arena-hint')!.textContent = !selection ? 'No cash value · Free rematches' :
      `${q.pot} pot · ${q.payout} payout · 3% to prizes · No cash value. Forfeit after round 1 loses your stake.` +
      (limited ? ' Under 5 entries left. Consider free play.' : '');
    ready.textContent = selection ? `READY · ${selection} CREDITS` : 'READY · FREE';
  }

  window.addEventListener('bf:league-lobby', event => {
    const data = (event as CustomEvent<Lobby>).detail;
    const a = data.seats[0]?.league, b = data.seats[1]?.league;
    if (a?.confirmed !== undefined && a.confirmed === b?.confirmed) {
      const note = document.createElement('div');
      note.id = 'arena-confirmed';
      note.setAttribute('role', 'status');
      note.textContent = a.confirmed ? `${a.confirmed} credits each · ${2 * a.confirmed} in play` : 'No credits held · Playing free';
      document.getElementById(note.id)?.remove();
      document.body.append(note);
      window.setTimeout(() => note.remove(), 3100);
      reset();
      return;
    }
    if (!a || !b || a.unranked || b.unranked || (a.clan && a.clan === b.clan) || serverUrl() !== leagueUrl()) return reset();
    if (lobby?.code === data.code && lobby.seat === data.seat) {
      lobby = data;
      render();
      return;
    }
    reset();
    lobby = data;
    const ticket = generation;
    void leagueRequest({op:'view'}).then(board => {
      if (generation !== ticket) return;
      balance = board.extension as ArenaBalance | undefined;
      render();
    }).catch(() => { /* A slow or unavailable leaderboard must never block free play. */ });
  });
  window.addEventListener('bf:league-ready', event => {
    if (!lobby || !balance || !selection || root.hidden || !root.classList.contains('paired')) return;
    (event as CustomEvent<{choice?: number}>).detail.choice = selection;
    selection = 0;
  });
}

installLobby();
window.addEventListener('bf:league-season', event => {
  const {target, board} = (event as CustomEvent<{target: HTMLElement; board: Standings}>).detail;
  renderBalance(target, board);
  const demo = document.createElement('a');
  demo.className = 'arena-demo';
  demo.href = '?duel=10';
  demo.target = '_blank';
  demo.rel = 'noopener';
  demo.textContent = 'Replay a sealed Sepolia jackpot ↗';
  target.append(demo);
  if (import.meta.env?.VITE_DUEL_ARENA) void import('./cup-panel').then(({mountTournament}) => {
    if (target.isConnected) mountTournament(target);
  });
});
window.addEventListener('bf:league-result', event => showResult((event as CustomEvent<{award: CupResult}>).detail.award));
