/** Universal finishes share a palette and a decal across all held items.
 * "none" means the original artwork and is deliberately outside the drop pool. */
export interface Finish {
  id: string;
  name: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  base: number;
  trim: number;
  shadow: number;
  motif: 'stripe' | 'check' | 'wave' | 'bolt' | 'blossom' | 'stars' | 'prism' | 'sun' | 'aurora';
}

export const FINISHES: readonly Finish[] = [
  { id: 'glacier',    name: 'Glacier',     rarity: 'common',    base: 0x6fc3ff, trim: 0xe4faff, shadow: 0x2258b0, motif: 'stripe' },
  { id: 'mango',      name: 'Mango',       rarity: 'common',    base: 0xff8630, trim: 0xffed90, shadow: 0xc43f24, motif: 'stripe' },
  { id: 'mint',       name: 'Mint',        rarity: 'common',    base: 0x49dca5, trim: 0xe3ffce, shadow: 0x117863, motif: 'stripe' },
  { id: 'punch',      name: 'Fruit Punch', rarity: 'common',    base: 0xf44478, trim: 0xffbfc0, shadow: 0xa32060, motif: 'stripe' },
  { id: 'taxi',       name: 'Taxi',        rarity: 'rare',      base: 0xffc028, trim: 0xfffae2, shadow: 0x241837, motif: 'check' },
  { id: 'surf',       name: 'High Tide',   rarity: 'rare',      base: 0x2675de, trim: 0x33faff, shadow: 0x171e71, motif: 'wave' },
  { id: 'voltage',    name: 'Voltage',     rarity: 'rare',      base: 0x6837da, trim: 0xe3ff4a, shadow: 0x302067, motif: 'bolt' },
  { id: 'sakura',     name: 'Sakura',      rarity: 'epic',      base: 0xffbecd, trim: 0xff3374, shadow: 0x672155, motif: 'blossom' },
  { id: 'starlight',  name: 'Starlight',   rarity: 'epic',      base: 0x273377, trim: 0xffda79, shadow: 0xa050ed, motif: 'stars' },
  { id: 'prism',      name: 'Prism',       rarity: 'epic',      base: 0x6786fb, trim: 0xf885ff, shadow: 0x39f2ea, motif: 'prism' },
  { id: 'solstice',   name: 'Solstice',    rarity: 'legendary', base: 0xffc33c, trim: 0xfff5c0, shadow: 0xd34018, motif: 'sun' },
  { id: 'aurora',     name: 'Aurora',      rarity: 'legendary', base: 0x3c267c, trim: 0x3dffdf, shadow: 0xee52fb, motif: 'aurora' },
];

const byId = new Map(FINISHES.map(finish => [finish.id, finish]));
export function finishById(id?: string): Finish | undefined {
  return id ? byId.get(id) : undefined;
}
