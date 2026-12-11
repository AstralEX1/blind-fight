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
  gravity: 2250, // measured: Stick Fight footage 36 H/s^2 x 64 px / 63 px (research/15)
  fallMul: 1.15, // not in sources: chosen (light fall, a little snappier than the rise)
  run: 335, // measured: 5.2 H/s x 64 px (research/15)
  accGround: 3000, // not in sources: chosen (full speed in 0.11 s; footage: full run speed within 0.33 s incl. start-up)
  accAir: 2400, // not in sources: chosen (footage: air reversal ~1400 px/s^2; owner wants strong air control)
  friction: 1700, // not in sources: chosen (stop in 0.2 s; footage skid is ~0.5 s, cut for control)
  jump: 770, // measured: launch 12 H/s x 64 px / 63 px, apex 132 px = 3.3 tiles (research/15)
  jumpCut: 0.45, // not in sources: chosen
  coyote: 0.1, // not in sources: chosen
  buffer: 0.12, // not in sources: chosen
  wallSlide: 140, // not in sources: chosen (fighters stick to walls)
  wallClimb: 620, // not in sources: chosen (upward impulse of one wall jump)
  wallStick: 40, // not in sources: chosen (small push into the wall while holding toward it)
  wallPush: 120, // not in sources: chosen (small push away when not holding toward the wall)
  wallRestore: 0.22, // not in sources: chosen (jump returns this long after the last jump; rhythmic taps beat mashing)
  crouchHalf: 19, // measured: Stick Fight crouch is -40 % height (38 px of 64; fits a 1-tile = 40 px gap)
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

/** World mechanics (research/13). Stick Fight / Bopl Battle / Brawlhalla have these mechanics; no source gives numbers. */
export const MECH = {
  iceAccMul: 0.25, // not in sources: chosen (ground acceleration on ice)
  iceFrictionMul: 0.08, // not in sources: chosen (a full-speed stop slides ~5 tiles)
  softDrop: 0.25, // not in sources: chosen (s soft platforms are ignored after a Down press)
  crateHp: 2, // not in sources: chosen (bullet hits to break a crate)
  spring: 1450, // not in sources: chosen (launch speed: ~10 rows up at normal gravity)
  spikeDamage: 35, // not in sources: chosen (three touches kill)
  spikeLaunch: 950, // not in sources: chosen
  spikeDepth: 0.6, // not in sources: chosen (lower share of the cell that hurts)
  phaseWarn: 0.7, // not in sources: chosen (s of blinking before a phase swap; render only)
};

export const GUN = {
  bulletSpeed: 1150, // not in sources: chosen
  bulletGravity: 520, // not in sources: chosen
  bulletR: 5, // not in sources: chosen
  damage: 28, // chosen on Alex's request (higher time to kill): 4 hits kill 100 HP; with the +25% damage card 3 hits (ROUNDS: ~55, two hits)
  ammo: 3, // sources: 3
  reload: 2, // sources: ~2 s
  cooldown: 0.3, // sources: ~0.3 s
  knock: 320, // not in sources: chosen (shots push what they hit)
  recoilAir: 160, // not in sources: chosen
  life: 2.2, // not in sources: chosen
  muzzle: 34, // not in sources: chosen (shoulder to barrel tip of the drawn gun)
  shoulderY: -20, // not in sources: chosen (drawn shoulder, relative to the hitbox centre)
};

/** Fists: Stick Fight start rule. Fighters spawn unarmed; fire input punches until a gun is picked up. */
export const PUNCH = {
  damage: 14, // chosen: 8 punches kill 100 HP (7 with the +25% card); a gun hit does 28
  cooldown: 0.35, // chosen on the task: swing to swing
  windup: 0.08, // chosen: s from swing start to the hit frame (readable swing, a block can still answer)
  reach: 40, // chosen: shoulder to fist centre along the aim
  radius: 20, // chosen: fist hit circle; hits when it touches the foe capsule (so ~72 px shoulder-to-axis at most)
  knock: 650, // chosen: along the aim, stronger than a bullet (320)
  lift: 260, // chosen: upward kick so the target leaves the ground and the knock carries
  lunge: 120, // chosen: small step forward of the puncher
  stun: 0.12, // chosen: s of ignored move input for the victim
};

/** Gun items that fall into the arena. */
export const ITEM = {
  firstDelay: 1.5, // chosen: s after round start (task: 1-2 s)
  interval: 7, // chosen: s between further drops
  cap: 2, // chosen: most guns lying on the floor at once
  gravity: 1800, // chosen: lighter than a fighter, so it floats down readable
  maxFall: 700, // chosen
  halfW: 14, // chosen: half width of the drawn gun
  halfH: 6, // chosen
  pickupR: 16, // chosen: pickup radius added to the fighter capsule (touch)
  spawnY: -30, // chosen: above the top edge
  duel: 0.6, // chosen: first drop is placed for equal walking distance; 0..1 share of candidates kept by fairness
};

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
  };
}
