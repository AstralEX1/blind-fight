// Shared simulation constants. Units: px, seconds. Logical canvas 1280x720.
// The sim is pure TypeScript (no Phaser) so a server can run the same code later.
import type { StarterId } from './starters';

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
  run: 300, // chosen: 10% slower base movement for more deliberate spacing (research/15)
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
  hp: 110, // chosen: a small increase in time to kill
};

export const BLOCK = {
  cooldown: 4, // sources: UnboundLib block.cooldown = 4f
  duration: 0.5, // sources: ~0.5 s
  extend: 0.5, // sources: a reflected shot extends the block by ~0.5 s
};

/** Screen edges: max-HP damage + push back; an active block turns it into a launch. */
export const EDGE = {
  damageFraction: 0.10,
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

/** Moving parts and hazards (research/16). No source gives numbers; all values are chosen. */
export const PROP = {
  gravity: 2000, // loose bodies fall a little lighter than fighters
  maxFall: 1300,
  friction: 1900, // px/s^2 on the ground
  airDrag: 0.998,
  carryFriction: 2600, // a body on a moving body follows its speed with this acceleration (slips on a hard hit)
  bounceMin: 520, // a landing faster than this bounces a little
  bounce: 0.18,
  wallBounce: 0.3,
  pushSpeed: 210, // max walk speed while pushing a 1x1 crate (heavier bodies: / sqrt(mass))
  punch: 820, // punch impulse on a mass-1 body (px/s)
  punchLift: 300,
  bullet: 300, // bullet impulse on a mass-1 body
  hitSpeed: 430, // a body moving faster than this hurts the fighter it hits
  hitDamage: 14, // damage at hitSpeed; +1 per 14 px/s above, capped
  hitMax: 40,
  hitCd: 0.45, // s before the same body can hurt again
  belt: 150, // conveyor speed
  crumbleShake: 0.6, // s from the first step on a crumbling block to its fall
  crumbleBack: 6, // s until a fallen block returns (when the cell is free)
  laserWarn: 0.8, // s of thin warning line before the beam
  laserDamage: 45,
  laserHalf: 7, // half thickness of the beam hit zone
  sawDamage: 40,
  sawRadius: 30,
  ballDamage: 50,
  ballRadius: 30,
  slabHalfW: 1.5 * TILE, // not in sources: chosen (3 tiles across)
  slabHalfH: 0.5 * TILE, // not in sources: chosen (1 tile high, including spikes)
  slabDamage: 50, // not in sources: chosen
  slabLift: 560, // not in sources: chosen (px/s)
  barHalf: 10, // not in sources: chosen (20 px full thickness)
  barDamage: 40, // not in sources: chosen
  crushDamage: 50,
  hazardLaunch: 820, // launch speed away from a saw, ball or laser
  fuse: 0.7, // s from a lit barrel to its blast
  blastR: 130,
  blastMax: 55,
  blastMin: 10,
  blastKnock: 1000,
  maxBodies: 34, // crate rain stops adding bodies above this count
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
  damage: 14, // chosen: 8 punches kill 110 HP (7 with the +25% card); a gun hit does 28
  cooldown: 0.35, // chosen on the task: swing to swing
  windup: 0.08, // chosen: s from swing start to the hit frame (readable swing, a block can still answer)
  reach: 40, // chosen: shoulder to fist centre along the aim
  radius: 20, // chosen: fist hit circle; hits when it touches the foe capsule (so ~72 px shoulder-to-axis at most)
  knock: 650, // chosen: along the aim, stronger than a bullet (320)
  lift: 260, // chosen: upward kick so the target leaves the ground and the knock carries
  lunge: 190, // chosen: stronger forward pull on a tap
  recoveryPull: 90, // chosen: forward momentum after a landed melee hit
  stun: 0.12, // chosen: s of ignored move input for the victim
};

export type WeaponId = 'pistol' | 'shotgun' | 'sniper' | 'uzi' | 'minigun' | 'rocket' | 'grenade' | 'sword' | 'spear' | 'chainsaw' | 'swordShield' | 'hammer'
  | 'club' | 'charm' | 'phalanx' | 'venom' | 'axe' | 'flail' | 'storm' | 'summoner' | 'halberd' | 'crossbow'
  | 'akimbo' | 'akimboUzi' | 'm4' | 'turret';
/** pouch: venom bag that bursts into a cloud; cloud/storm/flail/minion/turret: world objects modelled as bullets (snapshot copies bullets).
 * bolt: the crossbow's heavy bolt (an ordinary flying shot that ignores a front guard and pins the rival). */
export type ProjectileKind = 'bullet' | 'pellet' | 'rocket' | 'grenade' | 'thrown' | 'pouch' | 'cloud' | 'storm' | 'flail' | 'minion' | 'bolt' | 'turret';

interface Weapon {
  name: string; ammo: number; cooldown: number; weight: number;
  projectile: ProjectileKind | null; speed: number; gravity: number; life: number;
  damage: number; knock: number; recoil: number; muzzle: number;
  rapid?: boolean; spin?: number; slow?: number; pellets?: number; spread?: number;
  blast?: number; bounce?: number; inherit?: number; reach?: number;
  dash?: number; meleeRadius?: number; recoveryPull?: number;
  /** Melee only: s from swing start to the hit frame. Defaults to PUNCH.windup. */
  windup?: number;
  /** Melee only: a hit does not cancel this wind-up (hammer, club, axe). Heals never have it. */
  armour?: boolean;
  /** Melee only: HP restored on the hit frame instead of an attack (Mender's Charm). */
  heal?: number;
  /** Move speed multiplier while the swing winds up. */
  swingSlow?: number;
  /** Melee only: upward speed added on hit (default PUNCH.lift), and the share of knock that goes vertical (default 0.4). */
  lift?: number; vertMul?: number;
  /** Melee only: always launch upward by this much (hammer). */
  launch?: number;
  /** Melee only: half-angle (rad) of a wide cleave; the hit tests 5 points along the arc. */
  arc?: number;
  /** Passive front guard: frontal bullet/pellet damage multiplier. */
  guard?: number;
  /** Passive front guard against melee: damage multiplier (knock is halved). */
  meleeGuard?: number;
  /** Share of a guard or block the hit still passes through (axe). */
  pierce?: number;
  /** Melee only: the hit chips a crate tile at the contact point. */
  crack?: boolean;
  /** Melee only: the hit pulls the rival toward the wielder at this speed instead of knocking them away (halberd hook). */
  hook?: number;
  range: readonly [number, number];
}

// Research/19 first pass. All values not inherited from GUN/MOVE: not in sources: chosen.
export const WEAPONS: Record<WeaponId, Weapon> = {
  pistol: { name: 'PISTOL', ammo: GUN.ammo, cooldown: GUN.cooldown, weight: 3, projectile: 'bullet', speed: GUN.bulletSpeed, gravity: GUN.bulletGravity, life: GUN.life, damage: GUN.damage, knock: GUN.knock, recoil: GUN.recoilAir, muzzle: GUN.muzzle, range: [200, 420] },
  shotgun: { name: 'SHOTGUN', ammo: 4, cooldown: 0.75, weight: 3, projectile: 'pellet', speed: 1000, gravity: 520, life: 0.32, damage: 11, knock: 160, recoil: 850, muzzle: 44, pellets: 6, spread: 0.22, range: [50, 175] },
  sniper: { name: 'SNIPER', ammo: 4, cooldown: 1, weight: 2, projectile: 'bullet', speed: 3200, gravity: 0, life: GUN.life, damage: 70, knock: 560, recoil: 600, muzzle: 64, range: [290, 600] },
  uzi: { name: 'UZI', ammo: 24, cooldown: 0.08, weight: 2, projectile: 'bullet', speed: 1250, gravity: 520, life: GUN.life, damage: 8, knock: 115, recoil: 25, muzzle: 34, rapid: true, spread: 0.08, range: [120, 310] },
  minigun: { name: 'MINIGUN', ammo: 60, cooldown: 0.045, weight: 1, projectile: 'bullet', speed: 1300, gravity: 520, life: GUN.life, damage: 6, knock: 90, recoil: 55, muzzle: 55, rapid: true, spread: 0.12, spin: 0.4, slow: 0.6, range: [130, 360] },
  rocket: { name: 'BAZOOKA', ammo: 2, cooldown: 0.9, weight: 1.5, projectile: 'rocket', speed: 650, gravity: 120, life: GUN.life, damage: PROP.blastMax, knock: PROP.blastKnock, recoil: 450, muzzle: 50, blast: 110, range: [140, 440] },
  grenade: { name: 'GRENADE', ammo: 3, cooldown: 0.6, weight: 2, projectile: 'grenade', speed: 720, gravity: MOVE.gravity, life: 1.6, damage: PROP.blastMax, knock: PROP.blastKnock, recoil: 0, muzzle: 26, blast: 120, bounce: 0.45, inherit: 0.25, range: [135, 270] },
  sword: { name: 'SWORD', ammo: 14, cooldown: 0.32, weight: 2, projectile: null, speed: 0, gravity: 0, life: 0, damage: 34, knock: 900, recoil: 0, muzzle: 62, reach: 62, range: [0, 55] },
  spear: { name: 'SPEAR', ammo: 8, cooldown: 0.56, weight: 2.5, projectile: null, speed: 0, gravity: 0, life: 0, damage: 32, knock: 820, recoil: 0, muzzle: 72, reach: 98, dash: 740, meleeRadius: 11, recoveryPull: 35, range: [35, 140] },
  chainsaw: { name: 'CHAINSAW', ammo: 22, cooldown: 0.13, weight: 1.7, projectile: null, speed: 0, gravity: 0, life: 0, damage: 11, knock: 115, recoil: 0, muzzle: 64, reach: 64, meleeRadius: 15, dash: 55, recoveryPull: 15, range: [0, 58] },
  swordShield: { name: 'SWORD + SHIELD', ammo: 12, cooldown: 0.42, weight: 1.65, projectile: null, speed: 0, gravity: 0, life: 0, damage: 27, knock: 595, recoil: 0, muzzle: 59, reach: 59, dash: 145, guard: 0.55, range: [0, 52] },
  hammer: { name: 'HAMMER', ammo: 7, cooldown: 0.72, weight: 1.4, projectile: null, speed: 0, gravity: 0, life: 0, damage: 43, knock: 1250, recoil: 0, muzzle: 66, reach: 66, meleeRadius: 24, dash: 145, windup: 0.22, armour: true, launch: 380, range: [0, 60] }, // windup: chosen (heavy, readable; a hit or block can still answer)
  // S6 weapons (weapons-proposal.md). First-pass values: not in sources: chosen; balance waits for Alex.
  club: { name: 'BRUTE CLUB', ammo: 6, cooldown: 0.85, weight: 1.2, projectile: null, speed: 0, gravity: 0, life: 0, damage: 36, knock: 1500, recoil: 0, muzzle: 70, reach: 70, meleeRadius: 30, dash: 90, windup: 0.28, armour: true, lift: 120, vertMul: 0.12, crack: true, range: [0, 62] },
  charm: { name: "MENDER'S CHARM", ammo: 4, cooldown: 1, weight: 0.9, projectile: null, speed: 0, gravity: 0, life: 0, damage: 0, knock: 0, recoil: 0, muzzle: 24, reach: 24, dash: 0, windup: 0.45, heal: 14, swingSlow: 0.4, range: [240, 420] },
  phalanx: { name: 'PHALANX SPEAR', ammo: 10, cooldown: 0.5, weight: 1.3, projectile: null, speed: 0, gravity: 0, life: 0, damage: 26, knock: 760, recoil: 0, muzzle: 88, reach: 88, meleeRadius: 12, dash: 260, slow: 0.92, guard: 0.5, meleeGuard: 0.7, range: [30, 120] },
  venom: { name: 'VENOM POWDER', ammo: 3, cooldown: 0.7, weight: 1.1, projectile: 'pouch', speed: 620, gravity: MOVE.gravity * 0.55, life: 1.4, damage: 4, knock: 120, recoil: 0, muzzle: 26, range: [140, 360] },
  axe: { name: 'BATTLE AXE', ammo: 7, cooldown: 0.7, weight: 1.2, projectile: null, speed: 0, gravity: 0, life: 0, damage: 40, knock: 1000, recoil: 0, muzzle: 64, reach: 64, meleeRadius: 22, dash: 160, windup: 0.16, armour: true, arc: 0.9, pierce: 0.35, range: [0, 58] },
  flail: { name: 'SPIKED FLAIL', ammo: 5, cooldown: 1.3, weight: 1, projectile: 'flail', speed: 0, gravity: 0, life: 1.2, damage: 9, knock: 460, recoil: 0, muzzle: 58, slow: 1, range: [0, 50] },
  storm: { name: 'STORM STAFF', ammo: 3, cooldown: 0.9, weight: 0.9, projectile: 'storm', speed: 0, gravity: 0, life: 2.15, damage: 7, knock: 180, recoil: 0, muzzle: 30, range: [110, 260] },
  summoner: { name: 'SUMMONER STAFF', ammo: 3, cooldown: 1.2, weight: 0.8, projectile: 'minion', speed: 260, gravity: MOVE.gravity, life: 3.5, damage: 8, knock: 300, recoil: 0, muzzle: 20, range: [160, 380] },
  // Longest melee reach. A slow low sweep (no armour) whose hook pulls the rival in.
  halberd: { name: 'HALBERD', ammo: 7, cooldown: 0.8, weight: 1, projectile: null, speed: 0, gravity: 0, life: 0, damage: 30, knock: 600, recoil: 0, muzzle: 112, reach: 112, meleeRadius: 14, dash: 110, recoveryPull: 20, windup: 0.2, swingSlow: 0.6, hook: 560, vertMul: 0.1, lift: 140, range: [55, 125] },
  // One heavy bolt, long reload. It ignores a front guard and pins the rival briefly (S6.boltPin).
  crossbow: { name: 'CROSSBOW', ammo: 4, cooldown: 1.25, weight: 1, projectile: 'bolt', speed: 1500, gravity: 140, life: 1.2, damage: 38, knock: 320, recoil: 80, muzzle: 40, range: [120, 640] },
  // Pair weapons: picking up a second pistol (or uzi) while holding one turns it into the pair.
  // Shots alternate hands (render only); the sim fires from the same shoulder point.
  akimbo: { name: 'AKIMBO PISTOLS', ammo: 6, cooldown: 0.17, weight: 1.6, projectile: 'bullet', speed: GUN.bulletSpeed, gravity: GUN.bulletGravity, life: GUN.life, damage: 24, knock: 260, recoil: 120, muzzle: GUN.muzzle, spread: 0.035, range: [180, 400] },
  akimboUzi: { name: 'AKIMBO UZIS', ammo: 40, cooldown: 0.05, weight: 1, projectile: 'bullet', speed: 1250, gravity: 520, life: GUN.life, damage: 7, knock: 100, recoil: 30, muzzle: 34, rapid: true, spread: 0.11, range: [110, 290] },
  // Accurate full-auto rifle: slower than the uzi, but flatter, faster rounds that keep their line at range.
  m4: { name: 'M4', ammo: 20, cooldown: 0.12, weight: 1.8, projectile: 'bullet', speed: 1900, gravity: 200, life: GUN.life, damage: 14, knock: 200, recoil: 70, muzzle: 48, rapid: true, spread: 0.025, range: [200, 520] },
  // One deploy: the turret lands at your feet and fires at the rival (TURRET.*). Rival hits destroy it.
  turret: { name: 'TURRET', ammo: 1, cooldown: 0.5, weight: 1, projectile: 'turret', speed: 1300, gravity: MOVE.gravity, life: 7, damage: 9, knock: 140, recoil: 0, muzzle: 30, range: [140, 420] }, // bots close in below TURRET.range - 60 before deploying
};

/** Two equal spawn classes: ranged guns and casts, and melee (hand-held, including the flail and the charm). */
export function isMeleeWeapon(kind: WeaponId): boolean {
  const p = WEAPONS[kind].projectile;
  return p === null || p === 'flail';
}

/** Picking up the same single gun again turns it into the pair. */
export const PAIRS: Partial<Record<WeaponId, WeaponId>> = { pistol: 'akimbo', uzi: 'akimboUzi' };

/** Deployed turret (first pass: not in sources: chosen). */
export const TURRET = {
  halfW: 11, halfH: 13, // body box around the centre
  headY: -8, // barrel pivot above the centre
  warm: 0.5, // s from landing to the first shot
  interval: 0.38, // s between shots
  range: 520, // px to the rival
  hp: 3, // rival hits that destroy it
  spread: 0.04, // rad of random error per shot
  ahead: 30, // px in front of the owner where it is placed
};

/** World-object timings for the S6 kinds (first pass: not in sources: chosen). */
export const S6 = {
  cloudR: 60, cloudLife: 2.2, cloudBurnDps: 10, cloudBurnHold: 0.6, pouchR: 7,
  stormReach: 260, stormWarn: 0.35, stormHalfW: 11, stormH: 150, stormTick: 0.2, stormSlow: 0.6, stormSlowTime: 0.4,
  flailR: 58, flailBall: 12, flailSpin: 10, flailHitGap: 0.3, flailMoveMul: 0.6,
  minionHalfW: 7, minionHalfH: 14, minionHop: 560, minionPause: 0.5, minionGap: 18,
  boltPin: 0.45, boltPinSlow: 0.1, hookLock: 0.22,
};

// Only a fighter with an explicit offline kit gets the larger magazines. Adding the
// card's flat amount here keeps "+2" true even on the largest temporary items.
const PRACTICE_AMMO: Record<WeaponId, number> = {
  pistol: 6, shotgun: 6, sniper: 5, uzi: 32, minigun: 80, rocket: 3, grenade: 4,
  sword: 18, spear: 10, chainsaw: 28, swordShield: 16, hammer: 9,
  club: 8, charm: 5, phalanx: 13, venom: 4, axe: 9, flail: 6, storm: 4, summoner: 4, halberd: 9, crossbow: 5,
  akimbo: 10, akimboUzi: 52, m4: 26, turret: 2,
};

export function magazine(kind: WeaponId, stats: Stats): number {
  if (stats.starter) {
    const extended = PRACTICE_AMMO[kind] + stats.ammo - GUN.ammo;
    return Math.max(stats.ammoMin, Math.ceil(extended * stats.ammoMul));
  }
  const ammo = WEAPONS[kind].ammo;
  const adjusted = Math.min(ammo * stats.ammo / GUN.ammo, kind === 'pistol' ? Infinity : Math.floor(ammo * 1.5));
  return Math.max(stats.ammoMin, Math.ceil(adjusted * stats.ammoMul));
}

/** Gun items that fall into the arena. */
export const ITEM = {
  firstDelay: 1.5, // chosen: s after round start (task: 1-2 s)
  healthChance: 0.16,
  healFraction: 0.20,
  interval: 4.5, // chosen: more frequent mid-fight drops
  cap: 3, // chosen: most pickups lying on the floor at once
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
  /** Absent in PvP, chain matches and unmodified D5 replays. */
  starter?: StarterId;
  /** Practice starter reach only. Borrowed equipment keeps its original range. */
  meleeReachMul?: number;
  damageMul: number;
  bounces: number;
  ammo: number;
  ammoMul: number;
  ammoMin: number;
  reloadMul: number;
  speedMul: number;
  maxHp: number;
  bulletSpeedMul: number;
  knockMul: number;
  airJumps: number;
  /** Bullets added to every shot (Triple Shot +2) and the total fan angle in degrees they spread over. */
  extraShots: number;
  spreadDeg: number;
  /** Bullet radius multiplier (hit size) and gravity multiplier (0 = straight). */
  bulletScale: number;
  bulletGravityMul: number;
  /** Boom: bullets explode on impact (radius px, 0 = off) with this centre damage. */
  explodeR: number;
  explodeDmg: number;
  /** Burn / Freeze: applied to the foe by a bullet hit (seconds 0 = off). */
  burnDps: number;
  burnTime: number;
  slowMul: number;
  slowTime: number;
  /** Grow: bullet size and damage x min(growCap, 1 + growRate * seconds of flight). growRate 0 = off. */
  growRate: number;
  growCap: number;
  /** Drill: bullets fly through walls. */
  drill: boolean;
  /** Share of dealt damage healed to the dealer. */
  leech: number;
  /** Homing: max bullet turn rate toward the foe, rad/s (0 = off). */
  homing: number;
  /** Phoenix: revives per fight, share of max HP after it, invulnerable seconds. */
  revive: number;
  reviveHp: number;
  reviveInvuln: number;
  /** Huge: multiplier on the radius that bullets hit (map collision unchanged). */
  bodyScale: number;
  /** Block abilities (active upgrades): teleport px along the aim, shockwave radius and push, magazine refill. */
  teleport: number;
  shockR: number;
  shockPushX: number;
  shockPushY: number;
  onBlockRefill: boolean;
  /** Echo Reload: one-hit decoy lifetime. Quick Shield: brief invulnerability and movement slow. */
  decoyTime: number;
  blockInvuln: number;
  blockSlowMul: number;
  blockSlowTime: number;
  /** Block cooldown multiplier, damage multiplier of a bullet reflected by a block. */
  blockCdMul: number;
  reflectDmgMul: number;
  /** Fist and sword damage multiplier. */
  meleeDmgMul: number;
  /** Jump launch speed multiplier (a jump 25% lower = sqrt(0.75)), recoil multiplier, knockback taken multiplier. */
  jumpMul: number;
  recoilMul: number;
  knockTakenMul: number;
}

export function baseStats(): Stats {
  return {
    damageMul: 1,
    bounces: 0,
    ammo: GUN.ammo,
    ammoMul: 1,
    ammoMin: 1,
    reloadMul: 1,
    speedMul: 1,
    maxHp: MOVE.hp,
    bulletSpeedMul: 1,
    knockMul: 1,
    airJumps: 1, // base double jump (Alex 2026-12-11); cards may add more
    extraShots: 0, spreadDeg: 0, bulletScale: 1, bulletGravityMul: 1,
    explodeR: 0, explodeDmg: 0, burnDps: 0, burnTime: 0, slowMul: 1, slowTime: 0,
    growRate: 0, growCap: 1, drill: false, leech: 0, homing: 0,
    revive: 0, reviveHp: 0, reviveInvuln: 0, bodyScale: 1,
    teleport: 0, shockR: 0, shockPushX: 0, shockPushY: 0, onBlockRefill: false,
    decoyTime: 0, blockInvuln: 0, blockSlowMul: 1, blockSlowTime: 0,
    blockCdMul: 1, reflectDmgMul: 1, meleeDmgMul: 1, jumpMul: 1, recoilMul: 1, knockTakenMul: 1,
  };
}
