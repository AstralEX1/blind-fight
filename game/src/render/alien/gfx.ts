// A small drawing interface shared by Phaser Graphics (in the game) and a Canvas 2D adapter (builder thumbnails).
// Only the calls the alien and cosmetic drawing code makes. Phaser.GameObjects.Graphics satisfies it as it is.

export interface Gfx {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  fillCircle(x: number, y: number, r: number): unknown;
  strokeCircle(x: number, y: number, r: number): unknown;
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): unknown;
  fillRect(x: number, y: number, w: number, h: number): unknown;
  lineBetween(x0: number, y0: number, x1: number, y1: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
  fillPath(): unknown;
  strokePath(): unknown;
}

const css = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

/** Same calls on a CanvasRenderingContext2D (used for the tile thumbnails of the builder). */
export class CanvasGfx implements Gfx {
  private fill = '#fff';
  private line = '#fff';
  private lw = 1;
  constructor(private c: CanvasRenderingContext2D) {}
  fillStyle(color: number, alpha = 1): void { this.fill = css(color, alpha); }
  lineStyle(width: number, color: number, alpha = 1): void { this.lw = width; this.line = css(color, alpha); }
  fillCircle(x: number, y: number, r: number): void { const c = this.c; c.fillStyle = this.fill; c.beginPath(); c.arc(x, y, Math.max(0, r), 0, Math.PI * 2); c.fill(); }
  strokeCircle(x: number, y: number, r: number): void { const c = this.c; c.strokeStyle = this.line; c.lineWidth = this.lw; c.beginPath(); c.arc(x, y, Math.max(0, r), 0, Math.PI * 2); c.stroke(); }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): void {
    const c = this.c; c.fillStyle = this.fill; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.lineTo(x2, y2); c.closePath(); c.fill();
  }
  fillRect(x: number, y: number, w: number, h: number): void { this.c.fillStyle = this.fill; this.c.fillRect(x, y, w, h); }
  lineBetween(x0: number, y0: number, x1: number, y1: number): void {
    const c = this.c; c.strokeStyle = this.line; c.lineWidth = this.lw; c.lineCap = 'butt'; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  }
  beginPath(): void { this.c.beginPath(); }
  moveTo(x: number, y: number): void { this.c.moveTo(x, y); }
  lineTo(x: number, y: number): void { this.c.lineTo(x, y); }
  closePath(): void { this.c.closePath(); }
  fillPath(): void { this.c.fillStyle = this.fill; this.c.fill(); }
  strokePath(): void { const c = this.c; c.strokeStyle = this.line; c.lineWidth = this.lw; c.lineJoin = 'round'; c.stroke(); }
}
