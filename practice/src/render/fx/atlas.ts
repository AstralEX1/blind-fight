import Phaser from 'phaser';

// One generated canvas atlas for every FX sprite (particles, tracers, muzzle flash, decal stamps, ambient).
// One texture = Phaser can batch all FX images into very few draw calls. Sprites use white for tint, with a baked dark keyline on the contact marks.

export const ATLAS = 'fx_atlas';

/** Frame name, cell rectangle, and the shape size the render code assumes (see fx.ts). */
export const F = {
  dot: 'dot', // disc, radius 15 in a 32 cell
  soft: 'soft', // soft disc (smoke), radius 16
  rect: 'rect', // 8x8 square (shells, chunks)
  streak: 'streak', // 64x8 capsule, alpha 0 at the tail (left) -> 1 at the head (right); origin (1, 0.5)
  glow: 'glow', // radial glow, radius 32
  ring: 'ring', // ring, radius 29, line 3
  star: 'star', // 4-point star, radius 31
  contact: 'contact', // asymmetric, open-center impact marks pointing along +x
  wing: 'wing', // one gilded Phoenix wing, mirrored about the inner end
  wave: 'wave', // one 30-degree crest. Twelve form the outline of a Shockwave
  arc: 'arc', // crescent bulging to +x, outer radius 30
  cone: 'cone', // muzzle cone 64x32, apex at x=0; origin (0, 0.5)
  shard: 'shard', // flat irregular triangle in a 32 cell (shards, wood, glass)
  comet: 'comet', // bullet: round head (radius 9) at x=53, tail tapering to x=2, alpha ramps up to the head; origin at the head
  muzzle: 'muzzle', // lumpy teardrop (Stick Fight muzzle blob), 64x32, apex at the left; origin (0.08, 0.5)
  cap: 'cap', // stadium 58x20 (flame spikes), rounded ends; origin at the left end centre
  lump0: 'lump0', // flat lumpy blob (fireball, smoke, paint), radius ~26 in a 64 cell; three variants
  lump1: 'lump1',
  lump2: 'lump2',
  ring2: 'ring2', // thick ring, radius 29, line 5 (shield bubble)
  glowo: 'glowo', // annular glow: dark centre, peak at 0.42 of the radius (soft ramp outside a fireball)
  glow2: 'glow2', // wide soft glow, slow falloff (halo bloom)
  ringd: 'ringd', // dashed ring, radius 58, 10 dashes, line 5 (ROUNDS shockwave ring)
} as const;
export type FrameName = (typeof F)[keyof typeof F];

const CELLS: Record<FrameName, [number, number, number, number]> = {
  dot: [0, 0, 32, 32],
  soft: [32, 0, 32, 32],
  rect: [64, 0, 8, 8],
  streak: [80, 0, 64, 8],
  shard: [148, 0, 32, 32],
  comet: [184, 0, 64, 24],
  glow: [0, 32, 64, 64],
  ring: [64, 32, 64, 64],
  star: [128, 32, 64, 64],
  contact: [0, 256, 64, 64],
  wing: [64, 256, 64, 64],
  wave: [192, 96, 64, 32],
  arc: [192, 32, 64, 64],
  cone: [0, 96, 64, 32],
  muzzle: [64, 96, 64, 32],
  cap: [128, 96, 64, 32],
  lump0: [0, 128, 64, 64],
  lump1: [64, 128, 64, 64],
  lump2: [128, 128, 64, 64],
  ring2: [192, 128, 64, 64],
  glowo: [0, 192, 64, 64],
  glow2: [64, 192, 64, 64],
  ringd: [128, 192, 128, 128],
};

/** Origin per frame (default centre). */
export const ORIGIN: Partial<Record<FrameName, [number, number]>> = {
  streak: [1, 0.5],
  cone: [0, 0.5],
  comet: [53 / 64, 0.5],
  muzzle: [0.08, 0.5],
  cap: [14 / 64, 0.5],
  wing: [7 / 64, 45 / 64],
};

export const ATLAS_W = 256;
export const ATLAS_H = 320;

/** Flat lumpy blob: a base disc plus bumps at fixed pseudo-random angles (hard edge, like the Stick Fight fireball). */
function lump(c: CanvasRenderingContext2D, cx: number, cy: number, seed: number): void {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  c.beginPath();
  c.arc(cx, cy, 19.5, 0, Math.PI * 2);
  c.fill();
  const n = 5 + (seed % 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (r() - 0.5) * 0.7;
    const d = 12 + r() * 6;
    const rad = 7 + r() * 5.5;
    c.beginPath();
    c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad, 0, Math.PI * 2);
    c.fill();
  }
}

export function ensureAtlas(scene: Phaser.Scene): void {
  if (scene.textures.exists(ATLAS)) return;
  const tex = scene.textures.createCanvas(ATLAS, ATLAS_W, ATLAS_H);
  if (!tex) return;
  const c = tex.getContext();
  c.clearRect(0, 0, ATLAS_W, ATLAS_H);
  c.fillStyle = '#fff';
  c.strokeStyle = '#fff';

  // dot
  c.beginPath(); c.arc(16, 16, 15, 0, Math.PI * 2); c.fill();
  // soft disc
  let g = c.createRadialGradient(48, 16, 0, 48, 16, 15.5);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(32, 0, 32, 32);
  // rect
  c.fillStyle = '#fff'; c.fillRect(65, 1, 6, 6);
  // streak: tapered capsule, transparent tail -> solid head
  const sg = c.createLinearGradient(81, 0, 143, 0);
  sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.6, 'rgba(255,255,255,0.75)'); sg.addColorStop(1, 'rgba(255,255,255,1)');
  c.fillStyle = sg;
  c.beginPath(); c.moveTo(81, 4); c.lineTo(140, 1.2); c.arc(140, 4, 2.8, -Math.PI / 2, Math.PI / 2); c.lineTo(81, 4); c.closePath(); c.fill();
  // shard: flat irregular triangle
  c.fillStyle = '#fff';
  c.beginPath(); c.moveTo(151, 27); c.lineTo(172, 4); c.lineTo(178, 28); c.closePath(); c.fill();
  // comet: round head, concave tapered tail that fades toward the tip (ROUNDS bullet)
  const cg = c.createLinearGradient(186, 0, 242, 0);
  cg.addColorStop(0, 'rgba(255,255,255,0)'); cg.addColorStop(0.45, 'rgba(255,255,255,0.45)'); cg.addColorStop(0.85, 'rgba(255,255,255,1)');
  c.fillStyle = cg;
  c.beginPath();
  c.moveTo(186, 12);
  c.quadraticCurveTo(212, 10.4, 235, 3.6);
  c.arc(237, 12, 9, -1.35, 1.35);
  c.quadraticCurveTo(212, 13.6, 186, 12);
  c.closePath(); c.fill();
  // glow
  g = c.createRadialGradient(32, 64, 0, 32, 64, 31);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(0.6, 'rgba(255,255,255,0.15)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 32, 64, 64);
  // ring
  c.lineWidth = 3; c.beginPath(); c.arc(96, 64, 29, 0, Math.PI * 2); c.stroke();
  // star: 4 thin spikes
  c.fillStyle = '#fff';
  c.beginPath();
  const sx = 160, sy = 64;
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? 31 : 5;
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const x = sx + Math.cos(a) * r, y = sy + Math.sin(a) * r;
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.closePath(); c.fill();
  // arc: crescent (outer disc minus a disc shifted to -x)
  c.save();
  c.beginPath(); c.rect(192, 32, 64, 64); c.clip();
  c.beginPath(); c.arc(224, 64, 30, 0, Math.PI * 2); c.fill();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath(); c.arc(212, 64, 28, 0, Math.PI * 2); c.fill();
  c.restore();
  // muzzle cone: narrow apex at the barrel, wide rounded flame, soft edges
  c.save();
  c.beginPath(); c.rect(0, 96, 64, 32); c.clip();
  const cog = c.createLinearGradient(0, 0, 64, 0);
  cog.addColorStop(0, 'rgba(255,255,255,1)'); cog.addColorStop(0.7, 'rgba(255,255,255,0.95)'); cog.addColorStop(1, 'rgba(255,255,255,0.2)');
  c.fillStyle = cog;
  c.beginPath(); c.moveTo(1, 112); c.lineTo(44, 99); c.quadraticCurveTo(63, 112, 44, 125); c.closePath(); c.fill();
  c.restore();

  // muzzle blob: flat lumpy teardrop, narrow at the barrel, bulging cloud ahead (Stick Fight, research/14a 3a)
  c.fillStyle = '#fff';
  for (const [x, y, r] of [[8, 16, 3.5], [15, 16, 6], [27, 16, 10.5], [40, 13.5, 8], [48, 18.5, 7], [54, 14, 5.5], [58, 17.5, 3.5], [36, 21.5, 5]]) {
    c.beginPath(); c.arc(64 + x, 96 + y, r, 0, Math.PI * 2); c.fill();
  }
  // cap: stadium (flame spike)
  c.beginPath();
  c.moveTo(142, 106); c.lineTo(178, 106); c.arc(178, 116, 10, -Math.PI / 2, Math.PI / 2); c.lineTo(142, 126); c.arc(142, 116, 10, Math.PI / 2, Math.PI * 1.5);
  c.closePath(); c.fill();
  // lumps (three variants)
  lump(c, 32, 160, 7); lump(c, 96, 160, 12); lump(c, 160, 160, 33);
  // ring2: thick ring
  c.lineWidth = 5; c.beginPath(); c.arc(224, 160, 28.5, 0, Math.PI * 2); c.stroke();
  // glowo: annular glow, peak at 0.42 of the radius
  g = c.createRadialGradient(32, 224, 0, 32, 224, 31.5);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.22, 'rgba(255,255,255,0.06)'); g.addColorStop(0.42, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.25)'); g.addColorStop(0.8, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 192, 64, 64);
  // glow2: wide soft glow
  g = c.createRadialGradient(96, 224, 0, 96, 224, 31.5);
  for (const [s, a] of [[0, 1], [0.12, 0.72], [0.28, 0.4], [0.5, 0.17], [0.75, 0.05], [1, 0]]) g.addColorStop(s, `rgba(255,255,255,${a})`);
  c.fillStyle = g; c.fillRect(64, 192, 64, 64);
  // ringd: dashed ring (10 dashes)
  c.lineWidth = 5; c.setLineDash([24, 12.44]); c.beginPath(); c.arc(192, 256, 58, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);

  // Leave the center clear so the fighter and the point of contact stay legible on bright and dark maps.
  c.save();
  c.translate(32, 288);
  c.setLineDash([]);
  c.lineWidth = 3;
  c.lineJoin = 'round';
  c.strokeStyle = '#12152a';
  c.fillStyle = '#fff';
  for (const [a, length, width] of [[0, 29, 4], [-0.82, 28, 3.5], [0.98, 25, 3.5], [-2.02, 22, 3], [2.12, 19, 3]]) {
    c.save(); c.rotate(a);
    c.beginPath(); c.moveTo(10, -width); c.lineTo(length, -1); c.lineTo(12, width); c.closePath();
    c.stroke(); c.fill();
    c.restore();
  }
  c.restore();

  // Short curved segments keep a large shockwave sharp instead of stretching a low-resolution circle.
  c.save();
  c.translate(192, 96);
  c.lineJoin = 'round';
  c.lineWidth = 2;
  c.strokeStyle = '#151932';
  c.fillStyle = '#fff';
  c.beginPath();
  c.moveTo(3, 20); c.quadraticCurveTo(13, 17, 26, 16);
  c.lineTo(32, 10); c.lineTo(38, 16); c.quadraticCurveTo(51, 17, 61, 20);
  c.quadraticCurveTo(32, 18, 3, 20); c.closePath();
  c.stroke(); c.fill();
  c.restore();

  // A folded fan of three hooked feathers. The white leading edge stays visible against lava.
  c.save();
  c.translate(64, 256);
  c.lineJoin = 'round';
  c.lineWidth = 4;
  c.strokeStyle = '#411d30';
  const gold = c.createLinearGradient(0, 8, 0, 48);
  gold.addColorStop(0, '#fffbd6');
  gold.addColorStop(0.56, '#ffce47');
  gold.addColorStop(1, '#ff6e26');
  c.fillStyle = gold;
  c.beginPath();
  c.moveTo(7, 45);
  c.bezierCurveTo(10, 27, 32, 28, 58, 5);
  c.quadraticCurveTo(56, 18, 37, 30);
  c.lineTo(56, 23);
  c.quadraticCurveTo(50, 36, 31, 40);
  c.lineTo(46, 40);
  c.quadraticCurveTo(33, 53, 7, 45);
  c.closePath(); c.stroke(); c.fill();
  c.fillStyle = '#fffce0';
  c.beginPath(); c.moveTo(10, 43); c.quadraticCurveTo(16, 32, 33, 31); c.lineTo(18, 41); c.closePath(); c.fill();
  c.restore();

  tex.refresh();
  for (const name of Object.keys(CELLS) as FrameName[]) {
    const [x, y, w, h] = CELLS[name];
    tex.add(name, 0, x, y, w, h);
  }
}
