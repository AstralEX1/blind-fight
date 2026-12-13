// PvP match pieces shared by the room server and the browser: the world/map track of a match (same sub-streams as the
// bot game in scenes/Arena.ts), the server's public-only ledger, and seat mirroring for a client that plays seat 1.
import { rng } from '../sim/bot';
import type { MapData } from '../sim/map';
import { WORLDS, nextWorld, pickMap, subSeed, type WorldDef } from '../sim/worlds';
import type { DraftReveal, FightHint, LedgerKind, Seat, SecretLedger, SeatSecrets, SettleInput, SettleOutcome } from '../sim/ledger';
import type { Pools } from '../sim/pools';
import { KILL_WIRE } from '../sim/killfacts';
import type { KillRecord } from '../sim/killfacts';

export function mapOf(worldId: string, mapName: string): MapData | undefined {
  return WORLDS.find((w) => w.id === worldId)?.maps.find((m) => m.name === mapName);
}

/** Worlds and maps of one match: a new world each round, a new random map each battle (Arena.ts uses the same streams). */
export class BattleTrack {
  cur: WorldDef;
  map: MapData | null = null;
  worldN = 0;
  newWorld = true;
  private visited = new Set<string>();

  constructor(readonly seed: number, private pool: WorldDef[] = WORLDS) {
    this.cur = this.enter(nextWorld(null, this.visited, rng(subSeed(seed, 1, 0)), pool));
  }
  private enter(w: WorldDef): WorldDef {
    this.visited.add(w.id);
    this.worldN++;
    this.newWorld = true;
    this.cur = w;
    return w;
  }
  /** Map and sim seed of battle `n` (global battle number of the match, 1-based). */
  battle(n: number): { world: WorldDef; map: MapData; seed: number; newWorld: boolean; worldN: number } {
    const map = pickMap(this.cur, this.newWorld ? null : this.map, rng(subSeed(this.seed, 2, n)));
    const out = { world: this.cur, map, seed: subSeed(this.seed, 3, n), newWorld: this.newWorld, worldN: this.worldN };
    this.map = map;
    this.newWorld = false;
    return out;
  }
  nextRound(): void {
    this.enter(nextWorld(this.cur, this.visited, rng(subSeed(this.seed, 1, this.worldN)), this.pool));
  }
}

/**
 * The room server's ledger: public data only. The server never holds a Secret Build value: every secret read throws,
 * and secret drafts resolve without any secret values.
 */
export class PublicLedger implements SecretLedger {
  constructor(private readonly publicCards?: Pick<Pools, 'upgrade' | 'curse'>) {}
  async deal(pools: Pools): Promise<Pools | void> {
    if (!this.publicCards) return;
    // The D5 deal exists only in the SDKs. Match still indexes these private lists when opening a draft.
    // Give it inert, correctly sized placeholders. Room masks them completely on the wire.
    const opaque = (slots: number[]) => slots.map(() => 0);
    return {
      version: pools.version, seed: pools.seed, ...this.publicCards,
      vulnerability: opaque(pools.vulnerability), vulnerability2: opaque(pools.vulnerability2),
      mission: { shown: opaque(pools.mission.shown) }, mission2: opaque(pools.mission2), intrigue: opaque(pools.intrigue),
    };
  }
  async lock(): Promise<void> { throw new Error('the server never locks a pick'); }
  async lockBot(): Promise<void> { throw new Error('no bot seats in PvP'); }
  async resolve(kind: LedgerKind): Promise<DraftReveal> {
    return { kind };
  }
  async secretsOf(): Promise<SeatSecrets> { throw new Error('the server never reads secrets'); }
  async reportFight(_round: number, _records: number[]): Promise<void> { /* signed by the clients, sent by them */ }
  async hintsOf(): Promise<FightHint[]> { throw new Error('the server never reads hints'); }
  async settle(_i: SettleInput): Promise<SettleOutcome> { throw new Error('the server never settles: the ledger does'); }
}

// ---------- seat mirroring ----------
// The flow screens always show "you" as seat 0. The client of seat 1 runs its local Match mirrored and talks to the
// ledger and the server through these helpers, so the UI code has one perspective.

export const flipSeat = (s: Seat, me: Seat): Seat => (me === 0 ? s : ((1 - s) as Seat));
export function flipPair<T>(p: [T, T], me: Seat): [T, T] { return me === 0 ? p : [p[1], p[0]]; }
export function flipWord(u: number, me: Seat): number { return me === 0 ? u : (u ^ (1 << KILL_WIRE.killerShift)) & 0xffff; }
export function flipRecord(r: KillRecord, me: Seat): KillRecord {
  return me === 0 ? r : { ...r, killer: (1 - r.killer) as Seat, victim: (1 - r.victim) as Seat };
}

/** A SecretLedger seen from seat `me` as local seat 0. Wraps the ledger that speaks real seats. */
export class MirrorLedger implements SecretLedger {
  constructor(private inner: SecretLedger, private me: Seat) {}
  private s(seat: Seat): Seat { return flipSeat(seat, this.me); }
  deal(p: Pools) { return this.inner.deal(p); }
  lock(seat: Seat, kind: LedgerKind, slot: number, round?: number) { return this.inner.lock(this.s(seat), kind, slot, round); }
  lockBot(seat: Seat, kind: LedgerKind) { return this.inner.lockBot(this.s(seat), kind); }
  async resolve(kind: LedgerKind, round: number): Promise<DraftReveal> {
    const r = await this.inner.resolve(kind, round);
    return r.curse ? { ...r, curse: flipPair(r.curse, this.me) } : r;
  }
  secretsOf(seat: Seat) { return this.inner.secretsOf(this.s(seat)); }
  reportFight(round: number, records: number[]) { return this.inner.reportFight(round, records.map((u) => flipWord(u, this.me))); }
  hintsOf(seat: Seat, round: number) { return this.inner.hintsOf(this.s(seat), round); }
  async settle(i: SettleInput): Promise<SettleOutcome> {
    const out = await this.inner.settle({ wins: flipPair(i.wins, this.me), lastRoundWinner: this.s(i.lastRoundWinner) });
    const d = out.debug;
    return {
      winner: this.s(out.winner),
      debug: d && {
        total: flipPair(d.total, this.me), roundPts: flipPair(d.roundPts, this.me), vuln: flipPair(d.vuln, this.me),
        mission: flipPair(d.mission, this.me), bonus: flipPair(d.bonus, this.me), hitsOn: flipPair(d.hitsOn, this.me),
        missionKills: flipPair(d.missionKills, this.me),
        paidHitsOn: d.paidHitsOn && flipPair(d.paidHitsOn, this.me),
      },
    };
  }
}
