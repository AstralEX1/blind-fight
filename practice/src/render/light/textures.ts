import Phaser from 'phaser';
import { WORLD_H, WORLD_W } from '../../sim/constants';

// Run-time textures for the lighting stack (all generated, no assets). Created only if missing; `rebakeAll` redraws them
// after a WebGL context restore (the canvas is the source of truth, the GL copy is re-uploaded by refresh()).

type Draw = (c: CanvasRenderingContext2D, w: number, h: number) => void;
const registry = new Map<string, { w: number; h: number; draw: Draw }>();

export const TEX = {
  glow: 'lt_glow',
  ray: 'lt_ray',
  ring: 'lt_ringdisp',
  shad: 'lt_shad',
  blob: 'lt_blob',
  amb: 'lt_amb',
  shadow: 'lt_shadow',
  white: 'lt_white',
} as const;

/** Creates a canvas texture once (no-op if the key exists) and remembers how to redraw it. */
export function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: Draw): Phaser.Textures.CanvasTexture {
  registry.set(key, { w, h, draw });
  if (scene.textures.exists(key)) return scene.textures.get(key) as Phaser.Textures.CanvasTexture;
  const t = scene.textures.createCanvas(key, w, h)!;
  draw(t.getContext(), w, h);
  t.refresh();
  return t;
}

/** Like canvasTex but always redraws now (textures whose content changes per map). */
export function paintTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: Draw): Phaser.Textures.CanvasTexture {
  const t = canvasTex(scene, key, w, h, draw);
  const c = t.getContext();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  draw(c, w, h);
  t.refresh();
  return t;
}

/** Redraws every registered texture (context restore). */
export function rebakeAll(scene: Phaser.Scene): void {
  for (const [key, r] of registry) {
    if (!scene.textures.exists(key)) continue;
    const t = scene.textures.get(key) as Phaser.Textures.CanvasTexture;
    const c = t.getContext();
    c.clearRect(0, 0, r.w, r.h);
    r.draw(c, r.w, r.h);
    t.refresh();
  }
}

export function ensureLightTextures(scene: Phaser.Scene): void {
  // Soft radial: multi-stop falloff (a 2-stop gradient reads as a flat disc).
  canvasTex(scene, TEX.glow, 128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [s, a] of [[0, 1], [0.1, 0.72], [0.2, 0.5], [0.35, 0.27], [0.5, 0.13], [0.7, 0.04], [1, 0]]) g.addColorStop(s, `rgba(255,255,255,${a})`);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  // God ray: gaussian across, fades toward the far end.
  canvasTex(scene, TEX.ray, 64, 256, (c, w, h) => {
    const d = c.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x - w / 2) / (w * 0.3);
        const a = Math.exp(-u * u) * Math.pow(1 - y / h, 1.3);
        const i = (y * w + x) * 4;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
        d.data[i + 3] = Math.round(a * 255);
      }
    }
    c.putImageData(d, 0, 0);
  });
  // Shock displacement map: neutral grey, ring where rg = 0.5 + 0.5 * outward direction (opaque).
  canvasTex(scene, TEX.ring, 256, 256, (c, n) => {
    const d = c.createImageData(n, n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const dx = (x - n / 2) / (n / 2);
        const dy = (y - n / 2) / (n / 2);
        const r = Math.hypot(dx, dy) || 1e-4;
        const u = (r - 0.72) / 0.16;
        const p = Math.exp(-u * u) * (r < 1 ? 1 : 0);
        const i = (y * n + x) * 4;
        d.data[i] = Math.round(128 + 127 * (dx / r) * p);
        d.data[i + 1] = Math.round(128 + 127 * (dy / r) * p);
        d.data[i + 2] = 128;
        d.data[i + 3] = 255;
      }
    }
    c.putImageData(d, 0, 0);
  });
  // Character shadow: a soft capsule that starts at the top (strong) and fades along its length.
  canvasTex(scene, TEX.shad, 64, 128, (c, w, h) => {
    const d = c.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x - w / 2) / (w * 0.34);
        const a = Math.exp(-u * u * 1.4) * Math.pow(1 - y / h, 1.2) * Math.min(1, y / 6 + 0.35);
        const i = (y * w + x) * 4;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
        d.data[i + 3] = Math.round(a * 255);
      }
    }
    c.putImageData(d, 0, 0);
  });
  // Floor blob: flat soft ellipse.
  canvasTex(scene, TEX.blob, 64, 32, (c) => {
    c.translate(32, 16);
    c.scale(1, 0.5);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.7)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(-32, -32, 64, 64);
  });
  // Per-map textures (repainted by bake via paintTex): created here so images made before the first bake have a frame.
  canvasTex(scene, TEX.amb, 160, 90, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  canvasTex(scene, TEX.shadow, WORLD_W * 0.5, WORLD_H * 0.5, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  canvasTex(scene, TEX.white, 4, 4, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 4, 4);
  });
}
