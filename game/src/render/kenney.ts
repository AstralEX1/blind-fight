import Phaser from 'phaser';
import { COLS, DT, MECH, ROWS, TILE, WORLD_H, WORLD_W } from '../sim/constants';
import { K, MapData, tileSolid } from '../sim/map';
import type { SkinId } from '../sim/maps-kenney';
import type { ThemeId } from '../sim/worlds';
import type { World } from '../sim/world';
import { BACKDROPS, BackdropSpec, buildBackdrop, ensureEmissiveTextures } from './backdrop';

// Kenney "Abstract Platformer" skin (CC0, assets/kenney-abstract). 64 px source tiles are drawn at TILE (40 px).
// Tile numbers differ per colour set; the role table below was matched by shape (tile alpha + colour layout), then checked by eye.
// World themes (sim/worlds.ts) reuse the four colour sets with tints; mechanic cells (ice, soft planks, springs) use
// textures drawn here at run time (our own art), crates / phase blocks / spikes use Kenney frames.

interface Roles {
  fill: number; deco: [number, number]; // plain body, two decorated body variants
  capL: number; cap: number; capR: number; one: number; // top surface: left end, middle, right end, 1-wide column
  thinL: number; thin: number; thinR: number; thinOne: number; // 1-thick floating platform pieces
}

export type Ambient = 'none' | 'snow' | 'embers' | 'fireflies' | 'dust' | 'stars' | 'motes' | 'specks';

export interface Skin {
  tiles: 'Green' | 'Blue' | 'Yellow' | 'Brown';
  roles: Roles;
  bgSet: 1 | 2 | 3 | 4;
  bgColor: number; // flat colour of the background layer (fills the area around the scaled image)
  plant: string | null; // plant frame prefix in spritesheet_other (plantRed_1..6); null = no plants
  fluid: string; // fluid frame prefix for the damaging bottom edge
  gem: string; // item frame
  tileTint?: number; // multiply tint for every tile (themes made from a colour set)
  bgTint?: [number, number, number]; // tints of the background, tiles and hills layers
  noSky?: boolean; // hide the sky layer (space)
  ambient?: Ambient;
  /** Dark receding backdrop of a world (render/backdrop.ts); without it the old Kenney layers are used. */
  bd?: BackdropSpec;
  /** Banner / HUD accent colour (CSS). */
  css: string;
}

const STD: Roles = { fill: 3, deco: [8, 17], capL: 4, cap: 5, capR: 6, one: 7, thinL: 26, thin: 27, thinR: 1, thinOne: 2 };

export const SKINS: Record<SkinId, Skin> = {
  green: { tiles: 'Green', roles: STD, bgSet: 4, bgColor: 0x8e6e53, plant: 'plantDark', fluid: 'fluidRed', gem: 'greenGem', css: '#8fd14f' },
  blue: { tiles: 'Blue', roles: STD, bgSet: 3, bgColor: 0xffefbd, plant: 'plantBlue', fluid: 'fluidBlue', gem: 'blueGem', css: '#5fb7e8' },
  yellow: {
    tiles: 'Yellow', bgSet: 2, bgColor: 0x54447b, plant: 'plantGreen', fluid: 'fluidGreen', gem: 'yellowGem', css: '#ffd24a',
    roles: { fill: 4, deco: [9, 18], capL: 5, cap: 6, capR: 7, one: 8, thinL: 27, thin: 1, thinR: 2, thinOne: 3 },
  },
  brown: {
    tiles: 'Brown', bgSet: 1, bgColor: 0xd8bf9e, plant: 'plantRed', fluid: 'fluidRed', gem: 'redGem', css: '#e0a070',
    roles: { fill: 27, deco: [9, 18], capL: 1, cap: 2, capR: 3, one: 4, thinL: 5, thin: 6, thinR: 7, thinOne: 8 },
  },
};

// Not in sources: chosen (tints and ambient per world, checked by eye on screenshots).
export const THEMES: Record<ThemeId, Skin> = {
  grass: { ...SKINS.green, ambient: 'motes', bd: BACKDROPS.grass },
  jungle: { ...SKINS.yellow, ambient: 'fireflies', css: '#c9a6ff', bd: BACKDROPS.jungle },
  frost: { ...SKINS.blue, bgTint: [0x86b8ff, 0x78aaf6, 0x6a9cec], bgColor: 0x86a8c8, ambient: 'snow', css: '#9fdcff', bd: BACKDROPS.frost },
  canyon: { ...SKINS.brown, ambient: 'dust', css: '#f0a860', bd: BACKDROPS.canyon },
  steel: {
    ...SKINS.blue, tileTint: 0xb9c2d0, bgTint: [0x8a94a6, 0x6c768a, 0x586276], bgColor: 0x586276, plant: null, fluid: 'fluidGreen',
    gem: 'greenGem', ambient: 'specks', css: '#7ee08a', bd: BACKDROPS.steel,
  },
  lava: {
    ...SKINS.brown, tileTint: 0xe0a088, bgTint: [0x4a160e, 0x34100a, 0x260a06], bgColor: 0x2a0b06, plant: null, fluid: 'fluidRed',
    ambient: 'embers', css: '#ff7a3c', bd: BACKDROPS.lava,
  },
  space: {
    ...SKINS.blue, bgTint: [0x0d1030, 0x1a1844, 0x110f30], bgColor: 0x070818, noSky: true, plant: null,
    gem: 'blueGem', ambient: 'stars', css: '#b9a6ff', bd: BACKDROPS.space,
  },
  factory: {
    ...SKINS.brown, tileTint: 0xc8b8a8, bgColor: 0x1a120c, plant: null, fluid: 'fluidRed',
    gem: 'yellowGem', ambient: 'specks', css: '#ffb838', bd: BACKDROPS.factory,
  },
  castle: {
    ...SKINS.blue, tileTint: 0xa8b0c8, bgColor: 0x0e1124, plant: null, fluid: 'fluidBlue',
    gem: 'blueGem', ambient: 'motes', css: '#a8c4ff', bd: BACKDROPS.castle,
  },
  sky: { ...SKINS.yellow, ambient: 'motes', css: '#ffd08a', bd: BACKDROPS.sky },
};

/** ?oldbg: the pre-VFX Kenney backdrop (for before/after screenshots). */
const OLD_BG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('oldbg');
const BASE = 'kenney-abstract';
export const ATLAS = { tiles: 'k_tiles', other: 'k_other', items: 'k_items' };

export function preloadKenney(scene: Phaser.Scene): void {
  scene.load.atlasXML(ATLAS.tiles, `${BASE}/spritesheet_tiles.png`, `${BASE}/spritesheet_tiles.xml`);
  scene.load.atlasXML(ATLAS.other, `${BASE}/spritesheet_other.png`, `${BASE}/spritesheet_other.xml`);
  scene.load.atlasXML(ATLAS.items, `${BASE}/spritesheet_items.png`, `${BASE}/spritesheet_items.xml`);
  // Only the legacy renderer reads the bitmap layers. Keep its fallback for new themes.
  if (!OLD_BG && Object.values(THEMES).every(theme => theme.bd)) return;
  for (let s = 1; s <= 4; s++) {
    for (const layer of ['background', 'tiles', 'hills']) scene.load.image(`k_set${s}_${layer}`, `${BASE}/bg/set${s}_${layer}.png`);
  }
}

/** Run-time textures for the mechanic cells (our own drawings, 2x resolution, shown at TILE). */
export function makeMechTextures(scene: Phaser.Scene): void {
  if (scene.textures.exists('m_plank')) return;
  const g = scene.make.graphics({}, false);
  // A painted down chevron sits inside each drop-through plank, below the fighter's feet.
  g.clear();
  g.fillStyle(0x3d2610, 1).fillRoundedRect(0, 0, 80, 30, 6);
  g.fillStyle(0x9a6531, 1).fillRoundedRect(3, 3, 74, 22, 4);
  g.fillStyle(0xc68a4a, 1).fillRect(6, 5, 68, 5);
  g.fillStyle(0x6e4420, 1).fillRect(6, 18, 68, 4);
  g.fillStyle(0x3d2610, 1).fillCircle(14, 14, 2.5).fillCircle(66, 14, 2.5);
  g.lineStyle(10, 0x472b18, 1).lineBetween(26, 8, 40, 20).lineBetween(40, 20, 54, 8);
  g.lineStyle(6, 0xfff2a8, 1).lineBetween(26, 8, 40, 20).lineBetween(40, 20, 54, 8);
  g.generateTexture('m_plank', 80, 30);
  // Ice cap: white-cyan glaze over the top of a tile with icicles under it.
  g.clear();
  g.fillStyle(0xe8f8ff, 0.95).fillRoundedRect(0, 0, 80, 14, 5);
  g.fillStyle(0xffffff, 1).fillRect(6, 3, 30, 3).fillRect(46, 4, 14, 2);
  g.fillStyle(0xbfe9ff, 0.95);
  g.fillTriangle(10, 12, 20, 12, 15, 30).fillTriangle(34, 12, 42, 12, 38, 24).fillTriangle(56, 12, 68, 12, 62, 34);
  g.fillStyle(0xffffff, 0.35).fillRect(0, 14, 80, 66);
  g.generateTexture('m_ice', 80, 80);
  // Each pane has its own fracture. The whole drawing vanishes with that one collision cell.
  g.clear();
  g.fillStyle(0x69d5ed, 0.68).fillRoundedRect(1, 1, 78, 78, 6);
  g.lineStyle(5, 0xd3fcff, 0.95).strokeRoundedRect(3, 3, 74, 74, 5);
  g.fillStyle(0xe8fdff, 0.9).fillRoundedRect(2, 2, 76, 7, 3);
  g.fillStyle(0x23788f, 0.64).fillRect(5, 69, 70, 6);
  g.lineStyle(6, 0xf1ffff, 0.52).lineBetween(11, 37, 33, 15);
  for (const [width, color] of [[8, 0x135470], [3, 0xf1ffff]]) {
    g.lineStyle(width, color, 1).lineBetween(56, 6, 34, 36).lineBetween(34, 36, 48, 44)
      .lineBetween(48, 44, 25, 74).lineBetween(48, 44, 61, 38).lineBetween(61, 38, 75, 47);
  }
  g.generateTexture('m_glass', 80, 80);
  // An open phase cell has corners but no face. Colour is not the only collision cue.
  g.clear();
  g.lineStyle(6, 0xffffff, 1);
  for (const x of [7, 73]) for (const y of [7, 73]) {
    g.lineBetween(x, y, x < 40 ? 26 : 54, y).lineBetween(x, y, x, y < 40 ? 26 : 54);
  }
  g.generateTexture('m_phase_open', 80, 80);
  // Spring: base plate and a zigzag coil (the pad is the Kenney buttonFloor frame, animated on launch).
  g.clear();
  g.fillStyle(0x2d3142, 1).fillRoundedRect(4, 62, 72, 18, 4);
  g.fillStyle(0x4c5266, 1).fillRect(10, 66, 60, 5);
  g.lineStyle(7, 0x2d3142, 1);
  const zig = [[16, 60], [64, 50], [16, 40], [64, 30], [16, 20]];
  for (let i = 0; i < zig.length - 1; i++) g.lineBetween(zig[i][0], zig[i][1], zig[i + 1][0], zig[i + 1][1]);
  g.lineStyle(4, 0xd9dde8, 1);
  for (let i = 0; i < zig.length - 1; i++) g.lineBetween(zig[i][0], zig[i][1], zig[i + 1][0], zig[i + 1][1]);
  g.generateTexture('m_spring', 80, 80);
  // Crate: light wood box with a frame and an X brace (reads as breakable, unlike the solid tiles); cracked variant.
  for (const cracked of [false, true]) {
    g.clear();
    g.fillStyle(0x4a2c12, 1).fillRoundedRect(0, 0, 80, 80, 8);
    g.fillStyle(0xd59a55, 1).fillRoundedRect(4, 4, 72, 72, 5);
    g.fillStyle(0xa86c34, 1).fillRect(4, 4, 72, 10).fillRect(4, 66, 72, 10).fillRect(4, 4, 10, 72).fillRect(66, 4, 10, 72);
    g.fillStyle(0xe8b878, 1).fillRect(6, 6, 68, 3);
    g.lineStyle(9, 0xa86c34, 1).lineBetween(16, 16, 64, 64).lineBetween(64, 16, 16, 64);
    g.lineStyle(3, 0xe8b878, 0.7).lineBetween(18, 15, 65, 62);
    g.fillStyle(0x4a2c12, 1).fillCircle(9, 9, 2.5).fillCircle(71, 9, 2.5).fillCircle(9, 71, 2.5).fillCircle(71, 71, 2.5);
    if (cracked) {
      g.lineStyle(4, 0x2e1a08, 1);
      g.lineBetween(36, 4, 44, 26).lineBetween(44, 26, 34, 40).lineBetween(34, 40, 46, 58).lineBetween(44, 26, 60, 32);
      g.fillStyle(0x2e1a08, 1).fillTriangle(56, 76, 76, 56, 76, 76);
    }
    g.generateTexture(cracked ? 'm_crate_cracked' : 'm_crate', 80, 80);
  }
  // Soft glow dot for ambient particles and stars.
  g.clear();
  for (let r = 8; r > 0; r--) g.fillStyle(0xffffff, 0.12 + (8 - r) * 0.1).fillCircle(8, 8, r);
  g.generateTexture('m_dot', 16, 16);
  g.destroy();
}

/** Picks the tile frame for a solid cell from its neighbours (pure; exported for tests). */
export function tileRole(map: MapData, c: number, r: number, roles: Roles): number {
  const s = (dc: number, dr: number) => tileSolid(map, c + dc, r + dr);
  // Screen sides count as solid in the sim; for looks a platform touching the side is open-ended there only if it is thin.
  const left = s(-1, 0);
  const right = s(1, 0);
  if (s(0, -1)) {
    // Body tile. Rare decorated variants deep inside big masses.
    const deep = s(-1, 0) && s(1, 0) && s(0, 1) && s(-1, -1) && s(1, -1) && s(-1, 1) && s(1, 1);
    const h = hash(c, r);
    if (deep && h < 0.08) return roles.deco[h < 0.04 ? 0 : 1];
    return roles.fill;
  }
  const below = s(0, 1); // below the grid counts as solid, so bottom-row tiles are not drawn as floating
  if (!below) {
    if (!left && !right) return roles.thinOne;
    if (!left) return roles.thinL;
    if (!right) return roles.thinR;
    return roles.thin;
  }
  if (!left && !right) return roles.one;
  if (!left) return roles.capL;
  if (!right) return roles.capR;
  return roles.cap;
}

function hash(c: number, r: number, salt = 0): number {
  let h = (c * 374761393 + r * 668265263 + salt * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function nameSalt(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}

/** Background: flat colour + the three 640x480 layers scaled x2, bottom-aligned; stars for space. */
export function buildBackground(scene: Phaser.Scene, layer: Phaser.GameObjects.Container, skin: Skin): void {
  layer.removeAll(true);
  if (skin.bd && !OLD_BG) {
    layer.add(scene.add.rectangle(-400, -400, WORLD_W + 800, WORLD_H + 800, skin.bd.sky[0]).setOrigin(0));
    buildBackdrop(scene, layer, skin.bd);
    return;
  }
  layer.add(scene.add.rectangle(-400, -400, WORLD_W + 800, WORLD_H + 800, skin.bgColor).setOrigin(0));
  if (skin.ambient === 'stars') {
    makeMechTextures(scene);
    for (let i = 0; i < 90; i++) {
      const s = scene.add.image(hash(i, 1, 9) * WORLD_W, hash(i, 2, 9) * WORLD_H * 0.8, 'm_dot').setScale(0.12 + hash(i, 3, 9) * 0.25);
      s.setAlpha(0.4 + hash(i, 4, 9) * 0.6);
      layer.add(s);
      if (i % 3 === 0) scene.tweens.add({ targets: s, alpha: 0.15, duration: 700 + hash(i, 5, 9) * 1400, yoyo: true, repeat: -1 });
    }
    // A pale planet low in the sky.
    layer.add(scene.add.circle(WORLD_W * 0.78, WORLD_H * 0.3, 70, 0x3c3880).setAlpha(0.9));
    layer.add(scene.add.circle(WORLD_W * 0.78 - 18, WORLD_H * 0.3 - 16, 56, 0x4e4a9c).setAlpha(0.9));
  }
  ['background', 'tiles', 'hills'].forEach((l, i) => {
    if (skin.noSky && l === 'background') return;
    const img = scene.add.image(WORLD_W / 2, WORLD_H, `k_set${skin.bgSet}_${l}`).setOrigin(0.5, 1).setScale(2);
    if (skin.bgTint) img.setTint(skin.bgTint[i]);
    layer.add(img);
  });
}

/** Live view of one map: mechanic cells follow World state (crates, phase blocks, lava). */
export interface MapView {
  sync(w: World, realDt: number): void;
  spring(x: number, y: number): void;
}

const NO_VIEW: MapView = { sync() {}, spring() {} };

/** Builds all tile and decoration images for one map into `layer`. */
export function buildMapLayer(scene: Phaser.Scene, layer: Phaser.GameObjects.Container, map: MapData, skin: Skin): MapView {
  layer.removeAll(true);
  makeMechTextures(scene);
  ensureEmissiveTextures(scene);
  // Emissive accents (gems, springs, phase blocks, fluid edge): soft additive glow sprites in one container behind the
  // tiles, pulsed from sync() (no tweens). Colours follow the fluid / gem of the theme.
  const glowLayer = scene.add.container(0, 0);
  layer.add(glowLayer);
  const GEM_COL: Record<string, number> = { greenGem: 0x7dff8a, blueGem: 0x6ccaff, yellowGem: 0xffe46a, redGem: 0xff7a6a };
  const FLUID_COL: Record<string, number> = { fluidRed: 0xff5a2a, fluidBlue: 0x4fb8ff, fluidGreen: 0x6dff7a };
  const pulses: { g: Phaser.GameObjects.Image; a: number; amp: number; speed: number; ph: number }[] = [];
  const addGlow = (x: number, y: number, r: number, color: number, a: number, amp = 0.3, speed = 1.4, sx = 1, sy = 1) => {
    const g = scene.add.image(x, y, 'e_glow').setBlendMode(Phaser.BlendModes.ADD).setTint(color).setAlpha(a);
    g.setScale((r / 32) * sx, (r / 32) * sy);
    glowLayer.add(g);
    pulses.push({ g, a, amp, speed, ph: hash(Math.round(x), Math.round(y), 4) * 6.28 });
    return g;
  };
  const gems: { img: Phaser.GameObjects.Image; glow: Phaser.GameObjects.Image; y: number; dur: number; ph: number }[] = [];
  let fluidGlow = 0;
  const tf = (n: number) => `tile${skin.tiles}_${String(n).padStart(2, '0')}.png`;
  const salt = nameSalt(map.name);
  const rows = map.rows;
  const ch = (c: number, r: number) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? rows[r][c] : '#');
  // Tiles connect only to static solid cells (solid, ice); crates, phase blocks and springs are separate objects.
  const fixed: MapData = { ...map, solid: map.kind.map((k) => (k === K.SOLID || k === K.ICE ? 1 : 0)) };
  const solid = (c: number, r: number) => tileSolid(fixed, c, r);
  const kindAt = (c: number, r: number) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? map.kind[r * COLS + c] : K.EMPTY);
  const standOn = (c: number, r: number) => r + 1 < ROWS && (map.solid[(r + 1) * COLS + c] === 1 || kindAt(c, r + 1) === K.SOFT);

  // A fall-out map has no lower boundary to bounce off. Leave the void open.
  for (let c = 0; !map.rules.fallOut && c < COLS; c++) {
    if (solid(c, ROWS - 1)) continue;
    const wave = scene.add.image(c * TILE - 0.5, WORLD_H - 16, ATLAS.other, `${skin.fluid}_top.png`).setOrigin(0).setDisplaySize(TILE + 1, TILE);
    layer.add(wave);
    if (c % 3 === 1) fluidGlow++;
  }
  if (fluidGlow) addGlow(WORLD_W / 2, WORLD_H - 8, 200, FLUID_COL[skin.fluid] ?? 0xff5a2a, 0.1, 0.35, 0.9, 7, 0.45);

  // Decoration behind the tiles: vines hang under solid tiles, fences and plants stand on top.
  const spawnCols = map.spawns.map((s) => Math.floor(s.x / TILE));
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = ch(c, r);
      if (kindAt(c, r) !== K.EMPTY) continue;
      const x = c * TILE;
      const y = r * TILE;
      const onGround = standOn(c, r);
      if (k === 'v') {
        const end = ch(c, r + 1) !== 'v';
        const img = scene.add.image(x + TILE / 2, y - 1, ATLAS.other, end ? 'vine_bottom.png' : 'vine.png').setOrigin(0.5, 0);
        img.setDisplaySize(7, end ? 26 : TILE + 2);
        layer.add(img);
      } else if (k === 'f' && onGround) {
        const l = ch(c - 1, r) === 'f';
        const rr = ch(c + 1, r) === 'f';
        const frame = l && rr ? 'fenceMid.png' : l ? 'fenceRight.png' : rr ? 'fenceLeft.png' : 'fence.png';
        layer.add(scene.add.image(x, y + TILE + 2, ATLAS.other, frame).setOrigin(0, 1).setDisplaySize(TILE + 0.5, 28));
      } else if (k === 'g') {
        const gem = scene.add.image(x + TILE / 2, y + TILE / 2, ATLAS.items, `${skin.gem}.png`).setScale(0.55).setAlpha(0.9);
        layer.add(gem);
        const gl = addGlow(gem.x, gem.y, 34, GEM_COL[skin.gem] ?? 0xffffff, 0.5, 0.35, 2 + hash(c, r), 1, 1);
        gems.push({ img: gem, glow: gl, y: gem.y, dur: 1.1 + hash(c, r) * 0.4, ph: hash(c, r, 2) * 6.28 });
      } else if (skin.plant && fixed.solid[(r + 1) * COLS + c]
        && (k === 'p' || (k === '.' && hash(c, r, salt) < 0.16 && !nearSpawn(c, r, map, spawnCols)))) {
        const n = 1 + Math.floor(hash(c, r, salt + 7) * 6);
        const plant = scene.add.image(x + TILE / 2 + (hash(c, r, 3) - 0.5) * 10, y + TILE + 3, ATLAS.other, `${skin.plant}_${n}.png`);
        plant.setOrigin(0.5, 1).setScale(0.62);
        if (hash(c, r, 5) < 0.5) plant.setFlipX(true);
        layer.add(plant);
      }
    }
  }

  // Static tiles. A small overlap hides hairline seams between scaled images.
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!fixed.solid[r * COLS + c]) continue;
      const img = scene.add.image(c * TILE - 0.25, r * TILE - 0.25, ATLAS.tiles, tf(tileRole(fixed, c, r, skin.roles)));
      img.setOrigin(0).setDisplaySize(TILE + 0.5, TILE + 0.5);
      if (skin.tileTint) img.setTint(skin.tileTint);
      if (kindAt(c, r) === K.ICE) img.setTint(0xd6f1ff);
      layer.add(img);
      if (kindAt(c, r) === K.ICE && !solid(c, r - 1)) {
        layer.add(scene.add.image(c * TILE - 1, r * TILE - 3, 'm_ice').setOrigin(0).setDisplaySize(TILE + 2, TILE + 2));
      }
    }
  }

  // Inset caps mark the ends of permanent ledges. Never bake a mark onto a disappearing tile.
  const edges = scene.add.graphics();
  layer.add(edges);
  for (let r = 1; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (!solid(c, r) || solid(c, r - 1)) continue;
    for (const dir of [-1, 1]) {
      if (solid(c + dir, r) || kindAt(c + dir, r) === K.SOFT) continue;
      const x = (c + (dir > 0 ? 1 : 0)) * TILE - dir * 4, y = r * TILE + 4;
      edges.lineStyle(5, 0x192032, 0.65).lineBetween(x - dir * 12, y, x, y).lineBetween(x, y, x, y + 9);
      edges.lineStyle(2.5, 0xfff8db, 1).lineBetween(x - dir * 12, y, x, y).lineBetween(x, y, x, y + 9);
    }
  }

  // Mechanic cells.
  const dyn: { i: number; k: number; img: Phaser.GameObjects.Image; state: number; glow?: Phaser.GameObjects.Image }[] = [];
  const springs: { x: number; y: number; pad: Phaser.GameObjects.Image; t: number; glow: Phaser.GameObjects.Image }[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = kindAt(c, r);
      const x = c * TILE;
      const y = r * TILE;
      if (k === K.SOFT) {
        const l = kindAt(c - 1, r) === K.SOFT;
        const rr = kindAt(c + 1, r) === K.SOFT;
        const plank = scene.add.image(x - (l ? 1 : 0), y - 1, 'm_plank').setOrigin(0).setDisplaySize(TILE + (l ? 1 : 0) + (rr ? 1 : 0), 15);
        layer.add(plank);
      } else if (k === K.GLASS) {
        const img = scene.add.image(x, y, 'm_glass').setOrigin(0).setDisplaySize(TILE, TILE).setFlipX(c >= COLS / 2);
        layer.add(img);
        dyn.push({ i: r * COLS + c, k, img, state: -1 });
      } else if (k === K.CRATE || k === K.PHASE_R || k === K.PHASE_G) {
        const img = k === K.CRATE
          ? scene.add.image(x, y, 'm_crate')
          : scene.add.image(x, y, ATLAS.other, k === K.PHASE_R ? 'blockRed.png' : 'blockGreen.png');
        img.setOrigin(0).setDisplaySize(TILE, TILE);
        layer.add(img);
        const pg = k === K.CRATE ? undefined : addGlow(x + TILE / 2, y + TILE / 2, 46, k === K.PHASE_R ? 0xff4a4a : 0x4aff7a, 0.3, 0, 1);
        dyn.push({ i: r * COLS + c, k, img, state: -1, glow: pg });
      } else if (k === K.SPRING) {
        layer.add(scene.add.image(x, y, 'm_spring').setOrigin(0).setDisplaySize(TILE, TILE));
        const pad = scene.add.image(x + TILE / 2, y + 9, ATLAS.other, 'buttonRed.png').setOrigin(0.5, 1).setDisplaySize(TILE - 2, 12);
        layer.add(pad);
        springs.push({ x: x + TILE / 2, y, pad, t: 0, glow: addGlow(x + TILE / 2, y + 12, 30, 0xff7a4a, 0.3, 0.4, 2.4) });
      } else if (k === K.SPIKES) {
        const sp = scene.add.image(x, y + TILE + 1, ATLAS.other, 'spikesHigh.png').setOrigin(0, 1).setDisplaySize(TILE, TILE * MECH.spikeDepth);
        if (skin.tileTint) sp.setTint(0xffd0c0);
        layer.add(sp);
      }
    }
  }

  // Rising lava: a fluid surface that follows World.lavaY, drawn over the tiles.
  let lava: Phaser.GameObjects.Container | null = null;
  if (map.rules.lava) {
    lava = scene.add.container(0, WORLD_H);
    const body = scene.add.rectangle(-400, TILE * 0.55, WORLD_W + 800, WORLD_H + 400, 0xe2452c).setOrigin(0);
    lava.add(body);
    for (let c = -2; c < COLS + 2; c++) lava.add(scene.add.image(c * TILE - 0.5, 0, ATLAS.other, 'fluidRed_top.png').setOrigin(0).setDisplaySize(TILE + 1, TILE));
    const lg = scene.add.image(WORLD_W / 2, -26, 'e_glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff7a2a).setAlpha(0.12);
    lg.setScale(WORLD_W / 32 * 0.7, 3);
    lava.add(lg);
    lava.setAlpha(0.95);
    layer.add(lava);
  }

  if (!dyn.length && !springs.length && !lava && !gems.length && !pulses.length) return NO_VIEW;
  let t = 0;
  return {
    sync(w: World, realDt: number) {
      t += realDt;
      for (let i = 0; i < pulses.length; i++) {
        const p = pulses[i];
        if (p.amp > 0) p.g.alpha = p.a * (1 - p.amp + p.amp * (0.5 + 0.5 * Math.sin(t * p.speed * 2 + p.ph)));
      }
      for (let i = 0; i < gems.length; i++) {
        const g = gems[i];
        g.img.y = g.y - 3 - 3 * Math.sin((t / g.dur) * Math.PI + g.ph);
        g.glow.y = g.img.y;
      }
      const period = w.map.rules.phasePeriod;
      const toSwap = period - (w.time % period);
      const warn = toSwap < MECH.phaseWarn && w.time > DT;
      const blink = Math.sin(t * 40) > 0;
      for (const d of dyn) {
        const on = w.map.solid[d.i] === 1;
        if (d.k === K.GLASS) {
          d.img.setVisible(on);
          continue;
        }
        if (d.k === K.CRATE) {
          const hp = w.crateHp[d.i];
          if (hp !== d.state) {
            d.state = hp;
            d.img.setVisible(hp > 0);
            if (hp > 0) d.img.setTexture(hp < MECH.crateHp ? 'm_crate_cracked' : 'm_crate').setDisplaySize(TILE, TILE);
          }
          continue;
        }
        // Use actual occupancy, not just the timer: a closing cell waits for its fighter to leave.
        const red = d.k === K.PHASE_R;
        if (d.state !== w.map.solid[d.i]) {
          d.state = w.map.solid[d.i];
          if (on) d.img.setTexture(ATLAS.other, red ? 'blockRed.png' : 'blockGreen.png').clearTint();
          else d.img.setTexture('m_phase_open').setTint(red ? 0xff8b81 : 0x76ffa1);
          d.img.setDisplaySize(TILE, TILE);
        }
        const waiting = !on && red === (w.phase === 0);
        const a = on ? (warn && blink ? 0.65 : 1) : ((warn || waiting) && blink ? 1 : 0.45);
        d.img.setAlpha(a);
        if (d.glow) d.glow.alpha = a * (on ? 0.3 : 0.12);
      }
      for (const s of springs) {
        s.t = Math.max(0, s.t - realDt);
        const k = s.t / 0.25;
        s.pad.y = s.y + 9 - Math.sin(k * Math.PI) * 10;
        s.glow.alpha = 0.3 + (s.t > 0 ? 0.5 * (s.t / 0.25) : 0);
        s.pad.setFrame(s.t > 0.18 ? 'buttonRed_pressed.png' : 'buttonRed.png').setDisplaySize(TILE - 2, s.t > 0.18 ? 8 : 12);
      }
      if (lava) lava.y = w.lavaY - 14 + Math.sin(t * 2.2) * 2;
    },
    spring(x: number, y: number) {
      let best = springs[0];
      for (const s of springs) if (Math.hypot(s.x - x, s.y - y) < Math.hypot(best.x - x, best.y - y)) best = s;
      if (best) best.t = 0.25;
    },
  };
}

function nearSpawn(c: number, r: number, map: MapData, spawnCols: number[]): boolean {
  return map.spawns.some((s, i) => Math.abs(spawnCols[i] - c) <= 1 && Math.abs(Math.floor(s.y / TILE) - r) <= 1);
}
