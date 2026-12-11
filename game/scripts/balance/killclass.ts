// Harness-only kill classifier for BLIND FIGHT (context/10-build/cards/CARDS.md section 2).
// It watches the unmodified sim: a snapshot before each step plus the event list of that step.
// Nothing here is imported by the product code. Every raw number needed to rebuild the 10 kill-fact bits with
// other thresholds is stored in the record, so the aggregator can sweep CLOSE, LONG and BLOCK without a new run.
import { DT, WEAPONS, type WeaponId } from '../../src/sim/constants';
import type { Bullet, Player, SimEvent, World } from '../../src/sim/world';

/** Bit numbers of CARDS.md section 2. */
export const BIT = { MELEE: 0, BLAST: 1, WORLD: 2, CLOSE: 3, LONG: 4, VICTIM_AIR: 5, KILLER_AIR: 6, REBOUND: 7, BLOCK: 8, FLAWLESS: 9 } as const;
export const FACT_NAMES = Object.keys(BIT) as (keyof typeof BIT)[];

/** Default thresholds of CARDS.md section 2. */
export const DEFAULTS = { close: 240, long: 640, blockWindow: 1.0, flawlessFrac: 1.0, specSelf: false };

export type Cause = 'gun' | 'melee' | 'blast' | 'world' | 'self';

export interface KillRecord {
  /** The victim's seat. */
  victim: 0 | 1;
  /** The killer's seat as the sim credits it (victim === killer for a self-kill). */
  killer: 0 | 1;
  self: boolean;
  /** Both fighters died in the same step. */
  both: boolean;
  cause: Cause;
  /** Finer source: weapon id, 'fist', 'barrel', 'edge:<side>', hazard name, 'squeeze'. */
  src: string;
  /** Weapon the killer held before the step (null = fists). */
  killerWeapon: WeaponId | null;
  /** Centre to centre distance in px at the kill step. */
  dist: number;
  /** Not grounded: state at the start of the step (before the damage) and after the step (what kill() sees). */
  vAirPre: boolean;
  vAirPost: boolean;
  kAirPre: boolean;
  kAirPost: boolean;
  /** The killer's sinceBlock after the step, in s (99 = never). */
  sinceBlock: number;
  killerHp: number;
  killerMaxHp: number;
  /** The killing bullet bounced off a wall (not counting a reflect) / was reflected by a block. */
  bounced: boolean;
  reflected: boolean;
  /** A blast of the victim's own rocket or grenade that the sim credits to the foe. */
  selfBlastCredited: boolean;
  /** Seconds the victim / killer had been continuously off the ground at the start of the step (0 = grounded). */
  vAirT: number;
  kAirT: number;
  /** Touching a wall at the start of the step (wall slide counts as air in the sim). */
  vWall: boolean;
  kWall: boolean;
  /** Seconds since the killer last damaged the victim with a hit or a punch, before this step (99 = never). */
  sinceFoeHit: number;
  t: number;
  /** Pass 3 (v2 rules): state at the START of the kill step. */
  pre2?: { dist: number; kHp: number; kMaxHp: number; vAirT2: number; kAirT2: number; kBlockActive: boolean; kSinceBlock: number; ranged: boolean };
}

/** Pass 3: cards-v2 rules (CARDS.md section 2) applied to harness records. `sinceFoeHit` here is foe DAMAGE only (the product also counts pushes). */
export const V2 = { close: 64, long: 120, air: 0.25, block: 3, hpLoss: 35, foeHit: 3 };
export function selfOutV2(r: KillRecord): boolean {
  return r.cause === 'self' || r.self || r.selfBlastCredited || ((r.cause === 'world') && r.sinceFoeHit > V2.foeHit + 1e-9);
}
export function maskV2(r: KillRecord): number {
  if (selfOutV2(r) || !r.pre2) return 0;
  const p = r.pre2;
  const arena = r.cause === 'world';
  let m = 0;
  if (r.cause === 'melee') m |= 1 << BIT.MELEE;
  if (r.cause === 'blast') m |= 1 << BIT.BLAST;
  if (arena) m |= 1 << BIT.WORLD;
  if (!arena && p.dist <= V2.close) m |= 1 << BIT.CLOSE;
  if (!arena && p.ranged && p.dist >= V2.long) m |= 1 << BIT.LONG;
  if (p.vAirT2 + 1e-9 >= V2.air) m |= 1 << BIT.VICTIM_AIR;
  if (p.kAirT2 + 1e-9 >= V2.air) m |= 1 << BIT.KILLER_AIR;
  if (r.cause === 'gun' && (r.bounced || r.reflected)) m |= 1 << BIT.REBOUND;
  if (p.kBlockActive || p.kSinceBlock <= V2.block + 1e-9) m |= 1 << BIT.BLOCK;
  if (p.kMaxHp - p.kHp <= V2.hpLoss) m |= 1 << BIT.FLAWLESS;
  return m;
}

interface BulletPre { owner: 0 | 1; bounced: boolean; kind: Bullet['kind']; weapon: WeaponId; x: number; y: number; vx: number; vy: number }
interface PlayerPre { grounded: boolean; weapon: WeaponId | null; wall: boolean; airT: number; x: number; y: number; hp: number; maxHp: number; airT2: number; blockActive: boolean; sinceBlock: number }

/** Mask of the 10 kill facts for one record (the version the contract would receive). Self-kills give 0. */
export function maskOf(r: KillRecord, t = DEFAULTS, airMode: 'pre' | 'post' = 'pre'): number {
  if (r.self || (t.specSelf && r.selfBlastCredited)) return 0;
  let m = 0;
  if (r.cause === 'melee') m |= 1 << BIT.MELEE;
  if (r.cause === 'blast') m |= 1 << BIT.BLAST;
  if (r.cause === 'world') m |= 1 << BIT.WORLD;
  if (r.dist <= t.close) m |= 1 << BIT.CLOSE;
  if (r.dist >= t.long) m |= 1 << BIT.LONG;
  if (airMode === 'pre' ? r.vAirPre : r.vAirPost) m |= 1 << BIT.VICTIM_AIR;
  if (airMode === 'pre' ? r.kAirPre : r.kAirPost) m |= 1 << BIT.KILLER_AIR;
  if (r.cause === 'gun' && (r.bounced || r.reflected)) m |= 1 << BIT.REBOUND;
  if (r.sinceBlock <= t.blockWindow) m |= 1 << BIT.BLOCK;
  if (r.killerHp >= r.killerMaxHp * t.flawlessFrac - 1e-9) m |= 1 << BIT.FLAWLESS;
  return m;
}

/** Wraps `step`: call `before(w)` then step the world, then `after(w, ev)`; collects one record per death. */
export class KillWatcher {
  records: KillRecord[] = [];
  private pre: { pl: [PlayerPre, PlayerPre]; bullets: Map<number, BulletPre> } | null = null;
  /** Bullet ids that a block reflected / that bounced, kept for the whole flight. */
  private reflected = new Set<number>();
  private bouncedEver = new Set<number>();
  private airT: [number, number] = [0, 0];
  /** Pass 3: air time that resets on ground OR wall slide (own count, not the product field). */
  private airT2: [number, number] = [0, 0];
  private hurtAt: [number, number] = [-99, -99];

  before(w: World): void {
    const bullets = new Map<number, BulletPre>();
    for (const b of w.bullets) bullets.set(b.id, { owner: b.owner, bounced: b.bounced, kind: b.kind, weapon: b.weapon, x: b.x, y: b.y, vx: b.vx, vy: b.vy });
    const pl = w.players.map((p, i) => ({ grounded: p.grounded, weapon: p.weapon, wall: p.wallDir !== 0, airT: this.airT[i], x: p.x, y: p.y, hp: p.hp, maxHp: p.stats.maxHp, airT2: this.airT2[i], blockActive: p.blockT > 0, sinceBlock: p.sinceBlock })) as [PlayerPre, PlayerPre];
    this.pre = { pl, bullets };
  }

  after(w: World, ev: SimEvent[]): void {
    const pre = this.pre!;
    // Flight bookkeeping from the bullets that exist after the step.
    const alive = new Set<number>();
    for (const b of w.bullets) {
      alive.add(b.id);
      const p = pre.bullets.get(b.id);
      if (p && p.owner !== b.owner) this.reflected.add(b.id);
      if (b.bounced) this.bouncedEver.add(b.id);
    }
    const deaths = ev.filter((e): e is Extract<SimEvent, { t: 'death' }> => e.t === 'death');
    this.classifyAll(w, ev, pre, alive, deaths);
    // State for the next step (after classification, so a hit in the death step does not count as an earlier hit).
    for (let i = 0; i < 2; i++) this.airT[i] = w.players[i].grounded ? 0 : this.airT[i] + DT;
    for (let i = 0; i < 2; i++) this.airT2[i] = w.players[i].grounded || w.players[i].wallSliding ? 0 : this.airT2[i] + DT;
    for (const e of ev) if ((e.t === 'hit' || e.t === 'punchHit') && e.by !== e.p) this.hurtAt[e.p] = w.time;
  }

  private classifyAll(w: World, ev: SimEvent[], pre: NonNullable<KillWatcher['pre']>, alive: Set<number>, deaths: Extract<SimEvent, { t: 'death' }>[]): void {
    if (!deaths.length) return;
    const lastDmg: (SimEvent | null)[] = [null, null];
    const idx = (e: SimEvent) => (e.t === 'hit' || e.t === 'punchHit' || e.t === 'edge' || e.t === 'hazard' ? e.p : -1);
    for (const e of ev) {
      if (e.t === 'death') {
        const d = e;
        this.records.push(this.classify(w, ev, pre, d, lastDmg[d.p], alive, deaths.length > 1));
      } else {
        const i = idx(e);
        if (i >= 0) lastDmg[i] = e;
      }
    }
  }

  private classify(w: World, ev: SimEvent[], pre: NonNullable<KillWatcher['pre']>, d: Extract<SimEvent, { t: 'death' }>, dmg: SimEvent | null, alive: Set<number>, both: boolean): KillRecord {
    const v = w.players[d.p];
    const k = w.players[d.by];
    const self = d.by === d.p;
    let cause: Cause = 'world';
    let src = 'squeeze';
    let bounced = false, reflected = false, selfBlastCredited = false;
    if (dmg) {
      if (dmg.t === 'punchHit') {
        cause = 'melee';
        src = pre.pl[dmg.by].weapon === 'sword' ? 'sword' : 'fist';
      } else if (dmg.t === 'hit') {
        cause = 'gun';
        // The bullet that hit: nearest pre-step bullet of the credited owner. A bullet fired and absorbed in the same step is not in the snapshot.
        let best: BulletPre | null = null, bestId = -1, bd = Infinity;
        for (const [id, b] of pre.bullets) {
          if (b.owner !== dmg.by || b.kind === 'rocket' || b.kind === 'grenade') continue;
          const dd = Math.hypot(b.x - dmg.x, b.y - dmg.y);
          if (dd < bd && dd <= Math.hypot(b.vx, b.vy) * DT + 14) { bd = dd; best = b; bestId = id; }
        }
        if (best) {
          src = best.kind === 'thrown' ? 'thrown:' + best.weapon : best.weapon;
          reflected = this.reflected.has(bestId);
          bounced = best.bounced || this.bouncedEver.has(bestId);
          // A bounce inside this very step, before the hit.
          if (!bounced && ev.some((e) => e.t === 'bounce' && e.owner === dmg.by && Math.hypot(e.x - dmg.x, e.y - dmg.y) < 90)) bounced = true;
        } else src = (pre.pl[dmg.by].weapon ?? 'fist') + '?';
      } else if (dmg.t === 'edge') {
        cause = 'world';
        src = 'edge:' + dmg.side;
      } else if (dmg.t === 'hazard') {
        if (dmg.src === 'blast') {
          cause = 'blast';
          // Which projectile blew up this step: a rocket or grenade that left the bullet list.
          src = 'barrel';
          for (const [id, b] of pre.bullets) {
            if ((b.kind === 'rocket' || b.kind === 'grenade') && !alive.has(id)) {
              src = b.kind;
              if (b.owner === d.p) selfBlastCredited = true;
              break;
            }
          }
        } else {
          cause = 'world';
          src = dmg.src ?? 'spikes|well';
        }
      }
    }
    if (self) cause = 'self';
    const dist = Math.hypot(v.x - k.x, v.y - k.y);
    return {
      victim: d.p, killer: d.by, self, both, cause, src,
      killerWeapon: pre.pl[d.by].weapon,
      dist,
      vAirPre: !pre.pl[d.p].grounded, vAirPost: !v.grounded,
      kAirPre: !pre.pl[d.by].grounded, kAirPost: !k.grounded,
      sinceBlock: k.sinceBlock,
      killerHp: k.hp, killerMaxHp: k.stats.maxHp,
      bounced, reflected, selfBlastCredited,
      vAirT: pre.pl[d.p].airT, kAirT: pre.pl[d.by].airT, vWall: pre.pl[d.p].wall, kWall: pre.pl[d.by].wall,
      sinceFoeHit: self ? 99 : w.time - this.hurtAt[d.p] > 90 ? 99 : w.time - this.hurtAt[d.p],
      t: w.time,
      pre2: { dist: Math.hypot(pre.pl[d.p].x - pre.pl[d.by].x, pre.pl[d.p].y - pre.pl[d.by].y), kHp: pre.pl[d.by].hp, kMaxHp: pre.pl[d.by].maxHp,
        vAirT2: pre.pl[d.p].airT2, kAirT2: pre.pl[d.by].airT2, kBlockActive: pre.pl[d.by].blockActive, kSinceBlock: pre.pl[d.by].sinceBlock,
        ranged: cause === 'gun' || (cause === 'blast' && (src === 'rocket' || src === 'grenade')) },
    };
  }
}

export { WEAPONS };
export type { Player };
