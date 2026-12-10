// Shared simulation constants. Units: px, seconds. Logical canvas 1280x720.
// The sim is pure TypeScript (no Phaser) so a server can run the same code later.

export const TILE = 40;
export const COLS = 32;
export const ROWS = 18;
export const WORLD_W = TILE * COLS;
export const WORLD_H = TILE * ROWS;
export const DT = 1 / 60;

// Rules come from ROUNDS: https://raw.githubusercontent.com/adamerose/rounds-clone/main/docs/rounds-reference.md ,
// https://rounds.fandom.com/wiki/Moveset , context/10-build/research/05-rounds-source-data.md section 2.
// Pixel and second values that no source gives are marked `// not in sources: chosen`.
export const MOVE = {
  // Hitbox = capsule matching the drawn Stick Fight stickman (research/08 item 1, option a): 24 x 64 px standing.
  hw: 12, // half width (capsule radius)
  hh: 32, // half height standing (64 px; the drawn figure is 63-67 px)
  gravity: 2600, // not in sources: chosen
  fallMul: 1.5, // not in sources: chosen
  run: 380, // not in sources: chosen
  accGround: 6000, // not in sources: chosen
  accAir: 3900, // not in sources: chosen
  friction: 4500, // not in sources: chosen
  jump: 880, // not in sources: chosen
  jumpCut: 0.45, // not in sources: chosen
  coyote: 0.1, // not in sources: chosen
  buffer: 0.12, // not in sources: chosen
  wallSlide: 140, // not in sources: chosen (fighters stick to walls)
  wallClimb: 620, // not in sources: chosen (upward impulse of one wall jump)
  wallStick: 40, // not in sources: chosen (small push into the wall while holding toward it)
  wallPush: 120, // not in sources: chosen (small push away when not holding toward the wall)
  wallRestore: 0.22, // not in sources: chosen (jump returns this long after the last jump; rhythmic taps beat mashing)
  crouchHalf: 18, // half height of the crouched hitbox (36 px: fits a 1-tile = 40 px gap; Stick Fight crouch is -40..-60%)
  crouchFall: 1.8, // not in sources: chosen (gravity multiplier while falling and crouching in the air)
  maxFallCrouch: 1500, // not in sources: chosen
  maxFall: 1100, // not in sources: chosen
  hp: 100, // sources: 100 HP
};

export const BLOCK = {
  cooldown: 4, // sources: UnboundLib block.cooldown = 4f
  duration: 0.5, // sources: ~0.5 s
  extend: 0.5, // sources: a reflected shot extends the block by ~0.5 s
};

/** Screen edges: heavy damage + push back; an active block turns it into a launch. */
export const EDGE = {
  damage: 50, // not in sources: chosen ("heavy damage"; two edge hits kill)
  cooldown: 0.5, // not in sources: chosen (no repeat damage while pushed back in)
  blockWindow: 0.15, // not in sources: chosen (block ended this recently still counts)
  lock: 0.3, // not in sources: chosen (air control off after a bounce)
  push: { side: 500, bottom: 1100, top: 400 }, // not in sources: chosen
  bounce: { side: 1100, bottom: 1500, top: 700 }, // not in sources: chosen (bottom: high; sides: far)
};

export const GUN = {
  bulletSpeed: 1150, // not in sources: chosen
  bulletGravity: 520, // not in sources: chosen
  bulletR: 5, // not in sources: chosen
  damage: 55, // sources: ~55 vs 100 HP, two hits kill
  ammo: 3, // sources: 3
  reload: 2, // sources: ~2 s
  cooldown: 0.3, // sources: ~0.3 s
  knock: 320, // not in sources: chosen (shots push what they hit)
  recoilAir: 160, // not in sources: chosen
  life: 2.2, // not in sources: chosen
  muzzle: 34, // not in sources: chosen (shoulder to barrel tip of the drawn gun)
  shoulderY: -20, // not in sources: chosen (drawn shoulder, relative to the hitbox centre)
};

export type FxKind =
  | 'boom' | 'fireball' | 'burn' | 'bounce' | 'wave' | 'freeze' | 'seeds' | 'grow' | 'leech' | 'countered'
  // draft pool v1 (cards.ts BUILD_CARDS / REWARD_CARDS)
  | 'big_shot' | 'railgun' | 'buckshot' | 'spray' | 'bouncy' | 'huge' | 'shockwave' | 'double_jump'
  | 'phoenix' | 'homing' | 'barrage' | 'drill' | 'trickster' | 'teleport';

/** Per-player stats. Cards change these. Hidden numeric cards live here. */
export interface Stats {
  damageMul: number;
  bounces: number;
  ammo: number;
  reloadMul: number;
  speedMul: number;
  maxHp: number;
  bulletSpeedMul: number;
  knockMul: number;
  airJumps: number;
  /** Bullets per trigger pull (one ammo). */
  shots: number;
  /** Total fan angle in degrees across all `shots` bullets. */
  spreadDeg: number;
  /** Bullet radius multiplier. */
  bulletScale: number;
  /** Bullet gravity multiplier (0 = straight). */
  bulletGravityMul: number;
  /** Fire cooldown multiplier. */
  cooldownMul: number;
  /** Explosion radius in px when a bullet ends (0 = none). */
  explodeR: number;
  explodeDmg: number;
  /** Burn on bullet hit: damage per second and seconds (refresh, no stacking per hit). */
  burnDps: number;
  burnTime: number;
  /** Freeze on bullet hit: target move speed multiplier and seconds (refresh). */
  slowMul: number;
  slowTime: number;
  /** Grow: bullet size and damage x min(growCap, 1 + growRate * seconds of flight). growRate 0 = off. */
  growRate: number;
  growCap: number;
  /** Leech: heal this share of the damage you deal. */
  leech: number;
  /** Counter rule: multiplier on ALL damage this player deals to the opponent (set by applyCounter). */
  outMul: number;
  /** Ids of the cards held (filled by Card.apply; used for card fx events). */
  cards: string[];
  // ---- draft pool v1 hooks (all neutral by default) ----
  /** Hitbox radius multiplier for bullet hits only (Huge: bigger target). Map collision is unchanged. */
  bodyScale: number;
  /** Homing: max bullet turn rate toward the foe, rad/s (0 = off). */
  homing: number;
  /** Drill: bullets pass through walls. */
  drill: boolean;
  /** Trickster: damage multiplier per bounce (1 = off). */
  bounceDmgMul: number;
  /** Phoenix: lives restored per fight, share of max HP after the revive, and invulnerable seconds. */
  revive: number;
  reviveHp: number;
  reviveInvuln: number;
  /** Teleport: a block jumps this many px forward (0 = off). */
  teleport: number;
  /** Shockwave: a block pushes a foe within shockR px away (0 = off). */
  shockR: number;
  shockPushX: number;
  shockPushY: number;
}

export function baseStats(): Stats {
  return {
    damageMul: 1,
    bounces: 0,
    ammo: GUN.ammo,
    reloadMul: 1,
    speedMul: 1,
    maxHp: MOVE.hp,
    bulletSpeedMul: 1,
    knockMul: 1,
    airJumps: 0, // extra jumps from cards; base game has one stored jump
    shots: 1,
    spreadDeg: 0,
    bulletScale: 1,
    bulletGravityMul: 1,
    cooldownMul: 1,
    explodeR: 0,
    explodeDmg: 0,
    burnDps: 0,
    burnTime: 0,
    slowMul: 1,
    slowTime: 0,
    growRate: 0,
    growCap: 1,
    leech: 0,
    outMul: 1,
    cards: [],
    bodyScale: 1,
    homing: 0,
    drill: false,
    bounceDmgMul: 1,
    revive: 0,
    reviveHp: 0,
    reviveInvuln: 0,
    teleport: 0,
    shockR: 0,
    shockPushX: 0,
    shockPushY: 0,
  };
}
