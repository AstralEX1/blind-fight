// Public identifiers only. Do not forward invite codes, other URL flags or any browser session data.
const key = 'blindfight.result.v5';
export function resultLink(match: { id: string; contract: string }, settleHash?: string): string {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('receipt', match.id);
  url.searchParams.set('contract', match.contract);
  if (settleHash && /^0x[0-9a-f]{64}$/i.test(settleHash) && !/^0x0+$/i.test(settleHash)) url.searchParams.set('tx', settleHash);
  return url.href;
}

/** Save a public readback link for reloads of the results screen only. Never replay SDK commands. */
export function rememberResult(href?: string): void {
  try {
    if (href) sessionStorage.setItem(key, new URL(href).search);
    else sessionStorage.removeItem(key);
  } catch { /* Optional when browser storage is unavailable. */ }
}

export function resultOnReload(): string | null {
  if (new URLSearchParams(location.search).has('practice')) return null;
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type !== 'reload') return null;
  try {
    const search = sessionStorage.getItem(key);
    return search?.startsWith('?receipt=') ? search : null;
  } catch { return null; }
}
