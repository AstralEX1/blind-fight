import { dealTable, SCORING, type CardCategory, type CardRow } from '../sim/carddata';
import { DISPLAY_CARDS, PRACTICE_CARDS } from '../sim/practice-cards';
import { DEBUFF, FOCUS, POWER, STARTERS } from '../sim/builds';
import { STARTER_PROFILES, type StarterId } from '../sim/starters';
import { BUILD_IDEAS } from '../flow/build-ideas';
import { traits } from '../flow/kit-draft';
import { starterIcon, starterName } from '../flow/starter-art';
import { CardView, cardIcon, cardName } from '../flow/cardview';
import { cardBack } from '../flow/deck';
import './library.css';

interface Catalog { offline: boolean; kind: 'simulated' | 'chain' }
type Entry = CardRow | { category: 'starter'; id: StarterId; name: string };
type Page = [Entry['category'], string, string, string, Entry[]];

function pagesFor(offline: boolean): Page[] {
  const rows = (category: CardCategory) => {
    if (!offline) return dealTable(category);
    if (category === 'upgrade' || category === 'curse') {
      return Object.keys(category === 'upgrade' ? POWER : DEBUFF).map(id => DISPLAY_CARDS[id]);
    }
    return dealTable(category).concat(PRACTICE_CARDS.filter(c => c.category === category));
  };
  const weakness = offline ? `Each matching KO costs you ${SCORING.vulnHit} points.`
    : `Your rival scores ${SCORING.vulnHit} points per matching KO.`;
  const pages: Page[] = [
    ['vulnerability', 'Weakness', 'Rounds 1 & 4', weakness, rows('vulnerability')],
    ['mission', 'Mission', 'Rounds 2 & 5', `Earn ${SCORING.missionKill} points per matching KO. Both missions share a ${SCORING.missionCap}-KO limit.`, rows('mission')],
    ['upgrade', 'Power', 'Rounds 3 & 5', offline ? 'Mix any two powers, even from different families.' : 'Stack two powers. Block to trigger active abilities.', rows('upgrade')],
    ['curse', offline ? 'Debuff' : 'Curse', 'Round 4', 'Send one to your rival. You receive their pick.', rows('curse')],
    ['intrigue', 'Twist', 'Round 6', 'Pick a secret rule for the final score.', rows('intrigue')],
  ];
  if (offline) pages.unshift(['starter', 'Starter', 'Before round 1', 'Keep your starter all match. A bolt boosts it for one fight.',
    STARTERS.map(id => ({category:'starter',id,name:starterName(id)}))]);
  return pages;
}

function starterFace(id: StarterId): HTMLElement {
  const face = document.createElement('div');
  const [base, boosted] = STARTER_PROFILES[id];
  face.className = 'cv cv-starter cv-public';
  face.dataset.family = FOCUS[id];
  face.setAttribute('aria-label', `${starterName(id)}, ${FOCUS[id]} starter. ${traits[id]} ${base.damage} damage, ${boosted.damage} with a bolt.`);
  face.innerHTML = `<span class="cv-flip"><span class="cv-face cv-front">
    <span class="cv-top"><span class="cv-cat">${FOCUS[id]}</span></span>
    <span class="cv-win">${starterIcon(id)}</span>
    <span class="cv-name">${starterName(id)}</span>
    <span class="cv-text"><span class="cv-rule">${traits[id]}</span></span>
    <span class="cv-award power"><span class="cv-num">${base.damage} → ${boosted.damage}</span><small>DMG</small></span>
  </span></span>`;
  face.querySelector('svg')!.classList.add('cv-art');
  return face;
}

/** Read the active mode's catalog, without creating a match or reading anyone's picks. */
export function initLibrary(getCatalog: () => Catalog, sound: (key: string) => void): void {
  const open = document.getElementById('open-library')!;
  const panel = document.querySelector<HTMLDialogElement>('#card-library')!;
  open.insertAdjacentHTML('afterbegin',cardBack());
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const tabs = $('.library-tabs'), hand = $('.library-grid'), frame = $('.library-front');
  const back = cardBack();
  $('.library-stack').insertAdjacentHTML('afterbegin',back+back);
  let catalog: Catalog;
  let pages: Page[];
  let section = 0, cursor = 0;
  let cards: Entry[] = [];
  let buttons: HTMLButtonElement[] = [];
  const reduced = () => document.documentElement.classList.contains('bf-calm') || matchMedia('(prefers-reduced-motion:reduce)').matches;
  let sections: HTMLButtonElement[];
  const sample = $('.library-idea'), cycle = $<HTMLButtonElement>('.library-switch');
  let starterCursor=0, version=0;
  const examples = Array.from({length:3}, (_,i)=>{
    const b = document.createElement('button');
    b.type='button';
    b.addEventListener('click',()=>{
      const index=pages.findIndex(([kind])=>kind===(i===2 ? 'mission' : 'upgrade'));
      const n=pages[index][4].findIndex(card=>card.id===b.dataset.id);
      browse(index,n);
      buttons[n].focus({preventScroll:true});
    });
    sample.append(b);
    return b;
  });

  function showIdea(id: StarterId): void {
    const idea=BUILD_IDEAS[id][version];
    cycle.querySelector('small')!.textContent='Build '+(version+1)+'/2';
    cycle.querySelector('span')!.textContent=idea.name;
    cycle.setAttribute('aria-label',starterName(id)+' · '+idea.name+'. Show another build');
    [...idea.powers,idea.mission].forEach((key,i)=>{
      const card=DISPLAY_CARDS[key];
      const b=examples[i], label=i===2 ? 'Mission' : 'Power '+(i+1);
      b.dataset.id=key;
      b.dataset.family=POWER[key]?.family ?? 'Mission';
      b.innerHTML=cardIcon(key)+'<small>'+label+'</small><span></span>';
      b.querySelector('span')!.textContent=cardName(card);
      b.setAttribute('aria-label','View '+label.toLowerCase()+' · '+cardName(card));
    });
  }
  cycle.onclick=()=>{
    version=1-version;
    showIdea(STARTERS[starterCursor]);
    sound('card_tick');
  };

  function makeTab([category, title]: Page, index: number) {
    const tab = document.createElement('button');
    tab.className = 'cat-' + category;
    tab.type = 'button';
    tab.textContent = title;
    tabs.append(tab);
    tab.addEventListener('click', () => { if (index !== section) browse(index,category==='starter'?starterCursor:0); });
    return tab;
  }

  function turn(index: number, direction = 1, focus = false): void {
    const old = buttons[cursor];
    old?.setAttribute('aria-pressed','false');
    if (old) old.tabIndex = -1;
    cursor = (index + cards.length) % cards.length;
    const cell = buttons[cursor];
    cell.setAttribute('aria-pressed','true');
    cell.tabIndex = 0;
    if (focus) cell.focus({preventScroll:true});
    if (hand.scrollWidth > hand.clientWidth) {
      // Center only the strip. Scrolling its ancestors would move the whole dialog.
      hand.scrollTo({left:cell.offsetLeft + (cell.offsetWidth-hand.clientWidth)/2,behavior:'instant'});
    }
    const c = cards[cursor];
    if (c.category==='starter') {
      if (cursor!==starterCursor) version=0;
      starterCursor=cursor;
      showIdea(c.id);
    }
    const face = c.category === 'starter' ? starterFace(c.id)
      : new CardView({id:c.id,category:c.category,ledgerKind:catalog.kind,offline:catalog.offline}).el;
    if (face.dataset.family && c.category !== 'starter') {
      face.setAttribute('aria-label', face.dataset.family + ' · ' + face.getAttribute('aria-label'));
    }
    face.classList.add('library-view');
    face.tabIndex = -1;
    face.removeAttribute('aria-pressed');
    face.setAttribute('role','img');
    face.dataset.id = c.id;
    frame.replaceChildren(face);
    $('.library-position').textContent = `${cursor + 1} / ${cards.length}`;
    if (!reduced()) face.animate([
      {transform:`translateX(${direction * 14}px) rotate(${direction * 4}deg) scale(.95)`,opacity:.7},
      {transform:'none',opacity:1},
    ],{duration:205,easing:'cubic-bezier(.23,1,.32,1)'});
  }

  function browse(index: number, start: number): void {
    const [category, , when, hint, entries] = pages[index];
    const direction = Math.sign(index-section) || 1;
    section = index;
    panel.dataset.category = category;
    sample.hidden = category!=='starter';
    $('.library-note').hidden = !sample.hidden;
    sections.forEach((tab, i) => tab.setAttribute('aria-pressed',String(i === section)));
    $('.library-note b').textContent = when;
    $('.library-note span').textContent = hint;
    cards = entries;
    hand.className = 'library-grid cat-' + category;
    const cols = category === 'starter' ? 2 : 4;
    hand.style.setProperty('--cols',String(cols));
    hand.style.setProperty('--rows',String(Math.ceil(cards.length/cols)));
    buttons = cards.map((card,i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = 'library-mini';
      b.setAttribute('aria-pressed','false');
      b.style.setProperty('--deal',Math.min(i,6)*18+'ms');
      const family = card.category === 'starter' ? FOCUS[card.id] : catalog.offline && POWER[card.id]?.family;
      b.innerHTML = (card.category === 'starter' ? starterIcon(card.id) : cardIcon(card.id)) + '<span></span>';
      b.querySelector('svg')?.classList.add('cv-art');
      const name = cardName(card);
      b.querySelector('span')!.textContent = name;
      if (family) {
        b.dataset.family = family;
        b.setAttribute('aria-label', name + ' · ' + family);
      }
      b.addEventListener('click', () => {
        if (cursor === i) return;
        sound('card_tick');
        turn(i, Math.sign(i - cursor));
      });
      return b;
    });
    hand.replaceChildren(...buttons);
    turn(start,direction);
    sound('card_slide');
  }

  const move = (by: number, focus = false) => { turn(cursor+by,Math.sign(by),focus); sound('card_tick'); };
  $('.library-prev').onclick = () => move(-1);
  $('.library-next').onclick = () => move(1);
  $('.library-close').onclick = () => panel.close();
  panel.addEventListener('click', e => {
    if (e.target !== panel) return;
    const r=panel.getBoundingClientRect();
    if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) panel.close();
  });
  panel.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const by = e.key === 'ArrowRight' ? 1 : -1;
      if (tabs.contains(e.target as Node)) {
        const next=(section+by+pages.length)%pages.length;
        browse(next,pages[next][0]==='starter'?starterCursor:0);
        sections[section].focus({preventScroll:true});
      } else move(by, hand.contains(e.target as Node));
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hand.contains(e.target as Node)) {
      const cols = getComputedStyle(hand).display === 'grid' ? Number(hand.style.getPropertyValue('--cols')) : 1;
      move(e.key === 'ArrowUp' ? -cols : cols, true);
    } else return;
    e.preventDefault();
  });
  let swipe: {id: number; x: number; y: number} | null = null;
  frame.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button !== 0) return;
    frame.setPointerCapture(e.pointerId);
    swipe={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  frame.addEventListener('pointercancel',()=>{swipe=null;});
  frame.addEventListener('pointerup',e=>{
    if (!swipe || swipe.id !== e.pointerId) return;
    const dx=e.clientX-swipe.x, dy=e.clientY-swipe.y;
    swipe=null;
    if (Math.abs(dx)>32 && Math.abs(dx)>Math.abs(dy)*1.25) move(dx<0 ? 1 : -1);
  });
  open.addEventListener('click', () => {
    const next = getCatalog();
    if (catalog?.offline !== next.offline) {
      section = cursor = starterCursor = version = 0;
      pages = pagesFor(next.offline);
      tabs.replaceChildren();
      sections = pages.map(makeTab);
      panel.classList.toggle('practice', next.offline);
      $('.library-count').textContent = pages.reduce((sum,[,,,,entries]) => sum + entries.length, 0) + ' cards';
    }
    catalog = next;
    panel.showModal();
    browse(section,cursor);
  });
  panel.addEventListener('close', () => {
    swipe=null;
    frame.replaceChildren();
    hand.replaceChildren();
    buttons=[];
    sound('ui_click');
  });
}
