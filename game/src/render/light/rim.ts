import Phaser from 'phaser';
import { COLS, ROWS, TILE, WORLD_H, WORLD_W } from '../../sim/constants';
import { K, MapData } from '../../sim/map';

// Rim light: the block edges that face the map's key light catch it, so platforms read against a dark backdrop
// (research/18b section 4 "depth tricks": 1-2 px light on top edges; research/18a: lava lights platform undersides,
// SF lava pack undersides are ~35 % lighter than the tops).
// - Top edges: a thin bright line plus a short soft fall-off down the face.
// - Side edges that face the light: a weaker line (stronger the more the light comes from the side).
// - An edge in the shadow of another block gets nothing: a ray from the edge to the light that hits a solid cell
//   means the edge is shadowed (the same light and blocks as the baked shadows in shadows.ts).
// - Lava worlds: bottom edges get a warm glow from below, stronger near the floor.
// One Graphics object (ADD), rebuilt once per map (tens of quads); per frame only its y moves (map arrival).

/** Static cells that get a rim (crates, phase blocks and crumble blocks move or vanish, so no baked rim). */
function rimKind(k: number): boolean {
  return k === K.SOLID || k === K.ICE || k === K.BELT_L || k === K.BELT_R || k === K.SPRING;
}

/** Cells that cover an edge (a crate on a block hides the block's top). */
function covers(k: number): boolean {
  return rimKind(k) || k === K.CRATE || k === K.PHASE_R || k === K.PHASE_G || k === K.CRUMBLE || k === K.SOFT;
}

/** Cells that block the light. */
function blocks(k: number): boolean {
  return rimKind(k);
}

export interface RimLook {
  /** Key light position (world units). */
  light: [number, number];
  /** Rim colour (the key light colour). */
  color: number;
  /** Peak alpha of the top line (ADD). */
  alpha: number;
  /** Under-glow colour for lava worlds, or -1 for none. */
  under: number;
}

const STEP = 8;

export class Rim {
  readonly g: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene) {
    this.g = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
  }

  bake(map: MapData, r: RimLook): void {
    const g = this.g;
    g.clear();
    const kind = map.kind;
    const at = (row: number, col: number): number => (row < 0 || row >= ROWS || col < 0 || col >= COLS ? K.EMPTY : kind[row * COLS + col]);
    const [lx, ly] = r.light;
    this.lastLx = lx;
    const lit = (px: number, py: number): boolean => {
      const dx = lx - px, dy = ly - py;
      const len = Math.hypot(dx, dy);
      const sx = (dx / len) * STEP, sy = (dy / len) * STEP;
      let x = px, y = py;
      for (let i = 0; i < 400 && y >= 0; i++) {
        x += sx; y += sy;
        if (y < 0 || x < 0 || x >= WORLD_W) break;
        if (blocks(at(Math.floor(y / TILE), Math.floor(x / TILE)))) return false;
      }
      return true;
    };
    const col = r.color, a = r.alpha;

    // top edges, merged into runs of lit cells
    for (let row = 1; row < ROWS; row++) {
      let run0 = -1;
      for (let c = 0; c <= COLS; c++) {
        const k = c < COLS ? at(row, c) : K.EMPTY;
        const edge = c < COLS && (rimKind(k) || k === K.SOFT) && !covers(at(row - 1, c)) && lit(c * TILE + TILE / 2, row * TILE - 3);
        if (edge && run0 < 0) run0 = c;
        if (!edge && run0 >= 0) {
          this.top(run0 * TILE, c * TILE, row * TILE, col, a * this.falloff(((run0 + c) / 2) * TILE));
          run0 = -1;
        }
      }
    }

    // side edges that face the light
    for (let c = 1; c < COLS - 1; c++) {
      for (const side of [-1, 1]) {
        const ex = side < 0 ? c * TILE : (c + 1) * TILE;
        if ((side < 0 && lx >= ex) || (side > 0 && lx <= ex)) continue;
        let run0 = -1;
        for (let row = 0; row <= ROWS; row++) {
          let edge = false;
          if (row < ROWS && rimKind(at(row, c)) && !covers(at(row, c + side))) {
            const py = row * TILE + TILE / 2;
            edge = lit(ex + side * 3, py);
          }
          if (edge && run0 < 0) run0 = row;
          if (!edge && run0 >= 0) {
            const my = ((run0 + row) / 2) * TILE;
            const s = Math.abs(lx - ex) / Math.hypot(lx - ex, ly - my);
            this.side(ex, run0 * TILE, row * TILE, side, col, a * Math.min(0.8, 0.25 + s) * this.falloff(ex));
            run0 = -1;
          }
        }
      }
    }

    // lava worlds: undersides lit from below
    if (r.under >= 0) {
      for (let row = 0; row < ROWS - 1; row++) {
        let run0 = -1;
        for (let c = 0; c <= COLS; c++) {
          const k = c < COLS ? at(row, c) : K.EMPTY;
          const edge = c < COLS && (rimKind(k) || k === K.SOFT) && !covers(at(row + 1, c));
          if (edge && run0 < 0) run0 = c;
          if (!edge && run0 >= 0) {
            const y = (row + 1) * TILE;
            this.under(run0 * TILE, c * TILE, y, r.under, 0.16 + 0.34 * (y / WORLD_H));
            run0 = -1;
          }
        }
      }
    }
  }

  /** A little less light far from the key light (x), so the rim follows the shafts. */
  private falloff(x: number): number {
    return 1 - 0.3 * Math.min(1, Math.abs(x - this.lastLx) / WORLD_W);
  }

  private lastLx = WORLD_W / 2;

  private top(x0: number, x1: number, y: number, col: number, a: number): void {
    const g = this.g, w = x1 - x0;
    g.fillStyle(col, a).fillRect(x0, y, w, 2);
    g.fillGradientStyle(col, col, col, col, a * 0.5, a * 0.5, 0, 0).fillRect(x0, y + 2, w, 16);
  }

  private side(x: number, y0: number, y1: number, side: number, col: number, a: number): void {
    const g = this.g, h = y1 - y0;
    g.fillStyle(col, a).fillRect(side < 0 ? x : x - 2, y0, 2, h);
    // fade into the block (away from the edge)
    if (side < 0) g.fillGradientStyle(col, col, col, col, a * 0.35, 0, a * 0.35, 0).fillRect(x + 2, y0, 8, h);
    else g.fillGradientStyle(col, col, col, col, 0, a * 0.35, 0, a * 0.35).fillRect(x - 10, y0, 8, h);
  }

  private under(x0: number, x1: number, y: number, col: number, a: number): void {
    const g = this.g, w = x1 - x0;
    g.fillStyle(col, a).fillRect(x0, y - 2, w, 2);
    g.fillGradientStyle(col, col, col, col, 0, 0, a * 0.55, a * 0.55).fillRect(x0, y - 20, w, 18);
  }

  setY(y: number): void {
    this.g.y = y;
  }

  destroy(): void {
    this.g.destroy();
  }
}
