import Phaser from 'phaser';
import { LightGrade } from './grade';
import { TEX } from './textures';

// Camera external filters (screen space, after zoom/shake/rotation): per-world grade, shockwave (Displacement) and a short
// chromatic pulse. Built only at tier >= 1 and torn down at tier 0 (tier 0 uses no camera filters at all).
// Shock and pulse only run for strong events (strength >= 0.6) and for at most SHOCK_LIFE seconds; idle filters are
// setActive(false), so a quiet frame pays only for the grade pass.

export const SHOCK_MIN = 0.6;
const SHOCK_LIFE = 0.35;
const DISP_W = 480;
const DISP_H = 270;

export class Post {
  private grade: LightGrade | null = null;
  private disp: Phaser.Filters.Displacement | null = null;
  private dispRT: Phaser.Textures.DynamicTexture | null = null;
  private ring: Phaser.GameObjects.Image | null = null;
  private ca: Phaser.Filters.ParallelFilters | null = null;
  private caShift: Phaser.Filters.Displacement | null = null;
  private built = false;
  private sx = 0; private sy = 0; private sStr = 0; private sT = 99;
  private cStr = 0; private cT = 99;
  private gradeSat = 0;
  private gradeGain: [number, number, number] = [1, 1, 1];
  private pt = { x: 0, y: 0 };
  /** Frames left of the silent warm-up: shock + chromatic filters run once at zero strength so their shaders link and
   *  their framebuffers exist before the first kill (measured: that first activation stalled one frame 40-70 ms). */
  private warm = 0;

  constructor(private scene: Phaser.Scene, private cam: Phaser.Cameras.Scene2D.Camera) {}

  get active(): boolean { return this.built; }

  build(): void {
    if (this.built) return;
    const ext = this.cam.filters!.external;
    const tm = this.scene.textures;
    if (!tm.exists('lt_dispRT')) this.dispRT = tm.addDynamicTexture('lt_dispRT', DISP_W, DISP_H);
    else this.dispRT = tm.get('lt_dispRT') as Phaser.Textures.DynamicTexture;
    this.ring = new Phaser.GameObjects.Image(this.scene, 0, 0, TEX.ring);
    this.disp = ext.addDisplacement('lt_dispRT', 0, 0);
    this.disp.setActive(false);
    // Chromatic aberration: red through a constant-shift Displacement, green+blue untouched, ADD together.
    const pf = ext.addParallelFilters();
    const r = pf.top.addColorMatrix();
    r.colorMatrix.set([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    this.caShift = pf.top.addDisplacement('__WHITE', 0, 0);
    const gb = pf.bottom.addColorMatrix();
    gb.colorMatrix.set([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    pf.blend.blendMode = Phaser.BlendModes.ADD;
    pf.blend.amount = 1;
    pf.setActive(false);
    this.ca = pf;
    this.grade = ext.add(new LightGrade(this.cam)) as LightGrade;
    this.applyGrade();
    this.built = true;
    this.warm = 4;
  }

  destroy(): void {
    if (!this.built) return;
    this.cam.filters!.external.clear();
    this.ring?.destroy();
    this.grade = this.disp = this.caShift = null;
    this.ca = null;
    this.ring = null;
    this.built = false;
    this.sT = this.cT = 99;
  }

  /**
   * World grade (saturation, rgb gain) plus the map's split tone: highlights toward `hi`, shadows toward `lo`
   * (the map's light pair), `split` 0..0.2.
   */
  setGrade(sat: number, gain: [number, number, number], hi = 0xffffff, lo = 0x000000, split = 0): void {
    this.gradeSat = sat;
    this.gradeGain = gain;
    this.gradeHi = hi;
    this.gradeLo = lo;
    this.gradeSplit = split;
    this.applyGrade();
  }

  private gradeHi = 0xffffff;
  private gradeLo = 0x000000;
  private gradeSplit = 0;

  private applyGrade(): void {
    if (!this.grade) return;
    const cm = this.grade.colorMatrix;
    cm.reset();
    cm.saturate(this.gradeSat, true);
    const g = this.gradeGain;
    cm.multiply([g[0], 0, 0, 0, 0, 0, g[1], 0, 0, 0, 0, 0, g[2], 0, 0, 0, 0, 0, 1, 0], true);
    const f = (c: number): [number, number, number] => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
    this.grade.hi = f(this.gradeHi);
    this.grade.lo = f(this.gradeLo);
    this.grade.split = this.gradeSplit;
  }

  /** Shockwave from a world point (map offset included). Position is converted with the live camera matrix each frame. */
  shock(x: number, y: number, strength: number): void {
    if (!this.built || strength < SHOCK_MIN) return;
    this.sx = x; this.sy = y; this.sStr = Math.min(1, strength); this.sT = 0;
  }

  pulse(strength: number): void {
    if (!this.built || strength < SHOCK_MIN) return;
    this.cStr = Math.min(1, strength); this.cT = 0;
  }

  reset(): void {
    this.sT = this.cT = 99;
    this.disp?.setActive(false);
    this.ca?.setActive(false);
  }

  /** `offY`: map arrival offset (the shock origin is a map point). */
  update(dt: number, offY: number): void {
    if (!this.built) return;
    this.sT += dt;
    this.cT += dt;
    if (this.warm > 0 && this.disp && this.ca && this.caShift && this.sT >= SHOCK_LIFE && this.cT >= SHOCK_LIFE) {
      this.warm--;
      this.disp.x = this.disp.y = 0;
      this.caShift.x = this.caShift.y = 0;
      this.disp.setActive(true);
      this.ca.setActive(true);
      return; // the next normal update switches them off again (no strength, so the picture does not change)
    }
    const u = this.sT / SHOCK_LIFE;
    if (u < 1 && this.disp && this.dispRT && this.ring) {
      // world -> screen px through the live camera (zoom, scroll, shake, roll), then to the 1/4-res displacement map
      (this.cam as unknown as { matrix: { transformPoint(x: number, y: number, o: { x: number; y: number }): void } }).matrix.transformPoint(this.sx, this.sy + offY, this.pt);
      const kx = DISP_W / this.cam.width, ky = DISP_H / this.cam.height;
      const zoom = this.cam.zoom;
      const rad = (36 + (150 + 150 * this.sStr) * (1 - (1 - u) * (1 - u))) * zoom; // screen px
      this.disp.setActive(true);
      this.dispRT.fill(0x808080, 1);
      this.ring.setPosition(this.pt.x * kx, this.pt.y * ky).setScale((rad * 2 * kx) / 256, (rad * 2 * ky) / 256);
      this.dispRT.draw(this.ring);
      this.dispRT.render();
      const amt = (0.012 + 0.014 * this.sStr) * (1 - u);
      this.disp.x = amt;
      this.disp.y = amt * (this.cam.width / this.cam.height);
    } else if (this.disp?.active) this.disp.setActive(false);
    const v = this.cT / SHOCK_LIFE;
    if (v < 1 && this.ca && this.caShift) {
      this.ca.setActive(true);
      this.caShift.x = (0.0015 + 0.0035 * this.cStr) * (1 - v);
      this.caShift.y = 0;
    } else if (this.ca?.active) this.ca.setActive(false);
  }
}

