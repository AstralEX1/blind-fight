import Phaser from 'phaser';
import { WORLD_H } from '../../sim/constants';
import type { PropState } from '../../sim/props';
import { SHADOW_LEN, mix } from './shadows';

// Dynamic ROUNDS shadow wedges for moving parts (research/18b 2.3: "moving blocks move their shadows").
// Same light point and the same gradient as the baked mask (shadows.ts): dark at the block, ~55 % to white at 0.7 of
// the length, white at the end. One Graphics object, MULTIPLY, under the tiles: per body only the edges that face away
// from the light are extruded (2 quads per edge, 4 triangles), so a wedge never overlaps itself. ~10 bodies = ~80
// triangles per frame, one batch.

const FAR = SHADOW_LEN + 60;
const MID = FAR * 0.7;

export class PropShadows {
  private dark = 0x404050;
  private mid = 0x9090a0;

  constructor(readonly g: Phaser.GameObjects.Graphics) {
    // Unblurred moving wedges read harder than the blurred baked mask: a little lighter keeps both one family.
    g.setAlpha(0.8);
  }

  setColor(dark: number): void {
    this.dark = dark;
    this.mid = mix(dark, 0xffffff, 0.55);
  }

  /** Redraws all wedges. `L`: the map light (world px); `offY`: map scroll offset. */
  draw(props: PropState | undefined, L: [number, number], offY: number): void {
    const g = this.g;
    g.clear();
    g.y = offY;
    if (!props) return;
    for (const b of props.bodies) {
      if (!b.alive || b.y - b.hh > WORLD_H) continue;
      this.box(b.x - b.hw, b.y - b.hh, b.x + b.hw, b.y + b.hh, L);
    }
    for (const s of props.saws) this.disc(s.x, s.y, s.r * 0.8, L);
    for (const s of props.balls) this.disc(s.x, s.y, s.r * 0.6, L);
  }

  private box(x0: number, y0: number, x1: number, y1: number, L: [number, number]): void {
    const lx = L[0], ly = L[1];
    // Outward normal . (edge midpoint - light) > 0: the edge faces away from the light and bounds the wedge.
    if (y1 > ly) this.edge(x0, y1, x1, y1, L); // bottom
    if (y0 < ly) this.edge(x1, y0, x0, y0, L); // top (light below the block: never on our maps, kept for safety)
    if (x0 < lx) this.edge(x0, y0, x0, y1, L); // left face looks away when the light is to its right
    if (x1 > lx) this.edge(x1, y1, x1, y0, L); // right face looks away when the light is to its left
  }

  private disc(cx: number, cy: number, r: number, L: [number, number]): void {
    let dx = cx - L[0], dy = cy - L[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    this.edge(cx - dy * r, cy + dx * r, cx + dy * r, cy - dx * r, L);
  }

  /** Two gradient quads extruded from segment (ax, ay)-(bx, by) away from the light. */
  private edge(ax: number, ay: number, bx: number, by: number, L: [number, number]): void {
    let ux = ax - L[0], uy = ay - L[1];
    let ud = Math.hypot(ux, uy) || 1;
    ux /= ud; uy /= ud;
    let vx = bx - L[0], vy = by - L[1];
    ud = Math.hypot(vx, vy) || 1;
    vx /= ud; vy /= ud;
    const g = this.g, D = this.dark, M = this.mid, W = 0xffffff;
    const amx = ax + ux * MID, amy = ay + uy * MID, bmx = bx + vx * MID, bmy = by + vy * MID;
    const afx = ax + ux * FAR, afy = ay + uy * FAR, bfx = bx + vx * FAR, bfy = by + vy * FAR;
    g.fillGradientStyle(D, D, M, M, 1);
    g.fillTriangle(ax, ay, bx, by, bmx, bmy);
    g.fillGradientStyle(D, M, M, M, 1);
    g.fillTriangle(ax, ay, bmx, bmy, amx, amy);
    g.fillGradientStyle(M, M, W, W, 1);
    g.fillTriangle(amx, amy, bmx, bmy, bfx, bfy);
    g.fillGradientStyle(M, W, W, W, 1);
    g.fillTriangle(amx, amy, bfx, bfy, afx, afy);
  }
}
