import Phaser from 'phaser';
import { COLS, PROP, ROWS, TILE } from '../sim/constants';
import { K } from '../sim/map';
import type { Body } from '../sim/props';
import type { World } from '../sim/world';

// View of the moving parts (sim/props.ts): loose crates and barrels, platforms, crushers, saws, spike balls, lasers,
// conveyors and crumbling blocks. Reads World every frame; no state goes back to the sim.

type Img = Phaser.GameObjects.Image;

function makeTextures(scene: Phaser.Scene): void {
  if (scene.textures.exists('p_barrel')) return;
  const g = scene.make.graphics({}, false);
  // Explosive barrel: red drum, dark hoops, a hazard stripe and a white flame mark.
  g.clear();
  g.fillStyle(0x3a0c08, 1).fillRoundedRect(0, 0, 60, 72, 10);
  g.fillStyle(0xd8342a, 1).fillRoundedRect(4, 3, 52, 66, 8);
  g.fillStyle(0xff6a52, 1).fillRect(10, 6, 8, 60);
  g.fillStyle(0x5a120c, 1).fillRect(4, 14, 52, 6).fillRect(4, 52, 52, 6);
  g.fillStyle(0xffd23a, 1).fillRect(4, 28, 52, 16);
  g.fillStyle(0x1c1c1c, 1);
  for (let i = 0; i < 4; i++) g.fillTriangle(4 + i * 14, 44, 14 + i * 14, 28, 20 + i * 14, 28);
  g.fillStyle(0xffffff, 1).fillCircle(30, 36, 7);
  g.fillStyle(0xd8342a, 1).fillTriangle(30, 28, 25, 38, 35, 38);
  g.generateTexture('p_barrel', 60, 72);
  // Saw blade: steel disc with 12 teeth, a darker ring and a hub.
  g.clear();
  const R = 64;
  g.fillStyle(0x50565e, 1);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const b = a + Math.PI / 14;
    g.fillTriangle(R + Math.cos(a) * 46, R + Math.sin(a) * 46, R + Math.cos(b) * 64, R + Math.sin(b) * 64, R + Math.cos(a + Math.PI / 7) * 46, R + Math.sin(a + Math.PI / 7) * 46);
  }
  g.fillStyle(0xcfd6df, 1).fillCircle(R, R, 50);
  g.fillStyle(0xe9eef4, 1).fillCircle(R - 6, R - 6, 36);
  g.fillStyle(0x9aa3ad, 1).fillCircle(R, R, 24);
  g.lineStyle(4, 0x6b737c, 1).strokeCircle(R, R, 34);
  g.fillStyle(0x3a3f46, 1).fillCircle(R, R, 10);
  g.fillStyle(0xffffff, 0.7).fillRect(R - 30, R - 34, 18, 5);
  g.generateTexture('p_saw', R * 2, R * 2);
  // Spike ball: dark iron ball with 10 spikes and a highlight.
  g.clear();
  const S = 64;
  g.fillStyle(0x2a2d33, 1);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    g.fillTriangle(S + Math.cos(a - 0.28) * 36, S + Math.sin(a - 0.28) * 36, S + Math.cos(a) * 63, S + Math.sin(a) * 63, S + Math.cos(a + 0.28) * 36, S + Math.sin(a + 0.28) * 36);
  }
  g.fillStyle(0x3e434b, 1).fillCircle(S, S, 40);
  g.fillStyle(0x5a616b, 1).fillCircle(S - 10, S - 10, 22);
  g.fillStyle(0xffffff, 0.35).fillCircle(S - 16, S - 16, 8);
  g.generateTexture('p_ball', S * 2, S * 2);
  // Long crate (plank box), 2 tiles wide.
  g.clear();
  g.fillStyle(0x4a2c12, 1).fillRoundedRect(0, 0, 160, 80, 8);
  g.fillStyle(0xd59a55, 1).fillRoundedRect(4, 4, 152, 72, 5);
  g.fillStyle(0xa86c34, 1).fillRect(4, 4, 152, 10).fillRect(4, 66, 152, 10).fillRect(4, 4, 10, 72).fillRect(146, 4, 10, 72).fillRect(75, 4, 10, 72);
  g.lineStyle(8, 0xa86c34, 1).lineBetween(16, 18, 73, 62).lineBetween(87, 62, 144, 18);
  g.fillStyle(0xe8b878, 1).fillRect(6, 6, 148, 3);
  g.generateTexture('p_long', 160, 80);
  // Crumbling block: sandstone with cracks.
  g.clear();
  g.fillStyle(0x5c3d22, 1).fillRoundedRect(0, 0, 80, 80, 6);
  g.fillStyle(0xc9a26a, 1).fillRoundedRect(4, 4, 72, 72, 4);
  g.fillStyle(0xe3c18c, 1).fillRect(6, 6, 68, 6);
  g.lineStyle(4, 0x7a5430, 1).lineBetween(20, 12, 34, 38).lineBetween(34, 38, 24, 70).lineBetween(34, 38, 60, 46).lineBetween(60, 46, 70, 30);
  g.fillStyle(0x7a5430, 1).fillCircle(56, 64, 4).fillCircle(16, 54, 3);
  g.generateTexture('p_crumble', 80, 80);
  // The split opens to the bottom edge during the shake. The warning also reads on a still frame.
  g.fillStyle(0xfc5821, 0.62).fillRoundedRect(4, 4, 72, 72, 4);
  g.fillStyle(0xffed9e, 1).fillRect(6, 5, 68, 7);
  g.lineStyle(10, 0x57211a, 1).lineBetween(20, 8, 34, 38).lineBetween(34, 38, 24, 77)
    .lineBetween(34, 38, 60, 46).lineBetween(60, 46, 75, 25);
  g.lineStyle(4, 0xfff3c9, 1).lineBetween(20, 8, 34, 38).lineBetween(34, 38, 24, 77);
  g.generateTexture('p_crumble_warn', 80, 80);
  g.destroy();
}

interface BodyView { img: Img | Phaser.GameObjects.Graphics; b: Body; rot: number; lit: number }

export class PropView {
  private layer: Phaser.GameObjects.Container;
  private gBack: Phaser.GameObjects.Graphics; // chains, belts, emitters
  private gBeam: Phaser.GameObjects.Graphics; // additive laser beams and warning lines
  private bodies = new Map<number, BodyView>();
  private saws: Img[] = [];
  private balls: Img[] = [];
  private crumbles = new Map<number, Img>();
  private t = 0;
  private world: World | null = null;
  /** Per frame for every firing beam (start, end, direction, dt): the scene hooks fx sparks and lights here. */
  onBeam: ((sx: number, sy: number, ex: number, ey: number, dx: number, dy: number, dt: number) => void) | null = null;

  constructor(private scene: Phaser.Scene, parent: Phaser.GameObjects.Container) {
    makeTextures(scene);
    this.layer = scene.add.container(0, 0);
    this.gBack = scene.add.graphics();
    this.gBeam = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    parent.add([this.gBack, this.layer, this.gBeam]);
  }

  /** Rebuilds the views for a new fight. */
  reset(w: World): void {
    this.world = w;
    this.layer.removeAll(true);
    this.bodies.clear();
    // Dotted lift paths sit behind the riders. A solid line would look like a platform or a beam.
    for (const b of w.props.bodies) {
      if (b.kind !== 'platform' || !b.path) continue;
      const rail = this.add(this.scene.add.graphics());
      const dx = b.path.dx * TILE, dy = b.path.dy * TILE;
      const n = Math.max(1, Math.round(Math.hypot(dx, dy) / 18));
      for (let i = 0; i <= n; i++) {
        const x = b.ox + dx * i / n, y = b.oy + dy * i / n;
        if (i === 0 || i === n) rail.lineStyle(2, 0xffbc54, 0.8).strokeCircle(x, y, 6);
        rail.fillStyle(0xffd28d, 0.7).fillCircle(x, y, 2);
      }
    }
    this.saws = w.props.saws.map((s) => this.add(this.scene.add.image(s.x, s.y, 'p_saw').setDisplaySize(s.r * 2.15, s.r * 2.15)));
    this.balls = w.props.balls.map((b) => this.add(this.scene.add.image(b.x, b.y, 'p_ball').setDisplaySize(b.r * 2.2, b.r * 2.2)));
    this.crumbles.clear();
    for (const i of w.props.crumbleCells) {
      const c = i % COLS;
      const r = (i - c) / COLS;
      this.crumbles.set(i, this.add(this.scene.add.image((c + 0.5) * TILE, (r + 0.5) * TILE, 'p_crumble').setDisplaySize(TILE, TILE)));
    }
    this.sync(w, 0);
  }

  private add<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.layer.add(o);
    return o;
  }

  private viewOf(b: Body): BodyView {
    let v = this.bodies.get(b.id);
    if (v) return v;
    const s = this.scene;
    let img: Img | Phaser.GameObjects.Graphics;
    if (b.kind === 'crate' || b.kind === 'big') img = s.add.image(0, 0, 'm_crate').setDisplaySize(b.hw * 2 + 1, b.hh * 2 + 1);
    else if (b.kind === 'long') img = s.add.image(0, 0, 'p_long').setDisplaySize(b.hw * 2 + 1, b.hh * 2 + 1);
    else if (b.kind === 'debris') img = s.add.image(0, 0, 'p_crumble').setDisplaySize(TILE, TILE);
    else if (b.kind === 'barrel') img = s.add.image(0, 0, 'p_barrel').setDisplaySize(b.hw * 2 + 2, b.hh * 2 + 2);
    else img = this.drawKinematic(b);
    this.layer.add(img);
    v = { img, b, rot: 0, lit: 0 };
    this.bodies.set(b.id, v);
    return v;
  }

  /** Platform: steel plate with rivets and an amber edge light; crusher: dark steel block with hazard stripes and teeth. */
  private drawKinematic(b: Body): Phaser.GameObjects.Graphics {
    const g = this.scene.add.graphics();
    const w = b.hw * 2;
    const h = b.hh * 2;
    const x = -b.hw;
    const y = -b.hh;
    if (b.kind === 'platform') {
      g.fillStyle(0x1f2430, 1).fillRoundedRect(x, y, w, h, 5);
      g.fillStyle(0x56657d, 1).fillRoundedRect(x + 2, y + 2, w - 4, h - 4, 4);
      g.fillStyle(0x8da0bd, 1).fillRect(x + 4, y + 3, w - 8, 3);
      g.fillStyle(0xffb838, 1).fillRect(x + 4, y + h - 5, w - 8, 2);
      g.fillStyle(0x1f2430, 1);
      for (let i = 12; i < w - 6; i += 28) g.fillCircle(x + i, y + h / 2, 2);
    } else {
      g.fillStyle(0x15171c, 1).fillRect(x, y, w, h);
      g.fillStyle(0x3b414c, 1).fillRect(x + 3, y + 3, w - 6, h - 6);
      g.fillStyle(0x59616e, 1).fillRect(x + 3, y + 3, w - 6, 5);
      // Hazard stripes across the middle.
      const sy = y + h / 2 - 9;
      g.fillStyle(0xffc21a, 1).fillRect(x + 3, sy, w - 6, 18);
      g.fillStyle(0x15171c, 1);
      for (let i = -18; i < w; i += 22) g.fillTriangle(x + 3 + Math.max(0, i), sy + 18, x + 3 + Math.min(w - 6, i + 12), sy, x + 3 + Math.min(w - 6, i + 22), sy);
      // Teeth on both vertical faces (a crusher moves up and down) and on the sides.
      g.fillStyle(0xc9ced6, 1);
      for (let i = 4; i < w - 8; i += 14) {
        g.fillTriangle(x + i, y + h, x + i + 12, y + h, x + i + 6, y + h + 10);
        g.fillTriangle(x + i, y, x + i + 12, y, x + i + 6, y - 10);
      }
    }
    return g;
  }

  sync(w: World, dt: number): void {
    if (w !== this.world) this.reset(w);
    this.t += dt;
    const seen = new Set<number>();
    for (const b of w.props.bodies) {
      if (!b.alive) continue;
      seen.add(b.id);
      const v = this.viewOf(b);
      // Visual spin: loose crates tumble while they fly and square up when they land.
      if (b.dyn && b.kind !== 'barrel') {
        if (!b.grounded) v.rot += (b.vx / Math.max(20, b.hw * 2.2)) * dt * 0.6;
        else v.rot += (Math.round(v.rot / (Math.PI / 2)) * (Math.PI / 2) - v.rot) * Math.min(1, dt * 18);
      } else if (b.kind === 'barrel') v.rot = Math.max(-0.4, Math.min(0.4, b.vx / 900));
      let sx = 0;
      let sy = 0;
      if (b.kind === 'barrel' && b.fuse >= 0) {
        // Lit fuse: white flash faster as it burns down, a small shake.
        const k = 1 - b.fuse / PROP.fuse;
        const on = Math.sin(this.t * (20 + 60 * k)) > 0;
        const im = v.img as Img;
        im.setTint(on ? 0xffffff : 0xffb0a0);
        im.tintMode = on ? Phaser.TintModes.FILL : Phaser.TintModes.MULTIPLY;
        sx = Math.sin(this.t * 97) * 2.5 * k;
        sy = Math.cos(this.t * 83) * 2 * k;
      }
      v.img.setPosition(b.x + sx, b.y + sy);
      v.img.setRotation(v.rot);
    }
    for (const [id, v] of this.bodies) {
      if (seen.has(id)) continue;
      v.img.destroy();
      this.bodies.delete(id);
    }
    // Saws spin; balls hang on chains.
    w.props.saws.forEach((s, i) => this.saws[i]?.setPosition(s.x, s.y).setRotation(this.t * 14));
    const g = this.gBack;
    g.clear();
    w.props.balls.forEach((b, i) => {
      g.lineStyle(4, 0x2a2d33, 1).lineBetween(b.ax, b.ay, b.x, b.y);
      g.lineStyle(2, 0x6b717c, 1).lineBetween(b.ax, b.ay, b.x, b.y);
      g.fillStyle(0x2a2d33, 1).fillCircle(b.ax, b.ay, 7);
      g.fillStyle(0x8a919c, 1).fillCircle(b.ax, b.ay, 3);
      this.balls[i]?.setPosition(b.x, b.y).setRotation(Math.atan2(b.x - b.ax, b.y - b.ay) * -1);
    });
    // Spiked slabs: linked chain above a red-edged iron bob. Art measurements: not in sources: chosen.
    for (const s of w.props.slabs) {
      const { ax, ay, x, y } = s;
      const hw = PROP.slabHalfW, hh = PROP.slabHalfH;
      const len = Math.hypot(x - ax, y - ay);
      const dx = (x - ax) / len, dy = (y - ay) / len;
      const bw = hw - 7, bh = hh - 9;
      const pinX = x - dx * (bh / dy); // attachment on the top face, not inside the bob
      const pinY = y - bh;
      g.lineStyle(4, 0x262331, 1).lineBetween(ax, ay, pinX, pinY);
      g.lineStyle(2, 0x8b7b94, 0.85).lineBetween(ax, ay, pinX, pinY);
      for (let i = 12; i + 6 < len - bh / dy; i += 15) {
        const lx = ax + i * dx, ly = ay + i * dy;
        const w = i % 2 ? 4 : 2.5;
        g.lineStyle(2, 0xa492a8, 0.9);
        g.beginPath().moveTo(lx - 5 * dx + w * dy, ly - 5 * dy - w * dx)
          .lineTo(lx + 5 * dx + w * dy, ly + 5 * dy - w * dx)
          .lineTo(lx + 5 * dx - w * dy, ly + 5 * dy + w * dx)
          .lineTo(lx - 5 * dx - w * dy, ly - 5 * dy + w * dx).closePath().strokePath();
      }
      g.fillStyle(0x392a41, 1).fillCircle(ax, ay, 12);
      g.fillStyle(0xb7a5ba, 1).fillCircle(ax, ay, 4);
      g.fillStyle(0x241724, 1).fillRect(x - bw, y - bh, bw * 2, bh * 2);
      g.fillStyle(0xf28886, 1).fillRect(x - bw, y - bh, bw * 2, 2);
      g.fillStyle(0xcc515e, 1);
      for (const side of [-1, 1]) {
        for (let j = -4; j <= 4; j++) {
          const px = x + j * 11;
          g.fillTriangle(px - 5, y + side * bh, px + 5, y + side * bh, px, y + side * hh);
        }
        g.fillTriangle(x + side * bw, y - 8, x + side * bw, y + 8, x + side * hw, y);
      }
      g.fillStyle(0x9b7183, 1).fillCircle(x - bw + 7, y, 2).fillCircle(x + bw - 7, y, 2);
    }
    // Sweepers: sharp white edges and bright end caps define the rotating silhouette.
    for (const b of w.props.bars) {
      const { x, y, hw, angle } = b;
      const dx = Math.cos(angle), dy = Math.sin(angle), h = PROP.barHalf;
      const ax = x - hw * dx, ay = y - hw * dy, bx = x + hw * dx, by = y + hw * dy;
      g.lineStyle(1, 0xfbc68b, 0.18).strokeCircle(x, y, Math.hypot(hw, h));
      g.fillStyle(0x16141c, 1);
      g.beginPath().moveTo(ax - h * dy, ay + h * dx).lineTo(bx - h * dy, by + h * dx)
        .lineTo(bx + h * dy, by - h * dx).lineTo(ax + h * dy, ay - h * dx).closePath().fillPath();
      g.lineStyle(2, 0xffe4c1, 0.85).lineBetween(ax - h * dy, ay + h * dx, bx - h * dy, by + h * dx)
        .lineBetween(ax + h * dy, ay - h * dx, bx + h * dy, by - h * dx);
      g.lineStyle(4, 0xffc06d, 1).lineBetween(ax - h * dy, ay + h * dx, ax + h * dy, ay - h * dx)
        .lineBetween(bx - h * dy, by + h * dx, bx + h * dy, by - h * dx);
      g.fillStyle(0x503538, 1).fillCircle(x, y, 8);
      g.fillStyle(0xfff2d2, 1).fillCircle(x, y, 4);
    }
    // Saw rails: a thin track along a path.
    for (const s of w.props.saws) {
      const d = s.def;
      const ox = (d.c + 0.5) * TILE;
      const oy = (d.r + 0.5) * TILE;
      if (d.path) {
        g.lineStyle(6, 0x15171c, 0.8).lineBetween(ox, oy, ox + d.path.dx * TILE, oy + d.path.dy * TILE);
        g.fillStyle(0x15171c, 0.9).fillCircle(ox, oy, 5).fillCircle(ox + d.path.dx * TILE, oy + d.path.dy * TILE, 5);
      } else if (d.orbit) {
        g.lineStyle(3, 0x15171c, 0.45).strokeCircle(ox, oy, d.orbit.rad * TILE);
        g.lineStyle(5, 0x2a2d33, 1).lineBetween(ox, oy, s.x, s.y);
        g.fillStyle(0x2a2d33, 1).fillCircle(ox, oy, 8);
      }
    }
    // Conveyors: dark belt with moving chevrons (direction readable at a glance).
    const m = w.map;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const k = m.kind[r * COLS + c];
        if (k !== K.BELT_L && k !== K.BELT_R) continue;
        const x = c * TILE;
        const y = r * TILE;
        g.fillStyle(0x15171c, 1).fillRect(x - 0.5, y, TILE + 1, TILE);
        g.fillStyle(0x30353f, 1).fillRect(x - 0.5, y + 3, TILE + 1, 12);
        g.fillStyle(0x4a515d, 1).fillRect(x - 0.5, y + 22, TILE + 1, 14);
        g.fillStyle(0x0e0f12, 1).fillCircle(x + 10, y + 29, 5).fillCircle(x + 30, y + 29, 5);
        const dir = k === K.BELT_R ? 1 : -1;
        const off = ((this.t * PROP.belt * dir) % 20 + 20) % 20;
        g.fillStyle(0xffc21a, 0.95);
        for (let i = -1; i < 2; i++) {
          const cx = x + off + i * 20 + 10;
          if (cx < x + 3 || cx > x + TILE - 3) continue;
          g.fillTriangle(cx - 4 * dir, y + 5, cx + 3 * dir, y + 9, cx - 4 * dir, y + 13);
        }
      }
    }
    // Crumbling blocks: warn and shake before the fall, then hide until the collision cell returns.
    for (const [i, img] of this.crumbles) {
      const st = w.props.crumble[i];
      const c = i % COLS;
      const r = (i - c) / COLS;
      const solid = m.solid[i] === 1;
      img.setVisible(solid);
      if (!solid) continue;
      const k = st > 0 ? 1 - st / PROP.crumbleShake : 0;
      img.setPosition((c + 0.5) * TILE + (st > 0 ? Math.sin(this.t * 70) * (1 + 2.5 * k) : 0), (r + 0.5) * TILE + (st > 0 ? k * 2 : 0));
      const key = st > 0 ? 'p_crumble_warn' : 'p_crumble';
      if (img.texture.key !== key) img.setTexture(key);
    }
    // Lasers (Stick Fight s04/s06/s07): dark emitter head with a bulb. Warning: thin flickering red line along the traced
    // path + the emitter charging up. Firing: pale yellow-white core inside a soft orange additive glow (stacked bands),
    // a slight width pulse, white flares at the emitter and where the sim stops the beam (l.ex, l.ey), arc strands.
    const gb = this.gBeam;
    gb.clear();
    const rnd = Math.random;
    for (const l of w.props.lasers) {
      const horiz = l.dx !== 0;
      const d = l.def;
      const local = (((w.time + (d.offset ?? 0)) % d.period) + d.period) % d.period;
      const onAt = d.period - d.on;
      g.fillStyle(0x15171c, 1).fillRoundedRect(l.x - 15, l.y - 15, 30, 30, 5);
      g.fillStyle(0x3b414c, 1).fillRoundedRect(l.x - 12, l.y - 12, 24, 24, 4);
      const lamp = l.state === 2 ? 0xffc060 : l.state === 1 ? (Math.sin(this.t * 40) > 0 ? 0xff5a5a : 0x5a1a1a) : 0x3a1414;
      g.fillStyle(lamp, 1).fillCircle(l.sx - l.dx * 4, l.sy - l.dy * 4, 6);
      if (l.state === 1) {
        const k = Math.max(0, Math.min(1, (local - (onAt - PROP.laserWarn)) / PROP.laserWarn));
        // Emitter charge: a red glow that swells and three motes spiralling in.
        gb.fillStyle(0xff2a1a, 0.12 + 0.3 * k).fillCircle(l.sx, l.sy, 8 + 18 * k);
        gb.fillStyle(0xff6a40, 0.25 + 0.5 * k).fillCircle(l.sx, l.sy, 3 + 6 * k);
        gb.fillStyle(0xffd0b0, k * k).fillCircle(l.sx, l.sy, 2 + 3 * k);
        for (let i = 0; i < 3; i++) {
          const a = this.t * 7 + i * 2.094;
          const rr = 26 * (1 - ((this.t * (2 + 3 * k) + i / 3) % 1));
          gb.fillStyle(0xff7050, 0.4 + 0.5 * k).fillCircle(l.sx + Math.cos(a) * rr, l.sy + Math.sin(a) * rr, 1.8);
        }
        // Thin flickering line: random drop-outs early, steadier and brighter as the shot nears.
        if (rnd() > 0.22 * (1 - k)) {
          const a = (0.25 + 0.5 * k) * (0.55 + 0.45 * rnd());
          const last = onAt - local < 0.12;
          gb.lineStyle(last ? 7 : 5, 0xff1a20, a * 0.22).lineBetween(l.sx, l.sy, l.ex, l.ey);
          gb.lineStyle(last ? 2.5 : 1.5, 0xff3a3a, a).lineBetween(l.sx, l.sy, l.ex, l.ey);
          gb.fillStyle(0xff3a3a, a * 0.8).fillCircle(l.ex, l.ey, 2.5 + 2 * k);
        }
      } else if (l.state === 2) {
        const onT = local - onAt;
        const ramp = Math.max(0.05, Math.min(1, onT / 0.06, (d.period - local) / 0.08));
        const pulse = ramp * (1 + 0.09 * Math.sin(this.t * 34) + 0.04 * Math.sin(this.t * 97));
        const half = PROP.laserHalf;
        const len = horiz ? Math.abs(l.ex - l.sx) : Math.abs(l.ey - l.sy);
        const x0 = Math.min(l.sx, l.ex);
        const y0 = Math.min(l.sy, l.ey);
        const band = (wd: number, col: number, a: number): void => {
          gb.fillStyle(col, a);
          if (horiz) gb.fillRect(x0, l.sy - wd / 2, len, wd);
          else gb.fillRect(l.sx - wd / 2, y0, wd, len);
        };
        // Soft orange falloff (wide and faint -> narrow and stronger), then the pale yellow core and a thin hot centre.
        band(half * 7.5 * pulse, 0xff6a14, 0.045);
        band(half * 6 * pulse, 0xff7018, 0.055);
        band(half * 4.8 * pulse, 0xff7a1e, 0.07);
        band(half * 3.8 * pulse, 0xff8a2a, 0.09);
        band(half * 3 * pulse, 0xff9a36, 0.12);
        band(half * 2.3 * pulse, 0xffa844, 0.18);
        band(half * 1.6 * pulse, 0xffe27a, 0.8);
        band(half * 0.55 * pulse, 0xfff6d0, 0.8);
        // Arc strands: thin yellow zig-zags crawling along the beam (redrawn at random each frame, so they flicker).
        for (let s = 0; s < 2; s++) {
          if (rnd() < 0.4 || len < 40) continue;
          const at = rnd() * (len - 30);
          const sl = 24 + rnd() * 30;
          gb.lineStyle(1.5, 0xffd860, 0.75);
          gb.beginPath();
          for (let q = 0; q <= 4; q++) {
            const u = at + (sl * q) / 4;
            const o = (rnd() - 0.5) * half * 4.5;
            const px = horiz ? x0 + u : l.sx + o;
            const py = horiz ? l.sy + o : y0 + u;
            if (q === 0) gb.moveTo(px, py); else gb.lineTo(px, py);
          }
          gb.strokePath();
        }
        // Flares: white dome flattened on the hit surface + orange halo; a smaller one at the emitter mouth.
        const j = 0.5 + 0.5 * Math.sin(this.t * 61) * (0.6 + 0.4 * rnd());
        gb.fillStyle(0xff7a20, 0.06 * ramp).fillCircle(l.ex, l.ey, 44 + j * 8);
        gb.fillStyle(0xff8a2a, 0.1 * ramp).fillCircle(l.ex, l.ey, 32 + j * 7);
        gb.fillStyle(0xffa040, 0.18 * ramp).fillCircle(l.ex, l.ey, 21 + j * 5);
        gb.fillStyle(0xffffff, 0.85 * ramp);
        if (horiz) gb.fillEllipse(l.ex, l.ey, 14 + j * 4, 30 + j * 8);
        else gb.fillEllipse(l.ex, l.ey, 30 + j * 8, 14 + j * 4);
        gb.fillStyle(0xffffff, ramp).fillCircle(l.ex, l.ey, 6 + j * 3);
        gb.fillStyle(0xffa040, 0.3 * ramp).fillCircle(l.sx, l.sy, 16 + j * 4);
        gb.fillStyle(0xfff4d0, 0.9 * ramp).fillCircle(l.sx, l.sy, 6 + j * 2);
        if (this.onBeam) this.onBeam(l.sx, l.sy, l.ex, l.ey, l.dx, l.dy, dt);
      }
    }
  }
}

