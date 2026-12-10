import { COLS, GUN, MOVE, ROWS, WORLD_H, WORLD_W, TILE } from './constants';
import { K, MapData, kindAt, lineOfSight, solidAt, tileSolid } from './map';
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
/** Rows one jump climbs and columns it crosses, for the map's gravity (3 and 4 at normal gravity). */
export function jumpRows(m: MapData): number {
  return Math.floor((MOVE.jump * MOVE.jump) / (2 * MOVE.gravity * m.rules.gravity) / TILE);
}
function reachCols(m: MapData): number {
  return Math.round(4 / Math.sqrt(m.rules.gravity));
}
// A cell (c, r) is standable when it and the cell above are empty (64 px headroom), it has no spikes,
// and the cell below is solid or a soft platform.
function standable(m: MapData, c: number, r: number): boolean {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
  if (kindAt(m, c, r) === K.SPIKES) return false;
  return !tileSolid(m, c, r) && !tileSolid(m, c, r - 1) && (tileSolid(m, c, r + 1) || kindAt(m, c, r + 1) === K.SOFT);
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
  if (dr < -jumpRows(m) || Math.abs(dc) > reachCols(m)) return false;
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
    const up = jumpRows(m);
    const reach = reachCols(m);
    for (let dc = -reach; dc <= reach; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = new Set<number>();
      for (let dr = -up; dr <= 0; dr++) cand.add(r + dr);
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

  constructor(private me: 0 | 1, seed: number, private skill: BotSkill = BOT_PRESETS.easy) {
    this.r = rng(seed);
  }

  think(w: World, dt: number): PlayerInput {
    const me = w.players[this.me];
    const foe = w.players[this.me === 0 ? 1 : 0];
    const out: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: me.aim, fire: false, block: false, crouch: false };
    if (!me.alive) return out;

    const dx = foe.x - me.x;
    const dy = foe.y - me.y;
    const dist = Math.hypot(dx, dy);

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
    if (me.reloadT > 0) mx = -Math.sign(dx) || mx; // back off while reloading
    // Stay away from the screen edges (they hurt).
    if (me.x < 90 && mx < 0) mx = 1;
    if (me.x > WORLD_W - 90 && mx > 0) mx = -1;

    // Jump triggers (one stored jump only)
    let wantJump = false;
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
        // Next cell is below and we stand on a soft platform: drop through it (Down).
        if (me.grounded && cellFeet(wp.r) > me.y + me.hh + 8 && Math.abs(tx - me.x) < TILE * 0.7 && kindAt(w.map, mc, mr + 1) === K.SOFT) out.crouch = true;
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
    // Spikes ahead on the walking line: jump over them.
    const spikeCol = (x: number) => kindAt(w.map, Math.floor(x / TILE), Math.floor((feet - 4) / TILE)) === K.SPIKES;
    if (me.grounded && mx !== 0 && (spikeCol(me.x + Math.sign(mx) * TILE * 0.9) || spikeCol(me.x + Math.sign(mx) * TILE * 1.6))) wantJump = true;
    // Rising lava close under the feet: go up.
    if (w.lavaY < WORLD_H && feet > w.lavaY - TILE * 1.5 && me.grounded) wantJump = true;
    if (dy < -90 && this.r() < 0.04) wantJump = true;
    const groundAhead = solidAt(w.map, ahead, feet + 30) || kindAt(w.map, Math.floor(ahead / TILE), Math.floor((feet + 30) / TILE)) === K.SOFT;
    if (!nav && !groundAhead && me.grounded && this.r() < 0.5) wantJump = true; // ledge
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
        if (this.r() < this.skill.dodge) wantJump = true;
        if (me.blockCd <= 0 && this.r() < this.skill.block) out.block = true;
      }
    }
    if (this.decided.size > 64) this.decided.clear();
    // Edge bounce: block just before touching a screen edge (instead of taking damage).
    if (me.blockCd <= 0 && this.r() < this.skill.block * 0.5) {
      const t = 0.12;
      const hitsBottom = me.vy > 200 && me.y + me.hh + me.vy * t > w.lavaY;
      const hitsSide = Math.abs(me.vx) > 300 && (me.x - MOVE.hw + me.vx * t < 0 || me.x + MOVE.hw + me.vx * t > WORLD_W);
      const hitsTop = me.vy < -200 && me.y - me.hh + me.vy * t < 0;
      if (hitsBottom || hitsSide || hitsTop) out.block = true;
    }
    if (this.r() < 0.008) wantJump = true;
    if (wantJump && me.jumpsLeft > 0 && this.jumpHold <= 0) this.jumpHold = climbing ? 0.08 : 0.12 + this.r() * 0.2;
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
    const ty = foe.y + foe.vy * t * 0.5 - dist * 0.08 * w.map.rules.gravity; // aim a bit high against bullet drop
    out.aim = Math.atan2(ty - me.y, tx - me.x) + this.err;

    // Fire after a reaction delay with line of sight.
    const los = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
    this.seenT = los ? this.seenT + dt : 0;
    out.fire = los && this.seenT > this.skill.reaction && dist < 900 && this.r() < this.skill.fire;
    return out;
  }
}
