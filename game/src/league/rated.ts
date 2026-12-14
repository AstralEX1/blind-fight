// Secret League wiring: loads the LeagueClient (or the demo source) and attaches rated mode to a chain ledger (ARCH §5).
// Order in a rated match: the browser keeps today's faction choice locally, the ledger funds and creates the bot match,
// then on `chain.match` this module sends pickFaction (if today has no pick yet) and startRated. Both land before the
// first report (`reportsDone == 0`), and both use gas that the sponsor already granted for the match.
import type { ChainLedger } from '../chain/chain-ledger';
import { chainConfig } from '../chain/config';
import { mirroredFheKey } from '../chain/fhe-key';
import { savedProfile } from './identity';
import { walletMessage } from './types';
import { factionOf, type FactionId } from './factions';
import { currentSource, currentView, demoSource, earnedHtml, playMode, refresh, toast,
  type DayResult, type JackpotResult, type LeagueSource, type LocalPoints, type MyLeague, type SeasonState } from './secret-league';

const ENV: Record<string, string | undefined> = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
const SDK_PATH = '../chain/sdk/league.ts';

/** The §5 LeagueClient, typed locally so the client builds before S6-CONTRACT's mirror lands. */
interface LeagueClientLike {
  season(): Promise<SeasonState>;
  days(): Promise<DayResult[]>;
  mine(decrypt?: boolean): Promise<MyLeague>;
  pickFaction(f: FactionId): Promise<string>;
  startRated(matchId: string): Promise<string | 'skipped'>;
  creditOf(matchId: string): Promise<'credited' | 'skipped' | 'pending'>;
}
interface LeagueSdk {
  LeagueClient: new (cfg: { league: `0x${string}`; game: `0x${string}`; rpcUrl?: string }, wallet: unknown, rpc: unknown, fhe: () => Promise<unknown>) => LeagueClientLike;
  leagueConfig(env: Record<string, string | undefined>): { league: `0x${string}`; game: `0x${string}`; rpcUrl?: string } | null;
}

function sdkLoaders(): Record<string, () => Promise<unknown>> {
  // Vite resolves this at build time; it is an empty map until game/src/chain/sdk/league.ts exists. Node tests never call it.
  try { return import.meta.glob('../chain/sdk/league.ts'); } catch { return {}; }
}

/** A league address, the SDK mirror and a chain build are all present (practice pages never rate). */
export function leagueConfigured(): boolean {
  if (typeof location === 'undefined' || !chainConfig(location.search)) return false;
  if (!/^0x[0-9a-fA-F]{40}$/.test((ENV.VITE_SECRET_LEAGUE_ADDRESS ?? '').trim())) return false;
  return SDK_PATH in sdkLoaders();
}

export async function loadLeague(): Promise<LeagueSource> {
  if (!leagueConfigured()) return demoSource();
  const sdk = await sdkLoaders()[SDK_PATH]() as LeagueSdk;
  const game = chainConfig(location.search)!;
  const cfg = sdk.leagueConfig({ ...ENV, VITE_BLINDFIGHT_ADDRESS: game.address });
  if (!cfg) return demoSource();
  const [viem, chains, burner, fheMod, assets] = await Promise.all([
    import('viem'), import('viem/chains'), import('../chain/sdk/burner'), import('../chain/sdk/fhe'), import('../chain/startup-assets')]);
  const rpcUrl = cfg.rpcUrl ?? game.rpcUrl ?? fheMod.DEFAULT_SEPOLIA_RPC;
  const transport = viem.http(rpcUrl, { timeout: 15000, retryCount: 1 });
  const rpc = viem.createPublicClient({ chain: chains.sepolia, transport });
  // Reads never create a burner. The ledger creates it with the first match; writes happen only after that.
  const existing = () => { try { return burner.loadBurner(burner.browserStore(), true).account; } catch { return null; } };
  let client: LeagueClientLike | null = null;
  let fhe: Promise<unknown> | null = null;
  const connect = () => {
    if (client) return client;
    const account = existing();
    if (!account) return null;
    const wallet = viem.createWalletClient({ account, chain: chains.sepolia, transport });
    client = new sdk.LeagueClient(cfg, wallet, rpc, () => fhe ??= mirroredFheKey('https://relayer.testnet.zama.org', 11155111, 25_000)
      .then(fheEncryptionKey => fheMod.initFhe({ publicClient: rpc as never, walletClient: wallet as never,
        rpcUrl, offloadWorker: assets.ENCRYPT_WORKER, fheEncryptionKey })));
    return client;
  };
  // Season and days are public; a temporary read-only client serves them before a burner exists.
  const reader = () => connect() ?? new sdk.LeagueClient(cfg, null, rpc, () => Promise.reject(new Error('No game account')));
  const empty: MyLeague = { startsUsed: 0, pickedToday: false, todayFaction: null, pts: [0, 0, 0], overall: 0 };
  const api = (ENV.VITE_SECRET_LEAGUE_API ?? '').trim();
  return {
    live: true,
    season: () => reader().season(),
    days: () => reader().days(),
    mine: async (decrypt = false) => connect()?.mine(decrypt) ?? empty,
    pickFaction: f => { const c = connect(); if (!c) throw new Error('No game account'); return c.pickFaction(f); },
    startRated: id => { const c = connect(); if (!c) throw new Error('No game account'); return c.startRated(id); },
    creditOf: id => connect()?.creditOf(id) ?? Promise.resolve('pending'),
    jackpot: async () => {
      if (!api) return null;
      const r = await fetch(api.replace(/\/$/, '') + '/api/secret-league', { signal: AbortSignal.timeout(8000) });
      return r.ok ? ((await r.json()) as { jackpot: JackpotResult | null }).jackpot : null;
    },
    address: () => existing()?.address ?? null,
  };
}

// Link only a saved Sepolia account to a persistent fighter. Never create a wallet just to inspect the jackpot.
let linked: string | undefined;
let linking: Promise<void> | undefined;
export function linkGems(expected?: string): Promise<void> {
  return linking ??= (async () => {
    const { loadBurner, browserStore } = await import('../chain/sdk/burner');
    const { account } = loadBurner(browserStore(), true);
    const address = account.address.toLowerCase();
    if (linked === address || (expected && expected.toLowerCase() !== address)) return;
    const { leagueRequest } = await import('../net/client');
    const board = await leagueRequest(async nonce => {
      // proof() validated this challenge and established the device profile on this same socket.
      if (!savedProfile()) throw Error('Cannot save fighter profile');
      const signature = await account.signMessage({ message: walletMessage(nonce) });
      return { op: 'wallet', nonce, address, signature };
    });
    if (board.wallet?.toLowerCase() === address) linked = address;
  })().catch(() => { /* Do not block PLAY. The next jackpot open or rated start retries. */ })
    .finally(() => { linking = undefined; });
}

// ---- today's faction choice, kept in this browser until the encrypted pick lands ----
const key = (day: number) => `bf.sl.pick.${(ENV.VITE_SECRET_LEAGUE_ADDRESS ?? 'demo').toLowerCase()}.${day}`;
export function rememberPick(day: number, f: FactionId): void { try { localStorage.setItem(key(day), String(f)); } catch { /* session only */ } }
export function pendingPick(day: number): FactionId | null {
  try { const v = localStorage.getItem(key(day)); return v === null ? null : (Number(v) as FactionId); } catch { return null; }
}

// ---- own match points, tracked in this browser so the player sees them before the day is revealed ----
// The chain credit is a separate step (SecretLeague.credit at settlement). 'sealed' = shown locally, credit not confirmed
// yet; 'credited' = the league flag is set; 'skipped' = the league ignored this match (warning on that match).
const ptsKey = () => `bf.sl.pts.${(ENV.VITE_SECRET_LEAGUE_ADDRESS ?? 'demo').toLowerCase()}`;
export function localPoints(seasonStart?: number): LocalPoints[] {
  try {
    const all = JSON.parse(localStorage.getItem(ptsKey()) ?? '[]') as LocalPoints[];
    return Array.isArray(all) ? all.filter(e => seasonStart === undefined || e.season === seasonStart) : [];
  } catch { return []; }
}
function saveLocal(list: LocalPoints[]): void { try { localStorage.setItem(ptsKey(), JSON.stringify(list.slice(-40))); } catch { /* session only */ } }
export function recordLocal(e: LocalPoints): void { saveLocal([...localPoints().filter(x => x.match !== e.match), e]); }
export function markLocal(match: string, state: LocalPoints['state']): void {
  saveLocal(localPoints().map(e => e.match === match ? { ...e, state } : e));
}
/** Re-checks matches whose credit is not confirmed yet (board open / refresh). Returns true if anything changed. */
export async function recheckLocal(src: LeagueSource | null, seasonStart: number): Promise<boolean> {
  if (!src?.live) return false;
  let changed = false;
  for (const e of localPoints(seasonStart).filter(x => x.state === 'sealed')) {
    const state = await src.creditOf(e.match).catch(() => 'pending' as const);
    if (state !== 'pending') { markLocal(e.match, state); changed = true; }
  }
  return changed;
}

/** Puts (or updates) the "+N to <faction> · sealed" line on the results screen, if it is open. */
export function paintEarned(e: LocalPoints, tries = 20): void {
  if (typeof document === 'undefined') return;
  const anchor = document.querySelector('.bf-settle-in #bf-verdict') ?? document.querySelector('.bf-settle-in .bf-sub');
  if (!anchor) { if (tries > 0) setTimeout(() => paintEarned(e, tries - 1), 500); return; }
  let line = document.getElementById('sl-earned');
  if (!line) { line = document.createElement('p'); line.id = 'sl-earned'; anchor.after(line); }
  const tmp = document.createElement('div');
  tmp.innerHTML = earnedHtml(e);
  const fresh = tmp.firstElementChild as HTMLElement;
  line.replaceWith(fresh);
}

/** Rated mode for one chain bot match. Returns the unsubscribe. A no-op unless PLAY chose rated mode. */
export function attachRated(ledger: ChainLedger, league: () => LeagueSource | null = currentSource): () => void {
  if (playMode() !== 'rated' || ledger.kind !== 'chain') return () => {};
  let id: string | null = null;
  let total: number | null = null;
  let shown = false;
  let registered: Promise<boolean> = Promise.resolve(false);
  const day = currentView()?.season.day ?? 0;
  const seasonStart = currentView()?.season.seasonStart ?? 0;
  // Show own points as soon as the result is known and the match is registered as rated (credit comes later).
  const earned = async () => {
    if (shown || total === null || !id || !await registered) return;
    const f = faction();
    if (f === null) return;
    shown = true;
    const entry: LocalPoints = { match: id, season: seasonStart, day, faction: f, pts: Math.max(0, total), state: 'sealed' };
    recordLocal(entry);
    paintEarned(entry);
    toast(`+${entry.pts} to ${factionOf(f).label} · sealed`);
  };
  const faction = () => currentView()?.me.todayFaction ?? pendingPick(day);
  const off = ledger.on(e => {
    if (e.t === 'chain.match' && !id) {
      id = e.id;
      const src = league();
      if (!src?.live) return;
      if (e.burner) void linkGems(e.burner);
      registered = (async () => {
        const v = currentView();
        const f = faction();
        if (!v?.me.pickedToday) {
          if (f === null) throw new Error('No faction');
          await src.pickFaction(f);
        }
        const r = await src.startRated(e.id);
        return r !== 'skipped';
      })().then(ok => { if (!ok) toast('Unrated match'); void refresh().catch(() => {}); return ok; },
        () => { toast('Rated start failed · unranked match'); return false; });
      ledger.waitForRegistration(registered);
    }
    // Bot matches deliver the clear result in breakdown.ready (lines.total[0] = this seat); duels in breakdown.private.
    if (e.t === 'breakdown.private') { total = e.mine.total; void earned(); }
    if (e.t === 'breakdown.ready' && e.lines) { total = e.lines.total[0]; void earned(); }
    if (e.t === 'settled' && id) { void earned(); void credit(id); }
  });
  async function credit(match: string) {
    if (!await registered) return;
    const src = league();
    for (let i = 0; i < 30 && src; i++) {
      const state = await src.creditOf(match).catch(() => 'pending' as const);
      if (state !== 'pending') {
        markLocal(match, state);
        const e = localPoints().find(x => x.match === match);
        if (e) paintEarned(e, 0);
        if (state === 'skipped') toast('League skipped this match · not counted');
        else if (!e) { const f = faction(); toast(`Points sealed to ${f === null ? 'your faction' : factionOf(f).label}`); }
        void refresh().catch(() => {});
        return;
      }
      await new Promise(r => setTimeout(r, 6000));
    }
  }
  return off;
}
