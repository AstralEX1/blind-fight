import { preloadFheKey } from './fhe-key';

// Only static, same-origin assets are eligible for speculative loading. Sending a
// transaction requires Play. The one exception is the visit prefund (prefund.ts):
// after a human input on the title it may create the burner and ask for test gas.
export const ENCRYPT_WORKER = '/encrypt.worker.js';

export function loadChainModules() {
  return Promise.all([import('./sdk/chain'), import('./sdk/sdk'), import('./sdk/burner'), import('./BlindFight.abi.json')]);
}

let offered = false;
let keyReady: Promise<unknown> | undefined;
let modulesReady: Promise<unknown> | undefined;

// Wait only for work already scheduled by the title. No new network requests in
// practice or on data-saving connections. A stalled mirror must not silence play.
export async function beforeAudio(): Promise<void> {
  if (!offered) return;
  await Promise.race([
    (async () => {
      // Give the current gesture a head start on imports and the burner lookup.
      await Promise.all([keyReady, new Promise(resolve => setTimeout(resolve, 250))]);
      await modulesReady;
    })(),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ]);
}

export function hintChainAssets(): void {
  if (offered || typeof document === 'undefined') return;
  const params = new URLSearchParams(location.search);
  if (['practice', 'receipt', 'lobby', 'pvp'].some(name => params.has(name))) return;
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (network?.saveData || network?.effectiveType?.endsWith('2g')) return;
  const play = document.getElementById('btn-play');
  if (!play) return;
  offered = true;

  // Give the browser a low-priority hint for the largest cold-start download.
  // The SDK still creates its own fresh worker and performs its normal handshake.
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'script';
  link.href = ENCRYPT_WORKER;
  link.fetchPriority = 'low';
  document.head.append(link);

  // The mirrored FHE key and CRS (about 4.6 MB, same origin) are the slowest part of the first
  // encryption. Fetch them once the title has settled, so Play does not wait for them.
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1500));
  keyReady = new Promise(resolve => {
    const warmKey = () => setTimeout(() => idle(() => resolve(preloadFheKey())), 1200);
    if (document.readyState === 'complete') warmKey();
    else addEventListener('load', warmKey, { once: true });
  });

  // Fetch JS on intent. Navigation and Play never wait for the hint to succeed.
  const intent = () => {
    for (const event of events) play.removeEventListener(event, intent);
    modulesReady = loadChainModules().catch(() => undefined);
  };
  const events = ['pointerenter', 'pointerdown', 'focus'];
  for (const event of events) play.addEventListener(event, intent);
}
