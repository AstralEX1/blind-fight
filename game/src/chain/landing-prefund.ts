import { chainConfig } from './config';
import { prefundOnVisit } from './prefund';

// PLAY opens a separate tab. Leave navigation untouched and only warm a shared origin
// with Web Locks; without them the game title remains the sole prefund owner.
function onPlay(event: Event) {
  if (!event.isTrusted || document.hidden || !navigator.locks || !(event.target instanceof Element)) return;
  if (event instanceof KeyboardEvent && event.key !== 'Enter') return;
  if (event instanceof MouseEvent && event.button !== 0) return;
  // A primary touch can still become a scroll. Wait for the tap's click instead.
  if (event.type === 'pointerdown' && event instanceof PointerEvent && (!event.isPrimary || event.pointerType === 'touch')) return;
  const link = event.target.closest('a');
  if (!link || link.origin !== location.origin || link.pathname !== '/play/' || link.search) return;
  const cfg = chainConfig(location.search);
  if (cfg) prefundOnVisit(cfg, 'landing-play');
}
for (const name of ['pointerdown', 'keydown', 'click']) {
  document.addEventListener(name, onPlay, { capture: true, passive: true });
}
