import { leagueRequest, leagueUrl, serverUrl } from '../net/client';
import type { SeatInfo } from '../net/protocol';
import { mountMissionCup } from './mission-cup';
import { hasProfile, savedProfile } from './identity';
import { setSolarCrown } from './skin';
import { RULES, type CupResult, type LeagueAction, type Standings } from './types';
import { cup, icon } from './emblems';
import { clanPage, cupChange, esc, fighterPage, footer, ladder, navigation, rules, season, tool, type Editor, type Place, type Tab } from './screens';
import './panel.css';

const view = (p: Place): LeagueAction => ({ op:'view', search:p.filter, clanId:p.clanId, fighterId:p.fighterId });
const buttonLabel = (cups?: number) => `${cup}<span>${cups === undefined ? 'LEAGUE' : cups}</span>`;

export function initLeague(queue: () => void, changed: () => void, home: () => void, click: () => void) {
  const launcher = document.querySelector<HTMLButtonElement>('#btn-league')!;
  const play = document.querySelector<HTMLButtonElement>('#btn-ranked')!;
  const root = document.createElement('dialog');
  root.id = 'bf-league';
  root.setAttribute('aria-label','League and clans');
  document.body.append(root);
  launcher.parentElement!.hidden = false;
  launcher.setAttribute('aria-label', 'League and clans');
  const custom = serverUrl() !== leagueUrl();
  play.hidden = custom;
  document.getElementById('choose-ranked')!.hidden = custom;
  launcher.dataset.bfTip = 'Fighter profiles, clans and season rewards';
  play.dataset.bfTip = `Find a rival · Win +${RULES.win} cups · Loss −${RULES.loss}`;
  launcher.innerHTML = buttonLabel();

  let board: Standings | undefined;
  let place: Place = {tab:'Fighters'};
  const trail: Place[] = [];
  let editor: Editor = null, info = false, version = 0;
  const scroll = () => root.querySelector<HTMLElement>('.lg-scroll');
  const busy = () => root.hasAttribute('aria-busy');
  const deep = () => place.fighterId !== undefined || place.clanId !== undefined;

  function paint() {
    if (!board) return;
    const {me, ends, now, fighter, detail} = board;
    const month = new Date(ends-1).toLocaleDateString('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
    const left = Math.max(0,ends-now);
    const time = left > 86400000 ? Math.ceil(left/86400000)+'d' : left>3600000 ? Math.ceil(left/3600000)+'h' : Math.ceil(left/60000)+'m';
    const title = info ? 'Rules' : place.fighterId ? 'Profile' : place.clanId ? 'Clan' : 'League';
    const main = !deep() && !info;
    const content = info ? rules(board, !!document.querySelector('#guide nav [data-docs="league"]')) :
      place.fighterId ? fighter && fighter.player.id === place.fighterId ?
        fighterPage(board,fighter,editor==='rename') + (me.id===place.fighterId ?
          `<small class="lg-device">${savedProfile() ? 'Saved in this browser' : 'Unsaved · This tab only'}</small>` : '') :
        '<p class="lg-empty">Fighter unavailable</p>' :
      place.clanId ? detail && detail.clan.id === place.clanId ? clanPage(board,detail,editor==='leave') :
        '<p class="lg-empty">Clan unavailable</p>' :
      place.tab==='Season' ? season(board) : ladder(board,place);

    root.innerHTML = `<header>
      ${main ? cup : tool('back','Back','back')}
      <h2>${title}</h2><span class="lg-time" title="${month}">${icon('clock')}<span>${month} · </span>${time}</span>
      ${info?'':tool('refresh','Refresh','refresh')}${tool('close','Close league','close','lg-close')}
      </header>
      <section class="lg-main">
        ${main?navigation(place,board,editor):''}
        <div class="lg-scroll" tabindex="-1">${content}</div>
      </section><div role="status" aria-live="polite"></div>${main?footer(board,custom):''}`;
    if (main && place.tab === 'Season') {
      mountMissionCup(root.querySelector<HTMLElement>('#league-mission')!,board);
      window.dispatchEvent(new CustomEvent('bf:league-season', {
        detail: {target:root.querySelector('#league-extension'), board},
      }));
    }
    const current = scroll()!;
    if (place.scroll) current.scrollTop = place.scroll;
    if (editor && editor!=='leave') root.querySelector<HTMLInputElement>('input')?.select();
    else if (place.focus) root.querySelector<HTMLElement>(place.focus)?.focus({preventScroll:true});
    else root.querySelector<HTMLElement>('[data-action=back], [aria-pressed=true]')?.focus({preventScroll:true});
  }

  // Load the destination before changing the navigation stack. A failed request leaves the old screen intact.
  type Route = 'replace' | 'push' | 'pop' | 'home' | 'background';
  async function load(next: Place, route: Route = 'replace', action: LeagueAction = view(next)) {
    const request = ++version;
    const quiet = route === 'background';
    if (!quiet) {
      if (!root.querySelector('.lg-main')) {
        root.innerHTML = `<div class="lg-load">${tool('close','Close league','close','lg-close')}<strong>Loading…</strong><span role="status"></span></div>`;
      }
      root.setAttribute('aria-busy','true');
    }
    try {
      let fresh = await leagueRequest(action);
      if (request !== version) return;
      if (action.op==='create' || action.op==='join') next = {tab:'Clans',clanId:fresh.me.clanId!};
      if (action.op==='rename' || (action.op==='equip' && next.fighterId)) {
        fresh = await leagueRequest(view(next));
        if (request !== version) return;
      }
      if (action.op==='leave') { next = {tab:'Clans'}; route='home'; }
      board = fresh;
      setSolarCrown(!!board.me.equipped);
      changed();
      launcher.innerHTML = buttonLabel(board.me.cups);
      if (quiet) return;
      if (route === 'home') trail.length = 0;
      if (route === 'push') {
        trail.push({...place,scroll:scroll()?.scrollTop});
        if (trail.length>16) trail.shift();
      }
      if (route === 'pop') trail.pop();
      place = next;
      editor = null;
      info = false;
      paint();
    } catch (err) {
      if (request !== version || quiet) return;
      if (!root.querySelector('.lg-main')) {
        root.innerHTML = `<div class="lg-load">${tool('close','Close league','close','lg-close')}<span role="status"></span><button data-action="refresh">Retry</button></div>`;
      }
      root.querySelector<HTMLElement>('[role=status]')!.textContent = err instanceof Error ? err.message : 'Could not load league.';
    } finally {
      if (request===version) root.removeAttribute('aria-busy');
    }
  }

  function back() {
    if (editor || info) { editor=null; info=false; paint(); }
    else if (deep()) void load(trail.at(-1) ?? {tab:place.tab},'pop');
    else if (place.filter!==undefined) void load({tab:place.tab});
    else root.close();
  }
  function queueFight() {
    root.close();
    document.getElementById('screen-start')!.hidden = true;
    queue();
  }
  launcher.onclick = () => {
    click();
    trail.length=0;
    place={tab:'Fighters'};
    editor=null;
    info=false;
    root.replaceChildren();
    root.showModal();
    void load(place);
  };
  play.onclick = () => { click(); queueFight(); };
  root.addEventListener('cancel', e => {
    if (!busy() && (deep() || editor || info || place.filter!==undefined)) { e.preventDefault(); back(); }
  });
  root.addEventListener('click', e => {
    const b = (e.target as Element).closest('button');
    if (!b || b.dataset.docs || b.closest('#league-extension, #league-mission') || (b.form && b.type==='submit')) return;
    const a = b.dataset.action;
    if (a==='close') { root.close(); return; }
    if (busy()) return;
    click();
    if (a==='back' || a==='cancel') { back(); return; }
    if (a==='refresh') { void load({...place,scroll:scroll()?.scrollTop}); return; }
    if (a==='queue') { queueFight(); return; }
    if (a==='invite') { root.close(); document.getElementById('btn-friend')?.click(); return; }
    if (a==='rules') { place.scroll=scroll()?.scrollTop; info=true; paint(); return; }
    if (a==='search') {
      if (place.filter!==undefined) { void load({tab:place.tab}); return; }
      editor=null;
      place={tab:place.tab, filter:''};
      paint();
      root.querySelector('input')?.focus();
      return;
    }
    if (a==='equip') { void load({...place,scroll:scroll()?.scrollTop},'replace',{op:'equip',enabled:!board?.me.equipped}); return; }
    if (a==='create' || a==='rename' || a==='leave') { editor=a; place.scroll=0; paint(); return; }
    if (a==='confirm-leave') { void load({tab:'Clans'},'home',{op:'leave'}); return; }
    const {tab,player,clan,join}=b.dataset;
    if (tab) void load({tab:tab as Tab},'home');
    if (player || clan) {
      place.focus = player ? (b.classList.contains('lg-self') ? '.lg-self' : `[data-player="${player}"]`) : `[data-clan="${clan}"]`;
      void load(player ? {tab:place.tab, fighterId:Number(player)} : {tab:'Clans', clanId:Number(clan)},'push');
    }
    if (join) void load(place,'replace',{op:'join',clanId:Number(join)});
  });
  root.addEventListener('submit', e => {
    const form = e.target as HTMLFormElement, op = form.dataset.op;
    if (!op) return;
    e.preventDefault();
    if (busy()) return;
    const name=form.querySelector('input')!.value.trim();
    if (op==='search') void load({tab:place.tab,filter:name});
    if (op==='rename' || op==='create') void load(place,op==='create'?'push':'replace',{op,name});
  });
  const menu = (e: Event) => {
    if ((e.target as Element).closest('#league-home')) { home(); void load({tab:'Fighters'},'background'); }
  };
  document.addEventListener('click',menu);
  if (hasProfile()) void load(place,'background');
  return () => { ++version; root.remove(); document.removeEventListener('click',menu); launcher.onclick=play.onclick=null; };
}
export function showLeagueLobby(code: string, seat: 0|1, seats: [SeatInfo|null, SeatInfo|null]) {
  const sub = document.getElementById('lobby-sub')!;
  document.querySelectorAll('#screen-lobby .lg-seat').forEach(el => el.remove());
  const a = seats[0]?.league, b = seats[1]?.league;
  if (a && b) {
    const unranked = a.unranked || b.unranked;
    sub.innerHTML = unranked === 'limit' ? 'Daily limit · Friendly' :
      unranked ? 'Friendly · 0 cups' :
      `Win ${cupChange(RULES.win)} · Loss ${cupChange(-RULES.loss)} cups`;
    for (const [i,p] of [seats[seat]!, seats[1-seat]!].entries()) {
      const line = document.createElement('small');
      line.className = 'lg-seat';
      line.textContent = (p.league?.clan ? p.league.clan + ' · ' : '') + p.league?.cups + ' cups';
      const el = document.getElementById('lobby-seat-' + i)!;
      el.querySelector('em')!.before(line);
    }
  } else sub.textContent = 'Friendly · 0 cups';
  window.dispatchEvent(new CustomEvent('bf:league-lobby', { detail: { code, seat, seats } }));
}

export function showCupResult(matchId: string, award: CupResult) {
  const over = !document.getElementById('screen-over')!.hidden;
  const output = document.getElementById(over ? 'league-over' : 'league-shift');
  if (!output) return;
  if (award.result === 'unranked') {
    output.textContent = award.reason === 'limit' ? 'Rival limit reached · 0 cups' :
      award.reason === 'void' ? 'Incomplete match · 0 cups' : award.reason === 'offline' ? 'League unavailable · No cups recorded' : 'Friendly match · 0 cups';
  } else {
    if (over) {
      document.getElementById('over-title')!.textContent = award.result === 'win' ? 'FORFEIT WIN' : 'FORFEIT LOSS';
      document.getElementById('over-cards')!.textContent = award.result === 'win' ? 'Your rival did not finish the match.' : 'You did not finish the match.';
    }
    output.innerHTML = `${cup}<strong>${cupChange(award.delta)} cups</strong> · ${award.cups} total${award.clan ? ' · ' + esc(award.clan) + ' ' + cupChange(award.clanDelta) : ''}`;
    const launcher = document.getElementById('btn-league')!;
    launcher.innerHTML = buttonLabel(award.cups);
  }
  output.hidden = false;
  window.dispatchEvent(new CustomEvent('bf:league-result', { detail: { matchId, award } }));
}
