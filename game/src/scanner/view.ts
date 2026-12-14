import { ETHERSCAN } from '../chain/config';
import { practiceArt } from '../flow/v4/practice-art';
import { CARD_BY_ID } from '../sim/carddata';
import { cardLabel, cardCopy } from '../flow/card-copy';
import type { Fight, Tx } from './history';

const paths = {
  cup: 'M8 3h8v6q0 6-4 6t-4-6V3ZM8 5H3q0 7 6 7M16 5h5q0 7-6 7M12 15v5m-4 1h8',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
  left: 'M19 12H5m6-6-6 6 6 6',
  ext: 'M6 18 18 6M6 6h12v12',
  down: 'm6 9 6 6 6-6',
  chain: 'm12 3 8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 5 8-5m-8 5V21',
  stack: 'm3 7 9-4 9 4-9 4ZM3 12l9 4 9-4M3 17l9 4 9-4',
  close: 'm6 6 12 12M6 18 18 6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.2',
  refresh: 'M20 10a8 8 0 1 0-.7 6M20 4v6h-6',
};
export const svg = (name: keyof typeof paths) =>
  `<svg class="s" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const icons = import.meta.glob('../flow/v4/assets/icons/game-icons/{upg_,cur_}*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const escapeAttr = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const short = (x: string) => x.slice(0, 6) + '…' + x.slice(-4);
const time = (t: Tx) => (t.time ? new Date(t.time * 1000).toISOString().slice(11, 16) + ' UTC' : '#' + t.block);
export const date = (t: Tx) =>
  t.time
    ? new Date(t.time * 1000).toLocaleDateString('en-GB', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';
const tip = (label: string, text: string) =>
  `<button type="button" class="info" aria-label="${label}" data-tip-button data-bf-tip="${escapeAttr(text)}">${svg('info')}</button>`;
const link = (path: string, html: string, cls: string, hint: string) =>
  `<a href="${ETHERSCAN}/${path}" class="${cls}" target="_blank" rel="noopener noreferrer" data-bf-tip="${escapeAttr(hint)}">${html}</a>`;
const tx = (t: Tx, html: string, cls = '', hint = t.label + ' · Open on Etherscan') =>
  link('tx/' + t.hash, html, cls, hint);
export const addressLink = (x: string, html = short(x), cls = 'mono') =>
  link('address/' + x, html + ' ' + svg('ext'), cls, x + ' · Etherscan');
const avatar = (i: number) => `<i class="face c${i}" aria-hidden="true"></i>`;
const label = (m: Fight, i: number) => (m.duel ? (i ? 'Player B' : 'Player A') : i ? 'Bot' : 'Player');
const mode = (m: Fight) => (m.duel ? 'FHE Duel' : 'vs Bot');
const score = (m: Fight, i: number) => m.rounds.filter((r) => r.winner === i).length;
const winner = (m: Fight) =>
  m.result ? (m.result.outcome ? label(m, m.result.outcome - 1) : 'Draw') : m.closed ? 'Closed' : 'Pending';
const isWin = (m: Fight) => !!m.result?.outcome;

export function searchMatches(m: Fight, term: string) {
  if (!term) return true;
  if (/^\d+$/.test(term)) return m.id === term;
  const cards = m.deal?.builds ?? m.deal?.pools ?? [];
  return [
    mode(m),
    winner(m),
    ...m.seats,
    ...m.transactions.map((t) => t.hash),
    ...cards.flat().map((id) => (id ? cardLabel(CARD_BY_ID[id]) : '')),
  ].some((x) => x.toLowerCase().includes(term));
}

export function row(m: Fight, selected: boolean, builds: boolean) {
  const started = m.created.time ? new Date(m.created.time * 1000) : null;
  const stamp =
    started && started.toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10)
      ? started.toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short', day: 'numeric' })
      : time(m.created);
  const sides = m.deal?.builds;
  const image =
    builds && sides
      ? `<span class="preview">${sides[0].map(cardIcon).join('')}</span>`
      : `<span class="mini">${avatar(0)}${avatar(1)}</span>`;
  return `<button type="button" class="row" aria-pressed="${selected}" data-id="${m.id}">
    ${image}<span><b>${mode(m)} <span class="id">#${m.id}</span></b>
    <small>${builds ? m.deal?.source : stamp} · ${score(m, 0)} – ${score(m, 1)}</small></span>
    <span class="winner ${isWin(m) ? 'c' + (m.result!.outcome - 1) : ''}">${isWin(m) ? svg('cup') : ''}${winner(m)}</span>
  </button>`;
}

function seat(m: Fight, i: number) {
  const profile =
    i && !m.duel
      ? tx(m.created, 'CPU ' + svg('ext'), 'mono', 'Bot opponent · Match creation on Etherscan')
      : addressLink(m.seats[i]);
  return `<div class="seat c${i}">${avatar(i)}<b>${label(m, i)}</b>${profile}</div>`;
}
function rounds(m: Fight) {
  return Array.from({ length: 6 }, (_, i) => {
    const r = m.rounds[i];
    if (!r) return `<i>R${i + 1} · —</i>`;
    const name = r.winner === 2 ? 'Draw' : label(m, r.winner);
    return tx(
      r,
      `<b>R${i + 1}</b><span>${m.duel ? name.replace('Player ', '') : name} ${svg('ext')}</span>`,
      'c' + r.winner,
      `Round ${i + 1} report on Sepolia · ${name} · Open on Etherscan`,
    );
  }).join('');
}
function cardIcon(id: string | null) {
  if (!id) return '';
  return `<i aria-hidden="true" class="tile ${id.startsWith('cur_') ? 'curse' : ''}">${icons['../flow/v4/assets/icons/game-icons/' + id + '.svg'] ?? practiceArt(id)}</i>`;
}
function builds(m: Fight) {
  const d = m.deal;
  if (!d) return '<div class="muted">Awaiting public deal</div>';
  const hint =
    d.source === 'Replay'
      ? 'These builds come from the public replay.'
      : d.builds
        ? 'These builds are saved on this device.'
        : 'These are the two power offers and the curse offer published on Sepolia. Client bonuses and player choices are not recorded on-chain.';
  const labels = d.source === 'Replay' ? ['R3', 'R4', 'R5']
    : d.source === 'This device' ? ['R4', 'R5', 'R6'] : ['Power I', 'Curse', 'Power II'];
  const lines = (d.builds ?? d.pools)
    .map((ids, i) => {
      const name = d.builds ? avatar(i) + label(m, i) : labels[i];
      const cards = ids
        .map((id, j) => {
          if (!id) return '<span class="pick muted">Skipped</span>';
          const card = CARD_BY_ID[id];
          const text = `${labels[d.builds ? j : i]} · ${cardLabel(card)}. ${cardCopy(card, false)} Open the public deal on Etherscan.`;
          return tx(d, cardIcon(id) + '<span>' + cardLabel(card) + '</span>', 'pick', text);
        })
        .join('');
      return `<div class="buildline"><b class="${d.builds ? 'c' + i : ''}">${name}</b><div class="cards">${cards}</div></div>`;
    })
    .join('');
  return `<div class="section-title"><h3>${svg('stack')}${d.builds ? 'Combat builds' : 'Public offers'}
    ${tip('About these cards', hint + ' Card links open the public deal on Etherscan. Secret cards stay private.')}</h3>
    ${tx(d, 'Public deal ' + svg('ext'), 'muted')}</div>${lines}`;
}
export function detail(m: Fight) {
  const event = m.result ?? m.closed ?? m.transactions.at(-1)!;
  const verdict = isWin(m) ? svg('cup') + winner(m) + ' wins' : winner(m);
  return `<div class="heading">${tx(m.created, 'Match #' + m.id + ' ' + svg('ext'))}<span>${mode(m)} · ${time(m.created)}</span></div>
    <div class="versus">${seat(m, 0)}${seat(m, 1)}
    <div class="mid"><span class="victory">${verdict}</span>
      <div class="score">${score(m, 0)} <i>–</i> ${score(m, 1)}</div>
      <small>Rounds won ${tip('How scoring works', 'Round wins are public. Secret cards also affect the final result. Only the contract settlement decides the winner.')}</small>
      ${m.result ? tx(m.result, 'Settlement ' + svg('ext'), 'settlement', 'On-chain result, not a combat replay. Open on Etherscan.') : ''}
    </div></div>
    <div class="tracks">${rounds(m)}</div>
    <section>${builds(m)}</section>
    <div class="txbar"><button type="button" data-txs aria-haspopup="dialog">${svg('chain')}${m.transactions.length} transaction${m.transactions.length === 1 ? '' : 's'} ${svg('down')}</button>
      ${m.result ? '' : tx(event, (m.closed ? 'Closure' : 'Latest TX') + ' ' + svg('ext'), 'action')}</div>`;
}
export function transactions(m: Fight) {
  return (
    `<div class="heading" id="tx-title">Match #${m.id} · Transactions<button autofocus aria-label="Close" data-close>${svg('close')}</button></div>` +
    m.transactions
      .map(
        (t) =>
          `<div class="tx">${tx(t, t.label + ' ' + svg('ext'))}${link('block/' + t.block, '#' + t.block.toLocaleString('en-US') + ' ' + svg('ext'), 'mono', 'Block on Etherscan')}</div>`,
      )
      .join('')
  );
}
