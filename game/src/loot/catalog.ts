import { ITEMS, SLOTS, noTints, randomLook, type Look, type Slot } from '../render/alien/cosmetics';
import { FINISHES } from './finishes';

export const TIERS = ['common', 'rare', 'epic', 'legendary'] as const;
export type Tier = typeof TIERS[number];
export type GearSlot = Slot | 'finish';
export interface Gear {
  key: string;
  id: string;
  slot: GearSlot;
  name: string;
  rarity: Tier;
}

export const GEAR_LABEL: Record<GearSlot, string> = {
  hat: 'Hat', face: 'Eyes', mouth: 'Mouth', body: 'Outfit', back: 'Back', hands: 'Hands', finish: 'Weapon skin',
};
export const STARTERS = ['hat:cap', 'body:scarf'];

// The wardrobe owns the art and names. Assign tiers by stable id, never by position in a menu.
const RARE = new Set([
  'tophat', 'cowboy', 'party', 'chef', 'santa', 'cat', 'bunny', 'sprout', 'headset', 'mohawk',
  'afro', 'spiky', 'topknot', 'grad', 'sombrero', 'flowers', 'phones', 'police', 'ushanka',
  'hearts', 'threed', 'monocle', 'mask', 'goggles', 'warpaint', 'handlebar', 'beard', 'ninja', 'nose',
  'shirt', 'medal', 'pearls', 'bandolier', 'overalls', 'backpack', 'shell', 'cattail', 'quiver',
  'flag', 'boxing', 'bracelet', 'paws',
]);
const EPIC = new Set([
  'propeller', 'pirate', 'viking', 'duck', 'mushroom', 'knight', 'witch', 'antlers', 'devil', 'tiara',
  'visor', 'scouter', 'vamp', 'armor', 'cape', 'sword', 'devtail', 'fox', 'guitar', 'balloon', 'umbrella',
  'plates', 'claws', 'gauntlet',
]);
const LEGENDARY = new Set(['wizard', 'crown', 'halo', 'unicorn', 'jetpack', 'angel', 'bat', 'fairy', 'dragon']);
function clothingTier(id: string): Tier {
  return LEGENDARY.has(id) ? 'legendary' : EPIC.has(id) ? 'epic' : RARE.has(id) ? 'rare' : 'common';
}

export const CATALOG: Gear[] = [
  ...SLOTS.flatMap(slot => ITEMS[slot].filter(i => i.id !== 'none').map(({id, name}) =>
    ({ id, name, slot, key: slot + ':' + id, rarity: clothingTier(id) }))),
  ...FINISHES.map(({ id, name, rarity }) => ({ id, name, rarity, slot: 'finish' as const, key: 'finish:' + id })),
];
export const GEAR = new Map(CATALOG.map(item => [item.key, item]));
export const POOL = CATALOG.filter(item => !STARTERS.includes(item.key));

export function canWear(owned: readonly string[], slot: GearSlot, id: string): boolean {
  return id === 'none' || owned.includes(slot + ':' + id);
}

/** This check applies only to the local player's base outfit. Rivals and the season overlay own their looks. */
export function wearable(look: Look, owned: readonly string[]): Look {
  const next = { ...look, tint: { ...look.tint }, finish: look.finish ?? 'none' };
  for (const slot of SLOTS) {
    if (!canWear(owned, slot, next[slot])) next[slot] = 'none';
    if (next[slot] === 'none') next.tint[slot] = 0;
  }
  if (!canWear(owned, 'finish', next.finish)) next.finish = 'none';
  return next;
}

export function starterLook(skin: string): Look {
  return { skin, hat: 'cap', body: 'scarf', back: 'none', hands: 'none', face: 'none', mouth: 'none', finish: 'none', tint: noTints() };
}

export function equip(look: Look, item: Gear): Look {
  if (item.slot === 'finish') return { ...look, finish: item.id };
  return { ...look, [item.slot]: item.id, tint: { ...look.tint, [item.slot]: 0 } };
}

export function shuffleOutfit(owned: readonly string[], finish?: string): Look {
  // Keep a deliberately equipped finish. The original generator still handles head size, contrast and tint.
  return { ...randomLook(Math.random, undefined, (s, id) => canWear(owned, s, id)), finish };
}
