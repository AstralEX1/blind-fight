import { MOVE } from '../../sim/constants';
import type { Player } from '../../sim/world';

const limit = (x: number, max = 1) => Math.max(-max, Math.min(x, max));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const foot = () => ({ x: 0, y: 0, vx: 0, vy: 0 });

/** All offsets live in the moving frame of the player, relative to the floor under the hips.
 * One continuous phase drives contralateral limbs. No per-frame random samples or timed clips. */
export class BodyMotion {
  readonly feet = [foot(), foot()];
  private phase = Math.PI / 2;
  private direction = 0;
  private travel = 0;
  run = 0;
  air = 0;
  rise = 0;
  turn = 1;
  swing = 0;
  drift = 0;
  breath = 0;
  roll = 0;
  bob = 0;
  strength = 1;

  step(p: Player, face: number, crouch: number, wall: number, side: number,
    time: number, seed: number, dt: number, reset: boolean, quiet: boolean): void {
    const follow = reset ? 1 : 1 - Math.exp(-dt * 22);
    const speed = Math.abs(p.vx);
    if (reset) this.phase = Math.PI / 2 + seed;
    this.strength = mix(this.strength, quiet ? 0.26 : 1, follow);
    this.turn = mix(this.turn, face, follow);
    this.air = mix(this.air, p.grounded ? 0 : 1, follow);
    this.rise = mix(this.rise, (1 - limit(p.vy / 350)) / 2, follow);
    this.run = mix(this.run, limit(speed / 230) * (p.crouching ? 0.45 : 1), follow);
    this.direction = mix(this.direction, limit(p.vx / 100), follow);
    this.travel = mix(this.travel, limit(p.vx / MOVE.run), follow);

    // The arc travels one radian per stride radius. Around mid-stance the supporting
    // sole moves backwards at running speed. The other foot folds up and passes it.
    const radius = 15;
    const stride = this.run * (1 - this.air);
    this.phase += Math.min(speed, MOVE.run * 1.4) * (1 - this.air) * dt / radius;
    const reach = Math.sin(this.phase), lift = Math.cos(this.phase);
    const t = time + seed;
    const sway = Math.sin(3.7 * t) * 0.64 + Math.sin(6.13 * t + seed) * 0.36;
    this.drift = sway * this.strength;
    this.breath = Math.sin(2.7 * time + seed) * (1 - stride * 0.75) * this.strength;
    this.swing = stride * this.direction * Math.sin(this.phase - 0.42);
    this.roll = this.drift * (0.05 + this.air * 0.095) - this.swing * 0.085 * this.strength;
    // Settle the hips over a wider guard. The rear foot reaches back a little farther
    // so that the lead knee can flex without pulling the rear knee across the torso.
    const guard = (1 - crouch) * (1 - this.run);
    this.bob = 1.25 * guard * (1 - this.air) + stride * (Math.cos(this.phase * 2 - 0.65) * 1.65 - 0.3) * this.strength;

    for (let i = 0; i < 2; i++) {
      const q = this.feet[i], sign = i ? 1 : -1;
      const fold = Math.max(0, sign * lift);
      const stance = sign * (9 + crouch) - this.turn * 0.8 * (1 - crouch);
      const groundX = mix(stance, sign * reach * radius * this.direction, this.run);
      const groundY = -fold * fold * this.run * (12.5 + this.drift * 1.8);
      const lead = (1 + sign * this.turn) / 2;
      const tuck = this.rise * (0.35 + lead * 0.65);
      // Retract one knee on ascent. Ankles trail the hips, then reach for the floor.
      const airX = sign * (7 + 5 * this.rise) - this.travel * (5 + 3 * this.rise)
        + this.turn * (lead * 6 - 3) * this.rise + this.drift * (i ? 4 : -3);
      const airY = -tuck * (13 + this.drift * 3) - (1 - this.rise) * (1 - lead) * 4;
      const x = mix(mix(groundX, airX, this.air), side * (MOVE.hw + 1), wall);
      const y = mix(mix(groundY, airY, this.air), i ? -15 : -2, wall);
      // Feed the soles' local velocity into the dampers so they can plant without lag.
      q.vx = reset ? 0 : limit((x - q.x) / dt, 480);
      q.vy = reset ? 0 : limit((y - q.y) / dt, 420);
      q.x = x;
      q.y = y;
    }
  }
}
