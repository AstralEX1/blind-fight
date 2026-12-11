import Phaser from 'phaser';
import { ITEMS, Look, SLOTS, Slot, TINTS, randomLook, saveLook } from '../render/alien/cosmetics';
import { CanvasGfx } from '../render/alien/gfx';
import { SKINS, skinById } from '../render/alien/skins';
import { FighterView } from '../render/fighter';
import { BuilderScene, PREVIEW_MAP, previewPlayer } from '../scenes/Builder';
import { VIEW_SCALE } from '../render/view';
import { WORLD_W } from '../sim/constants';
import './builder.css';

// Optional character builder (start screen CUSTOMIZE): tabs Character / Hat / Face / Back, a tile grid,
// RANDOM and DONE. The live preview is the real fighter in BuilderScene behind the transparent stage cell.
// Every tap equips and saves at once (localStorage via saveLook). Visual only.

export interface BuilderHooks {
  getLook(): Look;
  /** Called on every change with the new look (the arena updates its fighter and colours; the caller saves nothing). */
  setLook(look: Look): void;
  sound(name: string): void;
}

type Tab = 'skin' | Slot;
const TABS: { id: Tab; label: string }[] = [
  { id: 'skin', label: 'ALIEN' }, { id: 'hat', label: 'HAT' }, { id: 'face', label: 'EYES' }, { id: 'mouth', label: 'MOUTH' },
  { id: 'body', label: 'OUTFIT' }, { id: 'back', label: 'BACK' }, { id: 'hands', label: 'HANDS' },
];

const DICE = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="#1c1e28"/><g fill="#ffd24a"><circle cx="8" cy="8" r="1.8"/><circle cx="16" cy="8" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="8" cy="16" r="1.8"/><circle cx="16" cy="16" r="1.8"/></g></svg>';

// ---- thumbnails: the same drawing code, on a 2D canvas ----------------------------------------------

type Focus = 'body' | 'head' | 'face' | 'mouth' | 'torso' | 'back' | 'hands';
const FOCUS: Record<Focus, { cx: number; cy: number; span: number }> = {
  body: { cx: 2, cy: 40, span: 100 }, // cx: px from the pelvis x, cy: px above the feet
  head: { cx: 3, cy: 58, span: 58 },
  face: { cx: 3, cy: 43, span: 40 },
  mouth: { cx: 3, cy: 40, span: 40 },
  torso: { cx: 2, cy: 30, span: 38 },
  back: { cx: -8, cy: 34, span: 92 },
  hands: { cx: 4, cy: 22, span: 46 },
};

let kit: { v: FighterView; p: ReturnType<typeof previewPlayer> } | null = null;

function drawThumb(cv: HTMLCanvasElement, look: Look, focus: Focus): void {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  if (!kit) {
    const p = previewPlayer();
    const v = new FighterView(0xffffff, 0x888888, p.x, p.y, skinById(look.skin) ?? null);
    v.showHud = false;
    kit = { v, p };
  }
  const { v, p } = kit;
  // A tile shows one slot: the other slots are hidden so the item reads clearly (the body tab shows everything).
  const only = (s: Slot, f: Focus) => (focus === f ? look[s] : 'none');
  const shown: Look = focus === 'body' ? look : { ...look, hat: only('hat', 'head'), face: only('face', 'face'), mouth: only('mouth', 'mouth'), body: only('body', 'torso'), back: only('back', 'back'), hands: only('hands', 'hands') };
  v.setLook(shown);
  v.reset(p.x, p.y);
  v.update(p, PREVIEW_MAP, 1 / 60); // first update snaps the rig to the standing pose
  const f = FOCUS[focus];
  const S = cv.width;
  const sc = S / f.span;
  ctx.clearRect(0, 0, S, S);
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.scale(sc, sc);
  ctx.translate(-(p.x + f.cx), -(p.y + p.hh - f.cy));
  v.draw(new CanvasGfx(ctx) as unknown as Phaser.GameObjects.Graphics, p, 0);
  ctx.restore();
}

// ---- the overlay ------------------------------------------------------------------------------------

export function initBuilder(arena: Phaser.Scene, hooks: BuilderHooks): void {
  const btn = document.querySelector('#btn-customize') as HTMLButtonElement | null;
  if (!btn) return;

  const root = document.createElement('section');
  root.id = 'screen-builder';
  root.hidden = true;
  root.innerHTML = `
    <div id="bld-stage">
      <div id="bld-title">CUSTOMIZE</div>
      <div id="bld-hint">Move the mouse or tap the stage: your fighter turns, hops and shoots</div>
      <div id="bld-name"></div>
    </div>
    <div id="bld-panel">
      <div id="bld-tabs" role="tablist"></div>
      <div id="bld-swatches" role="radiogroup" aria-label="Colour"></div>
      <div id="bld-grid" role="listbox"></div>
      <div id="bld-bar">
        <button id="bld-random" class="btn bld-random">${DICE}<span>RANDOM</span></button>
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

  TABS.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'bld-tab'; b.dataset.tab = t.id; b.textContent = t.label; b.setAttribute('role', 'tab');
    b.addEventListener('click', () => { hooks.sound('ui_click'); tab = t.id; renderTabs(); renderGrid(); });
    tabsEl.appendChild(b);
  });

  const itemsOf = (t: Tab): { id: string; name: string }[] => (t === 'skin' ? SKINS.map((s) => ({ id: s.id, name: s.name })) : ITEMS[t]);
  const cur = (t: Tab): string => (t === 'skin' ? look.skin : look[t]);
  const withItem = (t: Tab, id: string): Look => ({ ...look, [t]: id });
  const focusOf = (t: Tab): Focus => ({ skin: 'body', hat: 'head', face: 'face', mouth: 'mouth', body: 'torso', back: 'back', hands: 'hands' } as Record<Tab, Focus>)[t];

  function renderTabs(): void {
    tabsEl.querySelectorAll<HTMLElement>('.bld-tab').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  }

  /** Colour swatches for the open slot: the first dot is the item's own colours. */
  function renderSwatches(): void {
    const slot = tab === 'skin' ? null : tab;
    swEl.hidden = !slot;
    swEl.innerHTML = '';
    if (!slot) return;
    const on = look.tint?.[slot] ?? 0;
    TINTS.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'bld-sw' + (on === i ? ' on' : '') + (i === 0 ? ' own' : '');
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', t.name); b.setAttribute('aria-checked', String(on === i));
      if (t.css) b.style.setProperty('--c', t.css);
      b.addEventListener('click', () => { hooks.sound('ui_click'); apply({ ...look, tint: { ...look.tint, [slot]: i } }); });
      swEl.appendChild(b);
    });
  }

  function renderGrid(): void {
    renderSwatches();
    grid.innerHTML = '';
    const items = itemsOf(tab);
    items.forEach((it, i) => {
      const el = document.createElement('button');
      el.className = 'bld-tile' + (cur(tab) === it.id ? ' on' : '');
      el.dataset.id = it.id; el.setAttribute('role', 'option'); el.setAttribute('aria-label', it.name);
      el.style.animationDelay = `${Math.min(i, 14) * 18}ms`;
      const cv = document.createElement('canvas');
      cv.width = cv.height = Math.round(112 * Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
      el.appendChild(cv);
      const label = document.createElement('span');
      label.textContent = it.name;
      el.appendChild(label);
      el.addEventListener('click', () => { hooks.sound('ui_click'); apply(withItem(tab, it.id)); });
      grid.appendChild(el);
      drawThumb(cv, withItem(tab, it.id), focusOf(tab));
    });
  }

  function mark(): void {
    grid.querySelectorAll<HTMLElement>('.bld-tile').forEach((el) => el.classList.toggle('on', el.dataset.id === cur(tab)));
    const sk = skinById(look.skin);
    const bits = [sk?.name ?? '', ...(['hat', 'face', 'mouth', 'body', 'back', 'hands'] as Slot[]).map((sl) => ITEMS[sl].find((x) => x.id === look[sl] && x.id !== 'none')?.name ?? '').filter(Boolean).slice(0, 3)].filter(Boolean);
    $('#bld-name').textContent = bits.join(' · ');
    root.style.setProperty('--acc', sk?.css ?? '#5cf2ff');
  }

  /** Applies and saves a look; `redraw` re-renders the thumbnails (the body or another item changed). */
  function apply(next: Look, hop = true): void {
    const changed = (['skin', ...SLOTS] as Tab[]).filter((k) => next[k] !== look[k]);
    const tinted = SLOTS.some((sl) => next.tint[sl] !== look.tint[sl]);
    look = next;
    saveLook(look);
    hooks.setLook(look);
    const sc = scene();
    sc?.setLook(look);
    if (hop) sc?.hop();
    // Tiles show the current look with their own item swapped in: they change only when another slot changed.
    if (changed.includes('skin') || tinted || (tab === 'skin' && changed.length)) redrawThumbs();
    if (tinted) renderSwatches();
    if (changed.some((k) => k !== 'skin' && k !== tab)) redrawThumbs(); // random changed other slots
    mark();
  }

  function redrawThumbs(): void {
    grid.querySelectorAll<HTMLElement>('.bld-tile').forEach((el) => drawThumb(el.querySelector('canvas') as HTMLCanvasElement, withItem(tab, el.dataset.id as string), focusOf(tab)));
  }

  const scene = (): BuilderScene | null => (open ? (arena.scene.get('builder') as BuilderScene | null) : null);

  /** The stage cell as a rectangle in game pixels, clipped to the canvas. */
  BuilderScene.stage = () => {
    const cv = document.querySelector('#game canvas') as HTMLCanvasElement | null;
    if (!cv) return null;
    const c = cv.getBoundingClientRect(); const s = stage.getBoundingClientRect();
    const x0 = Math.max(s.left, c.left); const x1 = Math.min(s.right, c.right);
    const y0 = Math.max(s.top, c.top); const y1 = Math.min(s.bottom, c.bottom);
    const k = (WORLD_W * VIEW_SCALE) / c.width; // game pixels per CSS pixel (canvas is WORLD_W * VIEW_SCALE wide)
    return { x: (x0 - c.left) * k, y: (y0 - c.top) * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
  };
  const relayout = () => { if (open) requestAnimationFrame(() => scene()?.layout()); };
  window.addEventListener('resize', relayout);

  function show(): void {
    look = hooks.getLook();
    open = true;
    document.querySelector<HTMLElement>('#screen-start')!.hidden = true;
    root.hidden = false;
    tab = 'skin';
    renderTabs(); renderGrid(); mark();
    if (!sceneAdded) { arena.scene.add('builder', BuilderScene, false); sceneAdded = true; }
    arena.scene.launch('builder', { look });
    arena.scene.pause();
    arena.scene.setVisible(false);
    hooks.sound('ui_click');
  }

  function close(): void {
    if (!open) return;
    arena.scene.stop('builder');
    open = false;
    arena.scene.resume();
    arena.scene.setVisible(true);
    root.hidden = true;
    document.querySelector<HTMLElement>('#screen-start')!.hidden = false;
    hooks.sound('ui_click');
  }

  btn.addEventListener('click', show);
  $('#bld-done').addEventListener('click', close);
  $('#bld-random').addEventListener('click', () => {
    hooks.sound('ui_click');
    const b = $('#bld-random'); b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
    apply(randomLook(), true);
    renderSwatches();
  });
  window.addEventListener('keydown', (e) => { if (open && (e.key === 'Escape' || e.key === 'Enter')) close(); });

  // The start-screen button shows the current look as a small thumbnail.
  const thumb = document.createElement('canvas');
  thumb.width = thumb.height = Math.round(72 * Math.min(2, Math.max(1, window.devicePixelRatio || 1))); thumb.className = 'cust-thumb';
  btn.prepend(thumb);
  const paintBtn = () => drawThumb(thumb, hooks.getLook(), 'head');
  paintBtn();
  new MutationObserver(paintBtn).observe(document.querySelector('#screen-start')!, { attributes: true, attributeFilter: ['hidden'] });
}
