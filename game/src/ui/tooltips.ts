/** One paper note for dynamic controls, including those in top-layer dialogs.
 * A tap on a dedicated help button pins it. Normal buttons keep their first tap. */
export function installTooltips(): void {
  const tip = document.createElement('div');
  tip.id = 'bf-paper-tip';
  tip.setAttribute('role', 'tooltip');
  let current: HTMLElement | undefined;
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
    if (!el.dataset.bfTip || el === current) return;
    hide();
    current = el;
    const paint = () => {
      if (!el.getClientRects().length || el !== current || !el.dataset.bfTip) return hide();
      tip.textContent = el.dataset.bfTip;
      tip.toggleAttribute('data-pointer',pointer);
      (el.closest('dialog[open]') ?? document.body).append(tip);
      // A timer or a server update can replace a draft without a pointerleave.
      for (let node = el.parentElement; node; node = node.parentElement) {
        watcher.observe(node,{childList:true,attributes:true,attributeFilter:['hidden']});
      }
      const r = el.getBoundingClientRect();
      const x = r.left + (r.width - tip.offsetWidth) / 2;
      const y = r.top > tip.offsetHeight + 26 ? r.top - tip.offsetHeight - 12 : r.bottom + 16;
      tip.style.left = Math.max(12, Math.min(x, innerWidth - tip.offsetWidth - 12)) + 'px';
      tip.style.top = Math.max(12, Math.min(y, innerHeight - tip.offsetHeight - 14)) + 'px';
      el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), tip.id].filter(Boolean).join(' '));
    };
    if (pointer && performance.now() - lastClose > 400) timer = window.setTimeout(paint, 290);
    else paint();
  }

  document.addEventListener('pointerover', e => {
    const el = owner(e.target);
    if (el && e.pointerType === 'mouse') show(el, true);
  });
  document.addEventListener('pointerout', e => {
    if (e.pointerType === 'mouse' && current && owner(e.relatedTarget) !== current) hide();
  });
  document.addEventListener('focusin', e => {
    const el = owner(e.target);
    if (el && (e.target as Element).matches(':focus-visible')) show(el, false);
  });
  document.addEventListener('focusout', e => { if (current && owner(e.target) === current) hide(); });
  document.addEventListener('pointerdown', e => { if (!owner(e.target)?.hasAttribute('data-tip-button')) hide(); }, true);
  document.addEventListener('click', e => {
    const el = owner(e.target);
    if (el?.hasAttribute('data-tip-button')) {
      if (current === el && tip.isConnected && e.detail) hide();
      else show(el,false);
    }
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current) {
      // Only a deliberately pinned hint gets its own dismissal. A hover label must
      // never swallow Escape while leaving an outfit, library or menu on screen.
      if (tip.isConnected && current.hasAttribute('data-tip-button')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      hide();
    }
  },true);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('close', hide, true);
  window.addEventListener('blur',hide);
  window.addEventListener('resize',hide);
}
