import { GUN, TILE } from './constants';
import { lineOfSight, solidAt } from './map';
import { PlayerInput, World } from './world';

/** Small seeded RNG (mulberry32) so bot behaviour is reproducible per round. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BotSkill {
  reaction: number; // s before the first shot after line of sight
  aimError: number; // rad
  dodge: number; // chance per threat to jump
  lead: number; // 0..1 how much it leads the target
}

export const BOT_NORMAL: BotSkill = { reaction: 0.32, aimError: 0.09, dodge: 0.55, lead: 0.7 };

/** A state-machine bot: keep a preferred distance, strafe, jump obstacles, dodge, aim with lead. */
export class Bot {
  private r: () => number;
  private strafe = 1;
  private strafeT = 0;
  private seenT = 0;
  private err = 0;
  private errT = 0;
  private jumpHold = 0;
  private prevJump = false;

  constructor(private me: 0 | 1, seed: number, private skill: BotSkill = BOT_NORMAL) {
    this.r = rng(seed);
  }

  think(w: World, dt: number): PlayerInput {
    const me = w.players[this.me];
    const foe = w.players[this.me === 0 ? 1 : 0];
    const out: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: me.aim, fire: false, block: false };
    if (!me.alive) return out;

    const dx = foe.x - me.x;
    const dy = foe.y - me.y;
    const dist = Math.hypot(dx, dy);

    // Movement: preferred band 220..420 px, strafe inside the band.
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe = this.r() < 0.5 ? -1 : 1;
      this.strafeT = 0.5 + this.r() * 0.9;
    }
    let mx: number;
    if (Math.abs(dx) > 420) mx = Math.sign(dx);
    else if (Math.abs(dx) < 200) mx = -Math.sign(dx) || this.strafe;
    else mx = this.strafe * 0.8;
    if (me.reloadT > 0) mx = -Math.sign(dx) || mx; // back off while reloading

    // Jump triggers
    let wantJump = false;
    const ahead = me.x + Math.sign(mx) * (TILE * 0.8);
    if (solidAt(w.map, ahead, me.y) || solidAt(w.map, ahead, me.y - TILE * 0.5)) wantJump = true;
    if (dy < -90 && this.r() < 0.04) wantJump = true;
    if (!solidAt(w.map, ahead, me.y + TILE * 1.2) && me.grounded && this.r() < 0.5) wantJump = true; // ledge
    for (const b of w.bullets) {
      if (b.owner === this.me) continue;
      const bx = me.x - b.x;
      const by = me.y - b.y;
      const d = Math.hypot(bx, by);
      const toward = (b.vx * bx + b.vy * by) / ((Math.hypot(b.vx, b.vy) || 1) * (d || 1));
      if (d < 220 && toward > 0.85 && this.r() < this.skill.dodge * 0.25) wantJump = true;
      if (d < 90 && toward > 0.9 && me.blockCd <= 0 && this.r() < this.skill.dodge) out.block = true;
    }
    if (this.r() < 0.008) wantJump = true;
    if (wantJump) this.jumpHold = 0.12 + this.r() * 0.2;
    this.jumpHold -= dt;
    const jumpHeld = this.jumpHold > 0;
    out.jumpPressed = jumpHeld && !this.prevJump;
    out.jumpHeld = jumpHeld;
    this.prevJump = jumpHeld;
    out.mx = mx;

    // Aim with lead and a slowly drifting error.
    this.errT -= dt;
    if (this.errT <= 0) {
      this.err = (this.r() * 2 - 1) * this.skill.aimError;
      this.errT = 0.25 + this.r() * 0.3;
    }
    const t = (dist / GUN.bulletSpeed) * this.skill.lead;
    const tx = foe.x + foe.vx * t;
    const ty = foe.y + foe.vy * t * 0.5 - dist * 0.08; // aim a bit high against bullet drop
    out.aim = Math.atan2(ty - me.y, tx - me.x) + this.err;

    // Fire after a reaction delay with line of sight.
    const los = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
    this.seenT = los ? this.seenT + dt : 0;
    out.fire = los && this.seenT > this.skill.reaction && dist < 900 && this.r() < 0.6;
    return out;
  }
}
