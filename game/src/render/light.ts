import Phaser from 'phaser';
import { COLS, ROWS, TILE, WORLD_H, WORLD_W } from '../sim/constants';
import { MapData } from '../sim/map';
import type { ThemeId } from '../sim/worlds';
import type { Skin } from './kenney';
import { THEMES } from './kenney';
import { LOOKS, Look, budgetErrors } from './light/looks';
import { GodRays } from './light/godrays';
import { lightPair, mixColor } from './light/palette';
import { Post } from './light/post';
import { Rim } from './light/rim';
import { castMask, hash01, lightPos, paintShadows } from './light/shadows';
import { PropShadows } from './light/propShadows';
import type { PropState } from '../sim/props';
import { TEX, ensureLightTextures, paintTex, rebakeAll } from './light/textures';

// ROUNDS / Stick Fight lighting for the arena (research/14d sections 2, 3.2-3.5, 6; look recipes 14a section 7, 14b section 1).
//
// Stack, bottom to top (display list order, no depths):
//   backdrop | dim (backdrop only) | SF spot (ADD) | god rays (ADD shader, tier >= 1; static shafts at tier 0 are off)
//   | baked shadows (MULTIPLY) | character shadows
//   tiles + decals + ambient motes
//   rim light (ADD) | floor blobs | LIGHTMAP (MULTIPLY: ambient + navy vignette + additive lights) | lit sprites (ADD)
//   + emissive halos and lava band (ADD, fake bloom)
//   fighters (never darkened) | fx layers (emissive, owned by fx.ts)
// Camera external filters (tier >= 1): shockwave, chromatic pulse, per-map grade + dither in one pass (post.ts, grade.ts).
// Light colours: each map picks a pair from its world's family (light/palette.ts); rays, shafts and rim use it.
//
// Tiers: 0 = no lightmap, no shafts, no camera filters (static ambient+vignette image, spot, shadows, rim, 6 lit lights);
//        1 = + lightmap, 12 dynamic lights, god rays (2 octaves), grade, shock + pulse;  2 = + 24 lights, 3 octaves.
// URL: ?q=0|1|2 fixes the tier (otherwise auto), ?light=0 turns the whole module off,
//      ?rays=0 uses the old static shafts instead of the god rays, ?rim=0 turns the rim light off.

export type Tier = 0 | 1 | 2;

/** What the lighting needs from a fighter (sim Player satisfies it). */
export interface LightBody { x: number; y: number; hh: number; alive: boolean }

/** Display-list anchors (Arena objects): backdrop stuff goes after `bg`, shadows before `map`, lighting before `fighters`. */
export interface LightAnchors { bg?: Phaser.GameObjects.GameObject; map: Phaser.GameObjects.GameObject; fighters: Phaser.GameObjects.GameObject }

const PARAMS = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const KILL = PARAMS.get('light') === '0';
const FORCE_Q = PARAMS.get('q');
const NO_RAYS = PARAMS.get('rays') === '0';
const NO_RIM = PARAMS.get('rim') === '0';
/** Split-tone strength of the per-map grade (?split=0 turns it off for A/B). */
const GRADE_SPLIT = PARAMS.has('split') ? Number(PARAMS.get('split')) : 0.14;
/** Emissive halo pool size and strength (?bloom=0 turns the halos off for A/B). */
const HALO_MAX = 24;
const HALO_K = PARAMS.has('bloom') ? Number(PARAMS.get('bloom')) : 1;

const POOL = 40; // storage and image pool
const CAP: [number, number, number] = [6, 12, 24]; // dynamic (fx) lights per tier
const LM_W = WORLD_W / 2, LM_H = WORLD_H / 2; // half-res lightmap
const SHADOW_SCALE = 0.5; // baked shadow canvas scale (the GPU upscale softens the edge for free)
const MAX_SHAFTS = 6;
const LIT_ALPHA = 0.2;
const RADIUS_K = 1.3; // gradient radius = RADIUS_K x the radius callers pass
const GEM_COLOR: Record<string, number> = { greenGem: 0x7dff9a, blueGem: 0x6ab4ff, yellowGem: 0xffd84a, redGem: 0xff6a6a };
const NAVY = 0x000014;

function themeIdOf(skin: Skin): ThemeId {
  for (const k of Object.keys(THEMES) as ThemeId[]) if (THEMES[k] === skin) return k;
  return 'grass';
}

function weakGpu(scene: Phaser.Scene): boolean {
  try {
    if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) return true;
    const gl = (scene.game.renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    return /intel|swiftshader|llvmpipe|software|mali|adreno|powervr|videocore/i.test(name);
  } catch {
    return false;
  }
}

export class Lighting {
  readonly enabled: boolean;
  tier: Tier = 1;
  private auto = true;
  private weak = false;

  // light list (struct of arrays); dynamic lights from fx.onLight
  private n = 0;
  private lx = new Float32Array(POOL);
  private ly = new Float32Array(POOL);
  private lr = new Float32Array(POOL);
  private li = new Float32Array(POOL);
  private lt = new Float32Array(POOL);
  private lm = new Float32Array(POOL);
  private lc = new Uint32Array(POOL);
  // per-frame composed list
  private cx = new Float32Array(POOL);
  private cy = new Float32Array(POOL);
  private cr = new Float32Array(POOL);
  private ca = new Float32Array(POOL);
  private cc = new Uint32Array(POOL);
  /** Emissive weight of each composed light: >0 gets a tight bright halo (bloom), 0 = fighters (no halo). */
  private ce = new Float32Array(POOL);
  /** Tight halo sprites (fake bloom, research/18c rank 2, 14d: +0.2 ms) and the lava surface glow band. */
  private halos: Phaser.GameObjects.Image[] = [];
  private lavaBand!: Phaser.GameObjects.Image;
  // static lamps (gems) of the current map
  private lampN = 0;
  private lampX = new Float32Array(8);
  private lampY = new Float32Array(8);
  private lampC = new Uint32Array(8);
  private lampPh = new Float32Array(8);
  private lavaOn = false;
  private colors: [number, number] = [0xea726d, 0x6cb1d4];

  private map: MapData | null = null;
  private look: Look = LOOKS.grass;
  private clock = 0;
  private L: [number, number] = [640, -800];
  private post: Post | null = null;
  /** Animated god rays over the backdrop (tier >= 1); null with ?rays=0. */
  private rays: GodRays | null = null;
  /** Rim light on the block edges that face the key light. */
  private rim: Rim | null = null;
  /** This map's light colour pair (light/palette.ts). */
  private pair: [number, number] = [0xffffff, 0xffffff];

  // display objects
  private dim!: Phaser.GameObjects.Image;
  private spot!: Phaser.GameObjects.Image;
  private shafts: Phaser.GameObjects.Image[] = [];
  private shaftA: number[] = [];
  private shadowImg!: Phaser.GameObjects.Image;
  /** Moving-part wedges (platforms, crushers, crates, barrels, debris, saws), MULTIPLY under the tiles. */
  private propShadow!: PropShadows;
  /** Cells the baked mask was drawn from; a 'tile' event (crumble, crate, glass) marks it dirty for a throttled rebake. */
  private bakedMask = new Uint8Array(COLS * ROWS);
  private shadowDirty = false;
  private lastRebake = -1;
  private hulls: Phaser.GameObjects.Image[] = [];
  private blobs: Phaser.GameObjects.Image[] = [];
  private ambImg!: Phaser.GameObjects.Image;
  private ambDraw!: Phaser.GameObjects.Image;
  private lmTex!: Phaser.Textures.DynamicTexture;
  private lmImg!: Phaser.GameObjects.Image;
  private lmPool: Phaser.GameObjects.Image[] = [];
  private ents: Phaser.GameObjects.GameObject[] = [];
  private litLayer!: Phaser.GameObjects.Container;
  private lit: Phaser.GameObjects.Image[] = [];

  // frame-time monitor (auto tier)
  private fts = new Float32Array(120);
  private scratch = new Float32Array(120);
  private fi = 0;
  private fN = 0;
  private win = 0;
  private grace = 2;
  private goodWindows = 0;
  private everDown = false;
  /** Last p95 frame time (ms) measured by the auto-tier monitor; for the debug overlay and tests. */
  p95 = 0;

  constructor(private scene: Phaser.Scene, anchors?: LightAnchors) {
    this.enabled = !KILL && scene.sys.game.config.renderType === Phaser.WEBGL;
    if (!this.enabled) return;
    ensureLightTextures(scene);
    this.weak = weakGpu(scene);
    if (FORCE_Q === '0' || FORCE_Q === '1' || FORCE_Q === '2') { this.tier = Number(FORCE_Q) as Tier; this.auto = false; } else this.tier = this.weak ? 0 : 1;
    this.build(anchors);
    this.post = new Post(scene, scene.cameras.main);
    this.applyTier();
    // WebGL context restore: redraw the canvas textures (their GL copies are recreated by the renderer).
    const r = scene.game.renderer as unknown as Phaser.Events.EventEmitter;
    r.on('restorewebgl', () => { rebakeAll(scene); if (this.map) this.bake(this.map, THEMES[this.themeId], this.themeId); });
    if (import.meta.env?.DEV) {
      (window as unknown as { __light: Lighting }).__light = this;
      const bad = budgetErrors();
      if (bad.length) console.warn('light darkness budget:', bad.join('; '));
    }
  }

  private themeId: ThemeId = 'grass';

  // ---------------------------------------------------------------- construction

  private build(a?: LightAnchors): void {
    const s = this.scene;
    const add = s.add;
    this.dim = add.image(-400, -400, TEX.white).setOrigin(0).setDisplaySize(WORLD_W + 800, WORLD_H + 800);
    this.spot = add.image(WORLD_W / 2, WORLD_H * 0.4, TEX.glow).setBlendMode(Phaser.BlendModes.ADD);
    for (let i = 0; i < MAX_SHAFTS; i++) {
      this.shafts.push(add.image(0, 0, TEX.ray).setOrigin(0.5, 0).setBlendMode(Phaser.BlendModes.ADD));
      this.shaftA.push(0);
    }
    if (!NO_RAYS) this.rays = new GodRays(s);
    this.shadowImg = add.image(0, 0, TEX.shadow).setOrigin(0).setScale(1 / SHADOW_SCALE).setBlendMode(Phaser.BlendModes.MULTIPLY).setVisible(false);
    this.propShadow = new PropShadows(add.graphics().setBlendMode(Phaser.BlendModes.MULTIPLY));
    for (let i = 0; i < 2; i++) {
      this.hulls.push(add.image(0, 0, TEX.shad).setOrigin(0.5, 0).setTint(NAVY).setVisible(false));
      this.blobs.push(add.image(0, 0, TEX.blob).setTint(NAVY).setVisible(false));
    }
    // ambient + vignette: static image at tier 0, base of the lightmap at tier >= 1
    this.ambImg = add.image(0, 0, TEX.amb).setOrigin(0).setScale(WORLD_W / 160, WORLD_H / 90).setBlendMode(Phaser.BlendModes.MULTIPLY);
    this.ambDraw = new Phaser.GameObjects.Image(s, 0, 0, TEX.amb).setOrigin(0).setScale(LM_W / 160, LM_H / 90);
    this.lmTex = s.textures.exists('lt_lm') ? (s.textures.get('lt_lm') as Phaser.Textures.DynamicTexture) : s.textures.addDynamicTexture('lt_lm', LM_W, LM_H)!;
    this.lmImg = add.image(0, 0, 'lt_lm').setOrigin(0).setScale(2).setBlendMode(Phaser.BlendModes.MULTIPLY);
    this.litLayer = add.container(0, 0);
    for (let i = 0; i < POOL; i++) {
      this.lmPool.push(new Phaser.GameObjects.Image(s, 0, 0, TEX.glow).setBlendMode(Phaser.BlendModes.ADD));
      const l = new Phaser.GameObjects.Image(s, 0, 0, TEX.glow).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.lit.push(l);
    }
    this.litLayer.add(this.lit);
    for (let i = 0; i < HALO_MAX; i++) this.halos.push(new Phaser.GameObjects.Image(s, 0, 0, TEX.glow).setBlendMode(Phaser.BlendModes.ADD).setVisible(false));
    this.lavaBand = new Phaser.GameObjects.Image(s, WORLD_W / 2, 0, TEX.glow).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    this.litLayer.add([...this.halos, this.lavaBand]);
    if (!NO_RIM) this.rim = new Rim(s);
    // order on the display list
    if (a) {
      const list = s.children;
      const before = (anchor: Phaser.GameObjects.GameObject, objs: Phaser.GameObjects.GameObject[]): void => {
        for (const o of objs) list.moveTo(o, list.getIndex(anchor));
      };
      const rays = this.rays ? [this.rays.obj] : [];
      const rim = this.rim ? [this.rim.g] : [];
      before(a.map, [this.dim, this.spot, ...this.shafts, ...rays, this.shadowImg, this.propShadow.g, ...this.hulls]);
      before(a.fighters, [...rim, ...this.blobs, this.ambImg, this.lmImg, this.litLayer]);
    }
  }

  /** Static shafts are the fallback when the god rays are off (?rays=0). */
  private shaftsOn(): boolean {
    return this.tier >= 1 && !this.rays;
  }

  /**
   * Per-map grade: the world grade, a small gain shift toward the map's key colour, a little saturation variation and
   * a split tone (highlights to the key colour, shadows to the fill colour). One pass with the dither (light/grade.ts).
   */
  private applyGrade(): void {
    const g = this.look.grade;
    const name = this.map?.name ?? '';
    const key = this.pair[0];
    const ch = (s: number): number => ((key >> s) & 255) / 255;
    const kr = ch(16), kg = ch(8), kb = ch(0);
    const kl = 0.299 * kr + 0.587 * kg + 0.114 * kb;
    const T = 0.07;
    const gain: [number, number, number] = [g.gain[0] * (1 + T * (kr - kl)), g.gain[1] * (1 + T * (kg - kl)), g.gain[2] * (1 + T * (kb - kl))];
    const sat = g.sat + 0.08 * (hash01(name + '#sat') - 0.35);
    this.post?.setGrade(sat, gain, key, this.pair[1], GRADE_SPLIT);
  }

  private applyTier(): void {
    if (!this.enabled) return;
    const t = this.tier;
    this.ambImg.setVisible(t === 0);
    this.lmImg.setVisible(t >= 1);
    for (const sh of this.shafts) sh.setVisible(this.shaftsOn());
    this.rays?.setVisible(t >= 1 && !!this.map);
    this.rays?.setDetail(t >= 2 ? 3 : 2);
    if (t >= 1) { this.post?.build(); this.applyGrade(); } else this.post?.destroy();
    if (this.n > CAP[t]) this.n = CAP[t];
  }

  setTier(t: Tier): void {
    this.auto = false;
    this.tier = t;
    this.applyTier();
    this.layoutShafts();
  }

  // ---------------------------------------------------------------- per map

  /** Once per map: ambient + vignette, backdrop dim and spot, shafts, baked shadows, gem lamps, grade. */
  bake(map: MapData, theme: Skin, themeId?: ThemeId): void {
    if (!this.enabled) return;
    const s = this.scene;
    this.map = map;
    this.themeId = themeId ?? themeIdOf(theme);
    const look = (this.look = LOOKS[this.themeId]);
    this.L = lightPos(map);
    this.dim.setTint(look.dim[0]).setAlpha(look.dim[1]);
    this.spot.setTint(look.spot[0]).setAlpha(look.spot[1]).setPosition(WORLD_W * look.spot[2], WORLD_H * look.spot[3]).setScale(WORLD_W * 1.25 / 128, WORLD_H * 1.3 / 128);
    // ambient colour with the navy vignette (corner colour is relative to the centre)
    paintTex(s, TEX.amb, 160, 90, (c, w, h) => {
      const d = c.createImageData(w, h);
      const A = look.ambient, V = look.corner;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const nx = ((x + 0.5) / w) * 2 - 1, ny = ((y + 0.5) / h) * 2 - 1;
          const t = Math.min(1, Math.max(0, (Math.hypot(nx, ny) - 0.45) / (Math.SQRT2 - 0.45)));
          const k = Math.pow(t * t * (3 - 2 * t), 1.25);
          const i = (y * w + x) * 4;
          for (let ch = 0; ch < 3; ch++) {
            const sh = 16 - ch * 8;
            const a = (A >> sh) & 255, v = ((V >> sh) & 255) / 255;
            d.data[i + ch] = Math.round(a * (1 - k + k * v));
          }
          d.data[i + 3] = 255;
        }
      }
      c.putImageData(d, 0, 0);
    });
    paintTex(s, TEX.shadow, WORLD_W * SHADOW_SCALE, WORLD_H * SHADOW_SCALE, (c) => paintShadows(c, map, look.shadow, SHADOW_SCALE));
    castMask(map, this.bakedMask);
    this.shadowDirty = false;
    this.propShadow.setColor(look.shadow);
    this.propShadow.g.clear();
    this.shadowImg.setVisible(true);
    this.pair = lightPair(this.themeId, look, map.name);
    this.layoutShafts();
    this.rays?.configure({
      light: this.L,
      colors: this.pair,
      gain: look.shaft[2] * 3,
      freq: 1.5 + 1.3 * hash01(map.name + '#rf'),
      sharp: 0.42 + 0.14 * hash01(map.name + '#rs'),
      reach: 0.6,
      glow: 0.2,
    });
    this.rays?.setVisible(this.tier >= 1);
    this.rim?.bake(map, {
      light: this.L,
      color: mixColor(this.pair[0], 0xffffff, 0.35),
      alpha: 0.45,
      under: this.themeId === 'lava' ? 0xff7a30 : -1,
    });
    // gem lamps (render-only decoration chars in the map rows)
    this.lampN = 0;
    const gc = GEM_COLOR[theme.gem] ?? look.gem;
    for (let r = 0; r < ROWS && this.lampN < 8; r++) {
      const row = map.rows[r];
      for (let c = 0; c < COLS && this.lampN < 8; c++) {
        if (row[c] !== 'g') continue;
        this.lampX[this.lampN] = c * TILE + TILE / 2;
        this.lampY[this.lampN] = r * TILE + TILE / 2;
        this.lampC[this.lampN] = gc;
        this.lampPh[this.lampN] = hash01(map.name + c + ',' + r) * 6.28;
        this.lampN++;
      }
    }
    this.lavaOn = !!map.rules.lava;
    this.applyGrade();
    this.clear();
  }

  private layoutShafts(): void {
    const map = this.map;
    if (!map) return;
    const look = this.look;
    const n = Math.min(MAX_SHAFTS, look.shaft[3]);
    for (let i = 0; i < MAX_SHAFTS; i++) {
      const im = this.shafts[i];
      if (i >= n) { im.setVisible(false); this.shaftA[i] = 0; continue; }
      const h = hash01(map.name + 'ray' + i);
      const bx = ((i + 0.5) / n) * (WORLD_W + 240) - 120 + (h - 0.5) * 120;
      const dx = bx - this.L[0], dy = -30 - this.L[1];
      im.setPosition(bx, -30).setRotation(Math.atan2(-dx, dy)).setScale(2.4 + 2.6 * hash01(map.name + 'w' + i), 3.1 + 0.9 * h);
      im.setTint(i % 2 ? this.pair[1] : this.pair[0]);
      this.shaftA[i] = look.shaft[2] * (0.6 + 0.4 * hash01(map.name + 'a' + i));
      im.setAlpha(this.shaftA[i]).setVisible(this.shaftsOn());
    }
  }

  // ---------------------------------------------------------------- events

  /** Dynamic light from an effect: world position, radius (world units, the spill reaches ~1.3x), intensity 0..1+, life s. */
  light(x: number, y: number, r: number, color: number, intensity: number, life: number): void {
    if (!this.enabled || intensity <= 0) return;
    const cap = CAP[this.tier];
    let slot = -1;
    if (this.n < cap) slot = this.n++;
    else {
      let min = intensity, mi = -1;
      for (let i = 0; i < this.n; i++) {
        const e = this.li[i] * (this.lm[i] > 0.05 ? this.lt[i] / this.lm[i] : 1);
        if (e < min) { min = e; mi = i; }
      }
      slot = mi;
    }
    if (slot < 0) return;
    this.lx[slot] = x; this.ly[slot] = y; this.lr[slot] = r; this.lc[slot] = color; this.li[slot] = intensity;
    this.lt[slot] = life; this.lm[slot] = life;
  }

  /** A cell changed solidity (crumble fell / came back, crate or glass broke): rebake the shadow mask soon. */
  tileChanged(): void {
    this.shadowDirty = true;
  }

  /** Per frame, after update(): wedges of the moving parts from the same light as the baked mask. */
  propShadows(props: PropState | undefined, offY: number): void {
    if (!this.enabled || !this.map) return;
    this.propShadow.draw(props, this.L, offY);
  }

  /** Throttled rebake (<= 4 per s, only when the casting cells really changed): small canvas work + one upload. */
  private rebakeShadows(m: MapData): void {
    if (this.clock - this.lastRebake < 0.25) return;
    this.shadowDirty = false;
    if (!castMask(m, this.bakedMask)) return;
    this.lastRebake = this.clock;
    const look = this.look;
    paintTex(this.scene, TEX.shadow, WORLD_W * SHADOW_SCALE, WORLD_H * SHADOW_SCALE, (c) => paintShadows(c, m, look.shadow, SHADOW_SCALE));
  }

  /** Screen shockwave at a world point (strength >= 0.6 only, tier >= 1). */
  shock(x: number, y: number, strength: number): void {
    this.post?.shock(x, y, strength);
  }

  /** Short chromatic-aberration pulse for big hits (strength >= 0.6 only, tier >= 1). */
  pulse(strength: number, _life = 0.3): void {
    this.post?.pulse(strength);
  }

  setPlayerColors(a: number, b: number): void {
    this.colors[0] = a;
    this.colors[1] = b;
  }

  /** New fight: drop every dynamic light and running post effect. */
  clear(): void {
    this.n = 0;
    this.post?.reset();
  }

  // ---------------------------------------------------------------- frame

  /** Per frame. `dt`: real seconds. `offY`: camRig.mapOffsetY. `map`: the live map (crates break); `lavaY`: World.lavaY. */
  update(dt: number, players: readonly LightBody[], offY: number, map?: MapData, lavaY = WORLD_H + 100): void {
    if (!this.enabled) return;
    this.clock += dt;
    this.monitor(dt);
    const m = map ?? this.map;
    const tier = this.tier;

    // ---- shadows that follow the map arrival, character shadows
    if (this.shadowDirty && m) this.rebakeShadows(m);
    this.shadowImg.y = offY;
    this.rim?.setY(offY);
    this.rays?.update(dt);
    const L = this.L;
    for (let i = 0; i < 2; i++) {
      const p = players[i];
      const hull = this.hulls[i], blob = this.blobs[i];
      if (!p || !p.alive) { hull.setVisible(false); blob.setVisible(false); continue; }
      const dx = p.x - L[0], dy = p.y - L[1];
      hull.setVisible(true).setPosition(p.x, p.y + offY).setRotation(Math.atan2(-dx, dy)).setScale(0.8, 0.85).setAlpha(0.4);
      // floor blob: first solid cell below the feet
      let floor = -1;
      if (m) {
        const c = Math.min(COLS - 1, Math.max(0, Math.floor(p.x / TILE)));
        for (let r = Math.max(0, Math.floor((p.y + p.hh) / TILE)); r < ROWS; r++) {
          if (m.solid[r * COLS + c]) { floor = r * TILE; break; }
        }
      }
      const h = floor - (p.y + p.hh);
      if (floor >= 0 && h <= 280) {
        const k = 1 - Math.max(0, h) / 280;
        blob.setVisible(true).setPosition(p.x, floor - 1 + offY).setScale(0.8 + (1 - k) * 0.5, 0.9).setAlpha(0.42 * k);
      } else blob.setVisible(false);
    }

    // ---- compose the light list: fx lights, fighters, lamps (age after drawing: a 1-frame light is drawn once)
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      const env = this.lm[i] > 0.05 ? Math.min(1, (this.lt[i] / this.lm[i]) * 1.6) : 1;
      this.cx[n] = this.lx[i]; this.cy[n] = this.ly[i]; this.cr[n] = this.lr[i]; this.cc[n] = this.lc[i]; this.ca[n] = Math.min(1.2, this.li[i] * env); this.ce[n] = 1; n++;
    }
    for (let i = 0; i < 2 && n < POOL; i++) {
      const p = players[i];
      if (!p || !p.alive) continue;
      this.cx[n] = p.x; this.cy[n] = p.y - 6; this.cr[n] = 120; this.cc[n] = this.colors[i]; this.ca[n] = 0.42; this.ce[n] = 0; n++;
    }
    for (let i = 0; i < this.lampN && n < POOL; i++) {
      this.cx[n] = this.lampX[i]; this.cy[n] = this.lampY[i]; this.cr[n] = 84; this.cc[n] = this.lampC[i];
      this.ca[n] = 0.5 + 0.12 * Math.sin(this.clock * 2.1 + this.lampPh[i]); this.ce[n] = 1.6; n++;
    }
    if (this.lavaOn && lavaY < WORLD_H + 40) {
      for (let i = 0; i < 5 && n < POOL; i++) {
        this.cx[n] = WORLD_W * (i + 0.5) / 5; this.cy[n] = lavaY - 8; this.cr[n] = 230; this.cc[n] = 0xff7030;
        this.ca[n] = 0.62 + 0.12 * Math.sin(this.clock * 3 + i * 1.9); this.ce[n] = 0; n++;
      }
    }
    // age
    for (let i = this.n - 1; i >= 0; i--) {
      this.lt[i] -= dt;
      if (this.lt[i] <= 0) {
        const l = --this.n;
        if (i !== l) {
          this.lx[i] = this.lx[l]; this.ly[i] = this.ly[l]; this.lr[i] = this.lr[l]; this.li[i] = this.li[l];
          this.lt[i] = this.lt[l]; this.lm[i] = this.lm[l]; this.lc[i] = this.lc[l];
        }
      }
    }

    // ---- lit sprites (ADD over the tiles) and the lightmap
    const litMax = tier === 0 ? 8 : POOL;
    const lit = this.lit;
    for (let i = 0; i < POOL; i++) {
      if (i < n && i < litMax) {
        const d = (2 * RADIUS_K * this.cr[i]) / 128;
        lit[i].setVisible(true).setPosition(this.cx[i], this.cy[i] + offY).setScale(d).setTint(this.cc[i]).setAlpha(this.ca[i] * LIT_ALPHA);
      } else if (lit[i].visible) lit[i].setVisible(false);
    }
    // ---- emissive halos (fake bloom): a tight, white-hot halo on fx lights and lamps, all tiers (one batched draw)
    let h = 0;
    if (HALO_K > 0) {
      for (let i = 0; i < n && h < HALO_MAX; i++) {
        const e = this.ce[i];
        if (e <= 0) continue;
        const a = Math.min(1, this.ca[i]) * e * 0.36 * HALO_K;
        if (a < 0.02) continue;
        const d = (2 * 0.34 * this.cr[i]) / 128;
        this.halos[h++].setVisible(true).setPosition(this.cx[i], this.cy[i] + offY).setScale(d).setTint(mixColor(this.cc[i], 0xffffff, 0.35)).setAlpha(Math.min(0.75, a));
      }
    }
    for (let i = h; i < HALO_MAX; i++) if (this.halos[i].visible) this.halos[i].setVisible(false);
    // lava: a wide flat glow band on the surface (Stick Fight lava falls glow ~1 tile around, research/18a)
    if (this.lavaOn && lavaY < WORLD_H + 40 && HALO_K > 0) {
      const pulse = 0.85 + 0.15 * Math.sin(this.clock * 2.3);
      this.lavaBand.setVisible(true).setPosition(WORLD_W / 2, lavaY + offY).setScale((WORLD_W + 200) / 128, 90 / 128).setTint(0xff8a3a).setAlpha(0.42 * pulse * HALO_K);
    } else if (this.lavaBand.visible) this.lavaBand.setVisible(false);
    if (tier >= 1) {
      const ents = this.ents;
      let k = 0;
      ents[k++] = this.ambDraw;
      for (let i = 0; i < n; i++) {
        const im = this.lmPool[i];
        im.setPosition(this.cx[i] / 2, (this.cy[i] + offY) / 2).setScale((2 * RADIUS_K * this.cr[i]) / 256).setTint(this.cc[i]).setAlpha(Math.min(1, this.ca[i]));
        ents[k++] = im;
      }
      ents.length = k;
      this.lmTex.draw(ents);
      this.lmTex.render();
      if (tier >= 2) for (let i = 0; i < this.shafts.length; i++) if (this.shaftA[i] > 0) this.shafts[i].setAlpha(this.shaftA[i] * (0.9 + 0.1 * Math.sin(this.clock * 0.45 + i * 1.7)));
      this.post?.update(dt, offY);
    }
  }

  // ---------------------------------------------------------------- auto tier

  private monitor(dt: number): void {
    if (!this.auto || typeof document === 'undefined' || document.hidden) return;
    this.fts[this.fi] = dt * 1000;
    this.fi = (this.fi + 1) % this.fts.length;
    if (this.fN < this.fts.length) this.fN++;
    this.win += dt;
    if (this.win < 2) return;
    this.win = 0;
    if (this.grace > 0) { this.grace--; return; }
    if (this.fN < 60) return;
    const s = this.scratch.subarray(0, this.fN);
    s.set(this.fts.subarray(0, this.fN));
    s.sort();
    const p95 = (this.p95 = s[Math.floor(this.fN * 0.95)]);
    if (p95 > 20 && this.tier > 0) {
      this.tier = (this.tier - 1) as Tier;
      this.everDown = true;
      this.goodWindows = 0;
      this.grace = 2;
      this.fN = 0;
      this.applyTier();
      this.layoutShafts();
    } else if (p95 < 18.8 && !this.everDown && !this.weak && this.tier < 2) {
      if (++this.goodWindows >= 6) {
        this.tier = (this.tier + 1) as Tier;
        this.goodWindows = 0;
        this.grace = 1;
        this.applyTier();
        this.layoutShafts();
      }
    } else this.goodWindows = 0;
  }

  destroy(): void {
    if (!this.enabled) return;
    this.post?.destroy();
    this.rays?.destroy();
    this.rim?.destroy();
    for (const o of [this.dim, this.spot, ...this.shafts, this.shadowImg, this.propShadow.g, ...this.hulls, ...this.blobs, this.ambImg, this.lmImg, this.litLayer]) o.destroy();
  }
}
