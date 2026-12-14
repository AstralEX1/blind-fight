import { MOVE, S6, TURRET, WORLD_H, WORLD_W, TILE, WEAPONS } from './constants';
import { explosiveThreat, grenadeAim, safeRecoil, weaponAim } from './bot-weapons';
import { shoulderY } from './weapons';
import { K, kindAt, lineOfSight, solidAt } from './map';
import { bfs, cellFeet, cellX, jumpRows, landing, standable } from './nav';
import { GunItem, PlayerInput, World } from './world';
import { PUNCH } from './constants';
import { activeStarter, canCollect } from './starters';
import { fieldSteer } from './fields';
import { dangerAt } from './props';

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

export { jumpRows };

export interface BotSkill {
  calm?: boolean;
  reaction: number; // s before the first shot after line of sight
  aimError: number; // rad, max error, redrawn every ~0.4 s
  dodge: number; // chance per incoming bullet to jump
  lead: number; // 0..1 how much it leads the target
  block: number; // chance per incoming bullet to block (reflect)
  fire: number; // chance per frame to hold the trigger while it has a shot
}

export type Difficulty = 'easy' | 'normal' | 'hard';

// All three are bot tuning, not ROUNDS rules. Easy is the default: a first-time human must be able to win.
export const BOT_PRESETS: Record<Difficulty, BotSkill> = {
  easy: { calm: true, reaction: 1, aimError: 0.3, dodge: 0.04, lead: 0.15, block: 0.08, fire: 0.28 },
  normal: { reaction: 0.55, aimError: 0.14, dodge: 0.27, lead: 0.5, block: 0.31, fire: 0.47 },
  hard: { reaction: 0.33, aimError: 0.07, dodge: 0.46, lead: 0.8, block: 0.65, fire: 0.57 },
};
export const BOT_NORMAL = BOT_PRESETS.normal;


/** A state-machine bot: keep a preferred distance, strafe, jump obstacles, climb walls, dodge, block, aim with lead. */
export class Bot {
  private r: () => number;
  private strafe = 1;
  private strafeT = 0;
  private seenT = 0;
  private err = 0;
  private errT = 0;
  private jumpHold = 0;
  private prevJump = false;
  private climbT = 0;
  private hiddenT = 0;
  /** s a melee weapon has been inside its band but out of reach (height gap): then walk a path to the foe. */
  private reachT = 0;
  private path: { c: number; r: number }[] | null = null;
  private pathT = 0;
  private decided = new Set<number>();
  private anchorX = 0;
  private anchorY = 0;
  private stuckT = 0;
  /** Gun items with no path from here, ignored until this world time. */
  private skipGun = new Map<number, number>();
  private unstickT = 0;
  private unstickDir = 1;

  constructor(private me: 0 | 1, seed: number, private skill: BotSkill = BOT_PRESETS.easy) {
    this.r = rng(seed);
  }

  think(w: World, dt: number): PlayerInput {
    const me = w.players[this.me];
    const foe = w.players[this.me === 0 ? 1 : 0];
    const out: PlayerInput = { mx: 0, jumpHeld: false, jumpPressed: false, aim: me.aim, fire: false, block: false, crouch: false };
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
    const weapon = me.weapon ? WEAPONS[me.weapon] : null;
    const [near, far] = weapon?.range ?? [0, 45]; // not in sources: chosen
    if (Math.abs(dx) > far) mx = Math.sign(dx);
    else if (Math.abs(dx) < near) mx = -Math.sign(dx) || this.strafe;
    else mx = this.skill.calm || weapon?.projectile === null || weapon?.projectile === 'flail' ? 0 : this.strafe * 0.8;
    if (me.reloadT > 0) mx = -Math.sign(dx) || mx; // back off while reloading
    // Stay away from the screen edges (they hurt).
    if (me.x < 90 && mx < 0) mx = 1;
    if (me.x > WORLD_W - 90 && mx > 0) mx = -1;

    // Jump triggers (one stored jump only)
    let wantJump = false;
    // Out of sight for a while: follow a tile path toward the foe instead of strafing.
    let nav = false;
    let wpUp = false; // the next path cell is above our feet
    this.hiddenT = lineOfSight(w.map, me.x, me.y, foe.x, foe.y) ? 0 : this.hiddenT + dt;
    // Practice bots contest the first charge with any kit. Only detour for nearby
    // temporary gear, especially once the starter is powered.
    let gun: GunItem | null = null;
    if (me.stats.starter || !me.weapon || me.weapon === 'pistol' || me.weapon === 'akimbo' || me.weapon === 'uzi' || me.weapon === 'charm') {
      let best = Infinity;
      for (const g of w.guns) {
        if (!canCollect(me, g)) continue;
        if ((this.skipGun.get(g.id) ?? -1) > w.time) continue;
        const d = Math.hypot(g.x - me.x, g.y - me.y);
        if (me.stats.starter && g.kind !== 'boost' && d > (me.boosted ? 170 : 320)) continue;
        const cost = g.kind === 'boost' ? d * 0.35 : d;
        if (cost < best) { best = cost; gun = g; }
      }
    }
    const punchReach = (activeStarter(me)?.reach ?? weapon?.reach ?? PUNCH.reach) + PUNCH.radius + MOVE.hw + 10;
    const inFists = !me.weapon && foe.alive && dist < punchReach + 14;
    const atMelee = me.stats.starter && (!weapon || weapon.projectile === null) && foe.alive && dist < punchReach;
    const goGun = !!gun && !atMelee && !(inFists && !foe.weapon);
    // A melee weapon inside its spacing band can still be out of reach when the foe stands on another level.
    // Without this the bot holds still until the timeout tie: close in, then follow a path like for a hidden foe.
    // A held turret deploys only within TURRET.range - 60 in a straight line: close in (or path) when the foe is on another level.
    const turretFar = weapon?.projectile === 'turret' && dist > TURRET.range - 60;
    const outOfReach = !!weapon && ((weapon.projectile === null && !weapon.heal && dist > punchReach) || turretFar) && foe.alive && Math.abs(dx) <= far;
    this.reachT = outOfReach ? this.reachT + dt : 0;
    if (outOfReach && Math.abs(dx) >= near && me.reloadT <= 0 && !(me.x < 90 && dx < 0) && !(me.x > WORLD_W - 90 && dx > 0)) mx = Math.sign(dx) || mx;
    if (goGun && gun) {
      this.pathT -= dt;
      const mc = Math.floor(me.x / TILE);
      const mr = Math.floor((me.y + me.hh - 1) / TILE);
      if ((this.pathT <= 0 || !this.path) && me.grounded && standable(w.map, mc, mr)) {
        const gc = Math.floor(gun.x / TILE);
        const gr = landing(w.map, gc, Math.floor(gun.y / TILE));
        this.path = gr >= 0 ? bfs(w.map, mc, mr, gc, gr) : null;
        this.pathT = 0.3;
        if (!this.path && gun.landed) this.skipGun.set(gun.id, w.time + 4); // no way up from here: go for the foe instead
      }
    }
    if (((this.hiddenT > 0.8 || this.reachT > 0.8) && foe.alive && !goGun) || (goGun && this.path && this.path.length > 1)) {
      if (!goGun) {
        this.pathT -= dt;
        const mc = Math.floor(me.x / TILE);
        const mr = Math.floor((me.y + me.hh - 1) / TILE);
        if ((this.pathT <= 0 || !this.path) && me.grounded && standable(w.map, mc, mr)) {
          const fc = Math.floor(foe.x / TILE);
          const fr = landing(w.map, fc, Math.floor((foe.y + foe.hh - 1) / TILE));
          this.path = fr >= 0 ? bfs(w.map, mc, mr, fc, fr) : null;
          this.pathT = 0.3;
        }
      }
      const mc = Math.floor(me.x / TILE);
      const mr = Math.floor((me.y + me.hh - 1) / TILE);
      const wp = this.path && this.path.length > 1 ? this.path[1] : null;
      if (this.path && wp) {
        nav = true;
        const tx = cellX(wp.c);
        mx = Math.abs(tx - me.x) > 6 ? Math.sign(tx - me.x) : 0;
        wpUp = cellFeet(wp.r) < me.y + me.hh - 4 && Math.sign(tx - me.x) === me.wallDir;
        if (me.grounded && cellFeet(wp.r) < me.y + me.hh - 8 && Math.abs(tx - me.x) < TILE * 2.2) wantJump = true;
        // Next cell is below and we stand on a soft platform: drop through it (Down).
        if (me.grounded && cellFeet(wp.r) > me.y + me.hh + 8 && Math.abs(tx - me.x) < TILE * 0.7 && kindAt(w.map, mc, mr + 1) === K.SOFT) out.crouch = true;
        if (Math.abs(tx - me.x) < 10 && Math.abs(cellFeet(wp.r) - (me.y + me.hh)) < 6) this.path.shift();
      }
    } else this.path = null;
    if ((!me.weapon || goGun) && !nav) {
      // Fists: close in on the foe (or on a gun that has landed straight ahead), no spacing band.
      const tx0 = goGun && gun ? gun.x : foe.x;
      mx = Math.abs(tx0 - me.x) > 18 ? Math.sign(tx0 - me.x) : 0;
      if (!goGun && Math.abs(dx) < 36) mx = 0;
    }
    const ahead = me.x + Math.sign(mx) * (TILE * 0.8);
    const feet = me.y + me.hh;
    // A low gap ahead (ceiling below standing height, free at crouch height): crouch through it instead of jumping.
    const lowAhead = me.grounded && !solidAt(w.map, ahead, feet - 6) && !solidAt(w.map, ahead, feet - MOVE.crouchHalf * 2 + 2)
      && solidAt(w.map, ahead, feet - MOVE.hh * 2 + 4);
    if (lowAhead || (me.crouching && solidAt(w.map, me.x, feet - MOVE.hh * 2 + 4))) out.crouch = true;
    else if (!nav && (solidAt(w.map, ahead, feet - 6) || solidAt(w.map, ahead, feet - TILE * 0.7) || solidAt(w.map, ahead, feet - TILE * 1.1))) wantJump = true;
    // Spikes ahead on the walking line: jump over them.
    const spikeCol = (x: number) => kindAt(w.map, Math.floor(x / TILE), Math.floor((feet - 4) / TILE)) === K.SPIKES;
    if (me.grounded && mx !== 0 && (spikeCol(me.x + Math.sign(mx) * TILE * 0.9) || spikeCol(me.x + Math.sign(mx) * TILE * 1.6))) wantJump = true;
    // Rising lava close under the feet: go up.
    if (w.lavaY < WORLD_H && feet > w.lavaY - TILE * 1.5 && me.grounded) wantJump = true;
    // Moving hazards (sim/props.ts): a floor beam is jumped, a vertical beam or a blade is walked away from.
    const danger = dangerAt(w, me.x + me.vx * 0.2, me.y, me.hh) ?? dangerAt(w, me.x, me.y, me.hh, 10);
    if (danger && this.r() < this.skill.dodge + 0.3) {
      if (danger.kind === 'beamH') {
        if (me.grounded && danger.y > me.y - 10) wantJump = true;
      } else {
        mx = Math.sign(me.x - danger.x) || 1;
        if (danger.kind === 'blade' && me.grounded && danger.y > me.y - TILE) wantJump = true;
      }
    }
    const goalRise = goGun && gun ? feet - (gun.y + 6) : -dy; // px the thing we walk to is above us
    if (goalRise > 90 && (this.skill.calm ? me.grounded && this.r() < 0.012 : this.r() < 0.04)) wantJump = true;
    const groundAhead = solidAt(w.map, ahead, feet + 30) || kindAt(w.map, Math.floor(ahead / TILE), Math.floor((feet + 30) / TILE)) === K.SOFT;
    if (!nav && !groundAhead && me.grounded && this.r() < 0.5) wantJump = true; // ledge
    // Wall climb: the foe is above and we touch a wall: hold toward it and tap in rhythm.
    let climbing = false;
    this.climbT -= dt;
    if (me.wallDir !== 0 && !me.grounded && (goalRise > (goGun ? 8 : 100) || wpUp)) {
      mx = me.wallDir;
      if (this.climbT <= 0 && me.jumpsLeft > 0) {
        wantJump = true;
        this.climbT = MOVE.wallRestore + 0.04;
        climbing = true;
      }
    }
    for (const b of w.bullets) {
      // S6 area objects: walk out of a rival poison cloud or storm column (warning or active).
      if (b.owner !== this.me && (b.kind === 'cloud' || b.kind === 'storm')) {
        const half = b.kind === 'cloud' ? b.r + MOVE.hw + 12 : S6.stormHalfW + MOVE.hw + 16;
        const inY = b.kind === 'cloud' ? Math.abs(me.y - b.y) < b.r + me.hh : me.y - me.hh < b.y && me.y + me.hh > b.y - S6.stormH;
        if (inY && Math.abs(me.x - b.x) < half) {
          mx = Math.sign(me.x - b.x) || this.strafe;
          if (me.x < 90 || me.x > WORLD_W - 90) mx = Math.sign(WORLD_W / 2 - me.x);
        }
        continue;
      }
      if (b.kind === 'minion' || b.kind === 'flail' || b.kind === 'cloud' || b.kind === 'storm' || b.kind === 'turret') continue;
      if (explosiveThreat(me, b)) {
        mx = Math.sign(me.x - b.x) || this.strafe;
        if (me.x < 90 || me.x > WORLD_W - 90) mx = Math.sign(WORLD_W / 2 - me.x);
        if (b.kind === 'rocket' && me.grounded) wantJump = true;
      }
      if (b.owner === this.me || b.kind === 'grenade') continue;
      const bx = me.x - b.x;
      const by = me.y - b.y;
      const d = Math.hypot(bx, by);
      const toward = (b.vx * bx + b.vy * by) / ((Math.hypot(b.vx, b.vy) || 1) * (d || 1));
      if (d < 260 && toward > 0.9 && !this.decided.has(b.id)) {
        this.decided.add(b.id); // one decision per bullet
        if (this.r() < this.skill.dodge) wantJump = true;
        if (me.blockCd <= 0 && this.r() < this.skill.block) out.block = true;
      }
    }
    if (this.decided.size > 64) this.decided.clear();
    // Edge bounce: block just before touching a screen edge (instead of taking damage).
    if (me.blockCd <= 0 && this.r() < this.skill.block * 0.5) {
      const t = 0.12;
      const hitsBottom = me.vy > 200 && me.y + me.hh + me.vy * t > w.lavaY;
      const hitsSide = Math.abs(me.vx) > 300 && (me.x - MOVE.hw + me.vx * t < 0 || me.x + MOVE.hw + me.vx * t > WORLD_W);
      const hitsTop = me.vy < -200 && me.y - me.hh + me.vy * t < 0;
      if (hitsBottom || hitsSide || hitsTop) out.block = true;
    }
    // Stuck (hanging on a wall, bouncing in a nook): while walking toward a gun or a hidden foe and not getting anywhere, drop the path and wander for a moment.
    if (Math.hypot(me.x - this.anchorX, me.y - this.anchorY) > 50) { this.anchorX = me.x; this.anchorY = me.y; this.stuckT = 0; }
    else if (goGun || this.hiddenT > 0.3 || this.reachT > 0.8) this.stuckT += dt;
    if (this.stuckT > 2 && this.unstickT <= 0) {
      this.unstickT = 0.8 + this.r() * 0.8;
      this.unstickDir = me.wallDir !== 0 ? -me.wallDir : this.r() < 0.5 ? -1 : 1;
      this.stuckT = 0;
      this.path = null;
    }
    if (this.unstickT > 0) {
      this.unstickT -= dt;
      mx = this.unstickDir;
      if (me.x < 90 && mx < 0) mx = 1;
      if (me.x > WORLD_W - 90 && mx > 0) mx = -1;
      if (this.r() < (this.skill.calm ? 0.012 : 0.06)) wantJump = true;
    }
    if (!this.skill.calm && this.r() < 0.008) wantJump = true;
    mx = fieldSteer(w, me, mx); // research/17: black holes, wind gusts
    if (wantJump && me.jumpsLeft > 0 && this.jumpHold <= 0) this.jumpHold = climbing ? 0.08 : 0.12 + this.r() * 0.2;
    this.jumpHold -= dt;
    const jumpHeld = this.jumpHold > 0;
    out.jumpPressed = jumpHeld && !this.prevJump;
    out.jumpHeld = jumpHeld;
    this.prevJump = jumpHeld;
    out.mx = this.skill.calm && !nav && !climbing && !danger && me.grounded ? mx * 0.78 : mx;

    // Aim with lead and a slowly drifting error.
    this.errT -= dt;
    if (this.errT <= 0) {
      this.err = (this.r() * 2 - 1) * this.skill.aimError;
      this.errT = 0.25 + this.r() * 0.3;
    }
    if (weapon?.heal) {
      // Mender's Charm: channel a heal only when hurt and the rival is far or out of sight.
      const losC = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
      out.aim = Math.atan2(dy, dx) || 0;
      out.fire = me.hp < me.stats.maxHp * 0.65 && (!foe.alive || dist > 200 || !losC)
        && !me.prevFire && me.cooldown <= dt && me.punchT <= 0;
      return out;
    }
    if (weapon && (weapon.projectile === 'flail' || weapon.projectile === 'storm' || weapon.projectile === 'minion' || weapon.projectile === 'turret')) {
      // Casts: weaponAim divides by projectile speed (0 here), so aim directly.
      const losS = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
      this.seenT = losS ? this.seenT + dt : 0;
      const ready = !me.prevFire && me.cooldown <= dt && me.reloadT <= dt && this.r() < this.skill.fire;
      if (weapon.projectile === 'storm') {
        // The column drops where the aim ray meets the floor: aim just under the rival's feet, led by the warning time.
        const fx = foe.x + foe.vx * S6.stormWarn * this.skill.lead, fy = foe.y + foe.hh + 4;
        const aim = Math.atan2(fy - shoulderY(me), fx - me.x);
        out.aim = Number.isFinite(aim) ? aim + this.err : me.aim;
        out.fire = losS && ready && this.seenT > this.skill.reaction && dist > 70 && Math.abs(dx) < 250 && foe.grounded && dy > -60;
      } else {
        out.aim = (Math.atan2(dy, dx) || 0) + this.err;
        const range = weapon.projectile === 'flail' ? S6.flailR + 50 : weapon.projectile === 'turret' ? TURRET.range - 60 : 420;
        // A turret is placed at the feet: deploy it on the ground with the rival in view.
        out.fire = losS && ready && this.seenT > this.skill.reaction * 0.75 && dist < range && (weapon.projectile !== 'turret' || me.grounded);
      }
      return out;
    }
    if (!weapon || weapon.projectile === null) {
      // A heavy swing (hammer) lands after its wind-up: aim and range-check where the foe will be by then.
      const wind = weapon?.windup ?? 0;
      const fx = foe.x + (foe.vx - me.vx) * wind * this.skill.lead, fy = foe.y + (foe.vy - me.vy) * wind * this.skill.lead * 0.5;
      const reachDist = wind ? Math.hypot(fx - me.x, fy - me.y) : dist;
      out.aim = Math.atan2(fy - (me.y - 20), fx - me.x) + this.err; // not in sources: chosen (apply the difficulty aim error to melee too)
      const los0 = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
      this.seenT = los0 ? this.seenT + dt : 0;
      out.fire = los0 && dist < punchReach && reachDist < punchReach && this.seenT > this.skill.reaction * 0.75
        && (!weapon || (!me.prevFire && me.cooldown <= dt)) && this.r() < this.skill.fire;
      return out;
    }
    const lob = me.weapon === 'grenade' ? grenadeAim(w, me, foe, this.skill.lead) : null;
    out.aim = lob === null ? weaponAim(w, me, foe, this.skill.lead, this.err) : lob + this.err;
    // not in sources: chosen (blast clearance and range limit include real projectile travel).
    const max = me.weapon === 'shotgun' ? 260 : me.weapon === 'venom' ? 460 : me.weapon === 'grenade' ? Infinity : 900;
    const min = me.weapon === 'rocket' ? weapon.blast! + 30 : 0;
    const los = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
    this.seenT = los ? this.seenT + dt : 0;
    if (!safeRecoil(w, me, out.aim)) {
      // Keep the movement decision while the rival is too close. Reversing
      // here makes the bot oscillate forever on a short platform.
      if (!goGun && los && dist >= min) out.mx = Math.sign(Math.cos(out.aim)) || Math.sign(WORLD_W / 2 - me.x);
      return out;
    }
    out.fire = los && (me.weapon !== 'grenade' || lob !== null) && this.seenT > this.skill.reaction && dist >= min && dist < max && me.reloadT <= dt
      && (weapon.rapid ? me.prevFire || this.r() < this.skill.fire : !me.prevFire && me.cooldown <= dt && this.r() < this.skill.fire);
    return out;
  }
}
