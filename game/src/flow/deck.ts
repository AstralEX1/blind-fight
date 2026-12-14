import { PRIVATE_BUILD, pickRound } from '../sim/match';
import type { CardCategory } from '../sim/carddata';
import { DISPLAY_CARDS } from '../sim/practice-cards';
import { cardRule } from '../match-config';
import { cardIcon, cardMarkup, cardName, cardText, isSecretCategory } from './cardview';
import { sealSvg } from '../ui/seal';
import type { FlowModel } from './model';
import { starterIcon, starterName } from './starter-art';
import { starterDetail } from './kit-draft';
import { POWER, FOCUS } from '../sim/builds';
import { categoryLabel } from './card-copy';

// One route, eight decisions. Only a resolved, local card or a public pick may name a history slot.
// A curse in the history is the one we sent, whereas the combat HUD shows the one we received.
const steps = [
  ...PRIVATE_BUILD, [4, 'upgrade', 'Power'], [5, 'curse', 'Debuff'], [6, 'upgrade', 'Power II'],
] as const;
const heldId = (m: FlowModel, i: number) => {
  const [round, kind] = steps[i];
  if (kind === 'curse') return m.match?.curse[1];
  if (kind === 'upgrade') return m.match?.upgrades[0][round === 4 ? 0 : 1];
  return m.picks.get(round) ?? m.planned?.get(round);
};
const reduced = () => document.documentElement.classList.contains('bf-calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));
const travel = 'cubic-bezier(.77,0,.175,1)';

// The same eye emblem appears on the title, in the shuffle and on the draw pile.
export function cardBack(): string {
  return '<svg viewBox="0 0 90 126" class="bf-back-art" fill="none" aria-hidden="true"><rect x="2" y="2" width="86" height="122" rx="9" fill="#3e2a82" stroke="#fff8d8" stroke-width="4"/><rect x="8" y="8" width="74" height="110" rx="5" fill="#7455eb" stroke="#171433" stroke-width="3"/><path d="M9 48 45 9 81 48V78L45 117 9 78Z" fill="#987dff"/><path d="M8 63 45 16 82 63 45 110Z" fill="#191439" stroke="#171433" stroke-width="4"/><path d="M17 63Q45 30 73 63 45 96 17 63" fill="#fff7df"/><circle cx="45" cy="63" r="12" fill="#191439"/><path d="m48 53 6 6-6 5-5-5Zm-29-39 5 8-5 7-5-7Zm52 83 5 7-5 8-5-8Z" fill="#ffdb49"/></svg>';
}

export class BuildRail {
  private current: number;
  private readonly offset: number;
  private progress(): string {
    return `${this.current + this.offset} / ${steps.length + this.offset}`;
  }
  private readonly slots: HTMLButtonElement[];
  private detail: HTMLElement | null = null;
  private anchor: HTMLButtonElement | null = null;
  private readonly events = new AbortController();

  constructor(private nav: HTMLElement, private model: FlowModel, round: number, kind: CardCategory | 'fight',
    private sound: (key: string) => void, final = false, handCount = 1) {
    this.current = final ? steps.length : kind === 'fight' ? steps.filter(([r,c]) => (isSecretCategory(c) ? pickRound(r,model.offline) : r) <= round).length
      : steps.findIndex(([r,c]) => r === round && c === kind);
    const starter = model.match?.starters?.[0];
    this.offset = Number(!!starter);
    nav.innerHTML = `<div class="bf-build-label">BUILD <b>${this.progress()}</b></div><div class="bf-rail"></div>`;
    const rail = nav.querySelector('.bf-rail')!;
    if (starter) {
      rail.classList.add('has-starter');
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.dataset.starter = starter;
      slot.dataset.family = FOCUS[starter];
      slot.className = 'bf-pocket bf-starting';
      const name = starterName(starter);
      slot.setAttribute('aria-label', 'Starter · ' + name);
      slot.setAttribute('aria-expanded','false');
      slot.innerHTML = `<span class="bf-pocket-art">${starterIcon(starter)}</span><span class="bf-pocket-name">${name}</span>`;
      slot.addEventListener('click',()=>this.showDetail(slot,'starter',starterIcon(starter),FOCUS[starter]+' · Starter',name,starterDetail(starter)));
      rail.append(slot);
    }
    const next = kind === 'fight' ? -1 : this.current;
    this.slots = steps.map(([r, cat, name], i) => {
      const pickedAt = isSecretCategory(cat) ? pickRound(r, model.offline) : r;
      const label = cat === 'curse' ? categoryLabel(cat, model.offline) : name;
      const b = document.createElement('button');
      b.type = 'button';
      const active = next >= 0 && i >= next && i < next + handCount;
      b.className = `bf-pocket cat-${cat} ${i < this.current ? 'held' : active ? 'current' : 'later'}`;
      b.dataset.pick = String(i);
      b.disabled = true;
      b.setAttribute('aria-label', `Pick ${i+1+this.offset}, round ${pickedAt}, ${label}`);
      b.innerHTML = `<span class="bf-pocket-art">${active ? '+' : i + 1 + this.offset}</span><span class="bf-pocket-name">${label}</span>`;
      if (i === next) b.setAttribute('aria-current','step');
      b.addEventListener('click', () => this.inspect(i));
      rail.append(b);
      return b;
    });
    this.refresh();
    const { signal } = this.events;
    document.addEventListener('pointerdown', e => {
      if (!this.nav.contains(e.target as Node)) this.close();
    }, { signal });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.detail) {
        this.anchor?.focus({preventScroll:true});
        this.close();
      }
    }, { signal });
  }

  refresh(): void {
    this.slots.forEach((b,i) => {
      if (i >= this.current) return;
      const id = heldId(this.model,i);
      const c = id ? DISPLAY_CARDS[id] : undefined;
      const [round, cat, label] = steps[i];
      const expired = (round === 1 && this.model.picks.has(4)) || (round === 2 && this.model.picks.has(5));
      b.classList.toggle('retired',expired);
      if (c && this.model.offline && POWER[c.id]) b.dataset.family = POWER[c.id].family;
      b.classList.toggle('sealed',!c);
      b.disabled = !c;
      const name = c ? cardName(c) : 'Sealed';
      const status = expired ? 'Replaced' : cat === 'curse' ? 'Sent to rival' : label;
      if (b.disabled) b.removeAttribute('aria-expanded');
      else b.setAttribute('aria-expanded',String(b === this.anchor));
      b.setAttribute('aria-label', `Round ${isSecretCategory(cat) ? pickRound(round,this.model.offline) : round}. ${status}. ${name}`);
      b.querySelector('.bf-pocket-art')!.innerHTML = c ? cardIcon(c.id) : sealSvg();
      b.querySelector('.bf-pocket-name')!.textContent = name;
    });
  }

  preview(id: string, hand = 0): void {
    this.close();
    const b = this.slots[this.current + hand];
    const c = DISPLAY_CARDS[id];
    b.classList.add('preview');
    if (this.model.offline && POWER[id]) b.dataset.family = POWER[id].family;
    b.querySelector('.bf-pocket-art')!.innerHTML = cardIcon(id);
    b.querySelector('.bf-pocket-name')!.textContent = cardName(c);
  }

  private inspect(i: number): void {
    const id = heldId(this.model, i);
    const c = id ? DISPLAY_CARDS[id] : undefined;
    const b = this.slots[i];
    if (!c) return;
    const role = this.model.offline ? POWER[c.id]?.family : null;
    const tag = b.classList.contains('retired') ? 'Replaced' : c.category === 'curse' ? 'Sent to rival'
      : isSecretCategory(c.category) ? 'Only you' : role ?? 'Public';
    this.showDetail(b,c.category,cardIcon(c.id),`R${isSecretCategory(c.category) ? pickRound(steps[i][0],this.model.offline) : steps[i][0]} · ${tag}`,cardName(c),
      cardRule(cardText(c,this.model.offline,false,this.model.match?.starters?.[c.category==='curse'?1:0]),this.model.ledger.kind),c.id);
  }

  private showDetail(b: HTMLButtonElement, kind: CardCategory | 'starter', icon: string, tag: string, name: string, rule: string, id?: string): void {
    if (this.anchor === b) { this.close(); return; }
    this.close();
    this.anchor = b;
    b.setAttribute('aria-expanded','true');
    const detail = document.createElement('div');
    detail.className = `bf-history cat-${kind}`;
    detail.setAttribute('role','status');
    detail.innerHTML = `<span>${icon}</span><div><small></small><strong></strong><p></p></div><button type="button" aria-label="Close card details">×</button>`;
    detail.querySelector('small')!.textContent = tag;
    detail.querySelector('strong')!.textContent = name;
    detail.querySelector('p')!.innerHTML = cardMarkup(rule, kind, id);
    detail.querySelector('button')!.addEventListener('click', () => { this.close(); b.focus({preventScroll:true}); });
    this.nav.append(detail);
    this.detail = detail;
    this.sound('card_tick');
  }

  close(): void {
    this.detail?.remove();
    this.anchor?.setAttribute('aria-expanded','false');
    this.detail = null;
    this.anchor = null;
  }

  // Resolve inside the existing reveal beat. The card itself travels, never a second copy of its private face.
  async collect(el: HTMLElement, secret: boolean): Promise<void> {
    this.close();
    const slot = this.slots[this.current];
    const calm = reduced();
    // A sealed pick holds 700 ms after its stamp lands (flip 260 + stamp 185..410) before it travels.
    const lead = secret ? 1110 : 1450;
    await wait(lead);
    if (!el.isConnected || !slot?.isConnected) return;
    if (!calm) {
      const from = el.getBoundingClientRect();
      const to = slot.querySelector('.bf-pocket-art')!.getBoundingClientRect();
      const x = to.left + to.width/2 - (from.left + from.width/2);
      const y = to.top + to.height/2 - (from.top + from.height/2);
      const k = Math.min(to.width / from.width, to.height / from.height);
      const scale = getComputedStyle(el).transform;
      const base = scale === 'none' ? '' : scale;
      const end = `translate(${x}px,${y}px) ${base} scale(${k}) rotate(-5deg)`;
      el.classList.add('collecting');
      el.animate([{transform:scale,opacity:1},{transform:end,opacity:1,offset:.88},{transform:end,opacity:0}],
        {duration:320,easing:travel,fill:'forwards'});
      this.sound('card_slide');
    } else {
      el.animate([{opacity:1},{opacity:.15}],{duration:160,fill:'forwards'});
    }
    await wait(calm ? 160 : 290);
    if (!slot.isConnected) return;
    this.current++;
    slot.removeAttribute('aria-current');
    slot.classList.remove('preview', 'current');
    slot.classList.add('landed', 'held');
    this.nav.querySelector('.bf-build-label b')!.textContent = this.progress();
    this.refresh();
    this.sound('card_land');
  }

  dispose(): void { this.close(); this.events.abort(); }
}
