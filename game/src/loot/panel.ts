import { saveLook } from '../render/alien/cosmetics';
import type { BuilderHooks } from '../ui/builder';
import { drawPreview } from '../ui/gear-preview';
import { CATALOG, GEAR, GEAR_LABEL, TIERS, equip, type Gear, type Tier } from './catalog';
import { chestArt } from './chest-art';
import { SHARD } from './icons';
import { GUARANTEE, RULES, tierChance, type Chest, type Inventory, type Receipt } from './rewards';
import { wardrobe } from './store';
import './loot.css';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const quantity = (n: number) => n.toLocaleString('en-US');
const rate = (tier: Tier) => (tierChance(tier) * 100).toFixed(2) + '%';
const action = (id: string, label: string, cls = '') =>
  `<button type="button" class="loot-action ${cls}" data-do="${id}">${label}</button>`;
const topTier = (pending: Chest[]) => [...TIERS].reverse().find(t => pending.some(c => c.tier === t));

/** The same native dialog serves the title, match result and wardrobe. It never pauses a fight. */
export class LootPanel {
  private dialog = document.createElement('dialog');
  private menu = document.createElement('button');
  private toast = document.createElement('div');
  private result?: HTMLButtonElement;
  private timer = 0;
  private selected?: Tier;
  private inspecting?: Gear;
  private busy = false;
  private firstFight = false;
  private preferred?: number;
  private pause = document.createElement('button');
  private set: Gear[] = [];
  private unsubscribe: () => void;
  private pendingIds: number[] = [];
  onClose?: () => void;

  constructor(private readonly hooks: BuilderHooks) {
    this.pause.type = 'button';
    this.pause.id = 'loot-paused';
    this.pause.setAttribute('aria-haspopup', 'dialog');
    this.pause.onclick = () => this.show();
    document.querySelector('#resume-fight')?.before(this.pause);
    this.menu.id = 'btn-chests';
    this.menu.type = 'button';
    this.menu.setAttribute('aria-haspopup', 'dialog');
    this.menu.onclick = () => this.show();
    document.querySelector('#btn-customize')?.after(this.menu);
    this.dialog.id = 'loot-panel';
    this.dialog.setAttribute('aria-labelledby', 'loot-title');
    this.dialog.addEventListener('click', event => {
      const el = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-do]');
      if (el && !this.busy) void this.act(el);
    });
    this.dialog.addEventListener('close', () => this.onClose?.());
    this.dialog.addEventListener('cancel', e => { if (this.busy) e.preventDefault(); });
    this.toast.className = 'loot-earned';
    this.toast.setAttribute('role', 'status');
    document.body.append(this.dialog, this.toast);
    this.unsubscribe = wardrobe.subscribe(() => this.refresh());
    this.refresh();
  }

  dispose(): void {
    this.unsubscribe();
    clearTimeout(this.timer);
    this.dialog.remove();
    this.toast.remove();
    this.menu.remove();
    this.pause.remove();
    this.result?.remove();
  }

  /** A compact receipt, after the score is booked, never an extra stop in the match flow. */
  earned(chest: Chest): void {
    if (this.result?.isConnected) return;
    clearTimeout(this.timer);
    this.toast.dataset.tier = chest.tier;
    const prefix = chest.seal?.source === 'hit' ? 'FHE bonus · ' : '+1 ';
    this.toast.innerHTML = `${chestArt(chest.tier)}<span>${prefix}${chest.tier} chest</span>`;
    this.toast.classList.add('show');
    this.timer = window.setTimeout(() => this.toast.classList.remove('show'), 1550);
  }

  /** Only solo play can wait for this one-time introduction. Escape or Later resumes immediately. */
  welcome(chest: Chest): Promise<void> {
    return new Promise(resolve => {
      this.firstFight = true;
      this.preferred = chest.id;
      this.dialog.addEventListener('close', () => { this.firstFight = false; this.preferred = undefined; resolve(); }, { once: true });
      this.show();
    });
  }

  lockRematch(): void {
    if (this.result) this.result.disabled = true;
    if (this.dialog.open) this.dialog.close();
  }

  settlement(): void {
    this.toast.classList.remove('show');
    const row = document.querySelector('.bf-settle .bf-sbtns');
    if (!row) return;
    const button = this.result = document.createElement('button');
    button.id = 'loot-results';
    button.type = 'button';
    button.className = 'btn';
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => this.show();
    row.prepend(button);
    this.refresh();
  }

  private refresh(): void {
    const { pending } = wardrobe.read();
    const n = pending.length;
    this.pause.hidden = !n;
    this.pause.textContent = `OPEN CHESTS · ${n}`;
    const badge = n ? `<b>${n}</b>` : '';
    const icon = chestArt(topTier(pending) ?? 'rare');
    const collection = document.getElementById('open-collection');
    const ready = collection?.querySelector<HTMLElement>('.home-badge');
    if (ready) {
      ready.hidden = !n;
      ready.textContent = n > 99 ? '99+' : String(n);
      collection!.setAttribute('aria-label', n ? `Collection, ${count(n, 'chest')} ready` : 'Collection');
    }
    this.menu.innerHTML = `<span>${icon}${badge}</span>CHESTS`;
    this.menu.setAttribute('aria-label', `Chests, ${n} ready`);
    this.menu.dataset.bfTip = n ? `Open ${count(n, 'chest')} for cosmetic gear.` : 'Earn one chest per scored fight, win or lose.';
    if (this.result) {
      this.result.hidden = !n;
      this.result.setAttribute('aria-label', `Open ${count(n, 'chest')}`);
      this.result.dataset.bfTip = `Open ${count(n, 'chest')}`;
      this.result.innerHTML = icon + `<span>${n > 99 ? '99+' : n}<span class="loot-unit"> ${n === 1 ? 'CHEST' : 'CHESTS'}</span></span>`;
    }
  }

  show(): void {
    this.hooks.sound('ui_click');
    const { pending } = wardrobe.read();
    this.selected = (pending.find(c => c.id === this.preferred) ?? pending.find(c => c.seal))?.tier;
    this.home();
  }

  inspect(item: Gear): void {
    this.hooks.sound('card_tick');
    this.inspecting = item;
    const state = wardrobe.read();
    const { price } = RULES[item.rarity];
    const owned = state.owned.includes(item.key);
    const need = price - state.shards;
    const controls = owned ? action('equip', 'EQUIP', 'primary') : need <= 0 ?
      action('buy', `UNLOCK & EQUIP · ${SHARD} <span class="bf-cost">${price}</span>`, 'primary') :
      action('home', state.pending.length ? 'OPEN CHESTS' : 'DROP RATES', 'primary');
    this.paint(state, 'Item preview', `
      <div class="loot-inspect" data-tier="${item.rarity}">
        <div class="loot-sample"><canvas width="420" height="420"></canvas></div>
        <div class="loot-description">
          <strong>${item.rarity} · ${GEAR_LABEL[item.slot]}</strong>
          <h3>${item.name}</h3>
          ${owned ? '' : `<div class="loot-progress">${SHARD} ${quantity(state.shards)} / ${price} shards</div>
            <progress max="${price}" value="${Math.min(state.shards, price)}" aria-label="Shards toward unlock"></progress>`}
        </div>
      </div>`, action('close', 'BACK') + controls, 'inspect');
    drawPreview(this.dialog.querySelector('canvas')!, equip(this.hooks.getLook(), item), item.slot);
  }

  private paint(state: Inventory, title: string, body: string, footer: string, page: string): void {
    const d = this.dialog;
    d.dataset.page = page;
    d.innerHTML = `
      <header><h2 id="loot-title">${title}</h2>
        <button type="button" class="loot-balance" data-tip-button data-bf-tip="Duplicates give you shards to spend in Customize." aria-label="${quantity(state.shards)} shards">${SHARD} ${quantity(state.shards)}<span> shards</span></button>
        <button type="button" data-do="close" class="loot-close" aria-label="Close">×</button>
      </header>
      ${wardrobe.temporary ? '<p class="loot-warning" role="alert">Storage blocked · Progress lasts one session</p>' : ''}
      <div class="loot-content">${body}</div>
      <footer>${footer}</footer>`;
    if (!d.open) d.showModal();
    const focus = d.querySelector<HTMLButtonElement>('.primary, [data-do="next"]') ?? d.querySelector<HTMLButtonElement>('.loot-close');
    focus?.focus({ preventScroll: true });
    d.scrollTop = 0;
  }

  private home(): void {
    const state = wardrobe.read();
    const { pending } = state;
    if (!pending.length) { this.odds(state); return; }
    const tier = this.selected && pending.some(c => c.tier === this.selected) ? this.selected : topTier(pending)!;
    this.selected = tier;
    const rule = RULES[tier];
    const candidates = pending.filter(c => c.tier === tier);
    const pick = candidates.find(c => c.id === this.preferred) ??
      candidates.find(c => c.seal) ?? candidates[0];
    this.pendingIds = [pick.id, ...pending.filter(c => c.id !== pick.id).map(c => c.id)];
    const buttons = TIERS.map(t => {
      const n = pending.filter(c => c.tier === t).length;
      return `<button type="button" data-do="select" data-tier="${t}" aria-pressed="${t === tier}" aria-label="${t}, ${n} ready" ${n ? '' : 'disabled'}>
        ${chestArt(t)}<span>${t}<b>×${n}</b></span></button>`;
    }).join('');
    const welcome = pick.id === GUARANTEE || pick.seal?.source === 'deal';
    const privateHit = pick.seal?.source === 'hit';
    const label = privateHit ? 'FHE · Secret hit bonus' : pick.seal ? 'FHE · Private draw'
      : welcome ? 'First fight bonus' : '';
    const offer = welcome ? '5 pieces · Legendary weapon skin'
      : `${rule.clothes} pieces · ${privateHit ? 'Guaranteed' : rule.bonus + '%'} weapon skin`;
    this.paint(state, `Chests · ${pending.length}`, `
      <div class="loot-stage" data-tier="${tier}">
        <div class="loot-hero">${chestArt(tier)}</div>
        <div class="loot-info">
          ${label ? `<span class="loot-kicker">${label}</span>` : ''}
          <h3>${tier} chest</h3>
          <p>${offer}</p>
          ${pick.seal ? `<p class="loot-private">${privateHit ? 'Private Zama hint confirmed a hit.' : 'Skin drawn from your private Zama deal.'} Clothing rolls locally.</p>` : ''}
          <div class="loot-picker" role="group" aria-label="Choose chest rarity">${buttons}</div>
        </div>
      </div>`, (this.firstFight ? action('close', 'LATER', 'link later') : action('odds', 'DROP RATES', 'link')) + (pending.length > 1 ? action('all', 'OPEN ALL · ' + pending.length) : '') + action('open', 'OPEN CHEST', 'primary'), 'ready');
  }

  private odds(state: Inventory): void {
    const n = state.pending.length;
    const rows = TIERS.map(t => {
      const r = RULES[t];
      return `<article data-tier="${t}">${chestArt(t)}<strong>${t}</strong><b>${rate(t)}</b>
        <span>${r.clothes} pieces</span><span>${r.bonus}% weapon skin</span>
        <small>${SHARD} <span class="loot-gain">+${r.refund}</span> per ${t} duplicate</small></article>`;
    }).join('');
    this.paint(state, n ? 'Drop rates' : 'Chests', `
      <section class="loot-odds">
        ${n ? '' : '<h3>One chest per scored fight</h3>'}
        <p>${state.earned ? 'Standard drops · Best of two rolls' : 'Your first chest is legendary. Standard odds follow.'}</p>
        <div class="loot-rates">${rows}</div>
        <button type="button" class="loot-guide" data-docs="league" data-docs-anchor="chests" aria-haspopup="dialog">Chest guide in Docs</button>
      </section>`, `<span class="loot-owned">${state.owned.length} / ${CATALOG.length} collected</span>` + action(n ? 'home' : 'close', n ? 'BACK' : 'DONE', 'primary'), 'odds');
  }

  private reveal(result: Receipt): void {
    // Another tab may already have claimed the chest that was selected here.
    if (!result.first) { this.home(); return; }
    const tier = result.first.tier;
    this.hooks.sound('card_pick');
    const state = wardrobe.read();
    const { pending } = state;
    const fresh = result.drops.filter(d => !d.shards);
    const repeats = result.drops.length - fresh.length;
    const bulk = result.count > 1;
    const shown = bulk ? fresh.sort((a, b) => TIERS.indexOf(b.item.rarity) - TIERS.indexOf(a.item.rarity)) : result.drops;
    const cards = shown.map(({ item, shards, fhe }, i) => `
      <button type="button" class="loot-card" data-tier="${item.rarity}" data-do="wear" data-gear="${item.key}" data-bf-tip="${GEAR_LABEL[item.slot]} · ${item.rarity}" style="--delay:${Math.min(i, 5) * 45}ms">
        <small>${item.rarity}</small>
        <canvas width="256" height="256" aria-hidden="true"></canvas>
        ${fhe ? '<span>FHE · Weapon skin</span>' : ''}<strong>${item.name}</strong>
        ${shards ? `<em>Duplicate ${SHARD} +${shards}</em>` : repeats && !bulk ? '<em>NEW</em>' : ''}
        <b>EQUIP</b>
      </button>`).join('');
    this.set = !bulk && (result.first.id === GUARANTEE || result.first.seal?.source === 'deal') ? result.drops.map(d => d.item) : [];
    const summary = [fresh.length && `${fresh.length} new`, repeats && count(repeats, 'duplicate'), result.shards && `<span class="loot-gain">+${quantity(result.shards)} shards</span>`].filter(Boolean).join(' · ');
    this.paint(state, bulk ? count(result.count, 'chest') + ' opened' : tier + ' chest', `
      <div class="loot-reveal" data-tier="${tier}">
        <div class="loot-opened">${chestArt(tier, true)}<h3 role="status">${summary}</h3></div>
        ${cards ? `<div class="loot-cards ${shown.length > 5 ? 'many' : ''}">${cards}</div>` :
          '<p>Spend shards in Customize.</p>'}
      </div>`, (this.set.length ? action('set', 'EQUIP ALL', 'equip-set') : '') + action('close', this.firstFight ? 'CONTINUE' : 'DONE', pending.length ? '' : 'primary') +
      (pending.length ? action('next', 'NEXT CHEST · ' + pending.length, 'primary') : ''), 'rewards');
    this.dialog.querySelectorAll<HTMLCanvasElement>('.loot-card canvas').forEach((cv, i) => {
      const item = shown[i].item;
      drawPreview(cv, equip(this.hooks.getLook(), item), item.slot);
    });
    this.markEquipped();
  }

  private markEquipped(): void {
    const look = this.hooks.getLook();
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-gear]').forEach(el => {
      const item = GEAR.get(el.dataset.gear!)!;
      const active = look[item.slot] === item.id;
      el.setAttribute('aria-pressed', String(active));
      el.querySelector('b')!.textContent = active ? 'EQUIPPED' : 'EQUIP';
    });
  }

  private async act(el: HTMLButtonElement): Promise<void> {
    const op = el.dataset.do;
    if (op === 'close') { this.dialog.close(); return; }
    if (op === 'home' || op === 'next') { this.home(); return; }
    if (op === 'odds') { this.odds(wardrobe.read()); return; }
    if (op === 'select') {
      this.selected = el.dataset.tier as Tier;
      this.hooks.sound('card_tick');
      this.home();
      this.dialog.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    this.busy = true;
    try {
      if (op === 'set') {
        const owned = wardrobe.read().owned;
        const look = this.set.filter(item => owned.includes(item.key)).reduce(equip, this.hooks.getLook());
        saveLook(look);
        this.hooks.setLook(look);
        this.hooks.sound('card_land');
        this.markEquipped();
        el.disabled = true;
        el.textContent = 'EQUIPPED';
      } else if (op === 'open' || op === 'all') {
        const ids = op === 'all' ? this.pendingIds : this.pendingIds.slice(0, 1);
        const receipt = await wardrobe.open(ids);
        if (this.dialog.open) this.reveal(receipt);
      } else {
        const item = op === 'wear' ? GEAR.get(el.dataset.gear!) : this.inspecting;
        if (!item) return;
        if (op === 'buy') await wardrobe.buy(item.key);
        if (!wardrobe.read().owned.includes(item.key)) { this.inspect(item); return; }
        const look = equip(this.hooks.getLook(), item);
        saveLook(look);
        this.hooks.setLook(look);
        this.hooks.sound('card_land');
        if (op === 'wear') this.markEquipped();
        else this.dialog.close();
      }
    } finally { this.busy = false; }
  }
}
