import { COLS, DT, GUN, MOVE, ROWS, WORLD_H, WORLD_W, TILE } from './constants';
import { MapData, lineOfSight, solidAt, tileSolid } from './map';
import { PlayerInput, World } from './world';

/** Small seeded RNG (mulberry32) so bot behaviour is reproducible per round. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BotSkill {
  reaction: number; // s before the first shot after line of sight
  aimError: number; // rad, max error, redrawn every ~0.4 s
  dodge: number; // chance per incoming bullet to jump
  lead: number; // 0..1 how much it leads the target
  block: number; // chance per incoming bullet to block (reflect)
  fire: number; // chance per frame to hold the trigger while it has a shot
}

export type Difficulty = 'easy' | 'normal' | 'hard';

// All three are bot tuning, not ROUNDS rules. Easy is the default: a first-time human must be able to win.
export const BOT_PRESETS: Record<Difficulty, BotSkill> = {
  easy: { reaction: 0.9, aimError: 0.3, dodge: 0.08, lead: 0.15, block: 0.1, fire: 0.3 },
  normal: { reaction: 0.5, aimError: 0.14, dodge: 0.3, lead: 0.5, block: 0.35, fire: 0.5 },
  hard: { reaction: 0.3, aimError: 0.07, dodge: 0.5, lead: 0.8, block: 0.7, fire: 0.6 },
};
export const BOT_NORMAL = BOT_PRESETS.normal;

// ---- navigation: BFS over standable tiles, used only when the foe is out of sight ----
// A cell (c, r) is standable when it and the cell above are empty (64 px headroom) and the cell below is solid.
function standable(m: MapData, c: number, r: number): boolean {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
  return !tileSolid(m, c, r) && !tileSolid(m, c, r - 1) && tileSolid(m, c, r + 1);
}
/** First standable cell at or below (c, r): where something falling in that column lands. */
function landing(m: MapData, c: number, r: number): number {
  for (let y = Math.max(0, r); y < ROWS; y++) if (standable(m, c, y)) return y;
  return -1;
}
const cellX = (c: number) => c * TILE + TILE / 2;
const cellFeet = (r: number) => (r + 1) * TILE;
/** Rough reach test between two standable cells: jump up to 3 rows, fall any height, clear arc. */
function canReach(m: MapData, c0: number, r0: number, c1: number, r1: number): boolean {
  const dc = c1 - c0;
  const dr = r1 - r0;
  if (dr < -3 || Math.abs(dc) > 4) return false;
  const apex = Math.min(r0, r1) - (dr < 0 ? 1 : 0);
  for (let r = apex - 1; r <= r0; r++) if (tileSolid(m, c0, r)) return false; // headroom over the take-off
  for (let r = apex - 1; r <= r1; r++) if (tileSolid(m, c1, r)) return false; // drop shaft over the landing
  const y = cellFeet(apex) - TILE / 2;
  return lineOfSight(m, cellX(c0), y, cellX(c1), y) && lineOfSight(m, cellX(c0), y - TILE * 0.6, cellX(c1), y - TILE * 0.6);
}
function bfs(m: MapData, c0: number, r0: number, c1: number, r1: number): { c: number; r: number }[] | null {
  const key = (c: number, r: number) => r * COLS + c;
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  const q = [key(c0, r0)];
  prev[q[0]] = q[0];
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    const c = k % COLS;
    const r = (k - c) / COLS;
    if (c === c1 && r === r1) {
      const path: { c: number; r: number }[] = [];
      for (let x = k; ; x = prev[x]) { path.unshift({ c: x % COLS, r: Math.floor(x / COLS) }); if (prev[x] === x) break; }
      return path;
    }
    for (let dc = -4; dc <= 4; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = new Set<number>();
      for (let dr = -3; dr <= 0; dr++) cand.add(r + dr);
      const low = landing(m, nc, r + 1);
      if (low >= 0) cand.add(low);
      for (const nr of cand) {
        if (!standable(m, nc, nr)) continue;
        const nk = key(nc, nr);
        if (prev[nk] !== -1 || !canReach(m, c, r, nc, nr)) continue;
        prev[nk] = k;
        q.push(nk);
      }
    }
  }
  return null;
}

// ---- objective layer: bias the fight toward the bot's own secret objective and away from the foe's (see killfacts.ts ids) ----
export interface ObjectivePlay {
  /** The bot's own objective id (kill-fact bit), or null. */
  obj?: number | null;
  /** The opponent's objective id to play against (x-ray policies only), or null. */
  deny?: number | null;
  /** 0..1: share of time the layer is active (re-rolled every 0.4 s from its own RNG). Default 1. */
  strength?: number;
}

interface Plan {
  /** Overrides the horizontal intent (before path-following). */
  mx?: number;
  noRetreat: boolean;
  jump: boolean;
  block: boolean;
  /** Hold the jump key long (full-height jump). */
  holdJump?: boolean;
  /** Multiplies the per-frame fire chance (0 = hold fire). */
  fireMul: number;
  edgeMargin: number;
  dodgeAdd: number;
  blockAdd: number;
  /** Extra dodge/block chance against incoming bullets of this kind. */
  bulletKind: 'bounced' | 'last' | null;
  /** Absolute aim override (bank shot) and an offset added to the aim (wasted shot). */
  aim?: number;
  aimOffset: number;
}

const quad = (x: number, y: number): number => (x < WORLD_W / 2 ? 0 : 1) + (y < WORLD_H / 2 ? 0 : 2);
/** Seconds a lethal shot is held for the objective before the bot fires anyway. */
const HOLD_PATIENCE = 2.5;

/** Simulates 3-degree-spaced shots (same gravity, bounce and substep rules as the world) and returns the aim of the quickest shot that reaches the foe after a bounce without passing the shooter again. */
function bankShot(m: MapData, sx: number, sy: number, fx: number, fy: number, speed: number, bounces: number, gravMul: number): number | null {
  let best: number | null = null;
  let bestF = Infinity;
  for (let k = 0; k < 120; k++) {
    const a = (k / 120) * Math.PI * 2;
    let x = sx, y = sy, vx = Math.cos(a) * speed, vy = Math.sin(a) * speed, left = bounces, bounced = 0, hitF = -1, selfHit = false;
    outer: for (let f = 0; f < 132; f++) {
      vy += GUN.bulletGravity * gravMul * DT;
      const steps = Math.max(1, Math.ceil((Math.hypot(vx, vy) * DT) / 6));
      for (let i = 0; i < steps; i++) {
        const nx = x + (vx * DT) / steps;
        const ny = y + (vy * DT) / steps;
        if (solidAt(m, nx, ny)) {
          if (left <= 0) break outer;
          const hx = solidAt(m, nx, y), hy = solidAt(m, x, ny);
          if (hx || !hy) vx = -vx * 0.92;
          if (hy || !hx) vy = -vy * 0.92;
          left--; bounced++;
          continue;
        }
        x = nx; y = ny;
        if (Math.hypot(x - fx, Math.max(0, Math.abs(y - fy) - 20)) < 22) { if (bounced > 0) hitF = f; break outer; }
        if (bounced > 0 && Math.hypot(x - sx, y - sy) < 30) { selfHit = true; break outer; }
      }
    }
    if (hitF >= 0 && !selfHit && hitF < bestF) { bestF = hitF; best = a; }
  }
  return best;
}

/** A state-machine bot: keep a preferred distance, strafe, jump obstacles, climb walls, dodge, block, aim with lead. */
export class Bot {
  private r: () => number;
  private strafe = 1;
  private strafeT = 0;
  private seenT = 0;
  private err = 0;
  private errT = 0;
  private jumpHold = 0;
  private prevJump = false;
  private climbT = 0;
  private hiddenT = 0;
  private path: { c: number; r: number }[] | null = null;
  private pathT = 0;
  private decided = new Set<number>();
  private o: () => number;
  private strength: number;
  private act = true;
  private actT = 0;
  private bankT = 0;
  private holdT = 0;
  private bank: number | null = null;

  constructor(private me: 0 | 1, seed: number, private skill: BotSkill = BOT_PRESETS.easy, private play: ObjectivePlay | null = null) {
    this.r = rng(seed);
    this.o = rng((seed ^ 0x9e3779b9) >>> 0); // own stream: the layer never consumes the main one
    this.strength = Math.max(0, Math.min(1, play?.strength ?? 1));
  }

  /** The objective layer for this frame. Neutral (and RNG-free) when no objective or deny id is set. */
  private plan(w: World, me: World['players'][number], foe: World['players'][number], dx: number, dist: number, los: boolean, dt: number): Plan {
    const P: Plan = { noRetreat: false, jump: false, block: false, fireMul: 1, edgeMargin: 90, dodgeAdd: 0, blockAdd: 0, bulletKind: null, aimOffset: 0 };
    const pl = this.play;
    if (!pl || (pl.obj == null && pl.deny == null)) return P;
    this.actT -= dt;
    if (this.actT <= 0) { this.act = this.o() < this.strength; this.actT = 0.4; }
    if (!this.act || !foe.alive) return P;
    const sgn = Math.sign(dx) || 1;
    const seen = this.seenT > this.skill.reaction * 0.4;
    // Stand on the far side of the foe from tx and walk into it, so the foe (which keeps its distance) backs toward tx.
    const press = (tx: number) => {
      const side = foe.x >= tx ? 1 : -1;
      if ((me.x - foe.x) * side > 0) { if (Math.abs(dx) > 200) P.mx = sgn; } else P.mx = side;
    };
    const spd = GUN.bulletSpeed * me.stats.bulletSpeedMul;
    const flight = dist / spd;
    const dmg = GUN.damage * me.stats.damageMul;
    // "Lethal": the next hit kills (my bullets already on their way to the foe count as hits). Non-lethal shots are free; the lethal one is timed.
    let inflight = 0;
    let tMin = Infinity; // seconds until the nearest of my bullets reaches the foe
    for (const b of w.bullets) {
      if (b.owner !== me.id) continue;
      const bx = foe.x - b.x, by = foe.y - b.y;
      if (b.vx * bx + b.vy * by > 0 && Math.hypot(bx, by) < dist + 60) { inflight++; tMin = Math.min(tMin, Math.hypot(bx, by) / Math.hypot(b.vx, b.vy)); }
    }
    const lethal = foe.hp - inflight * dmg <= dmg + 0.01;
    const px = foe.x + foe.vx * flight, py = foe.y + foe.vy * flight * 0.5;
    const dPred = Math.hypot(px - me.x, py - me.y);
    // A held lethal shot is released after HOLD_PATIENCE s so a fight always ends; the timer restarts after each shot.
    if (me.sinceShot < 0.1 || !lethal) this.holdT = 0;
    let holding = false;
    const hold = (ok: boolean) => { if (lethal && !ok) { holding = true; if (this.holdT < HOLD_PATIENCE) P.fireMul = 0; } };
    switch (pl.obj ?? -1) {
      case 0: case 1: case 2: case 3: { // zone: push the foe toward the zone, take the lethal shot when it will be inside
        const left = pl.obj === 0 || pl.obj === 2;
        if ((foe.x < WORLD_W / 2) !== left) press(left ? 0 : WORLD_W);
        hold(quad(px, py) === pl.obj);
        break;
      }
      case 4: // airborne: the bullet that will kill is already flying; jump so that it lands while the jump lasts
        if (me.grounded && me.jumpsLeft > 0 && inflight > 0 && foe.hp - inflight * dmg <= 0.01 && tMin <= 0.42 && tMin >= 0.04) { P.jump = true; P.holdJump = true; }
        break;
      case 5: // close range: close in to ~200 px, the lethal shot only from <= 230 px
        P.noRetreat = true;
        if (dist > 200) P.mx = Math.sign(dx);
        else if (dist < 110) P.mx = -sgn;
        hold(dPred <= 230);
        break;
      case 6: // bounced: the lethal shot is a bank shot when a bounce card is held
        if (me.stats.bounces > 0) {
          this.bankT -= dt;
          if (this.bankT <= 0) {
            this.bank = bankShot(w.map, me.x, me.y, foe.x, foe.y, spd, me.stats.bounces, me.stats.bulletGravityMul);
            this.bankT = 0.25;
          }
          if (lethal && this.bank !== null) P.aim = this.bank;
          hold(this.bank !== null);
        }
        break;
      case 7: // after block: block when a lethal shot is lined up; the lethal shot lands inside the 1 s window
        if (lethal && me.blockCd <= 0 && los && seen && dist < 700) P.block = true;
        hold(me.blockT > 0 || me.sinceBlock + flight <= 0.9);
        break;
      case 8: { // edge kill: push the foe to the nearest side edge; once one bullet from death, let the edge finish it
        press(foe.x < WORLD_W / 2 ? 0 : WORLD_W);
        const nearEdge = foe.x < 260 || foe.x > WORLD_W - 260 || foe.y > WORLD_H - 150;
        hold(!(foe.hp <= 50 && nearEdge));
        break;
      }
      case 9: // last bullet: once one hit from death, burn shots into the air so the kill is the last of the magazine
        if (lethal && me.ammo > 1) P.aimOffset = 0.9;
        break;
      case 10: // long shot: keep away, the lethal shot only from >= 660 px
        P.noRetreat = true;
        P.mx = dist < 720 ? -sgn : 0;
        hold(dPred >= 660);
        break;
      case 11: // untouched: while at full health keep away, dodge more, kill fast
        if (me.hp >= me.stats.maxHp) {
          if (dist < 300) P.mx = -sgn;
          P.dodgeAdd += 0.35;
          P.blockAdd += 0.3;
          P.fireMul = 1.8;
        }
        break;
    }
    // Deny: the foe's objective (it kills me, so I deny the conditions on my side).
    const free = P.mx === undefined;
    switch (pl.deny ?? -1) {
      case 0: case 1: case 2: case 3: {
        const left = pl.deny === 0 || pl.deny === 2;
        if (free && (me.x < WORLD_W / 2) === left) P.mx = left ? 1 : -1;
        break;
      }
      case 4: if (!foe.grounded) { P.dodgeAdd += 0.3; P.blockAdd += 0.25; } break;
      case 5: if (free && dist < 330) { P.mx = -sgn; P.noRetreat = true; } break;
      case 6: P.bulletKind = 'bounced'; break;
      case 7: if (foe.sinceBlock <= 1.1) { P.dodgeAdd += 0.3; P.blockAdd += 0.2; } break;
      case 8: P.edgeMargin = 220; break;
      case 9: P.bulletKind = 'last'; break;
      case 10: if (free && dist > 520) P.mx = sgn; break;
      case 11: P.fireMul *= 1.5; break;
    }
    if (holding) this.holdT += dt;
    return P;
  }

  think(w: World, dt: number): PlayerInput {
    const me = w.players[this.me];
    const foe = w.players[this.me === 0 ? 1 : 0];
    const out: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: me.aim, fire: false, block: false, crouch: false };
    if (!me.alive) return out;

    const dx = foe.x - me.x;
    const dy = foe.y - me.y;
    const dist = Math.hypot(dx, dy);
    const los = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
    const P = this.plan(w, me, foe, dx, dist, los, dt);

    // Movement: preferred band 220..420 px, strafe inside the band.
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe = this.r() < 0.5 ? -1 : 1;
      this.strafeT = 0.5 + this.r() * 0.9;
    }
    let mx: number;
    if (Math.abs(dx) > 420) mx = Math.sign(dx);
    else if (Math.abs(dx) < 200) mx = -Math.sign(dx) || this.strafe;
    else mx = this.strafe * 0.8;
    if (P.mx !== undefined) mx = P.mx;
    if (me.reloadT > 0 && !P.noRetreat) mx = -Math.sign(dx) || mx; // back off while reloading
    // Stay away from the screen edges (they hurt).
    if (me.x < P.edgeMargin && mx < 0) mx = 1;
    if (me.x > WORLD_W - P.edgeMargin && mx > 0) mx = -1;

    // Jump triggers (one stored jump only)
    let wantJump = P.jump;
    // Out of sight for a while: follow a tile path toward the foe instead of strafing.
    let nav = false;
    this.hiddenT = lineOfSight(w.map, me.x, me.y, foe.x, foe.y) ? 0 : this.hiddenT + dt;
    if (this.hiddenT > 0.8 && foe.alive) {
      this.pathT -= dt;
      const mc = Math.floor(me.x / TILE);
      const mr = Math.floor((me.y + me.hh - 1) / TILE);
      if ((this.pathT <= 0 || !this.path) && me.grounded && standable(w.map, mc, mr)) {
        const fc = Math.floor(foe.x / TILE);
        const fr = landing(w.map, fc, Math.floor((foe.y + foe.hh - 1) / TILE));
        this.path = fr >= 0 ? bfs(w.map, mc, mr, fc, fr) : null;
        this.pathT = 0.3;
      }
      const wp = this.path && this.path.length > 1 ? this.path[1] : null;
      if (this.path && wp) {
        nav = true;
        const tx = cellX(wp.c);
        mx = Math.abs(tx - me.x) > 6 ? Math.sign(tx - me.x) : 0;
        if (me.grounded && cellFeet(wp.r) < me.y + me.hh - 8 && Math.abs(tx - me.x) < TILE * 2.2) wantJump = true;
        if (Math.abs(tx - me.x) < 10 && Math.abs(cellFeet(wp.r) - (me.y + me.hh)) < 6) this.path.shift();
      }
    } else this.path = null;
    const ahead = me.x + Math.sign(mx) * (TILE * 0.8);
    const feet = me.y + me.hh;
    // A low gap ahead (ceiling below standing height, free at crouch height): crouch through it instead of jumping.
    const lowAhead = me.grounded && !solidAt(w.map, ahead, feet - 6) && !solidAt(w.map, ahead, feet - MOVE.crouchHalf * 2 + 2)
      && solidAt(w.map, ahead, feet - MOVE.hh * 2 + 4);
    if (lowAhead || (me.crouching && solidAt(w.map, me.x, feet - MOVE.hh * 2 + 4))) out.crouch = true;
    else if (!nav && (solidAt(w.map, ahead, feet - 6) || solidAt(w.map, ahead, feet - TILE * 0.7) || solidAt(w.map, ahead, feet - TILE * 1.1))) wantJump = true;
    if (dy < -90 && this.r() < 0.04) wantJump = true;
    if (!nav && !solidAt(w.map, ahead, feet + 30) && me.grounded && this.r() < 0.5) wantJump = true; // ledge
    // Wall climb: the foe is above and we touch a wall: hold toward it and tap in rhythm.
    let climbing = false;
    this.climbT -= dt;
    if (me.wallDir !== 0 && !me.grounded && dy < -100) {
      mx = me.wallDir;
      if (this.climbT <= 0 && me.jumpsLeft > 0) {
        wantJump = true;
        this.climbT = MOVE.wallRestore + 0.04;
        climbing = true;
      }
    }
    for (const b of w.bullets) {
      if (b.owner === this.me) continue;
      const bx = me.x - b.x;
      const by = me.y - b.y;
      const d = Math.hypot(bx, by);
      const toward = (b.vx * bx + b.vy * by) / ((Math.hypot(b.vx, b.vy) || 1) * (d || 1));
      if (d < 260 && toward > 0.9 && !this.decided.has(b.id)) {
        this.decided.add(b.id); // one decision per bullet
        const extra = (P.bulletKind === 'bounced' && b.bounced) || (P.bulletKind === 'last' && b.lastInMag) ? 0.35 : 0;
        if (this.r() < this.skill.dodge + P.dodgeAdd + extra) wantJump = true;
        if (me.blockCd <= 0 && this.r() < this.skill.block + P.blockAdd + extra) out.block = true;
      }
    }
    if (this.decided.size > 64) this.decided.clear();
    // Edge bounce: block just before touching a screen edge (instead of taking damage).
    if (me.blockCd <= 0 && this.r() < this.skill.block * 0.5) {
      const t = 0.12;
      const hitsBottom = me.vy > 200 && me.y + me.hh + me.vy * t > WORLD_H;
      const hitsSide = Math.abs(me.vx) > 300 && (me.x - MOVE.hw + me.vx * t < 0 || me.x + MOVE.hw + me.vx * t > WORLD_W);
      const hitsTop = me.vy < -200 && me.y - me.hh + me.vy * t < 0;
      if (hitsBottom || hitsSide || hitsTop) out.block = true;
    }
    if (this.r() < 0.008) wantJump = true;
    if (wantJump && me.jumpsLeft > 0 && this.jumpHold <= 0) this.jumpHold = P.holdJump ? 0.45 : climbing ? 0.08 : 0.12 + this.r() * 0.2;
    this.jumpHold -= dt;
    const jumpHeld = this.jumpHold > 0;
    out.jumpPressed = jumpHeld && !this.prevJump;
    out.jumpHeld = jumpHeld;
    this.prevJump = jumpHeld;
    out.mx = mx;

    // Aim with lead and a slowly drifting error.
    this.errT -= dt;
    if (this.errT <= 0) {
      this.err = (this.r() * 2 - 1) * this.skill.aimError;
      this.errT = 0.25 + this.r() * 0.3;
    }
    const t = (dist / (GUN.bulletSpeed * me.stats.bulletSpeedMul)) * this.skill.lead;
    const tx = foe.x + foe.vx * t;
    const ty = foe.y + foe.vy * t * 0.5 - dist * 0.08; // aim a bit high against bullet drop
    out.aim = (P.aim ?? Math.atan2(ty - me.y, tx - me.x)) + this.err * (P.aim === undefined ? 1 : 0.4) + P.aimOffset;

    // Fire after a reaction delay with line of sight (a found bank shot counts as sight).
    const sees = los || P.aim !== undefined;
    this.seenT = sees ? this.seenT + dt : 0;
    if (P.block && me.blockCd <= 0) out.block = true;
    out.fire = sees && this.seenT > this.skill.reaction && dist < 900 && this.r() < this.skill.fire * P.fireMul;
    return out;
  }
}
