import { GUN, Stats } from './constants';

// Cards copied from ROUNDS (source: https://rounds.fandom.com/wiki/All_Cards, via research/04 §3).
// The MVP ships one card on purpose (owner ask, 2026-12-10).

export type CardCategory = 'damage' | 'defense' | 'utility';

export interface CardLine { text: string; good: boolean; }

export interface Card {
  id: string;
  name: string;
  description: string;
  rarity: 'Common' | 'Uncommon' | 'Rare';
  category: CardCategory;
  icon: string; // file in /icons
  lines: CardLine[];
  apply(s: Stats): void;
}

export const CARDS: Card[] = [
  {
    id: 'bouncy',
    name: 'Bouncy',
    description: 'Bullets bounce off walls.',
    rarity: 'Uncommon',
    category: 'damage',
    icon: 'icons/ricochet.svg',
    lines: [
      { text: '+2 Bullet bounces', good: true },
      { text: '+25% Damage', good: true },
      { text: '+0.25s Reload time', good: false },
    ],
    apply(s) {
      s.bounces += 2;
      s.damageMul *= 1.25;
      s.reloadMul += 0.25 / GUN.reload;
    },
  },
];

/** The cards shown on a pick screen: min(5, pool size) different cards, in random order. */
export function drawCards(rand: () => number = Math.random, count = 5): Card[] {
  const pool = [...CARDS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(count, pool.length));
}
