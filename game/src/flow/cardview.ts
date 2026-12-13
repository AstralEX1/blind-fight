import { cardRule } from '../match-config';
// CardView: the ONE card component of the game. Front = public card, back = sealed (secret) card.
// All card visuals live here and in cardview.css, so the final art is a re-skin of this file and that CSS only.
// A sealed back never carries card data: an opponent's secret card is always the same element with the same timing.
import { CARD_BY_ID, SCORING, type CardCategory } from '../sim/carddata';
import './cardview.css';
import './v4/fonts.css';
import './v4/cardview.skin.css';
import COPY from './v4/copy-overrides.json';

// V4 skin: game-icons.net SVGs inlined at build time (CC BY 3.0, see v4/CREDITS.md).
const ICONS = import.meta.glob('./v4/assets/icons/game-icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const iconSvg = (name: string, cls: string): string => {
  const raw = ICONS[`./v4/assets/icons/game-icons/${name}.svg`];
  return raw ? raw.replace(/<\?xml[^>]*>/, '').replace('<svg', `<svg class="${cls}" aria-hidden="true" focusable="false"`) : '';
};
const COPY_BY_ID = COPY as Record<string, { name: string; rule: string }>;
const cardName = (c: { id: string; name: string }): string => COPY_BY_ID[c.id]?.name ?? c.name;
const cardText = (c: { id: string; text: string }): string => COPY_BY_ID[c.id]?.rule ?? c.text;

/** The one number on the sticker: points at stake on secret cards, the main stat on public cards. */
function sticker(c: { id: string; category: CardCategory; text: string }): { num: string; kind: string } | null {
  const cat = c.category;
  if (cat === 'vulnerability') return { num: `+${SCORING.vulnHit}`, kind: 'bad' };
  if (cat === 'mission') return { num: `+${SCORING.missionKill}`, kind: 'good' };
  if (cat === 'intrigue') {
    const key = ({ int_comeback: 'comeback', int_final_blow: 'finalBlow', int_clean_sheet: 'cleanSheet', int_jackpot: 'jackpot', int_bounty: 'bountyBonus' } as Record<string, keyof typeof SCORING>)[c.id];
    if (key && key in SCORING) return { num: `+${SCORING[key]}`, kind: 'good' };
    if (c.id === 'int_all_in') return { num: 'x2', kind: 'good' };
    return null;
  }
  const kind = cat === 'curse' ? 'bad' : '';
  if (c.id === 'upg_phoenix') return { num: '+1', kind };
  const t = c.text;
  const words: Array<[string, string]> = [['three times', 'x3'], ['twice', 'x2'], ['half', '1/2'], ['a third', '1/3'], ['a quarter', '1/4']];
  const m = /([+-]?\d+(?:\.\d+)?)\s?(%|s\b)?/.exec(t);
  const w = words.map(([a, b]) => [t.indexOf(a), b] as [number, string]).find(([i]) => i >= 0);
  if (m && (!w || m.index < w[0])) {
    let v = m[1];
    if (m[2] === '%' && v[0] !== '+' && v[0] !== '-') v = (cat === 'curse' ? '-' : '+') + v;
    return { num: v + (m[2] ?? ''), kind };
  }
  return w ? { num: w[1], kind } : null;
}
const hl = (text: string): string => esc(text).replace(/(\+\d+|\d+%|\b\d+\s+seconds?\b)/g, '<em>$1</em>');

export type CardState = 'idle' | 'hover' | 'picked' | 'revealing';

export interface CardViewOpts {
  /** Card id (cards-data.json). Null = a back with no known face (opponent secret, or not yet opened). */
  id: string | null;
  category: CardCategory;
  ledgerKind?: 'simulated' | 'chain';
  /** Show the sealed back. */
  sealed?: boolean;
  /** Key shown on the card (1-4). */
  hotkey?: number;
  /** Compact size for HUD / settlement use. */
  mini?: boolean;
}

const CAT_LABEL: Record<CardCategory, string> = {
  vulnerability: 'VULNERABILITY', mission: 'MISSION', upgrade: 'UPGRADE', curse: 'CURSE', intrigue: 'INTRIGUE',
};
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
    // The draft title already names the category. Put the skill type there on each card instead of over the rules.
    const skill = c.tag ? (c.tag === 'active' ? 'ACTIVE' : 'PASSIVE') : '';
    const tag = skill && !this.opts.hotkey ? `<span class="cv-tag">${skill}</span>` : '';
    const secret = SECRET[this.category];
    const st = sticker(c);
    const rule = cardRule(cardText(c), this.opts.ledgerKind ?? 'simulated');
    const name = cardName(c);
    const top = (secret
      ? `<span class="cv-lock" aria-hidden="true">${iconSvg('_lock', 'cv-ui')}</span><span class="cv-cat">${CAT_LABEL[this.category]}</span><span class="cv-only">· Only you</span>`
      : `<span class="cv-cat">${this.opts.hotkey && skill ? skill : CAT_LABEL[this.category]}</span><span class="cv-pub">PUBLIC</span>`)
      + (st ? `<span class="cv-num ${st.kind}">${esc(st.num)}</span>` : '');
    this.front.innerHTML = `
      <span class="cv-top">${top}</span>
      <span class="cv-name" style="--n:${name.length}">${esc(name)}</span>
      <span class="cv-win">${iconSvg(c.id, 'cv-art')}</span>
      <span class="cv-text">${hl(rule)}</span>
      ${tag}
      <span class="cv-key"></span>`;
    const k = this.el.dataset.hotkey;
    (this.front.querySelector('.cv-key') as HTMLElement).textContent = k ? k : '';
    this.el.setAttribute('aria-label', `${CAT_LABEL[this.category]}: ${name}. ${rule}`);
  }
  private sync(): void {
    this.el.classList.toggle('is-sealed', this._sealed);
    if (this._sealed || !this._id) this.el.setAttribute('aria-label', `Sealed ${CAT_LABEL[this.category]} card`);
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
