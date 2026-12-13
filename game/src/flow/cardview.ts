import { cardRule } from '../match-config';
// CardView: the ONE card component of the game. Front = public card, back = sealed (secret) card.
// All card visuals live here and in cardview.css, so the final art is a re-skin of this file and that CSS only.
// A sealed back never carries card data: an opponent's secret card is always the same element with the same timing.
import { SCORING, type CardCategory } from '../sim/carddata';
import { DISPLAY_CARDS as CARD_BY_ID } from '../sim/practice-cards';
import './cardview.css';
import './v4/fonts.css';
import './v4/cardview.skin.css';
import { cardCopy, cardLabel, handRule, intrigueRewards, practiceFace, categoryLabel, revealRule } from './card-copy';
import { POWER } from '../sim/builds';
import type { StarterId } from '../sim/starters';
import { practiceArt } from './v4/practice-art';

// V4 skin: game-icons.net SVGs inlined at build time (CC BY 3.0, see v4/CREDITS.md).
const ICONS = import.meta.glob('./v4/assets/icons/game-icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const iconSvg = (name: string, cls: string): string => {
  const raw = ICONS[`./v4/assets/icons/game-icons/${name}.svg`];
  return raw ? raw.replace(/<\?xml[^>]*>/, '').replace('<svg', `<svg class="${cls}" aria-hidden="true" focusable="false"`) : '';
};
export const cardName = cardLabel;

const received: Record<string,string> = {
  cur_glass_bones: 'You start each fight with less health.',
  cur_lead_boots: 'You jump lower and lose 4 max HP.',
  cur_slow_hands: 'Your block cooldown is 12% longer.',
  cur_kickback: 'You recoil more and take 20% more push.',
  cur_small_mag: 'You also lose 6 max HP.',
  cur_rusty_shield: 'Your block takes longer to recharge.',
  cur_sluggish: 'You move slower.',
  cur_featherweight: 'Hits push you farther.',
};

/** Popovers and build history include the amount that has its own line on a full card. */
export function cardText(c: { id:string; text:string }, offline = false, onMe = false, kit?: StarterId): string {
  const effect = offline && practiceFace(c.id, kit);
  if (effect) {
    let rule = onMe ? received[c.id] ?? effect.rule : effect.rule;
    if (onMe && kit === 'fists') {
      if (c.id === 'cur_small_mag') rule = 'Less ammo on larger pickups.';
      if (c.id === 'cur_slow_hands') rule = 'Fists need no reload.';
    }
    if (onMe && (kit === 'sword' || kit === 'fists') && c.id === 'cur_kickback') {
      rule = 'Hits push you farther. Shots have more recoil.';
    }
    return effect.badge + ' · ' + rule;
  }
  if (!offline && (c.id === 'upg_boom' || c.id === 'upg_shockwave')) return CLASSIC_BADGE[c.id] + ' · ' + cardCopy(c, false);
  return revealRule(c, offline);
}

export const cardIcon = (id: string): string => iconSvg(id, 'cv-art') || practiceArt(id);
export const lockIcon = (): string => iconSvg('_lock', 'cv-ui');

// Classic cards keep their original D5 values. A multi-stat card's first number
// in a sentence is not always its most useful number (especially Phoenix).
const CLASSIC_BADGE: Record<string,string> = {
  upg_double_jump:'+1 air jump', upg_ricochet:'+2 bounces', upg_leech:'33% healing',
  upg_shockwave:'5 tiles', upg_blink:'Up to 6 tiles', upg_quick_shield:'−50% block wait',
  upg_overcharge:'1.5s decoy', upg_mirror:'×2 reflection', upg_railgun:'+80% shot speed',
  upg_buckshot:'+2 shots', upg_boom:'30 blast damage', upg_homing:'Homing',
  upg_phoenix:'+1 life', upg_huge:'+20% max HP', upg_haymaker:'+50% melee',
  upg_knockout:'×2.5 push', upg_big_shot:'+30% damage', upg_freeze:'−50% speed',
  upg_burn:'10 burn / s', upg_sprinter:'+25% speed', upg_big_mag:'+2 ammo',
  upg_quick_reload:'−50% reload', upg_drill:'Wall piercing', upg_grow:'×2.5 growth',
  cur_glass_bones:'−20% max HP', cur_lead_boots:'−25% height', cur_slow_hands:'×2 reload',
  cur_kickback:'×3 recoil', cur_small_mag:'½ ammo', cur_rusty_shield:'×2 block wait',
  cur_sluggish:'−30% speed', cur_featherweight:'×2 push',
};

interface Award { num:string; unit?:string }
function sticker(c: { id:string; category:CardCategory }, offline:boolean, badge?:string): Award | null {
  if (c.category === 'vulnerability') return {num:(offline ? '−' : '+') + SCORING.vulnHit, unit:offline ? 'pts' : 'rival pts'};
  if (c.category === 'mission') return {num:'+' + SCORING.missionKill, unit:'pts'};
  if (c.category === 'intrigue') {
    if (c.id === 'int_bounty') return offline ? {num:'−' + SCORING.bountyBonus,unit:'rival pts'}
      : {num:'+' + SCORING.bountyBonus,unit:'pts'};
    if (c.id === 'int_insurance') return {num:'1',unit:'save'};
    if (c.id === 'int_all_in') return {num:'×2',unit:'mission'};
    if (c.id === 'int_sabotage') return {num:String(SCORING.missionCapSabotaged),unit:'KO limit'};
    if (intrigueRewards[c.id]) return { num:'+' + intrigueRewards[c.id],unit:'pts' };
  }
  const num = badge ?? CLASSIC_BADGE[c.id];
  return num ? {num} : null;
}

type Tone = 'gain' | 'cost' | 'passive' | 'power' | 'score';
function awardTone(category: CardCategory, id: string, amount: string): Tone {
  if (category === 'curse' || category === 'vulnerability' || id === 'int_sabotage' || (id === 'int_bounty' && amount.startsWith('−'))) return 'cost';
  if (category !== 'upgrade') return 'score';
  // These passive effects change a hit. Other signed amounts improve the owner's stats.
  if ((id === 'upg_freeze' && amount.includes('speed')) || (id === 'upg_boom' && amount.includes('blast'))) return 'passive';
  if (/^[+−]/.test(amount)) return 'gain';
  return CARD_BY_ID[id]?.tag === 'active' ? 'power' : 'passive';
}

// The same copy appears on cream paper in the hand and in the build inspector.
// Only mark complete phrases, keeping who benefits and the sign explicit.
const conditions = /\b(?:melee|blast|hazard|close[- ]range|up close|long shot|ricochet|midair|airborne|in the air|within \d+s of (?:your|their) block|missing ≤\d+ HP)\b/gi;
const gains = /\b(?:gain \d+(?: (?:max )?HP|% melee damage)|\d+% (?:more|wider|faster|less push|melee reach)|\d+ extra (?:shots|charges)|cooldown drops by \d+%)|\+\d+%/gi;
const penalties = /\b(?:lose \d+%? max HP|\d+% (?:less damage|slower|bigger|damage per shot)|half speed(?: for)? [\d.]+s)/gi;
export function cardMarkup(rule: string, category: CardCategory | 'starter', id = ''): string {
  const mark = (tone: Tone) => (phrase: string) => `<b class="bf-${tone}">${phrase}</b>`;
  let text = esc(rule);
  if (category === 'starter') return text.replace(/\bbolt\b/i, mark('power')).replace(/\bto \d+\b/,mark('gain'));
  const parts = text.split(' · ');
  const badge = parts.length === 2 ? mark(awardTone(category,id,parts[0]))(parts[0]) + ' · ' : '';
  if (badge) text = parts[1];
  if (category === 'vulnerability' || category === 'mission') text = text.replace(conditions,mark('passive'));
  if (category === 'intrigue') text = text.replace(/they get \+\d+/i,mark('cost')).replace(/round 6|final round|50%/gi,mark('score'));
  if (category === 'curse') text = text.replace(/\d+%|\d+ max HP|twice as (?:long|much)|3× as hard|half as many/gi,mark('cost'));
  if (category === 'upgrade') {
    text = text.replace(gains,mark('gain')).replace(penalties,mark('cost'));
    if (id === 'upg_leech') text = text.replace(/heal for \d+%/i,mark('gain'));
    if (id === 'upg_double_jump') text = text.replace(/once more/i,mark('gain'));
    if (id === 'upg_ricochet') text = text.replace(/twice/i,mark('gain'));
    if (CARD_BY_ID[id]?.tag === 'active') text = text.replace(/\bblock\b|up to \d+ tiles/gi,mark('power'));
  }
  return badge + text;
}

export type CardState = 'idle' | 'hover' | 'picked' | 'revealing';

export interface CardViewOpts {
  /** Card id (cards-data.json). Null = a back with no known face (opponent secret, or not yet opened). */
  id: string | null;
  category: CardCategory;
  ledgerKind?: 'simulated' | 'chain';
  offline?: boolean;
  /** Public kit of the player who will get this effect. */
  kit?: StarterId;
  /** Show the sealed back. */
  sealed?: boolean;
  /** Key shown on the card (1-4). */
  hotkey?: number;
  /** Compact size for HUD / settlement use. */
  mini?: boolean;
}

const SECRET: Record<CardCategory, boolean> = { vulnerability: true, mission: true, intrigue: true, upgrade: false, curse: false };
export const isSecretCategory = (c: CardCategory): boolean => SECRET[c];

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export class CardView {
  readonly el: HTMLButtonElement;
  private front: HTMLElement;
  private caption: HTMLElement;
  private _state: CardState = 'idle';
  private _sealed: boolean;
  private _id: string | null;
  readonly category: CardCategory;

  constructor(private readonly opts: CardViewOpts) {
    const o = this.opts;
    this.category = o.category;
    this._id = o.id;
    this._sealed = !!o.sealed;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `cv cv-${o.category}${SECRET[o.category] ? ' cv-secret' : ' cv-public'}${o.mini ? ' cv-mini' : ''}`;
    el.innerHTML = `
      <span class="cv-flip">
        <span class="cv-face cv-front"></span>
        <span class="cv-face cv-back"><span class="cv-seal">${iconSvg('_lock', 'cv-ui')}</span><span class="cv-back-txt">${o.id ? 'LOCKED' : 'SEALED'}</span><span class="cv-back-sub">${opts.ledgerKind === 'chain' ? 'PRIVATE CARD' : 'PRACTICE CARD'}</span></span>
        <span class="cv-x" aria-hidden="true">✕</span>
      </span>
      <span class="cv-cap"></span>`;
    this.el = el;
    this.front = el.querySelector('.cv-front') as HTMLElement;
    this.caption = el.querySelector('.cv-cap') as HTMLElement;
    if (o.hotkey) el.dataset.hotkey = String(o.hotkey);
    this.paintFront();
    this.sync();
    this.setState('idle');
  }

  get id(): string | null { return this._id; }
  get state(): CardState { return this._state; }
  get sealed(): boolean { return this._sealed; }

  private paintFront(): void {
    const c = this._id ? CARD_BY_ID[this._id] : null;
    if (!c) { this.front.innerHTML = ''; return; }
    const offline = !!this.opts.offline;
    const effect = offline ? practiceFace(c.id,this.opts.kit) : undefined;
    const st = sticker(c,offline,effect?.badge);
    const power = offline ? POWER[c.id] : undefined;
    const text = this.opts.hotkey ? handRule(c,offline,effect) : effect?.rule ?? cardCopy(c, offline || this.category === 'vulnerability');
    const rule = cardRule(text, this.opts.ledgerKind ?? 'simulated');
    const name = cardName(c);
    const type = power?.family ?? c.tag?.toUpperCase() ?? categoryLabel(this.category, offline);
    const trigger = power && c.tag ? `<span class="cv-trigger">${c.tag}</span>` : '';
    if (c.tag) this.el.dataset.trigger = c.tag;
    else delete this.el.dataset.trigger;
    const emblem = SECRET[this.category] ? `<span class="cv-lock" aria-hidden="true">${lockIcon()}</span>` : '';
    const award = st ? `<span class="cv-award bf-${awardTone(c.category,c.id,st.num)}"><span class="cv-num">${esc(st.num)}</span>${st.unit ? `<small>${st.unit}</small>` : ''}</span>` : '';
    this.front.innerHTML = `
      <span class="cv-top"><span class="cv-key"></span><span class="cv-cat">${esc(type)}</span>${trigger}${emblem}</span>
      <span class="cv-win">${cardIcon(c.id)}</span>
      <span class="cv-name" style="--n:${name.length}">${esc(name)}</span>
      <span class="cv-text"><span class="cv-rule">${cardMarkup(rule,c.category,c.id)}</span></span>
      ${award}`;
    if (power) this.el.dataset.family = power.family;
    else delete this.el.dataset.family;
    const k = this.el.dataset.hotkey;
    (this.front.querySelector('.cv-key') as HTMLElement).textContent = k ? k : '';
  }
  private sync(): void {
    this.el.classList.toggle('is-sealed', this._sealed);
    this.front.setAttribute('aria-hidden', String(this._sealed));
    this.el.querySelector('.cv-back')!.setAttribute('aria-hidden', String(!this._sealed));
    const type = categoryLabel(this.category, !!this.opts.offline);
    if (this._sealed || !this._id) this.el.setAttribute('aria-label', `Sealed ${type} card`);
    else {
      const row = CARD_BY_ID[this._id];
      if (row) this.el.setAttribute('aria-label', `${type}${row.tag ? ' · ' + row.tag : ''}: ${cardName(row)}. ${cardRule(cardText(row, !!this.opts.offline, false, this.opts.kit), this.opts.ledgerKind ?? 'simulated')}`);
    }
  }

  setState(s: CardState): void {
    this._state = s;
    for (const k of ['idle', 'hover', 'picked', 'revealing']) this.el.classList.toggle(`is-${k}`, k === s);
    this.el.setAttribute('aria-pressed', String(s === 'picked'));
    if (s === 'revealing') window.setTimeout(() => { if (this._state === 'revealing') this.setState('idle'); }, 650);
  }

  /** Turn the card face down or face up (CSS flip, 0.45 s). A new face id may be given when turning face up. */
  setSealed(sealed: boolean, id?: string | null): void {
    if (id !== undefined && id !== this._id) { this._id = id; this.paintFront(); }
    if (sealed === this._sealed) return;
    this._sealed = sealed;
    this.sync();
    if (!sealed) this.setState('revealing');
  }

  setCaption(text: string): void { this.caption.textContent = text; this.el.classList.toggle('has-cap', !!text); }
  setDisabled(d: boolean): void { this.el.disabled = d; }
}
