import { avatar, icon, shield, type Icon } from './emblems';
import { solarCrownPreview } from './skin';
import { RULES, type Fighter, type FighterProfile, type Standings } from './types';

// Secret League is the only ranking (Alex, 2026-12-14). Profiles and clans stay; the monthly Cups standings,
// season prizes, ranks and rules screen are retired from this panel.
export const TABS = ['Fighters', 'Clans'] as const;
export type Tab = typeof TABS[number];
export type Place = {
  tab: Tab; fighterId?: number; clanId?: number; filter?: string; scroll?: number; focus?: string;
};
export type Editor = 'rename' | 'create' | 'leave' | null;
export const esc = (text: string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
export const delta = (n: number) => n > 0 ? `+${n}` : n === 0 ? '0' : `−${-n}`;
export const cupChange = (n: number) => n === 0 ? '0' :
  `<span class="${n > 0 ? 'lg-gain' : 'lg-cost'}">${delta(n)}</span>`;
const queue = (p: Fighter) => p.queued ? '<i class="lg-queued" title="In queue" role="img" aria-label="In queue"></i>' : '';
const picture = (p: Fighter) => `<span class="lg-picture">${avatar(p.id,!!p.equipped)}${queue(p)}</span>`;
export const tool = (action: string, label: string, mark: Icon, cls = '') =>
  `<button class="lg-tool ${cls}" type="button" data-action="${action}" aria-label="${label}" data-bf-tip="${label}">${icon(mark)}</button>`;

function entry(op: 'rename'|'create'|'search', label: string, value = '') {
  const search = op === 'search';
  return `<form data-op="${op}"><input aria-label="${label}" placeholder="${label}" value="${esc(value)}" autocomplete="off"
    maxlength="16" ${search ? 'type="search"' : 'required minlength="3"'}>
    <button type="submit" aria-label="${search ? 'Search' : op === 'create' ? 'Create clan' : 'Save'}" class="lg-tool lg-apply">${icon(search ? 'search' : 'done')}</button>
    ${tool('cancel','Cancel','close')}</form>`;
}

function playerRow(p: Fighter, me: number, roster = false) {
  const clan = p.clanId && p.clan && !roster ? `<small>${shield(p.clanId)}${esc(p.clan)}</small>` : '';
  return `<li><button class="lg-row ${p.id === me ? 'lg-you' : ''}" data-player="${p.id}">
    ${picture(p)}<span class="lg-person"><b>${esc(p.name)}</b>${clan}</span>
    ${p.equipped ? solarCrownPreview : ''}${icon('next')}</button></li>`;
}

export function footer({me, waiting}: Standings, custom: boolean) {
  return `<footer><button data-player="${me.id}" class="lg-self" aria-label="My profile">
    ${picture(me)}<span class="lg-person"><b>${esc(me.name)}</b><small>My profile</small></span>${icon('next')}</button>
    ${custom ? '<small>Custom room</small>' : `<button class="lg-primary" data-action="queue">Find a rival${waiting ? `<span class="lg-count" title="In queue"> ${waiting}</span>` : ''}</button>`}</footer>`;
}

export function navigation({tab,filter}: Place, board: Standings, edit: Editor) {
  return `<nav aria-label="Profiles and clans">
    ${TABS.map(t => `<button data-tab="${t}" aria-pressed="${t===tab}">${t}</button>`).join('')}
    ${tool('search','Find a '+(tab==='Fighters'?'fighter':'clan'),'search',filter !== undefined?'lg-on':'')}
  </nav>
  ${edit==='create' ? entry('create','Clan name') : filter !== undefined ? entry('search',tab==='Fighters'?'Find a fighter':'Find a clan',filter) : ''}
  ${tab === 'Clans' && !edit && filter === undefined ?
    (board.me.clanId ? `<button class="lg-shortcut" data-clan="${board.me.clanId}">${shield(board.me.clanId)}My clan ${icon('next')}</button>` :
    `<button class="lg-shortcut" data-action="create">${icon('plus')}Create clan</button>`) : ''}`;
}

export function ladder(board: Standings, place: Place) {
  const { me, players, clans } = board;
  if (place.tab === 'Fighters') {
    return `<ol>${players.map(p => playerRow(p,me.id)).join('')}</ol>` +
      (!players.length ? '<p class="lg-empty">No fighters found</p>' :
      players.length === 1 && players[0].id === me.id && !place.filter ?
        `<button class="lg-invite" data-action="invite">${icon('people')} Invite a friend</button>` : '');
  }
  return `<ol>${clans.map(c => `<li><button class="lg-row ${c.id===me.clanId?'lg-you':''}" data-clan="${c.id}">
      ${shield(c.id)}<span class="lg-person"><b>${esc(c.name)}</b><small>${icon('people')}${c.count}/${RULES.seats}</small></span>
      ${icon('next')}</button></li>`).join('')}</ol>
    ${!clans.length ? `<p class="lg-empty">${place.filter ? 'No clans found' : 'Start the first clan'}</p>` : ''}`;
}

export function clanPage(board: Standings, detail: NonNullable<Standings['detail']>, confirm: boolean) {
  const {clan:c, members} = detail;
  const own = c.id === board.me.clanId;
  const action = own ? `<button data-action="leave" class="lg-quiet">Leave</button>` :
    board.me.clanId ? '<small>Already in a clan</small>' : c.count >= RULES.seats ? '<small>Full</small>' :
    `<button class="lg-primary" data-join="${c.id}">Join</button>`;
  return `<article class="lg-hero lg-clan">${shield(c.id)}
      <div><h3>${esc(c.name)}</h3></div>${confirm?'':action}</article>
    ${confirm?`<section class="lg-confirm"><p>${c.count === 1 ? 'You’re the last member. Close this clan?' : 'Leave this clan?'}</p>
      <button data-action="cancel">Stay</button><button class="lg-danger" data-action="confirm-leave">${c.count===1?'Close clan':'Leave'}</button></section>`:''}
    <h4 class="lg-section">Members <span>${c.count}/${RULES.seats}</span></h4>
    <ol>${members.map(p => playerRow(p,board.me.id,true)).join('')}</ol>`;
}

export function fighterPage(board: Standings, info: FighterProfile, editing: boolean) {
  const {player:p} = info;
  const own = board.me.id === p.id;
  const clan = p.clanId && p.clan ? `<button class="lg-member" data-clan="${p.clanId}">${shield(p.clanId)}
      <span class="lg-person"><b>${esc(p.clan)}</b><small>Clan</small></span>${icon('next')}</button>`
    : own ? `<button class="lg-shortcut" data-tab="Clans">${shield(0)}Find a clan ${icon('next')}</button>` : '';
  return `<article class="lg-hero lg-profile">${picture(p)}<div>
    <div class="lg-name"><h3>${esc(p.name)}</h3>${own ? tool('rename','Edit name','edit') : ''}</div>
    ${p.queued?'<div class="lg-summary"><small>In queue</small></div>':''}
    </div></article>
    ${editing && own ? entry('rename','Fighter name',p.name) : ''}
    ${clan}
    ${info.sealed ? `<div class="lg-line"><span>Sealed duels</span><b>${info.sealed.wins} wins · ${info.sealed.played} played</b></div>` : ''}
    ${own ? '<div id="league-extension"></div>' : ''}
    ${own && board.recent.length ? `<section class="lg-recent"><h4 class="lg-section">Last fights</h4>
      ${board.recent.map(r => `<div class="lg-line"><span>${esc(r.rival)}</span><b class="${r.result}">${r.result.toUpperCase()}</b></div>`).join('')}</section>`:''}`;
}
