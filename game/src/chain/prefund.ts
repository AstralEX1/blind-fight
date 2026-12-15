// Visit prefund (FAST-START): on the landing PLAY gesture or the first input on the /play/ title,
// the browser creates its burner account (if missing) and asks the sponsor for test gas. PLAY then usually finds the
// burner funded and skips one Sepolia block of waiting.
//
// Limits of this step:
// - It never sends a transaction from the burner and never creates a match. Only the sponsor sends Sepolia ETH.
// - It waits for a pointer, key, touch or scroll input, so a crawler that only renders the page gets no gas.
// - It skips when a saved match start exists. The SDK's recovery journal owns funding for that attempt.
// - It asks only below the SDK's own one-match budget (same fee quote as viem estimateFeesPerGas), so PLAY
//   does not request again and a funded burner does not spend the sponsor's per-address daily grants.
// - PLAY calls settlePrefund() first: a pending visit request is cancelled, and a running one is awaited
//   (bounded), so the title and PLAY never both ask for gas or create the burner at the same time.
// - It is best effort. Any error is ignored; PLAY still runs the SDK's normal funding check.
// - One tab at a time (Web Lock, ifAvailable). A second tab skips instead of racing the burner key.
import { D5_ADDRESS, type ChainConfig } from './config';
import { currentStart } from './saved-start';

export const PREFUND_MATCH_GAS = 45_000_000n;
const LOCK = 'blind-fight-prefund';
const DEFAULT_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
/** URL parameters of pages that never prefund: read-only pages and room routes (rooms fund at their own start). */
export const NO_PREFUND_PARAMS = ['practice', 'receipt', 'scanner', 'duel', 'lobby', 'rooms', 'pvp'];
const SETTLE_MS = 25_000;

export interface PrefundDeps {
  fetch: typeof fetch;
  /** Returns the burner address; creates the key if this browser has none. Throws if storage is unusable. */
  burner: () => Promise<string>;
  /** True when a saved match start exists (current or legacy deployment). */
  savedStart: () => boolean;
  /** True once PLAY took over. Checked again right before the POST. */
  cancelled?: () => boolean;
  locks?: { request: (name: string, opts: { ifAvailable: boolean }, fn: (lock: unknown) => Promise<void>) => Promise<unknown> };
}

export type PrefundResult = 'skipped' | 'funded-already' | 'requested' | 'failed';

// Safari 15 can provide Web Locks without AbortSignal.timeout.
async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (typeof AbortSignal.timeout === 'function') return run(AbortSignal.timeout(ms));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await run(controller.signal); }
  finally { clearTimeout(timer); }
}

function rpc<T>(f: typeof fetch, url: string, method: string, params: unknown[]): Promise<T> {
  return withTimeout(8000, async signal => {
    const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal });
    const body = (await res.json()) as { result?: T; error?: unknown };
    if (!res.ok || body.result === undefined) throw new Error('rpc ' + method);
    return body.result;
  });
}

/** viem estimateFeesPerGas (EIP-1559, default multiplier 1.2): ceil(baseFee × 1.2) + maxPriorityFeePerGas. */
export function maxFeePerGas(baseFee: bigint, priority: bigint): bigint {
  return (baseFee * 12n + 9n) / 10n + priority;
}

/** Asks the sponsor for gas if the burner holds less than the SDK's one-match budget at the current max fee. */
export async function prefund(cfg: ChainConfig, deps: PrefundDeps): Promise<PrefundResult> {
  if (!cfg.sponsorUrl) return 'skipped';
  let result: PrefundResult = 'skipped';
  const stop = () => deps.savedStart() || !!deps.cancelled?.();
  const run = async () => {
    if (stop()) return;
    const address = await deps.burner();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return;
    const url = cfg.rpcUrl ?? DEFAULT_RPC;
    const [bal, block, tip] = await Promise.all([
      rpc<string>(deps.fetch, url, 'eth_getBalance', [address, 'latest']),
      rpc<{ baseFeePerGas?: string }>(deps.fetch, url, 'eth_getBlockByNumber', ['latest', false]),
      rpc<string>(deps.fetch, url, 'eth_maxPriorityFeePerGas', []),
    ]);
    if (!block.baseFeePerGas) return;
    if (BigInt(bal) >= maxFeePerGas(BigInt(block.baseFeePerGas), BigInt(tip)) * PREFUND_MATCH_GAS) {
      result = 'funded-already';
      return;
    }
    if (stop()) return;
    const res = await deps.fetch(`${cfg.sponsorUrl!.replace(/\/+$/, '')}/fund`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, invite: cfg.invite ?? '' }) });
    result = res.ok ? 'requested' : 'failed';
  };
  try {
    if (deps.locks) await deps.locks.request(LOCK, { ifAvailable: true }, async (lock) => { if (lock) await run(); });
    else await run();
  } catch {
    return 'failed';
  }
  return result;
}

let offered = false;
let cancelled = false;
let inflight: Promise<unknown> | null = null;

/**
 * PLAY calls this before it opens the SDK session: no new visit request starts after this call, and a running
 * one is awaited (at most SETTLE_MS) so the SDK sees its result instead of asking again.
 */
export async function settlePrefund(): Promise<void> {
  cancelled = true;
  // PLAY may have opened a new tab while the landing is still funding. Queue behind
  // that same Web Lock, not just this page's promise. Never block the SDK indefinitely.
  try {
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    if (locks) {
      await withTimeout(SETTLE_MS, signal => locks.request(LOCK, { signal }, () => {}));
    } else if (inflight) {
      await Promise.race([inflight, new Promise(r => setTimeout(r, SETTLE_MS))]);
    }
  } catch {
    // Even accessing Web Locks can throw. PLAY still runs the SDK's funding check.
  }
}

const INPUTS = ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;

/** Browser wiring: once per page, after the first human input in a visible tab. Build opt-out: VITE_PREFUND=0. */
export function prefundOnVisit(cfg: ChainConfig, trigger: 'title' | 'landing-play' = 'title'): void {
  if (offered || cancelled || typeof document === 'undefined' || !cfg.sponsorUrl) return;
  const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
  if ((env.VITE_PREFUND ?? '').trim() === '0') return;
  const params = new URLSearchParams(location.search);
  if (NO_PREFUND_PARAMS.some(name => params.has(name))) return;
  offered = true;
  const go = () => {
    for (const name of INPUTS) removeEventListener(name, go, true);
    if (cancelled) return;
    if (document.hidden) { addEventListener('visibilitychange', go, { once: true }); return; }
    inflight = prefund(cfg, {
      fetch: globalThis.fetch.bind(globalThis),
      burner: async () => {
        const { loadBurner, browserStore } = await import('./sdk/burner');
        return loadBurner(browserStore()).account.address;
      },
      savedStart: () => !!currentStart(cfg.address) || (!!D5_ADDRESS && !!currentStart(D5_ADDRESS)),
      cancelled: () => cancelled,
      locks: (navigator as Navigator & { locks?: PrefundDeps['locks'] }).locks,
    }).finally(() => { inflight = null; });
  };
  if (trigger === 'landing-play') return go();
  for (const name of INPUTS) addEventListener(name, go, { capture: true, passive: true });
}
