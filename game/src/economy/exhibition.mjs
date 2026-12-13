// Generated from 707d7bd56ec34f2ef1e7f7a50138d273e638d72d by scripts/freeze-duel-replay.mjs. Historical duels only.

// src/chain/sdk/blindfight.ts
import { encodePacked, keccak256 } from "viem";

// src/chain/sdk/cards.gen.ts
var CARDS = {
  "version": "cards-v2.1",
  "factBits": {
    "MELEE": 0,
    "BLAST": 1,
    "WORLD": 2,
    "CLOSE": 3,
    "LONG": 4,
    "VICTIM_AIR": 5,
    "KILLER_AIR": 6,
    "REBOUND": 7,
    "BLOCK": 8,
    "FLAWLESS": 9
  },
  "factMask": 1023,
  "maxKills": 4,
  "scoring": {
    "roundWin": 4,
    "vulnHit": 2,
    "bountyBonus": 1,
    "missionKill": 2,
    "missionCap": 3,
    "missionCapSabotaged": 1,
    "allInFail": 2,
    "comeback": 4,
    "finalBlow": 3,
    "cleanSheet": 5,
    "cleanSheetMaxHits": 1,
    "jackpot": 4,
    "safetyNet": 3,
    "allInRound6Only": 1
  },
  "styles": [
    "aggressive",
    "careful"
  ],
  "vulnMask": [
    32,
    8,
    36,
    7,
    148,
    512,
    256,
    64
  ],
  "missionWord": [
    65568,
    64,
    9,
    7,
    65744,
    65920,
    66064,
    68
  ],
  "intrigueKind": [
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8
  ],
  "ids": {
    "vulnerability": [
      "vul_clipped_wings",
      "vul_glass_jaw",
      "vul_vertigo",
      "vul_brittle",
      "vul_blindside",
      "vul_outclassed",
      "vul_parried",
      "vul_dive_bombed"
    ],
    "mission": [
      "mis_skeet",
      "mis_dive_bomb",
      "mis_brawler",
      "mis_ring_out",
      "mis_trick_shot",
      "mis_riposte",
      "mis_flawless",
      "mis_daredevil"
    ],
    "intrigue": [
      "int_comeback",
      "int_insurance",
      "int_all_in",
      "int_sabotage",
      "int_final_blow",
      "int_bounty",
      "int_clean_sheet",
      "int_jackpot"
    ],
    "upgrade": [
      "upg_double_jump",
      "upg_ricochet",
      "upg_leech",
      "upg_shockwave",
      "upg_blink",
      "upg_quick_shield",
      "upg_overcharge",
      "upg_mirror",
      "upg_railgun",
      "upg_buckshot",
      "upg_boom",
      "upg_homing",
      "upg_phoenix",
      "upg_huge",
      "upg_haymaker",
      "upg_knockout"
    ],
    "curse": [
      "cur_glass_bones",
      "cur_lead_boots",
      "cur_slow_hands",
      "cur_kickback",
      "cur_small_mag",
      "cur_rusty_shield",
      "cur_sluggish",
      "cur_featherweight"
    ]
  }
};

// src/chain/sdk/blindfight.ts
var ROUNDS = 6;
var MAX_KILLS = CARDS.maxKills;
function shuffle(seed, domain, n) {
  const keyed = Array.from({ length: n }, (_, i) => ({
    i,
    k: BigInt(keccak256(encodePacked(["uint32", "uint8", "uint8"], [seed >>> 0, domain, i])))
  }));
  keyed.sort((a, b) => a.k < b.k ? -1 : a.k > b.k ? 1 : 0);
  return keyed.map((e) => e.i);
}
function publicDeals(publicSeed) {
  const up = shuffle(publicSeed, 1, 16);
  return { upgrade3: up.slice(0, 4), upgrade5: up.slice(4, 8), curse: shuffle(publicSeed, 2, 8).slice(0, 3) };
}

// src/match-config.ts
var LIVE_BATTLE_TIMEOUT_S = 45;

// src/net/protocol.ts
var END_S = 1.9;
function quantize(i) {
  return unpackInput(packInput(i));
}
function packInput(i) {
  const f = (i.jumpHeld ? 1 : 0) | (i.jumpPressed ? 2 : 0) | (i.fire ? 4 : 0) | (i.block ? 8 : 0) | (i.crouch ? 16 : 0);
  return [Math.round(Math.max(-1, Math.min(1, i.mx)) * 100), f, Math.max(-AIM_MAX, Math.min(AIM_MAX, Math.round(wrapAngle(i.aim) * 1e3)))];
}
function unpackInput(w) {
  const f = w[1] | 0;
  return { mx: Math.max(-100, Math.min(100, w[0] | 0)) / 100, jumpHeld: !!(f & 1), jumpPressed: !!(f & 2), fire: !!(f & 4), block: !!(f & 8), crouch: !!(f & 16), aim: Math.max(-AIM_MAX, Math.min(AIM_MAX, w[2] | 0)) / 1e3 };
}
var AIM_MAX = 3141;
function wrapAngle(a) {
  if (!Number.isFinite(a)) return 0;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// src/sim/constants.ts
var TILE = 40;
var COLS = 32;
var ROWS = 18;
var WORLD_W = TILE * COLS;
var WORLD_H = TILE * ROWS;
var DT = 1 / 60;
var MOVE = {
  // Hitbox = capsule matching the drawn Stick Fight stickman (research/08 item 1, option a): 24 x 64 px standing.
  hw: 12,
  // half width (capsule radius)
  hh: 32,
  // half height standing (64 px; the drawn figure is 63-67 px)
  gravity: 2250,
  // measured: Stick Fight footage 36 H/s^2 x 64 px / 63 px (research/15)
  fallMul: 1.15,
  // not in sources: chosen (light fall, a little snappier than the rise)
  run: 300,
  // chosen: 10% slower base movement for more deliberate spacing (research/15)
  accGround: 3e3,
  // not in sources: chosen (full speed in 0.11 s; footage: full run speed within 0.33 s incl. start-up)
  accAir: 2400,
  // not in sources: chosen (footage: air reversal ~1400 px/s^2; owner wants strong air control)
  friction: 1700,
  // not in sources: chosen (stop in 0.2 s; footage skid is ~0.5 s, cut for control)
  jump: 770,
  // measured: launch 12 H/s x 64 px / 63 px, apex 132 px = 3.3 tiles (research/15)
  jumpCut: 0.45,
  // not in sources: chosen
  coyote: 0.1,
  // not in sources: chosen
  buffer: 0.12,
  // not in sources: chosen
  wallSlide: 140,
  // not in sources: chosen (fighters stick to walls)
  wallClimb: 620,
  // not in sources: chosen (upward impulse of one wall jump)
  wallStick: 40,
  // not in sources: chosen (small push into the wall while holding toward it)
  wallPush: 120,
  // not in sources: chosen (small push away when not holding toward the wall)
  wallRestore: 0.22,
  // not in sources: chosen (jump returns this long after the last jump; rhythmic taps beat mashing)
  crouchHalf: 19,
  // measured: Stick Fight crouch is -40 % height (38 px of 64; fits a 1-tile = 40 px gap)
  crouchFall: 1.8,
  // not in sources: chosen (gravity multiplier while falling and crouching in the air)
  maxFallCrouch: 1500,
  // not in sources: chosen
  maxFall: 1100,
  // not in sources: chosen
  hp: 110
  // chosen: a small increase in time to kill
};
var BLOCK = {
  cooldown: 4,
  // sources: UnboundLib block.cooldown = 4f
  duration: 0.5,
  // sources: ~0.5 s
  extend: 0.5
  // sources: a reflected shot extends the block by ~0.5 s
};
var EDGE = {
  damage: 50,
  // not in sources: chosen ("heavy damage"; two edge hits kill)
  cooldown: 0.5,
  // not in sources: chosen (no repeat damage while pushed back in)
  blockWindow: 0.15,
  // not in sources: chosen (block ended this recently still counts)
  lock: 0.3,
  // not in sources: chosen (air control off after a bounce)
  push: { side: 500, bottom: 1100, top: 400 },
  // not in sources: chosen
  bounce: { side: 1100, bottom: 1500, top: 700 }
  // not in sources: chosen (bottom: high; sides: far)
};
var MECH = {
  iceAccMul: 0.25,
  // not in sources: chosen (ground acceleration on ice)
  iceFrictionMul: 0.08,
  // not in sources: chosen (a full-speed stop slides ~5 tiles)
  softDrop: 0.25,
  // not in sources: chosen (s soft platforms are ignored after a Down press)
  crateHp: 2,
  // not in sources: chosen (bullet hits to break a crate)
  spring: 1450,
  // not in sources: chosen (launch speed: ~10 rows up at normal gravity)
  spikeDamage: 35,
  // not in sources: chosen (three touches kill)
  spikeLaunch: 950,
  // not in sources: chosen
  spikeDepth: 0.6,
  // not in sources: chosen (lower share of the cell that hurts)
  phaseWarn: 0.7
  // not in sources: chosen (s of blinking before a phase swap; render only)
};
var PROP = {
  gravity: 2e3,
  // loose bodies fall a little lighter than fighters
  maxFall: 1300,
  friction: 1900,
  // px/s^2 on the ground
  airDrag: 0.998,
  carryFriction: 2600,
  // a body on a moving body follows its speed with this acceleration (slips on a hard hit)
  bounceMin: 520,
  // a landing faster than this bounces a little
  bounce: 0.18,
  wallBounce: 0.3,
  pushSpeed: 210,
  // max walk speed while pushing a 1x1 crate (heavier bodies: / sqrt(mass))
  punch: 820,
  // punch impulse on a mass-1 body (px/s)
  punchLift: 300,
  bullet: 300,
  // bullet impulse on a mass-1 body
  hitSpeed: 430,
  // a body moving faster than this hurts the fighter it hits
  hitDamage: 14,
  // damage at hitSpeed; +1 per 14 px/s above, capped
  hitMax: 40,
  hitCd: 0.45,
  // s before the same body can hurt again
  belt: 150,
  // conveyor speed
  crumbleShake: 0.6,
  // s from the first step on a crumbling block to its fall
  crumbleBack: 6,
  // s until a fallen block returns (when the cell is free)
  laserWarn: 0.8,
  // s of thin warning line before the beam
  laserDamage: 45,
  laserHalf: 7,
  // half thickness of the beam hit zone
  sawDamage: 40,
  sawRadius: 30,
  ballDamage: 50,
  ballRadius: 30,
  slabHalfW: 1.5 * TILE,
  // not in sources: chosen (3 tiles across)
  slabHalfH: 0.5 * TILE,
  // not in sources: chosen (1 tile high, including spikes)
  slabDamage: 50,
  // not in sources: chosen
  slabLift: 560,
  // not in sources: chosen (px/s)
  barHalf: 10,
  // not in sources: chosen (20 px full thickness)
  barDamage: 40,
  // not in sources: chosen
  crushDamage: 50,
  hazardLaunch: 820,
  // launch speed away from a saw, ball or laser
  fuse: 0.7,
  // s from a lit barrel to its blast
  blastR: 130,
  blastMax: 55,
  blastMin: 10,
  blastKnock: 1e3,
  maxBodies: 34
  // crate rain stops adding bodies above this count
};
var GUN = {
  bulletSpeed: 1150,
  // not in sources: chosen
  bulletGravity: 520,
  // not in sources: chosen
  bulletR: 5,
  // not in sources: chosen
  damage: 28,
  // chosen on Alex's request (higher time to kill): 4 hits kill 100 HP; with the +25% damage card 3 hits (ROUNDS: ~55, two hits)
  ammo: 3,
  // sources: 3
  reload: 2,
  // sources: ~2 s
  cooldown: 0.3,
  // sources: ~0.3 s
  knock: 320,
  // not in sources: chosen (shots push what they hit)
  recoilAir: 160,
  // not in sources: chosen
  life: 2.2,
  // not in sources: chosen
  muzzle: 34,
  // not in sources: chosen (shoulder to barrel tip of the drawn gun)
  shoulderY: -20
  // not in sources: chosen (drawn shoulder, relative to the hitbox centre)
};
var PUNCH = {
  damage: 14,
  // chosen: 8 punches kill 110 HP (7 with the +25% card); a gun hit does 28
  cooldown: 0.35,
  // chosen on the task: swing to swing
  windup: 0.08,
  // chosen: s from swing start to the hit frame (readable swing, a block can still answer)
  reach: 40,
  // chosen: shoulder to fist centre along the aim
  radius: 20,
  // chosen: fist hit circle; hits when it touches the foe capsule (so ~72 px shoulder-to-axis at most)
  knock: 650,
  // chosen: along the aim, stronger than a bullet (320)
  lift: 260,
  // chosen: upward kick so the target leaves the ground and the knock carries
  lunge: 190,
  // chosen: stronger forward pull on a tap
  recoveryPull: 90,
  // chosen: forward momentum after a landed melee hit
  stun: 0.12
  // chosen: s of ignored move input for the victim
};
var WEAPONS = {
  pistol: { name: "PISTOL", ammo: GUN.ammo, cooldown: GUN.cooldown, weight: 3, projectile: "bullet", speed: GUN.bulletSpeed, gravity: GUN.bulletGravity, life: GUN.life, damage: GUN.damage, knock: GUN.knock, recoil: GUN.recoilAir, muzzle: GUN.muzzle, range: [200, 420] },
  shotgun: { name: "SHOTGUN", ammo: 4, cooldown: 0.75, weight: 3, projectile: "pellet", speed: 1e3, gravity: 520, life: 0.32, damage: 11, knock: 160, recoil: 850, muzzle: 44, pellets: 6, spread: 0.22, range: [50, 175] },
  sniper: { name: "SNIPER", ammo: 4, cooldown: 1, weight: 2, projectile: "bullet", speed: 3200, gravity: 0, life: GUN.life, damage: 70, knock: 560, recoil: 600, muzzle: 64, range: [290, 600] },
  uzi: { name: "UZI", ammo: 24, cooldown: 0.08, weight: 2, projectile: "bullet", speed: 1250, gravity: 520, life: GUN.life, damage: 8, knock: 115, recoil: 25, muzzle: 34, auto: true, spread: 0.08, range: [120, 310] },
  minigun: { name: "MINIGUN", ammo: 60, cooldown: 0.045, weight: 1, projectile: "bullet", speed: 1300, gravity: 520, life: GUN.life, damage: 6, knock: 90, recoil: 55, muzzle: 55, auto: true, spread: 0.12, spin: 0.4, slow: 0.6, range: [130, 360] },
  rocket: { name: "ROCKET", ammo: 2, cooldown: 0.9, weight: 1.5, projectile: "rocket", speed: 650, gravity: 120, life: GUN.life, damage: PROP.blastMax, knock: PROP.blastKnock, recoil: 450, muzzle: 50, blast: 110, range: [140, 440] },
  grenade: { name: "GRENADE", ammo: 3, cooldown: 0.6, weight: 2, projectile: "grenade", speed: 720, gravity: MOVE.gravity, life: 1.6, damage: PROP.blastMax, knock: PROP.blastKnock, recoil: 0, muzzle: 26, blast: 120, bounce: 0.45, inherit: 0.25, range: [135, 270] },
  sword: { name: "SWORD", ammo: 14, cooldown: 0.32, weight: 2, projectile: null, speed: 0, gravity: 0, life: 0, damage: 34, knock: 900, recoil: 0, muzzle: 62, reach: 62, range: [0, 55] },
  arcLance: { name: "ARC LANCE", ammo: 8, cooldown: 0.56, weight: 2.5, projectile: null, speed: 0, gravity: 0, life: 0, damage: 32, knock: 820, recoil: 0, muzzle: 72, reach: 98, dash: 740, meleeRadius: 11, recoveryPull: 35, range: [35, 140] },
  mitt: { name: "POP MITT", ammo: 5, cooldown: 0.48, weight: 1, projectile: null, speed: 0, gravity: 0, life: 0, damage: 24, knock: 850, recoil: 0, muzzle: 54, reach: 54, meleeRadius: 24, dash: 95, recoveryPull: -540, range: [24, 65] },
  // One tile in one tick for bot lead. Once placed the spot is stationary.
  jelly: { name: "JELLY STAMP", ammo: 1, cooldown: 0.4, weight: 0.6, projectile: "jelly", speed: TILE / DT, gravity: 0, life: 4, damage: 0, knock: 0, recoil: 0, muzzle: 0, range: [0, 80] },
  loop: { name: "LOOP DISC", ammo: 4, cooldown: 0.85, weight: 0.9, projectile: "loop", speed: 620, gravity: 0, life: 1.25, damage: 27, knock: 370, recoil: 70, muzzle: 36, range: [90, 260] },
  puff: { name: "CLOUD PUFF", ammo: 3, cooldown: 0.75, weight: 0.7, projectile: "puff", speed: 300, gravity: 0, life: 1.8, damage: 0, knock: 290, recoil: 235, muzzle: 38, range: [80, 230] },
  hopstar: { name: "HOPSTAR", ammo: 5, cooldown: 0.57, weight: 0.9, projectile: "hopstar", speed: 570, gravity: 1560, life: 1.8, damage: 22, knock: 390, recoil: 75, muzzle: 35, range: [75, 280] }
};
var PRACTICE_AMMO = {
  pistol: 6,
  shotgun: 6,
  sniper: 5,
  uzi: 32,
  minigun: 80,
  rocket: 3,
  grenade: 4,
  sword: 18,
  arcLance: 10,
  mitt: 6,
  jelly: 1,
  loop: 5,
  puff: 4,
  hopstar: 6
};
function magazine(kind, stats) {
  if (stats.starter) {
    if (kind === "jelly") return 1;
    const extended = PRACTICE_AMMO[kind] + stats.ammo - GUN.ammo;
    return Math.max(stats.ammoMin, Math.ceil(extended * stats.ammoMul));
  }
  const ammo = WEAPONS[kind].ammo;
  const adjusted = Math.min(ammo * stats.ammo / GUN.ammo, kind === "pistol" ? Infinity : Math.floor(ammo * 1.5));
  return Math.max(stats.ammoMin, Math.ceil(adjusted * stats.ammoMul));
}
var ITEM = {
  firstDelay: 1.5,
  // chosen: s after round start (task: 1-2 s)
  interval: 4.5,
  // chosen: more frequent mid-fight drops
  cap: 3,
  // chosen: most pickups lying on the floor at once
  gravity: 1800,
  // chosen: lighter than a fighter, so it floats down readable
  maxFall: 700,
  // chosen
  halfW: 14,
  // chosen: half width of the drawn gun
  halfH: 6,
  // chosen
  pickupR: 16,
  // chosen: pickup radius added to the fighter capsule (touch)
  spawnY: -30,
  // chosen: above the top edge
  duel: 0.6
  // chosen: first drop is placed for equal walking distance; 0..1 share of candidates kept by fairness
};
function baseStats() {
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
    airJumps: 1,
    // base double jump (Alex 2026-12-11); cards may add more
    extraShots: 0,
    spreadDeg: 0,
    bulletScale: 1,
    bulletGravityMul: 1,
    explodeR: 0,
    explodeDmg: 0,
    burnDps: 0,
    burnTime: 0,
    slowMul: 1,
    slowTime: 0,
    growRate: 0,
    growCap: 1,
    drill: false,
    leech: 0,
    homing: 0,
    revive: 0,
    reviveHp: 0,
    reviveInvuln: 0,
    bodyScale: 1,
    teleport: 0,
    shockR: 0,
    shockPushX: 0,
    shockPushY: 0,
    onBlockRefill: false,
    decoyTime: 0,
    blockInvuln: 0,
    blockSlowMul: 1,
    blockSlowTime: 0,
    blockCdMul: 1,
    reflectDmgMul: 1,
    meleeDmgMul: 1,
    jumpMul: 1,
    recoilMul: 1,
    knockTakenMul: 1
  };
}

// src/sim/map.ts
var ARENA_1 = [
  "................................",
  "#..............................#",
  "#..............................#",
  "#..............................#",
  "#..............................#",
  "#...######............######...#",
  "#..............................#",
  "#..............................#",
  "#...........########...........#",
  "#..............................#",
  "#..............................#",
  "#.######..................######.#",
  "#..............................#",
  "#..............................#",
  "#.......A.......##.......B.....#",
  "####..........######..........####",
  "################################",
  "################################"
];
var K = {
  EMPTY: 0,
  SOLID: 1,
  ICE: 2,
  // solid, low grip
  SOFT: 3,
  // one-way platform: pass up through it, Down drops through, bullets pass
  CRATE: 4,
  // solid, breaks after CRATE_HP bullet hits
  PHASE_R: 5,
  // solid while the red set is active
  PHASE_G: 6,
  // solid while the green set is active
  SPRING: 7,
  // solid, launches up on landing
  SPIKES: 8,
  // not solid, hurts on touch
  BELT_L: 9,
  // solid conveyor, carries what stands on it to the left
  BELT_R: 10,
  // solid conveyor, carries to the right
  CRUMBLE: 11,
  // solid; shakes when stood on, falls, comes back later
  GLASS: 12
  // solid until one bullet or punch breaks it
};
function mirrorProp(p) {
  const mp = (path) => path ? { ...path, dx: -path.dx } : void 0;
  switch (p.t) {
    case "platform":
    case "crusher":
      return { ...p, c: COLS - p.c - p.w, path: mp(p.path) };
    case "laser":
      return { ...p, c: COLS - 1 - p.c, dir: p.dir === "left" ? "right" : p.dir === "right" ? "left" : p.dir, path: mp(p.path) };
    case "saw":
      return { ...p, c: COLS - 1 - p.c, path: mp(p.path), orbit: p.orbit ? { ...p.orbit, dir: -(p.orbit.dir ?? 1), phase: 0.5 - (p.orbit.phase ?? 0) } : void 0 };
    case "ball":
    case "slab":
      return { ...p, c: COLS - 1 - p.c, amp: -p.amp };
    case "bar":
      return { ...p, c: COLS - 1 - p.c, angle: Math.PI - p.angle, speed: -p.speed };
  }
}
function symProps(props) {
  return props.flatMap((p) => [p, mirrorProp(p)]);
}
var CHAR_KIND = {
  "#": K.SOLID,
  i: K.ICE,
  "=": K.SOFT,
  c: K.CRATE,
  r: K.PHASE_R,
  n: K.PHASE_G,
  "^": K.SPRING,
  x: K.SPIKES,
  "<": K.BELT_L,
  ">": K.BELT_R,
  u: K.CRUMBLE,
  G: K.GLASS
};
var DEFAULT_RULES = { gravity: 1, phasePeriod: 4, lava: null, rain: null, fallOut: false };
function kindSolid(k) {
  return k === K.SOLID || k === K.ICE || k === K.CRATE || k === K.PHASE_R || k === K.SPRING || k === K.BELT_L || k === K.BELT_R || k === K.CRUMBLE || k === K.GLASS;
}
function parseBodies(lines) {
  const out = [];
  const used = /* @__PURE__ */ new Set();
  const at = (c, r) => r >= 0 && r < ROWS && c >= 0 && c < COLS ? lines[r][c] : ".";
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const ch = at(c, r);
      if (used.has(r * COLS + c)) continue;
      if (ch === "o") out.push({ kind: "crate", c, r, w: 1, h: 1 });
      else if (ch === "e") out.push({ kind: "barrel", c, r, w: 1, h: 1 });
      else if (ch === "O" && at(c + 1, r) === "O" && at(c, r + 1) === "O" && at(c + 1, r + 1) === "O") {
        out.push({ kind: "big", c, r, w: 2, h: 2 });
        for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]]) used.add((r + dr) * COLS + c + dc);
      } else if (ch === "l") {
        let w = 1;
        while (w < 4 && at(c + w, r) === "l") w++;
        for (let k = 0; k < w; k++) used.add(r * COLS + c + k);
        out.push(w === 1 ? { kind: "crate", c, r, w: 1, h: 1 } : { kind: "long", c, r, w, h: 1 });
      }
    }
  }
  return out;
}
function parseMap(name, rows, rules = {}, props = []) {
  const solid = new Uint8Array(COLS * ROWS);
  const kind = new Uint8Array(COLS * ROWS);
  const spawns = [];
  const lines = [];
  for (let r = 0; r < ROWS; r++) {
    const line = (rows[r] ?? "").slice(0, COLS).padEnd(COLS, ".");
    lines.push(line);
    for (let c = 0; c < COLS; c++) {
      const ch = line[c];
      const k = CHAR_KIND[ch] ?? K.EMPTY;
      kind[r * COLS + c] = k;
      if (kindSolid(k)) solid[r * COLS + c] = 1;
      if (ch === "A") spawns[0] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
      if (ch === "B") spawns[1] = { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
    }
  }
  if (!spawns[0] || !spawns[1]) throw new Error(`map ${name}: spawns A and B are required`);
  return { name, solid, kind, spawns: [spawns[0], spawns[1]], rows: lines, rules: { ...DEFAULT_RULES, ...rules }, bodies: parseBodies(lines), props };
}
function cloneMap(m) {
  return { ...m, solid: m.solid.slice() };
}
function kindAt(map, c, r) {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return K.EMPTY;
  return map.kind[r * COLS + c];
}
var MAPS = [parseMap("Arena", fixWidths(ARENA_1))];
function fixWidths(rows) {
  return rows.map((row) => {
    if (row.length <= COLS) return row.padEnd(COLS, ".");
    const extra = row.length - COLS;
    const left = Math.floor(extra / 2);
    return row.slice(left, left + COLS);
  });
}
function solidAt(map, px, py) {
  const c = Math.floor(px / TILE);
  const r = Math.floor(py / TILE);
  if (c < 0 || c >= COLS) return true;
  if (r < 0) return false;
  if (r >= ROWS) return true;
  return map.solid[r * COLS + c] === 1;
}
function tileSolid(map, c, r) {
  if (c < 0 || c >= COLS) return true;
  if (r < 0) return false;
  if (r >= ROWS) return true;
  return map.solid[r * COLS + c] === 1;
}
function lineOfSight(map, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.ceil(len / 10);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (solidAt(map, x0 + dx * t, y0 + dy * t)) return false;
  }
  return true;
}

// src/sim/aim-assist.ts
var DEG = Math.PI / 180;
var AIM_ASSIST = {
  cone: 10 * DEG,
  maxPull: 2 * DEG,
  taper: 2 * DEG
};
function shortestDelta(from, to) {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}
function softAimAngle(rawAim, targetAim) {
  if (!Number.isFinite(rawAim) || !Number.isFinite(targetAim)) return rawAim;
  const delta = shortestDelta(rawAim, targetAim);
  const error = Math.abs(delta);
  if (error >= AIM_ASSIST.cone) return rawAim;
  const fade = Math.min(1, (AIM_ASSIST.cone - error) / AIM_ASSIST.taper);
  const pull = Math.min(error, AIM_ASSIST.maxPull) * fade;
  return rawAim + Math.sign(delta) * pull;
}

// src/sim/nav.ts
function jumpRows(m) {
  return Math.floor(MOVE.jump * MOVE.jump / (2 * MOVE.gravity * m.rules.gravity) / TILE);
}
function reachCols(m) {
  return Math.round(4 / Math.sqrt(m.rules.gravity));
}
function standable(m, c, r) {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
  if (kindAt(m, c, r) === K.SPIKES) return false;
  return !tileSolid(m, c, r) && !tileSolid(m, c, r - 1) && (tileSolid(m, c, r + 1) || kindAt(m, c, r + 1) === K.SOFT);
}
function landing(m, c, r) {
  for (let y = Math.max(0, r); y < ROWS; y++) if (standable(m, c, y)) return y;
  return -1;
}
var cellX = (c) => c * TILE + TILE / 2;
var cellFeet = (r) => (r + 1) * TILE;
function canReach(m, c0, r0, c1, r1) {
  const dc = c1 - c0;
  const dr = r1 - r0;
  if (dr < -jumpRows(m) || Math.abs(dc) > reachCols(m)) return false;
  const apex = Math.min(r0, r1) - (dr < 0 ? 1 : 0);
  for (let r = apex - 1; r <= r0; r++) if (tileSolid(m, c0, r)) return false;
  for (let r = apex - 1; r <= r1; r++) if (tileSolid(m, c1, r)) return false;
  const y = cellFeet(apex) - TILE / 2;
  return lineOfSight(m, cellX(c0), y, cellX(c1), y) && lineOfSight(m, cellX(c0), y - TILE * 0.6, cellX(c1), y - TILE * 0.6);
}
function bfs(m, c0, r0, c1, r1) {
  const key = (c, r) => r * COLS + c;
  const prev = new Int16Array(COLS * ROWS).fill(-1);
  const q = [key(c0, r0)];
  prev[q[0]] = q[0];
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    const c = k % COLS;
    const r = (k - c) / COLS;
    if (c === c1 && r === r1) {
      const path = [];
      for (let x = k; ; x = prev[x]) {
        path.unshift({ c: x % COLS, r: Math.floor(x / COLS) });
        if (prev[x] === x) break;
      }
      return path;
    }
    const up = jumpRows(m);
    const reach = reachCols(m);
    for (let dc = -reach; dc <= reach; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = /* @__PURE__ */ new Set();
      for (let dr = -up; dr <= 0; dr++) cand.add(r + dr);
      const low = landing(m, nc, r + 1);
      if (low >= 0) cand.add(low);
      for (const nr of cand) {
        if (!standable(m, nc, nr)) continue;
        const nk = key(nc, nr);
        if (prev[nk] !== -1 || !canReach(m, c, r, nc, nr)) continue;
        prev[nk] = k;
        q.push(nk);
      }
    }
  }
  return null;
}
var hopMemo = /* @__PURE__ */ new Map();
function hopKey(m, c0, r0) {
  return `${m.rules.gravity}|${c0}|${r0}|${String.fromCharCode(...m.solid)}|${String.fromCharCode(...m.kind)}`;
}
function hopDistances(m, c0, r0) {
  const key = hopKey(m, c0, r0);
  const hit = hopMemo.get(key);
  if (hit) return hit;
  const out = hopDistancesRaw(m, c0, r0);
  if (hopMemo.size >= 256) hopMemo.delete(hopMemo.keys().next().value);
  hopMemo.set(key, out);
  return out;
}
function hopDistancesRaw(m, c0, r0) {
  const dist = new Int16Array(COLS * ROWS).fill(-1);
  const q = [r0 * COLS + c0];
  dist[q[0]] = 0;
  const up = jumpRows(m);
  const reach = Math.max(1, Math.round(4 / Math.sqrt(m.rules.gravity)));
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    const c = k % COLS;
    const r = (k - c) / COLS;
    for (let dc = -reach; dc <= reach; dc++) {
      const nc = c + dc;
      if (nc < 0 || nc >= COLS) continue;
      const cand = /* @__PURE__ */ new Set();
      for (let dr = -up; dr <= 0; dr++) cand.add(r + dr);
      const low = landing(m, nc, r + 1);
      if (low >= 0) cand.add(low);
      for (const nr of cand) {
        if (!standable(m, nc, nr)) continue;
        const nk = nr * COLS + nc;
        if (dist[nk] !== -1 || !canReach(m, c, r, nc, nr)) continue;
        dist[nk] = dist[k] + 1;
        q.push(nk);
      }
    }
  }
  return dist;
}

// src/sim/fields.ts
var HW = MOVE.hw;
var FIELD = {
  wellR: 300,
  // px pull radius
  wellCore: 24,
  // px core radius
  wellPull: 1500,
  // px/s^2 on fighters at the centre (linear fall-off to 0 at r)
  wellPullBullet: 5200,
  // px/s^2 on bullets at the centre
  wellDamage: 40,
  wellLaunch: 900,
  // px/s away from the core
  windRamp: 0.3,
  // s up and down
  windShelter: 3
  // tiles: a solid cell this close upwind, at chest height, blocks the gust
};
var WIND = { calm: 3.2, warn: 0.8, gust: 2, ground: 120, air: 220, bullet: 900 };
var REG = /* @__PURE__ */ new Map();
function setFields(name, f) {
  REG.set(name, { gates: f.gates ?? [], wells: f.wells ?? [], wind: f.wind ?? null });
}
function fieldsOf(m) {
  return REG.get(m.name);
}
function vgate(c, r, len, dx = 0.5) {
  return { vertical: true, pos: (c + dx) * TILE, s0: r * TILE, s1: (r + len) * TILE };
}
function hgate(c, r, len) {
  return { vertical: false, pos: r * TILE, s0: c * TILE, s1: (c + len) * TILE };
}
function mirrorGate(g) {
  return g.vertical ? { ...g, pos: WORLD_W - g.pos } : { ...g, s0: WORLD_W - g.s1, s1: WORLD_W - g.s0 };
}
function well(c, r, orbit) {
  return { x: c * TILE, y: r * TILE, r: FIELD.wellR, core: FIELD.wellCore, orbit };
}
function wellAt(h, t) {
  if (!h.orbit) return h;
  const a = h.orbit.phase + t / h.orbit.period * Math.PI * 2;
  return { x: h.x + Math.cos(a) * h.orbit.r, y: h.y + Math.sin(a) * h.orbit.r, r: h.r, core: h.core };
}
function windAt(wind, t) {
  const period = wind.calm + wind.warn + wind.gust;
  const cyc = Math.floor(t / period);
  const ph = t - cyc * period;
  const dir = cyc % 2 === 0 ? 1 : -1;
  const g0 = wind.calm + wind.warn;
  const ramp = FIELD.windRamp;
  let s = 0;
  if (ph >= g0) s = Math.min(1, (ph - g0) / ramp, (period - ph) / ramp);
  const warn = ph >= wind.calm && ph < g0 ? (ph - wind.calm) / wind.warn : 0;
  return { dir, s: Math.max(0, s), warn };
}
function sheltered(map, p, dir) {
  const r = Math.floor((p.y - p.hh * 0.3) / TILE);
  if (r < 0 || r >= ROWS) return false;
  const c0 = Math.floor(p.x / TILE);
  for (let k = 1; k <= FIELD.windShelter; k++) {
    const c = c0 - dir * k;
    if (c < 0 || c >= COLS) return false;
    if (map.solid[r * COLS + c] === 1) return true;
  }
  return false;
}
function fieldSteer(w, p, mx) {
  const f = fieldsOf(w.map);
  if (!f || !p.alive) return mx;
  for (const h0 of f.wells) {
    const h = wellAt(h0, w.time);
    const dx = p.x - h.x;
    if (Math.hypot(dx, p.y - h.y) < h.core + 120) return dx >= 0 ? 1 : -1;
  }
  if (f.wind) {
    const wd = windAt(f.wind, w.time);
    if (wd.s > 0 || wd.warn > 0.6) {
      const feet = p.y + p.hh;
      const ahead = p.x + wd.dir * TILE * 1.6;
      if (ahead < 70 || ahead > WORLD_W - 70 || !solidAt(w.map, ahead, feet + 20)) return -wd.dir;
    }
  }
  return mx;
}
function boxFree(map, x, y, hw, hh) {
  const e = 0.01;
  const c0 = Math.floor((x - hw + e) / TILE);
  const c1 = Math.floor((x + hw - e) / TILE);
  const r0 = Math.floor((y - hh + e) / TILE);
  const r1 = Math.floor((y + hh - e) / TILE);
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= ROWS) continue;
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= COLS) continue;
      if (map.solid[r * COLS + c] === 1) return false;
    }
  }
  return true;
}
function cross(from, to, px, py, nx, ny) {
  const a0 = from.vertical ? px - from.pos : py - from.pos;
  const a1 = from.vertical ? nx - from.pos : ny - from.pos;
  if (!(a0 < 0 && a1 >= 0 || a0 >= 0 && a1 < 0)) return null;
  const k = a0 / (a0 - a1);
  const along = from.vertical ? py + (ny - py) * k : px + (nx - px) * k;
  if (along < from.s0 || along > from.s1) return null;
  const t = (along - from.s0) / (from.s1 - from.s0);
  const outAlong = to.s0 + t * (to.s1 - to.s0);
  const rest = from.vertical ? ny - along : nx - along;
  return from.vertical ? { x: to.pos + a1, y: outAlong + rest } : { x: outAlong + rest, y: to.pos + a1 };
}
function through(g, px, py, nx, ny) {
  return cross(g.a, g.b, px, py, nx, ny) ?? (g.oneWay ? null : cross(g.b, g.a, px, py, nx, ny));
}
function fieldsPre(w) {
  const f = fieldsOf(w.map);
  if (!f || !f.gates.length) return null;
  const bullets = /* @__PURE__ */ new Map();
  for (const bl of w.bullets) bullets.set(bl.id, [bl.x, bl.y]);
  const guns = /* @__PURE__ */ new Map();
  for (const g of w.guns) guns.set(g.id, g.y);
  return { bullets, guns };
}
function gatePlayer(w, p, x0, y0, ev) {
  const f = fieldsOf(w.map);
  if (!f || !f.gates.length) return;
  for (const g of f.gates) {
    const o = through(g, x0, y0, p.x, p.y);
    if (!o || !boxFree(w.map, o.x, o.y, HW, p.hh)) continue;
    if (o.y - p.hh < 0 || o.y + p.hh > WORLD_H || o.x - HW < 0 || o.x + HW > WORLD_W) continue;
    ev.push({ t: "gate", who: p.id, x: p.x, y: p.y, x2: o.x, y2: o.y });
    p.x = o.x;
    p.y = o.y;
    p.grounded = false;
    return;
  }
}
function floorUnder(map, x, y) {
  const c = Math.floor(x / TILE);
  if (c < 0 || c >= COLS) return false;
  for (let r = Math.max(0, Math.floor(y / TILE)); r < ROWS; r++) {
    if (map.solid[r * COLS + c] === 1 || kindAt(map, c, r) === K.SOFT) return true;
  }
  return false;
}
function stepFields(w, pre, ev) {
  const f = fieldsOf(w.map);
  if (!f) return;
  const map = w.map;
  if (pre) {
    for (const b of w.bullets) {
      const q = pre.bullets.get(b.id);
      if (!q) continue;
      for (const g of f.gates) {
        const o = through(g, q[0], q[1], b.x, b.y);
        if (!o || !boxFree(map, o.x, o.y, 2, 2)) continue;
        ev.push({ t: "gate", who: -1, x: b.x, y: b.y, x2: o.x, y2: o.y });
        b.x = o.x;
        b.y = o.y;
        break;
      }
    }
    for (const gi of w.guns) {
      const y0 = pre.guns.get(gi.id);
      if (y0 === void 0 || gi.landed) continue;
      for (const g of f.gates) {
        const o = through(g, gi.x, y0, gi.x, gi.y);
        if (!o || !boxFree(map, o.x, o.y, 8, 8) || !floorUnder(map, o.x, o.y)) continue;
        ev.push({ t: "gate", who: -2, x: gi.x, y: gi.y, x2: o.x, y2: o.y });
        gi.x = o.x;
        gi.y = o.y;
        break;
      }
    }
  }
  if (f.wells.length) {
    const wells = f.wells.map((h) => wellAt(h, w.time));
    for (const p of w.players) {
      if (!p.alive) continue;
      for (const h of wells) {
        const dx = h.x - p.x;
        const dy = h.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < h.r) {
          const a = FIELD.wellPull * (1 - d / h.r) * DT;
          p.vx += dx / d * a;
          p.vy += dy / d * a;
        }
        if (p.edgeCd > 0 || capsuleDist(p, h.x, h.y) > h.core + HW) continue;
        const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
        const ux = -dx / d;
        const uy = -dy / d;
        p.vx = ux * FIELD.wellLaunch;
        p.vy = uy * FIELD.wellLaunch - 200;
        p.grounded = false;
        p.edgeCd = EDGE.cooldown;
        p.lockT = EDGE.lock * 0.5;
        const dmg = blocked ? 0 : FIELD.wellDamage;
        p.hp -= dmg;
        ev.push({ t: "hazard", p: p.id, x: h.x, y: h.y, dmg, blocked });
        if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: "world" });
        break;
      }
    }
    const keep = [];
    for (const b of w.bullets) {
      let gone = false;
      for (const h of wells) {
        const dx = h.x - b.x;
        const dy = h.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < h.core) {
          gone = true;
          ev.push({ t: "gate", who: -3, x: b.x, y: b.y, x2: h.x, y2: h.y });
          break;
        }
        if (d < h.r) {
          const a = FIELD.wellPullBullet * (1 - d / h.r) * DT;
          b.vx += dx / d * a;
          b.vy += dy / d * a;
        }
      }
      if (!gone) keep.push(b);
    }
    w.bullets = keep;
  }
  if (f.wind) {
    const { dir, s } = windAt(f.wind, w.time);
    if (s > 0) {
      for (const p of w.players) {
        if (!p.alive || sheltered(map, p, dir)) continue;
        moveAxis(w, p, dir * s * (p.grounded ? f.wind.ground : f.wind.air) * DT, 0);
      }
      for (const b of w.bullets) b.vx += dir * s * f.wind.bullet * DT;
    }
  }
}

// src/sim/toys.ts
var featured = /* @__PURE__ */ new Map([
  ["Bookends", "puff"],
  ["Footprints", "hopstar"],
  ["Turnstile", "loop"],
  ["High Five", "mitt"],
  ["Trapdoor Derby", "jelly"]
]);
function firstDrop(name) {
  return featured.get(name) ?? "pistol";
}
function toyFlight(kind) {
  return kind === "jelly" || kind === "loop" || kind === "puff" || kind === "hopstar";
}
var turnAt = 0.42;
function returning(b) {
  return b.kind === "loop" && !b.reflected && b.age >= turnAt;
}
function advanceToy(b) {
  if (returning(b) && b.age - DT < turnAt) {
    b.vx = -b.vx;
    b.vy = -b.vy;
  }
}
var stampLift = 930;
var stampRise = stampLift * stampLift / (2 * MOVE.gravity);
function safeFloor(w, c, r) {
  if (c < 0 || c >= COLS || r < 3 || r >= ROWS || r * TILE >= w.lavaY) return false;
  const k = kindAt(w.map, c, r);
  if (k !== K.SOFT && k !== K.SOLID && k !== K.ICE) return false;
  if (!standable(w.map, c, r - 1)) return false;
  const x = (c + 0.5) * TILE, y = r * TILE - MOVE.hh;
  if (bodyHit(w, x, y, TILE / 2, MOVE.hh)) return false;
  let top = Math.max(0, y - MOVE.hh - stampRise);
  for (let row = r - 1; row >= Math.floor(top / TILE); row--) {
    if (w.map.solid[row * COLS + c]) {
      top = (row + 1) * TILE;
      break;
    }
    for (let col = c - 1; col <= c + 1; col++) {
      if (kindAt(w.map, col, row) === K.SPIKES) return false;
    }
    if (dangerAt(w, x, (row + 0.5) * TILE, TILE / 2, TILE / 2)) return false;
  }
  for (const well2 of fieldsOf(w.map)?.wells ?? []) {
    const h = wellAt(well2, w.time);
    const dx = Math.max(0, Math.abs(h.x - x) - TILE / 2);
    const dy = Math.max(0, top - h.y, h.y - r * TILE);
    if (Math.hypot(dx, dy) <= h.core + MOVE.hw) return false;
  }
  return true;
}
function stampSpot(w, p) {
  const feet = p.y + p.hh;
  const start = Math.ceil((feet - 0.01) / TILE);
  const forward = Math.cos(p.aim) >= 0 ? 1 : -1;
  for (const offset of [forward, 0]) {
    const c = Math.floor(p.x / TILE) + offset;
    if (c < 0 || c >= COLS) continue;
    const x = (c + 0.5) * TILE;
    for (let r = start; r <= start + 2 && r < ROWS; r++) {
      if (!w.map.solid[r * COLS + c] && kindAt(w.map, c, r) !== K.SOFT) continue;
      const y = r * TILE;
      if (safeFloor(w, c, r) && lineOfSight(w.map, p.x, p.y, x, y - 2)) return { x, y };
      break;
    }
  }
  return null;
}
function keepStamp(w, b) {
  return b.life > 0 && safeFloor(w, Math.floor(b.x / TILE), Math.round(b.y / TILE));
}
function landOnStamp(w, p, events) {
  const b = w.bullets.find((q) => q.kind === "jelly");
  if (!b || Math.abs(p.y + p.hh - b.y) > 1 || Math.abs(p.x - b.x) > TILE / 2) return;
  if (b.life <= DT || !keepStamp(w, b)) return;
  b.life = 0;
  const headroom = Math.max(0, p.y - p.hh - 4);
  p.vy = -Math.min(stampLift, Math.sqrt(2 * MOVE.gravity * headroom)) * Math.sqrt(w.map.rules.gravity);
  p.grounded = false;
  p.coyote = 0;
  p.launched = true;
  p.jumpsLeft = 1 + p.stats.airJumps;
  events.push({ t: "spring", p: p.id, x: b.x, y: b.y });
}
function catchDisc(p, b) {
  const speed = Math.hypot(b.vx, b.vy) || 1;
  p.vx += b.vx / speed * 175;
  p.vy = Math.min(p.vy, -155);
  p.grounded = false;
}
function puffLift(p, b, ev) {
  const speed = Math.hypot(b.vx, b.vy) || 1;
  p.vx += b.vx / speed * b.knock * p.stats.knockTakenMul;
  p.vy = Math.min(p.vy, -660 * p.stats.knockTakenMul);
  p.grounded = false;
  p.launched = true;
  if (b.owner !== p.id) p.sinceFoeHit = 0;
  ev.push({ t: "spring", p: p.id, x: b.x, y: b.y });
}

// src/sim/starters.ts
var LOAN_SECONDS = 5;
var STARTER_PROFILES = {
  fists: [
    { damage: 23, knock: 430, run: 1.11, cooldown: 0.24, reload: 0, reach: 50, dash: 195 },
    { damage: 29, knock: 495, run: 1.17, cooldown: 0.2, reload: 0, reach: 55, dash: 225 }
  ],
  sword: [
    { damage: 28, knock: 740, run: 1.08, cooldown: 0.4, reload: 1, reach: 62, dash: 180 },
    { damage: 37, knock: 900, run: 1.12, cooldown: 0.35, reload: 0.8, reach: 72, dash: 215 }
  ],
  pistol: [
    { damage: 17, knock: 270, run: 1, cooldown: 0.3, reload: 1.4 },
    { damage: 24, knock: 320, run: 1, cooldown: 0.25, reload: 1.1 }
  ],
  sniper: [
    { damage: 28, knock: 320, run: 0.96, cooldown: 1.25, reload: 1.95 },
    { damage: 37, knock: 450, run: 0.96, cooldown: 1.1, reload: 1.7 }
  ]
};
function activeStarter(p) {
  const id = p.stats.starter;
  if (!id || !p.usingStarter || p.weapon !== (id === "fists" ? null : id)) return void 0;
  const row = STARTER_PROFILES[id][p.boosted ? 1 : 0];
  const mul2 = p.stats.meleeReachMul ?? 1;
  return row.reach !== void 0 && mul2 !== 1 ? { ...row, reach: row.reach * mul2 } : row;
}
function attackCooldown(p) {
  return activeStarter(p)?.cooldown ?? (p.weapon ? WEAPONS[p.weapon].cooldown : PUNCH.cooldown);
}
function reloadDuration(p) {
  return (activeStarter(p)?.reload ?? GUN.reload) * p.stats.reloadMul;
}
function equipStarter(p) {
  const id = p.stats.starter;
  if (!id) return;
  p.usingStarter = true;
  p.loanT = 0;
  p.weapon = id === "fists" ? null : id;
  p.ammo = p.weapon ? magazine(p.weapon, p.stats) : 0;
  p.reloadT = p.spinT = 0;
  p.pickupFire = false;
}
function canCollect(p, item) {
  if (item.kind === "boost") return !!p.stats.starter && !p.boosted;
  if (p.stats.starter) return !!p.usingStarter && !((item.waitForExit ?? 0) & 1 << p.id);
  return !p.weapon || p.weapon === "pistol" && item.kind !== "pistol";
}
var early = ["pistol", "sword", "uzi", "shotgun", "mitt", "loop", "hopstar", "arcLance"];
var late = ["sniper", "minigun", "rocket", "grenade", "arcLance", "shotgun"];
function indoorDrops(w) {
  const pads = [];
  const [left, right] = w.map.spawns;
  const center = (left.x + right.x) / (2 * TILE);
  const ground = Math.max(left.y, right.y) / TILE;
  for (let c = 1; c < COLS - 1; c++) {
    for (let r = ROWS - 2; r >= 1; r--) {
      const feet = (r + 1) * TILE;
      if (feet > w.lavaY - TILE || !standable(w.map, c, r)) continue;
      if (kindAt(w.map, c, r - 1) === K.SPIKES || kindAt(w.map, c, r + 1) === K.SPRING) continue;
      const x = (c + 0.5) * TILE;
      if (bodyHit(w, x, feet - MOVE.hh, MOVE.hw, MOVE.hh)) continue;
      let roof = r - 1;
      while (roof >= 0 && !w.map.solid[roof * COLS + c] && kindAt(w.map, c, roof) !== K.SOFT) roof--;
      const y = roof < 0 ? ITEM.spawnY : (roof + 1) * TILE + ITEM.halfH + 2;
      if (bodyHit(w, x, y, ITEM.halfW, ITEM.halfH)) continue;
      const gap = Math.abs(c + 0.5 - center) + Math.max(0, ground - r - 3);
      pads.push({ c, y, gap });
      break;
    }
  }
  const best = Math.min(...pads.map((s) => s.gap));
  return pads.filter((s) => s.gap <= best + 1);
}
function chargeDue(w, first) {
  const n = w.nextGunId;
  return (n === (first !== "pistol" ? 2 : 1) || n >= 4 && n % 3 === 1) && w.players.some((p) => p.stats.starter && !p.boosted) && !w.guns.some((g) => g.kind === "boost");
}
function practiceDrop(w, first, random) {
  const n = w.nextGunId;
  const featured2 = first !== "pistol";
  if (n === 1 && featured2) return first;
  if (chargeDue(w, first)) return "boost";
  const pool = w.time >= 8 && n >= 3 && n % 2 === 1 ? late : early;
  return pool[Math.floor(random() * pool.length)];
}
function practiceDropInterval(time, first, featured2) {
  if (first) return featured2 ? 1.8 : 2.9;
  return time < 8 ? 4 : time < 14 ? 3.2 : 2.4;
}

// src/sim/cards-data.json
var cards_data_default = {
  version: "cards-v2.1",
  status: "PROVISIONAL v2.1 (2026-12-11): owner decisions D1-D4 applied (PLAN.md D-log); Upgrade/Curse numbers from A5 pass 2 (BALANCE.md P2.7); re-check in pass 3",
  source: "context/10-build/cards/CARDS.md",
  killFactEncoding: "Wire format (contracts/docs/WIRE.md): one uint16 word per death, in the order the deaths happened. Bits 0-9 = kill-fact mask (bits below); bits 10-13 = reserved, must be 0; bit 14 = selfOut; bit 15 = killer seat credited with the round point (0 = seat A, 1 = seat B; the victim is the other seat). A credited kill has bit 14 = 0; its facts may be 0 (a plain gunshot with no fact) and it still sets lastKiller. No cause bit set = gunshot. A self-kill (killer == victim) or SELF-OUT (arena death with no foe hit in the last 3.0 s) has bit 14 = 1 and facts = 0: the foe named in bit 15 gets the round point, no secret card or hint counts it, and lastKiller does not change; facts other than 0 with bit 14 = 1 revert BadReport. A Phoenix revive is not a death and makes no record. A same-step double kill makes two records. Max 4 kill records per round report. All facts read the state at the START of the kill step (before the killing hit moves anyone).",
  killFacts: [
    {
      id: "MELEE",
      bit: 0,
      rule: "The killing damage came from a fist or a sword.",
      detail: "Unchanged. Weapon in hand at the hit.",
      measuredPerKillRate: 0.175,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "BLAST",
      bit: 1,
      rule: "The killing damage came from an explosion.",
      detail: "Unchanged: rocket, grenade, barrel, Boom upgrade. Rare without an explosive (0.8%); never the only way to complete a card.",
      measuredPerKillRate: 8e-3,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "WORLD",
      bit: 2,
      rule: "The foe knocked the victim into the arena: an arena death with a foe hit in the last 3.0 s.",
      detail: "Arena = screen edge, lava, spikes, saw, laser, crush, ball, slab, bar. 'Foe hit' = any damage or knockback from the foe (bullet, pellet, punch, sword, blast, Shockwave push, reflected bullet). An arena death with no foe hit in 3.0 s is a SELF-OUT: mask 0.",
      measuredPerKillRate: 0.174,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "CLOSE",
      bit: 3,
      rule: "Point-blank: killer and victim centres at most 64 px apart (one body height). Not set on arena deaths.",
      detail: "Measured centre to centre at the START of the kill step.",
      measuredPerKillRate: 0.298,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "LONG",
      bit: 4,
      rule: "Ranged: a bullet, pellet, rocket or grenade kill from at least 120 px (3 tiles, about two body heights). Not set on melee or arena deaths.",
      detail: "Label in the UI: 'from range'. Measured at the START of the kill step.",
      measuredPerKillRate: 0.156,
      label: "ranged",
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "VICTIM_AIR",
      bit: 5,
      rule: "The victim had been off the ground for at least 0.25 s, not wall sliding, at the start of the kill step.",
      detail: "Pre-step state: the killing hit itself does not count as lifting the victim.",
      measuredPerKillRate: 0.336,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "KILLER_AIR",
      bit: 6,
      rule: "The killer had been off the ground for at least 0.25 s, not wall sliding, at the start of the kill step.",
      detail: "Pre-step state.",
      measuredPerKillRate: 0.313,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "REBOUND",
      bit: 7,
      rule: "The killing bullet or pellet had bounced off a wall, or a block reflected it.",
      detail: "Unchanged. Needs a 'reflected' flag on projectiles. Rare without Ricochet (2.5%); never the only way to complete a card.",
      measuredPerKillRate: 0.025,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "BLOCK",
      bit: 8,
      rule: "The killer's block was active or ended at most 3.0 s before the kill.",
      detail: "sinceBlock <= 3.0 (was 1.0).",
      measuredPerKillRate: 0.327,
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    },
    {
      id: "FLAWLESS",
      bit: 9,
      rule: "Barely hurt: the killer has lost at most 35 HP (one hit) at the kill.",
      detail: "killer.maxHp - killer.hp <= 35. Absolute HP, so Huge and Glass Bones do not move the line. Label in the UI: 'taken at most one hit'.",
      measuredPerKillRate: 0.28,
      label: "barely hurt",
      rateSource: "A5 pass-1 raw records (main, 28,327 kills) re-evaluated with v2 rules by cards/v2_analysis.py; self-outs count in the denominator"
    }
  ],
  scoring: {
    provisional: true,
    rounds: 6,
    battlesPerRound: "first to 2 kills (main game RULES.battlesPerRound = 2)",
    roundWin: 4,
    vulnHit: 2,
    missionKill: 2,
    missionCap: 3,
    missionCapSabotaged: 1,
    bountyBonus: 1,
    allInFail: 2,
    comeback: 4,
    finalBlow: 3,
    cleanSheet: 5,
    safetyNet: 3,
    copycat: 2,
    tieBreak: [
      "more round wins",
      "winner of round 6"
    ],
    total: "total[p] = roundWin*wins[p] + vuln[p] + mission[p] + bonus[p]",
    note: "v2: hidden points come only from kills the foe caused (self-outs carry mask 0).",
    roundWinStatus: "DECIDED by owner (PLAN.md D2, 2026-12-11); hidden-share target about 45%",
    cleanSheetMaxHits: 1,
    jackpot: 4,
    allInWindow: "round 6 only"
  },
  draft: {
    vulnerability: {
      round: 1,
      catalogue: 8,
      shown: 3,
      rule: "each seat bans 1 secretly; gets a random 1 of its 2 unbanned",
      rand: "FHE.randEbool() per seat",
      poolSource: "public match seed shuffle (preferred) or r=FHE.randEuint8(8), pool={r, r+3, r+5} mod 8",
      activeFrom: "round 1 fight"
    },
    mission: {
      round: 2,
      catalogue: 8,
      shown: 4,
      reserve: 4,
      rule: "secret pick; same pick = public BURN, each seat gets a hidden replacement from the reserve",
      rand: "FHE.randEuint8(4) per seat, drawn at setup for both seats every match (constant work)",
      poolSource: "seed shuffle: first 4 shown, last 4 reserve; or r=FHE.randEuint8(8), shown={r,r+1,r+3,r+4}, reserve={r+2,r+5,r+6,r+7} mod 8",
      activeFrom: "round 2 fight",
      botNote: "bot styles: careful = Skeet, Trick Shot, Riposte, Untouched; aggressive = Dive Bomb, Brawler, No Bullets, Daredevil"
    },
    upgrade: {
      rounds: [
        3,
        5
      ],
      catalogue: 16,
      shown: 4,
      rule: "pick 1; same pick = public BURN, neither gets it",
      rand: "public seed shuffle of 16; draft 3 = cards 0-3, draft 5 = cards 4-7 (8 distinct per match)",
      activeFrom: "the next fight"
    },
    curse: {
      round: 4,
      catalogue: 8,
      shown: 3,
      rule: "each seat bans 1; gets a random 1 of its 2 unbanned",
      rand: "coin per seat (FHE.randEbool), see risk R1 on when it may be decrypted",
      activeFrom: "round 4 fight to the end"
    },
    intrigue: {
      round: 6,
      catalogue: 8,
      shown: 4,
      rule: "secret pick; same pick = public BURN, neither gets it",
      rand: "pool from seed; Jackpot coin FHE.randEbool() per seat at setup",
      activeFrom: "settlement; reads the whole match"
    },
    bot: {
      vulnerabilityBan: "published policy over FHE.randEuint8(4) (values 0-2 = slot, 3 = no preference -> slot 0); uniform is not required for a choice",
      missionPick: "FHE.randEuint8(4) or policy",
      intriguePick: "FHE.randEuint8(4) or policy",
      upgradeAndCurse: "local, public data only (arch \xA79)"
    }
  },
  cards: [
    {
      id: "vul_clipped_wings",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 0,
      name: "Clipped Wings",
      text: "Dying in the air pays your foe.",
      pattern: {
        anyOf: [
          "VICTIM_AIR"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "Classic Stick Fight death: launched and shot mid-jump. Makes you play low and grounded once you know it.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_glass_jaw",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 1,
      name: "Glass Jaw",
      text: "Dying point-blank pays your foe.",
      pattern: {
        anyOf: [
          "CLOSE"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "Forces you to keep distance; the foe tests it by rushing you.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_vertigo",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 2,
      name: "Vertigo",
      text: "Dying in the air or to the arena pays your foe.",
      pattern: {
        anyOf: [
          "WORLD",
          "VICTIM_AIR"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "Falling is your fear: edges, lava and long jumps. Overlaps Clipped Wings, so a \u25CF on an air kill does not prove which.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_brittle",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 3,
      name: "Bulletproof",
      text: "Dying to anything but a bullet pays your foe.",
      pattern: {
        anyOf: [
          "MELEE",
          "BLAST",
          "WORLD"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "Ironic name, one rule to read: fists, swords, blasts and ring-outs hurt you. You avoid melee range and edges.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_blindside",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 4,
      name: "Blindside",
      text: "Dying to a ranged shot, ricochet or the arena pays.",
      pattern: {
        anyOf: [
          "LONG",
          "REBOUND",
          "WORLD"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "The kill you never saw coming. You hug the foe; Railgun and Ricochet users hunt you.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_outclassed",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 5,
      name: "Outclassed",
      text: "Foes missing 35 HP or less score when you die.",
      pattern: {
        anyOf: [
          "FLAWLESS"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "You must chip the foe first; trading damage early becomes a priority.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_parried",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 6,
      name: "Parried",
      text: "Dying within 3 s after your foe blocks pays them.",
      pattern: {
        anyOf: [
          "BLOCK"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "You stop shooting into a raised block; the foe baits with blocks.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "vul_dive_bombed",
      category: "vulnerability",
      visibility: "secret",
      dealIndex: 7,
      name: "Dive-Bombed",
      text: "Dying to a foe in mid-air pays them.",
      pattern: {
        anyOf: [
          "KILLER_AIR"
        ]
      },
      evaluatedOn: "victim",
      payout: "vulnHit to the killer per matching kill (settlement)",
      fun: "You watch the sky; jumping foes become a threat.",
      reference: "Coup/Love Letter hidden role + Mysterium 'hints not proof'; arch \xA74.3"
    },
    {
      id: "mis_skeet",
      category: "mission",
      visibility: "secret",
      dealIndex: 0,
      name: "Skeet",
      text: "Kill a foe who is in the air.",
      pattern: {
        anyOf: [
          "VICTIM_AIR"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "careful",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Shoot people out of the sky; reads as normal play, so it is a good bluff.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_dive_bomb",
      category: "mission",
      visibility: "secret",
      dealIndex: 1,
      name: "Dive Bomb",
      text: "Kill while you are in the air.",
      pattern: {
        anyOf: [
          "KILLER_AIR"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "aggressive",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Jump-shots and aerial sword strikes: flashy and visible.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_brawler",
      category: "mission",
      visibility: "secret",
      dealIndex: 2,
      name: "Brawler",
      text: "Kill with melee or point-blank.",
      pattern: {
        anyOf: [
          "MELEE",
          "CLOSE"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "aggressive",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Rush the foe, grab the sword. Loud, but Daredevil looks the same.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_ring_out",
      category: "mission",
      visibility: "secret",
      dealIndex: 3,
      name: "No Bullets",
      text: "Kill with anything but a bullet.",
      pattern: {
        anyOf: [
          "MELEE",
          "BLAST",
          "WORLD"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "aggressive",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Fists, swords, rockets and ring-outs. Mirror of Bulletproof; overlaps Brawler on melee and Daredevil on the arena.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_trick_shot",
      category: "mission",
      visibility: "secret",
      dealIndex: 4,
      name: "Trick Shot",
      text: "Kill from range, from mid-air or with a ricochet.",
      pattern: {
        anyOf: [
          "LONG",
          "KILLER_AIR",
          "REBOUND"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "careful",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Show-off shots. Ricochet only adds to it; range and air kills complete it without any Upgrade.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_riposte",
      category: "mission",
      visibility: "secret",
      dealIndex: 5,
      name: "Riposte",
      text: "Kill within 3 s after you block or by ricochet.",
      pattern: {
        anyOf: [
          "BLOCK",
          "REBOUND"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "careful",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Block, reflect, punish: the ROUNDS duel rhythm.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_flawless",
      category: "mission",
      visibility: "secret",
      dealIndex: 6,
      name: "Untouched",
      text: "Kill from range or with 35 HP or less missing.",
      pattern: {
        anyOf: [
          "FLAWLESS",
          "LONG"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "careful",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Patient play: keep your distance and your health. Overlaps Trick Shot on range.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "mis_daredevil",
      category: "mission",
      visibility: "secret",
      dealIndex: 7,
      name: "Daredevil",
      text: "Kill in mid-air, or knock your foe into the arena.",
      pattern: {
        anyOf: [
          "KILLER_AIR",
          "WORLD"
        ]
      },
      evaluatedOn: "killer",
      botStyle: "aggressive",
      payout: "missionKill per matching kill, at most missionCap kills (settlement)",
      fun: "Jump in, push out. Overlaps Dive Bomb and No Bullets.",
      reference: "Lords of Waterdeep secret Lord (hidden end-game bonus); Love Letter deduction; arch \xA74.3"
    },
    {
      id: "upg_double_jump",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 0,
      inDealTable: true,
      name: "Double Jump",
      text: "+1 jump in the air.",
      params: {
        airJumps: "+1"
      },
      engine: "main",
      feedsFacts: "KILLER_AIR",
      fun: "Instant feel change; the base game already has one air jump, this makes two.",
      reference: "Soul Knight / ROUNDS movement buffs"
    },
    {
      id: "upg_ricochet",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 1,
      inDealTable: true,
      name: "Ricochet",
      text: "Bullets bounce off walls twice.",
      params: {
        bounces: "+2"
      },
      engine: "main",
      feedsFacts: "REBOUND",
      fun: "Bank shots around cover; the only main source of REBOUND besides a block reflect.",
      reference: "ROUNDS Bouncy, Soul Knight Bouncing Bullets"
    },
    {
      id: "upg_leech",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 2,
      inDealTable: true,
      name: "Leech",
      text: "Hits heal you for a third of the damage.",
      params: {
        leech: 0.33
      },
      engine: "draft-port",
      feedsFacts: "FLAWLESS",
      fun: "Trades turn into wins; green beam reads at once.",
      reference: "ROUNDS Leech, Brotato life steal"
    },
    {
      id: "upg_shockwave",
      category: "upgrade",
      visibility: "public",
      tag: "active",
      dealIndex: 3,
      inDealTable: true,
      name: "Shockwave",
      text: "Blocking blasts the foe away.",
      params: {
        shockR: 200,
        shockPushX: 650,
        shockPushY: 350
      },
      engine: "draft-port",
      feedsFacts: "WORLD, VICTIM_AIR",
      fun: "Block next to an edge = ring out. The best combo with Ring Out.",
      reference: "ROUNDS Shockwave"
    },
    {
      id: "upg_blink",
      category: "upgrade",
      visibility: "public",
      tag: "active",
      dealIndex: 4,
      inDealTable: true,
      name: "Blink",
      text: "Blocking teleports you 6 tiles forward.",
      params: {
        teleport: 240
      },
      engine: "draft-port",
      feedsFacts: "CLOSE, BLOCK",
      fun: "Dash through bullets into melee range.",
      reference: "ROUNDS Teleport (block ability)"
    },
    {
      id: "upg_quick_shield",
      category: "upgrade",
      visibility: "public",
      tag: "active",
      dealIndex: 5,
      inDealTable: true,
      name: "Quick Shield",
      text: "Half block cooldown; immune 0.3 s; half-speed for 0.75 s.",
      params: {
        blockCdMul: 0.5,
        blockInvuln: 0.3,
        blockSlowMul: 0.5,
        blockSlowTime: 0.75
      },
      engine: "new-small",
      feedsFacts: "BLOCK",
      fun: "A quick block buys a brief shield, then slows your escape.",
      reference: "ROUNDS Defender (-30% block cooldown)"
    },
    {
      id: "upg_overcharge",
      category: "upgrade",
      visibility: "public",
      tag: "active",
      dealIndex: 6,
      inDealTable: true,
      name: "Echo Reload",
      text: "Block reloads your gun; a clone takes 1 hit for 1.5 s.",
      params: {
        onBlockRefill: true,
        decoyTime: 1.5
      },
      engine: "new-small",
      feedsFacts: "BLOCK",
      fun: "Block to reload while your echo catches one incoming shot.",
      reference: "ROUNDS Tactical Reload"
    },
    {
      id: "upg_mirror",
      category: "upgrade",
      visibility: "public",
      tag: "active",
      dealIndex: 7,
      inDealTable: true,
      name: "Mirror",
      text: "Blocked bullets fly back twice as hard.",
      params: {
        reflectDmgMul: 2
      },
      engine: "new-small",
      feedsFacts: "REBOUND, BLOCK",
      fun: "Shooting a raised block becomes a real risk.",
      reference: "ROUNDS block reflect; Soul Knight Reflexive Edge"
    },
    {
      id: "upg_railgun",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 8,
      inDealTable: true,
      name: "Railgun",
      text: "Bullets fly very fast and straight.",
      params: {
        bulletSpeedMul: 1.8,
        bulletGravityMul: 0,
        damageMul: 0.9
      },
      engine: "draft-port",
      feedsFacts: "LONG",
      fun: "Snipe across the map; makes LONG kills possible.",
      reference: "ROUNDS Fastball / Quick Shot"
    },
    {
      id: "upg_buckshot",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 9,
      inDealTable: true,
      name: "Buckshot",
      text: "Each shot fires 3 bullets in a fan.",
      params: {
        shots: "+2",
        spreadDeg: 24,
        damageMul: 0.65
      },
      engine: "draft-port",
      feedsFacts: "CLOSE",
      fun: "Shotgun on every gun; deadly up close.",
      reference: "ROUNDS Buckshot, Soul Knight Shotgun Barrage"
    },
    {
      id: "upg_boom",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 10,
      inDealTable: true,
      name: "Boom",
      text: "Bullets explode on impact.",
      params: {
        explodeR: 70,
        explodeDmg: 30
      },
      engine: "draft-port",
      feedsFacts: "BLAST",
      fun: "Every shot is a little rocket; splash around cover.",
      reference: "ROUNDS Explosive Bullet"
    },
    {
      id: "upg_homing",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 11,
      inDealTable: true,
      name: "Homing",
      text: "Bullets curve toward your foe.",
      params: {
        homing: 1.8
      },
      engine: "draft-port",
      feedsFacts: "LONG",
      fun: "Bullets that find people; easy power for new players.",
      reference: "ROUNDS Homing"
    },
    {
      id: "upg_phoenix",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 12,
      inDealTable: true,
      name: "Phoenix",
      text: "One revive per fight at 30% health, but -35% max health.",
      params: {
        revive: 1,
        reviveHp: 0.3,
        reviveInvuln: 0.3,
        maxHpMul: 0.65
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Second life with a visible price: a short health bar. The 0.3 s revive flash shows the foe it came back. v2.1: pass 2 measured 76% fight win at v2 numbers.",
      reference: "ROUNDS Phoenix, Vampire Survivors Tirajisu"
    },
    {
      id: "upg_huge",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 13,
      inDealTable: true,
      name: "Huge",
      text: "+20% health, but bigger and slower.",
      params: {
        hpMul: 1.2,
        bodyScale: 1.3,
        speedMul: 0.9
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Tank; the bigger body is the visible cost. v2.1: pass 2 measured 61% fight win at hpMul 1.25.",
      reference: "ROUNDS Huge"
    },
    {
      id: "upg_haymaker",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 14,
      inDealTable: true,
      name: "Haymaker",
      text: "Punches and swords hit 50% harder.",
      params: {
        meleeDmgMul: 1.5
      },
      engine: "new-small",
      feedsFacts: "MELEE",
      fun: "Two-punch kills; makes fists a real choice before a gun drops.",
      reference: "Brotato melee damage items"
    },
    {
      id: "upg_knockout",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: 15,
      inDealTable: true,
      name: "Knockout",
      text: "Your hits knock the foe much farther.",
      params: {
        knockMul: 2.5
      },
      engine: "main",
      feedsFacts: "WORLD, VICTIM_AIR",
      fun: "Knock people into edges and lava. Was a dead card in the old pure-damage sim; edges and hazards now make it live.",
      reference: "ROUNDS Thruster; Brotato knockback"
    },
    {
      id: "upg_big_shot",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Big Shot",
      text: "Huge, slow bullets that hit harder.",
      params: {
        bulletScale: 2.5,
        bulletSpeedMul: 0.75,
        damageMul: 1.3
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Easy to hit with, easy to see.",
      reference: "ROUNDS Big bullets"
    },
    {
      id: "upg_freeze",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Freeze",
      text: "Hits slow your foe for 1.5 s.",
      params: {
        slowMul: 0.5,
        slowTime: 1.5
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Chase tool.",
      reference: "ROUNDS Cold Bullets"
    },
    {
      id: "upg_burn",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Burn",
      text: "Hits set your foe on fire.",
      params: {
        burnDps: 10,
        burnTime: 3
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Damage over time; a burn kill counts as a gunshot (no cause bit).",
      reference: "ROUNDS Poison"
    },
    {
      id: "upg_sprinter",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Sprinter",
      text: "Run 25% faster.",
      params: {
        speedMul: 1.25
      },
      engine: "main",
      feedsFacts: "-",
      fun: "Plain and readable.",
      reference: "Vampire Survivors Wings"
    },
    {
      id: "upg_big_mag",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Big Mag",
      text: "+2 bullets in every magazine.",
      params: {
        ammo: "+2"
      },
      engine: "main",
      feedsFacts: "-",
      fun: "More shots before reload.",
      reference: "Brotato / ROUNDS ammo"
    },
    {
      id: "upg_quick_reload",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Quick Reload",
      text: "Reload twice as fast.",
      params: {
        reloadMul: 0.5
      },
      engine: "main",
      feedsFacts: "-",
      fun: "Plain and readable.",
      reference: "ROUNDS Quick Reload"
    },
    {
      id: "upg_drill",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Drill",
      text: "Bullets fly through walls.",
      params: {
        drill: true
      },
      engine: "draft-port",
      feedsFacts: "-",
      fun: "Cover stops working; strong, so bench.",
      reference: "ROUNDS Drill Ammo"
    },
    {
      id: "upg_grow",
      category: "upgrade",
      visibility: "public",
      tag: "passive",
      dealIndex: null,
      inDealTable: false,
      name: "Grow",
      text: "Bullets grow bigger as they fly.",
      params: {
        growRate: 1,
        growCap: 2.5
      },
      engine: "draft-port",
      feedsFacts: "LONG",
      fun: "Long shots get scary.",
      reference: "ROUNDS Grow"
    },
    {
      id: "cur_glass_bones",
      category: "curse",
      visibility: "public",
      dealIndex: 0,
      name: "Glass Bones",
      text: "-20% max health.",
      params: {
        maxHpMul: 0.8
      },
      engine: "main",
      fun: "Every fight is shorter for you; a clear, fair weakness.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_lead_boots",
      category: "curse",
      visibility: "public",
      dealIndex: 1,
      name: "Lead Boots",
      text: "Jump 25% lower.",
      params: {
        jumpHeightMul: 0.75
      },
      engine: "new-small",
      fun: "Platforms you used to reach are gone; you replan routes.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_slow_hands",
      category: "curse",
      visibility: "public",
      dealIndex: 2,
      name: "Slow Hands",
      text: "Reload takes twice as long.",
      params: {
        reloadMul: 2
      },
      engine: "main",
      fun: "Count your shots; the foe punishes empty guns.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_kickback",
      category: "curse",
      visibility: "public",
      dealIndex: 3,
      name: "Kickback",
      text: "Your shots push you back three times as hard.",
      params: {
        recoilMul: 3
      },
      engine: "new-small",
      fun: "Shooting near an edge can throw you out (a self-out: the foe gets the round, no secret pays).",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_small_mag",
      category: "curse",
      visibility: "public",
      dealIndex: 4,
      name: "Small Mag",
      text: "Every magazine holds half the bullets.",
      params: {
        ammoMul: 0.5,
        ammoMin: 1
      },
      engine: "new-small",
      fun: "Hits every gun, not only the pistol (pass 1: ammo -1 had no effect).",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_rusty_shield",
      category: "curse",
      visibility: "public",
      dealIndex: 5,
      name: "Rusty Shield",
      text: "Block takes twice as long to recharge.",
      params: {
        blockCdMul: 2
      },
      engine: "new-small",
      fun: "Fewer blocks; you must dodge more.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_sluggish",
      category: "curse",
      visibility: "public",
      dealIndex: 6,
      name: "Sluggish",
      text: "Run 30% slower.",
      params: {
        speedMul: 0.7
      },
      engine: "main",
      fun: "People chase, flee and long-jump with run speed; bots do not (pass 2: no bot effect). Kept for playtest.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "cur_featherweight",
      category: "curse",
      visibility: "public",
      dealIndex: 7,
      name: "Featherweight",
      text: "Hits knock you twice as far.",
      params: {
        knockTakenMul: 2
      },
      engine: "new-small",
      fun: "Edges and lava become deadly for you: a public risk that interacts with secret Vertigo.",
      reference: "Slay the Spire curses (mandatory, one clear downside); Brotato minus stats"
    },
    {
      id: "int_comeback",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 0,
      inDealTable: true,
      name: "Comeback",
      text: "+4 if you won fewer rounds than your foe.",
      scoreFormula: "bonus[p] += select(isHeld(p,COMEBACK) AND wins[p] < wins[q], comeback, 0)",
      fheNote: "wins are public: the condition is a plaintext scalar; only 'held' is encrypted",
      fun: "Insurance against losing fights; feeds the 'won the fights, lost the match' moment.",
      reference: "Dune: Imperium endgame intrigue"
    },
    {
      id: "int_insurance",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 1,
      inDealTable: true,
      name: "Insurance",
      text: "The first hit on your Vulnerability pays nothing.",
      scoreFormula: "paidHits[q->p] = hitsOn[p] - select(isHeld(p,INSURANCE) AND hitsOn[p] > 0, 1, 0)",
      fheNote: "sub is safe: guarded by hitsOn[p] > 0",
      fun: "Cancels one \u25CF the foe was proud of; they never learn it.",
      reference: "arch \xA74.3; Lords of Waterdeep utility intrigue"
    },
    {
      id: "int_all_in",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 2,
      inDealTable: true,
      name: "All In",
      text: "Mission kill in round 6: Mission x2. Else foe +2.",
      scoreFormula: "r6Kills[p] counts p's Mission kills in round 6 only (round is public, so the report step adds hitM only when round == 6); ok[p] = ge(r6Kills[p], 1); mission[p] *= select(isHeld(p,ALL_IN) AND ok[p], 2, 1); bonus[q] += select(isHeld(p,ALL_IN) AND NOT ok[p], allInFail, 0)",
      fheNote: "one extra euint8 counter per seat, updated only in the round-6 report; no subtraction",
      fun: "A live bet on the final fight, made with the knowledge of your Mission. The foe does not know why you suddenly play differently.",
      reference: "arch \xA74.3; poker all-in"
    },
    {
      id: "int_sabotage",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 3,
      inDealTable: true,
      name: "Sabotage",
      text: "Your foe's Mission pays for one kill at most.",
      scoreFormula: "cap[q] = select(isHeld(p,SABOTAGE), missionCapSabotaged, missionCap)",
      fheNote: "min(missionKills, cap) via select(lt)",
      fun: "Quietly cuts the foe's best source of hidden points.",
      reference: "Lords of Waterdeep attack intrigue; arch \xA74.3"
    },
    {
      id: "int_final_blow",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 4,
      inDealTable: true,
      name: "Final Blow",
      text: "+3 if you make the last kill of the match.",
      scoreFormula: "bonus[p] += select(isHeld(p,FINAL_BLOW) AND lastKiller == p, finalBlow, 0)",
      fheNote: "lastKiller is public",
      fun: "Makes the final fight matter twice.",
      reference: "arch \xA74.3"
    },
    {
      id: "int_bounty",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 5,
      inDealTable: true,
      name: "Bounty",
      text: "+1 more per hit on your foe's Vulnerability.",
      scoreFormula: "vuln[p] = paidHits[p->q] * select(isHeld(p,BOUNTY), vulnHit + bountyBonus, vulnHit)",
      fheNote: "two scalar products, one select",
      fun: "Rewards a player who already found the weakness (\u25CF hints).",
      reference: "Dune: Imperium conditional VP"
    },
    {
      id: "int_clean_sheet",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 6,
      inDealTable: true,
      name: "Clean Sheet",
      text: "+5 if your Vulnerability is hit at most once.",
      scoreFormula: "bonus[p] += select(isHeld(p,CLEAN_SHEET) AND le(hitsOn[p], 1), cleanSheet, 0)",
      fheNote: "hitsOn[p] is encrypted; eq + and + select",
      fun: "You know how often you were hit (the victim's notice). Zero or one hit after 5 rounds: a safe pick or a bluff.",
      reference: "Slay the Spire 'no damage' style goals"
    },
    {
      id: "int_jackpot",
      category: "intrigue",
      visibility: "secret",
      dealIndex: 7,
      inDealTable: true,
      name: "Jackpot",
      text: "50% chance of +4, flipped on chain.",
      scoreFormula: "bonus[p] += select(isHeld(p,JACKPOT) AND jackpotCoin[p], jackpot, 0); jackpotCoin = FHE.randEbool() drawn at setup",
      fheNote: "randEbool, no bound needed; listed on /verify (Fairness criterion)",
      fun: "Pure gamble; the roll is fixed at match start and listed on /verify.",
      reference: "Balatro / Brotato luck items"
    },
    {
      id: "int_safety_net",
      category: "intrigue",
      visibility: "secret",
      dealIndex: null,
      inDealTable: false,
      name: "Safety Net",
      text: "+3 if your Mission never paid.",
      scoreFormula: "bonus[p] += select(isHeld(p,SAFETY_NET) AND missionKills[p] == 0, safetyNet, 0)",
      fheNote: "",
      fun: "Opposite of All In.",
      reference: "Lords of Waterdeep"
    },
    {
      id: "int_copycat",
      category: "intrigue",
      visibility: "secret",
      dealIndex: null,
      inDealTable: false,
      name: "Copycat",
      text: "+2 per kill of yours that fits your foe's Mission.",
      scoreFormula: "bonus[p] += select(isHeld(p,COPYCAT), crossMission[p] * copycat, 0)",
      fheNote: "needs one more per-kill counter crossMission[p] (and/ne per kill), kept for both seats all match",
      fun: "Steal the foe's style.",
      reference: "Coup (claim the other role)"
    }
  ]
};

// src/sim/carddata.ts
var CARD_DATA = cards_data_default;
var FACTS = CARD_DATA.killFacts;
var SCORING = CARD_DATA.scoring;
var DRAFT = CARD_DATA.draft;
var ALL_CARDS = CARD_DATA.cards;
var FACT_BIT = Object.fromEntries(FACTS.map((f) => [f.id, f.bit]));
function dealTable(cat) {
  const rows = ALL_CARDS.filter((c) => c.category === cat && c.dealIndex !== null);
  rows.sort((a, b) => a.dealIndex - b.dealIndex);
  return rows;
}
var CARD_BY_ID = Object.fromEntries(ALL_CARDS.map((c) => [c.id, c]));

// src/sim/killfacts.ts
var CLOSE_RANGE = MOVE.hh * 2;
var LONG_RANGE = 3 * TILE;
var BLOCK_WINDOW = 3;
var FOE_HIT_WINDOW = 3;
var AIR_MIN = 0.25;
var HP_LOSS_MAX = 35;
var EPS = 1e-9;
var KILL_WIRE = { facts: 1023, selfOut: 1 << 14, killerShift: 15, maxKills: 4 };
var bit = (id) => 1 << FACT_BIT[id];
function snapshotFacts(p) {
  return {
    x: p.x,
    y: p.y,
    air: !p.grounded && !p.wallSliding && p.airTime + EPS >= AIR_MIN,
    blocked: p.blockT > 0 || p.sinceBlock <= BLOCK_WINDOW + EPS,
    barelyHurt: p.stats.maxHp - p.hp <= HP_LOSS_MAX
  };
}
function makeKillRecord(w, by, victim, src) {
  const v = w.players[victim];
  const arena = src.cause === "world" || by === -1;
  const selfOut = arena ? v.sinceFoeHit > FOE_HIT_WINDOW + EPS : by === victim;
  const killer = arena || selfOut ? victim === 0 ? 1 : 0 : by;
  const k = w.players[killer].factSnap;
  const d = Math.hypot(k.x - v.factSnap.x, k.y - v.factSnap.y);
  let mask = 0;
  if (!selfOut) {
    if (src.cause === "melee") mask |= bit("MELEE");
    if (src.cause === "blast") mask |= bit("BLAST");
    if (arena) mask |= bit("WORLD");
    if (!arena && d <= CLOSE_RANGE) mask |= bit("CLOSE");
    if (!arena && src.ranged && d >= LONG_RANGE) mask |= bit("LONG");
    if (v.factSnap.air) mask |= bit("VICTIM_AIR");
    if (k.air) mask |= bit("KILLER_AIR");
    if (src.rebound) mask |= bit("REBOUND");
    if (k.blocked) mask |= bit("BLOCK");
    if (k.barelyHurt) mask |= bit("FLAWLESS");
  }
  return { tick: Math.round(w.time / DT), killer, victim, selfOut, mask, cause: src.cause };
}
function packRecord(r) {
  return (r.selfOut ? KILL_WIRE.selfOut : r.mask & KILL_WIRE.facts) | r.killer << KILL_WIRE.killerShift;
}

// src/sim/world.ts
var IDLE_INPUT = { mx: 0, jumpHeld: false, jumpPressed: false, aim: 0, fire: false, block: false, crouch: false };
function makePlayer(id, x, y, stats = baseStats()) {
  const p = {
    id,
    x,
    y,
    vx: 0,
    vy: 0,
    hp: stats.maxHp,
    stats,
    grounded: false,
    wallDir: 0,
    coyote: 0,
    buffer: 0,
    jumpsLeft: 1 + stats.airJumps,
    hh: MOVE.hh,
    crouching: false,
    wallRestoreT: 0,
    edgeCd: 0,
    sinceBlock: 99,
    deadAt: -1,
    prevJumpHeld: false,
    aim: id === 0 ? 0 : Math.PI,
    ammo: magazine("pistol", stats),
    reloadT: 0,
    cooldown: 0,
    sinceShot: 99,
    lockT: 0,
    blockT: 0,
    blockCd: 0,
    alive: true,
    dropT: 0,
    launched: false,
    weapon: null,
    prevFire: false,
    pickupFire: false,
    spinT: 0,
    punchT: 0,
    punchDir: 0,
    punchAssist: false,
    airTime: 0,
    wallSliding: false,
    sinceFoeHit: Infinity,
    factSnap: { x, y, air: false, blocked: false, barelyHurt: true },
    revivesLeft: stats.revive,
    invulnT: 0,
    invulnHp: 0,
    burnDps: 0,
    burnT: 0,
    burnBy: id,
    slowMul: 1,
    slowT: 0,
    blockSlowMul: 1,
    blockSlowT: 0
  };
  if (stats.starter) {
    p.boosted = false;
    equipStarter(p);
  }
  return p;
}
function makeWorld(template, stats, seed = 1, firstSpawn = 0) {
  const map = cloneMap(template);
  const crateHp = new Uint8Array(COLS * ROWS);
  const phaseCells = [];
  for (let i = 0; i < map.kind.length; i++) {
    if (map.kind[i] === K.CRATE) crateHp[i] = MECH.crateHp;
    if (map.kind[i] === K.PHASE_R || map.kind[i] === K.PHASE_G) phaseCells.push(i);
  }
  if (firstSpawn === 1) map.spawns = [map.spawns[1], map.spawns[0]];
  const w = {
    map,
    players: [
      makePlayer(0, map.spawns[0].x, spawnY(map.spawns[0].y), stats[0]),
      makePlayer(1, map.spawns[1].x, spawnY(map.spawns[1].y), stats[1])
    ],
    bullets: [],
    decoys: [],
    nextBulletId: 1,
    time: 0,
    crateHp,
    phaseCells,
    phase: 0,
    lavaY: WORLD_H,
    guns: [],
    nextGunId: 1,
    nextGunT: ITEM.firstDelay,
    rngState: seed >>> 0,
    tieSeed: seed >>> 0,
    shotRngState: (seed ^ 2654435769) >>> 0,
    pickupRngState: (seed ^ 2246822507) >>> 0,
    reach: null,
    props: emptyProps(),
    kills: []
  };
  initProps(w);
  if (firstSpawn === 1) {
    w.players[0].aim = Math.PI;
    w.players[1].aim = 0;
  }
  return w;
}
var HW2 = MOVE.hw;
function spawnY(tileCenterY) {
  return tileCenterY + TILE / 2 - MOVE.hh;
}
function capsuleDist(p, x, y) {
  const half2 = Math.max(0, p.hh - HW2);
  const cy = Math.max(p.y - half2, Math.min(p.y + half2, y));
  return Math.hypot(x - p.x, y - cy);
}
function overlapsSolid(map, x, y, hh) {
  const e = 0.01;
  const c0 = Math.floor((x - HW2 + e) / TILE);
  const c1 = Math.floor((x + HW2 - e) / TILE);
  const r0 = Math.floor((y - hh + e) / TILE);
  const r1 = Math.floor((y + hh - e) / TILE);
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= ROWS) continue;
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= COLS) continue;
      if (map.solid[r * COLS + c] === 1) return true;
    }
  }
  return false;
}
function cols(x) {
  return [Math.floor((x - HW2 + 0.01) / TILE), Math.floor((x + HW2 - 0.01) / TILE)];
}
function softCross(map, x, feet, nf) {
  const r = Math.floor(nf / TILE);
  const top = r * TILE;
  if (!(feet <= top + 0.01 && nf > top)) return -1;
  const [c0, c1] = cols(x);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return top;
  return -1;
}
function onSoft(map, p) {
  if (p.dropT > 0) return false;
  const feet = p.y + p.hh;
  const r = Math.round(feet / TILE);
  if (Math.abs(feet - r * TILE) > 0.5) return false;
  const [c0, c1] = cols(p.x);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return true;
  return false;
}
function groundKinds(map, p) {
  const r = Math.floor((p.y + p.hh + 1) / TILE);
  const [c0, c1] = cols(p.x);
  const out = [];
  for (let c = c0; c <= c1; c++) if (r >= 0 && r < ROWS && c >= 0 && c < COLS && map.solid[r * COLS + c]) out.push(map.kind[r * COLS + c]);
  return out;
}
function bodyBlock(w, p, x, y, pusher) {
  const b = bodyHit(w, x, y, HW2, p.hh, void 0, pusher);
  if (!b) return null;
  if (bodyHit(w, p.x, p.y, HW2, p.hh, void 0, pusher) === b) {
    const ex = bodyHit(w, x, y, HW2, p.hh, b, pusher);
    return ex && bodyHit(w, p.x, p.y, HW2, p.hh, void 0, pusher) !== ex ? ex : null;
  }
  return b;
}
function moveAxis(w, p, dx, dy, pusher, onPush) {
  const map = w.map;
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist === 0) return false;
  const steps = Math.max(1, Math.ceil(dist / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (sy > 0 && p.dropT <= 0) {
      const top = softCross(map, p.x, p.y + p.hh, p.y + p.hh + sy);
      if (top >= 0) {
        p.y = top - p.hh;
        return true;
      }
    }
    if (overlapsSolid(map, p.x + sx, p.y + sy, p.hh)) {
      for (let k = 0; k < 4; k++) {
        const fx = Math.sign(sx);
        const fy = Math.sign(sy);
        if (overlapsSolid(map, p.x + fx, p.y + fy, p.hh) || bodyBlock(w, p, p.x + fx, p.y + fy, pusher)) break;
        p.x += fx;
        p.y += fy;
      }
      return true;
    }
    const b = bodyBlock(w, p, p.x + sx, p.y + sy, pusher);
    if (b) {
      if (sy === 0 && b.dyn && !pusher && p.alive) {
        if (!tryWalkPush(w, b, sx, p, () => !bodyBlock(w, p, p.x + sx, p.y))) return true;
        onPush?.(b.mass);
        p.x += sx;
        continue;
      }
      for (let k = 0; k < 4; k++) {
        const fx = Math.sign(sx);
        const fy = Math.sign(sy);
        if (overlapsSolid(map, p.x + fx, p.y + fy, p.hh) || bodyBlock(w, p, p.x + fx, p.y + fy, pusher)) break;
        p.x += fx;
        p.y += fy;
      }
      return true;
    }
    p.x += sx;
    p.y += sy;
  }
  return false;
}
function groundBody(w, p) {
  const b = bodyHit(w, p.x, p.y + 1, HW2, p.hh);
  return b && b.y - b.hh >= p.y + p.hh - 1.5 ? b : null;
}
function kill(w, p, by, vx, vy, ev, src) {
  if (!p.alive) return;
  if (p.invulnT > 0) {
    p.hp = p.invulnHp;
    return;
  }
  if (p.revivesLeft > 0) {
    p.revivesLeft--;
    p.hp = p.stats.maxHp * p.stats.reviveHp;
    p.invulnHp = p.hp;
    p.invulnT = p.stats.reviveInvuln;
    p.burnT = 0;
    ev.push({ t: "revive", p: p.id, x: p.x, y: p.y });
    return;
  }
  const record = makeKillRecord(w, by, p.id, src);
  w.kills.push(record);
  p.hp = 0;
  p.alive = false;
  p.deadAt = w.time;
  ev.push({ t: "death", p: p.id, by: record.killer, selfOut: record.selfOut, x: p.x, y: p.y, vx, vy });
}
function edgeCheck(w, p, ev) {
  if (w.map.rules.fallOut) {
    const out = p.x + HW2 < 0 || p.x - HW2 > WORLD_W || p.y + p.hh < 0 || p.y - p.hh > WORLD_H;
    if (out) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: "world" });
    return;
  }
  if (p.edgeCd > 0) {
    if (p.x - HW2 < 0) {
      p.x = HW2;
      p.vx = Math.max(p.vx, 0);
    } else if (p.x + HW2 > WORLD_W) {
      p.x = WORLD_W - HW2;
      p.vx = Math.min(p.vx, 0);
    }
    if (p.y + p.hh > WORLD_H) {
      p.y = WORLD_H - p.hh;
      p.vy = Math.min(p.vy, 0);
    } else if (p.y - p.hh < 0) {
      p.y = p.hh;
      p.vy = Math.max(p.vy, 0);
    }
    return;
  }
  let side = null;
  if (p.x - HW2 < 0) side = "left";
  else if (p.x + HW2 > WORLD_W) side = "right";
  else if (p.y + p.hh > w.lavaY) side = "bottom";
  else if (p.y - p.hh < 0) side = "top";
  if (!side) return;
  const bounce = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  const table = bounce ? EDGE.bounce : EDGE.push;
  const g = Math.sqrt(w.map.rules.gravity);
  if (side === "left") {
    p.x = HW2;
    p.vx = table.side;
  } else if (side === "right") {
    p.x = WORLD_W - HW2;
    p.vx = -table.side;
  } else if (side === "bottom") {
    p.y = Math.min(p.y, WORLD_H - p.hh);
    p.vy = -table.bottom * g;
  } else {
    p.y = p.hh;
    p.vy = table.top;
  }
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = bounce ? EDGE.lock : EDGE.lock * 0.5;
  if (bounce) {
    ev.push({ t: "edgeBounce", p: p.id, side, x: p.x, y: p.y });
    return;
  }
  p.hp -= EDGE.damage;
  ev.push({ t: "edge", p: p.id, side, x: p.x, y: p.y, dmg: EDGE.damage });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: "world" });
}
function spikeCheck(w, p, ev) {
  if (p.edgeCd > 0) return;
  const [c0, c1] = cols(p.x);
  const r0 = Math.floor((p.y - p.hh + 0.01) / TILE);
  const r1 = Math.floor((p.y + p.hh - 0.01) / TILE);
  const feet = p.y + p.hh;
  let hit = false;
  let sx = 0;
  for (let r = r0; r <= r1 && !hit; r++) {
    for (let c = c0; c <= c1; c++) {
      if (kindAt(w.map, c, r) !== K.SPIKES) continue;
      if (feet > r * TILE + TILE * (1 - MECH.spikeDepth) && p.y - p.hh < (r + 1) * TILE) {
        hit = true;
        sx = p.x - (c * TILE + TILE / 2);
        break;
      }
    }
  }
  if (!hit) return;
  const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  const g = Math.sqrt(w.map.rules.gravity);
  p.vy = -MECH.spikeLaunch * g * (blocked ? 1.25 : 1);
  p.vx += (Math.sign(sx) || (p.id === 0 ? 1 : -1)) * 120;
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = EDGE.lock * 0.5;
  const dmg = blocked ? 0 : MECH.spikeDamage;
  p.hp -= dmg;
  ev.push({ t: "hazard", p: p.id, x: p.x, y: feet, dmg, blocked });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: "world" });
}
function stepBlock(w, p, inp, ev) {
  if (!p.alive) return;
  p.blockT = Math.max(0, p.blockT - DT);
  p.blockCd = Math.max(0, p.blockCd - DT);
  if (inp.block && p.blockCd <= 0) {
    p.blockT = BLOCK.duration;
    p.blockCd = BLOCK.cooldown * p.stats.blockCdMul;
    ev.push({ t: "block", p: p.id, x: p.x, y: p.y });
    onBlockCards(w, p, ev);
  }
  p.sinceBlock = p.blockT > 0 ? 0 : p.sinceBlock + DT;
}
function stepPlayer(w, p, inp, ev, deferSwing) {
  if (!p.alive && p.deadAt !== w.time) return;
  const s = p.stats;
  const map = w.map;
  const x0 = p.x;
  const y0 = p.y;
  p.cooldown = Math.max(0, p.cooldown - DT);
  p.sinceShot += DT;
  p.coyote = p.grounded ? MOVE.coyote : Math.max(0, p.coyote - DT);
  p.buffer = inp.jumpPressed ? MOVE.buffer : Math.max(0, p.buffer - DT);
  p.aim = inp.aim;
  p.lockT = Math.max(0, p.lockT - DT);
  p.wallRestoreT = Math.max(0, p.wallRestoreT - DT);
  p.edgeCd = Math.max(0, p.edgeCd - DT);
  p.dropT = Math.max(0, p.dropT - DT);
  p.slowT = Math.max(0, p.slowT - DT);
  p.blockSlowT = Math.max(0, p.blockSlowT - DT);
  const gm = map.rules.gravity;
  if (inp.crouch && p.grounded && !p.crouching && onSoft(map, p) && groundKinds(map, p).length === 0) {
    p.dropT = MECH.softDrop;
    p.grounded = false;
    p.coyote = 0;
  }
  const dh = MOVE.hh - MOVE.crouchHalf;
  if (inp.crouch && p.grounded && !p.crouching) {
    p.crouching = true;
    p.hh = MOVE.crouchHalf;
    p.y += dh;
  } else if (p.crouching && !(inp.crouch && p.grounded)) {
    if (!overlapsSolid(map, p.x, p.y - dh, MOVE.hh) && !bodyBlock(w, p, p.x, p.y - dh - (MOVE.hh - p.hh))) {
      p.crouching = false;
      p.hh = MOVE.hh;
      p.y -= dh;
    }
  }
  const slow = inp.fire && p.weapon ? WEAPONS[p.weapon].slow ?? 1 : 1;
  const gatling = p.weapon === "minigun" && inp.fire && p.spinT + 1e-9 >= WEAPONS.minigun.spin;
  const target = Math.max(-1, Math.min(1, inp.mx)) * MOVE.run * s.speedMul * slow * (activeStarter(p)?.run ?? 1) * (p.slowT > 0 ? p.slowMul : 1) * (p.blockSlowT > 0 ? p.blockSlowMul : 1);
  const under = p.grounded ? groundKinds(map, p) : [];
  const ice = under.length > 0 && under.every((k) => k === K.ICE);
  const acc = p.grounded ? MOVE.accGround * (ice ? MECH.iceAccMul : 1) : MOVE.accAir;
  if (p.lockT > 0) {
  } else if (Math.abs(inp.mx) > 0.05) {
    const d = target - p.vx;
    p.vx += Math.sign(d) * Math.min(Math.abs(d), acc * DT);
  } else if (p.grounded) {
    const drag = gatling ? 0.15 : 1;
    p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), MOVE.friction * drag * (ice ? MECH.iceFrictionMul : 1) * DT);
  } else {
    p.vx *= 0.995;
  }
  p.wallDir = 0;
  if (overlapsSolid(map, p.x - 2, p.y, p.hh)) p.wallDir = -1;
  else if (overlapsSolid(map, p.x + 2, p.y, p.hh)) p.wallDir = 1;
  const maxJumps = 1 + s.airJumps;
  if (p.grounded) p.jumpsLeft = maxJumps;
  else if (p.wallDir !== 0 && p.wallRestoreT <= 0) p.jumpsLeft = maxJumps;
  if (p.buffer > 0 && p.jumpsLeft > 0) {
    if (p.coyote > 0) {
      p.vy = -MOVE.jump * s.jumpMul;
      p.coyote = 0;
      p.buffer = 0;
      p.grounded = false;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: "jump", p: p.id, x: p.x, y: p.y + p.hh, kind: "ground" });
    } else if (p.wallDir !== 0 && inp.jumpPressed && p.wallRestoreT <= 0) {
      const toward = Math.sign(inp.mx) === p.wallDir;
      p.vy = -MOVE.wallClimb * s.jumpMul;
      p.vx = toward ? p.wallDir * MOVE.wallStick : -p.wallDir * MOVE.wallPush;
      p.buffer = 0;
      p.jumpsLeft--;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: "jump", p: p.id, x: p.x + p.wallDir * HW2, y: p.y, kind: "wall" });
    } else if (p.wallDir === 0) {
      p.vy = -MOVE.jump * s.jumpMul;
      p.jumpsLeft--;
      p.buffer = 0;
      p.wallRestoreT = MOVE.wallRestore;
      ev.push({ t: "jump", p: p.id, x: p.x, y: p.y + p.hh, kind: "air" });
    }
  }
  if (p.vy >= 0) p.launched = false;
  if (p.prevJumpHeld && !inp.jumpHeld && p.vy < 0 && p.wallDir === 0 && !p.launched) p.vy *= MOVE.jumpCut;
  p.prevJumpHeld = inp.jumpHeld;
  const fastFall = !p.grounded && inp.crouch && p.vy > 0;
  const thrust = gatling && !p.grounded ? 1 - 0.63 * Math.max(0, Math.sin(p.aim)) : 1;
  p.vy += MOVE.gravity * gm * (p.vy > 0 ? MOVE.fallMul : 1) * (fastFall ? MOVE.crouchFall : 1) * thrust * DT;
  const pushingWall = !p.grounded && p.wallDir !== 0 && Math.sign(inp.mx) === p.wallDir;
  if (pushingWall && p.vy > MOVE.wallSlide) p.vy = MOVE.wallSlide;
  const maxFall = fastFall ? MOVE.maxFallCrouch : MOVE.maxFall;
  if (p.vy > maxFall) p.vy = maxFall;
  const fallSpeed = p.vy;
  if (p.grounded) {
    const gk = groundKinds(map, p);
    const belt = gk.reduce((a, k) => a + (k === K.BELT_R ? 1 : k === K.BELT_L ? -1 : 0), 0);
    if (belt) moveAxis(w, p, Math.sign(belt) * PROP.belt * DT, 0);
    const gb = groundBody(w, p);
    if (gb && gb.dyn && Math.abs(gb.vx) > 1) moveAxis(w, p, gb.vx * DT, 0);
  }
  let pushedMass = 0;
  if (moveAxis(w, p, p.vx * DT, 0, void 0, (m) => {
    pushedMass = Math.max(pushedMass, m);
  })) p.vx = 0;
  if (pushedMass > 0) {
    const cap = PROP.pushSpeed / Math.sqrt(pushedMass);
    if (Math.abs(p.vx) > cap) p.vx = Math.sign(p.vx) * cap;
  }
  const wasGrounded = p.grounded;
  if (moveAxis(w, p, 0, p.vy * DT)) {
    const landed = p.vy > 0;
    p.vy = 0;
    if (landed) {
      p.grounded = true;
      if (groundKinds(map, p).includes(K.SPRING)) {
        p.vy = -MECH.spring * Math.sqrt(gm);
        p.grounded = false;
        p.coyote = 0;
        p.launched = true;
        p.jumpsLeft = maxJumps;
        ev.push({ t: "spring", p: p.id, x: p.x, y: p.y + p.hh });
      } else if (!wasGrounded) ev.push({ t: "land", p: p.id, x: p.x, y: p.y + p.hh, speed: fallSpeed });
    }
  } else {
    p.grounded = overlapsSolid(map, p.x, p.y + 1, p.hh) || onSoft(map, p) || !!groundBody(w, p);
  }
  if (p.alive && !wasGrounded && p.grounded && fallSpeed > 0) landOnStamp(w, p, ev);
  p.wallSliding = pushingWall && !p.grounded && p.vy >= MOVE.wallSlide;
  p.airTime = p.grounded || p.wallSliding ? 0 : p.airTime + DT;
  if (!p.alive) {
    if (p.punchT > 0) {
      p.punchT = Math.max(0, p.punchT - DT);
      if (p.punchT === 0) punchLand(w, p, ev);
    }
    return;
  }
  gatePlayer(w, p, x0, y0, ev);
  edgeCheck(w, p, ev);
  if (!p.alive) return;
  spikeCheck(w, p, ev);
  if (!p.alive) return;
  playerHazards(w, p, ev);
  if (!p.alive) return;
  if (p.burnT > 0) {
    p.burnT = Math.max(0, p.burnT - DT);
    p.hp -= p.burnDps * DT;
    if (p.burnBy !== p.id) p.sinceFoeHit = 0;
    if (p.hp <= 0) {
      kill(w, p, p.burnBy, p.vx, p.vy, ev, { cause: "gun" });
      return;
    }
  }
  if (p.reloadT > 0) {
    p.reloadT -= DT;
    if (p.reloadT <= 0) {
      p.ammo = magazine(p.weapon ?? "pistol", s);
      ev.push({ t: "reload", p: p.id });
    }
  }
  if (!deferSwing) {
    if (swingDue(p)) punchLand(w, p, ev);
    finishGear(w, p, ev);
  }
}
function swingDue(p) {
  if (p.punchT <= 0) return false;
  p.punchT = Math.max(0, p.punchT - DT);
  return p.punchT === 0;
}
function finishGear(w, p, ev) {
  if (p.punchT === 0 && p.weapon && WEAPONS[p.weapon].projectile === null && p.ammo === 0) {
    if (!p.usingStarter) tossWeapon(w, p, p.weapon, ev);
    else if (p.reloadT <= 0) p.reloadT = reloadDuration(p);
  }
  if (p.loanT !== void 0 && !p.usingStarter) {
    p.loanT = Math.max(0, p.loanT - DT);
    if (p.loanT < 1e-9 && p.punchT === 0) equipStarter(p);
  }
}
function resolveKitSwings(w, ev) {
  const [a, b] = w.players;
  const dueA = a.alive && swingDue(a);
  const dueB = b.alive && swingDue(b);
  const hitA = dueA && punchLand(w, a, ev, true);
  const hitB = dueB && punchLand(w, b, ev, true);
  if (hitA) healLeech(w, a.id, b.id, hitA);
  if (hitB) healLeech(w, b.id, a.id, hitB);
  if (a.alive) finishGear(w, a, ev);
  if (b.alive) finishGear(w, b, ev);
}
function onBlockCards(w, p, ev) {
  const s = p.stats;
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (s.decoyTime > 0) {
    const direction = Math.sign(foe.x - p.x) || (p.id === 0 ? 1 : -1);
    const decoy = {
      owner: p.id,
      x: p.x + direction * 48,
      y: p.y,
      life: s.decoyTime,
      bodyScale: s.bodyScale,
      hh: p.hh
    };
    const previous = w.decoys.findIndex((d) => d.owner === p.id);
    if (previous >= 0) w.decoys[previous] = decoy;
    else w.decoys.push(decoy);
  }
  if (s.blockInvuln > 0) {
    p.invulnHp = p.hp;
    p.invulnT = Math.max(p.invulnT, s.blockInvuln);
  }
  if (s.blockSlowTime > 0) {
    p.blockSlowMul = s.blockSlowMul;
    p.blockSlowT = Math.max(p.blockSlowT, s.blockSlowTime);
  }
  if (s.shockR > 0) {
    ev.push({ t: "ability", p: p.id, kind: "shockwave", x: p.x, y: p.y });
    const dx = foe.x - p.x;
    if (foe.alive && Math.hypot(dx, foe.y - p.y) <= s.shockR) {
      foe.vx += (Math.sign(dx) || (p.id === 0 ? 1 : -1)) * s.shockPushX;
      foe.vy -= s.shockPushY;
      foe.sinceFoeHit = 0;
      foe.grounded = false;
    }
  }
  if (s.teleport > 0) {
    const cx = Math.cos(p.aim), cy = Math.sin(p.aim);
    const x0 = p.x, y0 = p.y;
    for (let d = 8; d <= s.teleport; d += 8) {
      const nx = x0 + cx * d, ny = y0 + cy * d;
      if (nx < HW2 || nx > WORLD_W - HW2 || ny < p.hh || ny > WORLD_H - p.hh || overlapsSolid(w.map, nx, ny, p.hh)) break;
      if (foe.alive && Math.abs(nx - foe.x) < 2 * HW2 && Math.abs(ny - foe.y) < p.hh + foe.hh) break;
      p.x = nx;
      p.y = ny;
    }
    if (p.x !== x0 || p.y !== y0) ev.push({ t: "ability", p: p.id, kind: "teleport", x: p.x, y: p.y });
  }
  if (s.onBlockRefill) {
    p.ammo = p.usingStarter && !p.weapon ? 0 : magazine(p.weapon ?? "pistol", s);
    p.reloadT = 0;
  }
}
function healLeech(w, by, victim, dmg) {
  if (by < 0 || by === victim || dmg <= 0) return;
  const a = w.players[by];
  if (!a.alive || a.stats.leech <= 0) return;
  a.hp = Math.min(a.stats.maxHp, a.hp + dmg * a.stats.leech);
}
function segmentIntersectsAabb(x0, y0, x1, y1, minX, minY, maxX, maxY) {
  let t0 = 0;
  let t1 = 1;
  const clip = (start, delta, min, max2) => {
    if (Math.abs(delta) < 1e-9) return start >= min && start <= max2;
    let a = (min - start) / delta;
    let z = (max2 - start) / delta;
    if (a > z) [a, z] = [z, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, z);
    return t0 <= t1;
  };
  return clip(x0, x1 - x0, minX, maxX) && clip(y0, y1 - y0, minY, maxY);
}
function segmentHitsBody(x0, y0, x1, y1, b, radius) {
  return segmentIntersectsAabb(
    x0,
    y0,
    x1,
    y1,
    b.x - b.hw - radius,
    b.y - b.hh - radius,
    b.x + b.hw + radius,
    b.y + b.hh + radius
  );
}
function bodyBlocksPath(w, x0, y0, x1, y1, radius) {
  return w.props.bodies.some((b) => b.alive && segmentHitsBody(x0, y0, x1, y1, b, radius));
}
function tileBlocksPath(w, x0, y0, x1, y1) {
  const minCol = Math.floor(Math.min(x0, x1) / TILE);
  const maxCol = Math.floor(Math.max(x0, x1) / TILE);
  const minRow = Math.floor(Math.min(y0, y1) / TILE);
  const maxRow = Math.floor(Math.max(y0, y1) / TILE);
  for (let col = minCol; col <= maxCol; col++) {
    for (let row = minRow; row <= maxRow; row++) {
      if (tileSolid(w.map, col, row) && segmentIntersectsAabb(
        x0,
        y0,
        x1,
        y1,
        col * TILE,
        row * TILE,
        (col + 1) * TILE,
        (row + 1) * TILE
      )) return true;
    }
  }
  return false;
}
function shotPathBlocked(w, x0, y0, angle, distance) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const nx = -dy * GUN.bulletR;
  const ny = dx * GUN.bulletR;
  for (const side of [-1, 0, 1]) {
    if (!lineOfSight(
      w.map,
      x0 + nx * side,
      y0 + ny * side,
      x0 + dx * distance + nx * side,
      y0 + dy * distance + ny * side
    )) return true;
  }
  return bodyBlocksPath(w, x0, y0, x0 + dx * distance, y0 + dy * distance, GUN.bulletR);
}
function meleePathBlocked(w, x0, y0, x1, y1, radius = PUNCH.radius) {
  return tileBlocksPath(w, x0, y0, x1, y1) || bodyBlocksPath(w, x0, y0, x1, y1, radius);
}
function swingDistance(foe, x, y, dx, dy, reach) {
  const along = (foe.x - x) * dx + (foe.y - y) * dy;
  if (along <= 0 || along >= reach) return reach;
  return capsuleDist(foe, x + along * dx, y + along * dy) <= HW2 + PUNCH.radius ? along : reach;
}
function meleeAim(w, p) {
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (!foe.alive) return null;
  const ox = p.x;
  const oy = shoulderY(p);
  const angle = Math.atan2(foe.y - oy, foe.x - ox);
  const spec = p.weapon ? WEAPONS[p.weapon] : null;
  const starter = activeStarter(p);
  const reach = starter?.reach ? Math.min(starter.reach, Math.hypot(foe.x - ox, foe.y - oy)) : spec?.reach ?? PUNCH.reach;
  const radius = spec?.meleeRadius ?? PUNCH.radius;
  const fx = ox + Math.cos(angle) * reach;
  const fy = oy + Math.sin(angle) * reach;
  if (capsuleDist(foe, fx, fy) > HW2 + radius) return null;
  if (meleePathBlocked(w, ox, oy, fx, fy, radius)) return null;
  return angle;
}
var AIM_ASSIST_GUNS = /* @__PURE__ */ new Set(["pistol", "shotgun", "sniper", "uzi"]);
function gunAim(w, p, weapon) {
  if (!AIM_ASSIST_GUNS.has(weapon)) return p.aim;
  const foe = w.players[p.id === 0 ? 1 : 0];
  if (!foe.alive) return p.aim;
  const ox = p.x;
  const oy = shoulderY(p);
  const dx = foe.x - ox;
  const dy = foe.y - oy;
  const distance = Math.hypot(dx, dy);
  const targetAngle = Math.atan2(dy, dx);
  if (shotPathBlocked(w, ox, oy, targetAngle, distance)) return p.aim;
  const candidate = softAimAngle(p.aim, targetAngle);
  if (candidate === p.aim || shotPathBlocked(w, ox, oy, candidate, distance)) return p.aim;
  return candidate;
}
function stepAttack(w, p, inp, ev, aimAssist = false) {
  if (!p.alive && p.deadAt !== w.time) return;
  const pressed = inp.fire && !p.prevFire;
  p.prevFire = inp.fire;
  const weapon = p.weapon;
  if (!weapon) {
    if (inp.fire && p.cooldown <= 1e-9 && p.punchT === 0) {
      const assistedAim = aimAssist ? meleeAim(w, p) : null;
      punchStart(p, ev, assistedAim ?? p.aim, assistedAim !== null);
    }
    return;
  }
  const a = WEAPONS[weapon];
  p.spinT = a.spin && inp.fire ? Math.min(a.spin, p.spinT + DT) : 0;
  const firing = a.auto || p.stats.starter ? inp.fire : pressed;
  if (!(firing || p.pickupFire) || p.cooldown > 1e-9 || p.spinT + 1e-9 < (a.spin ?? 0)) return;
  p.pickupFire = false;
  if (p.ammo > 0 && p.reloadT <= 0) {
    if (a.projectile === null) {
      const assistedAim = aimAssist ? meleeAim(w, p) : null;
      punchStart(p, ev, assistedAim ?? p.aim, assistedAim !== null);
    } else fireWeapon(w, p, weapon, ev, aimAssist ? gunAim(w, p, weapon) : p.aim);
  } else if (p.sinceShot > 0.25 && (!p.usingStarter || pressed)) {
    ev.push({ t: "empty", p: p.id });
    p.sinceShot = 0;
  }
}
function punchStart(p, ev, swingAim = p.aim, assisted = false) {
  const weapon = p.weapon;
  const spec = weapon ? WEAPONS[weapon] : null;
  p.cooldown = attackCooldown(p);
  if (spec) p.ammo--;
  p.punchT = PUNCH.windup;
  p.punchDir = swingAim;
  p.punchAssist = assisted;
  const dash = activeStarter(p)?.dash ?? spec?.dash ?? PUNCH.lunge;
  p.vx += Math.cos(p.aim) * dash;
  if (weapon === "arcLance") {
    p.vy += Math.sin(p.aim) * dash * 0.55;
    p.grounded = false;
  }
  ev.push({ t: "punch", p: p.id, x: p.x, y: shoulderY(p), dir: swingAim, weapon });
}
function punchLand(w, p, ev, simultaneous = false) {
  const assisted = p.punchAssist;
  p.punchAssist = false;
  const foe = w.players[p.id === 0 ? 1 : 0];
  const ox = p.x;
  const oy = shoulderY(p);
  const cx = Math.cos(p.punchDir);
  const cy = Math.sin(p.punchDir);
  const weapon = p.weapon;
  const sword = weapon === "sword";
  const spec = weapon && WEAPONS[weapon].projectile === null ? WEAPONS[weapon] : null;
  const starter = activeStarter(p);
  const reach = starter?.reach ? swingDistance(foe, ox, oy, cx, cy, starter.reach) : spec?.reach ?? PUNCH.reach;
  const radius = spec?.meleeRadius ?? PUNCH.radius;
  const fx = ox + cx * reach;
  const fy = oy + cy * reach;
  const targetY = Math.max(foe.y - foe.hh + 4, Math.min(foe.y + foe.hh - 4, oy));
  const blocked = (assisted || starter) && meleePathBlocked(w, ox, oy, fx, fy, radius);
  if (sword) for (const b of w.bullets) {
    if (bladeMeets(w, p, b, ox, oy, cx, cy)) reflect(w, p, b, ev, false);
  }
  if (punchGlass(w, ox, oy, fx, fy, ev, radius)) return;
  let best = null;
  let bd = Infinity;
  for (const b of w.props.bodies) {
    if (!b.alive) continue;
    const qx = Math.max(b.x - b.hw, Math.min(b.x + b.hw, fx));
    const qy = Math.max(b.y - b.hh, Math.min(b.y + b.hh, fy));
    const d = Math.hypot(fx - qx, fy - qy);
    if (d <= radius + 6 && d < bd) {
      bd = d;
      best = b;
    }
  }
  if (best) punchBody(w, best, cx, cy, p.id, ev);
  if (!foe.alive) return;
  if (capsuleDist(foe, fx, fy) > HW2 + radius) return;
  if (!assisted && !lineOfSight(w.map, ox, oy, foe.x, targetY)) return;
  if (blocked) return;
  if (foe.blockT > 0) {
    p.vx -= cx * 240;
    ev.push({ t: "blocked", p: foe.id, x: fx, y: fy });
    return;
  }
  const dmg = (starter?.damage ?? spec?.damage ?? PUNCH.damage) * p.stats.damageMul * p.stats.meleeDmgMul;
  const knock = (starter?.knock ?? spec?.knock ?? PUNCH.knock) * p.stats.knockMul * foe.stats.knockTakenMul;
  foe.hp -= dmg;
  foe.sinceFoeHit = 0;
  if (!simultaneous) healLeech(w, p.id, foe.id, dmg);
  p.vx += cx * (spec?.recoveryPull ?? PUNCH.recoveryPull);
  if (weapon === "mitt") {
    p.vy = Math.min(p.vy, -270 - cy * 220);
    p.grounded = false;
    p.launched = true;
  }
  foe.vx += cx * knock;
  foe.vy = cy * knock * 0.4 - PUNCH.lift;
  foe.grounded = false;
  foe.lockT = Math.max(foe.lockT, PUNCH.stun);
  if (foe.punchT > (simultaneous ? 0 : DT + 1e-9)) foe.punchT = 0;
  ev.push({ t: "punchHit", p: foe.id, by: p.id, x: fx, y: fy, vx: cx, vy: cy, dmg });
  if (foe.hp <= 0) kill(w, foe, p.id, cx * 900 + foe.vx * 0.3, cy * 900 - 300, ev, { cause: "melee" });
  return dmg;
}
function pickUp(w, inputs, ev) {
  let picked = 0;
  for (let i = 0; i < w.guns.length; i++) {
    const g = w.guns[i];
    if (w.time + 1e-9 >= g.expiresAt) continue;
    const dist = (p2) => {
      if (!p2.alive) return Infinity;
      const seat = 1 << p2.id;
      const distance = capsuleDist(p2, g.x, g.y);
      if (p2.stats.starter && g.kind !== "boost") {
        if (distance > HW2 + ITEM.pickupR) {
          if (g.waitForExit) g.waitForExit &= ~seat;
        } else if (!p2.usingStarter) g.waitForExit = (g.waitForExit ?? 0) | seat;
      }
      return p2.punchT > 0 || picked & seat || !canCollect(p2, g) ? Infinity : distance;
    };
    const [a, b] = w.players;
    const da = dist(a), db = dist(b);
    if (Math.min(da, db) > HW2 + ITEM.pickupR) continue;
    const p = Math.abs(da - db) < 1e-9 ? w.players[rand(w, "pickupRngState") < 0.5 ? 0 : 1] : da < db ? a : b;
    w.guns.splice(i--, 1);
    picked |= 1 << p.id;
    if (g.kind === "boost") {
      p.boosted = true;
      if (p.usingStarter) equipStarter(p);
      ev.push({ t: "boost", p: p.id, x: g.x, y: g.y });
      continue;
    }
    if (p.stats.starter) {
      p.usingStarter = false;
      p.loanT = LOAN_SECONDS;
    }
    p.weapon = g.kind;
    p.ammo = magazine(g.kind, p.stats);
    p.reloadT = 0;
    p.cooldown = Math.max(p.cooldown, 0.15);
    p.pickupFire = inputs[p.id].fire && !WEAPONS[g.kind].auto;
    ev.push({ t: "pickup", p: p.id, x: g.x, y: g.y, weapon: g.kind });
  }
}
function rand(w, stream = "rngState") {
  w[stream] = w[stream] + 1831565813 >>> 0;
  let t = w[stream];
  t = Math.imul(t ^ t >>> 15, t | 1);
  t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
function dropSpots(w, first, kits) {
  if (!w.reach) {
    const reach = (i) => hopDistances(w.map, Math.floor(w.map.spawns[i].x / TILE), Math.floor(w.map.spawns[i].y / TILE));
    w.reach = [reach(0), reach(1)];
  }
  const [d0, d1] = w.reach;
  const spots = [];
  for (let c = 1; c < COLS - 1; c++) {
    let r = 0;
    while (r < ROWS && !(w.map.solid[r * COLS + c] === 1 || kindAt(w.map, c, r) === K.SOFT)) r++;
    r--;
    if (r < 1 || !standable(w.map, c, r)) continue;
    if (r * TILE + TILE > w.lavaY - TILE) continue;
    const a = d0[r * COLS + c];
    const b = d1[r * COLS + c];
    if (a < 0 && b < 0) continue;
    spots.push({
      c,
      gap: first ? Math.abs((a < 0 ? 99 : a) - (b < 0 ? 99 : b)) : 0,
      shared: a >= 0 && b >= 0,
      y: ITEM.spawnY
    });
  }
  if (first) spots.sort((x, y) => x.gap - y.gap);
  if (kits && (first || !spots.length)) {
    const shared = spots.filter((s) => s.shared);
    if (shared.length) {
      const cutoff = Math.ceil(shared.length * (1 - ITEM.duel)) - 1;
      return shared.filter((s) => s.gap <= shared[cutoff].gap);
    }
    const pads = indoorDrops(w);
    if (pads.length) return pads;
  }
  const keep = first ? Math.max(1, Math.ceil(spots.length * (1 - ITEM.duel))) : spots.length;
  return spots.slice(0, keep);
}
function stepGuns(w, ev) {
  w.guns = w.guns.filter((g) => {
    if (w.time + 1e-9 < g.expiresAt) return true;
    ev.push({ t: "gunExpire", x: g.x, y: g.y, weapon: g.kind });
    return false;
  });
  if (w.time >= w.nextGunT && w.guns.length < ITEM.cap) {
    const first = w.nextGunId === 1;
    const kits = w.players.some((p) => p.stats.starter);
    const opening = firstDrop(w.map.name);
    const spots = dropSpots(w, first || kits && chargeDue(w, opening), kits);
    if (spots.length) {
      const { c, y } = spots[Math.floor(rand(w) * spots.length)];
      const kind = kits ? practiceDrop(w, opening, () => rand(w)) : first ? opening : rollWeapon(w);
      const g = { id: w.nextGunId++, kind, x: c * TILE + TILE / 2, y, vy: 0, landed: false, expiresAt: w.time + (kits ? 7 : 12) };
      w.guns.push(g);
      ev.push({ t: "gunSpawn", id: g.id, x: g.x, y: g.y });
    }
    const interval = kits ? practiceDropInterval(w.time, first, opening !== "pistol") : ITEM.interval;
    w.nextGunT = w.time + (spots.length ? interval : 1);
  } else if (w.time >= w.nextGunT) w.nextGunT = w.time + 1;
  const gm = w.map.rules.gravity;
  w.guns = w.guns.filter((g) => {
    const c = Math.floor(g.x / TILE);
    const supported = (r2) => r2 >= 0 && r2 < ROWS && (w.map.solid[r2 * COLS + c] === 1 || kindAt(w.map, c, r2) === K.SOFT);
    const under = bodyAtPoint(w, g.x, g.y + ITEM.halfH + 1);
    if (g.landed) {
      if (under && Math.abs(under.y - under.hh - (g.y + ITEM.halfH)) < 2.5) {
        g.y = under.y - under.hh - ITEM.halfH;
        return g.y + ITEM.halfH < w.lavaY;
      }
      if (supported(Math.floor((g.y + ITEM.halfH + 1) / TILE))) {
        const k = kindAt(w.map, c, Math.floor((g.y + ITEM.halfH + 1) / TILE));
        if (w.map.solid[Math.floor((g.y + ITEM.halfH + 1) / TILE) * COLS + c] === 1 && (k === K.BELT_L || k === K.BELT_R)) {
          g.x += (k === K.BELT_R ? 1 : -1) * PROP.belt * DT;
        }
        return g.y + ITEM.halfH < w.lavaY;
      }
      g.landed = false;
    }
    g.vy = Math.min(ITEM.maxFall, g.vy + ITEM.gravity * gm * DT);
    const b0 = g.y + ITEM.halfH;
    const b1 = b0 + g.vy * DT;
    const r = Math.floor(b1 / TILE);
    const top = bodyAtPoint(w, g.x, b1);
    if (top && b0 <= top.y - top.hh + 2 && g.vy >= 0) {
      g.y = top.y - top.hh - ITEM.halfH;
      g.vy = 0;
      g.landed = true;
    } else if (supported(r) && b0 <= r * TILE + 0.01 && b1 >= r * TILE) {
      g.y = r * TILE - ITEM.halfH;
      g.vy = 0;
      g.landed = true;
    } else g.y += g.vy * DT;
    return g.y < WORLD_H && g.y + ITEM.halfH < w.lavaY + 1;
  });
}
function decoyDist(d, x, y) {
  const radius = HW2 * d.bodyScale;
  const half2 = Math.max(0, d.hh - radius);
  const cy = Math.max(d.y - half2, Math.min(d.y + half2, y));
  return Math.hypot(x - d.x, y - cy);
}
function stepDecoys(w) {
  const active = [];
  for (const d of w.decoys) {
    const p = w.players[d.owner];
    if (!p.alive) continue;
    d.life = Math.max(0, d.life - DT);
    if (d.life <= 0) continue;
    const foe = w.players[d.owner === 0 ? 1 : 0];
    const direction = Math.sign(foe.x - p.x) || (p.id === 0 ? 1 : -1);
    d.x = p.x + direction * 48;
    d.y = p.y;
    d.bodyScale = p.stats.bodyScale;
    d.hh = p.hh;
    active.push(d);
  }
  w.decoys = active;
}
function stepBullets(w, ev) {
  const map = w.map;
  const keep = [];
  let pad;
  for (const b of w.bullets) {
    b.life -= DT;
    b.age += DT;
    if (b.kind === "jelly") {
      if (keepStamp(w, b)) pad = b;
      continue;
    }
    if (b.kind === "loop") advanceToy(b);
    b.vy += b.gravity * map.rules.gravity * DT;
    const turn = w.players[b.owner].stats.homing;
    if (turn > 0 && (b.kind === "bullet" || b.kind === "pellet")) homeIn(w, b, turn);
    if (b.kind === "grenade") {
      if (stepGrenade(w, b, ev)) keep.push(b);
      continue;
    }
    const rocket = b.kind === "rocket";
    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil(speed * DT / 6));
    let dead = b.life <= 0;
    if (rocket && dead) projectileBlast(w, b, ev);
    for (let i = 0; i < steps && !dead; i++) {
      const nx = b.x + b.vx * DT / steps;
      const ny = b.y + b.vy * DT / steps;
      if (!b.drill && solidAt(map, nx, ny)) {
        if (rocket) {
          projectileBlast(w, b, ev);
          dead = true;
          break;
        }
        const hitX = solidAt(map, nx, b.y);
        const hitY = solidAt(map, b.x, ny);
        damageTile(w, nx, ny, ev);
        let nX = 0;
        let nY = 0;
        if (hitX) nX = -Math.sign(b.vx);
        if (hitY) nY = -Math.sign(b.vy);
        if (!hitX && !hitY) {
          nX = -Math.sign(b.vx);
          nY = -Math.sign(b.vy);
        }
        if (b.bounces > 0) {
          if (nX !== 0) b.vx = -b.vx * 0.92;
          if (nY !== 0) b.vy = -b.vy * 0.92;
          b.bounces--;
          b.bounced = true;
          ev.push({ t: "bounce", x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
        } else {
          ev.push({ t: "impact", x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
          boom(w, b, ev);
          dead = true;
        }
        continue;
      }
      const body = bodyAtPoint(w, nx, ny);
      if (body) {
        if (rocket) {
          projectileBlast(w, b, ev);
          dead = true;
          break;
        }
        bulletHitsBody(w, body, b.vx, b.vy, b.owner, ev);
        const nX = Math.abs(b.x - body.x) >= body.hw - 1 ? Math.sign(b.x - body.x) : 0;
        const nY = nX === 0 ? Math.sign(b.y - body.y) : 0;
        ev.push({ t: "impact", x: b.x, y: b.y, nx: nX, ny: nY, owner: b.owner });
        boom(w, b, ev);
        dead = true;
        continue;
      }
      b.x = nx;
      b.y = ny;
      let intercepted = false;
      for (let j = 0; j < w.decoys.length; j++) {
        const d = w.decoys[j];
        if (d.owner === b.owner || decoyDist(d, b.x, b.y) > HW2 * d.bodyScale + b.r * growOf(b)) continue;
        w.decoys.splice(j, 1);
        ev.push({ t: "decoyHit", owner: d.owner, by: b.owner, x: b.x, y: b.y });
        if (rocket) projectileBlast(w, b, ev);
        else boom(w, b, ev);
        dead = true;
        intercepted = true;
        break;
      }
      if (intercepted) break;
      for (const p of w.players) {
        if (!p.alive) continue;
        if (p.id === b.owner && !b.bounced && !returning(b)) continue;
        if (capsuleDist(p, b.x, b.y) <= HW2 * p.stats.bodyScale + b.r * growOf(b)) {
          if (p.id === b.owner && returning(b)) {
            catchDisc(p, b);
            dead = true;
            break;
          }
          if (p.blockT > 0 && !rocket) {
            reflect(w, p, b, ev);
            break;
          }
          if (rocket) projectileBlast(w, b, ev);
          else if (b.kind === "puff") puffLift(p, b, ev);
          else {
            hitPlayer(w, p, b, ev);
            boom(w, b, ev);
          }
          dead = true;
          break;
        }
      }
    }
    if (b.x < -100 || b.x > WORLD_W + 100 || b.y > WORLD_H + 100 || b.y < -800) dead = true;
    if (!dead) keep.push(b);
  }
  w.bullets = keep;
  return pad;
}
function growOf(b) {
  return b.growRate > 0 ? Math.min(b.growCap, 1 + b.growRate * b.age) : 1;
}
function homeIn(w, b, turn) {
  const foe = w.players[b.owner === 0 ? 1 : 0];
  if (!foe.alive) return;
  const sp = Math.hypot(b.vx, b.vy);
  const cur = Math.atan2(b.vy, b.vx);
  let d = Math.atan2(foe.y - b.y, foe.x - b.x) - cur;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const a = cur + Math.max(-turn * DT, Math.min(turn * DT, d));
  b.vx = Math.cos(a) * sp;
  b.vy = Math.sin(a) * sp;
}
function boom(w, b, ev) {
  if (b.boomR <= 0) return;
  blastAt(w, b.x, b.y, b.boomR, b.owner, ev, b.boomDmg / PROP.blastMax, 0.3, b.bounced || b.reflected, b.kind === "bullet" || b.kind === "pellet");
}
function reflect(w, p, b, ev, block = true) {
  const shooter = w.players[b.owner];
  const speed = Math.hypot(b.vx, b.vy) || GUN.bulletSpeed;
  let dx = -b.vx;
  let dy = -b.vy;
  if (shooter.alive && shooter.id !== p.id) {
    const t2 = Math.hypot(shooter.x - p.x, shooter.y - p.y) / speed;
    dx = shooter.x - p.x;
    dy = shooter.y - 0.5 * b.gravity * w.map.rules.gravity * t2 * t2 - p.y;
  }
  const d = Math.hypot(dx, dy) || 1;
  dx /= d;
  dy /= d;
  b.owner = p.id;
  b.vx = dx * speed;
  b.vy = dy * speed;
  b.bounced = false;
  b.reflected = true;
  if (block) b.damage *= p.stats.reflectDmgMul;
  if (!toyFlight(b.kind)) b.life = Math.max(b.life, 1);
  let t = HW2;
  while (t < 80 && capsuleDist(p, p.x + dx * t, p.y + dy * t) <= HW2 + b.r + 2) t += 2;
  const ox = p.x + dx * t;
  const oy = p.y + dy * t;
  if (!solidAt(w.map, ox, oy)) {
    b.x = ox;
    b.y = oy;
  }
  const credit = 1 << p.id;
  if (block && !((b.blockCredit ?? 0) & credit)) {
    b.blockCredit = (b.blockCredit ?? 0) | credit;
    if (b.shotId !== void 0) for (const other of w.bullets) {
      if (other.shotId === b.shotId) other.blockCredit = (other.blockCredit ?? 0) | credit;
    }
    p.blockT = Math.min(BLOCK.duration, p.blockT + BLOCK.extend);
    ev.push({ t: "blocked", p: p.id, x: b.x, y: b.y });
  }
  ev.push({ t: "reflect", p: p.id, x: b.x, y: b.y });
}
function hitPlayer(w, p, b, ev) {
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const dirX = b.vx / sp;
  const dirY = b.vy / sp;
  const dmg = b.damage * growOf(b);
  p.hp -= dmg;
  if (b.owner !== p.id) p.sinceFoeHit = 0;
  healLeech(w, b.owner, p.id, dmg);
  const pellets = b.kind === "pellet" ? WEAPONS.shotgun.pellets : 1;
  const kx = dirX * b.knock;
  const ky = dirY * b.knock * 0.6 - 140 / pellets;
  const scale = (b.kind === "pellet" ? Math.min(1, 1.5 * GUN.knock / (pellets * (Math.hypot(kx, ky) || 1))) : 1) * p.stats.knockTakenMul;
  p.vx += kx * scale;
  p.vy += ky * scale;
  p.grounded = false;
  ev.push({ t: "hit", p: p.id, by: b.owner, x: b.x, y: b.y, vx: dirX, vy: dirY, dmg });
  if (p.hp <= 0) {
    kill(w, p, b.owner, dirX * 900 + p.vx * 0.3, dirY * 900 - 300, ev, { cause: "gun", ranged: b.kind !== "thrown", rebound: b.kind !== "thrown" && (b.bounced || b.reflected) });
    return;
  }
  if (b.owner !== p.id) {
    if (b.burnTime > 0) {
      p.burnT = b.burnTime;
      p.burnDps = b.burnDps;
      p.burnBy = b.owner;
    }
    if (b.slowTime > 0) {
      p.slowT = b.slowTime;
      p.slowMul = b.slowMul;
    }
  }
}
function breakGlass(w, c, r, ev) {
  w.map.solid[r * COLS + c] = 0;
  w.reach = null;
  ev.push({ t: "tile", c, r, k: K.GLASS, solid: false, hp: 0 });
}
function punchGlass(w, ox, oy, fx, fy, ev, radius = PUNCH.radius) {
  let best = -1, dist = Infinity;
  for (let r = Math.max(0, Math.floor((fy - radius) / TILE)); r <= Math.min(ROWS - 1, Math.floor((fy + radius) / TILE)); r++) {
    for (let c = Math.max(0, Math.floor((fx - radius) / TILE)); c <= Math.min(COLS - 1, Math.floor((fx + radius) / TILE)); c++) {
      const i = r * COLS + c;
      if (w.map.kind[i] !== K.GLASS || !w.map.solid[i]) continue;
      const x = Math.max(c * TILE, Math.min((c + 1) * TILE, fx));
      const y = Math.max(r * TILE, Math.min((r + 1) * TILE, fy));
      const d = Math.hypot(x - fx, y - fy);
      const qx = Math.max(c * TILE, Math.min((c + 1) * TILE, ox));
      const qy = Math.max(r * TILE, Math.min((r + 1) * TILE, oy));
      if (d > radius || d >= dist || !lineOfSight(w.map, ox, oy, qx, qy)) continue;
      best = i;
      dist = d;
    }
  }
  if (best < 0) return false;
  breakGlass(w, best % COLS, Math.floor(best / COLS), ev);
  return true;
}
function damageTile(w, x, y, ev) {
  const c = Math.floor(x / TILE);
  const r = Math.floor(y / TILE);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
  const i = r * COLS + c;
  if (!w.map.solid[i]) return;
  if (w.map.kind[i] === K.GLASS) {
    breakGlass(w, c, r, ev);
    return;
  }
  if (w.map.kind[i] !== K.CRATE || w.crateHp[i] === 0) return;
  w.crateHp[i]--;
  if (w.crateHp[i] === 0) w.map.solid[i] = 0;
  ev.push({ t: "tile", c, r, k: K.CRATE, solid: w.crateHp[i] > 0, hp: w.crateHp[i] });
}
function playerInCell(w, i) {
  const c = i % COLS;
  const r = (i - c) / COLS;
  for (const p of w.players) {
    if (!p.alive) continue;
    if (p.x + HW2 > c * TILE && p.x - HW2 < (c + 1) * TILE && p.y + p.hh > r * TILE && p.y - p.hh < (r + 1) * TILE) return true;
  }
  return false;
}
function stepMap(w, ev) {
  const rules = w.map.rules;
  if (w.phaseCells.length) {
    w.phase = Math.floor(w.time / rules.phasePeriod) % 2;
    for (const i of w.phaseCells) {
      const k = w.map.kind[i];
      const want = k === K.PHASE_R === (w.phase === 0);
      const has = w.map.solid[i] === 1;
      if (want === has || want && playerInCell(w, i)) continue;
      w.map.solid[i] = want ? 1 : 0;
      const c = i % COLS;
      ev.push({ t: "tile", c, r: (i - c) / COLS, k, solid: want, hp: 0 });
    }
  }
  if (rules.lava && w.time > rules.lava.delay) {
    w.lavaY = Math.max(rules.lava.topRow * TILE, WORLD_H - (w.time - rules.lava.delay) * rules.lava.speed);
  }
}
function step(w, inputs, options = {}) {
  const ev = [];
  for (const p of w.players) {
    p.factSnap = snapshotFacts(p);
    p.sinceFoeHit += DT;
  }
  stepMap(w, ev);
  stepBlock(w, w.players[0], inputs[0], ev);
  stepBlock(w, w.players[1], inputs[1], ev);
  stepProps(w, ev);
  const fpre = fieldsPre(w);
  const kits = !!(w.players[0].stats.starter && w.players[1].stats.starter);
  stepPlayer(w, w.players[0], inputs[0], ev, kits);
  stepPlayer(w, w.players[1], inputs[1], ev, kits);
  if (kits) resolveKitSwings(w, ev);
  pickUp(w, inputs, ev);
  stepAttack(w, w.players[0], inputs[0], ev, options.aimAssistPlayer === 0);
  stepAttack(w, w.players[1], inputs[1], ev, options.aimAssistPlayer === 1);
  stepGuns(w, ev);
  stepDecoys(w);
  const pad = stepBullets(w, ev);
  stepFields(w, fpre, ev);
  if (pad) w.bullets.push(pad);
  for (const p of w.players) {
    if (p.invulnT > 0 && p.alive) {
      p.hp = p.invulnHp;
      p.invulnT = Math.max(0, p.invulnT - DT);
    }
  }
  w.time += DT;
  return ev;
}

// src/sim/props.ts
var E = 0.01;
var HW3 = MOVE.hw;
function mkBody(w, kind, x, y, hw, hh, dyn) {
  const mass = kind === "big" ? 3 : kind === "long" ? 1.6 + 0.4 * (hw * 2 / TILE - 2) : kind === "barrel" ? 1.2 : 1;
  const b = {
    id: w.props.nextId++,
    kind,
    x,
    y,
    hw,
    hh,
    vx: 0,
    vy: 0,
    dyn,
    mass,
    alive: true,
    grounded: false,
    fuse: -1,
    cd: 0,
    by: -1,
    ox: x,
    oy: y,
    path: null,
    fragile: kind === "debris"
  };
  w.props.bodies.push(b);
  return b;
}
function emptyProps() {
  return { bodies: [], nextId: 1, lasers: [], saws: [], balls: [], slabs: [], bars: [], crumbleCells: [], crumble: new Float32Array(COLS * ROWS), rainT: 0 };
}
function initProps(w) {
  const m = w.map;
  w.props = emptyProps();
  for (const d of m.bodies) {
    const x = (d.c + d.w / 2) * TILE;
    const y = (d.r + d.h / 2) * TILE;
    if (d.kind === "barrel") mkBody(w, "barrel", x, y + 2, 15, 18, true);
    else mkBody(w, d.kind, x, y, d.w * TILE / 2 - 0.5, d.h * TILE / 2 - 0.5, true);
  }
  for (const p of m.props) {
    if (p.t === "platform" || p.t === "crusher") {
      const h = p.t === "platform" ? p.h ?? 0.5 : p.h;
      const b = mkBody(w, p.t, (p.c + p.w / 2) * TILE, p.r * TILE + h * TILE / 2, p.w * TILE / 2, h * TILE / 2, false);
      b.path = p.path;
      b.mass = 99;
      const [px, py] = pathAt(b.ox, b.oy, p.path, 0);
      b.x = px;
      b.y = py;
    } else if (p.t === "laser") {
      const d = p.dir === "left" ? [-1, 0] : p.dir === "right" ? [1, 0] : p.dir === "up" ? [0, -1] : [0, 1];
      const x = (p.c + 0.5) * TILE;
      const y = (p.r + 0.5) * TILE;
      w.props.lasers.push({ def: p, x, y, sx: x, sy: y, ex: x, ey: y, state: 0, dx: d[0], dy: d[1] });
    } else if (p.t === "saw") {
      const s = { def: p, x: (p.c + 0.5) * TILE, y: (p.r + 0.5) * TILE, r: p.radius ?? PROP.sawRadius, vx: 0, vy: 0 };
      w.props.saws.push(s);
    } else if (p.t === "ball") {
      const ax = (p.c + 0.5) * TILE;
      const ay = (p.r + 0.5) * TILE;
      w.props.balls.push({ def: p, ax, ay, x: ax, y: ay + p.len * TILE, r: p.radius ?? PROP.ballRadius, vx: 0, vy: 0 });
    } else if (p.t === "slab") {
      const ax = (p.c + 0.5) * TILE;
      const ay = (p.r + 0.5) * TILE;
      w.props.slabs.push({ def: p, ax, ay, x: ax, y: ay, vx: 0 });
    } else if (p.t === "bar") {
      w.props.bars.push({ def: p, x: (p.c + 0.5) * TILE, y: (p.r + 0.5) * TILE, hw: p.len * TILE / 2, angle: p.angle });
    }
  }
  for (let i = 0; i < m.kind.length; i++) if (m.kind[i] === K.CRUMBLE) w.props.crumbleCells.push(i);
  if (m.rules.rain) w.props.rainT = m.rules.rain.delay;
  placeHazards(w, 0);
}
function pathAt(ox, oy, p, t) {
  const k = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / p.period + (p.phase ?? 0)));
  return [ox + p.dx * TILE * k, oy + p.dy * TILE * k];
}
function orbitAt(ox, oy, o, t) {
  const a = 2 * Math.PI * ((o.dir ?? 1) * t / o.period + (o.phase ?? 0));
  return [ox + Math.cos(a) * o.rad * TILE, oy + Math.sin(a) * o.rad * TILE];
}
var overlap = (ax, ay, ahw, ahh, bx, by, bhw, bhh) => ax + ahw > bx - bhw + E && ax - ahw < bx + bhw - E && ay + ahh > by - bhh + E && ay - ahh < by + bhh - E;
function tilesHit(map, x, y, hw, hh) {
  const c0 = Math.floor((x - hw + E) / TILE);
  const c1 = Math.floor((x + hw - E) / TILE);
  const r0 = Math.floor((y - hh + E) / TILE);
  const r1 = Math.floor((y + hh - E) / TILE);
  for (let r = Math.max(0, r0); r <= Math.min(ROWS - 1, r1); r++)
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) if (map.solid[r * COLS + c] === 1) return true;
  return false;
}
function bodyHit(w, x, y, hw, hh, skip, pusher) {
  const bs = w.props.bodies;
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (!b.alive || b === skip || b === pusher) continue;
    if (overlap(x, y, hw, hh, b.x, b.y, b.hw, b.hh)) return b;
  }
  return null;
}
function bodyAtPoint(w, x, y, r = 0) {
  for (const b of w.props.bodies) if (b.alive && Math.abs(x - b.x) <= b.hw + r && Math.abs(y - b.y) <= b.hh + r) return b;
  return null;
}
function softCrossRect(map, x, hw, y0, y1) {
  const r = Math.floor(y1 / TILE);
  const top = r * TILE;
  if (!(y0 <= top + 0.01 && y1 > top)) return -1;
  const c0 = Math.floor((x - hw + E) / TILE);
  const c1 = Math.floor((x + hw - E) / TILE);
  for (let c = c0; c <= c1; c++) if (kindAt(map, c, r) === K.SOFT) return top;
  return -1;
}
var pOverlap = (p, x, y, hw, hh) => p.alive && overlap(x, y, hw, hh, p.x, p.y, HW3, p.hh);
function shove(w, p, dx, dy, by) {
  if (dx) moveAxis(w, p, dx, 0, by);
  if (dy) moveAxis(w, p, 0, dy, by);
}
function tryWalkPush(w, b, dx, p, clear) {
  const undo = /* @__PURE__ */ new Map();
  const positions = w.players.map(({ x, y }) => ({ x, y }));
  let accepted = false;
  try {
    accepted = pushBody(w, b, dx, 0, p.id, 0, void 0, undo) && clear();
    return accepted;
  } finally {
    if (!accepted) {
      for (const [body, pos] of undo) Object.assign(body, pos);
      w.players.forEach((player, i) => Object.assign(player, positions[i]));
    }
  }
}
function pushBody(w, b, dx, dy, by, depth, pusher, undo) {
  const steps = Math.max(1, Math.ceil((Math.abs(dx) + Math.abs(dy)) / 4));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const nx = b.x + sx;
    const ny = b.y + sy;
    if (tilesHit(w.map, nx, ny, b.hw, b.hh)) return false;
    if (sy > 0 && softCrossRect(w.map, nx, b.hw, b.y + b.hh, ny + b.hh) >= 0) return false;
    let o = bodyHit(w, nx, ny, b.hw, b.hh, b, pusher);
    if (o) {
      if (!o.dyn || depth >= 3 || !pushBody(w, o, sx, sy, by, depth + 1, pusher, undo)) return false;
      o = bodyHit(w, nx, ny, b.hw, b.hh, b, pusher);
      if (o) return false;
    }
    for (const p of w.players) {
      if (!pOverlap(p, nx, ny, b.hw, b.hh)) continue;
      if (sy > 0 && Math.abs(sx) < 1e-6) return false;
      shove(w, p, sx, sy < 0 ? sy : 0, b);
      if (pOverlap(p, nx, ny, b.hw, b.hh)) return false;
    }
    if (undo && !undo.has(b)) undo.set(b, { x: b.x, y: b.y, by: b.by });
    b.x = nx;
    b.y = ny;
    if (by >= 0) b.by = by;
  }
  return true;
}
function groundOf(w, b) {
  const feet = b.y + b.hh;
  const c0 = Math.floor((b.x - b.hw + E) / TILE);
  const c1 = Math.floor((b.x + b.hw - E) / TILE);
  const r = Math.floor((feet + 1) / TILE);
  let tile = false;
  let belt = 0;
  let ice = true;
  if (Math.abs(feet - r * TILE) < 1.01 && r >= 0 && r < ROWS) {
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) {
      const i = r * COLS + c;
      if (w.map.solid[i] === 1) {
        tile = true;
        const k = w.map.kind[i];
        if (k === K.BELT_L) belt -= 1;
        else if (k === K.BELT_R) belt += 1;
        if (k !== K.ICE) ice = false;
      } else if (w.map.kind[i] === K.SOFT) {
        tile = true;
        ice = false;
      }
    }
  }
  if (tile) return { body: null, player: null, belt: Math.sign(belt), ice };
  const o = bodyHit(w, b.x, b.y + 1, b.hw, b.hh, b);
  if (o) return { body: o, player: null, belt: 0, ice: false };
  for (const p of w.players) if (pOverlap(p, b.x, b.y + 1, b.hw, b.hh) && p.y > b.y) return { body: null, player: p, belt: 0, ice: false };
  return null;
}
function bodyHitsPlayer(w, b, p, speed, dirX, dirY, ev) {
  if (b.cd > 0 || speed < PROP.hitSpeed) return;
  b.cd = PROP.hitCd;
  const blocked = p.blockT > 0;
  const dmg = blocked ? 0 : Math.min(PROP.hitMax, Math.round(PROP.hitDamage * Math.sqrt(b.mass) + (speed - PROP.hitSpeed) / 14));
  p.vx += dirX * Math.min(700, speed * 0.6);
  p.vy = Math.min(p.vy, -180) + dirY * Math.min(500, speed * 0.4);
  p.grounded = false;
  p.lockT = Math.max(p.lockT, 0.12);
  p.hp -= dmg;
  if (b.by >= 0 && b.by !== p.id) p.sinceFoeHit = 0;
  ev.push({ t: "hazard", p: p.id, x: p.x, y: p.y, dmg, blocked, src: "box" });
  if (p.hp <= 0) kill(w, p, b.by, p.vx, p.vy, ev, { cause: "world" });
}
function stepX(w, b, dx, ev) {
  if (dx === 0) return;
  const steps = Math.max(1, Math.ceil(Math.abs(dx) / 4));
  const sx = dx / steps;
  for (let i = 0; i < steps; i++) {
    const nx = b.x + sx;
    if (tilesHit(w.map, nx, b.y, b.hw, b.hh)) {
      if (Math.abs(b.vx) > 380) ev.push({ t: "body", id: b.id, kind: b.kind, x: b.x + Math.sign(sx) * b.hw, y: b.y, what: "bump", speed: Math.abs(b.vx) });
      b.vx = -b.vx * PROP.wallBounce;
      if (b.kind === "barrel" && Math.abs(b.vx) > 300) light(b, b.by, ev);
      return;
    }
    const o = bodyHit(w, nx, b.y, b.hw, b.hh, b);
    if (o) {
      if (o.dyn) {
        const v = (b.mass * b.vx + o.mass * o.vx) / (b.mass + o.mass);
        if (Math.abs(b.vx - o.vx) > 380) ev.push({ t: "body", id: o.id, kind: o.kind, x: (b.x + o.x) / 2, y: b.y, what: "bump", speed: Math.abs(b.vx - o.vx) });
        if (o.kind === "barrel" && Math.abs(b.vx - o.vx) > 500) light(o, b.by, ev);
        b.vx = v;
        o.vx = v;
        if (b.by >= 0) o.by = b.by;
      } else b.vx = o.vx;
      return;
    }
    let blocked = false;
    for (const p of w.players) {
      if (!pOverlap(p, nx, b.y, b.hw, b.hh)) continue;
      bodyHitsPlayer(w, b, p, Math.abs(b.vx), Math.sign(b.vx), 0, ev);
      shove(w, p, sx, 0, b);
      if (pOverlap(p, nx, b.y, b.hw, b.hh)) blocked = true;
    }
    if (blocked) {
      b.vx *= 0.3;
      return;
    }
    b.x = nx;
  }
}
function stepY(w, b, dy, ev) {
  if (dy === 0) return;
  const steps = Math.max(1, Math.ceil(Math.abs(dy) / 4));
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const ny = b.y + sy;
    let hit = tilesHit(w.map, b.x, ny, b.hw, b.hh);
    if (!hit && sy > 0 && softCrossRect(w.map, b.x, b.hw, b.y + b.hh, ny + b.hh) >= 0) {
      b.y = Math.floor((ny + b.hh) / TILE) * TILE - b.hh;
      hit = true;
    }
    let other = null;
    if (!hit) {
      other = bodyHit(w, b.x, ny, b.hw, b.hh, b);
      if (other) hit = true;
    }
    if (!hit) {
      for (const p of w.players) {
        if (!pOverlap(p, b.x, ny, b.hw, b.hh)) continue;
        if (sy > 0) {
          bodyHitsPlayer(w, b, p, b.vy, 0, 1, ev);
          hit = true;
        } else {
          shove(w, p, 0, sy, b);
          if (pOverlap(p, b.x, ny, b.hw, b.hh)) hit = true;
        }
      }
    }
    if (hit) {
      if (sy > 0) land(w, b, other, ev);
      else b.vy = 0;
      return;
    }
    b.y = ny;
  }
}
function land(w, b, on, ev) {
  const v = b.vy;
  if (b.fragile && v > 250) {
    breakBody(w, b, "break", ev);
    return;
  }
  if (b.kind === "barrel" && v > 1050) light(b, b.by, ev);
  if (on && on.kind === "barrel" && v > 700) light(on, b.by, ev);
  if (v > 300) ev.push({ t: "body", id: b.id, kind: b.kind, x: b.x, y: b.y + b.hh, what: "land", speed: v });
  b.vy = v > PROP.bounceMin ? -v * PROP.bounce : 0;
  b.grounded = true;
}
function breakBody(w, b, what, ev) {
  if (!b.alive) return;
  b.alive = false;
  ev.push({ t: "body", id: b.id, kind: b.kind, x: b.x, y: b.y, what, speed: 0 });
  void w;
}
function light(b, by, ev) {
  if (b.kind !== "barrel" || !b.alive || b.fuse >= 0) return;
  b.fuse = PROP.fuse;
  if (by >= 0) b.by = by;
  ev.push({ t: "fuse", id: b.id, x: b.x, y: b.y });
}
function stepLoose(w, b, ev) {
  b.cd = Math.max(0, b.cd - DT);
  if (b.fuse >= 0) {
    b.fuse -= DT;
    if (b.fuse <= 0) {
      explode(w, b, ev);
      return;
    }
  }
  const gm = w.map.rules.gravity;
  const g = groundOf(w, b);
  b.grounded = !!g;
  let beltDx = 0;
  if (g) {
    const target = g.body ? g.body.vx : g.player ? g.player.vx : 0;
    const fr = g.body || g.player ? PROP.carryFriction : PROP.friction * (g.ice ? 0.1 : 1);
    const d = target - b.vx;
    b.vx += Math.sign(d) * Math.min(Math.abs(d), fr * DT);
    beltDx = g.belt * PROP.belt * DT;
    if (b.vy > 0) b.vy = 0;
  } else b.vx *= PROP.airDrag;
  b.vy = Math.min(PROP.maxFall, b.vy + PROP.gravity * gm * DT);
  stepX(w, b, b.vx * DT + beltDx, ev);
  if (!b.alive) return;
  stepY(w, b, b.vy * DT, ev);
  if (!b.alive) return;
  if (b.y - b.hh > WORLD_H + 40 || b.x + b.hw < -160 || b.x - b.hw > WORLD_W + 160) breakBody(w, b, "out", ev);
  else if (b.y - b.hh > w.lavaY) breakBody(w, b, "burn", ev);
}
function unstickBody(w, b) {
  if (!tilesHit(w.map, b.x, b.y, b.hw, b.hh) && !bodyHit(w, b.x, b.y, b.hw, b.hh, b)) return;
  for (let d = 2; d <= TILE * 2; d += 2) {
    if (!tilesHit(w.map, b.x, b.y - d, b.hw, b.hh) && !bodyHit(w, b.x, b.y - d, b.hw, b.hh, b)) {
      b.y -= d;
      return;
    }
  }
}
function stepKinematic(w, k, ev) {
  if (!k.path) return;
  const [tx, ty] = pathAt(k.ox, k.oy, k.path, w.time + DT);
  const dx = tx - k.x;
  const dy = ty - k.y;
  k.vx = dx / DT;
  k.vy = dy / DT;
  const top = k.y - k.hh;
  const riders = w.players.filter((p) => p.alive && Math.abs(p.y + p.hh - top) < 2 && p.x + HW3 > k.x - k.hw && p.x - HW3 < k.x + k.hw && p.vy >= -1);
  const bodies = w.props.bodies.filter((b) => b.alive && b.dyn && Math.abs(b.y + b.hh - top) < 2 && b.x + b.hw > k.x - k.hw && b.x - b.hw < k.x + k.hw);
  k.x = tx;
  k.y = ty;
  for (const p of riders) {
    shove(w, p, dx, dy, k);
    if (dy < 0 && !overlapsAny(w, p.x, k.y - k.hh - p.hh, p.hh)) p.y = k.y - k.hh - p.hh;
    p.grounded = true;
  }
  for (const b of bodies) pushBody(w, b, dx, dy, -1, 1, k);
  for (const p of w.players) {
    if (!pOverlap(p, k.x, k.y, k.hw, k.hh)) continue;
    pushOut(w, p, k);
    const off = p.x - HW3 < 0 || p.x + HW3 > WORLD_W;
    if (off || pOverlap(p, k.x, k.y, k.hw, k.hh)) squeeze(w, p, k, ev);
  }
  for (const b of w.props.bodies) {
    if (!b.alive || !b.dyn || !overlap(b.x, b.y, b.hw, b.hh, k.x, k.y, k.hw, k.hh)) continue;
    const ax = Math.abs(dx) >= Math.abs(dy);
    const need = ax ? dx > 0 ? k.x + k.hw - (b.x - b.hw) : k.x - k.hw - (b.x + b.hw) : dy > 0 ? k.y + k.hh - (b.y - b.hh) : k.y - k.hh - (b.y + b.hh);
    pushBody(w, b, ax ? need + Math.sign(need) * 0.05 : 0, ax ? 0 : need + Math.sign(need) * 0.05, -1, 1, k);
    if (overlap(b.x, b.y, b.hw, b.hh, k.x, k.y, k.hw, k.hh)) breakBody(w, b, "break", ev);
  }
}
function overlapsAny(w, x, y, hh) {
  return tilesHit(w.map, x, y, HW3, hh) || !!bodyHit(w, x, y, HW3, hh);
}
function pushOut(w, p, k) {
  const ax = Math.abs(k.vx) >= Math.abs(k.vy);
  if (ax) {
    const need = k.vx > 0 ? k.x + k.hw - (p.x - HW3) : k.x - k.hw - (p.x + HW3);
    shove(w, p, need + Math.sign(need) * 0.05, 0, k);
  } else {
    const need = k.vy > 0 ? k.y + k.hh - (p.y - p.hh) : k.y - k.hh - (p.y + p.hh);
    shove(w, p, 0, need + Math.sign(need) * 0.05, k);
    if (k.vy < 0) {
      p.vy = Math.min(p.vy, k.vy);
      p.grounded = true;
    }
  }
}
function squeeze(w, p, k, ev) {
  const spots = [
    [p.x, k.y - k.hh - p.hh - 0.5],
    [k.x - k.hw - HW3 - 0.5, p.y],
    [k.x + k.hw + HW3 + 0.5, p.y],
    [p.x, k.y + k.hh + p.hh + 0.5]
  ];
  for (let d = 4; d <= 120; d += 4) spots.push([p.x, p.y - d], [p.x - d, p.y], [p.x + d, p.y]);
  let placed = false;
  for (const [x, y] of spots) {
    if (y - p.hh < 0 || y + p.hh > WORLD_H || x < HW3 || x > WORLD_W - HW3) continue;
    const inPart = x + HW3 > k.x - k.hw && x - HW3 < k.x + k.hw && y + p.hh > k.y - k.hh && y - p.hh < k.y + k.hh;
    if (!inPart && !overlapsAny(w, x, y, p.hh)) {
      p.x = x;
      p.y = y;
      placed = true;
      break;
    }
  }
  const side = Math.abs(p.x - k.x) < 2 ? 0 : Math.sign(p.x - k.x);
  if (!placed && k.kind === "crusher") {
    kill(w, p, p.id === 0 ? 1 : 0, side * 300, -700, ev, { cause: "world" });
    return;
  }
  if (k.kind === "crusher") hazardHit(w, p, "crush", PROP.crushDamage, side * 300, -700, ev);
}
function hazardHit(w, p, src, dmg, vx, vy, ev) {
  if (!p.alive || p.edgeCd > 0) return;
  const blocked = p.blockT > 0 || p.sinceBlock < EDGE.blockWindow;
  p.vx = vx;
  p.vy = vy;
  p.grounded = false;
  p.edgeCd = EDGE.cooldown;
  p.lockT = EDGE.lock * 0.5;
  const d = blocked ? 0 : dmg;
  p.hp -= d;
  ev.push({ t: "hazard", p: p.id, x: p.x, y: p.y, dmg: d, blocked, src });
  if (p.hp <= 0) kill(w, p, p.id === 0 ? 1 : 0, p.vx, p.vy, ev, { cause: "world" });
}
function slabAt(s, t) {
  const d = s.def;
  const rate = 2 * Math.PI / d.period;
  const phase = t * rate + (d.phase ?? 0) * 2 * Math.PI;
  const a = d.amp * Math.sin(phase);
  const len = d.len * TILE;
  return [s.ax + Math.sin(a) * len, s.ay + Math.cos(a) * len, Math.cos(a) * len * d.amp * rate * Math.cos(phase)];
}
function barAngle(b, t) {
  return b.def.angle + b.def.speed * t;
}
function barContact(b, a, x, y, hw, hh) {
  const c = Math.cos(a), s = Math.sin(a);
  const ac = Math.abs(c), as = Math.abs(s);
  const dx = x - b.x, dy = y - b.y;
  const along = dx * c + dy * s;
  if (Math.abs(dx) > b.hw * ac + PROP.barHalf * as + hw || Math.abs(dy) > b.hw * as + PROP.barHalf * ac + hh || Math.abs(along) > b.hw + hw * ac + hh * as || Math.abs(dy * c - dx * s) > PROP.barHalf + hw * as + hh * ac) return null;
  const at = Math.max(-b.hw, Math.min(b.hw, along));
  return [b.x + at * c, b.y + at * s];
}
function placeHazards(w, t) {
  for (const s of w.props.slabs) [s.x, s.y, s.vx] = slabAt(s, t);
  for (const b of w.props.bars) b.angle = barAngle(b, t);
  for (const s of w.props.saws) {
    const ox = (s.def.c + 0.5) * TILE;
    const oy = (s.def.r + 0.5) * TILE;
    const [x, y] = s.def.orbit ? orbitAt(ox, oy, s.def.orbit, t) : s.def.path ? pathAt(ox, oy, s.def.path, t) : [ox, oy];
    s.vx = (x - s.x) / DT;
    s.vy = (y - s.y) / DT;
    s.x = x;
    s.y = y;
  }
  for (const b of w.props.balls) {
    const d = b.def;
    const a = d.amp * Math.sin(2 * Math.PI * (t / d.period + (d.phase ?? 0)));
    const x = b.ax + Math.sin(a) * d.len * TILE;
    const y = b.ay + Math.cos(a) * d.len * TILE;
    b.vx = (x - b.x) / DT;
    b.vy = (y - b.y) / DT;
    b.x = x;
    b.y = y;
  }
  for (const l of w.props.lasers) {
    const d = l.def;
    const ox = (d.c + 0.5) * TILE;
    const oy = (d.r + 0.5) * TILE;
    [l.x, l.y] = d.path ? pathAt(ox, oy, d.path, t) : [ox, oy];
    const local = ((t + (d.offset ?? 0)) % d.period + d.period) % d.period;
    l.state = local >= d.period - d.on ? 2 : local >= d.period - d.on - PROP.laserWarn ? 1 : 0;
    l.sx = l.x + l.dx * (TILE / 2);
    l.sy = l.y + l.dy * (TILE / 2);
    let x = l.sx;
    let y = l.sy;
    for (let i = 0; i < 400; i++) {
      const nx = x + l.dx * 4;
      const ny = y + l.dy * 4;
      const c = Math.floor(nx / TILE);
      const r = Math.floor(ny / TILE);
      if (c < 0 || c >= COLS || r >= ROWS || ny < -40) break;
      if (r >= 0 && w.map.solid[r * COLS + c] === 1) break;
      if (bodyAtPoint(w, nx, ny)) break;
      x = nx;
      y = ny;
    }
    l.ex = x;
    l.ey = y;
  }
}
function stepHazards(w, ev) {
  const prev = w.props.lasers.map((l) => l.state);
  placeHazards(w, w.time + DT);
  w.props.lasers.forEach((l, i) => {
    if (l.state === 2 && prev[i] !== 2) ev.push({ t: "laser", i, x: l.x, y: l.y, on: true });
    if (l.state !== 2) return;
    const b = bodyAtPoint(w, l.ex + l.dx * 6, l.ey + l.dy * 6);
    if (b && b.kind === "barrel") light(b, -1, ev);
  });
  for (const s of w.props.saws) {
    for (const b of w.props.bodies) {
      if (!b.alive || !b.dyn || circleRect(s.x, s.y, s.r - 4, b) === Infinity) continue;
      if (b.kind === "barrel") {
        b.fuse = Math.min(b.fuse < 0 ? 1 : b.fuse, 0.05);
        continue;
      }
      breakBody(w, b, "cut", ev);
    }
  }
  for (const ball of w.props.balls) {
    for (const b of w.props.bodies) {
      if (!b.alive || !b.dyn) continue;
      const d = circleRect(ball.x, ball.y, ball.r, b);
      if (d === Infinity) continue;
      const nx = b.x - ball.x;
      const ny = b.y - ball.y;
      const n = Math.hypot(nx, ny) || 1;
      b.vx = nx / n * 500 + ball.vx * 0.9 / Math.sqrt(b.mass);
      b.vy = Math.min(b.vy, ny / n * 400 - 250);
      if (b.kind === "barrel") light(b, -1, ev);
      pushBody(w, b, nx / n * 6, ny / n * 6, -1, 1);
    }
  }
}
function circleRect(cx, cy, r, b) {
  const qx = Math.max(b.x - b.hw, Math.min(b.x + b.hw, cx));
  const qy = Math.max(b.y - b.hh, Math.min(b.y + b.hh, cy));
  const d = Math.hypot(cx - qx, cy - qy);
  return d <= r ? d : Infinity;
}
function playerHazards(w, p, ev) {
  if (!p.alive || p.edgeCd > 0) return;
  const g = Math.sqrt(w.map.rules.gravity);
  for (const l of w.props.lasers) {
    if (l.state !== 2) continue;
    const x0 = Math.min(l.sx, l.ex) - (l.dy ? PROP.laserHalf : 0);
    const x1 = Math.max(l.sx, l.ex) + (l.dy ? PROP.laserHalf : 0);
    const y0 = Math.min(l.sy, l.ey) - (l.dx ? PROP.laserHalf : 0);
    const y1 = Math.max(l.sy, l.ey) + (l.dx ? PROP.laserHalf : 0);
    if (p.x + HW3 <= x0 || p.x - HW3 >= x1 || p.y + p.hh <= y0 || p.y - p.hh >= y1) continue;
    const vx = l.dx ? l.dx * 360 : (Math.sign(p.x - l.x) || 1) * 620;
    const vy = l.dx ? -PROP.hazardLaunch * g : -520 * g;
    hazardHit(w, p, "laser", PROP.laserDamage, vx, vy, ev);
    return;
  }
  for (const s of w.props.saws) {
    if (capsuleDist(p, s.x, s.y) > s.r + HW3 - 4) continue;
    const dx = p.x - s.x;
    const dy = p.y - s.y;
    const n = Math.hypot(dx, dy) || 1;
    hazardHit(w, p, "saw", PROP.sawDamage, dx / n * PROP.hazardLaunch * 0.8, Math.min(-420, dy / n * PROP.hazardLaunch) * g, ev);
    return;
  }
  for (const b of w.props.balls) {
    if (capsuleDist(p, b.x, b.y) > b.r + HW3 - 2) continue;
    const sp = Math.hypot(b.vx, b.vy);
    const dx = p.x - b.x;
    const n = Math.abs(dx) || 1;
    const dir = sp > 60 ? Math.sign(b.vx) : dx / n;
    hazardHit(w, p, "ball", PROP.ballDamage, dir * Math.max(PROP.hazardLaunch, sp * 1.2), -560 * g, ev);
    return;
  }
  for (const s of w.props.slabs) {
    if (Math.abs(p.x - s.x) >= HW3 + PROP.slabHalfW || Math.abs(p.y - s.y) >= p.hh + PROP.slabHalfH) continue;
    const dir = Math.abs(s.vx) > E ? Math.sign(s.vx) : Math.sign(p.x - s.x);
    hazardHit(w, p, "slab", PROP.slabDamage, dir * PROP.hazardLaunch, -PROP.slabLift * g, ev);
    return;
  }
  for (const b of w.props.bars) {
    const q = barContact(b, b.angle, p.x, p.y, HW3, p.hh);
    if (!q) continue;
    let dx = p.x - q[0], dy = p.y - q[1];
    if (Math.hypot(dx, dy) < E) {
      dx = -(q[1] - b.y) * b.def.speed;
      dy = (q[0] - b.x) * b.def.speed;
      if (Math.hypot(dx, dy) < E) {
        dx = 0;
        dy = -1;
      }
    }
    const n = Math.hypot(dx, dy);
    hazardHit(w, p, "bar", PROP.barDamage, dx / n * PROP.hazardLaunch, dy / n * PROP.hazardLaunch * g, ev);
    return;
  }
}
function explode(w, b, ev) {
  if (!b.alive) return;
  b.alive = false;
  blastAt(w, b.x, b.y, PROP.blastR, b.by, ev);
}
function blastAt(w, x, y, R, by, ev, damageMul = 1, knockMul = 1, rebound = false, ranged = false) {
  const b = { x, y, by };
  ev.push({ t: "explode", x: b.x, y: b.y, r: R });
  for (const p of w.players) {
    if (!p.alive) continue;
    const d = capsuleDist(p, b.x, b.y);
    if (d > R || !lineOfSight(w.map, x, y, p.x, p.y)) continue;
    const f = 1 - d / R;
    const nx = p.x - b.x;
    const ny = p.y - 16 - b.y;
    const n = Math.hypot(nx, ny) || 1;
    const blocked = p.blockT > 0;
    const k = PROP.blastKnock * knockMul * (0.45 + 0.55 * f) * p.stats.knockTakenMul;
    p.vx += nx / n * k;
    p.vy = Math.min(p.vy, ny / n * k * 0.7 - 320);
    p.grounded = false;
    p.lockT = Math.max(p.lockT, 0.15);
    const dmg = blocked ? 0 : Math.round(PROP.blastMin + (PROP.blastMax - PROP.blastMin) * f) * damageMul;
    p.hp -= dmg;
    if (b.by >= 0 && b.by !== p.id) p.sinceFoeHit = 0;
    healLeech(w, b.by, p.id, dmg);
    ev.push({ t: "hazard", p: p.id, x: p.x, y: p.y, dmg, blocked, src: "blast" });
    if (p.hp <= 0) kill(w, p, b.by, p.vx, p.vy, ev, { cause: "blast", rebound, ranged });
  }
  for (const o of w.props.bodies) {
    if (!o.alive || !o.dyn) continue;
    const d = Math.hypot(o.x - b.x, o.y - b.y);
    if (d > R) continue;
    if (o.kind === "barrel") {
      o.fuse = o.fuse < 0 ? 0.14 : Math.min(o.fuse, 0.14);
      if (b.by >= 0) o.by = b.by;
      continue;
    }
    if (d < R * 0.55 && o.kind !== "big") {
      breakBody(w, o, "break", ev);
      continue;
    }
    const f = 1 - d / R;
    const n = d || 1;
    o.vx += (o.x - b.x) / n * PROP.blastKnock * f / o.mass;
    o.vy += (o.y - b.y) / n * PROP.blastKnock * f / o.mass - 300 / o.mass;
  }
  const c0 = Math.floor((b.x - R * 0.6) / TILE);
  const c1 = Math.floor((b.x + R * 0.6) / TILE);
  const r0 = Math.floor((b.y - R * 0.6) / TILE);
  const r1 = Math.floor((b.y + R * 0.6) / TILE);
  for (let r = Math.max(0, r0); r <= Math.min(ROWS - 1, r1); r++) {
    for (let c = Math.max(0, c0); c <= Math.min(COLS - 1, c1); c++) {
      const i = r * COLS + c;
      if (Math.hypot((c + 0.5) * TILE - b.x, (r + 0.5) * TILE - b.y) > R * 0.6) continue;
      if (w.map.kind[i] === K.CRATE && w.map.solid[i]) {
        w.map.solid[i] = 0;
        w.crateHp[i] = 0;
        ev.push({ t: "tile", c, r, k: K.CRATE, solid: false, hp: 0 });
      } else if (w.map.kind[i] === K.CRUMBLE && w.map.solid[i] && w.props.crumble[i] === 0) {
        w.props.crumble[i] = 0.05;
      }
    }
  }
}
function stepCrumble(w, ev) {
  const st = w.props.crumble;
  for (const i of w.props.crumbleCells) {
    const c = i % COLS;
    const r = (i - c) / COLS;
    const top = r * TILE;
    if (st[i] === 0) {
      if (!w.map.solid[i]) continue;
      const on = (x, hw, bottom) => Math.abs(bottom - top) < 1.5 && x + hw > c * TILE + 2 && x - hw < (c + 1) * TILE - 2;
      const stepped = w.players.some((p) => p.alive && on(p.x, HW3, p.y + p.hh)) || w.props.bodies.some((b) => b.alive && b.dyn && on(b.x, b.hw, b.y + b.hh));
      if (stepped) {
        st[i] = PROP.crumbleShake;
        ev.push({ t: "tile", c, r, k: K.CRUMBLE, solid: true, hp: 1 });
      }
    } else if (st[i] > 0) {
      st[i] = Math.max(0, st[i] - DT);
      if (st[i] === 0) {
        w.map.solid[i] = 0;
        st[i] = -PROP.crumbleBack;
        ev.push({ t: "tile", c, r, k: K.CRUMBLE, solid: false, hp: 0 });
        mkBody(w, "debris", (c + 0.5) * TILE, (r + 0.5) * TILE, TILE / 2 - 0.5, TILE / 2 - 0.5, true);
      }
    } else {
      st[i] = Math.min(0, st[i] + DT);
      if (st[i] === 0) {
        const cx = (c + 0.5) * TILE;
        const cy = (r + 0.5) * TILE;
        const busy = w.players.some((p) => pOverlap(p, cx, cy, TILE / 2 + 2, TILE / 2 + 2)) || !!bodyHit(w, cx, cy, TILE / 2, TILE / 2);
        if (busy) st[i] = -0.5;
        else {
          w.map.solid[i] = 1;
          ev.push({ t: "tile", c, r, k: K.CRUMBLE, solid: true, hp: 2 });
        }
      }
    }
  }
}
function stepRain(w) {
  const rain = w.map.rules.rain;
  if (!rain || w.time < w.props.rainT) return;
  w.props.rainT = w.time + rain.interval;
  const n = w.props.bodies.reduce((a, b2) => a + (b2.alive && b2.dyn ? 1 : 0), 0);
  if (n >= PROP.maxBodies) return;
  const c = 1 + Math.floor(rand(w) * (COLS - 2));
  const barrel = rand(w) < rain.barrel;
  const x = (c + 0.5) * TILE;
  const b = barrel ? mkBody(w, "barrel", x, -40, 15, 18, true) : mkBody(w, "crate", x, -40, TILE / 2 - 0.5, TILE / 2 - 0.5, true);
  b.vy = 250;
}
function stepProps(w, ev) {
  const ps = w.props;
  const gunRiders = w.guns.flatMap((g) => {
    if (!g.landed) return [];
    const feet = g.y + ITEM.halfH;
    const b = bodyAtPoint(w, g.x, feet + 1);
    return b && Math.abs(b.y - b.hh - feet) < 2.5 ? [{ g, b, x: b.x }] : [];
  });
  stepRain(w);
  for (const b of ps.bodies) if (b.alive && !b.dyn) stepKinematic(w, b, ev);
  const loose = ps.bodies.filter((b) => b.alive && b.dyn).sort((a, b) => b.y + b.hh - (a.y + a.hh) || Math.abs(a.x - WORLD_W / 2) - Math.abs(b.x - WORLD_W / 2) || a.id - b.id);
  for (const b of loose) {
    if (!b.alive) continue;
    unstickBody(w, b);
    stepLoose(w, b, ev);
  }
  stepCrumble(w, ev);
  stepHazards(w, ev);
  for (const { g, b, x } of gunRiders) {
    if (!b.alive || !g.landed) continue;
    const nx = g.x + b.x - x;
    const ny = b.y - b.hh - ITEM.halfH;
    if (!tilesHit(w.map, nx, ny, 0, ITEM.halfH)) {
      g.x = nx;
      g.y = ny;
    } else g.landed = false;
  }
  if (ps.bodies.length > 64 || ps.bodies.some((b) => !b.alive)) ps.bodies = ps.bodies.filter((b) => b.alive);
}
function bulletHitsBody(w, b, vx, vy, owner, ev) {
  void w;
  if (b.kind === "barrel") light(b, owner, ev);
  if (!b.dyn) return;
  const sp = Math.hypot(vx, vy) || 1;
  b.vx += vx / sp * PROP.bullet / b.mass;
  b.vy += vy / sp * PROP.bullet * 0.5 / b.mass - 60 / b.mass;
  b.by = owner;
}
function punchBody(w, b, cx, cy, by, ev) {
  void w;
  ev.push({ t: "body", id: b.id, kind: b.kind, x: b.x, y: b.y, what: "punch", speed: PROP.punch });
  if (b.kind === "barrel") light(b, by, ev);
  if (!b.dyn) return;
  b.vx = b.vx * 0.3 + cx * PROP.punch / b.mass;
  b.vy = Math.min(b.vy, 0) + cy * PROP.punch * 0.5 / b.mass - PROP.punchLift / b.mass;
  b.by = by;
}
function dangerAt(w, x, y, hh, margin = 30) {
  for (const l of w.props.lasers) {
    if (l.state === 0) continue;
    const x0 = Math.min(l.sx, l.ex) - margin;
    const x1 = Math.max(l.sx, l.ex) + margin;
    const y0 = Math.min(l.sy, l.ey) - (l.dx ? PROP.laserHalf + 10 : margin);
    const y1 = Math.max(l.sy, l.ey) + (l.dx ? PROP.laserHalf + 10 : margin);
    if (x + HW3 > x0 && x - HW3 < x1 && y + hh > y0 && y - hh < y1) return { kind: l.dx ? "beamH" : "beamV", x: l.x, y: l.sy };
  }
  for (const s of w.props.saws) if (Math.hypot(s.x - x, s.y - y) < s.r + HW3 + hh * 0.6 + margin + 20) return { kind: "blade", x: s.x, y: s.y };
  for (const k of w.props.bodies) {
    if (k.kind !== "crusher" || !k.path) continue;
    for (const ahead of [0.15, 0.35]) {
      const [cx, cy] = pathAt(k.ox, k.oy, k.path, w.time + ahead);
      if (x + HW3 + margin > cx - k.hw && x - HW3 - margin < cx + k.hw && y + hh > cy - k.hh && y - hh < cy + k.hh) return { kind: "blade", x: cx, y: cy };
    }
  }
  for (const b of w.props.balls) if (Math.hypot(b.x - x, b.y - y) < b.r + HW3 + hh * 0.6 + margin + 30) return { kind: "blade", x: b.x, y: b.y };
  for (const ahead of [0, 0.15, 0.35]) {
    const t = w.time + ahead;
    for (const s of w.props.slabs) {
      const [cx, cy] = slabAt(s, t);
      if (Math.abs(cx - x) < PROP.slabHalfW + HW3 + margin && Math.abs(cy - y) < PROP.slabHalfH + hh) return { kind: "blade", x: cx, y: cy };
    }
    for (const b of w.props.bars) {
      const q = barContact(b, barAngle(b, t), x, y, HW3 + margin, hh);
      if (q) return { kind: "blade", x: q[0], y: q[1] };
    }
  }
  return null;
}

// src/sim/weapons.ts
var kinds = Object.keys(WEAPONS);
var weight = kinds.reduce((sum, k) => sum + WEAPONS[k].weight, 0);
function rollWeapon(w) {
  let r = rand(w) * weight;
  for (const k of kinds) if ((r -= WEAPONS[k].weight) < 0) return k;
  return "pistol";
}
function shoulderY(p) {
  return p.y + GUN.shoulderY * p.hh / MOVE.hh;
}
function fireWeapon(w, p, weapon, ev, shotAim = p.aim) {
  const a = WEAPONS[weapon];
  if (!a.projectile) return;
  const starter = p.weapon === weapon ? activeStarter(p) : void 0;
  const toy = toyFlight(a.projectile);
  if ((weapon === "loop" || weapon === "jelly") && w.bullets.some((b) => b.kind === weapon)) return;
  const c = Math.cos(shotAim), s = Math.sin(shotAim), y = shoulderY(p);
  const recoilC = Math.cos(p.aim), recoilS = Math.sin(p.aim);
  let mx = p.x + c * a.muzzle, my = y + s * a.muzzle;
  if (!lineOfSight(w.map, p.x, y, mx, my) || solidAt(w.map, mx, my)) {
    mx = p.x;
    my = y;
  }
  const foe = w.players[1 - p.id];
  for (let d = 0; d <= a.muzzle; d += GUN.bulletR) {
    const x = p.x + c * d, py = y + s * d;
    if (bodyAtPoint(w, x, py) || foe.alive && capsuleDist(foe, x, py) <= MOVE.hw + GUN.bulletR) {
      mx = p.x;
      my = y;
      break;
    }
  }
  if (weapon === "jelly") {
    const spot = stampSpot(w, p);
    if (!spot) {
      ev.push({ t: "empty", p: p.id });
      return;
    }
    mx = spot.x;
    my = spot.y;
  }
  const speed = weapon === "jelly" ? 0 : Math.min(weapon === "puff" ? 320 : Infinity, a.speed * p.stats.bulletSpeedMul);
  const base2 = a.pellets ?? 1;
  const count = toy ? 1 : base2 + p.stats.extraShots;
  const fan = (a.spread ?? 0) + (p.stats.extraShots > 0 ? p.stats.spreadDeg * Math.PI / 360 : 0);
  const shotId = w.nextBulletId;
  for (let i = 0; i < count; i++) {
    const spread = toy ? 0 : fan;
    const off = count > 1 ? (2 * i / (count - 1) - 1) * spread : spread ? (rand(w, "shotRngState") * 2 - 1) * spread : 0;
    const ang = shotAim + off;
    const b = {
      id: w.nextBulletId++,
      shotId,
      owner: p.id,
      kind: a.projectile,
      weapon,
      x: mx,
      y: my,
      vx: Math.cos(ang) * speed + p.vx * (a.inherit ?? 0),
      vy: Math.sin(ang) * speed + p.vy * (a.inherit ?? 0),
      gravity: a.gravity * p.stats.bulletGravityMul,
      bounces: p.stats.bounces,
      bounced: false,
      life: a.life,
      ...bulletMods(p.stats, a.projectile === "bullet" || a.projectile === "pellet"),
      damage: Math.min(weapon === "sniper" ? 90 : Infinity, (starter?.damage ?? a.damage) * p.stats.damageMul),
      knock: (starter?.knock ?? a.knock) * p.stats.knockMul
    };
    if (toy) {
      b.r = weapon === "puff" ? 12 : weapon === "loop" ? 10 : 9;
      b.bounces = 0;
      if (weapon === "hopstar") {
        b.gravity = a.gravity;
        b.bounces = Math.min(2, 1 + p.stats.bounces);
        b.vy -= 145;
      }
    }
    w.bullets.push(b);
  }
  p.ammo--;
  p.cooldown = starter?.cooldown ?? a.cooldown;
  p.sinceShot = 0;
  const rechargeable = !!starter || weapon === "pistol" && !p.stats.starter;
  if (rechargeable && p.ammo === 0) p.reloadT = reloadDuration(p);
  const k = (weapon === "pistol" && p.grounded ? a.recoil * 0.35 : a.recoil) * p.stats.recoilMul;
  if (weapon === "minigun") {
    const backward = -(p.vx * recoilC + p.vy * recoilS);
    const push = Math.min(k, Math.max(0, 650 - backward));
    p.vx -= recoilC * push;
    const ceilingSpeed = Math.max(0, p.y - p.hh - 4) * 5;
    const thrustCap = -Math.min(150 * w.map.rules.gravity, ceilingSpeed);
    p.vy -= recoilS > 0 ? Math.min(recoilS * push, Math.max(0, p.vy - thrustCap)) : recoilS * push;
    if (p.vy < 0) p.grounded = false;
  } else {
    p.vx -= recoilC * k;
    if (weapon === "pistol") {
      if (!p.grounded) p.vy -= recoilS * k * 0.6;
    } else {
      p.vy -= recoilS * k;
      if (p.vy < 0 || weapon === "shotgun" && recoilS >= 0) p.grounded = false;
      if (weapon === "shotgun" || weapon === "sniper") p.lockT = Math.max(p.lockT, 0.15);
    }
  }
  if (weapon === "hopstar" || weapon === "puff") {
    const lift = weapon === "hopstar" ? 420 : 520;
    p.vy = Math.min(p.vy, -lift * Math.sqrt(w.map.rules.gravity));
    p.grounded = false;
    p.launched = true;
  }
  ev.push({ t: "shot", p: p.id, weapon, x: mx, y: my, a: shotAim, recoil: k });
  if (!rechargeable && p.ammo === 0) tossWeapon(w, p, weapon, ev, shotId);
}
function bulletMods(s, shaped) {
  return {
    reflected: false,
    age: 0,
    r: GUN.bulletR * (shaped ? s.bulletScale : 1),
    growRate: shaped ? s.growRate : 0,
    growCap: s.growCap,
    burnDps: shaped ? s.burnDps : 0,
    burnTime: shaped ? s.burnTime : 0,
    slowMul: s.slowMul,
    slowTime: shaped ? s.slowTime : 0,
    drill: shaped && s.drill,
    boomR: shaped ? s.explodeR : 0,
    boomDmg: s.explodeDmg
  };
}
function tossWeapon(w, p, weapon, ev, shotId) {
  const kind = WEAPONS[weapon].projectile;
  if (weapon === "mitt" || kind && toyFlight(kind)) {
    p.weapon = null;
    p.spinT = 0;
    equipStarter(p);
    return;
  }
  const a = p.aim, c = Math.cos(a), s = Math.sin(a);
  const x = p.x, y = shoulderY(p);
  const speed = 640 * p.stats.bulletSpeedMul;
  w.bullets.push({
    id: w.nextBulletId++,
    shotId,
    owner: p.id,
    kind: "thrown",
    weapon,
    x,
    y,
    vx: c * speed,
    vy: s * speed - 75,
    gravity: MOVE.gravity,
    life: 1.5,
    damage: 10,
    knock: 420 * p.stats.knockMul,
    bounces: 0,
    bounced: false,
    ...bulletMods(p.stats, false)
  });
  p.weapon = null;
  p.spinT = 0;
  equipStarter(p);
  ev.push({ t: "throw", p: p.id, weapon, x, y, a });
}
function projectileBlast(w, b, ev) {
  const a = WEAPONS[b.kind === "grenade" ? "grenade" : "rocket"];
  blastAt(w, b.x, b.y, a.blast, b.owner, ev, b.damage / a.damage, b.knock / a.knock, false, true);
}
function stepGrenade(w, b, ev) {
  if (b.life <= 1e-9) {
    projectileBlast(w, b, ev);
    return false;
  }
  const count = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 6));
  const dt = DT / count;
  const bounce = WEAPONS.grenade.bounce;
  const solid = (x, y) => solidAt(w.map, x, y) || bodyAtPoint(w, x, y) !== null;
  for (let i = 0; i < count; i++) {
    const nx = b.x + b.vx * dt;
    if (solid(nx, b.y)) b.vx *= -bounce;
    else b.x = nx;
    const ny = b.y + b.vy * dt;
    if (solid(b.x, ny)) {
      b.vy *= -bounce;
      b.vx *= 0.85;
    } else b.y = ny;
  }
  return true;
}
function bladeMeets(w, p, b, x, y, cx, cy) {
  if (b.owner === p.id && !b.bounced || b.kind === "grenade" || b.kind === "thrown" || b.kind === "jelly") return false;
  const reach = activeStarter(p)?.reach ?? WEAPONS.sword.reach;
  const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 6));
  for (let i = 0; i <= n; i++) {
    const bx = b.x + b.vx * DT * i / n, by = b.y + b.vy * DT * i / n;
    const along = (bx - x) * cx + (by - y) * cy;
    if (along < 0) continue;
    const d = Math.min(along, reach);
    if (Math.hypot(bx - x - d * cx, by - y - d * cy) <= 20 && lineOfSight(w.map, x, y, bx, by)) return true;
  }
  return false;
}

// src/sim/bot-weapons.ts
function grenadeAim(w, me, foe, lead) {
  const a = WEAPONS.grenade;
  const speed = a.speed * me.stats.bulletSpeedMul;
  const g = a.gravity * w.map.rules.gravity;
  const x0 = foe.x - me.x, y0 = foe.y - shoulderY(me);
  const vx = foe.vx * lead - me.vx * a.inherit;
  const vy = foe.vy * lead - me.vy * a.inherit;
  const x = (t) => x0 + vx * t;
  const y = (t) => y0 + vy * t - 0.5 * g * t * t;
  const miss = (t) => Math.hypot(x(t), y(t)) - (a.muzzle + speed * t);
  if (miss(0) <= 0) return Math.atan2(y0, x0);
  const samples = 80;
  for (let i = 1; i <= samples; i++) {
    let hi = a.life * i / samples;
    if (miss(hi) > 0) continue;
    let lo = a.life * (i - 1) / samples;
    for (let j = 0; j < 10; j++) {
      const t = (lo + hi) / 2;
      if (miss(t) > 0) lo = t;
      else hi = t;
    }
    return Math.atan2(y(hi), x(hi));
  }
  return null;
}
function weaponAim(w, me, foe, lead, error) {
  const a = WEAPONS[me.weapon];
  const speed = a.speed * me.stats.bulletSpeedMul;
  const g = a.gravity * w.map.rules.gravity;
  const t = Math.hypot(foe.x - me.x, foe.y - me.y) / speed;
  const x = foe.x - me.x + foe.vx * t * lead - me.vx * t * (a.inherit ?? 0);
  const y = foe.y - shoulderY(me) + foe.vy * t * lead * 0.5 - me.vy * t * (a.inherit ?? 0);
  const flight = Math.max(0, Math.abs(x) - a.muzzle) / (speed || GUN.bulletSpeed);
  return Math.atan2(y - 0.5 * g * flight * flight, x) + error;
}
function safeRecoil(w, me, aim) {
  if (!me.weapon || WEAPONS[me.weapon].recoil === 0) return true;
  const c = Math.cos(aim), s = Math.sin(aim);
  const k = me.weapon === "minigun" ? 650 : WEAPONS[me.weapon].recoil;
  const dx = -c * 3 * TILE + (me.grounded ? 0 : me.vx * 0.12);
  const dy = -s * k * 0.14 + (me.grounded ? 0 : me.vy * 0.12);
  if (dy < 0 && me.y + dy < 34) return false;
  if (Math.abs(dx) < 6) return true;
  const feet = me.y + me.hh;
  const steps = Math.ceil(Math.abs(dx) / (TILE / 2));
  for (let i = 1; i <= steps; i++) {
    const x = me.x + dx * i / steps;
    const y0 = Math.max(0, feet + Math.min(0, dy) * i / steps);
    if (x < 34 || x > WORLD_W - 34) return false;
    if (solidAt(w.map, x, me.y + dy * i / steps)) return true;
    let floor = false;
    for (let y = y0 + 2; y < Math.min(w.lavaY, feet + TILE * 5); y += TILE) {
      if (solidAt(w.map, x, y) || kindAt(w.map, Math.floor(x / TILE), Math.floor(y / TILE)) === K.SOFT) {
        floor = true;
        break;
      }
    }
    if (!floor) return false;
  }
  return true;
}
function explosiveThreat(me, b) {
  if (b.kind === "grenade") return b.life < 0.75 && Math.hypot(me.x - b.x, me.y - b.y) < 145;
  if (b.kind !== "rocket") return false;
  const dx = me.x - b.x, dy = me.y - b.y;
  const t = Math.max(0, Math.min(0.28, (dx * b.vx + dy * b.vy) / Math.max(1, b.vx ** 2 + b.vy ** 2)));
  return Math.hypot(dx - b.vx * t, dy - b.vy * t) < 105 && (b.owner !== me.id || t === 0);
}

// src/sim/bot.ts
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var BOT_PRESETS = {
  easy: { reaction: 0.9, aimError: 0.3, dodge: 0.08, lead: 0.15, block: 0.1, fire: 0.3 },
  normal: { reaction: 0.5, aimError: 0.14, dodge: 0.3, lead: 0.5, block: 0.35, fire: 0.5 },
  hard: { reaction: 0.3, aimError: 0.07, dodge: 0.5, lead: 0.8, block: 0.7, fire: 0.6 }
};
var BOT_NORMAL = BOT_PRESETS.normal;
var Bot = class {
  constructor(me, seed, skill = BOT_PRESETS.easy) {
    this.me = me;
    this.skill = skill;
    this.r = rng(seed);
  }
  me;
  skill;
  r;
  strafe = 1;
  strafeT = 0;
  seenT = 0;
  err = 0;
  errT = 0;
  jumpHold = 0;
  prevJump = false;
  climbT = 0;
  hiddenT = 0;
  path = null;
  pathT = 0;
  decided = /* @__PURE__ */ new Set();
  anchorX = 0;
  anchorY = 0;
  stuckT = 0;
  /** Gun items with no path from here, ignored until this world time. */
  skipGun = /* @__PURE__ */ new Map();
  unstickT = 0;
  unstickDir = 1;
  think(w, dt) {
    const me = w.players[this.me];
    const foe = w.players[this.me === 0 ? 1 : 0];
    const out = { mx: 0, jumpHeld: false, jumpPressed: false, aim: me.aim, fire: false, block: false, crouch: false };
    if (!me.alive) return out;
    const dx = foe.x - me.x;
    const dy = foe.y - me.y;
    const dist = Math.hypot(dx, dy);
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe = this.r() < 0.5 ? -1 : 1;
      this.strafeT = 0.5 + this.r() * 0.9;
    }
    let mx;
    const weapon = me.weapon ? WEAPONS[me.weapon] : null;
    const [near, far] = weapon?.range ?? [0, 45];
    if (Math.abs(dx) > far) mx = Math.sign(dx);
    else if (Math.abs(dx) < near) mx = -Math.sign(dx) || this.strafe;
    else mx = weapon?.projectile === null ? 0 : this.strafe * 0.8;
    if (me.reloadT > 0) mx = -Math.sign(dx) || mx;
    if (me.x < 90 && mx < 0) mx = 1;
    if (me.x > WORLD_W - 90 && mx > 0) mx = -1;
    let wantJump = false;
    let nav = false;
    let wpUp = false;
    this.hiddenT = lineOfSight(w.map, me.x, me.y, foe.x, foe.y) ? 0 : this.hiddenT + dt;
    let gun = null;
    if (me.stats.starter || !me.weapon || me.weapon === "pistol") {
      let best = Infinity;
      for (const g of w.guns) {
        if (!canCollect(me, g)) continue;
        if ((this.skipGun.get(g.id) ?? -1) > w.time) continue;
        const d = Math.hypot(g.x - me.x, g.y - me.y);
        if (me.stats.starter && g.kind !== "boost" && d > (me.boosted ? 170 : 320)) continue;
        const cost = g.kind === "boost" ? d * 0.35 : d;
        if (cost < best) {
          best = cost;
          gun = g;
        }
      }
    }
    const punchReach = (activeStarter(me)?.reach ?? weapon?.reach ?? PUNCH.reach) + PUNCH.radius + MOVE.hw + 10;
    const inFists = !me.weapon && foe.alive && dist < punchReach + 14;
    const atMelee = me.stats.starter && (!weapon || weapon.projectile === null) && foe.alive && dist < punchReach;
    const goGun = !!gun && !atMelee && !(inFists && !foe.weapon);
    if (goGun && gun) {
      this.pathT -= dt;
      const mc = Math.floor(me.x / TILE);
      const mr = Math.floor((me.y + me.hh - 1) / TILE);
      if ((this.pathT <= 0 || !this.path) && me.grounded && standable(w.map, mc, mr)) {
        const gc = Math.floor(gun.x / TILE);
        const gr = landing(w.map, gc, Math.floor(gun.y / TILE));
        this.path = gr >= 0 ? bfs(w.map, mc, mr, gc, gr) : null;
        this.pathT = 0.3;
        if (!this.path && gun.landed) this.skipGun.set(gun.id, w.time + 4);
      }
    }
    if (this.hiddenT > 0.8 && foe.alive && !goGun || goGun && this.path && this.path.length > 1) {
      if (!goGun) {
        this.pathT -= dt;
        const mc2 = Math.floor(me.x / TILE);
        const mr2 = Math.floor((me.y + me.hh - 1) / TILE);
        if ((this.pathT <= 0 || !this.path) && me.grounded && standable(w.map, mc2, mr2)) {
          const fc = Math.floor(foe.x / TILE);
          const fr = landing(w.map, fc, Math.floor((foe.y + foe.hh - 1) / TILE));
          this.path = fr >= 0 ? bfs(w.map, mc2, mr2, fc, fr) : null;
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
        if (me.grounded && cellFeet(wp.r) > me.y + me.hh + 8 && Math.abs(tx - me.x) < TILE * 0.7 && kindAt(w.map, mc, mr + 1) === K.SOFT) out.crouch = true;
        if (Math.abs(tx - me.x) < 10 && Math.abs(cellFeet(wp.r) - (me.y + me.hh)) < 6) this.path.shift();
      }
    } else this.path = null;
    if ((!me.weapon || goGun) && !nav) {
      const tx0 = goGun && gun ? gun.x : foe.x;
      mx = Math.abs(tx0 - me.x) > 18 ? Math.sign(tx0 - me.x) : 0;
      if (!goGun && Math.abs(dx) < 36) mx = 0;
    }
    const ahead = me.x + Math.sign(mx) * (TILE * 0.8);
    const feet = me.y + me.hh;
    const lowAhead = me.grounded && !solidAt(w.map, ahead, feet - 6) && !solidAt(w.map, ahead, feet - MOVE.crouchHalf * 2 + 2) && solidAt(w.map, ahead, feet - MOVE.hh * 2 + 4);
    if (lowAhead || me.crouching && solidAt(w.map, me.x, feet - MOVE.hh * 2 + 4)) out.crouch = true;
    else if (!nav && (solidAt(w.map, ahead, feet - 6) || solidAt(w.map, ahead, feet - TILE * 0.7) || solidAt(w.map, ahead, feet - TILE * 1.1))) wantJump = true;
    const spikeCol = (x) => kindAt(w.map, Math.floor(x / TILE), Math.floor((feet - 4) / TILE)) === K.SPIKES;
    if (me.grounded && mx !== 0 && (spikeCol(me.x + Math.sign(mx) * TILE * 0.9) || spikeCol(me.x + Math.sign(mx) * TILE * 1.6))) wantJump = true;
    if (w.lavaY < WORLD_H && feet > w.lavaY - TILE * 1.5 && me.grounded) wantJump = true;
    const danger = dangerAt(w, me.x + me.vx * 0.2, me.y, me.hh) ?? dangerAt(w, me.x, me.y, me.hh, 10);
    if (danger && this.r() < this.skill.dodge + 0.3) {
      if (danger.kind === "beamH") {
        if (me.grounded && danger.y > me.y - 10) wantJump = true;
      } else {
        mx = Math.sign(me.x - danger.x) || 1;
        if (danger.kind === "blade" && me.grounded && danger.y > me.y - TILE) wantJump = true;
      }
    }
    const goalRise = goGun && gun ? feet - (gun.y + 6) : -dy;
    if (goalRise > 90 && this.r() < 0.04) wantJump = true;
    const groundAhead = solidAt(w.map, ahead, feet + 30) || kindAt(w.map, Math.floor(ahead / TILE), Math.floor((feet + 30) / TILE)) === K.SOFT;
    if (!nav && !groundAhead && me.grounded && this.r() < 0.5) wantJump = true;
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
      if (explosiveThreat(me, b)) {
        mx = Math.sign(me.x - b.x) || this.strafe;
        if (me.x < 90 || me.x > WORLD_W - 90) mx = Math.sign(WORLD_W / 2 - me.x);
        if (b.kind === "rocket" && me.grounded) wantJump = true;
      }
      if (b.owner === this.me || b.kind === "grenade") continue;
      const bx = me.x - b.x;
      const by = me.y - b.y;
      const d = Math.hypot(bx, by);
      const toward = (b.vx * bx + b.vy * by) / ((Math.hypot(b.vx, b.vy) || 1) * (d || 1));
      if (d < 260 && toward > 0.9 && !this.decided.has(b.id)) {
        this.decided.add(b.id);
        if (this.r() < this.skill.dodge) wantJump = true;
        if (me.blockCd <= 0 && this.r() < this.skill.block) out.block = true;
      }
    }
    if (this.decided.size > 64) this.decided.clear();
    if (me.blockCd <= 0 && this.r() < this.skill.block * 0.5) {
      const t = 0.12;
      const hitsBottom = me.vy > 200 && me.y + me.hh + me.vy * t > w.lavaY;
      const hitsSide = Math.abs(me.vx) > 300 && (me.x - MOVE.hw + me.vx * t < 0 || me.x + MOVE.hw + me.vx * t > WORLD_W);
      const hitsTop = me.vy < -200 && me.y - me.hh + me.vy * t < 0;
      if (hitsBottom || hitsSide || hitsTop) out.block = true;
    }
    if (Math.hypot(me.x - this.anchorX, me.y - this.anchorY) > 50) {
      this.anchorX = me.x;
      this.anchorY = me.y;
      this.stuckT = 0;
    } else if (goGun || this.hiddenT > 0.3) this.stuckT += dt;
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
      if (this.r() < 0.06) wantJump = true;
    }
    if (this.r() < 8e-3) wantJump = true;
    mx = fieldSteer(w, me, mx);
    if (wantJump && me.jumpsLeft > 0 && this.jumpHold <= 0) this.jumpHold = climbing ? 0.08 : 0.12 + this.r() * 0.2;
    this.jumpHold -= dt;
    const jumpHeld = this.jumpHold > 0;
    out.jumpPressed = jumpHeld && !this.prevJump;
    out.jumpHeld = jumpHeld;
    this.prevJump = jumpHeld;
    out.mx = mx;
    this.errT -= dt;
    if (this.errT <= 0) {
      this.err = (this.r() * 2 - 1) * this.skill.aimError;
      this.errT = 0.25 + this.r() * 0.3;
    }
    if (!weapon || weapon.projectile === null) {
      out.aim = Math.atan2(foe.y - (me.y - 20), foe.x - me.x) + this.err;
      const los0 = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
      this.seenT = los0 ? this.seenT + dt : 0;
      out.fire = los0 && dist < punchReach && this.seenT > this.skill.reaction * 0.75 && (!weapon || !me.prevFire && me.cooldown <= dt) && this.r() < this.skill.fire;
      return out;
    }
    const lob = me.weapon === "grenade" ? grenadeAim(w, me, foe, this.skill.lead) : null;
    out.aim = lob === null ? weaponAim(w, me, foe, this.skill.lead, this.err) : lob + this.err;
    const max2 = me.weapon === "shotgun" ? 260 : me.weapon === "grenade" ? Infinity : 900;
    const min = me.weapon === "rocket" ? weapon.blast + 30 : 0;
    const los = foe.alive && lineOfSight(w.map, me.x, me.y, foe.x, foe.y);
    this.seenT = los ? this.seenT + dt : 0;
    if (!safeRecoil(w, me, out.aim)) {
      if (!goGun && los) out.mx = Math.sign(Math.cos(out.aim)) || Math.sign(WORLD_W / 2 - me.x);
      return out;
    }
    out.fire = los && (me.weapon !== "grenade" || lob !== null) && this.seenT > this.skill.reaction && dist >= min && dist < max2 && me.reloadT <= dt && (weapon.auto ? me.prevFire || this.r() < this.skill.fire : !me.prevFire && me.cooldown <= dt && this.r() < this.skill.fire);
    return out;
  }
};

// src/sim/maps-kenney.ts
function mirror(half2) {
  return half2.map((h) => h + [...h].reverse().map((ch) => ch === "A" ? "B" : ch === "B" ? "A" : ch === "<" ? ">" : ch === ">" ? "<" : ch).join(""));
}
var KENNEY_MAPS = [
  // Classic opener: floor with two pits, a high centre bridge, side shelves.
  {
    map: parseMap("Meadow", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "...........#####",
      "................",
      "................",
      "....######......",
      "................",
      "................",
      ".........###....",
      "................",
      "..A.p.......f.p.",
      "#######.....####",
      "#######.....####",
      "#######.....####"
    ])),
    skin: "green",
    note: "Classic opener: floor with two pits, a high centre bridge, side shelves."
  },
  // Two floating towers; pass under them or climb their walls; a centre table.
  {
    map: parseMap("Towers", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "......p.........",
      ".....#####......",
      ".....#####......",
      ".....#####...p..",
      ".##..#####...###",
      ".....#####......",
      ".....#####......",
      ".....#####.##...",
      "................",
      "..A.....p....f..",
      "################",
      "################",
      "################"
    ])),
    skin: "brown",
    note: "Two floating towers; pass under them or climb their walls; a centre table."
  },
  // No floor: thin islands over the damaging bottom edge.
  {
    map: parseMap("Isles", mirror([
      "................",
      "................",
      "................",
      "................",
      "..............g.",
      "...........#####",
      "................",
      "....p...........",
      "...####.........",
      "................",
      "...........p....",
      "..........###...",
      "................",
      ".A..p...........",
      "######.......###",
      "................",
      "................",
      "................"
    ])),
    skin: "blue",
    note: "No floor: thin islands over the damaging bottom edge."
  },
  // Two castle walls with battlements (wall climb), a centre bridge and a pit.
  {
    map: parseMap("Fortress", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "##.##...........",
      "#####......#####",
      "#####...........",
      "#####...........",
      "#####...###.....",
      "#####...........",
      "#####...........",
      "#####.......###.",
      ".....p..........",
      "...A.......p....",
      "########...#####",
      "########...#####",
      "########...#####"
    ])),
    skin: "yellow",
    note: "Two castle walls with battlements (wall climb), a centre bridge and a pit."
  },
  // Stair-step blocks lead up to a high centre perch; a wide central pit.
  {
    map: parseMap("Steps", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "..............g.",
      ".............###",
      "................",
      "................",
      "..........###...",
      "................",
      "...p............",
      "..####.###......",
      "..####.....p....",
      ".A####..........",
      "######......####",
      "######......####",
      "######......####"
    ])),
    skin: "brown",
    note: "Stair-step blocks lead up to a high centre perch; a wide central pit."
  },
  // Long high bridge with vines; side towers; a narrow centre floor between pits.
  {
    map: parseMap("Bridge", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "...p............",
      "..####..........",
      "..####..........",
      "................",
      "........########",
      "........v.......",
      "........v.......",
      "...###..........",
      "................",
      "..A..f.......p..",
      "########.....###",
      "########.....###",
      "########.....###"
    ])),
    skin: "green",
    note: "Long high bridge with vines; side towers; a narrow centre floor between pits."
  },
  // Tree-top layers with vines; three heights, centre floor island.
  {
    map: parseMap("Canopy", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "........p.......",
      ".......######...",
      ".......v........",
      ".......v.....p..",
      "...####......###",
      "...v............",
      "...v............",
      "..........####..",
      "..........v.....",
      ".A........v.....",
      "######.......###",
      "######.......###",
      "######.......###"
    ])),
    skin: "yellow",
    note: "Tree-top layers with vines; three heights, centre floor island."
  },
  // Hanging pillars to wall-climb; centre block splits the floor fight.
  {
    map: parseMap("Pillars", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "...##.....##....",
      "...##.....##....",
      "...##.....##....",
      "...##.....##....",
      "...##.....##....",
      "...##.....##....",
      "...##.....##..p.",
      "..............##",
      ".A.....###....##",
      "################",
      "################",
      "################"
    ])),
    skin: "blue",
    note: "Hanging pillars to wall-climb; centre block splits the floor fight."
  },
  // A big arch over a centre pit; the inner shelf is the bridge between halves.
  {
    map: parseMap("Arch", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "..........######",
      "..........######",
      "..........##....",
      "....p.....##....",
      "...####...##....",
      "................",
      "................",
      ".....####.......",
      "................",
      ".A..............",
      "#####........###",
      "#####...........",
      "#####..........."
    ])),
    skin: "brown",
    note: "A big arch over a centre pit; the inner shelf is the bridge between halves."
  },
  // High cliffs on both sides, a sunken valley floor and a floating shelf.
  {
    map: parseMap("Valley", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "..p.............",
      "#####...........",
      "#####...........",
      "#####.....p.....",
      "#####....####...",
      "#####...........",
      "#####...........",
      "#####.A.......g.",
      "#######.....####",
      "#######.....####",
      "################"
    ])),
    skin: "green",
    note: "High cliffs on both sides, a sunken valley floor and a floating shelf."
  },
  // No floor: a zig-zag ladder of thin platforms up to a crown.
  {
    map: parseMap("Ladder", mirror([
      "................",
      "................",
      "................",
      "...........p....",
      "..........######",
      "................",
      "................",
      "..####..........",
      "................",
      "................",
      ".........###....",
      "................",
      "..A.............",
      ".#####..........",
      "................",
      "................",
      ".........#######",
      "................"
    ])),
    skin: "yellow",
    note: "No floor: a zig-zag ladder of thin platforms up to a crown."
  },
  // Players start inside hollow bunkers; the roof and centre shelves connect them.
  {
    map: parseMap("Hollow", mirror([
      "................",
      "................",
      "................",
      "................",
      "................",
      "######..........",
      "######.......###",
      "##..............",
      "##..............",
      "##.....###......",
      "##..............",
      "##.....p........",
      "##..######......",
      "##..######.....p",
      "##.A######....##",
      "################",
      "################",
      "################"
    ])),
    skin: "blue",
    note: "Players start inside hollow bunkers; the roof and centre shelves connect them."
  }
];

// src/sim/maps-rounds.ts
var ROUNDS_MAPS = [
  // ROUNDS: Balance_M (Balance).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 2, image embedded in the sheet; local copy context/refs/maps/rounds/Balance_M.png)
  // Simplified: Bottle-shaped pillars drawn as 2-tile necks on 3-tile bases; sloped shoulders of the central mound stepped; shield-shaped bits reduced to 1x2 posts; rounded corners squared.
  {
    map: parseMap("Balance", [
      "................................",
      "................................",
      "................................",
      "...........##......##...........",
      "...........##..##..##...........",
      "...........##..##..##...........",
      "................................",
      "........##....####....##........",
      "..............####..............",
      "....##.....##......##.....##....",
      "....##.....##......##.....##....",
      "..A........##..##..##........B..",
      "..##...##..##.####.##..##...##..",
      "..##.#.##..##.####.##..##.#.##..",
      "..##.#.##.....####.....##.#.##..",
      ".###..###..##########..###..###.",
      ".###..###.############.###..###.",
      ".###..###.############.###..###."
    ]),
    bg: 276,
    ground: 16731820,
    accent: 16731820,
    source: "ROUNDS Balance_M",
    skin: "brown"
  },
  // ROUNDS: Castle_M (Castle).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 6)
  // Simplified: Rounded ledges squared; the two diamonds became 2x2 blocks; chamfered base corners dropped; screen-edge stubs kept as 1-tile bumps on cols 0 and 31.
  {
    map: parseMap("Castle", [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "..............####..............",
      "..............####..............",
      "..............####..............",
      "..........###......###..........",
      "................................",
      "......###....##..##....###......",
      ".............##..##.............",
      "#............##..##............#",
      "#.###........##..##........###.#",
      "#......##..............##......#",
      "...A...##..............##...B...",
      "#######...############...#######",
      "#######..##############..#######"
    ]),
    bg: 276,
    ground: 9482831,
    accent: 9482831,
    source: "ROUNDS Castle_M",
    skin: "green"
  },
  // ROUNDS: Open_M (Crystals).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 30)
  // Simplified: Crystal shards became 1-wide poles (cols 3/28) and a 2-wide pole (centre); hanging trapezoids reduced to 4-wide top + 2-wide tip; L-shaped bases kept. The 2-tile slots between bases are 4 tiles deep, as in the original.
  {
    map: parseMap("Crystals", [
      "................................",
      "................................",
      "...............##...............",
      "...#...........##...........#...",
      "...#...........##...........#...",
      "...#...........##...........#...",
      "...#........................#...",
      "............########............",
      "............########............",
      "......####...######...####......",
      "..##..####....####....####..##..",
      "..##...##..............##...##..",
      "..##........................##..",
      "..##.A.....###....###.....B.##..",
      "..######..############..######..",
      "..######..############..######..",
      "..######..############..######..",
      "..######..############..######.."
    ]),
    bg: 276,
    ground: 16580677,
    accent: 16580677,
    source: "ROUNDS Open_M",
    skin: "blue"
  },
  // ROUNDS: Pyramid_M ((none)).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 60)
  // Simplified: Slopes became 1-tile stairs; the four tilted squares became 2x2 blocks; the two small side shards became 2x2 blocks.
  {
    map: parseMap("Pyramid", [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "........##.....##.....##........",
      "........##.....##.....##........",
      "...............##...............",
      "............##....##............",
      ".........##.##....##.##.........",
      ".........##..........##.........",
      "...##.A........##........B.##...",
      "...##.##.....######.....##.##...",
      "......###..##########..###......",
      "......####################......",
      "......####################......",
      "......####################......",
      "......####################......"
    ]),
    bg: 276,
    ground: 45280,
    accent: 45280,
    source: "ROUNDS Pyramid_M",
    skin: "yellow"
  },
  // ROUNDS: Steps_M (Pit).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 67)
  // Simplified: 45-degree walls became 1x1 stairs; the dashed centre column is 2 tiles wide (original about 1); the two diamonds became 2x2 blocks; the pit floor is one tile thick (row 17). The original centre column may move (catalogue says "probably"); here it is static.
  {
    map: parseMap("Pit", [
      "................................",
      "................................",
      "...............##...............",
      "...............##...............",
      "................................",
      "#..............##..............#",
      "##.............##.............##",
      "###..........................###",
      "####A......................B####",
      "#####..........##..........#####",
      "######.........##.........######",
      "#######....##......##....#######",
      "########...##..##..##...########",
      "#########......##......#########",
      "##########............##########",
      "###########..........###########",
      "############........############",
      "################################"
    ]),
    bg: 276,
    ground: 16252996,
    accent: 16252996,
    source: "ROUNDS Steps_M",
    skin: "brown"
  },
  // ROUNDS: Rooms_M ((none)).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 63)
  // Simplified: Thin L-shapes and T-stubs thickened to whole tiles; small T-stubs on the floor slabs reduced to 2-wide bumps; floor slabs 1 tile thick.
  {
    map: parseMap("Rooms", [
      "................................",
      "................................",
      "................................",
      "................................",
      "...............##...............",
      "....####.####..##..####.####....",
      "#...##.........##.........##...#",
      "#...##.###.....##.....###.##...#",
      "#..###.####..######..####.###..#",
      "#......###............###......#",
      "#.A..........................B.#",
      "#####...#####..##..#####...#####",
      "#####...####........####...#####",
      "####..........####..........####",
      "####..###.....####.....###..####",
      "####........................####",
      "####.......##......##.......####",
      "####..#########..#########..####"
    ]),
    bg: 276,
    ground: 13689314,
    accent: 13689314,
    source: "ROUNDS Rooms_M",
    skin: "blue"
  },
  // ROUNDS: TreeTop_M (Church).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 69)
  // Simplified: Crosses: thin spines widened (centre cross 2 wide); domes squared; thin vertical shards between the domes reduced to 1x3 posts.
  {
    map: parseMap("Church", [
      "................................",
      "................................",
      "................................",
      "................................",
      "...............##...............",
      "...............##...............",
      "#####..#.......##.......#..#####",
      "###....#.......##.......#....###",
      "###....#.......##.......#....###",
      "###...####....####....####...###",
      "###....#.......##.......#....###",
      "###.........#......#.........###",
      "###.....A...#......#...B.....###",
      "###....###..#.####.#..###....###",
      "###...#####...####...#####...###",
      "###...#####...####...#####...###",
      "###...#####...####...#####...###",
      "###...#####...####...#####...###"
    ]),
    bg: 276,
    ground: 16729515,
    accent: 16729515,
    source: "ROUNDS TreeTop_M",
    skin: "yellow"
  },
  // Stick Fight: Woods2 (BossSloth StickFightMaps port of Stick Fight Woods level 2) (Woods 2).
  // Source image: https://i.imgur.com/EolNysn.jpg (README of https://github.com/BossSloth/StickFightMaps; local copy context/refs/maps/sf/Woods2.jpg)
  // Simplified: Ground extended to the screen walls (original ends 2 tiles short of each edge); tan bushes and the hanging tan signs are decoration and were dropped; ledge tops snapped to the 40 px grid (up to 20 px error).
  {
    map: parseMap("Woods 2", [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "..............####..............",
      "..............####..............",
      "...........##########...........",
      ".......###....####....###.......",
      "..............####..............",
      "....###..###..####..###..###....",
      "..............####..............",
      "...A..........####..........B...",
      "################################",
      "################################",
      "################################"
    ]),
    bg: 9792,
    ground: 595484,
    accent: 13542740,
    source: "Stick Fight Woods2",
    skin: "green"
  },
  // Stick Fight: Castle2 (BossSloth StickFightMaps port of Stick Fight Castle level 2) (Castle 2).
  // Source image: https://i.imgur.com/2IqMdXL.jpg (README of https://github.com/BossSloth/StickFightMaps; local copy context/refs/maps/sf/Castle2.jpg)
  // Simplified: Brown planks (hinged bridges in the original) are treated as solid, which closes the 0.75-tile gap in the middle of both bridges; ground extended to the screen walls; red moss, trees, chains are decoration. Row 17 under the ground bridge is filled.
  {
    map: parseMap("Castle 2", [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "...........##########...........",
      "...........##########...........",
      "................................",
      ".......##..............##.......",
      "................................",
      "................................",
      "........################........",
      "................................",
      "..#####..................#####..",
      "..##........................##..",
      "........A..............B........",
      "################################",
      "################################"
    ]),
    bg: 9027,
    ground: 4897,
    accent: 13828384,
    source: "Stick Fight Castle2",
    skin: "brown"
  },
  // Stick Fight: Snow level (name unknown; Steam store screenshot 1) (Snow).
  // Source image: https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/674940/ss_890d28277bc419dad54157059735513ccc1cfaa7.1920x1080.jpg (Stick Fight Steam screenshot; local copy context/refs/maps/sf/Snow_steam0.jpg)
  // Simplified: The big ice platform on the left is destroyed in the screenshot (debris); it was rebuilt by mirroring the intact right half (the surviving stump at x=210 px supports this). Platforms are 2 tiles thick (original about 1.6). The level has no ground: falling lands on the arena floor.
  {
    map: parseMap("Snow", [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "........A..............B........",
      ".....##########..##########.....",
      ".....##########..##########.....",
      "................................",
      "....###..................###....",
      "....###..................###....",
      "........###..........###........",
      "........###..........###........",
      ".............######.............",
      ".............######.............",
      "................................",
      "................................"
    ]),
    bg: 4910,
    ground: 2914943,
    accent: 16119275,
    source: "Stick Fight Snow level",
    skin: "blue"
  }
];

// src/sim/maps-props.ts
function half(name, rows, props = [], centre = [], rules) {
  if (rows.length !== 18 || rows.some((r) => r.length !== 16)) throw new Error(`maps-props: ${name} must be 18 rows of 16`);
  return { name, rows: mirror(rows), props: [...symProps(props), ...centre], rules };
}
var E2 = "................";
var F = "################";
var DEPOT = half("Depot", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..........ll....",
  "..........######",
  E2,
  E2,
  "...####..o......",
  ".........o......",
  ".A.....o.o......",
  F,
  F,
  F
]);
var SANDBRIDGE = half("Sandbridge", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..........######",
  "....oo..........",
  "....ooo.........",
  "...#####........",
  E2,
  E2,
  "..............OO",
  ".A....llll....OO",
  "#######..#######",
  "#######..#######",
  "#######..#######"
]);
var STACKS = half("Stacks", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..............##",
  "......o.........",
  ".....OO....oo...",
  ".....OO...####..",
  "..OO.......o....",
  ".AOO.......o....",
  F,
  F,
  F
]);
var DYNAMITE = half("Dynamite", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "...........e....",
  "..........######",
  E2,
  "....e...........",
  "...#####........",
  "............o...",
  ".A......e...oe..",
  F,
  F,
  F
]);
var ASSEMBLY = half("Assembly", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  ".............###",
  E2,
  "..........o.....",
  ".........>>>>...",
  E2,
  ".A..........o...",
  "###....<<<<<<<<<",
  "###....#########",
  "###....#########"
]);
var HIGH_FIVE = half("High Five", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..###...........",
  E2,
  E2,
  E2,
  E2,
  E2,
  "...A............",
  F,
  F,
  F
], [
  { t: "platform", c: 5, r: 12.6, w: 4, path: { dx: 6, dy: -4, period: 6 } }
]);
var LASER_HALL = half("Laser Hall", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..........o.....",
  "......##########",
  E2,
  "...o............",
  "##########......",
  E2,
  ".A.....o....o...",
  F,
  F,
  F
], [
  { t: "laser", c: 0, r: 14, dir: "right", period: 4.5, on: 1.1 },
  { t: "laser", c: 0, r: 11, dir: "right", period: 4.5, on: 1.1, offset: 2.25 },
  { t: "laser", c: 11, r: 0, dir: "down", period: 3.5, on: 0.9, path: { dx: 3, dy: 0, period: 7 } }
]);
var PRESS = half("Press", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  ".............###",
  E2,
  E2,
  ".........###....",
  E2,
  ".A..............",
  "########<<<<<<##",
  F,
  F
], [
  { t: "crusher", c: 5, r: 1, w: 3, h: 2, path: { dx: 0, dy: 12, period: 3.2 } }
]);
var HAILSTORM = half("Hailstorm", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "...........#####",
  E2,
  E2,
  "...####.........",
  E2,
  "...A............",
  "..##############",
  "..##############",
  "..##############"
], [], [], { rain: { delay: 3, interval: 1.4, barrel: 0 } });
var FOOTPRINTS = half("Footprints", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  ".............uuu",
  E2,
  ".........uuu....",
  E2,
  ".....uuu........",
  E2,
  "..A.............",
  F,
  F,
  F
]);
var BOOKENDS = half("Bookends", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  ".G..............",
  ".G....A.........",
  ".###############",
  "....####........",
  E2,
  E2,
  E2
], [], [], { fallOut: true });
var POWDER = half("Powder", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "............####",
  E2,
  E2,
  "....#####.......",
  E2,
  ".A..............",
  "##############..",
  "##############..",
  "##############.."
], [], [], { rain: { delay: 3, interval: 1.5, barrel: 0.3 } });
var COLLAPSE = half("Collapse", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "...........#####",
  E2,
  E2,
  "...uuuu.........",
  E2,
  ".A..............",
  "####uuuuuuuuuuuu",
  "####............",
  "####............"
], [
  { t: "platform", c: 2, r: 6, w: 3, path: { dx: 5, dy: 0, period: 6 } }
], [], { rain: { delay: 6, interval: 2.2, barrel: 0.2 } });
var PENDULUM = half("Pendulum", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..........######",
  E2,
  E2,
  "....####........",
  E2,
  ".A..............",
  F,
  F,
  F
], [], [
  { t: "ball", c: 15.5, r: 1, len: 6.6, amp: 1, period: 3.2 }
]);
var SAWMILL = half("Sawmill", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "............####",
  E2,
  E2,
  ".....#####......",
  E2,
  ".A..............",
  "##############..",
  "##############..",
  "##############.."
], [
  { t: "saw", c: 4, r: 14.7, path: { dx: 7, dy: 0, period: 5 } },
  { t: "saw", c: 9, r: 6.5, orbit: { rad: 2, period: 4 } }
]);
var DRAWBRIDGE = half("Drawbridge", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..####..........",
  E2,
  ".A..............",
  "#######uuuuuuuuu",
  "#######.........",
  "#######.........",
  "#######.........",
  "#######.........",
  "#######........."
], [
  { t: "ball", c: 11, r: 2, len: 7.6, amp: 0.75, period: 2.8 }
]);
var GAUNTLET = half("Gauntlet", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  ".........###....",
  E2,
  E2,
  "............####",
  E2,
  "...A............",
  F,
  F,
  F
], [
  { t: "crusher", c: 0, r: 10, w: 2, h: 5, path: { dx: 6, dy: 0, period: 7 } }
], [
  { t: "ball", c: 15.5, r: 2, len: 7.6, amp: 0.9, period: 3 }
]);
var TWIN_ROTORS = half("Twin Rotors", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "...o............",
  "...=====........",
  ".............===",
  E2,
  E2,
  "..#####.........",
  E2,
  E2,
  "...A.o..........",
  "..#####>>>>>>###",
  // not in sources: chosen (side steps, overhead route and inward belt)
  "..##############",
  E2
], [
  { t: "bar", c: 10, r: 10.75, len: 7, speed: Math.PI / 2, angle: Math.PI / 2 }
  // not in sources: chosen (constant 90°/s; starts vertical)
]);
var CHAIN_SWEEP = half("Chain Sweep", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "..A.............",
  F,
  F,
  F
], [
  { t: "slab", c: 9, r: 4.5, len: 9.5, amp: 0.5, period: 5, phase: 0.75 }
  // not in sources: chosen (starts raised and outward)
]);
var GLASS_BRIDGE = half("Glass Bridge", [
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  E2,
  "......A.........",
  "############GGG#",
  "############...#",
  "############....",
  "##########......",
  "##########......",
  "##########......"
]);

// src/sim/maps-fields.ts
function fresh(name, half2) {
  return { name, rows: mirror(half2) };
}
var LOOPBACK = fresh("Loopback", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  ".....####.......",
  "................",
  "................",
  "#####.......####",
  "................",
  "................",
  ".......###......",
  ".......###......",
  ".A.....###......",
  "#############nnn",
  "#############...",
  "#############..."
]);
{
  const side = vgate(1, 6, 3, 0.2);
  setFields("Loopback", {
    gates: [
      { a: side, b: mirrorGate(side) },
      // Pit gate at y = 640: a falling fighter crosses it before its feet reach the bottom edge (y 720).
      // Sky gate at y = 80: below the HUD chip; a fighter that comes out falls onto the centre deck.
      { a: hgate(13, 16, 6), b: hgate(13, 2, 6) }
    ]
  });
}
var CROSSFIRE = fresh("Crossfire", [
  "................",
  "................",
  "................",
  "................",
  "...............#",
  "............##.#",
  "...............#",
  "...............#",
  "...........#####",
  "......###......#",
  "...............#",
  "...............#",
  "..####.........#",
  "...............#",
  ".A.............#",
  "################",
  "################",
  "################"
]);
{
  const low = vgate(14, 12, 3);
  const high = vgate(14, 5, 3);
  setFields("Crossfire", {
    gates: [
      { a: low, b: mirrorGate(high) },
      { a: mirrorGate(low), b: high }
    ]
  });
}
var SINGULARITY = fresh("Singularity", [
  "................",
  "................",
  "................",
  "................",
  ".........####...",
  "................",
  "................",
  "..###...........",
  "................",
  "................",
  "................",
  ".........####...",
  "................",
  "................",
  ".A..............",
  "#######.......##",
  "#######.......##",
  "#######........."
]);
setFields("Singularity", { wells: [well(16, 7.5)] });
var BINARY = fresh("Binary", [
  "................",
  "................",
  "................",
  "................",
  "...####.........",
  "................",
  "................",
  "................",
  ".............###",
  "................",
  "..######........",
  "................",
  "................",
  "................",
  ".A..............",
  "#######.........",
  "#######.........",
  "#######........."
]);
setFields("Binary", {
  wells: [
    well(16, 8, { r: 240, period: 10, phase: -Math.PI / 2 }),
    // starts at the top
    well(16, 8, { r: 240, period: 10, phase: Math.PI / 2 })
    // starts at the bottom
  ]
});
var WORMHOLE = fresh("Wormhole", [
  "................",
  "................",
  "................",
  "................",
  "................",
  ".............###",
  "................",
  "................",
  "....###.........",
  "................",
  "................",
  "..........###...",
  "................",
  "................",
  ".A..............",
  "#####...........",
  "#####...........",
  "#####..........."
]);
setFields("Wormhole", { gates: [{ a: hgate(5, 16, 22), b: hgate(5, 2, 22), oneWay: true }] });
var HAYSTACKS = fresh("Haystacks", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "...........oo...",
  "..........######",
  "................",
  "..o.............",
  "..#####.........",
  "............o..O",
  ".A.........oo..O",
  "################",
  "################",
  "################"
]);
var MUSHROOM_HILL = fresh("Mushroom Hill", [
  "................",
  "................",
  "................",
  "................",
  ".....####.......",
  "................",
  "................",
  "..............##",
  "................",
  "................",
  "..........###...",
  "................",
  "..####..........",
  "................",
  ".A..............",
  "#########^......",
  "##########......",
  "##########......"
]);
var WHITEOUT = fresh("Whiteout", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "...........#####",
  "................",
  "................",
  "..#####.........",
  "................",
  "................",
  "..........##....",
  "..........##....",
  ".A........##....",
  "#######...######",
  "#######...######",
  "#######...######"
]);
setFields("Whiteout", { wind: WIND });
var DRIFT = fresh("Drift", [
  "................",
  "................",
  "................",
  "................",
  "..............##",
  "................",
  "................",
  "..........###...",
  "................",
  "................",
  "...###..........",
  "................",
  "................",
  "........###.....",
  ".A..............",
  "####...........#",
  "####...........#",
  "................"
]);
setFields("Drift", { wind: WIND });
var SINKHOLE = fresh("Sinkhole", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "...======.......",
  "................",
  "................",
  "..........======",
  "................",
  "...====.........",
  "................",
  "................",
  ".A......##......",
  "############....",
  "############....",
  "############...."
]);
{
  const hole = hgate(12, 16, 4);
  const sky = hgate(23, 1, 4);
  setFields("Sinkhole", {
    gates: [
      { a: hole, b: sky },
      { a: mirrorGate(hole), b: mirrorGate(sky) }
    ]
  });
}

// src/sim/worlds.ts
var SOLIDISH = /* @__PURE__ */ new Set(["#", "i", "c", "r", "n", "^"]);
function softThin(rows) {
  const at = (c, r) => r >= 0 && r < rows.length ? rows[r][c] : ".";
  return rows.map(
    (row, r) => [...row].map((ch, c) => ch === "#" && !SOLIDISH.has(at(c, r - 1)) && !SOLIDISH.has(at(c, r + 1)) && r < rows.length - 1 ? "=" : ch).join("")
  );
}
function iceTops(rows) {
  return rows.map((row, r) => [...row].map((ch, c) => ch === "#" && (r === 0 || !SOLIDISH.has(rows[r - 1][c])) ? "i" : ch).join(""));
}
var byName = /* @__PURE__ */ new Map();
for (const e of KENNEY_MAPS) byName.set(e.map.name, e.map);
for (const e of ROUNDS_MAPS) byName.set(e.map.name, e.map);
function base(name) {
  const m = byName.get(name);
  if (!m) throw new Error(`worlds: no map ${name}`);
  return m;
}
function reuse(name, fn = (r) => r) {
  return { name, rows: fn(base(name).rows) };
}
function fresh2(name, half2) {
  return { name, rows: mirror(half2) };
}
var TRAPDOOR_DERBY = fresh2("Trapdoor Derby", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "............p...",
  "...........#####",
  "....p...........",
  "..####......v...",
  "...v........v...",
  "...A............",
  "#######====#####",
  "####............",
  "####............",
  "################",
  "################",
  "################"
]);
var LIANAS = fresh2("Lianas", [
  "................",
  "................",
  "................",
  "................",
  "......p.........",
  "...=====........",
  "....v...........",
  "....v.....======",
  "................",
  "........##......",
  "..====..##......",
  "........##......",
  "........##==....",
  "................",
  ".A..p...........",
  "######.....=====",
  "######..........",
  "######.........."
]);
var QUARRY = fresh2("Quarry", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  ".............###",
  "................",
  "................",
  "........####....",
  "................",
  "................",
  "..####......c...",
  "............c...",
  ".A..........c...",
  "#####...########",
  "#####...########",
  "#####...########"
]);
var PISTONS = fresh2("Pistons", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "......####......",
  "................",
  "................",
  "..rrr.....nnnnnn",
  "................",
  "................",
  ".....nnn........",
  "................",
  ".A..............",
  "########rrrr^###",
  "########....####",
  "########....####"
]);
var RELAY = fresh2("Relay", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "............####",
  "................",
  "................",
  "..####..........",
  "................",
  "..........n.....",
  "..........n.....",
  ".......r..n.....",
  ".A.....r..n.....",
  "#####^##########",
  "################",
  "################"
]);
var CALDERA = fresh2("Caldera", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  ".........#######",
  "................",
  "................",
  "...#####........",
  "................",
  "................",
  ".........###....",
  "................",
  ".A..............",
  "######...xx#####",
  "######..########",
  "################"
]);
var FORGE = fresh2("Forge", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "............####",
  "................",
  "................",
  ".###.....###....",
  ".###............",
  "................",
  "......###.......",
  "................",
  ".A..............",
  "#####xx.........",
  "#######.........",
  "#######........."
]);
var STATION = fresh2("Station", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "...........#####",
  "................",
  "................",
  "................",
  "...#####........",
  "................",
  "................",
  "................",
  "...........##...",
  ".A..............",
  "#######.........",
  "#######.........",
  "#######........."
]);
var RIMFALL = { ...fresh2("Rimfall", [
  "................",
  "................",
  "................",
  "................",
  ".......###......",
  "................",
  "...####.........",
  "................",
  "........####....",
  "................",
  "................",
  "........########",
  "..A.............",
  "..######........",
  "................",
  "................",
  "................",
  "................"
]), rules: { fallOut: true } };
var SKYCUT = { ...fresh2("Skycut", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "..........###...",
  "................",
  "...####.........",
  "................",
  "........########",
  "................",
  "..A.............",
  "..######........",
  "................",
  "................",
  "................",
  "................",
  "................"
]), rules: { fallOut: true } };
var TURNSTILE = fresh2("Turnstile", [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "...............#",
  "...............n",
  "...###.........n",
  "..........rrrrr#",
  "...............n",
  "......###......n",
  "................",
  "...A............",
  "################",
  "################",
  "################"
]);
var WORLD_DATA = [
  {
    id: "grass",
    name: "GRASSLANDS",
    tier: 1,
    theme: "grass",
    line: "Jump, climb walls, shoot. Screen edges hurt.",
    rules: {},
    // research/17: one plain map of each kind (Valley, Bridge, Woods 2, Towers ~ Meadow; Castle ~ Church), plus loose
    // hay bales (Haystacks) and spring mushrooms (Mushroom Hill).
    maps: [reuse("Meadow"), reuse("Church"), HAYSTACKS, MUSHROOM_HILL]
  },
  {
    id: "jungle",
    name: "TWILIGHT JUNGLE",
    tier: 2,
    theme: "jungle",
    line: "Wooden ledges: jump up through them, press Down to drop.",
    rules: {},
    // research/17: Fortress, Treehouse ~ Canopy / Lianas (removed); Sinkhole adds a gate wrap through the canopy.
    maps: [reuse("Canopy", softThin), TRAPDOOR_DERBY, LIANAS, SINKHOLE]
  },
  {
    id: "frost",
    name: "FROST",
    tier: 2,
    theme: "frost",
    line: "Ice: you slide. Wind gusts push you around.",
    rules: {},
    // research/17: Isles, Glacier ~ Snow (floes), Pillars plain (removed); Whiteout and Drift have wind gusts.
    maps: [...["Hollow", "Snow", "Crystals"].map((n) => reuse(n, iceTops)), { name: WHITEOUT.name, rows: iceTops(WHITEOUT.rows) }, { name: DRIFT.name, rows: iceTops(DRIFT.rows) }]
  },
  {
    // Was CANYON (static crates). research/16: crates are now loose bodies.
    id: "canyon",
    name: "DESERT DEPOT",
    tier: 2,
    theme: "canyon",
    line: "Crates move: walk to push, punch to launch. Fast crates hurt.",
    rules: {},
    maps: [DEPOT, SANDBRIDGE, STACKS, DYNAMITE, QUARRY]
  },
  {
    id: "factory",
    name: "FACTORY",
    tier: 3,
    theme: "factory",
    line: "Conveyors carry you. Lasers blink red, then fire.",
    rules: {},
    maps: [ASSEMBLY, HIGH_FIVE, LASER_HALL, PRESS, TWIN_ROTORS]
  },
  {
    id: "skyfall",
    name: "SKYFALL",
    tier: 3,
    theme: "sky",
    line: "Crates fall from the sky. Shaking blocks drop.",
    rules: {},
    maps: [HAILSTORM, FOOTPRINTS, POWDER, COLLAPSE, BOOKENDS, RIMFALL, SKYCUT]
  },
  {
    id: "castle",
    name: "CASTLE KEEP",
    tier: 4,
    theme: "castle",
    line: "Spike balls swing, saws cut, walls crush.",
    rules: {},
    maps: [PENDULUM, SAWMILL, DRAWBRIDGE, GAUNTLET, CHAIN_SWEEP]
  },
  {
    id: "switch",
    name: "SWITCHWORKS",
    tier: 3,
    theme: "steel",
    line: "Red and green blocks swap every 4 s. Gates link far walls.",
    rules: { phasePeriod: 4 },
    // not in sources: chosen
    // research/17: Circuit ~ Pistons (removed); Loopback and Crossfire have teleporter gates.
    maps: [TURNSTILE, PISTONS, RELAY, LOOPBACK, CROSSFIRE]
  },
  {
    id: "volcano",
    name: "VOLCANO",
    tier: 4,
    theme: "lava",
    line: "The lava rises. Get high. Spikes hurt.",
    rules: { lava: { delay: 8, speed: 16, topRow: 11 } },
    // not in sources: chosen (lava stops ~20 s into a fight)
    maps: [reuse("Pit"), reuse("Castle 2"), CALDERA, FORGE]
  },
  {
    id: "orbit",
    name: "ORBIT",
    tier: 4,
    theme: "space",
    line: "Low gravity. Black holes pull you and bend bullets.",
    rules: { gravity: 0.5 },
    // not in sources: chosen (Bopl Battle space maps have low gravity)
    // research/17: Moons, Satellites ~ Station (removed); black holes and a vertical wrap.
    maps: [reuse("Balance"), STATION, SINGULARITY, BINARY, WORMHOLE]
  }
];
var WORLDS = WORLD_DATA.map((w) => ({
  id: w.id,
  name: w.name,
  tier: w.tier,
  theme: w.theme,
  line: w.line,
  rules: w.rules,
  maps: w.maps.map((l) => parseMap(l.name, l.rows, { ...w.rules, ...l.rules }, l.props))
}));
function nextWorld(current, visited, rnd, pool = WORLDS) {
  const open = pool.filter((w) => !visited.has(w.id));
  let cand;
  const up = open.filter((w) => w.tier > (current?.tier ?? 0));
  if (up.length) {
    const tier = Math.min(...up.map((w) => w.tier));
    cand = up.filter((w) => w.tier === tier);
  } else if (open.length) {
    const tier = Math.min(...open.map((w) => w.tier));
    cand = open.filter((w) => w.tier === tier);
  } else {
    cand = pool.filter((w) => w.id !== current?.id);
    if (!cand.length) cand = pool;
  }
  return cand[Math.floor(rnd() * cand.length) % cand.length];
}
function subSeed(seed, stream, n) {
  let h = seed ^ Math.imul(stream, 2654435761) ^ Math.imul(n + 1, 2246822507) | 0;
  h = Math.imul(h ^ h >>> 16, 2146121005);
  h = Math.imul(h ^ h >>> 15, 2221713035);
  return (h ^ h >>> 16) >>> 0;
}
function practiceBotSeed(seed, battle, seat) {
  return subSeed(seed, 21 + seat, battle);
}
function pickMap(world, last, rnd) {
  if (!last || !world.maps.some((m) => m.name === last.name)) {
    rnd();
    return world.maps[0];
  }
  const pool = world.maps.length > 1 ? world.maps.filter((m) => m.name !== last?.name) : world.maps;
  return pool[Math.floor(rnd() * pool.length) % pool.length];
}

// src/net/pvp.ts
var BattleTrack = class {
  constructor(seed, pool = WORLDS) {
    this.seed = seed;
    this.pool = pool;
    this.cur = this.enter(nextWorld(null, this.visited, rng(subSeed(seed, 1, 0)), pool));
  }
  seed;
  pool;
  cur;
  map = null;
  worldN = 0;
  newWorld = true;
  visited = /* @__PURE__ */ new Set();
  enter(w) {
    this.visited.add(w.id);
    this.worldN++;
    this.newWorld = true;
    this.cur = w;
    return w;
  }
  /** Map and sim seed of battle `n` (global battle number of the match, 1-based). */
  battle(n) {
    const map = pickMap(this.cur, this.newWorld ? null : this.map, rng(subSeed(this.seed, 2, n)));
    const out = { world: this.cur, map, seed: subSeed(this.seed, 3, n), newWorld: this.newWorld, worldN: this.worldN };
    this.map = map;
    this.newWorld = false;
    return out;
  }
  nextRound() {
    this.enter(nextWorld(this.cur, this.visited, rng(subSeed(this.seed, 1, this.worldN)), this.pool));
  }
};
var PublicLedger = class {
  constructor(publicCards) {
    this.publicCards = publicCards;
  }
  publicCards;
  async deal(pools) {
    if (!this.publicCards) return;
    const opaque = (slots) => slots.map(() => 0);
    return {
      version: pools.version,
      seed: pools.seed,
      ...this.publicCards,
      vulnerability: opaque(pools.vulnerability),
      vulnerability2: opaque(pools.vulnerability2),
      mission: { shown: opaque(pools.mission.shown) },
      mission2: opaque(pools.mission2),
      intrigue: opaque(pools.intrigue)
    };
  }
  async lock() {
    throw new Error("the server never locks a pick");
  }
  async lockBot() {
    throw new Error("no bot seats in PvP");
  }
  async resolve(kind) {
    return { kind };
  }
  async secretsOf() {
    throw new Error("the server never reads secrets");
  }
  async reportFight(_round, _records) {
  }
  async hintsOf() {
    throw new Error("the server never reads hints");
  }
  async settle(_i) {
    throw new Error("the server never settles: the ledger does");
  }
};

// src/sim/fight-runner.ts
function makeBattleWorld(map, stats, seed, battleNumber) {
  const left = map.spawns[0].x <= map.spawns[1].x ? 0 : 1;
  const firstSpawn = battleNumber % 2 === 1 ? left : 1 - left;
  const w = makeWorld(map, stats, seed, firstSpawn);
  w.players[0].aim = battleNumber % 2 === 1 ? 0 : Math.PI;
  w.players[1].aim = battleNumber % 2 === 1 ? Math.PI : 0;
  return w;
}
function battlePoints(w) {
  const [a, b] = w.players;
  const points = [0, 0];
  if (a.alive && !b.alive) points[0] = 1;
  else if (b.alive && !a.alive) points[1] = 1;
  else if (!a.alive && !b.alive) points[0] = points[1] = 1;
  else if (a.hp !== b.hp) points[a.hp > b.hp ? 0 : 1] = 1;
  return points;
}

// src/net/report.ts
var MAX_KILLS2 = KILL_WIRE.maxKills;
function killWords(w) {
  return w.kills.map((r) => packRecord(r));
}

// src/sim/pools.ts
var POOL_VERSION = 5;
function seededRng(seed, domain) {
  let h = seed ^ Math.imul(domain + 1, 2654435761) | 0;
  h = Math.imul(h ^ h >>> 16, 2146121005);
  h = Math.imul(h ^ h >>> 15, 2221713035);
  let a = (h ^ h >>> 16) >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function shuffled(n, rng2) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng2() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
var DOMAIN = { vulnerability: 1, mission: 2, upgrade: 3, curse: 4, intrigue: 5 };
function dealPools(seed) {
  const size = (c) => dealTable(c).length;
  const vul = shuffled(size("vulnerability"), seededRng(seed, DOMAIN.vulnerability));
  const mis = shuffled(size("mission"), seededRng(seed, DOMAIN.mission));
  const upg = shuffled(size("upgrade"), seededRng(seed, DOMAIN.upgrade));
  const cur = shuffled(size("curse"), seededRng(seed, DOMAIN.curse));
  const int = shuffled(size("intrigue"), seededRng(seed, DOMAIN.intrigue));
  const shownUpg = DRAFT.upgrade.shown;
  return {
    version: POOL_VERSION,
    seed,
    vulnerability: vul.slice(0, DRAFT.vulnerability.shown),
    vulnerability2: vul.slice(DRAFT.vulnerability.shown, 2 * DRAFT.vulnerability.shown),
    mission: { shown: mis.slice(0, DRAFT.mission.shown) },
    mission2: mis.slice(DRAFT.mission.shown, 2 * DRAFT.mission.shown),
    upgrade: DRAFT.upgrade.rounds.map((_, i) => upg.slice(i * shownUpg, (i + 1) * shownUpg)),
    curse: cur.slice(0, DRAFT.curse.shown),
    intrigue: int.slice(0, DRAFT.intrigue.shown)
  };
}

// src/sim/practice-cards.ts
var OFFLINE_VERSION = -1;
var extras = [];
function add(category, id, name, text, ...anyOf) {
  const dealIndex = dealTable(category).length + extras.filter((row) => row.category === category).length;
  extras.push({ id, name, category, text, visibility: "secret", dealIndex, ...anyOf.length ? { pattern: { anyOf } } : {} });
}
add("mission", "mis_bouncer", "Bouncer", "Score a KO with a long shot, ricochet or hazard.", "LONG", "REBOUND", "WORLD");
add("mission", "mis_extremes", "Extremes", "Score a KO up close or with a long shot.", "CLOSE", "LONG");
add("mission", "mis_reversal", "Reversal", "Score a hazard KO or a KO within 3s of your block.", "WORLD", "BLOCK");
add("mission", "mis_clean_cut", "Clean Cut", "Score a KO by ricochet or while missing \u226435 HP.", "REBOUND", "FLAWLESS");
add("vulnerability", "vul_wrong_foot", "Wrong Foot", "You get KO\u2019d up close or by a ricochet.", "CLOSE", "REBOUND");
add("vulnerability", "vul_crossfire", "Crossfire", "You get KO\u2019d by a long shot or melee.", "LONG", "MELEE");
add("vulnerability", "vul_ledge", "Exposed", "A hazard or a rival missing \u226435 HP KOs you.", "WORLD", "FLAWLESS");
add("vulnerability", "vul_counter", "Backflip", "They KO you from midair or with a ricochet.", "KILLER_AIR", "REBOUND");
add("intrigue", "int_double_match", "Double Match", "One final-round KO fits your mission and their weakness.");
add("intrigue", "int_shutout", "Shutout", "In the final round, score a KO and allow none.");
var DISPLAY_CARDS = { ...CARD_BY_ID, ...Object.fromEntries(extras.map((c) => [c.id, c])) };
var tables = /* @__PURE__ */ new Map();
function tableFor(p, cat) {
  if (p.version !== OFFLINE_VERSION) return dealTable(cat);
  if (!tables.has(cat)) tables.set(cat, [...dealTable(cat), ...extras.filter((c) => c.category === cat)]);
  return tables.get(cat);
}
var universal = 1 << FACT_BIT.KILLER_AIR | 1 << FACT_BIT.VICTIM_AIR | 1 << FACT_BIT.BLOCK | 1 << FACT_BIT.FLAWLESS;
var directCounter = 1 << FACT_BIT.CLOSE | 1 << FACT_BIT.FLAWLESS;

// src/sim/upgrades.ts
var num = (v) => {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v);
  throw new Error(`card param is not a number: ${String(v)}`);
};
var add2 = (k) => (s, v) => {
  s[k] += num(v);
};
var mul = (k) => (s, v) => {
  s[k] *= num(v);
};
var max = (k) => (s, v) => {
  s[k] = Math.max(s[k], num(v));
};
var flag = (k) => (s, v) => {
  s[k] = s[k] || v === true;
};
var RULES = {
  airJumps: add2("airJumps"),
  bounces: add2("bounces"),
  ammo: add2("ammo"),
  ammoMul: mul("ammoMul"),
  ammoMin: max("ammoMin"),
  shots: add2("extraShots"),
  spreadDeg: add2("spreadDeg"),
  leech: add2("leech"),
  revive: add2("revive"),
  explodeDmg: add2("explodeDmg"),
  growRate: add2("growRate"),
  burnDps: add2("burnDps"),
  damageMul: mul("damageMul"),
  bulletSpeedMul: mul("bulletSpeedMul"),
  bulletGravityMul: mul("bulletGravityMul"),
  knockMul: mul("knockMul"),
  speedMul: mul("speedMul"),
  reloadMul: mul("reloadMul"),
  blockCdMul: mul("blockCdMul"),
  reflectDmgMul: mul("reflectDmgMul"),
  meleeDmgMul: mul("meleeDmgMul"),
  recoilMul: mul("recoilMul"),
  knockTakenMul: mul("knockTakenMul"),
  bulletScale: mul("bulletScale"),
  slowMul: mul("slowMul"),
  bodyScale: mul("bodyScale"),
  blockSlowMul: mul("blockSlowMul"),
  shockR: max("shockR"),
  shockPushX: max("shockPushX"),
  shockPushY: max("shockPushY"),
  teleport: max("teleport"),
  explodeR: max("explodeR"),
  homing: max("homing"),
  burnTime: max("burnTime"),
  slowTime: max("slowTime"),
  growCap: max("growCap"),
  reviveHp: max("reviveHp"),
  reviveInvuln: max("reviveInvuln"),
  decoyTime: max("decoyTime"),
  blockInvuln: max("blockInvuln"),
  blockSlowTime: max("blockSlowTime"),
  onBlockRefill: flag("onBlockRefill"),
  drill: flag("drill"),
  hpMul: (s, v) => {
    s.maxHp = Math.round(s.maxHp * num(v));
  },
  maxHpMul: (s, v) => {
    s.maxHp = Math.round(s.maxHp * num(v));
  },
  // A jump 25% lower needs sqrt(0.75) of the launch speed (height ~ speed squared).
  jumpHeightMul: (s, v) => {
    s.jumpMul *= Math.sqrt(num(v));
  }
};
function applyCard(s, id) {
  const c = CARD_BY_ID[id];
  if (!c || c.category !== "upgrade" && c.category !== "curse") throw new Error(`not an upgrade or curse: ${id}`);
  for (const [k, v] of Object.entries(c.params ?? {})) {
    const rule = RULES[k];
    if (!rule) throw new Error(`card ${id}: no rule for param ${k}`);
    rule(s, v);
  }
}
function buildStats(ids) {
  const s = baseStats();
  for (const id of ids) applyCard(s, id);
  return s;
}

// src/sim/builds.ts
var STARTERS = ["fists", "sword", "pistol", "sniper"];
var FOCUS = { fists: "Rush", sword: "Impact", pistol: "Tempo", sniper: "Aim" };
var POWER = {
  upg_double_jump: { family: "Rush", badge: "+1 air jump", rule: "Jump again before you land.", add: { airJumps: 1 } },
  upg_sprinter: { family: "Rush", badge: "+18% speed", rule: "Run faster on the ground and in the air.", mul: { speedMul: 1.18 } },
  upg_blink: { family: "Rush", badge: "Up to 5 tiles", rule: "Block to blink forward. Walls stop you.", add: { teleport: 200 } },
  upg_leech: { family: "Rush", badge: "15% healing", rule: "Heal for a share of your hit damage.", add: { leech: 0.15 } },
  upg_haymaker: { family: "Impact", badge: "+24% melee", rule: "Hit harder up close. Shots deal 8% more.", mul: { damageMul: 1.08, meleeDmgMul: 1.24 / 1.08 } },
  upg_knockout: { family: "Impact", badge: "+55% push", rule: "Your hits launch rivals farther. Take 15% less push.", mul: { knockMul: 1.55, knockTakenMul: 0.85 } },
  upg_shockwave: { family: "Impact", badge: "5 tiles", rule: "Block to push nearby rivals away.", add: { shockR: 200, shockPushX: 625, shockPushY: 335 } },
  upg_big_shot: { family: "Impact", badge: "+12% damage", rule: "All hits hurt more. Bullets are 40% wider.", mul: { damageMul: 1.12, bulletScale: 1.4 } },
  upg_boom: { family: "Impact", badge: "+14% melee", rule: "Bullets burst on impact for up to 6 damage.", add: { explodeDmg: 6, explodeR: 66 }, mul: { meleeDmgMul: 1.14 } },
  upg_overcharge: { family: "Tempo", badge: "1.5s decoy", rule: "Block to refill ammo and leave a one-hit decoy.", refill: true, add: { decoyTime: 1.5 } },
  upg_big_mag: { family: "Tempo", badge: "+2 ammo", rule: "Carry extra rounds and gain 5 max HP.", add: { ammo: 2, maxHp: 5 } },
  upg_quick_reload: { family: "Tempo", badge: "\u221235% reload", rule: "Reload sooner. Block cooldown drops by 20%.", mul: { reloadMul: 0.65, blockCdMul: 0.8 } },
  upg_buckshot: { family: "Tempo", badge: "+2 shots", rule: "Fire a fan at 55% damage per shot. Melee +12%.", add: { extraShots: 2, spreadDeg: 28 }, mul: { damageMul: 0.55, meleeDmgMul: 1.12 / 0.55 } },
  upg_ricochet: { family: "Aim", badge: "+2 bounces", rule: "Shots bounce off walls. Move 8% faster.", add: { bounces: 2 }, mul: { speedMul: 1.08 } },
  upg_homing: { family: "Aim", badge: "+12% melee reach", rule: "Shots curve toward your rival.", add: { homing: 1.25 }, mul: { meleeReachMul: 1.12 } },
  upg_railgun: { family: "Aim", badge: "+45% shot speed", rule: "Shots fly straight. Melee hits deal 15% more.", mul: { bulletSpeedMul: 1.45, bulletGravityMul: 0, meleeDmgMul: 1.15 } },
  upg_freeze: { family: "Aim", badge: "\u221225% speed", rule: "Bullet hits slow rivals for 1s. Gain 8 max HP.", add: { maxHp: 8, slowTime: 1 }, mul: { slowMul: 0.75 } },
  upg_burn: { family: "Aim", badge: "4 burn / s", rule: "Bullets burn for 2s. Gain 10% melee damage.", add: { burnDps: 4, burnTime: 2 }, mul: { meleeDmgMul: 1.1 } },
  upg_huge: { family: "Tank", badge: "+14 max HP", rule: "Take 20% less push. Move 5% slower.", add: { maxHp: 14 }, mul: { knockTakenMul: 0.8, speedMul: 0.95 } },
  upg_quick_shield: { family: "Tank", badge: "\u221230% block wait", rule: "Block more often and ignore damage for 0.3s.", mul: { blockCdMul: 0.7 }, add: { blockInvuln: 0.3 } },
  upg_mirror: { family: "Tank", badge: "\xD72 reflection", rule: "Gain 5 max HP. Block to return shots.", mul: { reflectDmgMul: 2 }, add: { maxHp: 5 } },
  upg_phoenix: { family: "Tank", badge: "+1 life", rule: "Lose 30 max HP. Revive once at 25% HP.", add: { maxHp: -30, revive: 1, reviveHp: 0.25, reviveInvuln: 0.15 } }
};
var DEBUFF = {
  cur_glass_bones: { badge: "\u221212 max HP", rule: "Your rival starts each fight with less health.", add: { maxHp: -12 } },
  cur_lead_boots: { badge: "\u221216% height", rule: "Your rival jumps lower and loses 4 max HP.", mul: { jumpMul: Math.sqrt(0.84) }, add: { maxHp: -4 } },
  cur_slow_hands: { badge: "+30% reload time", rule: "Your rival waits 12% longer between blocks.", mul: { reloadMul: 1.3, blockCdMul: 1.12 } },
  cur_kickback: { badge: "+30% recoil", rule: "Rival shots kick harder. Your hits push 20% farther.", mul: { recoilMul: 1.3, knockTakenMul: 1.2 } },
  cur_small_mag: { badge: "\u221225% ammo", rule: "Rival magazines shrink. They lose 6 max HP.", mul: { ammoMul: 0.75 }, add: { maxHp: -6 } },
  cur_rusty_shield: { badge: "+30% block wait", rule: "Your rival waits longer between blocks.", mul: { blockCdMul: 1.3 } },
  cur_sluggish: { badge: "\u221212% speed", rule: "Your rival moves slower.", mul: { speedMul: 0.88 } },
  cur_featherweight: { badge: "+45% push", rule: "Your hits launch your rival farther.", mul: { knockTakenMul: 1.45 } }
};
function practiceStats(kit, ids) {
  const stats = baseStats();
  stats.starter = kit;
  stats.meleeReachMul = 1;
  for (const id of ids) {
    const e = POWER[id] ?? DEBUFF[id];
    if (!e) throw new Error("Unsupported practice combat card: " + id);
    for (const key of Object.keys(e.mul ?? {})) stats[key] = (stats[key] ?? 1) * e.mul[key];
    for (const key of Object.keys(e.add ?? {})) stats[key] = (stats[key] ?? 0) + e.add[key];
    if (e.refill) stats.onBlockRefill = true;
  }
  stats.maxHp = Math.round(stats.maxHp);
  return stats;
}
var families = ["Tank", "Rush", "Impact", "Tempo", "Aim"];
var byRole = new Map(families.map((f) => [f, Object.keys(POWER).filter((id) => POWER[id].family === f)]));
function botStarter(seed) {
  return STARTERS[Math.floor(seededRng(seed, 86)() * STARTERS.length)];
}
function offerPowers(seed, kit, previous) {
  const second = previous !== void 0;
  const random = seededRng(seed, second ? 88 : 87);
  const used = second ? offerPowers(seed, kit) : [];
  const roles = /* @__PURE__ */ new Set([FOCUS[kit], "Tank"]);
  if (previous) roles.add(POWER[previous].family);
  for (const i of shuffled(families.length, random)) {
    if (roles.size === 4) break;
    roles.add(families[i]);
  }
  const hand = [...roles].map((f) => {
    const pool = byRole.get(f).filter((id) => !used.includes(id));
    return pool[Math.floor(random() * pool.length)];
  });
  return shuffled(hand.length, random).map((i) => hand[i]);
}

// src/sim/match.ts
var SCHEDULE = (() => {
  const s = [];
  const put = (round, c) => {
    s[round - 1] = c;
  };
  put(DRAFT.vulnerability.round, "vulnerability");
  put(DRAFT.mission.round, "mission");
  for (const r of DRAFT.upgrade.rounds) put(r, "upgrade");
  put(DRAFT.curse.round, "curse");
  put(DRAFT.intrigue.round, "intrigue");
  return s;
})();
var ROUNDS2 = SCORING.rounds;
var BATTLES_TO_WIN_ROUND = 2;
var Match = class _Match {
  seed;
  /** Public pools: the local shuffle of `seed`, or the pools a chain ledger dealt from its on-chain seeds (IC-1). */
  pools;
  events = [];
  /** 1-based round of the draft or fight in progress; ROUNDS + 1 after the last fight. */
  round = 1;
  phase = "draft";
  wins = [0, 0];
  roundWinners = [];
  /** Public cards each seat holds (Upgrades by draft order, then the Curse). */
  upgrades = [[], []];
  curse = [null, null];
  /** Every kill record of the match, in order, with its round (public). */
  killLog = [];
  outcome = null;
  battlePts = [0, 0];
  firstScorer = null;
  roundRecords = [];
  battlesPlayed = 0;
  get nextBattleNumber() {
    return this.battlesPlayed + 1;
  }
  botRng;
  view;
  remote;
  ledger;
  bots;
  constructor(o) {
    this.seed = o.seed;
    this.ledger = o.ledger;
    this.bots = o.bots;
    this.view = new Set(o.viewSeats ?? []);
    this.remote = new Set(o.remote ?? []);
    this.pools = dealPools(o.seed);
    this.botRng = [seededRng(o.seed, 40), seededRng(o.seed, 41)];
  }
  static async create(o) {
    const m = new _Match(o);
    const dealt = await o.ledger.deal(m.pools);
    if (dealt) m.pools = dealt;
    m.openDraft();
    return m;
  }
  kits = null;
  get starters() {
    return this.kits;
  }
  /** A public pre-match choice for local practice only. Never part of the secret slot sequence. */
  chooseStarter(id) {
    if (this.pools.version !== OFFLINE_VERSION || this.kits || this.round !== 1 || this.phase !== "draft" || !STARTERS.includes(id)) {
      throw new Error("Invalid starter selection");
    }
    this.kits = [id, botStarter(this.seed)];
  }
  firstPickDone = false;
  get doubleDraft() {
    return this.round === 4 || this.round === 5;
  }
  get category() {
    if (!this.firstPickDone && this.doubleDraft) return this.round === 4 ? "vulnerability" : "mission";
    return SCHEDULE[this.round - 1];
  }
  /** Public ids of the cards shown in the current draft. */
  shown() {
    return this.shownRows().map((c) => c.id);
  }
  shownRows() {
    const cat = this.category;
    if (cat === "upgrade" && this.kits) {
      const previous = this.round === 5 ? this.upgrades[0][0] ?? null : void 0;
      return offerPowers(this.seed, this.kits[0], previous).map((id) => CARD_BY_ID[id]);
    }
    const t = tableFor(this.pools, cat);
    const idx = cat === "vulnerability" && this.round === 4 ? this.pools.vulnerability2 : cat === "mission" ? this.round === 5 ? this.pools.mission2 : this.pools.mission.shown : cat === "upgrade" ? this.pools.upgrade[DRAFT.upgrade.rounds.indexOf(this.round)] : this.pools[cat];
    return idx.map((i) => t[i]);
  }
  openDraft() {
    this.phase = "draft";
    this.events.push({ t: "draft", round: this.round, category: this.category, shown: this.shown() });
  }
  /**
   * Run the draft of the current round. `picks[seat]` is the slot a human seat chose (one of the shown cards);
   * null skips an Upgrade. Bot seats ignore `picks`. Returns the public reveal (null for an Upgrade).
   */
  async draft(picks = [void 0, void 0]) {
    if (this.phase !== "draft") throw new Error("not in a draft");
    const cat = this.category;
    const round = this.round;
    let reveal = null;
    if (cat === "upgrade" || cat === "curse") {
      const shown = this.shown();
      const slot = [0, 1].map((s) => {
        if (this.bots[s]) return Math.floor(this.botRng[s]() * shown.length);
        const p = picks[s];
        if (p === void 0 || p === null && cat === "curse" || p !== null && (!Number.isInteger(p) || p < 0 || p >= shown.length)) throw new Error(`seat ${s} has no pick`);
        return p;
      });
      if (cat === "curse") {
        const curse = [shown[slot[1]], shown[slot[0]]];
        this.curse = curse;
        reveal = { kind: cat, curse };
        for (const seat of [0, 1]) this.events.push({ t: "curse", round, seat, card: curse[seat] });
      } else {
        for (const seat of [0, 1]) {
          const k = slot[seat];
          if (k === null) continue;
          this.upgrades[seat].push(shown[k]);
          this.events.push({ t: "upgrade", round, seat, card: shown[k] });
        }
      }
    } else {
      const kind = cat;
      for (const s of [0, 1]) {
        if (this.bots[s]) await this.ledger.lockBot(s, kind);
        else if (this.remote.has(s)) continue;
        else {
          const p = picks[s];
          if (p === void 0 || p === null) throw new Error(`seat ${s} has no pick`);
          await this.ledger.lock(s, kind, p, round);
        }
      }
      reveal = await this.ledger.resolve(kind, round);
      if (this.doubleDraft && !this.firstPickDone) {
        this.firstPickDone = true;
        this.openDraft();
        return reveal;
      }
    }
    this.phase = "fight";
    return reveal;
  }
  /** The Stats of a seat for the fight now: every public Upgrade and the Curse. */
  statsOf(seat) {
    const ids = [...this.upgrades[seat]];
    const c = this.curse[seat];
    if (c) ids.push(c);
    return this.kits ? practiceStats(this.kits[seat], ids) : buildStats(ids);
  }
  /** Owner-only read of a seat's secret cards. Throws for a seat this client does not view. */
  async mySecrets(seat) {
    if (!this.view.has(seat)) throw new Error(`seat ${seat} is not viewed by this client`);
    return this.ledger.secretsOf(seat);
  }
  /**
   * Add one finished battle. When a seat reaches BATTLES_TO_WIN_ROUND the round ends: the fight is reported to the ledger
   * in one call and the hints of the viewed seats are read. Returns the round winner or null while the round goes on.
   */
  async recordBattle(b) {
    if (this.phase !== "fight") throw new Error("not in a fight");
    this.battlesPlayed++;
    for (const r of b.records) {
      this.roundRecords.push(r);
      this.killLog.push({ round: this.round, record: r });
    }
    if (this.firstScorer === null && b.points[0] && b.points[1] && b.records.length) {
      this.firstScorer = b.records[0].killer;
    }
    for (const s of [0, 1]) {
      this.battlePts[s] += b.points[s];
      if (b.points[s] > 0 && this.firstScorer === null) this.firstScorer = s;
    }
    this.events.push({ t: "battle", round: this.round, points: b.points, kills: b.records.length });
    const [a, c] = this.battlePts;
    if (a < BATTLES_TO_WIN_ROUND && c < BATTLES_TO_WIN_ROUND) return null;
    const winner = a === c ? this.firstScorer : a > c ? 0 : 1;
    await this.endRound(winner);
    return winner;
  }
  async endRound(winner) {
    const round = this.round;
    const packed = this.roundRecords.map(packRecord);
    await this.ledger.reportFight(round, packed, winner);
    for (const s of this.view) {
      for (const h of await this.ledger.hintsOf(s, round)) {
        this.events.push({ t: "hint", round, seat: s, hint: { ...h, mask: this.roundRecords[h.kill].mask } });
      }
    }
    this.wins[winner]++;
    this.roundWinners.push(winner);
    this.events.push({ t: "round", round, winner, wins: [this.wins[0], this.wins[1]] });
    this.battlePts = [0, 0];
    this.firstScorer = null;
    this.roundRecords = [];
    if (round >= ROUNDS2) {
      this.round = ROUNDS2 + 1;
      this.phase = "settle";
      return;
    }
    this.round++;
    this.firstPickDone = false;
    this.openDraft();
  }
  async settle() {
    if (this.phase !== "settle") throw new Error("the match is not over");
    const out = await this.ledger.settle({ wins: [this.wins[0], this.wins[1]], lastRoundWinner: this.roundWinners[ROUNDS2 - 1] });
    this.outcome = out;
    this.phase = "done";
    this.events.push({ t: "settled", winner: out.winner, wins: [this.wins[0], this.wins[1]] });
    return out;
  }
};

// src/economy/fights.ts
async function arenaFights(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) throw new RangeError("Expected a uint32 public seed");
  const match = await Match.create({ seed, ledger: new PublicLedger(), bots: [false, false], remote: [0, 1] });
  const deals = publicDeals(seed);
  match.pools.upgrade = [deals.upgrade3, deals.upgrade5];
  match.pools.curse = deals.curse;
  const pickA = seededRng(seed, 40), pickB = seededRng(seed, 41);
  const track = new BattleTrack(seed);
  const reports = [];
  while (match.phase !== "settle") {
    while (match.phase === "draft") {
      if (match.category === "upgrade" || match.category === "curse") {
        const count = match.shown().length;
        await match.draft([Math.floor(pickA() * count), Math.floor(pickB() * count)]);
      } else await match.draft();
    }
    const words = [];
    let winner = null;
    while (winner === null) {
      if (typeof window !== "undefined") await new Promise((resolve) => setTimeout(resolve, 0));
      const n = match.nextBattleNumber;
      if (n > 32) throw new Error("Too many tied battles to complete the match");
      const battle = track.battle(n);
      const world = makeBattleWorld(battle.map, [match.statsOf(0), match.statsOf(1)], battle.seed, n);
      const a = new Bot(0, practiceBotSeed(seed, n, 0), BOT_NORMAL);
      const b = new Bot(1, practiceBotSeed(seed, n, 1), BOT_NORMAL);
      for (let tick = 0; tick < Math.round(LIVE_BATTLE_TIMEOUT_S / DT); tick++) {
        step(world, [quantize(a.think(world, DT)), quantize(b.think(world, DT))]);
        if (world.players.every((p) => p.alive)) continue;
        for (let t = 0; t < Math.round(END_S / DT); t++) step(world, [IDLE_INPUT, IDLE_INPUT]);
        break;
      }
      words.push(...killWords(world));
      if (words.length > MAX_KILLS2) throw new Error("Round exceeds the D5 kill limit");
      winner = await match.recordBattle({ records: world.kills, points: battlePoints(world) });
    }
    reports.push({ winner, words });
    if (reports.length < ROUNDS) track.nextRound();
  }
  if (reports.length !== ROUNDS) throw new Error("Incomplete D5 match");
  return reports;
}
export {
  arenaFights
};
