import Phaser from 'phaser';
import { FighterView } from '../fighter';
import { VIEW_SCALE } from '../view';
import { COLS, ROWS, TILE, WORLD_W, baseStats } from '../../sim/constants';
import { MapData, parseMap, tileSolid } from '../../sim/map';
import { Player, makeWorld } from '../../sim/world';
import { SKINS } from './skins';

// Skin gallery: open /?gallery=1. All alien skins on the real rig, standing on two floors.
// Mouse: everyone aims at the pointer; click: shoot (recoil). Keys: W walk on/off, J jump, C crouch,
// H hit, K kill (ragdoll), R reset, Z zoom in/out, F close-up on 3 skins, S stickman for comparison.
// Scripted: window.__gallery (views, players, jump(), kill(), hit(), setWalk(b), setCrouch(b)).

const PER_ROW = 6;
const FLOORS = [9, 14]; // tile rows of the two floors
const GRAV = 2600;

const rows: string[] = [];
for (let r = 0; r < ROWS; r++) {
  if (FLOORS.includes(r) || r >= 15) rows.push('##' + '#'.repeat(COLS - 4) + '##');
  else if (r === 13) rows.push('.'.repeat(4) + 'A' + '.'.repeat(COLS - 10) + 'B' + '....');
  else rows.push('.'.repeat(COLS));
}
const MAP: MapData = parseMap('Gallery', rows);

export class GalleryScene extends Phaser.Scene {
  views: FighterView[] = [];
  players: Player[] = [];
  private home: number[] = [];
  private dir: number[] = [];
  private g!: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];
  private help!: Phaser.GameObjects.Text;
  private walk = false;
  private crouch = false;
  private zoom = true;
  private stick = false;
  /** Close-up on three skins starting at this index (-1: whole gallery). Key F cycles. */
  close = -1;

  constructor() { super('gallery'); }

  create(): void {
    const gm = this.add.graphics();
    gm.fillStyle(0x2b2e3b, 1).fillRect(-400, -400, WORLD_W + 800, 2000);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (!tileSolid(MAP, c, r)) continue;
      gm.fillStyle(0x101118, 1).fillRect(c * TILE - 0.5, r * TILE - 0.5, TILE + 1, TILE + 1);
    }
    this.g = this.add.graphics();
    this.help = this.add.text(8, 6, 'skin gallery · mouse aim · click shoot · W walk · J jump · C crouch · H hit · K kill · R reset · S stick · Z zoom · F close-up', { color: '#9aa0b8', fontSize: '13px' }).setScrollFactor(0).setDepth(10).setOrigin(0).setResolution(2);
    this.reset();
    const kb = this.input.keyboard!;
    kb.on('keydown-W', () => this.setWalk(!this.walk));
    kb.on('keydown-J', () => this.jump());
    kb.on('keydown-C', () => this.setCrouch(!this.crouch));
    kb.on('keydown-H', () => this.hit());
    kb.on('keydown-K', () => this.kill());
    kb.on('keydown-R', () => this.reset());
    kb.on('keydown-Z', () => { this.zoom = !this.zoom; });
    kb.on('keydown-F', () => { this.close = this.close + 3 >= SKINS.length ? -1 : this.close + 3; });
    kb.on('keydown-S', () => { this.stick = !this.stick; this.views.forEach((v, i) => v.setSkin(this.stick ? null : SKINS[i])); });
    this.input.on('pointerdown', () => this.views.forEach((v, i) => v.onShot(160, this.players[i].aim)));
    (window as unknown as Record<string, unknown>).__gallery = this;
  }

  reset(): void {
    const base = makeWorld(MAP, [baseStats(), baseStats()]).players[0];
    this.labels.forEach((l) => l.destroy());
    this.views = []; this.players = []; this.home = []; this.dir = []; this.labels = [];
    SKINS.forEach((s, i) => {
      const row = Math.floor(i / PER_ROW);
      const x = WORLD_W / 2 + ((i % PER_ROW) - (PER_ROW - 1) / 2) * 125;
      const y = FLOORS[row] * TILE - base.hh;
      const p: Player = { ...base, stats: { ...base.stats }, id: 0, x, y, vx: 0, vy: 0, grounded: true, alive: true, aim: 0, ammo: base.stats.ammo };
      const v = new FighterView(s.accent, s.dark, x, y, this.stick ? null : s);
      v.reset(x, y);
      this.players.push(p); this.views.push(v); this.home.push(x); this.dir.push(i % 2 ? -1 : 1);
      this.labels.push(this.add.text(x, FLOORS[row] * TILE + 6, `${s.name}${s.src === 'kenney' ? ' ·K' : ''}`, { color: s.css, fontSize: '12px', fontStyle: 'bold' }).setOrigin(0.5, 0).setResolution(4));
    });
  }

  setWalk(b: boolean): void { this.walk = b; }
  setCrouch(b: boolean): void { this.crouch = b; }
  jump(): void {
    this.players.forEach((p, i) => { if (p.grounded && p.alive) { p.vy = -880; p.grounded = false; this.views[i].onJump(); } });
  }
  hit(): void {
    this.players.forEach((p, i) => this.views[i].hit(p.x, p.y - 20, i % 2 ? -1 : 1, -0.2));
  }
  kill(): void {
    this.players.forEach((p, i) => { p.alive = false; this.views[i].die((i % 2 ? -1 : 1) * 380, -420); });
  }

  update(_t: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    const cam = this.cameras.main;
    const ptr = this.input.activePointer;
    const wp = cam.getWorldPoint(ptr.x, ptr.y);
    this.players.forEach((p, i) => {
      const v = this.views[i];
      if (p.alive) {
        const floorY = FLOORS[Math.floor(i / PER_ROW)] * TILE;
        p.crouching = this.crouch && p.grounded;
        p.hh = p.crouching ? 18 : 32;
        p.vx = this.walk && !p.crouching ? 220 * this.dir[i] : 0;
        p.x += p.vx * dt;
        if (Math.abs(p.x - this.home[i]) > 45) this.dir[i] = Math.sign(this.home[i] - p.x);
        if (!p.grounded) {
          p.vy += GRAV * dt;
          p.y += p.vy * dt;
          if (p.y + p.hh >= floorY) { p.y = floorY - p.hh; v.onLand(p.vy); p.vy = 0; p.grounded = true; }
        } else p.y = floorY - p.hh;
        p.aim = Math.atan2(wp.y - (p.y - 6), wp.x - p.x);
      }
      v.update(p, MAP, dt);
    });
    const g = this.g;
    g.clear();
    this.views.forEach((v, i) => v.draw(g, this.players[i], 0));
    if (this.close >= 0) {
      const a = this.players[this.close]; const b = this.players[Math.min(SKINS.length - 1, this.close + 2)];
      cam.setZoom(3.4 * VIEW_SCALE); cam.centerOn((this.home[this.close] + this.home[Math.min(SKINS.length - 1, this.close + 2)]) / 2, (a.y + b.y) / 2 - 8);
    } else if (this.zoom) { cam.setZoom(1.6 * VIEW_SCALE); cam.centerOn(WORLD_W / 2, 445); } else { cam.setZoom(VIEW_SCALE); cam.centerOn(WORLD_W / 2, 360); }
    // Screen-pinned text: undo the camera zoom around the viewport centre so it keeps a fixed size and corner.
    { const z = cam.zoom; this.help.setScale(1 / z).setPosition(cam.width / 2 + (8 - cam.width / 2) / z, cam.height / 2 + (6 - cam.height / 2) / z); }
  }
}