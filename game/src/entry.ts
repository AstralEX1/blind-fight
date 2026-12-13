import { rememberResult, resultOnReload } from './chain/receipt-link';

// The public receipt route never imports the arena, the burner or the relayer SDK.
const query = new URLSearchParams(location.search);
const duel = ['8', '10'].includes(query.get('duel') ?? '');
const scanner = query.has('scanner');
const explicit = query.has('receipt') || duel || scanner;
const restore = explicit ? null : resultOnReload();
const loading = document.getElementById('bf-load')!;
declare function retryBoot(): void;
async function start() {
  if (explicit || restore) {
    if (restore) history.replaceState(null, '', location.pathname + restore);
    document.body.replaceChildren(loading);
    if (scanner) await import('./scanner');
    else if (duel) await import('./economy/example');
    else await import('./chain/receipt');
  } else {
    rememberResult();
    await import('./main');
  }
  loading.remove();
}
void start().catch(() => retryBoot());
