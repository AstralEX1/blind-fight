import { avatar, banner, cup, icon, shield, type Icon } from './emblems';
import { solarCrownPreview } from './skin';
import { RULES, TIERS, type Fighter, type FighterProfile, type Standing, type Standings } from './types';

export const TABS = ['Fighters', 'Clans', 'Season'] as const;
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
const score = (n: number) => `<strong class="lg-score">${cup}${n}</strong>`;
const rank = (n: number) => `<span class="lg-rank" data-rank="${n}">#${n}</span>`;
const queue = (p: Fighter) => p.queued ? '<i class="lg-queued" title="In queue" role="img" aria-label="In queue"></i>' : '';
const tierFor = (p: Fighter) => TIERS.filter(t => t.at <= p.cups).length - 1;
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
    ${rank(p.rank)}${picture(p)}<span class="lg-person"><b>${esc(p.name)}</b>${clan}</span>
    ${p.equipped ? solarCrownPreview : ''}${score(p.cups)}${icon('next')}</button></li>`;
}

export function footer({me, waiting}: Standings, custom: boolean) {
  return `<footer><button data-player="${me.id}" class="lg-self" aria-label="My profile">
    ${picture(me)}<span class="lg-person"><b>${esc(me.name)}</b><small>${rank(me.rank)} ${score(me.cups)}</small></span>${icon('next')}</button>
    ${custom ? '<small>Custom room</small>' : `<button class="lg-primary" data-action="queue">Find a rival${waiting ? `<span class="lg-count" title="In queue"> ${waiting}</span>` : ''}</button>`}</footer>`;
}

export function navigation({tab,filter}: Place, board: Standings, edit: Editor) {
  return `<nav aria-label="League">
    ${TABS.map(t => `<button data-tab="${t}" aria-pressed="${t===tab}">${t}</button>`).join('')}
    ${tab === 'Season' ? tool('rules','Season rules','info') : tool('search','Find a '+(tab==='Fighters'?'fighter':'clan'),'search',filter !== undefined?'lg-on':'')}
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
      ${rank(c.rank)}${shield(c.id)}<span class="lg-person"><b>${esc(c.name)}</b><small>${icon('people')}${c.count}/${RULES.seats}</small></span>
      ${c.banners ? '<span class="lg-awarded">'+banner(1)+'</span>' : ''}${score(c.cups)}${icon('next')}</button></li>`).join('')}</ol>
    ${!clans.length ? `<p class="lg-empty">${place.filter ? 'No clans found' : 'Start the first clan'}</p>` : ''}`;
}

function record(s: Pick<Standing,'wins'|'losses'|'draws'>) {
  const played = s.wins+s.losses+s.draws;
  return `<dl class="lg-record"><div><dt>Wins</dt><dd>${s.wins}</dd></div><div><dt>Losses</dt><dd>${s.losses}</dd></div>
    <div><dt>Draws</dt><dd>${s.draws}</dd></div><div><dt>Win rate</dt><dd>${played ? Math.round(100*s.wins/played)+'%' : '—'}</dd></div></dl>`;
}

export function clanPage(board: Standings, detail: NonNullable<Standings['detail']>, confirm: boolean) {
  const {clan:c, members, banners} = detail;
  const own = c.id === board.me.clanId;
  const action = own ? `<button data-action="leave" class="lg-quiet">Leave</button>` :
    board.me.clanId ? '<small>Already in a clan</small>' : c.count >= RULES.seats ? '<small>Full</small>' :
    `<button class="lg-primary" data-join="${c.id}">Join</button>`;
  return `<article class="lg-hero lg-clan">${shield(c.id)}
      <div><h3>${esc(c.name)}</h3><div class="lg-summary">${rank(c.rank)}${score(c.cups)}</div></div>${confirm?'':action}</article>
    ${confirm?`<section class="lg-confirm"><p>${c.count === 1 ? 'You’re the last member. Close this clan?' : 'Leave this clan? Its cups stay here.'}</p>
      <button data-action="cancel">Stay</button><button class="lg-danger" data-action="confirm-leave">${c.count===1?'Close clan':'Leave'}</button></section>`:''}
    ${banners.length?`<div class="lg-banners">${banners.map(b=>`<span>${banner(b.rank)} #${b.rank} · ${b.season}</span>`).join('')}</div>`:''}
    <h4 class="lg-section">Members <span>${c.count}/${RULES.seats}</span></h4>
    <ol>${members.map(p => playerRow(p,board.me.id,true)).join('')}</ol>
    <details><summary>Season record</summary>${record(c)}<small>${c.banners} banners</small></details>`;
}

export function fighterPage(board: Standings, info: FighterProfile, editing: boolean) {
  const {player:p, prizes, career, contribution} = info;
  const own = board.me.id === p.id;
  const tier = tierFor(p), next = TIERS[tier+1];
  const progress = next ? (p.cups-TIERS[tier].at)/(next.at-TIERS[tier].at)*100 : 100;
  const best = prizes[0];
  const clan = p.clanId && p.clan ? `<button class="lg-member" data-clan="${p.clanId}">${shield(p.clanId)}
      <span class="lg-person"><b>${esc(p.clan)}</b><small>${info.contributionPartial ? 'Recorded contribution' : 'Season contribution'}</small></span>
      <span class="lg-score">${cup}${cupChange(contribution)}</span>${icon('next')}</button>`
    : own ? `<button class="lg-shortcut" data-tab="Clans">${shield(0)}Find a clan ${icon('next')}</button>` : '';
  return `<article class="lg-hero lg-profile">${picture(p)}<div>
    <div class="lg-name"><h3>${esc(p.name)}</h3>${own ? tool('rename','Edit name','edit') : ''}</div>
    <div class="lg-summary">${rank(p.rank)}${score(p.cups)}${p.queued?'<small>In queue</small>':''}</div>
    <div class="lg-meter"><i style="width:${progress}%"></i></div>
    <small class="lg-tier">${TIERS[tier].name} ${next ? `<span>${next.at} · ${next.name}</span>` : ''}</small>
    </div></article>
    ${editing && own ? entry('rename','Fighter name',p.name) : ''}
    ${clan}<h4 class="lg-section">This season</h4>${record(p)}
    <h4 class="lg-section">Career <span>Best ${score(career.bestCups)}</span></h4>${record(career)}
    ${info.sealed ? `<div class="lg-line"><span>Sealed duels</span><b>${info.sealed.wins} wins · ${info.sealed.played} played</b></div>` : ''}
    ${best ? `<section class="lg-earned">${solarCrownPreview}<div><b>Solar Crown</b><small>#${best.rank} · ${best.season}</small></div>
      ${own?equip(p):''}</section>`:''}
    ${prizes.length>1 ? `<details><summary>Season finishes</summary>${prizes.map(pr=>`<div class="lg-line">${rank(pr.rank)} ${pr.season} ${score(pr.cups)}</div>`).join('')}</details>` : ''}
    ${own && board.recent.length ? `<section class="lg-recent"><h4 class="lg-section">Last fights</h4>
      ${board.recent.map(r => `<div class="lg-line"><span>${esc(r.rival)}</span><b class="${r.result}">${r.result.toUpperCase()} ${delta(r.delta)}</b></div>`).join('')}</section>`:''}`;
}

const equip = (p: Fighter) => `<button class="lg-primary" data-action="equip">${p.equipped ? 'Unequip' : 'Equip'}</button>`;
export function season(board: Standings) {
  const {me, prizes, podium} = board;
  return `<div class="lg-rewards">
    <article>${solarCrownPreview}<div><small>Top ${RULES.playerPrizes} fighters</small><h3>Solar Crown</h3>${prizes.length ? equip(me) : ''}</div></article>
    <article>${banner(1)}<div><small>Top ${RULES.clanPrizes} clans</small><h3>Victory banner</h3></div></article>
    </div>
    <div id="league-mission"></div>
    <div id="league-extension"></div>
    ${podium.length ? `<details class="lg-podium"><summary>Hall of fame · ${podium[0].season}</summary><ol>${podium.map(p =>
      `<li>${p.kind==='player'?`<button class="lg-row" data-player="${p.id}">`:'<div class="lg-row">'}${rank(p.rank)}
       ${p.kind==='player'?avatar(p.id):shield(p.id)}<span class="lg-person">${esc(p.name)}</span>${score(p.cups)}${p.kind==='player'?'</button>':'</div>'}</li>`).join('')}</ol></details>` : ''}`;
}

export function rules(board: Standings, docs = false) {
  const end = new Date(board.ends).toLocaleDateString('en-US',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  return `<section class="lg-rules">
    <div class="lg-line"><b>Win ${cupChange(RULES.win)}</b><b>Draw 0</b><b>Loss ${cupChange(-RULES.loss)}</b></div>
    <h4>Ranked &amp; invites</h4><p>First ${RULES.dailyPairLimit} matches per rival each UTC day. Clanmates and bots give no cups. Forfeits after round one count as losses.</p>
    <h4>Clans</h4><p>Your starting clan scores separately. Both totals stop at zero.</p>
    <h4>Reset · ${end} · 00:00 UTC</h4>
    ${docs ? '<button type="button" class="lg-shortcut" data-docs="league" aria-haspopup="dialog">League guide</button>' :
      `<p>Each month, the top ${RULES.playerPrizes} fighters and top ${RULES.clanPrizes} active clans with positive cups keep their prizes. Ties favor more wins, fewer losses, then earlier registration.</p>`}
    </section>`;
}
