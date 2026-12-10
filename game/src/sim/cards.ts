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
  jet: { bulletSpeedMul: 2 },
  freeze: { slowMul: 0.5, slowTime: 1.5 },
  seeds: { extraShots: 2, spreadDeg: 24 },
  grow: { growRate: 1, growCap: 2.5 },
  leech: { leech: 0.5 },
  rule: { counterMul: 0.8 },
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
  card('jet', 'Jet', 'Bullets fly twice as fast.', 'water', 'damage', 'speed', 'jet', (s) => {
    s.bulletSpeedMul *= T.jet.bulletSpeedMul;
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

export const CARD_BY_ID: Record<string, Card> = Object.fromEntries(CARDS.map((c) => [c.id, c]));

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
