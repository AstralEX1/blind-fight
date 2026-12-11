import { cardRule } from '../match-config';
// CardView: the ONE card component of the game. Front = public card, back = sealed (secret) card.
// All card visuals live here and in cardview.css, so the final art is a re-skin of this file and that CSS only.
// A sealed back never carries card data: an opponent's secret card is always the same element with the same timing.
import { CARD_BY_ID, type CardCategory } from '../sim/carddata';
import './cardview.css';

export type CardState = 'idle' | 'hover' | 'picked' | 'banned' | 'burned' | 'revealing';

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
        <span class="cv-face cv-back"><span class="cv-seal"><i></i></span><span class="cv-back-txt">SEALED</span></span>
        <span class="cv-x" aria-hidden="true">✕</span>
        <span class="cv-fire" aria-hidden="true">BURNED</span>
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
    const tag = c.tag ? `<span class="cv-tag">${c.tag === 'active' ? 'ACTIVE' : 'PASSIVE'}</span>` : '';
    this.front.innerHTML = `
      <span class="cv-top"><span class="cv-cat">${CAT_LABEL[this.category]}</span>${SECRET[this.category] ? '<span class="cv-lock">🔒 ONLY YOU</span>' : '<span class="cv-pub">PUBLIC</span>'}</span>
      <span class="cv-name">${esc(c.name)}</span>
      <span class="cv-text">${esc(cardRule(c.text, this.opts.ledgerKind ?? 'simulated'))}</span>
      ${tag}
      <span class="cv-key"></span>`;
    const k = this.el.dataset.hotkey;
    (this.front.querySelector('.cv-key') as HTMLElement).textContent = k ? k : '';
    this.el.setAttribute('aria-label', `${CAT_LABEL[this.category]}: ${c.name}. ${cardRule(c.text, this.opts.ledgerKind ?? 'simulated')}`);
  }
  private sync(): void {
    this.el.classList.toggle('is-sealed', this._sealed);
    if (this._sealed || !this._id) this.el.setAttribute('aria-label', `Sealed ${CAT_LABEL[this.category]} card`);
  }

  setState(s: CardState): void {
    this._state = s;
    for (const k of ['idle', 'hover', 'picked', 'banned', 'burned', 'revealing']) this.el.classList.toggle(`is-${k}`, k === s);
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
