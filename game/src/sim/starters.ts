// Practice-only equipment. The player's public choice persists across battles.
// Its charge and any borrowed item belong to the current World, never to Stats.
import { COLS, GUN, ITEM, MOVE, PAIRS, PUNCH, ROWS, TILE, WEAPONS, magazine, type WeaponId } from './constants';
import { K, kindAt } from './map';
import { standable } from './nav';
import { bodyHit } from './props';
import type { GunItem, Player, World } from './world';

export type StarterId = 'fists' | 'sword' | 'pistol' | 'sniper';
export const LOAN_SECONDS = 5;

interface Profile {
  damage: number;
  knock: number;
  run: number;
  cooldown: number;
  reload: number;
  reach?: number;
  dash?: number;
}

// Index 0 is the first spawn. A mint bolt switches to index 1 for this battle.
// No bonus carries into a loan, even if the item has the same silhouette.
export const STARTER_PROFILES: Record<StarterId, readonly [Profile, Profile]> = {
  fists: [
    { damage: 23, knock: 430, run: 1.11, cooldown: 0.24, reload: 0, reach: 50, dash: 195 },
    { damage: 29, knock: 495, run: 1.17, cooldown: 0.20, reload: 0, reach: 55, dash: 225 },
  ],
  sword: [
    { damage: 28, knock: 740, run: 1.08, cooldown: 0.4, reload: 1, reach: 62, dash: 180 },
    { damage: 37, knock: 900, run: 1.12, cooldown: 0.35, reload: 0.8, reach: 72, dash: 215 },
  ],
  pistol: [
    { damage: 17, knock: 270, run: 1, cooldown: 0.30, reload: 1.4 },
    { damage: 24, knock: 320, run: 1, cooldown: 0.25, reload: 1.1 },
  ],
  sniper: [
    { damage: 28, knock: 320, run: 0.96, cooldown: 1.25, reload: 1.95 },
    { damage: 37, knock: 450, run: 0.96, cooldown: 1.1, reload: 1.7 },
  ],
};

export function activeStarter(p: Player): Profile | undefined {
  const id = p.stats.starter;
  if (!id || !p.usingStarter || p.weapon !== (id === 'fists' ? null : id)) return undefined;
  const row = STARTER_PROFILES[id][p.boosted ? 1 : 0];
  const mul = p.stats.meleeReachMul ?? 1;
  return row.reach !== undefined && mul !== 1 ? { ...row, reach: row.reach * mul } : row;
}

export function attackCooldown(p: Player): number {
  return activeStarter(p)?.cooldown ?? (p.weapon ? WEAPONS[p.weapon].cooldown : PUNCH.cooldown);
}
export function reloadDuration(p: Player): number {
  return (activeStarter(p)?.reload ?? GUN.reload) * p.stats.reloadMul;
}

/** A fresh kit on spawn or when a loan ends. Do not bypass the previous attack's cooldown. */
export function equipStarter(p: Player): void {
  const id = p.stats.starter;
  if (!id) return;
  p.usingStarter = true;
  p.loanT = 0;
  p.weapon = id === 'fists' ? null : id;
  p.ammo = p.weapon ? magazine(p.weapon, p.stats) : 0;
  p.reloadT = p.spinT = 0;
}

/** Eligibility is shared with the bot. A loan can't hide a bolt or erase a kit charge. */
export function canCollect(p: Player, item: GunItem): boolean {
  if (item.kind === 'health') return p.hp < p.stats.maxHp && p.invulnT <= 0;
  if (item.kind === 'boost') return !!p.stats.starter && !p.boosted;
  if (p.stats.starter) return !!p.usingStarter && !((item.waitForExit ?? 0) & (1 << p.id));
  if (!p.weapon) return true;
  // A second pistol or uzi makes the pair.
  if (PAIRS[p.weapon] && item.kind === p.weapon) return true;
  // The pistols and the Mender's Charm give way to any other item.
  return (p.weapon === 'pistol' || p.weapon === 'akimbo' || p.weapon === 'charm') && item.kind !== p.weapon
    && !(p.weapon === 'akimbo' && item.kind === 'pistol');
}

// Each practice pool is split into equal ranged and melee halves (one random draw picks the half and the item).
const early = {
  ranged: ['pistol', 'akimbo', 'uzi', 'shotgun', 'm4', 'crossbow', 'venom'],
  melee: ['sword', 'chainsaw', 'swordShield', 'hammer', 'spear', 'club', 'charm', 'phalanx', 'axe', 'flail', 'halberd'],
} as const satisfies Record<string, readonly WeaponId[]>;
const late = {
  ranged: ['sniper', 'minigun', 'rocket', 'grenade', 'shotgun', 'storm', 'summoner', 'akimboUzi', 'turret', 'm4'],
  melee: ['spear', 'hammer', 'club', 'axe', 'flail', 'halberd'],
} as const satisfies Record<string, readonly WeaponId[]>;
function half(pool: { ranged: readonly WeaponId[]; melee: readonly WeaponId[] }, r: number): WeaponId {
  const list = r < 0.5 ? pool.ranged : pool.melee;
  return list[Math.min(list.length - 1, Math.floor((r < 0.5 ? r * 2 : (r - 0.5) * 2) * list.length))];
}

/** On roofed arenas a sky drop may land on a sealed roof. The one-jump nav
 * graph also misses double-jump crossings. Prefer a central open landing in
 * those cases rather than placing the starter charge on a spawn marker. */
export function indoorDrops(w: World): {c: number; y: number}[] {
  const pads: {c: number; y: number; gap: number}[] = [];
  const [left, right] = w.map.spawns;
  const center = (left.x + right.x) / (2 * TILE);
  const ground = Math.max(left.y, right.y) / TILE;
  for (let c = 1; c < COLS - 1; c++) {
    for (let r = ROWS - 2; r >= 1; r--) {
      const feet = (r + 1) * TILE;
      if (feet > w.lavaY - TILE || !standable(w.map,c,r)) continue;
      if (kindAt(w.map,c,r-1) === K.SPIKES || kindAt(w.map,c,r+1) === K.SPRING) continue;
      const x = (c + 0.5) * TILE;
      if (bodyHit(w,x,feet-MOVE.hh,MOVE.hw,MOVE.hh)) continue;
      let roof = r-1;
      while (roof >= 0 && !w.map.solid[roof*COLS+c] && kindAt(w.map,c,roof) !== K.SOFT) roof--;
      const y = roof < 0 ? ITEM.spawnY : (roof+1)*TILE + ITEM.halfH + 2;
      if (bodyHit(w,x,y,ITEM.halfW,ITEM.halfH)) continue;
      const gap = Math.abs(c + 0.5 - center) + Math.max(0, ground - r - 3);
      pads.push({ c, y, gap });
      break;
    }
  }
  const best = Math.min(...pads.map(s => s.gap));
  return pads.filter(s => s.gap <= best + 1);
}

export function chargeDue(w: World, first: WeaponId): boolean {
  const n = w.nextGunId;
  return (n === (first !== 'pistol' ? 2 : 1) || (n >= 4 && n % 3 === 1))
    && w.players.some(p => p.stats.starter && !p.boosted) && !w.guns.some(g => g.kind === 'boost');
}

/** A contested charge, then a normal item. Featured stages show their featured weapon first.
 * In longer battles a second charge can help the other fighter catch up. */
export function practiceDrop(w: World, first: WeaponId, random: () => number): GunItem['kind'] {
  const n = w.nextGunId;
  const featured = first !== 'pistol';
  if (n === 1 && featured) return first;
  if (chargeDue(w, first)) return 'boost';
  // The fourth slot is often the catch-up bolt. Odd slots give stalled
  // fights a heavy item from about 8.4s, without replacing the first loan.
  const pool = w.time >= 8 && n >= 3 && n % 2 === 1 ? late : early;
  return half(pool, random());
}

export function practiceDropInterval(time: number, first: boolean, featured: boolean): number {
  if (first) return featured ? 1.8 : 2.9;
  return time < 8 ? 4 : time < 14 ? 3.2 : 2.4;
}
