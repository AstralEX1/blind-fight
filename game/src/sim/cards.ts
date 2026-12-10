import { FxKind, GUN, Stats } from './constants';

export type { FxKind };

// 9 cards in 3 colours (balance pass v1): red = heavy, yellow = spray, blue = guard.
// Every number lives in CARD_TUNING so a balance run can override it without code edits (see setCardTuning).

export type CardCategory = 'damage' | 'defense' | 'utility';
export type CardColor = 'red' | 'yellow' | 'blue';

export interface CardLine { text: string; good: boolean; }

export interface Card {
  id: string;
  name: string;
  description: string;
  rarity: 'Common' | 'Uncommon' | 'Rare';
  category: CardCategory;
  icon: string; // file in /icons
  lines: CardLine[];
  color: CardColor;
  fx: FxKind;
  apply(s: Stats): void;
}

export const CARD_TUNING = {
  big_shot: { damageMul: 2, bulletScale: 2, ammo: -1, knockMul: 1.5 },
  railgun: { bulletSpeedMul: 2, damageMul: 1.5, reloadAdd: 0.5 },
  boom: { explodeR: 70, explodeDmg: 30, reloadAdd: 0.5 },
  buckshot: { extraShots: 2, spreadDeg: 18, damageMul: 0.5 },
  bouncy: { bounces: 3, damageMul: 0.75 },
  minigun: { ammo: 3, cooldownMul: 0.5, damageMul: 0.6 },
  armor: { armor: 20 },
  flicker: { iframes: 0.5 },
  regen: { regen: 10 },
};
export type CardTuning = typeof CARD_TUNING;
const DEFAULT_TUNING: CardTuning = JSON.parse(JSON.stringify(CARD_TUNING));

/** Overrides tuning numbers in place (shallow-merge per card). Pass null/undefined to restore the defaults. */
export function setCardTuning(over?: { [K in keyof CardTuning]?: Partial<CardTuning[K]> } | null): void {
  for (const k of Object.keys(DEFAULT_TUNING) as (keyof CardTuning)[]) {
    Object.assign(CARD_TUNING[k], DEFAULT_TUNING[k], over?.[k] ?? {});
  }
}

const T = CARD_TUNING;
const pct = (m: number) => `${m >= 1 ? '+' : '-'}${Math.round(Math.abs(m - 1) * 100)}%`;
const hold = (s: Stats, id: string) => { s.cards.push(id); };

export const CARDS: Card[] = [
  {
    id: 'big_shot', name: 'Big Shot', description: 'Huge bullets deal double damage.',
    rarity: 'Common', category: 'damage', icon: 'icons/bullet_heavy.svg', color: 'red', fx: 'bigshot',
    lines: [{ text: `${pct(T.big_shot.damageMul)} Damage, Bigger bullets`, good: true }, { text: `${T.big_shot.ammo} Ammo`, good: false }],
    apply(s) {
      hold(s, 'big_shot');
      s.damageMul *= T.big_shot.damageMul;
      s.bulletScale *= T.big_shot.bulletScale;
      s.ammo = Math.max(1, s.ammo + T.big_shot.ammo);
      s.knockMul *= T.big_shot.knockMul;
    },
  },
  {
    id: 'railgun', name: 'Railgun', description: 'Fast straight bullets, more damage.',
    rarity: 'Common', category: 'damage', icon: 'icons/sniper.svg', color: 'red', fx: 'rail',
    lines: [{ text: `Bullets ${T.railgun.bulletSpeedMul}x faster, no drop; ${pct(T.railgun.damageMul)} Damage`, good: true }, { text: `+${T.railgun.reloadAdd}s Reload`, good: false }],
    apply(s) {
      hold(s, 'railgun');
      s.bulletSpeedMul *= T.railgun.bulletSpeedMul;
      s.bulletGravityMul = 0;
      s.damageMul *= T.railgun.damageMul;
      s.reloadMul += T.railgun.reloadAdd / GUN.reload;
    },
  },
  {
    id: 'boom', name: 'Boom', description: 'Bullets explode on impact.',
    rarity: 'Common', category: 'damage', icon: 'icons/explosion.svg', color: 'red', fx: 'boom',
    lines: [{ text: `Explosion: ${T.boom.explodeDmg} damage around impact`, good: true }, { text: `+${T.boom.reloadAdd}s Reload`, good: false }],
    apply(s) {
      hold(s, 'boom');
      s.explodeR = Math.max(s.explodeR, T.boom.explodeR);
      s.explodeDmg += T.boom.explodeDmg;
      s.reloadMul += T.boom.reloadAdd / GUN.reload;
    },
  },
  {
    id: 'buckshot', name: 'Buckshot', description: 'Fire 3 bullets in a fan.',
    rarity: 'Common', category: 'damage', icon: 'icons/shotgun.svg', color: 'yellow', fx: 'buckshot',
    lines: [{ text: `${1 + T.buckshot.extraShots} bullets per shot`, good: true }, { text: `${pct(T.buckshot.damageMul)} Damage`, good: false }],
    apply(s) {
      hold(s, 'buckshot');
      s.shots += T.buckshot.extraShots;
      if (s.shots > 1) s.spreadDeg += T.buckshot.spreadDeg;
      s.damageMul *= T.buckshot.damageMul;
    },
  },
  {
    id: 'bouncy', name: 'Bouncy', description: 'Bullets bounce off walls 3 times.',
    rarity: 'Common', category: 'damage', icon: 'icons/ricochet.svg', color: 'yellow', fx: 'bouncy',
    lines: [{ text: `+${T.bouncy.bounces} Bounces`, good: true }, { text: `${pct(T.bouncy.damageMul)} Damage`, good: false }],
    apply(s) {
      hold(s, 'bouncy');
      s.bounces += T.bouncy.bounces;
      s.damageMul *= T.bouncy.damageMul;
    },
  },
  {
    id: 'minigun', name: 'Minigun', description: 'Double ammo, double fire rate.',
    rarity: 'Common', category: 'damage', icon: 'icons/minigun.svg', color: 'yellow', fx: 'minigun',
    lines: [{ text: `+${T.minigun.ammo} Ammo, ${Math.round(1 / T.minigun.cooldownMul)}x fire rate`, good: true }, { text: `${pct(T.minigun.damageMul)} Damage`, good: false }],
    apply(s) {
      hold(s, 'minigun');
      s.ammo += T.minigun.ammo;
      s.cooldownMul *= T.minigun.cooldownMul;
      s.damageMul *= T.minigun.damageMul;
    },
  },
  {
    id: 'armor', name: 'Armor', description: 'Every hit deals 20 less damage.',
    rarity: 'Common', category: 'defense', icon: 'icons/armor.svg', color: 'blue', fx: 'armor',
    lines: [{ text: `-${T.armor.armor} damage per hit`, good: true }],
    apply(s) {
      hold(s, 'armor');
      s.armor += T.armor.armor;
    },
  },
  {
    id: 'flicker', name: 'Flicker', description: 'Untouchable for 0.5 s after a hit.',
    rarity: 'Common', category: 'defense', icon: 'icons/ghost_phase.svg', color: 'blue', fx: 'flicker',
    lines: [{ text: `${T.flicker.iframes}s invulnerable after a hit`, good: true }],
    apply(s) {
      hold(s, 'flicker');
      s.iframes += T.flicker.iframes;
    },
  },
  {
    id: 'regen', name: 'Regen', description: 'Heal 10 HP every second.',
    rarity: 'Common', category: 'utility', icon: 'icons/heart.svg', color: 'blue', fx: 'regen',
    lines: [{ text: `+${T.regen.regen} HP per second`, good: true }],
    apply(s) {
      hold(s, 'regen');
      s.regen += T.regen.regen;
    },
  },
];

export const CARD_BY_ID: Record<string, Card> = Object.fromEntries(CARDS.map((c) => [c.id, c]));

/** The cards shown on a pick screen: min(5, pool size) different cards, in random order. */
export function drawCards(rand: () => number = Math.random, count = 5): Card[] {
  const pool = [...CARDS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(count, pool.length));
}

/** A 3-card row: one random red, one random yellow, one random blue (in that order). */
export function drawRow(rand: () => number = Math.random): Card[] {
  return (['red', 'yellow', 'blue'] as CardColor[]).map((color) => {
    const pool = CARDS.filter((c) => c.color === color);
    return pool[Math.floor(rand() * pool.length)];
  });
}
