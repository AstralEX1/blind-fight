// Camera motion for the arena, driven by SimEvents. Arena.ts calls startBattle(), event() and update(),
// then reads hitStop, timeScale, mapOffsetY. Every value in CAM carries a source tag:
//   M = measured from reference footage, E = estimated from measured data, D = design choice (nothing measured).
// Evidence and frame references: context/10-build/research/11-camera.md.
import type Phaser from 'phaser';
import type { SimEvent } from '../sim/world';
import { WORLD_H, WORLD_W } from '../sim/constants';

export const CAM = {
  // --- kick + damped spring shake (px on the 1280x720 basis) ---
  // Reference games show no noise-style shake and no rotation (rot < 0.1 deg outside cuts). A hit moves the whole
  // image 20-47 px in one frame, then it rebounds with an overshoot of about half the kick and settles in ~0.5 s.
  springPeriod: 0.28, // M: SF 0.23-0.33 s, ROUNDS ~0.3 s
  springDamping: 0.19, // M: damping ratio from overshoot ratio 0.54 (ROUNDS) and 0.47-0.68 per half cycle (SF)
  maxKick: 60, // D: cap for stacked kicks
  kick: {
    shotLocal: 4, // E: small; the trailer kicks (39-47 px) come from big blasts
    hitLocal: 12, // E
    hitRemote: 8, // E
    death: 38, // M: ROUNDS 39-47 px, SF explosions 26-39 px
    blocked: 8, // E
    edge: 18, // E
    edgeBounce: 10, // E
  },
  // --- hit-stop: both trailers show only 1-2 duplicated frames, so keep it short ---
  hitStopHit: 0.03, // E: upper bound from <=2 duplicate frames at 60 fps
  hitStopDeath: 0.1, // D
  // --- kill slow motion (vanilla ROUNDS has a game-over slow-motion curve; length unmeasured) ---
  slowScale: 0.25, // D
  slowDur: 0.9, // D
  slowRecover: 0.2, // D
  // --- kill zoom (the trailers show only the follow-zoom on big maps; kill zoom itself is not measured) ---
  zoomMax: 0.2, // D
  zoomIn: 0.25, // D
  zoomOut: 0.3, // D
  // --- light follow (Alex's request 2026-12-10; NOT in ROUNDS / Stick Fight, which keep the camera fixed in a fight) ---
  followZoomNear: 1.08, // D: zoom when both players are close together
  followZoomFar: 1.0, // D: zoom when they are far apart (whole arena visible)
  followSpreadFar: 900, // D: player distance (px) at which the zoom reaches followZoomFar
  followTau: 0.45, // D: smoothing time constant (s), exponential approach
  // --- map arrival: ROUNDS scrolls the scene vertically, speed rises then falls (bell-shaped) ---
  mapSlideDur: 0.5, // E: measured 0.85 s for ~1326 px (peak 2300 px/s); scaled to one screen height 720 px
};

const KEY = 'zama.reduceShake';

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

export class CameraRig {
  /** Real-time seconds of sim freeze left. */
  hitStop = 0;
  /** Sim time scale (slow motion). 1 = normal. */
  timeScale = 1;
  /** Vertical offset of the map layers while the new map scrolls in; 0 when settled. */
  mapOffsetY = 0;

  private slowT = 0;
  private zoomT = 0;
  private focus = { x: WORLD_W / 2, y: WORLD_H / 2 };
  private reduce = reduceShakeEnabled();
  private mapT = 1; // 0..1 progress of the arrival
  // smoothed follow state
  private fz = 1;
  private fcx = WORLD_W / 2;
  private fcy = WORLD_H / 2;
  // kick spring state
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;

  constructor(private cam: Phaser.Cameras.Scene2D.Camera) {}

  /** Start of a new battle: reset zoom, slow motion and spring, begin the map arrival. */
  startBattle(): void {
    this.mapT = 0;
    this.mapOffsetY = WORLD_H;
    this.timeScale = 1;
    this.slowT = 0;
    this.zoomT = 0;
    this.fz = 1;
    this.fcx = WORLD_W / 2;
    this.fcy = WORLD_H / 2;
    this.hitStop = 0;
    this.px = this.py = this.vx = this.vy = 0;
    this.reduce = reduceShakeEnabled();
  }

  get sliding(): boolean {
    return this.mapT < 1;
  }

  /** Living players' positions. Read from the scene's `world` so Arena.ts needs no extra call. */
  private players(): { x: number; y: number }[] {
    if (this.mapT < 1) return []; // keep the arena framed while the new map scrolls in
    const w = (this.cam.scene as unknown as { world?: { players?: { x: number; y: number; alive: boolean }[] } }).world;
    return w?.players ? w.players.filter((p) => p.alive) : [];
  }

  /** Move the image by (dx, dy) in one frame; the spring brings it back. Direction is the way the camera jumps. */
  private kick(amount: number, dirx: number, diry: number): void {
    if (this.reduce) amount *= 0.25;
    const len = Math.hypot(dirx, diry) || 1;
    this.px += (dirx / len) * amount;
    this.py += (diry / len) * amount;
    const m = Math.hypot(this.px, this.py);
    if (m > CAM.maxKick) {
      this.px *= CAM.maxKick / m;
      this.py *= CAM.maxKick / m;
    }
  }

  /** Translate a sim event into camera motion. `local` = the human's player index. */
  event(e: SimEvent, local: 0 | 1 = 0): void {
    const K = CAM.kick;
    switch (e.t) {
      case 'shot':
        if (e.p === local) this.kick(K.shotLocal, Math.cos(e.a), Math.sin(e.a));
        break;
      case 'hit':
        this.hitStop = Math.max(this.hitStop, CAM.hitStopHit);
        this.kick(e.p === local ? K.hitLocal : K.hitRemote, e.vx, e.vy);
        break;
      case 'death':
        this.hitStop = CAM.hitStopDeath;
        this.slowT = CAM.slowDur;
        this.kick(K.death, e.vx || 1, e.vy);
        this.focus = { x: e.x, y: e.y };
        break;
      case 'blocked':
        this.kick(K.blocked, Math.random() - 0.5, Math.random() - 0.5);
        break;
      case 'edge':
      case 'edgeBounce': {
        // kick toward the screen edge that was hit
        const dir = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[e.side];
        this.kick(e.t === 'edge' ? K.edge : K.edgeBounce, dir[0], dir[1]);
        break;
      }
    }
  }

  /** Advance by real seconds. `dying` = the round-deciding kill phase (drives the zoom). */
  update(dt: number, dying: boolean): void {
    // slow motion with an ease back to normal speed
    if (this.slowT > 0) {
      this.slowT -= dt;
      const k = CAM.slowRecover;
      this.timeScale = this.slowT > k ? CAM.slowScale : CAM.slowScale + (1 - CAM.slowScale) * (1 - this.slowT / k);
      if (this.slowT <= 0) this.timeScale = 1;
    }
    if (this.hitStop > 0) this.hitStop -= dt;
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
    // The view must never leave the 1280x720 world (no black band at the edges), shake included.
    // At zoom 1 there is no margin, so a kick adds just enough zoom to give the offset room.
    const kz = 1 + 2 * Math.max(Math.abs(this.px) / WORLD_W, Math.abs(this.py) / WORLD_H);
    const z = Math.max(this.fz, 1 + CAM.zoomMax * e, kz);
    this.cam.setZoom(z);
    const hw = WORLD_W / (2 * z);
    const hh = WORLD_H / (2 * z);
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const fx = this.fcx + (this.focus.x - this.fcx) * e;
    const fy = this.fcy + (this.focus.y - this.fcy) * e;
    this.cam.centerOn(clamp(fx + this.px, hw, WORLD_W - hw), clamp(fy + this.py, hh, WORLD_H - hh));
    this.cam.setRotation(0); // M: both games show no camera rotation (< 0.1 deg outside cuts)
  }
}
