import Phaser from 'phaser';
import { FighterView } from '../render/fighter';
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

  init(data: { look: Look }): void { this.look = data.look; this.t = 0; this.target = null; }

  create(): void {
    this.g = this.add.graphics();
    this.p = previewPlayer();
    const sk = skinById(this.look.skin) ?? null;
    this.v = new FighterView(sk?.accent ?? 0xffffff, sk?.dark ?? 0x888888, this.p.x, this.p.y, sk);
    this.v.showHud = false;
    this.v.setLook(this.look);
    this.v.reset(this.p.x, this.p.y);
    this.cameras.main.setBackgroundColor(0x171433);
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
    cam.setZoom(Math.min(r.h / 144, r.w / 164));
    cam.centerOn(CX, FEET_Y - 40);
  }

  setLook(look: Look): void {
    this.look = look;
    this.v.setLook(look);
    this.v.reset(this.p.x, this.p.y);
    const skin = skinById(look.skin);
    this.v.color = skin?.accent ?? this.v.color;
    this.v.dark = skin?.dark ?? this.v.dark;
  }

  /** Preview only. No weapon or inventory state is ever passed into the match. */
  showFinish(enabled: boolean): void {
    this.p.weapon = enabled ? 'rocket' : null;
  }

  /** A small jump with a shot-free landing squash: feedback when an item is picked. */
  hop(): void {
    if (!this.p.grounded || document.documentElement.classList.contains('bf-calm')) return;
    this.p.vy = -320; this.p.grounded = false; this.v.onJump();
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
    // Printed sunburst on the preview stage, tinted from the actual player's skin.
    const cy = FEET_Y - 38;
    const time = document.documentElement.classList.contains('bf-calm') ? 0 : this.t;
    g.fillStyle(0x262053).fillCircle(CX, cy, 65);
    g.fillStyle(acc, .1).fillCircle(CX, cy, 59);
    for (let i = 0; i < 14; i++) {
      const a = i * Math.PI / 7 + time * .055;
      g.fillStyle(acc, .085).fillTriangle(CX, cy, CX + 60 * Math.cos(a), cy + 60 * Math.sin(a),
        CX + 60 * Math.cos(a + .21), cy + 60 * Math.sin(a + .21));
    }
    g.lineStyle(.7, acc, .38).strokeCircle(CX,cy,62);
    g.lineStyle(.45, 0xffffff, .22).strokeCircle(CX,cy,67);
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 4 * i - .18;
      const r = 56 + 4 * Math.sin(time * 1.4 + i * 8);
      const x = CX + r * Math.cos(a), y = cy + r * Math.sin(a);
      const k = 1.2 + .45 * Math.cos(time * 2.6 + i * 3);
      g.fillStyle(i % 2 ? acc : 0xffe875, .9);
      g.fillTriangle(x - k, y, x, y - k * 2.3, x + k, y);
      g.fillTriangle(x - k, y, x, y + k * 2.3, x + k, y);
    }
    g.fillStyle(0x0d0b24).fillRoundedRect(CX - 47, FEET_Y, 94, 13, 4);
    g.fillStyle(0x3e336e).fillRoundedRect(CX - 45, FEET_Y + 1, 90, 9, 3);
    g.fillStyle(acc).fillRoundedRect(CX - 47, FEET_Y, 94, 3, 1.5);
    for (let i = 0; i < 5; i++) g.fillStyle(acc, .65).fillRect(CX - 11 + i * 5, FEET_Y + 6, 2, 1.5);
    const shadow = Math.max(0, 1 - (FEET_Y - p.hh - p.y) / 36);
    g.fillStyle(0x080721, .62 * shadow).fillEllipse(CX, FEET_Y + 1, 50 * shadow, 5);
    v.draw(g, p, this.t);
  }
}
