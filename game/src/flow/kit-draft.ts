import { FOCUS, STARTERS } from '../sim/builds';
import { seededRng } from '../sim/pools';
import { LOAN_SECONDS, STARTER_PROFILES, type StarterId } from '../sim/starters';
import { starterIcon, starterName } from './starter-art';
import type { ViewHost } from './view';
import './kit-draft.css';

export const traits: Record<StarterId,string> = {
  fists:'Fast combos. No reload.',
  sword:'Long reach. Parry shots.',
  pistol:'Quick shots. Fast reload.',
  sniper:'Long range. Slow fire.',
};
export const diceIcon = '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><g transform="rotate(-12,16,16)"><rect x="4" y="4" width="24" height="24" rx="5" stroke="currentColor" stroke-width="3"/><path d="M10 10h.1M22 10h.1M16 16h.1M10 22h.1M22 22h.1" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></g></svg>';
const bolt = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15 1 3 14h8l-2 9 12-14h-8z"/></svg>';
export function starterDetail(id: StarterId): string {
  const [base,charged] = STARTER_PROFILES[id];
  return `${traits[id]} A bolt raises damage from ${base.damage} to ${charged.damage} for this fight. Pickups last up to ${LOAN_SECONDS}s.`;
}

/** Use the rendered grid so vertical arrows also work after rotation. */
export function nextCard(cards: HTMLElement[], current: number, key: string): number {
  const count = cards.length;
  const backwards = key==='ArrowLeft' || key==='ArrowUp';
  if (current<0) return backwards ? count-1 : 0;
  if ((key==='ArrowUp' || key==='ArrowDown') && count>2 && cards[2].offsetTop>cards[0].offsetTop+12) {
    return current>=2 ? current-2 : Math.min(current+2,count-1);
  }
  return (current+count+(backwards ? -1 : 1))%count;
}

/** Local pre-match pick. The bot draws from its own seed and never reads the human choice. */
export function kitDraft(screen: HTMLElement, host: ViewHost, seed: number) {
  const events = new AbortController();
  const {signal} = events;
  const random = seededRng(seed,85);
  const fallback = Math.floor(random()*STARTERS.length);
  const touch = matchMedia('(pointer:coarse)').matches;
  screen.innerHTML = `
    <header><h2>Pick your starter</h2><p>Start every fight with it. Mix in any power.</p></header>
    <div class="bf-kit-row" role="group" aria-label="Choose your starting gear">
    ${STARTERS.map((id,i)=>{
      const [base,boost] = STARTER_PROFILES[id];
      return `<button type="button" class="bf-kit" data-kit="${id}" aria-pressed="false" style="--i:${i}">
        <span class="bf-kit-top"><kbd>${i+1}</kbd>${FOCUS[id]}</span>
        <span class="bf-kit-picture">${starterIcon(id)}</span>
        <strong>${starterName(id)}</strong>
        <p>${traits[id]}</p>
        <span class="bf-kit-stat" aria-label="${base.damage} damage, ${boost.damage} with a boost">${base.damage} <span>→</span> <b>${bolt}${boost.damage}</b> <small>DMG</small></span>
      </button>`;
    }).join('')}
    </div>
    <div class="bf-kit-note">${bolt}<span>Grab a bolt to power up for one fight. Other gear lasts up to ${LOAN_SECONDS}s.</span></div>
    <div class="bf-kit-actions">
      <button class="bf-kit-roll" type="button" aria-label="Choose a random starter">${diceIcon}Random</button>
      <button type="button" class="btn bf-kit-lock" disabled>Lock in</button>
    </div>`;
  const cards = [...screen.querySelectorAll<HTMLButtonElement>('.bf-kit')];
  const lock = screen.querySelector<HTMLButtonElement>('.bf-kit-lock')!;
  const roll = screen.querySelector<HTMLButtonElement>('.bf-kit-roll')!;
  let selected = -1;
  host.sound('card_deal');
  const choose = (i: number) => {
    if (signal.aborted || i===selected) return;
    selected = i;
    cards.forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
    lock.disabled = false;
    lock.textContent = 'Lock in ' + starterName(STARTERS[i]);
    host.sound('card_tick');
  };
  let timer: number;
  const done = new Promise<StarterId>(resolve=>{
    const finish = () => {
      if (signal.aborted || selected<0) return;
      events.abort();
      host.sound('card_pick');
      resolve(STARTERS[selected]);
    };
    roll.addEventListener('click',()=>{
      const choice = selected < 0 ? fallback : (selected + 1 + Math.floor(random()*3)) % 4;
      choose(choice);
      if (!touch) cards[choice].focus({preventScroll:true});
    },{signal});
    lock.addEventListener('click',finish,{signal});
    cards.forEach((el,i)=>{
      el.addEventListener('click',()=>choose(i),{signal});
      el.addEventListener('dblclick',finish,{signal});
    });
    window.addEventListener('keydown',ev=>{
      if (ev.repeat || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const n = Number(ev.key);
      if (n>=1 && n<=4) choose(n-1);
      else if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(ev.key)) choose(nextCard(cards,selected,ev.key));
      else if (ev.key==='Enter' && ev.target!==roll){
        const i=cards.findIndex(el=>el===ev.target);
        if (i>=0 && i!==selected) choose(i);
        else finish();
        ev.preventDefault();
        return;
      } else return;
      ev.preventDefault();
      cards[selected]?.focus({preventScroll:true});
    },{signal});
    if (host.autoplay) {
      choose(fallback);
      timer=window.setTimeout(finish,460);
      signal.addEventListener('abort',()=>window.clearTimeout(timer),{once:true});
    }
  });
  return { done, dispose:()=>events.abort() };
}
