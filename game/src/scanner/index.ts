import { installTooltips } from '../ui/tooltips';
import { Archive, address } from './network';
import type { Fight } from './history';
import { addressLink, date, detail, row, searchMatches, svg, transactions } from './view';
import '../flow/v4/fonts.css';
import './scanner.css';

document.title = 'Match scanner · BLIND FIGHT';
const archive = new Archive();
const filters = ['Settled', 'All', 'Duels', 'Builds'] as const;
type Filter = (typeof filters)[number];
let filter: Filter = 'Settled';
let matches: Fight[] = [];
const requestedId = new URLSearchParams(location.search).get('scanner') ?? '';
let selected = /^[1-9]\d{0,77}$/.test(requestedId) ? requestedId : '';
let busy = false;

document.body.insertAdjacentHTML(
  'beforeend',
  `
  <header><div class="wrap"><a href="./" class="logo">BLIND <em>FIGHT</em></a>
    <span class="division">/</span><strong>Scanner</strong>
    <div class="right">${addressLink(address, '<i class="dot"></i>Sepolia', 'net')}
    <a href="./" class="back" aria-label="Back to game">${svg('left')} Back to game</a></div>
  </div></header>
  <main class="wrap">
    <div class="top"><h1>Match history</h1><span class="date"></span>
    <button id="refresh" aria-label="Refresh matches" data-bf-tip="Refresh from Sepolia">${svg('refresh')}</button></div>
    <div class="toolbar"><div class="tabs" role="group" aria-label="Filter matches">
      ${filters.map((name) => `<button data-filter="${name}" aria-pressed="${filter === name}">${name}</button>`).join('')}
    </div><label>${svg('search')}<input type="search" aria-label="Find match" placeholder="Match, address or card"></label></div>
    <div id="notice" role="status"></div>
    <div class="split"><aside aria-label="Matches"></aside><article aria-label="Selected match"></article></div>
    <button id="older" hidden>Load older matches</button>
    <footer>Sepolia · D5 &nbsp; ${addressLink(address)}
      <details><summary>Credits</summary>Card icons made by Lorc, Delapouite, Sbed, Skoll, Caro Asercion and Carl Olsen.
      Available on <a href="https://game-icons.net">game-icons.net</a> under <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Icons are recoloured and cropped.
      Titan One, Inter and Nunito are under the SIL Open Font License.</details>
    </footer>
  </main>
  <dialog aria-labelledby="tx-title"></dialog>`,
);
installTooltips();
const get = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const search = get<HTMLInputElement>('input');
const list = get('aside');
const article = get('article');
const dialog = get<HTMLDialogElement>('dialog');
const notice = get('#notice');
const older = get<HTMLButtonElement>('#older');
const refresh = get<HTMLButtonElement>('#refresh');

function select(match: Fight) {
  selected = match.id;
  history.replaceState(null, '', '?scanner=' + selected);
  for (const item of list.querySelectorAll<HTMLButtonElement>('[data-id]')) {
    item.setAttribute('aria-pressed', String(item.dataset.id === selected));
  }
  const active = list.querySelector<HTMLElement>('[aria-pressed=true]');
  if (active) {
    const bounds = list.getBoundingClientRect(),
      rect = active.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) list.scrollTop += rect.top - bounds.top - 6;
    if (rect.left < bounds.left || rect.right > bounds.right) list.scrollLeft += rect.left - bounds.left - 6;
  }
  article.innerHTML = detail(match);
  get('.date').textContent = date(match.created);
}

function render() {
  const term = search.value.trim().toLowerCase().replace(/^#/, '');
  const shown = matches.filter(
    (m) =>
      (filter === 'All' ||
        (filter === 'Settled' && m.result) ||
        (filter === 'Duels' && m.duel) ||
        (filter === 'Builds' && m.deal?.builds)) &&
      searchMatches(m, term),
  );
  for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-filter]')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.filter === filter));
  }
  article.hidden = !shown.length;
  get('.split').classList.toggle('empty', !shown.length);
  if (!shown.length) {
    list.innerHTML =
      '<div class="no-results">' +
      (filter === 'Builds' && !term ? 'No recorded builds yet.' : 'No matching fights.') +
      ' <button data-clear>Show all</button></div>';
    get('.date').textContent = '';
    return;
  }
  list.innerHTML = shown.map((m) => row(m, m.id === selected, filter === 'Builds')).join('');
  select(shown.find((m) => m.id === selected) ?? shown[0]);
}

async function load(append = false) {
  if (busy) return;
  busy = older.disabled = refresh.disabled = true;
  notice.textContent = 'Reading Sepolia…';
  try {
    const results = await archive.load(append);
    const initial = !matches.length;
    matches = results;
    older.hidden = !archive.older;
    const requested = matches.find((m) => m.id === selected);
    if (initial && (!matches.some((m) => m.result) || (requested && !requested.result))) filter = 'All';
    const missing = initial && selected && !requested;
    notice.textContent = missing
      ? 'Match not found in the loaded blocks.'
      : matches.length
        ? ''
        : 'No matches in these blocks.';
    get('.split').hidden = !matches.length;
    if (matches.length) render();
  } catch {
    notice.innerHTML =
      'Sepolia unavailable. ' +
      (matches.length ? 'Showing the previous results. ' : '') +
      '<button data-retry>Try again</button>';
    get<HTMLButtonElement>('[data-retry]').onclick = () => void load(append);
  } finally {
    busy = older.disabled = refresh.disabled = false;
  }
}

get('.split').hidden = true;
refresh.onclick = () => void load();
older.onclick = () => void load(true);
search.oninput = render;
get('main').addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!button) return;
  const d = button.dataset;
  if (d.filter || 'clear' in d) {
    if ('clear' in d) search.value = '';
    filter = (d.filter as Filter) ?? 'All';
    render();
  }
  if (d.id) select(matches.find((m) => m.id === d.id)!);
  if ('txs' in d) {
    dialog.innerHTML = transactions(matches.find((m) => m.id === selected)!);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
});
dialog.onclick = (e) => {
  if (e.target === dialog || (e.target as Element).closest('[data-close]')) dialog.close();
};
void load();
