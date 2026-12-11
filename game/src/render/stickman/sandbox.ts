import Phaser from 'phaser';
import { FighterView } from '../fighter';
import { VIEW_SCALE } from '../view';
import { COLS, DT, ROWS, TILE, WORLD_H, WORLD_W, baseStats } from '../../sim/constants';
import { MAPS, tileSolid } from '../../sim/map';
import { IDLE_INPUT, PlayerInput, World, makeWorld, step } from '../../sim/world';

// Debug sandbox for the stickman rig: open /?rig=1 (dev only). Uses the real sim for movement.
// Keys: A/D run, W or Space jump, S crouch, mouse aim + click shoot, B block,
//   1 hit (front), 2 hit head, 3 hit from behind, K kill P1, L kill P2, R reset,
//   T slow motion (x0.2), Z zoom on P1, G two-hand weapon, H heavy recoil shots.
// Scripted tests: window.__rig = { in: {mx,jump,crouch,fire,aim}, view: [FighterView, FighterView], world }.

const COL = [{ main: 0xff8b2c, dark: 0x5c2a06 }, { main: 0x33a8ff, dark: 0x0b3557 }];

export class RigScene extends Phaser.Scene {
  private world!: World;
  private views!: [FighterView, FighterView];
  private g!: Phaser.GameObjects.Graphics;
  private gm!: Phaser.GameObjects.Graphics;
  private acc = 0;
  private slow = false;
  private zoom = false;
  private heavy = false;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private ctl: Partial<PlayerInput> & { jump?: boolean } = {};
  private jumpPending = false;
  private fpsText!: Phaser.GameObjects.Text;

  constructor() { super('rig'); }

  create(): void {
    this.gm = this.add.graphics();
    this.g = this.add.graphics();
    this.fpsText = this.add.text(8, 6, '', { color: '#9aa0b8', fontSize: '14px' }).setScrollFactor(0).setDepth(10).setOrigin(0).setResolution(2);
    this.reset();
    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('A,D,W,S,SPACE,B,ONE,TWO,THREE,K,L,R,T,Z,G,H') as Record<string, Phaser.Input.Keyboard.Key>;
    const on = (k: string, fn: () => void) => this.keys[k].on('down', fn);
    on('R', () => this.reset());
    on('T', () => { this.slow = !this.slow; });
    on('Z', () => { this.zoom = !this.zoom; });
    on('G', () => { for (const v of this.views) v.twoHand = !v.twoHand; });
    on('H', () => { this.heavy = !this.heavy; });
    on('K', () => this.kill(0));
    on('L', () => this.kill(1));
    on('ONE', () => this.hitP(0, 0));
    on('TWO', () => this.hitP(0, 1));
    on('THREE', () => this.hitP(0, 2));
    on('W', () => { this.jumpPending = true; });
    on('SPACE', () => { this.jumpPending = true; });
    (window as unknown as Record<string, unknown>).__rig = this;
    drawMap(this.gm, this.world);
  }

  // Exposed for scripted screenshots.
  get inp(): Partial<PlayerInput> & { jump?: boolean } { return this.ctl; }
  get fighters(): FighterView[] { return this.views; }
  get sim(): World { return this.world; }
  jump(): void { this.jumpPending = true; }
  setSlow(v: boolean): void { this.slow = v; }
  setZoom(v: boolean): void { this.zoom = v; }
  hitP(p: 0 | 1, part: number): void {
    const pl = this.world.players[p];
    const v = this.views[p];
    const t = [[pl.x, pl.y - 6, 1, -0.1], [pl.x, pl.y - 22, 1, -0.3], [pl.x, pl.y - 6, -1, 0.1]][part];
    v.hit(t[0], t[1], t[2], t[3]);
  }
  kill(p: 0 | 1, vx = 380, vy = -380): void {
    const pl = this.world.players[p];
    pl.alive = false;
    this.views[p].die(pl.vx + vx, pl.vy + vy);
  }
  reset(): void {
    this.world = makeWorld(MAPS[0], [baseStats(), baseStats()]);
    this.world.players[0].x = 360; this.world.players[1].x = 900;
    this.world.players[0].aim = 0; this.world.players[1].aim = Math.PI;
    const mk = (i: 0 | 1) => new FighterView(COL[i].main, COL[i].dark, this.world.players[i].x, this.world.players[i].y);
    this.views = [mk(0), mk(1)];
    this.views.forEach((v, i) => v.reset(this.world.players[i].x, this.world.players[i].y));
  }

  update(_t: number, deltaMs: number): void {
    const real = Math.min(0.05, deltaMs / 1000);
    const scale = this.slow ? 0.2 : 1;
    const kb = this.keys;
    const ptr = this.input.activePointer;
    const cam = this.cameras.main;
    const wp = cam.getWorldPoint(ptr.x, ptr.y);
    const p0 = this.world.players[0];
    const c = this.ctl;
    const inp: PlayerInput = {
      ...IDLE_INPUT,
      mx: c.mx ?? ((kb.D.isDown ? 1 : 0) - (kb.A.isDown ? 1 : 0)),
      jumpHeld: c.jumpHeld ?? (kb.W.isDown || kb.SPACE.isDown),
      jumpPressed: this.jumpPending,
      aim: c.aim ?? Math.atan2(wp.y - p0.y, wp.x - p0.x),
      fire: c.fire ?? ptr.isDown,
      block: c.block ?? kb.B.isDown,
      crouch: c.crouch ?? kb.S.isDown,
    };
    this.acc += real * scale;
    while (this.acc >= DT) {
      this.acc -= DT;
      const ev = step(this.world, [{ ...inp }, { ...IDLE_INPUT, aim: Math.PI }]);
      this.jumpPending = false;
      inp.jumpPressed = false;
      for (const e of ev) {
        const v = this.views[(e as { p?: 0 | 1 }).p ?? 0];
        if (e.t === 'shot') this.views[e.p].onShot(this.heavy ? 420 : e.recoil, e.a);
        else if (e.t === 'jump') v.onJump();
        else if (e.t === 'land') v.onLand(e.speed);
        else if (e.t === 'hit') this.views[e.p].hit(e.x, e.y, e.vx, e.vy);
        else if (e.t === 'death') this.views[e.p].die(e.vx, e.vy);
      }
    }
    // Keep P1 topped up so shooting never runs dry in the sandbox.
    p0.ammo = p0.stats.ammo;
    const dt = real * scale;
    this.views.forEach((v, i) => v.update(this.world.players[i], this.world.map, dt));
    const g = this.g;
    g.clear();
    this.views.forEach((v, i) => v.draw(g, this.world.players[i], 0));
    for (const b of this.world.bullets) { g.fillStyle(0xffffff, 1); g.fillCircle(b.x, b.y, 4); }
    if (this.zoom) { cam.setZoom(3 * VIEW_SCALE); cam.centerOn(p0.x, p0.y - 6); } else { cam.setZoom(VIEW_SCALE); cam.centerOn(WORLD_W / 2, WORLD_H / 2); }
    // Screen-pinned text: undo the camera zoom around the viewport centre so it keeps a fixed size and corner.
    { const z = cam.zoom; this.fpsText.setScale(1 / z).setPosition(cam.width / 2 + (8 - cam.width / 2) / z, cam.height / 2 + (6 - cam.height / 2) / z); }
    const loop = this.game.loop;
    this.fpsText.setText(`rig sandbox  fps ${loop.actualFps.toFixed(0)}  ${this.slow ? 'SLOW ' : ''}${this.heavy ? 'HEAVY ' : ''}${this.views[0].twoHand ? '2H' : ''}`);
  }
}

function drawMap(g: Phaser.GameObjects.Graphics, w: World): void {
  g.clear();
  g.fillStyle(0x2b2e3b, 1);
  g.fillRect(-400, -400, WORLD_W + 800, WORLD_H + 800);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!tileSolid(w.map, c, r) || !w.map.solid[r * COLS + c]) continue;
      g.fillStyle(0x101118, 1);
      g.fillRect(c * TILE - 0.5, r * TILE - 0.5, TILE + 1, TILE + 1);
    }
  }
}
