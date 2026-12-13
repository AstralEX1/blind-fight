import { rememberResult, resultOnReload } from './chain/receipt-link';

// The public receipt route never imports the arena, the burner or the relayer SDK.
const explicit = new URLSearchParams(location.search).has('receipt');
const restore = explicit ? null : resultOnReload();
const loading = document.getElementById('bf-load')!;
declare function retryBoot(): void;
async function start() {
  if (explicit || restore) {
    if (restore) history.replaceState(null, '', location.pathname + restore);
    document.body.replaceChildren(loading);
    await import('./chain/receipt');
  } else {
    rememberResult();
    await import('./main');
  }
  loading.remove();
}
void start().catch(() => retryBoot());
