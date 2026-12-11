// Camera motion for the arena, driven by SimEvents. Arena.ts calls startBattle(), event() and update(),
// then reads hitStop, timeScale, mapOffsetY. Every value carries a source tag:
//   M = measured from reference footage, S = read from ROUNDS decompiled source, E = estimated from M/S data,
//   D = design choice (nothing measured).
// Evidence: context/10-build/research/11-camera.md (footage) and 14-camera-shake.md (shake model, sources, event table).
//
// Shake has two layers, both in world px (1280x720 units), both frame-rate independent:
//   1. Kick: a directional one-frame displacement along the event's force (bullet / punch / blast direction),
//      returned by an under-damped spring. This is what ROUNDS does (Screenshaker.cs) and what the footage shows.
//   2. Trauma: Eiserloh (GDC 2016). Events add trauma in [0,1]; it decays linearly; the shake amplitude is trauma^2,
//      read through smooth 1D gradient noise (not per-frame random), with a tiny roll only at high trauma.
//      Single hits stay below ~1 px of noise; stacked hits and kills escalate. Neither reference game uses this layer.
import type Phaser from 'phaser';
import type { SimEvent } from '../sim/world';
import { GUN, MOVE, WORLD_H, WORLD_W } from '../sim/constants';
import { VIEW_SCALE } from './view';

/** One row of the per-event table: kick px (spring), trauma add, hit-stop s. */
type Feel = { kick: number; trauma: number; stop: number };
const F = (kick: number, trauma: number, stop = 0): Feel => ({ kick, trauma, stop });

export const CAM = {
  // --- kick + damped spring (px on the 1280x720 basis) ---
  springPeriod: 0.28, // M: SF 0.23-0.33 s, ROUNDS ~0.3 s
  springDamping: 0.19, // M: damping ratio from overshoot ratio 0.54 (ROUNDS) and 0.47-0.68 per half cycle (SF)
  maxKick: 45, // D: cap for stacked kicks
  rollDur: 0.5, // D: s, kill roll decay
  // --- trauma layer (Eiserloh GDC 2016) ---
  trauma: {
    power: 2, // S(Eiserloh): shake = trauma^2 (or ^3)
    decay: 1.4, // D: trauma per second, linear (Eiserloh: linear). Kill trauma 0.8 is gone in ~0.6 s
    maxOffset: 16, // D: px at trauma 1 (bevy example 20 px; earlier research range 10-20)
    maxAngleDeg: 0.5, // D: roll right after a kill. ROUNDS/SF: none; lead decision: roll only at kills (rollDur), never from hits/shots
    freq: 15, // D: noise lattice points per second (~7-15 Hz jitter; bevy uses 20)
  },
  // --- per-event table. kick = px along the event's force; s = damage scale (see dmgScale) ---
  ev: {
    // Real play (research/14c A3-A5) kicks on EVERY shot (SF 17 px, ROUNDS 11-13 px). Lead decision 2026-12-11 (binding): own shot 8-10 px,
    // enemy shot 5-7 px, hit 10-14 px, kill 26-32 px; the light-follow zoom + 5-minute judge sessions make full values a motion-sickness risk.
    // The shot kick is scaled by the shot's recoil (recoilScale): grounded 0.87x, airborne 1.0x, a heavier weapon more.
    shotLocal: F(10, 0.04), // D: own shot, 8.7 px grounded / 10 px airborne
    shotRemote: F(7, 0.02), // D: enemy shot, 6.1 / 7 px
    wallImpact: F(2, 0), // S: ROUNDS shakes on every bullet impact (1/3 of a player hit); kept tiny here
    punchSwing: F(1.5, 0), // D: the whoosh nudges the view along the swing
    hitLocal: F(11, 0.24, 0.035), // E: you got shot (x s). Tuned for 4 hits per kill, not ROUNDS' 2
    hitRemote: F(11, 0.16, 0.03), // E: you shot the bot (x s); 11.7 px for a bullet (lead range 10-14)
    punchHitLocal: F(14, 0.3, 0.06), // D: melee lands heavier than its damage; longer stop sells the contact (x s)
    punchHitRemote: F(14, 0.24, 0.05), // D (x s)
    death: F(26, 0.7, 0.1), // D: kill kick 26 px at rest (SF 21-23, ROUNDS big blast 40); grows with the killing blow up to deathMax
    deathMax: 32, // D: lead range 26-32
    deathPerSpeed: 0.006, // D: px per px/s of victim launch speed (900 px/s -> +5.4)
    edge: F(18, 0.4, 0.05), // E: 50 damage = half HP
    edgeBounce: F(9, 0.12), // E: blocked edge = launch, no damage
    hazard: F(9, 0.2, 0.03), // E (x s), kick upward
    hazardBlocked: F(4, 0.05), // E
    block: F(1.5, 0), // S: ROUNDS Block.cs: random direction x 1 (smallest call in the game)
    blocked: F(6, 0.12, 0.025), // S: ROUNDS Block.blocked: along the projectile direction
    landMax: 4, // S: ROUNDS CharacterData: down x clamp(airtime - 0.5, 0, 4); here by fall speed
    landFrom: 750, // D: px/s fall speed where the landing kick starts (MOVE.maxFall 1100, crouch 1500)
    landTo: 1500, // D: px/s for landMax
  },
  // --- hit-stop: both trailers show only 1-2 duplicated frames at hits, so keep them short ---
  hitStopBudget: 0.12, // D: max summed hit-stop (s) per second of play, deaths excepted (audit finding P3)
  // --- kill slow motion (vanilla ROUNDS has a game-over slow-motion curve; length unmeasured) ---
  slowScale: 0.25, // D
  slowDur: 0.9, // D
  slowRecover: 0.2, // D
  // --- kill zoom (not measured) ---
  zoomMax: 0.2, // D
  zoomIn: 0.25, // D
  zoomOut: 0.3, // D
  // --- shake margin: the view zooms in just enough to keep the shaken view inside the world ---
  marginTau: 0.3, // D: s, the margin zoom eases out after a kick (it rises at once)
  marginZoomMax: 1.06, // D: never zoom in more than this for shake; beyond it the offset is clipped at the world edge
  // --- light follow (Alex's request 2026-12-10; NOT in ROUNDS / Stick Fight) ---
  followZoomNear: 1.08, // D
  followZoomFar: 1.0, // D
  followSpreadFar: 900, // D
  followTau: 0.45, // D
  // --- map arrival: ROUNDS scrolls the scene vertically, speed rises then falls (bell-shaped) ---
  mapSlideDur: 0.3, // E: real play shows a hard cut + 130 ms fade-in (ui.cut), the short scroll stays as the arrival motion
};

const KEY = 'zama.reduceShake';
/** Reduce-shake mode: kicks keep 25 % (the hit direction still reads), the noise and the roll are off. */
const REDUCE_KICK = 0.25;

/** Reduce-shake toggle: localStorage 'zama.reduceShake' = '1', or URL ?shake=0 (stored), or OS reduced motion. */
export function reduceShakeEnabled(): boolean {
  try {
    const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('shake');
    if (q === '0' || q === '1') localStorage.setItem(KEY, q === '0' ? '1' : '0');
    if (localStorage.getItem(KEY) === '1') return true;
  } catch { /* storage can be blocked */ }
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function setReduceShake(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ }
}

/** Integer hash -> gradient in [-1, 1]. */
function grad(i: number, seed: number): number {
  let h = (Math.imul(i, 374761393) + Math.imul(seed, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** 1D gradient (Perlin) noise, smooth and continuous in t, about [-1, 1]. Two octaves. */
function noise1(t: number, seed: number): number {
  const oct = (x: number, s: number) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * f * (f * (f * 6 - 15) + 10); // quintic fade
    const a = grad(i, s) * f;
    const b = grad(i + 1, s) * (f - 1);
    return (a + (b - a) * u) * 2; // 1D Perlin peaks near 0.5; x2 normalizes
  };
  return (oct(t, seed) + 0.5 * oct(t * 2.03, seed + 31)) / 1.5;
}

/** Kick scale from a shot's recoil impulse (sim GUN.recoilAir = 160 -> 1.0, grounded 56 -> 0.87, heavy weapons up to 1.6). */
function recoilScale(recoil: number): number {
  if (!Number.isFinite(recoil)) return 1;
  return Math.min(1.6, Math.max(0.8, 0.8 + 0.2 * (recoil / GUN.recoilAir)));
}

const fin = (v: number): boolean => Number.isFinite(v);

/** sqrt of the damage as a fraction of a quarter of max HP, clamped: bullet 28 -> 1.06, punch 14 -> 0.75. */
function dmgScale(dmg: number): number {
  if (!fin(dmg)) return 1;
  return Math.min(1.5, Math.max(0.7, Math.sqrt(dmg / (MOVE.hp * 0.25))));
}

export class CameraRig {
  /** Real-time seconds of sim freeze left. */
  hitStop = 0;
  /** Sim time scale (slow motion). 1 = normal. */
  timeScale = 1;
  /** Vertical offset of the map layers while the new map scrolls in; 0 when settled. */
  mapOffsetY = 0;
  /** Trauma in [0, 1] (read-only outside; exposed for debug overlays and tests). */
  trauma = 0;

  private slowT = 0;
  private rollT = 0; // 1 at a kill, linear to 0 over CAM.rollDur
  private zoomT = 0;
  private focus = { x: WORLD_W / 2, y: WORLD_H / 2 };
  private reduce = reduceShakeEnabled();
  private mapT = 1; // 0..1 progress of the arrival
  private stopBudget = CAM.hitStopBudget;
  private t = 0; // real time for the noise
  private seed = (Math.random() * 1e6) | 0;
  // smoothed follow state
  private fz = 1;
  private fcx = WORLD_W / 2;
  private fcy = WORLD_H / 2;
  // kick spring state
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;
  // margin envelope (px), rises at once, eases out
  private mx = 0;
  private my = 0;
  private warned = false;

  constructor(private cam: Phaser.Cameras.Scene2D.Camera) {}

  /** Start of a new battle: reset zoom, slow motion and shake, begin the map arrival. */
  startBattle(): void {
    this.mapT = 0;
    this.mapOffsetY = WORLD_H;
    this.timeScale = 1;
    this.slowT = 0;
    this.rollT = 0;
    this.zoomT = 0;
    this.fz = 1;
    this.fcx = WORLD_W / 2;
    this.fcy = WORLD_H / 2;
    this.hitStop = 0;
    this.stopBudget = CAM.hitStopBudget;
    this.trauma = 0;
    this.px = this.py = this.vx = this.vy = 0;
    this.mx = this.my = 0;
    this.reduce = reduceShakeEnabled();
  }

  get sliding(): boolean {
    return this.mapT < 1;
  }

  /** The scene's `world` (Arena.ts keeps it public), so Arena.ts needs no extra call. */
  private worldPlayers(): { x: number; y: number; alive: boolean }[] {
    const w = (this.cam.scene as unknown as { world?: { players?: { x: number; y: number; alive: boolean }[] } }).world;
    return w?.players ?? [];
  }

  /** Living players' positions for the follow. */
  private players(): { x: number; y: number }[] {
    if (this.mapT < 1) return []; // keep the arena framed while the new map scrolls in
    return this.worldPlayers().filter((p) => p.alive && fin(p.x) && fin(p.y));
  }

  /** Displace the camera by `amount` px along (dirx, diry) in one frame; the spring brings it back. */
  private kick(amount: number, dirx: number, diry: number): void {
    if (!(amount > 0) || !fin(amount)) return; // NaN guard: a bad event must never blank the screen
    if (this.reduce) amount *= REDUCE_KICK;
    if (!fin(dirx) || !fin(diry)) { dirx = 0; diry = 0; }
    const len = Math.hypot(dirx, diry);
    if (len < 1e-6) {
      const a = Math.random() * Math.PI * 2;
      dirx = Math.cos(a);
      diry = Math.sin(a);
    } else {
      dirx /= len;
      diry /= len;
    }
    this.px += dirx * amount;
    this.py += diry * amount;
    const m = Math.hypot(this.px, this.py);
    if (m > CAM.maxKick) {
      this.px *= CAM.maxKick / m;
      this.py *= CAM.maxKick / m;
    }
  }

  private addTrauma(v: number): void {
    if (!fin(v)) return;
    this.trauma = Math.min(1, this.trauma + v);
  }

  /** Hit-stop from a rolling budget, so rapid hits cannot freeze the game for long. Deaths bypass it. */
  private stop(s: number, force = false): void {
    if (!(s > 0) || !fin(s)) return;
    const g = force ? s : Math.min(s, this.stopBudget);
    if (!force) this.stopBudget -= g;
    this.hitStop = Math.max(this.hitStop, g);
  }

  /** Apply one table row: kick along (dx, dy), trauma and hit-stop, all scaled by k. */
  private feel(f: Feel, dx: number, dy: number, k = 1): void {
    this.kick(f.kick * k, dx, dy);
    this.addTrauma(f.trauma * k);
    this.stop(f.stop);
  }

  /** Translate a sim event into camera motion. `local` = the human's player index. */
  event(e: SimEvent, local: 0 | 1 = 0): void {
    if (!e) return;
    const E = CAM.ev;
    switch (e.t) {
      case 'shot': // recoil: the camera kicks back against the aim (Vlambeer camera kick), scaled by the weapon's recoil
        this.feel(e.p === local ? E.shotLocal : E.shotRemote, -Math.cos(e.a), -Math.sin(e.a), recoilScale(e.recoil));
        break;
      case 'impact': // bullet into a wall: the view nudges along the bullet (into the surface)
        this.feel(E.wallImpact, -e.nx, -e.ny);
        break;
      case 'punch':
        this.feel(E.punchSwing, Math.cos(e.dir), Math.sin(e.dir), e.p === local ? 1 : 0.5);
        break;
      case 'hit':
        this.feel(e.p === local ? E.hitLocal : E.hitRemote, e.vx, e.vy, dmgScale(e.dmg));
        break;
      case 'punchHit':
        this.feel(e.p === local ? E.punchHitLocal : E.punchHitRemote, e.vx, e.vy, dmgScale(e.dmg));
        break;
      case 'death':
        this.kick(Math.min(E.deathMax, E.death.kick + E.deathPerSpeed * Math.hypot(e.vx, e.vy)), e.vx || 1, e.vy);
        this.addTrauma(E.death.trauma);
        this.stop(E.death.stop, true);
        this.slowT = CAM.slowDur;
        this.rollT = 1;
        if (fin(e.x) && fin(e.y)) this.focus = { x: e.x, y: e.y };
        break;
      case 'block':
        this.feel(E.block, 0, 0); // random direction, as ROUNDS
        break;
      case 'blocked': {
        // bullet or fist stopped by a shield: along the incoming direction (hit point -> blocker)
        const b = this.worldPlayers()[e.p];
        this.feel(E.blocked, b ? b.x - e.x : 0, b ? b.y - e.y : 0);
        break;
      }
      case 'edge':
      case 'edgeBounce': {
        const dir = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[e.side];
        this.feel(e.t === 'edge' ? E.edge : E.edgeBounce, dir[0], dir[1]);
        break;
      }
      case 'hazard':
        if (e.blocked) this.feel(E.hazardBlocked, 0, -1);
        else this.feel(E.hazard, 0, -1, dmgScale(e.dmg));
        break;
      case 'land': {
        const k = (e.speed - E.landFrom) / (E.landTo - E.landFrom);
        if (k > 0) this.kick(E.landMax * Math.min(1, k), 0, 1);
        break;
      }
      // no camera motion: bounce, jump, reload, empty, reflect (blocked covers it), tile, spring, gunSpawn, pickup
    }
  }

  /** Advance by real seconds. `dying` = the round-deciding kill phase (drives the zoom). */
  update(dt: number, dying: boolean): void {
    dt = fin(dt) ? Math.min(0.1, Math.max(0, dt)) : 0; // NaN guard
    if (!this.sane()) this.recover();
    this.t += dt;
    // slow motion with an ease back to normal speed
    if (this.slowT > 0) {
      this.slowT -= dt;
      const k = CAM.slowRecover;
      this.timeScale = this.slowT > k ? CAM.slowScale : CAM.slowScale + (1 - CAM.slowScale) * (1 - this.slowT / k);
      if (this.slowT <= 0) this.timeScale = 1;
    }
    if (this.hitStop > 0) this.hitStop -= dt;
    this.stopBudget = Math.min(CAM.hitStopBudget, this.stopBudget + CAM.hitStopBudget * dt);
    // map arrival: smoothstep, speed rises then falls (measured bell-shaped speed)
    if (this.mapT < 1) {
      this.mapT = Math.min(1, this.mapT + dt / CAM.mapSlideDur);
      const s = this.mapT * this.mapT * (3 - 2 * this.mapT);
      this.mapOffsetY = this.mapT >= 1 ? 0 : WORLD_H * (1 - s);
    }
    // damped spring (semi-implicit Euler, fixed 4 ms substeps so the result does not depend on frame rate)
    const w = (2 * Math.PI) / CAM.springPeriod;
    const c = 2 * CAM.springDamping * w;
    let left = dt;
    while (left > 0) {
      const h = Math.min(0.004, left);
      left -= h;
      this.vx += (-w * w * this.px - c * this.vx) * h;
      this.vy += (-w * w * this.py - c * this.vy) * h;
      this.px += this.vx * h;
      this.py += this.vy * h;
    }
    // trauma: linear decay, shake = trauma^power, read through smooth noise at real time (keeps going in hit-stop / slow-mo)
    const T = CAM.trauma;
    this.trauma = Math.max(0, this.trauma - T.decay * dt);
    const shake = this.reduce ? 0 : Math.pow(this.trauma, T.power);
    const nt = this.t * T.freq;
    const amp = T.maxOffset * shake;
    const nx = amp * noise1(nt, this.seed);
    const ny = amp * noise1(nt, this.seed + 1);
    // roll only after a kill (lead decision 2026-12-11: motion-sickness risk in long sessions), own linear decay
    this.rollT = Math.max(0, this.rollT - dt / CAM.rollDur);
    const angMax = this.reduce ? 0 : (T.maxAngleDeg * Math.PI / 180) * this.rollT * this.rollT;
    const ang = angMax * noise1(nt, this.seed + 2);
    const ox = this.px + nx;
    const oy = this.py + ny;
    // margin envelope: rises with the offset at once, eases out (so the shake zoom reads as one punch, not a flicker)
    const ka = Math.exp(-dt / CAM.marginTau);
    this.mx = Math.max(Math.abs(this.px) + amp, this.mx * ka);
    this.my = Math.max(Math.abs(this.py) + amp, this.my * ka);
    // kill zoom
    if (dying) this.zoomT = Math.min(1, this.zoomT + dt / CAM.zoomIn);
    else this.zoomT = Math.max(0, this.zoomT - dt / CAM.zoomOut);
    const e = this.zoomT * this.zoomT * (3 - 2 * this.zoomT);
    // light follow: zoom in a little when the players are close, drift toward their midpoint (clamped below)
    const pl = this.players();
    if (pl.length > 0) {
      let mx = 0, my = 0;
      for (const p of pl) { mx += p.x; my += p.y; }
      mx /= pl.length; my /= pl.length;
      const spread = pl.length > 1 ? Math.hypot(pl[0].x - pl[1].x, pl[0].y - pl[1].y) : 0;
      const k = Math.min(1, spread / CAM.followSpreadFar);
      const tz = CAM.followZoomNear + (CAM.followZoomFar - CAM.followZoomNear) * k;
      const a = 1 - Math.exp(-dt / CAM.followTau);
      this.fz += (tz - this.fz) * a;
      this.fcx += (mx - this.fcx) * a;
      this.fcy += (my - this.fcy) * a;
    }
    // The view must never leave the 1280x720 world (no black band at the edges), shake and roll included.
    // A view of zoom z rotated by a has a bounding box of half size ((W cos a + H sin a) / 2z, (H cos a + W sin a) / 2z).
    // Roll needs its zoom always (else corners show); the offset margin is capped and clipped beyond that.
    const ca = Math.cos(angMax), sa = Math.sin(angMax);
    const zRot = Math.max(ca + (WORLD_H / WORLD_W) * sa, ca + (WORLD_W / WORLD_H) * sa);
    const zOff = Math.min(CAM.marginZoomMax, Math.max(
      (WORLD_W * ca + WORLD_H * sa) / Math.max(1, WORLD_W - 2 * this.mx),
      (WORLD_H * ca + WORLD_W * sa) / Math.max(1, WORLD_H - 2 * this.my),
    ));
    const z = Math.max(this.fz, 1 + CAM.zoomMax * e, zRot, zOff);
    if (!this.warned && Math.abs(this.cam.width - WORLD_W * VIEW_SCALE) > 1) {
      this.warned = true;
      console.warn(`camera: canvas width ${this.cam.width} != WORLD_W * VIEW_SCALE ${WORLD_W * VIEW_SCALE}`);
    }
    this.cam.setZoom(z * VIEW_SCALE); // world stays 1280x720 units; visible world = canvas / (VIEW_SCALE z) = 1280 / z
    const c0 = Math.cos(Math.abs(ang)), s0 = Math.sin(Math.abs(ang));
    const hw = (WORLD_W * c0 + WORLD_H * s0) / (2 * z);
    const hh = (WORLD_H * c0 + WORLD_W * s0) / (2 * z);
    const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
    const fx = this.fcx + (this.focus.x - this.fcx) * e;
    const fy = this.fcy + (this.focus.y - this.fcy) * e;
    const cx = clamp(fx + ox, hw, WORLD_W - hw);
    const cy = clamp(fy + oy, hh, WORLD_H - hh);
    if (!fin(z) || !fin(cx) || !fin(cy) || !fin(ang)) { // never hand the camera a NaN: it blanks the whole canvas
      this.recover();
      this.cam.setZoom(VIEW_SCALE);
      this.cam.centerOn(WORLD_W / 2, WORLD_H / 2);
      this.cam.setRotation(0);
      return;
    }
    this.cam.centerOn(cx, cy);
    this.cam.setRotation(ang);
  }

  /** All persistent state finite? */
  private sane(): boolean {
    return fin(this.px) && fin(this.py) && fin(this.vx) && fin(this.vy) && fin(this.trauma) && fin(this.fz) && fin(this.fcx) && fin(this.fcy)
      && fin(this.mx) && fin(this.my) && fin(this.zoomT) && fin(this.slowT) && fin(this.rollT) && fin(this.mapT) && fin(this.mapOffsetY) && fin(this.hitStop)
      && fin(this.timeScale) && fin(this.stopBudget) && fin(this.focus.x) && fin(this.focus.y);
  }

  /** Drop all motion state back to rest. */
  private recover(): void {
    this.px = this.py = this.vx = this.vy = 0;
    this.mx = this.my = 0;
    this.trauma = 0;
    this.fz = 1; this.fcx = WORLD_W / 2; this.fcy = WORLD_H / 2;
    this.zoomT = 0; this.slowT = 0; this.rollT = 0; this.timeScale = 1;
    this.hitStop = 0; this.stopBudget = CAM.hitStopBudget;
    if (!fin(this.mapT) || !fin(this.mapOffsetY)) { this.mapT = 1; this.mapOffsetY = 0; }
    this.focus = { x: WORLD_W / 2, y: WORLD_H / 2 };
  }
}
