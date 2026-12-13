import Phaser from 'phaser';

// Phaser's Graphics fills every path (fillCircle, arcs, rounded rects, fillPath) with Earcut, a general polygon
// triangulator: about 5 % of a match's CPU, because the fighters redraw their circles every frame. A convex polygon
// needs no search, a triangle fan covers exactly the same area. Concave or self-crossing paths and per-corner tints go
// to Phaser's own code, so the picture does not change; only the triangle split inside a shape does.

type Run = (this: Node, dc: unknown, m: unknown, sub: unknown, path: { x: number; y: number }[], tl: number, tr: number, bl: number, detail: number, lighting: boolean) => void;
interface Node { run: Run; onRunBegin(dc: unknown): void; onRunEnd(dc: unknown): void }

const fanCache: number[][] = [];

/** True when the closed polygon (flat x,y list) is simple and convex: one turn direction and at most two direction changes per axis. */
function convex(p: number[], n: number): boolean {
  let sign = 0;
  let sx = 0, sy = 0; // sign changes of dx, dy around the loop
  let px = 0, py = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2, c = ((i + 2) % n) * 2;
    const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1];
    const ex = p[c] - p[b], ey = p[c + 1] - p[b + 1];
    const cr = dx * ey - dy * ex;
    if (cr > 1e-9 || cr < -1e-9) {
      const s = cr > 0 ? 1 : -1;
      if (sign === 0) sign = s; else if (s !== sign) return false;
    }
    if (dx !== 0) { const s = dx > 0 ? 1 : -1; if (px !== 0 && s !== px) sx++; px = s; }
    if (dy !== 0) { const s = dy > 0 ? 1 : -1; if (py !== 0 && s !== py) sy++; py = s; }
  }
  return sign !== 0 && sx <= 2 && sy <= 2;
}

export function installFastFill(): void {
  const proto = (Phaser.Renderer.WebGL.RenderNodes as unknown as { FillPath?: { prototype: Node } }).FillPath?.prototype;
  if (!proto || (proto as unknown as { __fast?: boolean }).__fast) return;
  (proto as unknown as { __fast: boolean }).__fast = true;
  const orig = proto.run;
  (proto as unknown as { __orig: Run }).__orig = orig;
  proto.run = function (this: Node, dc, m, sub, path, tl, tr, bl, detail, lighting) {
    const len = path.length;
    if (len < 3 || tl !== tr || tl !== bl) return orig.call(this, dc, m, sub, path, tl, tr, bl, detail, lighting);
    const mat = m as { getX(x: number, y: number): number; getY(x: number, y: number): number };
    const poly: number[] = [];
    const d = detail ?? 0;
    let k = 0;
    for (let i = 0; i < len; i++) {
      const pt = path[i];
      const x = mat.getX(pt.x, pt.y), y = mat.getY(pt.x, pt.y);
      if (i > 0 && i < len - 1 && Math.abs(x - poly[k - 2]) <= d && Math.abs(y - poly[k - 1]) <= d) continue;
      poly[k++] = x; poly[k++] = y;
    }
    const n = k / 2;
    if (n < 3 || !convex(poly, n)) return orig.call(this, dc, m, sub, path, tl, tr, bl, detail, lighting);
    this.onRunBegin(dc);
    let fan = fanCache[n];
    if (!fan) {
      fan = fanCache[n] = [];
      for (let i = 1; i + 1 < n; i++) fan.push(0, i, i + 1);
    }
    const colors: number[] = new Array(n).fill(tl);
    (sub as { batch(dc: unknown, idx: number[], v: number[], c: number[], l: boolean): void }).batch(dc, fan, poly, colors, lighting);
    this.onRunEnd(dc);
  };
}
