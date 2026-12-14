// Visit prefund (owner decision FAST-START, 2026-12-14): when the /play/ title opens, the browser creates its
// burner account (if missing) and asks the sponsor for test gas, so PLAY does not wait one Sepolia block for it.
//
// Limits of this step:
// - It never sends a transaction from the burner and never creates a match. Only the sponsor sends Sepolia ETH.
// - It skips when a saved match start exists. The SDK's recovery journal owns funding for that attempt.
// - It is best effort. Any error is ignored; PLAY still runs the SDK's normal funding check.
// - One tab at a time (Web Lock, ifAvailable). A second tab skips instead of racing the burner key.
import type { ChainConfig } from './config';

export const PREFUND_MATCH_GAS = 45_000_000n;
const LOCK = 'blind-fight-prefund';
const DEFAULT_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';

export interface PrefundDeps {
  fetch: typeof fetch;
  /** Returns the burner address; creates the key if this browser has none. Throws if storage is unusable. */
  burner: () => Promise<string>;
  /** True when a saved match start exists (current or legacy deployment). */
  savedStart: () => boolean;
  locks?: { request: (name: string, opts: { ifAvailable: boolean }, fn: (lock: unknown) => Promise<void>) => Promise<unknown> };
}

export type PrefundResult = 'skipped' | 'funded-already' | 'requested' | 'failed';

async function rpc<T>(f: typeof fetch, url: string, method: string, params: unknown[]): Promise<T> {
  const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (!res.ok || body.result === undefined) throw new Error('rpc ' + method);
  return body.result;
}

/** Asks the sponsor for gas if the burner holds less than one match budget at twice the current gas price. */
export async function prefund(cfg: ChainConfig, deps: PrefundDeps): Promise<PrefundResult> {
  if (!cfg.sponsorUrl) return 'skipped';
  let result: PrefundResult = 'skipped';
  const run = async () => {
    if (deps.savedStart()) return;
    const address = await deps.burner();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return;
    const url = cfg.rpcUrl ?? DEFAULT_RPC;
    const [bal, gp] = await Promise.all([
      rpc<string>(deps.fetch, url, 'eth_getBalance', [address, 'latest']),
      rpc<string>(deps.fetch, url, 'eth_gasPrice', []),
    ]);
    // The SDK needs one budget at the current max fee (about 2× the gas price). Ask only below that, so a
    // funded burner does not spend the sponsor's per-address daily grants.
    if (BigInt(bal) >= BigInt(gp) * 2n * PREFUND_MATCH_GAS) { result = 'funded-already'; return; }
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

/** Browser wiring: once per page, after load and idle, only in a visible tab. Build opt-out: VITE_PREFUND=0. */
export function prefundOnVisit(cfg: ChainConfig, savedStart: () => boolean): void {
  if (offered || typeof document === 'undefined' || !cfg.sponsorUrl) return;
  const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
  if ((env.VITE_PREFUND ?? '').trim() === '0') return;
  // Read-only pages (receipts, History replays) never create an account or ask for gas.
  const params = new URLSearchParams(location.search);
  if (['practice', 'receipt', 'scanner', 'duel'].some(name => params.has(name))) return;
  offered = true;
  const go = () => {
    if (document.hidden) { addEventListener('visibilitychange', go, { once: true }); return; }
    void prefund(cfg, {
      fetch: globalThis.fetch.bind(globalThis),
      burner: async () => {
        const { loadBurner, browserStore } = await import('./sdk/burner');
        return loadBurner(browserStore()).account.address;
      },
      savedStart,
      locks: (navigator as Navigator & { locks?: PrefundDeps['locks'] }).locks,
    });
  };
  const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 3000 }) : setTimeout(go, 800));
  if (document.readyState === 'complete') idle();
  else addEventListener('load', idle, { once: true });
}
