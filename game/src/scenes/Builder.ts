import Phaser from 'phaser';
import { FighterView } from '../render/fighter';
import { VIEW_SCALE } from '../render/view';
import { Look } from '../render/alien/cosmetics';
import { skinById } from '../render/alien/skins';
import { COLS, ROWS, TILE, WORLD_W, baseStats } from '../sim/constants';
import { MapData, parseMap } from '../sim/map';
import { Player, makeWorld } from '../sim/world';

// Character builder preview: the REAL fighter (active ragdoll + alien renderer) idling on a small pad,
// drawn by a second scene whose camera covers only the stage rectangle of the DOM overlay (ui/builder.ts).
// Visual only. Pointer: the fighter aims at it; a tap turns it, hops and fires once so every side shows.

const FLOOR = 10; // tile row of the pad
const GRAV = 2600;
const FEET_Y = FLOOR * TILE;
const CX = WORLD_W / 2;

export interface StageRect { x: number; y: number; w: number; h: number; }

/** A flat floor map; the preview never draws it, the rig only needs the tile test. */
export const PREVIEW_MAP: MapData = parseMap('Preview', Array.from({ length: ROWS }, (_, r) => {
  if (r === FLOOR - 1) return 'A' + '.'.repeat(COLS - 2) + 'B'; // the sim map needs both spawns
  return (r >= FLOOR ? '#' : '.').repeat(COLS);
}));

/** A standing player on the pad (the rig reads it like the sim player). */
export function previewPlayer(): Player {
  const base = makeWorld(PREVIEW_MAP, [baseStats(), baseStats()]).players[0];
  const y = FEET_Y - base.hh;
  return { ...base, stats: { ...base.stats }, id: 0, x: CX, y, vx: 0, vy: 0, grounded: true, alive: true, aim: 0, ammo: base.stats.ammo, hp: base.stats.maxHp };
}

export class BuilderScene extends Phaser.Scene {
  /** Set by ui/builder.ts: where the stage is, in game pixels. */
  static stage: () => StageRect | null = () => null;
  private v!: FighterView;
  private p!: Player;
  private g!: Phaser.GameObjects.Graphics;
  private look!: Look;
  private target: { x: number; y: number } | null = null;
  private t = 0;
  private onResize = () => this.layout();

  constructor() { super('builder'); }

  init(data: { look: Look }): void { this.look = data.look; }

  create(): void {
    this.g = this.add.graphics();
    this.p = previewPlayer();
    const sk = skinById(this.look.skin) ?? null;
    this.v = new FighterView(sk?.accent ?? 0xffffff, sk?.dark ?? 0x888888, this.p.x, this.p.y, sk);
    this.v.showHud = false;
    this.v.setLook(this.look);
    this.v.reset(this.p.x, this.p.y);
    this.cameras.main.setBackgroundColor(0x23252f);
    this.input.on('pointermove', (ptr: Phaser.Input.Pointer) => this.aimAt(ptr));
    this.input.on('pointerdown', (ptr: Phaser.Input.Pointer) => { this.aimAt(ptr); this.hop(); this.v.onShot(160, this.p.aim); });
    this.scale.on('resize', this.onResize);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize));
    this.layout();
  }

  /** Fits the camera to the stage rectangle. Call after the overlay changed its layout. */
  layout(): void {
    const r = BuilderScene.stage();
    const cam = this.cameras.main;
    if (!r || r.w < 20 || r.h < 20) return;
    cam.setViewport(r.x, r.y, r.w, r.h);
    cam.setZoom(Math.max(VIEW_SCALE, Math.min(r.h / 170, r.w / 190))); // r is in game pixels (1920x1080 basis)
    cam.centerOn(CX, FEET_Y - 46);
  }

  setLook(look: Look): void {
    this.look = look;
    this.v.setLook(look);
    this.v.reset(this.p.x, this.p.y);
    this.v.color = skinById(look.skin)?.accent ?? this.v.color;
  }

  /** A small jump with a shot-free landing squash: feedback when an item is picked. */
  hop(): void {
    if (!this.p.grounded) return;
    this.p.vy = -620; this.p.grounded = false; this.v.onJump();
  }

  private aimAt(ptr: Phaser.Input.Pointer): void {
    const w = this.cameras.main.getWorldPoint(ptr.x, ptr.y);
    this.target = { x: w.x, y: w.y };
  }

  update(_t: number, ms: number): void {
    const dt = Math.min(0.05, ms / 1000);
    this.t += dt;
    const p = this.p; const v = this.v;
    // Aim: at the pointer when there is one, else a slow look around (always back to the right: toward the panel).
    const tx = this.target ? this.target.x : p.x + 200;
    const ty = this.target ? this.target.y : p.y - 6 + Math.sin(this.t * 0.7) * 60;
    p.aim = Math.atan2(ty - (p.y - 6), tx - p.x);
    if (!p.grounded) {
      p.vy += GRAV * dt; p.y += p.vy * dt;
      if (p.y >= FEET_Y - p.hh) { p.y = FEET_Y - p.hh; v.onLand(p.vy); p.vy = 0; p.grounded = true; }
    } else p.y = FEET_Y - p.hh;
    v.update(p, PREVIEW_MAP, dt);

    const g = this.g;
    g.clear();
    const acc = skinById(this.look.skin)?.accent ?? 0x5cf2ff;
    g.fillStyle(0x2d3040, 1).fillCircle(CX, FEET_Y - 44, 120);
    g.fillStyle(acc, 0.09).fillCircle(CX, FEET_Y - 44, 96);
    g.fillStyle(0x363a50, 1).fillCircle(CX, FEET_Y - 44, 72);
    g.fillStyle(acc, 0.12).fillCircle(CX, FEET_Y - 44, 58);
    g.fillStyle(0x101118, 1).fillRoundedRect(CX - 62, FEET_Y, 124, 26, { tl: 0, tr: 0, bl: 8, br: 8 });
    g.fillStyle(0x3a3e52, 1).fillRect(CX - 62, FEET_Y, 124, 3);
    g.fillStyle(0x000000, 0.28).fillEllipse(CX, FEET_Y + 1, 64, 7);
    v.draw(g, p, this.t);
  }
}
