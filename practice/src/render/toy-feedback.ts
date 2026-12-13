import { PUNCH, TILE, WEAPONS, type ToyFlight } from '../sim/constants';
import { returning } from '../sim/toys';
import type { Bullet, Player } from '../sim/world';
import { reduceShakeEnabled } from './camera';
import type { Fx } from './fx';
import { WEAPON_ART } from './weapons';

// Keep the toy itself visible inside the accents. All marks use the existing flat sprite pool.
export class ToyFeedback {
  // Only one disc can be in play. Remember the last observed outbound point across a slow frame.
  private outward = -1;
  private finished = -1;
  private tipX = 0;
  private tipY = 0;

  constructor(private readonly fx: Pick<Fx, 'add'>) {}

  clear(): void {
    this.outward = this.finished = -1;
  }

  release(kind: ToyFlight, { x, y, a }: { x: number; y: number; a: number }, actor: Pick<Player, 'x' | 'y' | 'hh'>): void {
    if (reduceShakeEnabled()) return;
    const color = WEAPON_ART[kind].color;
    if (kind === 'jelly') {
      // The event is the validated floor spot. Squash to tile width, then toss a pair of gummy beads.
      this.fx.add({ kind: 'ring', x, y: y - 6, color, size: TILE * 0.68, asp: 0.23, life: 0.21 });
      for (let side = -1; side <= 1; side += 2) {
        this.fx.add({ kind: 'dot', x: x + side * TILE * 0.34, y: y - 8, vx: side * 62, vy: side < 0 ? -184 : -151,
          grav: 1120, drag: 1, color, size: side < 0 ? 4 : 3.4, life: 0.25 });
        this.fx.add({ kind: 'dot', x: x + side * TILE * 0.45, y: y - 6, vx: side * 86, vy: -90,
          grav: 880, drag: 1, color: 0xffe1ff, size: 2.3, life: 0.16, delay: 0.045 });
      }
      return;
    }

    const dx = Math.cos(a), dy = Math.sin(a);
    if (kind === 'loop') {
      // Peel away on opposite tangents so the released rim never reads as a second disc.
      for (let side = -1; side <= 1; side += 2) {
        this.fx.add({ kind: 'arc', x: x - dy * side * 4, y: y + dx * side * 4,
          vx: dx * 140 - dy * side * 96, vy: dy * 140 + dx * side * 96, rot: a + side * Math.PI / 2 - 0.55,
          vrot: 10, color: side < 0 ? color : 0xe3ffae, size: side < 0 ? 13 : 10, life: 0.15 });
      }
      return;
    }

    // Both self-lifts start under the displayed pose, including crouches and prediction corrections.
    const feet = actor.y + actor.hh;
    if (kind === 'puff') {
      for (let side = -1; side <= 1; side += 2) {
        this.fx.add({ kind: 'puff', x: actor.x + side * 6, y: feet - 2, vx: side * 72 - dx * 34,
          vy: -22, size: side < 0 ? 7 : 9, color: 0xd8fcff, life: 0.19 });
        const first = side < 0;
        this.fx.add({ kind: 'ring', x: x - dy * side * 9, y: y + dx * side * 9,
          vx: dx * 72 - dy * side * 58, vy: dy * 72 + dx * side * 58 - 42, grav: -210, drag: 2,
          size: first ? 12 : 9, color, life: first ? 0.3 : 0.23, delay: first ? 0 : 0.05 });
      }
      return;
    }

    // Hopstar lifts the holder and skips away. Keep the launch separate from the marks on its arc.
    for (let side = -1; side <= 1; side += 2) {
      this.fx.add({ kind: 'cap', x: actor.x + side * 8, y: feet, rot: -Math.PI / 2 - side * 0.24,
        size: 16, asp: 3, color, life: 0.13 });
      this.fx.add({ kind: 'star', x: x - dy * side * 12, y: y + dx * side * 12,
        vx: dx * 85 - dy * side * 70, vy: dy * 85 + dx * side * 70 - 48, rot: a, vrot: side * 5,
        size: side < 0 ? 11 : 8, color: side < 0 ? color : 0xfff1ab, life: 0.19 });
    }
  }

  mitt(x: number, y: number, dir: number, tip: { x: number; y: number }): void {
    if (reduceShakeEnabled()) return;
    const dx = Math.cos(dir), dy = Math.sin(dir), color = WEAPON_ART.mitt.color;
    const reach = WEAPONS.mitt.reach!;
    // The raised arm goes around the face. Follow its sideways offset unless the pose is still
    // facing the old direction after a quick turn. Keep the swing length tied to the actual reach.
    const along = (tip.x - x) * dx + (tip.y - y) * dy;
    const side = (tip.y - y) * dx - (tip.x - x) * dy;
    if (along > reach / 2 && Math.abs(side) < WEAPONS.mitt.meleeRadius!) {
      x -= dy * side;
      y += dx * side;
    }
    // Stretch along the pleats, then curl over the knuckles as the mitt extends. A miss has no hit star.
    for (let side = -1; side <= 1; side += 2) {
      this.fx.add({ kind: 'cap', x: x + dx * 23 - dy * side * 13, y: y + dy * 23 + dx * side * 13,
        rot: dir, color: side < 0 ? color : 0xffcd65, size: reach - 21, asp: 3, life: PUNCH.windup + 0.045 });
    }
    this.fx.add({ kind: 'arc', x: x + dx * reach, y: y + dy * reach, rot: dir, color,
      vx: dx * 166, vy: dy * 166, drag: 9, size: WEAPONS.mitt.meleeRadius! * 0.82,
      delay: PUNCH.windup * 0.36, life: 0.12 });
  }

  disc(b: Bullet): void {
    if (this.finished === b.id) return;
    if (b.reflected || reduceShakeEnabled()) { this.finished = b.id; return; }
    if (!returning(b)) {
      this.outward = b.id;
      this.tipX = b.x;
      this.tipY = b.y;
      return;
    }
    this.finished = b.id;
    if (this.outward !== b.id) return; // joined after the turn
    // A brief chevron points home at the actual turn. The opening angle follows the new tangent.
    const back = Math.atan2(-b.vy, -b.vx);
    for (let side = -1; side <= 1; side += 2) {
      this.fx.add({ kind: 'cap', x: this.tipX, y: this.tipY, rot: back + side * 0.65,
        size: 18, asp: 3.6, color: WEAPON_ART.loop.color, life: 0.17 });
    }
  }
}
