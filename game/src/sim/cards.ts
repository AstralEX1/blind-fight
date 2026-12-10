import { FxKind, Stats } from './constants';

export type { FxKind };

// 9 element cards (balance pass v2): 3 Fire, 3 Water, 3 Plant.
// Counter rule: Water beats Fire, Fire beats Plant, Plant beats Water. Your element in a fight is the
// element of the LAST card you picked; if your element beats theirs, ALL their damage is x rule.counterMul.
// Every number lives in CARD_TUNING so a balance run can override it without code edits (see setCardTuning).

export type CardCategory = 'damage' | 'defense' | 'utility';
export type Element = 'fire' | 'water' | 'plant';
/** Display colour of an element (UI border). */
export type CardColor = 'red' | 'blue' | 'green';
export const ELEMENTS: Element[] = ['fire', 'water', 'plant'];
export const ELEMENT_COLOR: Record<Element, CardColor> = { fire: 'red', water: 'blue', plant: 'green' };
/** key beats value */
export const BEATS: Record<Element, Element> = { water: 'fire', fire: 'plant', plant: 'water' };

export interface CardLine { text: string; good: boolean; }

export interface Card {
  id: string;
  name: string;
  description: string;
  rarity: 'Common' | 'Uncommon' | 'Rare';
  category: CardCategory;
  icon: string; // file in /icons
  lines: CardLine[];
  element: Element;
  color: CardColor;
  fx: FxKind;
  apply(s: Stats): void;
}

export const CARD_TUNING = {
  boom: { explodeR: 70, explodeDmg: 30 },
  fireball: { bulletScale: 2.5, bulletSpeedMul: 1 },
  burn: { burnDps: 10, burnTime: 3 },
  bounce: { bounces: 3 },
  wave: { knockMul: 3 },
  freeze: { slowMul: 0.5, slowTime: 1.5 },
  seeds: { extraShots: 2, spreadDeg: 24 },
  grow: { growRate: 1, growCap: 2.5 },
  leech: { leech: 0.5 },
  rule: { counterMul: 0.8 },
  // ---- draft pool v1 (context/10-build/balance/draft-v1.md section 4). Build cards are 3 points net, rewards 5. ----
  big_shot: { bulletScale: 2.5, bulletSpeedMul: 0.75, damageMul: 1.3 },
  railgun: { bulletSpeedMul: 1.8, damageMul: 0.9 },
  buckshot: { extraShots: 2, spreadDeg: 24, damageMul: 0.65 },
  spray: { cooldownMul: 0.4, extraAmmo: 3, damageMul: 0.55, bulletScale: 0.7 },
  bouncy: { bounces: 2 },
  huge: { hpMul: 1.5, bodyScale: 1.3 },
  shockwave: { radius: 200, pushX: 650, pushY: 350 },
  double_jump: { airJumps: 1 },
  phoenix: { hpFrac: 0.5, invuln: 0.6 },
  homing: { turnRate: 1.8 },
  barrage: { extraShots: 4, spreadDeg: 30, damageMul: 0.6 },
  trickster: { bounces: 2, bounceDmgMul: 2 },
  teleport: { dist: 240 },
};
export type CardTuning = typeof CARD_TUNING;
const DEFAULT_TUNING: CardTuning = JSON.parse(JSON.stringify(CARD_TUNING));

/** Overrides tuning numbers in place (shallow-merge per key). Pass null/undefined to restore the defaults. */
export function setCardTuning(over?: { [K in keyof CardTuning]?: Partial<CardTuning[K]> } | null): void {
  for (const k of Object.keys(DEFAULT_TUNING) as (keyof CardTuning)[]) {
    Object.assign(CARD_TUNING[k], DEFAULT_TUNING[k], over?.[k] ?? {});
  }
}

const T = CARD_TUNING;

function card(id: string, name: string, description: string, element: Element, category: CardCategory, icon: string, fx: FxKind, effect: (s: Stats) => void): Card {
  return {
    id, name, description, rarity: 'Common', category, icon: `icons/${icon}.svg`, element, color: ELEMENT_COLOR[element], fx,
    lines: [{ text: description, good: true }],
    apply(s) {
      s.cards.push(id);
      effect(s);
    },
  };
}

export const CARDS: Card[] = [
  // FIRE: burst and area
  card('boom', 'Boom', 'Bullets explode.', 'fire', 'damage', 'explosion', 'boom', (s) => {
    s.explodeR = Math.max(s.explodeR, T.boom.explodeR);
    s.explodeDmg += T.boom.explodeDmg;
  }),
  card('fireball', 'Fireball', 'Huge bullets.', 'fire', 'damage', 'flame', 'fireball', (s) => {
    s.bulletScale *= T.fireball.bulletScale;
    s.bulletSpeedMul *= T.fireball.bulletSpeedMul;
  }),
  card('burn', 'Burn', 'Hits set them on fire.', 'fire', 'damage', 'crit_burst', 'burn', (s) => {
    s.burnDps += T.burn.burnDps;
    s.burnTime = Math.max(s.burnTime, T.burn.burnTime);
  }),
  // WATER: flow and control
  card('bounce', 'Bounce', 'Bullets bounce 3 times.', 'water', 'utility', 'bouncing_bullet', 'bounce', (s) => {
    s.bounces += T.bounce.bounces;
  }),
  card('wave', 'Wave', 'Hits push them far.', 'water', 'utility', 'spring', 'wave', (s) => {
    s.knockMul *= T.wave.knockMul;
  }),
  card('freeze', 'Freeze', 'Hits slow them down.', 'water', 'utility', 'frost', 'freeze', (s) => {
    s.slowMul = s.slowTime > 0 ? s.slowMul * T.freeze.slowMul : T.freeze.slowMul;
    s.slowTime = Math.max(s.slowTime, T.freeze.slowTime);
  }),
  // PLANT: growth and spread
  card('seeds', 'Seeds', 'Shoot 3 bullets in a fan.', 'plant', 'damage', 'shotgun', 'seeds', (s) => {
    s.shots += T.seeds.extraShots;
    s.spreadDeg += T.seeds.spreadDeg;
  }),
  card('grow', 'Grow', 'Bullets grow as they fly.', 'plant', 'damage', 'magnet_homing', 'grow', (s) => {
    s.growRate += T.grow.growRate;
    s.growCap = Math.max(s.growCap, T.grow.growCap);
  }),
  card('leech', 'Leech', 'Hits heal you.', 'plant', 'defense', 'lifesteal_fangs', 'leech', (s) => {
    s.leech += T.leech.leech;
  }),
];

// ---------------------------------------------------------------------------
// Draft pool v1: 12 build cards + 6 reward cards. Archetypes follow draft-v1 section 4.1 (H1 cycle:
// Burst > Guard > Spray > Move > Burst). The `element` field is required by the Card type but the
// draft runner does NOT apply the v2 element counter rule (applyCounter); H1 is what is under test.
// ---------------------------------------------------------------------------
export type Archetype = 'burst' | 'spray' | 'guard' | 'move' | 'reward';
export const ARCHETYPE: Record<string, Archetype> = {
  big_shot: 'burst', railgun: 'burst', boom: 'burst',
  buckshot: 'spray', spray: 'spray', bouncy: 'spray',
  huge: 'guard', leech: 'guard', shockwave: 'guard',
  wave: 'move', freeze: 'move', double_jump: 'move',
  phoenix: 'reward', homing: 'reward', barrage: 'reward', drill: 'reward', trickster: 'reward', teleport: 'reward',
};

const V1: Card[] = [
  card('big_shot', 'Big Shot', 'Huge slow bullets hit much harder.', 'fire', 'damage', 'flame', 'big_shot', (s) => {
    s.bulletScale *= T.big_shot.bulletScale;
    s.bulletSpeedMul *= T.big_shot.bulletSpeedMul;
    s.damageMul *= T.big_shot.damageMul;
  }),
  card('railgun', 'Railgun', 'Bullets fly very fast, no drop.', 'fire', 'damage', 'crit_burst', 'railgun', (s) => {
    s.bulletSpeedMul *= T.railgun.bulletSpeedMul;
    s.bulletGravityMul = 0;
    s.damageMul *= T.railgun.damageMul;
  }),
  card('buckshot', 'Buckshot', 'Shoot 3 bullets in a fan.', 'plant', 'damage', 'shotgun', 'buckshot', (s) => {
    s.shots += T.buckshot.extraShots;
    s.spreadDeg += T.buckshot.spreadDeg;
    s.damageMul *= T.buckshot.damageMul;
  }),
  card('spray', 'Spray', 'Fire a stream of small bullets.', 'plant', 'damage', 'shotgun', 'spray', (s) => {
    s.cooldownMul *= T.spray.cooldownMul;
    s.ammo += T.spray.extraAmmo;
    s.damageMul *= T.spray.damageMul;
    s.bulletScale *= T.spray.bulletScale;
  }),
  card('bouncy', 'Bouncy', 'Bullets bounce off walls twice.', 'water', 'utility', 'bouncing_bullet', 'bouncy', (s) => {
    s.bounces += T.bouncy.bounces;
  }),
  card('huge', 'Huge', 'Much more health, bigger body.', 'plant', 'defense', 'lifesteal_fangs', 'huge', (s) => {
    s.maxHp = Math.round(s.maxHp * T.huge.hpMul);
    s.bodyScale *= T.huge.bodyScale;
  }),
  card('shockwave', 'Shockwave', 'Blocking blasts enemies away.', 'water', 'defense', 'spring', 'shockwave', (s) => {
    s.shockR = T.shockwave.radius;
    s.shockPushX = T.shockwave.pushX;
    s.shockPushY = T.shockwave.pushY;
  }),
  card('double_jump', 'Double Jump', 'One extra jump in the air.', 'water', 'utility', 'spring', 'double_jump', (s) => {
    s.airJumps += T.double_jump.airJumps;
  }),
];
const REWARDS: Card[] = [
  card('phoenix', 'Phoenix', 'Come back to life once per fight.', 'fire', 'defense', 'flame', 'phoenix', (s) => {
    s.revive += 1;
    s.reviveHp = T.phoenix.hpFrac;
    s.reviveInvuln = T.phoenix.invuln;
  }),
  card('homing', 'Homing', 'Bullets curve toward the enemy.', 'water', 'utility', 'magnet_homing', 'homing', (s) => {
    s.homing = Math.max(s.homing, T.homing.turnRate);
  }),
  card('barrage', 'Barrage', 'Fire 5 bullets at once.', 'plant', 'damage', 'shotgun', 'barrage', (s) => {
    s.shots += T.barrage.extraShots;
    s.spreadDeg += T.barrage.spreadDeg;
    s.damageMul *= T.barrage.damageMul;
  }),
  card('drill', 'Drill', 'Bullets fly through walls.', 'fire', 'damage', 'crit_burst', 'drill', (s) => {
    s.drill = true;
  }),
  card('trickster', 'Trickster', 'Each bounce doubles bullet damage.', 'water', 'damage', 'bouncing_bullet', 'trickster', (s) => {
    s.bounces += T.trickster.bounces;
    s.bounceDmgMul = Math.max(s.bounceDmgMul, T.trickster.bounceDmgMul);
  }),
  card('teleport', 'Teleport', 'Block teleports you forward.', 'water', 'utility', 'spring', 'teleport', (s) => {
    s.teleport = T.teleport.dist;
  }),
];

export const CARD_BY_ID: Record<string, Card> = Object.fromEntries([...CARDS, ...V1, ...REWARDS].map((c) => [c.id, c]));

/** The 12 build cards of the draft pool v1, in design order. boom, leech, wave and freeze are the v2 implementations. */
export const BUILD_CARDS: Card[] = ['big_shot', 'railgun', 'boom', 'buckshot', 'spray', 'bouncy', 'huge', 'leech', 'shockwave', 'wave', 'freeze', 'double_jump'].map((id) => CARD_BY_ID[id]);
/** The 6 strong reward cards (granted when the secret objective was met). */
export const REWARD_CARDS: Card[] = REWARDS;

/** A player's element in a fight: the element of the last card picked (null with no cards). */
export function elementOf(build: string[]): Element | null {
  for (let i = build.length - 1; i >= 0; i--) {
    const c = CARD_BY_ID[build[i]];
    if (c) return c.element;
  }
  return null;
}

/**
 * Counter rule. Call after the cards are applied and before makeWorld.
 * Sets outMul on the beaten side: all its damage to the opponent is x rule.counterMul.
 * Returns the index of the beaten player, or null.
 */
export function applyCounter(sa: Stats, sb: Stats, buildA: string[], buildB: string[]): 0 | 1 | null {
  sa.outMul = 1;
  sb.outMul = 1;
  const ea = elementOf(buildA);
  const eb = elementOf(buildB);
  if (!ea || !eb || ea === eb) return null;
  if (BEATS[ea] === eb) {
    sb.outMul = T.rule.counterMul;
    return 1;
  }
  sa.outMul = T.rule.counterMul;
  return 0;
}

/** The cards shown on a pick screen: min(count, pool size) different cards, in random order. */
export function drawCards(rand: () => number = Math.random, count = 5): Card[] {
  const pool = [...CARDS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(count, pool.length));
}

/** The shared row: one random card of each element, in the order fire, water, plant. */
export function drawRow(rand: () => number = Math.random): Card[] {
  return ELEMENTS.map((el) => {
    const pool = CARDS.filter((c) => c.element === el);
    return pool[Math.floor(rand() * pool.length)];
  });
}
