import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../sim/constants';
import { FieldSet, Gate, fieldsOf, wellAt, windAt } from '../sim/fields';
import type { World } from '../sim/world';

// View of the field mechanics (sim/fields.ts): teleporter gates, black holes, wind gusts.
// Redraws two Graphics objects every frame from World (normal blend for dark parts, additive for glow).
// No state goes back to the sim.

const PAIR_COL = [0xff9a3c, 0x46b8ff, 0x9dff6a, 0xff5ad0];
const WELL_COL = 0xb07cff;
const TAU = Math.PI * 2;

interface Flash { x: number; y: number; c: number; t: number }

/** Cheap hash 0..1 for decoration (render only). */
function h1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export class FieldView {
  private gN: Phaser.GameObjects.Graphics;
  private gA: Phaser.GameObjects.Graphics;
  private gTop: Phaser.GameObjects.Graphics;
  private flashes: Flash[] = [];
  private labels: Phaser.GameObjects.Text[] = [];
  private mapName = '';
  private labelT = 0;
  private t = 0;
  private windChip: Phaser.GameObjects.Text;

  constructor(private scene: Phaser.Scene, layer: Phaser.GameObjects.Container, top: Phaser.GameObjects.Container) {
    this.gN = scene.add.graphics();
    this.gA = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    this.gTop = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    layer.add([this.gN, this.gA]);
    top.add(this.gTop);
    // y 104: below the HUD world chip (DOM, top centre) even in wide windows, where the canvas fit crops the top.
    this.windChip = scene.add.text(WORLD_W / 2, 104, '', {
      fontFamily: 'Inter, system-ui, sans-serif', fontSize: '15px', fontStyle: 'bold', color: '#dff4ff',
    }).setOrigin(0.5, 0).setAlpha(0);
    top.add(this.windChip);
  }

  /** A fighter, bullet or gun went through a gate (or a black hole ate a bullet): ring on both ends. */
  gate(x: number, y: number, x2: number, y2: number, who: number): void {
    const c = who === -3 ? WELL_COL : who >= 0 ? 0xffffff : 0xffe2a0;
    this.flashes.push({ x, y, c, t: 0 }, { x: x2, y: y2, c, t: 0 });
    if (this.flashes.length > 24) this.flashes.splice(0, this.flashes.length - 24);
  }

  sync(w: World, dt: number): void {
    this.t += dt;
    const f = fieldsOf(w.map);
    if (w.map.name !== this.mapName) {
      this.mapName = w.map.name;
      this.setLabels(f);
    }
    const gN = this.gN;
    const gA = this.gA;
    const gT = this.gTop;
    gN.clear();
    gA.clear();
    gT.clear();
    if (!f) {
      this.windChip.setAlpha(0);
      return;
    }
    f.gates.forEach((p, i) => {
      const c = PAIR_COL[i % PAIR_COL.length];
      this.drawGate(p.a, c, i * 1.7);
      this.drawGate(p.b, c, i * 1.7 + 0.9);
    });
    for (let i = 0; i < f.wells.length; i++) this.drawWell(wellAt(f.wells[i], w.time), i);
    if (f.wind) this.drawWind(windAt(f.wind, w.time));
    else this.windChip.setAlpha(0);

    // Pass flashes.
    for (const fl of this.flashes) {
      fl.t += dt;
      const k = fl.t / 0.35;
      if (k >= 1) continue;
      gT.lineStyle(3 * (1 - k), fl.c, 0.9 * (1 - k));
      gT.strokeCircle(fl.x, fl.y, 10 + k * 34);
      gT.fillStyle(fl.c, 0.35 * (1 - k));
      gT.fillCircle(fl.x, fl.y, 12 * (1 - k));
    }
    this.flashes = this.flashes.filter((fl) => fl.t < 0.35);

    // Labels fade after a few seconds.
    if (this.labels.length) {
      this.labelT += dt;
      const a = this.labelT < 3 ? Math.min(1, this.labelT * 3) : Math.max(0, 1 - (this.labelT - 3) * 1.5);
      for (const l of this.labels) l.setAlpha(a);
      if (this.labelT > 4) this.clearLabels();
    }
  }

  private drawGate(g: Gate, c: number, seed: number): void {
    const gN = this.gN;
    const gA = this.gA;
    const t = this.t;
    const [x0, y0, x1, y1] = g.vertical ? [g.pos, g.s0, g.pos, g.s1] : [g.s0, g.pos, g.s1, g.pos];
    const len = g.s1 - g.s0;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const ew = (k: number) => (g.vertical ? k : len + k * 0.6); // ellipse width / height across and along the slit
    const eh = (k: number) => (g.vertical ? len + k * 0.6 : k);
    // Portal: dark oval, coloured rim, bright core line, pulsing glow.
    const pulse = 0.75 + 0.25 * Math.sin(t * 5 + seed);
    gN.fillStyle(0x03040a, 0.9);
    gN.fillEllipse(mx, my, ew(16), eh(16));
    gA.fillStyle(c, 0.1 * pulse);
    gA.fillEllipse(mx, my, ew(46), eh(46));
    gA.fillStyle(c, 0.22 * pulse);
    gA.fillEllipse(mx, my, ew(24), eh(24));
    gA.lineStyle(3, c, 0.95);
    gA.strokeEllipse(mx, my, ew(16), eh(16));
    gA.lineStyle(2, 0xffffff, 0.8);
    gA.lineBetween(x0, y0, x1, y1);
    // Caps.
    gA.fillStyle(c, 0.9);
    gA.fillCircle(x0, y0, 4.5);
    gA.fillCircle(x1, y1, 4.5);
    // Sparks drifting along the slit and flickering out to both sides.
    for (let i = 0; i < 9; i++) {
      const u = (h1(i + seed * 13) + t * (0.25 + h1(i * 3 + seed) * 0.35)) % 1;
      const side = (h1(i * 7 + seed) - 0.5) * 2;
      const out = Math.sin(u * Math.PI) * side * 9;
      const a = Math.sin(u * Math.PI) * 0.8;
      const s = g.s0 + u * len;
      const px = g.vertical ? g.pos + out : s;
      const py = g.vertical ? s : g.pos + out;
      gA.fillStyle(i % 3 === 0 ? 0xffffff : c, a);
      gA.fillCircle(px, py, 1.6 + h1(i + seed) * 1.4);
    }
  }

  private drawWell(p: { x: number; y: number; r: number; core: number }, idx: number): void {
    const gN = this.gN;
    const gA = this.gA;
    const t = this.t;
    // Pull radius: faint ring and an inward ripple.
    gA.lineStyle(1.5, WELL_COL, 0.08);
    gA.strokeCircle(p.x, p.y, p.r);
    const rip = 1 - ((t * 0.45 + idx * 0.3) % 1);
    gA.lineStyle(2, WELL_COL, 0.12 * (1 - rip));
    gA.strokeCircle(p.x, p.y, p.core + rip * (p.r - p.core));
    // Lensing halo.
    gN.fillStyle(0x000000, 0.28);
    gN.fillCircle(p.x, p.y, p.core * 2.6);
    gN.fillStyle(0x000000, 0.5);
    gN.fillCircle(p.x, p.y, p.core * 1.7);
    // Accretion disc: rotating arcs.
    for (let i = 0; i < 7; i++) {
      const rr = p.core * (1.25 + i * 0.22);
      const a0 = t * (3.2 - i * 0.32) + i * 1.3 + idx;
      const span = 1.1 + 0.6 * h1(i + idx);
      const col = i < 2 ? 0xffffff : i < 4 ? 0xffc48a : WELL_COL;
      gA.lineStyle(i < 2 ? 2.5 : 2, col, 0.55 - i * 0.055);
      gA.beginPath();
      gA.arc(p.x, p.y, rr, a0, a0 + span, false);
      gA.strokePath();
      gA.beginPath();
      gA.arc(p.x, p.y, rr, a0 + Math.PI, a0 + Math.PI + span * 0.7, false);
      gA.strokePath();
    }
    // Infalling dust: spirals from the pull radius to the core.
    for (let i = 0; i < 18; i++) {
      const u = (h1(i + idx * 31) + t * 0.32) % 1; // 0 = outer, 1 = core
      const rr = p.r * 0.75 * (1 - u) + p.core;
      const a = h1(i * 5 + idx) * TAU + u * 5.5 + t * 0.4;
      gA.fillStyle(i % 4 === 0 ? 0xffffff : WELL_COL, 0.15 + 0.55 * u);
      gA.fillCircle(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr, 1 + u * 1.2);
    }
    // Core: black disc with a thin bright rim (photon ring).
    gN.fillStyle(0x000000, 1);
    gN.fillCircle(p.x, p.y, p.core);
    gA.lineStyle(2, 0xffe6c8, 0.85);
    gA.strokeCircle(p.x, p.y, p.core + 1);
  }

  private drawWind(wd: { dir: 1 | -1; s: number; warn: number }): void {
    const gT = this.gTop;
    const t = this.t;
    const amt = Math.max(wd.s, wd.warn * 0.25);
    if (amt > 0.01) {
      const n = Math.round(10 + 50 * wd.s);
      for (let i = 0; i < n; i++) {
        const y = h1(i * 1.37) * WORLD_H;
        const v = 900 + 900 * h1(i * 2.11);
        const span = WORLD_W + 400;
        const x0 = ((h1(i * 3.7) * span + t * v) % span) - 200;
        const x = wd.dir > 0 ? x0 : WORLD_W - x0;
        const l = (30 + 90 * h1(i * 5.3)) * (0.4 + wd.s);
        gT.lineStyle(1 + h1(i) * 1.5, 0xe8f6ff, (0.08 + 0.22 * h1(i * 9.1)) * amt);
        gT.lineBetween(x, y, x - wd.dir * l, y + Math.sin(t * 3 + i) * 3);
      }
    }
    // Direction chip: shows the coming gust during the warning and while it blows.
    const on = wd.warn > 0 || wd.s > 0;
    const blink = wd.warn > 0 ? 0.55 + 0.45 * Math.sin(t * 18) : 1;
    this.windChip.setText(wd.dir > 0 ? 'WIND  \u2192\u2192\u2192' : '\u2190\u2190\u2190  WIND');
    this.windChip.setAlpha(on ? 0.9 * blink : Math.max(0, this.windChip.alpha - 0.05));
  }

  private setLabels(f: FieldSet | undefined): void {
    this.clearLabels();
    if (!f) return;
    const mk = (x: number, y: number, s: string) => {
      const l = this.scene.add.text(x, y, s, {
        fontFamily: 'Inter, system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#ffffff',
        backgroundColor: 'rgba(0,0,0,0.55)', padding: { x: 6, y: 3 },
      }).setOrigin(0.5, 1).setAlpha(0);
      l.x = Math.min(WORLD_W - l.width / 2 - 8, Math.max(l.width / 2 + 8, x)); // keep the whole label on screen
      this.gTop.parentContainer?.add(l);
      this.labels.push(l);
    };
    if (f.gates.length) {
      const g = f.gates[0].a;
      const [x, y] = g.vertical ? [g.pos, g.s0 - 8] : [(g.s0 + g.s1) / 2, g.pos - 12];
      mk(x, Math.max(24, y), 'GATES: walk or shoot through');
    }
    if (f.wells.length) {
      const p = f.wells[0];
      mk(p.x, p.y - p.core - 26, 'BLACK HOLE: pulls you and bends bullets');
    }
    if (f.wind) mk(WORLD_W / 2, 70, 'GUSTS: hide behind walls');
    this.labelT = 0;
  }

  private clearLabels(): void {
    for (const l of this.labels) l.destroy();
    this.labels = [];
  }
}
