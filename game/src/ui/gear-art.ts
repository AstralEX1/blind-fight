import { type Look, type Slot } from '../render/alien/cosmetics';
import {
  Pen, artFx, drawBackArt, drawBodyArt, drawFaceArt, drawHandArt, drawHatArt, drawMouthArt,
} from '../render/alien/cosmetics-art';
import { CanvasGfx, type Gfx } from '../render/alien/gfx';
import { SKINS, skinById } from '../render/alien/skins';

const idle = artFx(undefined, 1, false);
const wings = new Set(['angel', 'bat', 'fairy', 'dragon']);

function paint(g: Gfx, look: Look, slot: Slot): void {
  const id = look[slot];
  const pen = (side = 1, offset = 0) => new Pen(g, offset, 0, 0, -1, side, 1, false, look.tint?.[slot]);
  switch (slot) {
    case 'hat': return drawHatArt(pen(), id, idle);
    case 'face': return drawFaceArt(pen(), id, idle, skinById(look.skin) ?? SKINS[0]);
    case 'mouth': return drawMouthArt(pen(), id, idle, skinById(look.skin) ?? SKINS[0]);
    case 'body': return drawBodyArt(pen(), id, idle);
    case 'hands': return drawHandArt(pen(), id, idle, false);
    case 'back':
      if (!wings.has(id)) return drawBackArt(pen(), id, idle);
      // In combat we see a single wing in profile. Join the pair at the shoulder for the front view.
      for (const side of [-1, 1]) drawBackArt(pen(side, side * 6.4), id, idle);
  }
}

// Trace the real artwork in its own coordinates. Ribbons, glasses, gloves and capes have
// very different scales and attachment points. No pixel readback or per-item crop table.
class Outline implements Gfx {
  left = Infinity; top = Infinity; right = -Infinity; bottom = -Infinity;
  private paths = new Map<number, Path2D>();
  private path?: Path2D;
  private radius = 0;
  private point(x: number, y: number, r = this.radius): void {
    this.left = Math.min(this.left, x - r); this.right = Math.max(this.right, x + r);
    this.top = Math.min(this.top, y - r); this.bottom = Math.max(this.bottom, y + r);
  }
  lineStyle(width: number, _color: number, alpha = 1): void {
    if (!alpha) { this.path = undefined; return; }
    this.radius = width / 2;
    if (!this.paths.has(width)) this.paths.set(width, new Path2D());
    this.path = this.paths.get(width);
  }
  fillStyle(color: number, alpha = 1): void { this.lineStyle(0, color, alpha); }
  fillCircle(x: number, y: number, r: number): void {
    if (!this.path) return;
    this.point(x, y, r + this.radius);
    this.path.moveTo(x + r, y);
    this.path.arc(x, y, r, 0, 2 * Math.PI);
  }
  strokeCircle = this.fillCircle;
  beginPath(): void {}
  moveTo(x: number, y: number): void { if (this.path) { this.point(x, y); this.path.moveTo(x, y); } }
  lineTo(x: number, y: number): void { if (this.path) { this.point(x, y); this.path.lineTo(x, y); } }
  closePath(): void { this.path?.closePath(); }
  fillPath(): void {}
  strokePath(): void {}
  lineBetween(x: number, y: number, u: number, v: number): void { this.moveTo(x, y); this.lineTo(u, v); }
  fillTriangle(x: number, y: number, u: number, v: number, a: number, b: number): void {
    this.lineBetween(x, y, u, v); this.lineTo(a, b); this.closePath();
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.lineBetween(x, y, x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath();
  }
  stroke(ctx: CanvasRenderingContext2D, color: string, rim: number): void {
    ctx.strokeStyle = color;
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [width, path] of this.paths) {
      ctx.lineWidth = width + 2 * rim;
      ctx.stroke(path);
    }
  }
}

export function drawGearArt(cv: HTMLCanvasElement, look: Look, slot: Slot): void {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const frame = new Outline();
  paint(frame, look, slot);
  const span = Math.max(frame.right - frame.left, frame.bottom - frame.top);
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!(span > 0)) return;
  const scale = Math.min(cv.width, cv.height) * 0.80 / span;
  ctx.save();
  ctx.translate(cv.width / 2, cv.height * 0.485);
  ctx.scale(scale, scale);
  ctx.translate(-(frame.left + frame.right) / 2, -(frame.top + frame.bottom) / 2);
  // A light sticker edge keeps even the darkest swatches legible on the purple tiles.
  ctx.translate(0, span * 0.035);
  frame.stroke(ctx, '#100d2a', span * 0.032);
  ctx.translate(0, -span * 0.035);
  frame.stroke(ctx, '#f4efff', span * 0.019);
  paint(new CanvasGfx(ctx), look, slot);
  ctx.restore();
}
