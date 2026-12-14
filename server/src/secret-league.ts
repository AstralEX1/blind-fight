// S6 Secret League chain reader: raw JSON-RPC eth_call against the SecretLeague views, no keys, no writes.
// Serves GET /api/secret-league -> { season, days, jackpot }. Gems are in-game only.
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { JackpotResult } from '../../game/src/league/types';
import { jackpot, type Gems, type PlayerPoints } from './gems';

export interface SeasonState { started: boolean; seasonStart: number; day: number; active: boolean; dayLen: number;
  grace: number; nextDayAt: number; ended: boolean }
export interface DayResult { day: number; published: boolean; pts: [number, number, number]; counts: [number, number, number] }
export interface SecretLeagueSnapshot { season: SeasonState | null; days: DayResult[]; jackpot: JackpotResult | null }
/** One JSON-RPC request in, the parsed JSON reply out. Production uses fetch; tests pass a mock. */
export type Transport = (request: { jsonrpc: '2.0'; id: number; method: string; params: unknown[] }) => Promise<unknown>;

const DAYS = 7;
const selector = (sig: string) => Buffer.from(keccak_256(new TextEncoder().encode(sig))).toString('hex').slice(0, 8);
export const SELECTORS = {
  seasonStart: selector('seasonStart()'), DAY: selector('DAY()'), GRACE: selector('GRACE()'),
  dayResult: selector('dayResult(uint8)'), playerCount: selector('playerCount()'),
  players: selector('players(uint256)'), playerResult: selector('playerResult(address)'),
};
const word = (n: bigint | number | string) => BigInt(n).toString(16).padStart(64, '0');
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

class Unavailable extends Error {}
function fail(): never { throw new Unavailable('Secret League read unavailable'); }

export function fetchTransport(url: string): Transport {
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) fail();
  return async request => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
      signal: AbortSignal.timeout(12_000), body: JSON.stringify(request) });
    if (!res.ok) fail();
    return res.json();
  };
}

export class SecretLeagueReader {
  private seq = 0;
  private snapshot: SecretLeagueSnapshot = { season: null, days: [], jackpot: null };
  private constants?: { dayLen: number; grace: number };
  private published = new Map<number, DayResult>();
  private busy = false;
  readonly address: string;

  constructor(address: string, private transport: Transport, private gems?: Pick<Gems, 'award' | 'awarded'>,
    private now = () => Date.now(), private atomic: <T>(fn: () => T) => T = fn => fn()) {
    if (!ADDRESS.test(address)) throw new Error('SECRET_LEAGUE_ADDRESS must be a 0x address');
    this.address = address.toLowerCase();
    this.snapshot.jackpot = gems?.awarded(this.address) ?? null;
  }

  view(): SecretLeagueSnapshot { return this.snapshot; }

  private async call(data: string): Promise<string[]> {
    const id = ++this.seq;
    let reply: unknown;
    try { reply = await this.transport({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to: this.address, data: '0x' + data }, 'latest'] }); }
    catch { fail(); }
    if (!reply || typeof reply !== 'object') fail();
    const r = reply as Record<string, unknown>;
    if (r.jsonrpc !== '2.0' || r.id !== id || 'error' in r || typeof r.result !== 'string' || !/^0x([0-9a-fA-F]{64})*$/.test(r.result)) fail();
    const hex = r.result.slice(2);
    return Array.from({ length: hex.length / 64 }, (_, i) => hex.slice(64 * i, 64 * i + 64));
  }
  private async uint(data: string, max = Number.MAX_SAFE_INTEGER): Promise<number> {
    const [w] = await this.call(data);
    if (w === undefined) fail();
    const n = BigInt('0x' + w);
    if (n > BigInt(max)) fail();
    return Number(n);
  }
  private static bool(w: string | undefined): boolean {
    if (w === undefined || BigInt('0x' + w) > 1n) fail();
    return BigInt('0x' + w) === 1n;
  }
  private static nums(ws: string[], from: number, max: number): [number, number, number] {
    return [0, 1, 2].map(i => {
      const w = ws[from + i];
      if (w === undefined || BigInt('0x' + w) > BigInt(max)) fail();
      return Number(BigInt('0x' + w));
    }) as [number, number, number];
  }

  /** One refresh. Published values are immutable on chain, so they are cached; failures keep the last snapshot. */
  async refresh(): Promise<SecretLeagueSnapshot> {
    if (this.busy) return this.snapshot;
    this.busy = true;
    try {
      this.constants ??= { dayLen: await this.uint(SELECTORS.DAY), grace: await this.uint(SELECTORS.GRACE) };
      const { dayLen, grace } = this.constants;
      if (!dayLen) fail();
      const start = await this.uint(SELECTORS.seasonStart);
      const now = Math.floor(this.now() / 1000);
      const end = start + DAYS * dayLen;
      const started = start > 0, ended = started && now >= end;
      const day = started ? Math.min(DAYS - 1, Math.max(0, Math.floor((now - start) / dayLen))) : 0;
      const active = started && now >= start && now < end;
      const season: SeasonState = { started, seasonStart: start, day, active, dayLen, grace, ended,
        nextDayAt: started && !ended ? start + (day + 1) * dayLen : 0 };
      const days: DayResult[] = [];
      for (let d = 0; d < DAYS; d++) {
        const cached = this.published.get(d);
        if (cached) { days.push(cached); continue; }
        // Only days whose reveal window could have passed are read. Later days are sealed placeholders.
        if (started && now >= start + (d + 1) * dayLen + grace) {
          const ws = await this.call(SELECTORS.dayResult + word(d));
          const result: DayResult = { day: d, published: SecretLeagueReader.bool(ws[0]),
            pts: SecretLeagueReader.nums(ws, 1, 0xffffffff), counts: SecretLeagueReader.nums(ws, 4, 0xffff) };
          if (result.published) this.published.set(d, result);
          days.push(result);
        } else days.push({ day: d, published: false, pts: [0, 0, 0], counts: [0, 0, 0] });
      }
      let jackpotResult = this.snapshot.jackpot;
      if (!jackpotResult && ended && now >= end + grace && days.every(d => d.published)) {
        // Factions rank by season points: the sum of the seven published day totals.
        const totals = [0, 1, 2].map(f => days.reduce((a, d) => a + d.pts[f], 0)) as [number, number, number];
        jackpotResult = await this.closeSeason(totals);
      }
      this.snapshot = { season, days, jackpot: jackpotResult };
    } finally { this.busy = false; }
    return this.snapshot;
  }

  // When every player's points are published, compute the jackpot once and record it idempotently.
  private async closeSeason(totals: readonly [number, number, number]): Promise<JackpotResult | null> {
    const count = await this.uint(SELECTORS.playerCount, 100_000);
    const rows: PlayerPoints[] = [];
    for (let i = 0; i < count; i++) {
      const [w] = await this.call(SELECTORS.players + word(i));
      if (w === undefined || !/^0{24}/.test(w)) fail();
      const address = '0x' + w.slice(24);
      const ws = await this.call(SELECTORS.playerResult + word('0x' + w.slice(24)));
      if (!SecretLeagueReader.bool(ws[0])) return null; // keeper still publishing
      rows.push({ address, pts: SecretLeagueReader.nums(ws, 1, 0xffffffff) });
    }
    const result = jackpot(rows, totals);
    if (this.gems) {
      this.atomic(() => this.gems!.award(this.address, result));
      return this.gems.awarded(this.address) ?? result;
    }
    return result;
  }
}

/** Server wiring from env. Returns null when no league address is configured (API answers an empty snapshot). */
export function secretLeagueFromEnv(env: NodeJS.ProcessEnv, gems?: Gems, atomic?: <T>(fn: () => T) => T): SecretLeagueReader | null {
  const address = env.SECRET_LEAGUE_ADDRESS, rpc = env.SECRET_LEAGUE_RPC || env.SEALED_RESULTS_RPC;
  if (!address || !rpc) return null;
  return new SecretLeagueReader(address, fetchTransport(rpc), gems, Date.now, atomic);
}
