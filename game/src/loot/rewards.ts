import { sealedFinish, type Seal } from './fhe';
import { GEAR, POOL, STARTERS, TIERS, type Gear, type Tier } from './catalog';

// Basis points from Supercell's Standard Lucky Chest (one-star start, final distribution).
// Only chest weights use the reference. All other values below tune the BLIND FIGHT wardrobe.
export const RULES = {
  common:    { weight: 3144, clothes: 2, bonus: 25, refund: 5,   price: 50 },
  rare:      { weight: 4571, clothes: 3, bonus: 50, refund: 10,  price: 120 },
  epic:      { weight: 1853, clothes: 4, bonus: 75, refund: 25,  price: 300 },
  legendary: { weight: 432,  clothes: 5, bonus: 100, refund: 75,  price: 900 },
} as const;
export const EXTRA = { common: 55, rare: 29, epic: 13, legendary: 3 };
// Hackathon boost. A judge sees every rarity in the preview, and a top-tier drop early in play.
export const PROTECTED = 18;
export const GUARANTEE = 1;
export const ROLLS = 2;

/** Difference of successive CDF powers gives the best-of-N distribution. */
export function tierChance(tier: Tier): number {
  const through = TIERS.slice(0, TIERS.indexOf(tier) + 1).reduce((sum, t) => sum + RULES[t].weight, 0);
  return (through / 10000) ** ROLLS - ((through - RULES[tier].weight) / 10000) ** ROLLS;
}

export interface Chest { id: number; tier: Tier; seal?: Seal }
export interface Inventory {
  earned: number;
  pending: Chest[];
  owned: string[];
  shards: number;
}
export interface Drop { item: Gear; shards: number; fhe?: Seal['source'] }
export interface Receipt { first?: Chest; count: number; drops: Drop[]; shards: number }
export type Random = () => number;

export function emptyInventory(): Inventory {
  return { earned: 0, pending: [], owned: [...STARTERS], shards: 0 };
}

export function rollTier(random: Random, extra = false): Tier {
  let value = Math.floor(random() * (extra ? 100 : 10_000));
  for (const t of TIERS) {
    value -= extra ? EXTRA[t] : RULES[t].weight;
    if (value < 0) return t;
  }
  throw new RangeError('Expected random in [0, 1)');
}

export function earn(state: Inventory, random: Random, seal?: Seal): Chest {
  let tier: Tier = 'common';
  for (let i = 0; i < ROLLS; i++) {
    const roll = rollTier(random);
    if (TIERS.indexOf(roll) > TIERS.indexOf(tier)) tier = roll;
  }
  if (state.earned === 0) tier = 'legendary';
  const finish = sealedFinish(seal);
  const chest: Chest = { id: ++state.earned, tier };
  if (finish) {
    chest.tier = finish.rarity;
    chest.seal = seal;
  }
  state.pending.push(chest);
  return chest;
}

const pools = new Map(TIERS.map(t => {
  const items = POOL.filter(i => i.rarity === t);
  return [t, { clothes: items.filter(i => i.slot !== 'finish'), finishes: items.filter(i => i.slot === 'finish') }];
}));

/** Roll inside a single inventory transaction. Opening a stale chest id is a no-op. */
export function openChests(state: Inventory, ids: readonly number[], random: Random): Receipt {
  const wanted = new Set(ids);
  const result: Receipt = { count: 0, drops: [], shards: 0 };
  let opened = state.earned - state.pending.length;
  const owned = new Set(state.owned);
  state.pending = state.pending.filter(chest => {
    if (!wanted.has(chest.id)) return true;
    result.first ??= chest;
    const protectedRoll = opened++ < PROTECTED;
    const picked = new Set<string>();
    const slots = new Set<string>();
    const welcome = (chest.id === GUARANTEE || chest.seal?.source === 'deal') && chest.tier === 'legendary';
    function pick(tier: Tier, finish: boolean): void {
      const group = pools.get(tier)!;
      let pool = (finish ? group.finishes : group.clothes).filter(item => !picked.has(item.key));
      if (welcome && !finish) {
        const compatible = pool.filter(item => !slots.has(item.slot));
        if (compatible.length) pool = compatible;
      }
      if (protectedRoll) {
        const fresh = pool.filter(item => !owned.has(item.key));
        if (fresh.length) pool = fresh;
      }
      const fixed = finish ? sealedFinish(chest.seal) : undefined;
      const item = fixed ?? pool[Math.floor(random() * pool.length)];
      slots.add(item.slot);
      picked.add(item.key);
      const shards = owned.has(item.key) ? RULES[tier].refund : 0;
      owned.add(item.key);
      result.drops.push({ item, shards, fhe: fixed ? chest.seal?.source : undefined });
      result.shards += shards;
    }
    const rule = RULES[chest.tier];
    // One collectible from every tier plus an extra common from a different slot
    // make the first chest an immediately wearable set, even in a single-fight demo.
    if (welcome) {
      for (const t of ['legendary', 'epic', 'rare', 'common', 'common'] as const) pick(t, false);
    } else {
      pick(chest.tier, false);
      for (let i = 1; i < rule.clothes; i++) pick(rollTier(random, true), false);
    }
    if (chest.seal || random() * 100 < rule.bonus) pick(chest.tier, true);
    result.count++;
    return false;
  });
  state.owned = [...owned];
  state.shards += result.shards;
  return result;
}

export function unlock(state: Inventory, key: string): boolean {
  const item = GEAR.get(key);
  if (!item || state.owned.includes(key)) return false;
  const price = RULES[item.rarity].price;
  if (state.shards < price) return false;
  state.shards -= price;
  state.owned.push(key);
  return true;
}
