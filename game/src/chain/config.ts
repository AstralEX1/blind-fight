// Chain mode switch. The game plays a bot match on Sepolia only when the build has a BlindFight address
// (VITE_BLINDFIGHT_ADDRESS) and the URL does not ask for practice (?practice=1). Otherwise every match runs on the
// simulated (local practice) ledger and every screen says so (PLAN D3).
// No key is ever in the bundle: the browser uses a burner key from localStorage, and gas comes from the sponsor
// service at VITE_SPONSOR_URL (a URL only). Values come from .env files at build time; see game/.env.example.

/** import.meta.env is absent under tsx (Node tests): treat it as empty, which means practice mode. */
const ENV: Record<string, string | undefined> = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
declare const __D5_DEPLOYMENT__: { address: `0x${string}` };
// Build-time pins only. A URL cannot supply a new deployment or change where PLAY writes.
export const D5_ADDRESS = typeof __D5_DEPLOYMENT__ === 'undefined' ? undefined : __D5_DEPLOYMENT__.address;

export interface ChainConfig {
  /** Deployed BlindFight contract (contracts/deployments/sepolia/BlindFight.json). */
  address: `0x${string}`;
  /** Gas sponsor service base URL (POST /fund). Undefined: no sponsor, the burner must be funded by hand. */
  sponsorUrl?: string;
  /** Sponsor invite code from ?invite= (sponsor invite mode). */
  invite?: string;
  /** Sepolia RPC. Undefined: the SDK default public RPC. */
  rpcUrl?: string;
}

/** The chain config of this page, or null for practice mode. */
export function chainConfig(search: string): ChainConfig | null {
  const q = new URLSearchParams(search);
  if (q.has('practice')) return null;
  const address = (ENV.VITE_BLINDFIGHT_ADDRESS ?? '').trim();
  if (!ADDRESS_RE.test(address)) return null;
  const sponsorUrl = (ENV.VITE_SPONSOR_URL ?? '').trim() || undefined;
  const rpcUrl = (ENV.VITE_SEPOLIA_RPC ?? '').trim() || undefined;
  return { address: address as `0x${string}`, sponsorUrl, invite: q.get('invite') ?? undefined, rpcUrl };
}

/** A sponsor is configured (PvP needs one for both seats; without it PvP stays on the simulated ledger). */
export function hasSponsor(): boolean {
  return !!(ENV.VITE_SPONSOR_URL ?? '').trim();
}

export const ETHERSCAN = 'https://sepolia.etherscan.io';

/** URL of the same page in practice mode (the failure screen's "Play practice instead"). */
export function practiceUrl(href: string): string {
  const u = new URL(href);
  u.searchParams.set('practice', '1');
  for (const flag of ['autoplay', 'speed', 'journeyResult', 'invite']) u.searchParams.delete(flag);
  return u.toString();
}
