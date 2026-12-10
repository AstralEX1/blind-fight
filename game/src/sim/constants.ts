// Shared simulation constants. Units: px, seconds. Logical canvas 1280x720.
// The sim is pure TypeScript (no Phaser) so a server can run the same code later.

export const TILE = 40;
export const COLS = 32;
export const ROWS = 18;
export const WORLD_W = TILE * COLS;
export const WORLD_H = TILE * ROWS;
export const DT = 1 / 60;

// Values: context/10-build/research/04-game-feel-and-cards.md §1.2-1.3 (Celeste x4 + ROUNDS base);
// ROUNDS base numbers are replaced from research/05 when it lands.
export const MOVE = {
  radius: 18,
  gravity: 2600,
  fallMul: 1.5,
  run: 380,
  accGround: 6000,
  accAir: 3900,
  friction: 4500,
  jump: 880,
  airJump: 750,
  jumpCut: 0.45,
  coyote: 0.1,
  buffer: 0.12,
  wallSlide: 220,
  wallJumpX: 520,
  wallJumpY: 800,
  wallLock: 0.16,
  maxFall: 1100,
  hp: 100,
};

export const BLOCK = {
  cooldown: 4,
  duration: 0.3,
};

export const GUN = {
  bulletSpeed: 1150,
  bulletGravity: 520,
  bulletR: 5,
  damage: 55,
  ammo: 3,
  reload: 1.6,
  idleReload: 1.4,
  cooldown: 0.2,
  knock: 320,
  recoilAir: 160,
  life: 2.2,
  muzzle: 30,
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
    airJumps: 1,
  };
}
