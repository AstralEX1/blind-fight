/** One paper note for dynamic controls, including those in top-layer dialogs.
 * Touch pins hints. A second tap follows an explorer link; actions still work on the first tap. */
export function installTooltips(): void {
  const tip = document.createElement('div');
  tip.id = 'bf-paper-tip';
  tip.setAttribute('role', 'tooltip');
  let current: HTMLElement | undefined;
  let pinned = false;
  let leave: number | undefined;
  let timer: number | undefined;
  let lastClose = -Infinity;
  const owner = (target: EventTarget | null) => target instanceof Element
    ? target.closest<HTMLElement>('[data-bf-tip]') : null;

  const watcher = new MutationObserver(() => {
    if (current && (!current.isConnected || !current.getClientRects().length)) hide();
  });

  function hide() {
    watcher.disconnect();
    clearTimeout(timer);
    clearTimeout(leave);
    pinned = false;
    if (tip.isConnected) lastClose = performance.now();
    if (current) {
      const ids = (current.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== tip.id);
      if (ids.length) current.setAttribute('aria-describedby',ids.join(' '));
      else current.removeAttribute('aria-describedby');
    }
    tip.remove();
    current = undefined;
  }

  function show(el: HTMLElement, pointer: boolean) {
    clearTimeout(leave);
    if (!el.dataset.bfTip || (el === current && (pointer || tip.isConnected))) return;
    hide();
    current = el;
    const paint = () => {
      if (el !== current || !el.getClientRects().length || !el.dataset.bfTip) return hide();
      tip.textContent = el.dataset.bfTip;
      tip.style.pointerEvents = 'auto';
      tip.toggleAttribute('data-pointer',pointer);
      (el.closest('dialog[open]') ?? document.body).append(tip);
      // A timer or a server update can replace a draft without a pointerleave.
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        watcher.observe(node,{childList:true,attributes:true,attributeFilter:['hidden','open']});
      }
      const r = el.getBoundingClientRect();
      const x = r.left + (r.width - tip.offsetWidth) / 2;
      const close = el.closest('dialog')?.querySelector('[data-dismiss]')?.getBoundingClientRect();
      const above = r.top - tip.offsetHeight - 12;
      const y = above > (close?.bottom ?? 14) ? above : r.bottom + 16;
      tip.style.left = Math.max(12, Math.min(x, innerWidth - tip.offsetWidth - 12)) + 'px';
      tip.style.top = Math.max(12, Math.min(y, innerHeight - tip.offsetHeight - 14)) + 'px';
      el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), tip.id].filter(Boolean).join(' '));
    };
    if (pointer && performance.now() - lastClose > 400) timer = window.setTimeout(paint, 290);
    else paint();
  }

  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse' || pinned) return;
    if (e.target === tip) clearTimeout(leave);
    const el = owner(e.target);
    if (el) show(el, true);
  });
  document.addEventListener('pointerout', e => {
    if (pinned || !current || e.pointerType !== 'mouse' || e.relatedTarget === tip || owner(e.relatedTarget) === current) return;
    if (e.target === tip || owner(e.target) === current) {
      if (!tip.isConnected) hide();
      else leave = window.setTimeout(hide, 220); // Cross the gap to the note.
    }
  });
  document.addEventListener('focusin', e => {
    const el = owner(e.target);
    if (el && (e.target as Element).matches(':focus-visible')) show(el, false);
  });
  document.addEventListener('focusout', e => {
    if (current && owner(e.target) === current && !tip.matches(':hover')) hide();
  });
  let touch = false;
  document.addEventListener('pointerdown', e => {
    touch = e.pointerType !== 'mouse';
    if (e.target === tip) { e.preventDefault(); return; }
    if (owner(e.target) !== current) hide();
  }, true);
  document.addEventListener('click', e => {
    const el = owner(e.target);
    if (!el || !el.getClientRects().length) return;
    const tapped = e.detail > 0 && touch;
    if (!tapped && !el.hasAttribute('data-tip-button')) return;
    if (current === el && pinned) { hide(); return; }
    if (tapped && el.closest('a[href]')) e.preventDefault();
    show(el, false);
    pinned = true;
  }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current) {
      // Only a deliberately pinned hint gets its own dismissal. A hover label must
      // never swallow Escape while leaving an outfit, library or menu on screen.
      if (tip.isConnected && pinned) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      hide();
    }
  },true);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('close', e => { if ((e.target as Element).contains(tip)) hide(); }, true);
  window.addEventListener('blur',hide);
  window.addEventListener('resize',hide);
}
