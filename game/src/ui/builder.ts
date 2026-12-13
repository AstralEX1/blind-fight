import { ITEMS, Look, SLOTS, TINTS, saveLook } from '../render/alien/cosmetics';
import { SKINS, skinById } from '../render/alien/skins';
import type Phaser from 'phaser';
import { BuilderScene } from '../scenes/Builder';
import { VIEW_SCALE } from '../render/view';
import { WORLD_W } from '../sim/constants';
import { canWear, equip, GEAR, shuffleOutfit, wearable, type Gear, type GearSlot } from '../loot/catalog';
import { RULES } from '../loot/rewards';
import { FINISHES } from '../loot/finishes';
import { wardrobe } from '../loot/store';
import { drawPreview } from './gear-preview';
import { LootPanel } from '../loot/panel';
import { SHARD, LOCK } from '../loot/icons';
import './builder.css';

// Optional character builder (start screen CUSTOMIZE): tabs Character / Hat / Face / Back, a tile grid,
// RANDOM and DONE. The live preview is the real fighter in BuilderScene behind the transparent stage cell.
// Owned items equip immediately. Locked items preview on the builder rig only.

export interface BuilderHooks {
  getLook(): Look;
  /** Called on every change with the new look (the arena updates its fighter and colours; the caller saves nothing). */
  setLook(look: Look): void;
  sound(name: string): void;
}

type Tab = 'skin' | GearSlot;
const RANDOM_HINT = 'Shuffle owned gear. Keep your weapon skin.';
const TABS: { id: Tab; label: string }[] = [
  { id: 'skin', label: 'SKIN' }, { id: 'hat', label: 'HAT' }, { id: 'face', label: 'EYES' }, { id: 'mouth', label: 'MOUTH' },
  { id: 'body', label: 'OUTFIT' }, { id: 'back', label: 'BACK' }, { id: 'hands', label: 'HANDS' }, { id: 'finish', label: 'WEAPON' },
];

const DICE = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="#1c1e28"/><g fill="#ffd24a"><circle cx="8" cy="8" r="1.8"/><circle cx="16" cy="8" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="8" cy="16" r="1.8"/><circle cx="16" cy="16" r="1.8"/></g></svg>';

// ---- the overlay ------------------------------------------------------------------------------------

export function initBuilder(arena: Phaser.Scene, hooks: BuilderHooks): LootPanel {
  const loot = new LootPanel(hooks);
  arena.events.once('shutdown', () => loot.dispose());
  const btn = document.querySelector('#btn-customize') as HTMLButtonElement | null;
  if (!btn) return loot;

  const root = document.createElement('section');
  root.id = 'screen-builder';
  root.hidden = true;
  root.setAttribute('aria-labelledby', 'bld-title');
  root.innerHTML = `
    <div id="bld-stage">
      <div id="bld-title">CUSTOMIZE</div>
      <div id="bld-name" role="status"></div>
    </div>
    <div id="bld-panel">
      <div id="bld-stock">
        <strong id="bld-count"></strong>
        <button id="bld-chests" type="button" aria-haspopup="dialog" data-bf-tip="Open chests. Duplicates give you shards."></button>
        <button type="button" class="loot-balance" data-tip-button data-bf-tip="Duplicates give you shards. Preview a locked item to spend them.">${SHARD}<b id="bld-shards"></b> shards</button>
      </div>
      <div id="bld-tabs" role="tablist" aria-label="Equipment"></div>
      <div id="bld-swatches" role="radiogroup" aria-label="Colour"></div>
      <div id="bld-grid" role="listbox" aria-label="Items"></div>
      <div id="bld-bar">
        <button id="bld-random" class="btn bld-random" data-bf-tip="${RANDOM_HINT}">${DICE}<span>RANDOM</span></button>
        <button id="bld-done" class="btn bld-done">DONE</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const $ = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const stage = $('#bld-stage');
  const tabsEl = $('#bld-tabs');
  const grid = $('#bld-grid');
  const swEl = $('#bld-swatches');
  let tab: Tab = 'skin';
  let look: Look = hooks.getLook();
  let open = false;
  let sceneAdded = false;
  let preview: Gear | null = null;
  const random = $('#bld-random');

  function tryOn(item: Gear | null): void {
    preview = item;
    scene()?.setLook(item ? equip(look, item) : look);
    swEl.querySelectorAll('button').forEach(b => { b.disabled = !!item; });
    random.innerHTML = item ? `GET · ${SHARD}<span class="bf-cost">${RULES[item.rarity].price}</span>` : DICE + '<span>RANDOM</span>';
    random.classList.toggle('offer', !!item);
    random.dataset.bfTip = item ? 'Preview before spending shards.' : RANDOM_HINT;
    random.setAttribute('aria-label', item ? `How to unlock ${item.name} for ${RULES[item.rarity].price} shards` : 'Random outfit');
    mark();
  }

  TABS.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'bld-tab'; b.dataset.tab = t.id; b.textContent = t.label; b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', 'bld-grid');
    b.addEventListener('click', () => {
      if (t.id === tab) return;
      hooks.sound('card_tick');
      if (preview) tryOn(null);
      tab = t.id;
      scene()?.showFinish(tab === 'finish');
      renderTabs();
      renderGrid();
      mark();
      grid.scrollTop = 0;
    });
    tabsEl.appendChild(b);
  });

  function itemsOf(t: Tab): { id: string; name: string }[] {
    if (t === 'skin') return SKINS;
    if (t === 'finish') return [{ id: 'none', name: 'Original' }, ...FINISHES];
    return ITEMS[t];
  }
  const cur = (t: Tab): string => look[t] ?? 'none';
  const withItem = (t: Tab, id: string): Look => ({ ...look, [t]: id });

  function renderTabs(): void {
    tabsEl.querySelectorAll<HTMLElement>('.bld-tab').forEach(b => {
      const on = b.dataset.tab === tab;
      b.tabIndex = on ? 0 : -1;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      if (on) grid.setAttribute('aria-label', b.textContent ?? 'Items');
    });
  }

  /** Colour swatches for the open slot: the first dot is the item's own colours. */
  function renderSwatches(): void {
    const slot = tab === 'skin' || tab === 'finish' ? null : tab;
    swEl.hidden = !slot;
    swEl.innerHTML = '';
    if (!slot) return;
    const on = look.tint?.[slot] ?? 0;
    TINTS.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'bld-sw' + (on === i ? ' on' : '') + (i === 0 ? ' own' : '');
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', t.name); b.setAttribute('aria-checked', String(on === i));
      b.tabIndex = on === i ? 0 : -1;
      b.dataset.bfTip = t.name;
      if (t.css) b.style.setProperty('--c', t.css);
      b.addEventListener('click', () => {
        if (look.tint[slot] === i) return;
        hooks.sound('card_tick');
        apply({ ...look, tint: { ...look.tint, [slot]: i } });
        swEl.querySelector<HTMLButtonElement>('.on')?.focus({preventScroll:true});
      });
      swEl.appendChild(b);
    });
  }

  function renderGrid(): void {
    renderSwatches();
    grid.innerHTML = '';
    const { owned, shards, pending } = wardrobe.read();
    $('#bld-shards').textContent = shards.toLocaleString('en-US');
    $('#bld-chests').textContent = pending.length ? `CHESTS · ${pending.length}` : 'CHESTS';
    const unlocked = (id: string) => tab === 'skin' || canWear(owned, tab, id);
    const items = [...itemsOf(tab)].sort((a, b) => Number(unlocked(b.id)) - Number(unlocked(a.id)));
    const collectible = items.filter(i => i.id !== 'none');
    $('#bld-count').textContent = `${collectible.filter(i => unlocked(i.id)).length} / ${collectible.length} owned`;
    items.forEach((it, i) => {
      const el = document.createElement('button');
      el.className = 'bld-tile' + (cur(tab) === it.id ? ' on' : '');
      el.dataset.id = it.id;
      if (tab === 'skin') el.style.setProperty('--tone', skinById(it.id)?.css ?? 'var(--acc)');
      const gear = GEAR.get(tab + ':' + it.id);
      const locked = !unlocked(it.id);
      if (gear) el.dataset.tier = gear.rarity;
      el.classList.toggle('locked', locked);
      el.setAttribute('role', 'option');
      el.setAttribute('aria-label', gear ? `${it.name}, ${gear.rarity}, ${locked ? 'locked' : 'owned'}` : it.name);
      el.style.animationDelay = `${Math.min(i, 14) * 18}ms`;
      const cv = document.createElement('canvas');
      cv.width = cv.height = Math.round(112 * Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
      el.appendChild(cv);
      const label = document.createElement('span');
      label.textContent = it.name;
      el.appendChild(label);
      if (locked) el.insertAdjacentHTML('beforeend', LOCK);
      if (gear) el.dataset.bfTip = `${it.name} · ${gear.rarity}` + (locked ? ` · ${RULES[gear.rarity].price} shards` : '');
      el.addEventListener('click', () => {
        if (locked && gear) {
          hooks.sound('card_tick');
          tryOn(gear);
          return;
        }
        hooks.sound('card_land');
        apply(withItem(tab, it.id));
      });
      grid.appendChild(el);
      drawPreview(cv, withItem(tab, it.id), tab);
    });
  }

  function mark(): void {
    grid.querySelectorAll<HTMLElement>('.bld-tile').forEach(el => {
      const selected = el.dataset.id === cur(tab);
      const trying = preview?.id === el.dataset.id && preview?.slot === tab;
      el.classList.toggle('preview', trying);
      el.classList.toggle('on', selected);
      el.setAttribute('aria-selected', String(selected));
      el.tabIndex = selected ? 0 : -1;
    });
    const sk = skinById(look.skin);
    const item = itemsOf(tab).find(i => i.id === cur(tab));
    const gear = preview ?? GEAR.get(tab + ':' + item?.id);
    $('#bld-name').textContent = gear ? `${preview ? 'Preview · ' : ''}${gear.name} · ${gear.rarity}` : sk?.name ?? '';
    root.style.setProperty('--acc', sk?.css ?? '#5cf2ff');
  }

  /** Applies and saves a look; `redraw` re-renders the thumbnails (the body or another item changed). */
  function apply(next: Look, hop = true): void {
    if (preview) tryOn(null);
    const allowed = wearable(next, wardrobe.read().owned);
    const changed = (['skin', ...SLOTS, 'finish'] as Tab[]).filter((k) => allowed[k] !== look[k]);
    const tinted = SLOTS.some((sl) => allowed.tint[sl] !== look.tint[sl]);
    look = allowed;
    saveLook(look);
    hooks.setLook(look);
    const sc = scene();
    sc?.setLook(look);
    if (hop) sc?.hop();
    // Tiles show the current look with their own item swapped in: they change only when another slot changed.
    if (tinted || changed.some(k => k !== tab)) redrawThumbs();
    if (tinted || changed.length > 1) renderSwatches();
    mark();
  }

  function redrawThumbs(): void {
    grid.querySelectorAll<HTMLElement>('.bld-tile').forEach((el) => drawPreview(el.querySelector('canvas') as HTMLCanvasElement, withItem(tab, el.dataset.id as string), tab));
  }

  const scene = (): BuilderScene | null => (open ? (arena.scene.get('builder') as BuilderScene | null) : null);

  /** The stage cell as a rectangle in game pixels, clipped to the canvas. */
  BuilderScene.stage = () => {
    const cv = document.querySelector('#game canvas') as HTMLCanvasElement | null;
    if (!cv) return null;
    const c = cv.getBoundingClientRect(); const s = stage.getBoundingClientRect();
    if (!c.width || !c.height) return null;
    const x0 = Math.max(s.left, c.left); const x1 = Math.min(s.right, c.right);
    const y0 = Math.max(s.top, c.top); const y1 = Math.min(s.bottom, c.bottom);
    const k = (WORLD_W * VIEW_SCALE) / c.width; // game pixels per CSS pixel (canvas is WORLD_W * VIEW_SCALE wide)
    return { x: (x0 - c.left) * k, y: (y0 - c.top) * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
  };
  const reflow = () => {
    if (arena.scale.getParentBounds()) arena.scale.refresh();
    if (open && sceneAdded && arena.scene.isActive('builder')) scene()?.layout();
  };
  const resize = new ResizeObserver(() => { if (open) requestAnimationFrame(reflow); });
  resize.observe(stage);
  arena.events.once('shutdown', () => resize.disconnect());

  function show(): void {
    look = hooks.getLook();
    open = true;
    document.querySelector<HTMLElement>('#screen-start')!.hidden = true;
    root.hidden = false;
    document.body.classList.add('building');
    reflow();
    tab = 'skin';
    renderTabs(); renderGrid(); mark();
    grid.scrollTop = 0;
    tabsEl.querySelector<HTMLButtonElement>('.on')?.focus({preventScroll:true});
    if (!sceneAdded) { arena.scene.add('builder', BuilderScene, false); sceneAdded = true; }
    arena.scene.launch('builder', { look });
    arena.scene.pause();
    arena.scene.setVisible(false);
    hooks.sound('ui_click');
  }

  function close(): void {
    if (!open) return;
    if (preview) tryOn(null);
    arena.scene.stop('builder');
    open = false;
    arena.scene.resume();
    arena.scene.setVisible(true);
    root.hidden = true;
    document.body.classList.remove('building');
    reflow();
    document.querySelector<HTMLElement>('#screen-start')!.hidden = false;
    document.getElementById('open-collection')?.focus({preventScroll:true});
    hooks.sound('ui_click');
  }

  btn.addEventListener('click', show);
  $('#bld-done').addEventListener('click', close);
  random.addEventListener('click', () => {
    if (preview) { loot.inspect(preview); return; }
    hooks.sound('ui_click');
    const b = $('#bld-random'); b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
    apply(shuffleOutfit(wardrobe.read().owned, look.finish), true);
    grid.querySelector<HTMLElement>('.on')?.scrollIntoView({block:'nearest'});
  });
  // Use native Enter/Space on each focused button. Arrow keys navigate one group at a time.
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const group = (e.target as HTMLElement).closest<HTMLElement>('#bld-tabs,#bld-grid,#bld-swatches');
    if (!group || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    const items = Array.from(group.querySelectorAll('button'));
    const i = items.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const cols = group === grid ? getComputedStyle(group).gridTemplateColumns.split(' ').length : 1;
    const delta = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : cols;
    const next = items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + delta + items.length) % items.length];
    next.focus();
    if (group !== grid) next.click();
  });

  // The start-screen button shows the current look as a small thumbnail.
  const thumb = document.createElement('canvas');
  thumb.width = thumb.height = Math.round(72 * Math.min(2, Math.max(1, window.devicePixelRatio || 1))); thumb.className = 'cust-thumb';
  btn.prepend(thumb);
  const paintBtn = () => drawPreview(thumb, hooks.getLook(), 'hat');
  $('#bld-chests').addEventListener('click', () => loot.show());
  loot.onClose = () => {
    paintBtn();
    if (!open) return;
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset.id;
    const scroll = grid.scrollTop;
    look = hooks.getLook();
    tryOn(null);
    scene()?.showFinish(tab === 'finish');
    renderGrid(); mark();
    if (focusedId) grid.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
    grid.scrollTop = scroll;
  };
  paintBtn();
  new MutationObserver(paintBtn).observe(document.querySelector('#screen-start')!, { attributes: true, attributeFilter: ['hidden'] });
  return loot;
}
