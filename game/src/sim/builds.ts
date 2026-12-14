// Offline combat draft. None of these values, extra bench cards or role weights are D5 deals.
import { baseStats, type Stats } from './constants';
import { seededRng, shuffled } from './pools';
import type { StarterId } from './starters';

export const STARTERS = ['fists', 'sword', 'pistol', 'sniper'] as const;
export type Family = 'Rush' | 'Impact' | 'Tempo' | 'Aim' | 'Tank';
export const FOCUS: Record<StarterId, Family> = { fists: 'Rush', sword: 'Impact', pistol: 'Tempo', sniper: 'Aim' };
type Change = Partial<Pick<Stats, {
  [K in keyof Stats]-?: NonNullable<Stats[K]> extends number ? K : never
}[keyof Stats]>>;
interface Effect {
  badge: string;
  rule: string;
  add?: Change;
  mul?: Change;
  refill?: true;
  drill?: true;
}
interface Power extends Effect {family: Family}

// The bonus in the footer is part of the rule. A mobility, guard or strike effect remains
// useful while unarmed. Bullet-only modifiers keep working when borrowing a ranged pickup.
export const POWER: Readonly<Record<string, Power>> = {
  upg_double_jump: {family:'Rush', badge:'+1 air jump', rule:'Jump again before you land.', add:{airJumps:1}},
  upg_sprinter: {family:'Rush', badge:'+18% speed', rule:'Run faster on the ground and in the air.', mul:{speedMul:1.18}},
  upg_blink: {family:'Rush', badge:'Up to 5 tiles', rule:'Block to blink forward. Walls stop you.', add:{teleport:200}},
  upg_leech: {family:'Rush', badge:'15% healing', rule:'Heal for a share of your hit damage.', add:{leech:.15}},

  upg_haymaker: {family:'Impact', badge:'+24% melee', rule:'Hit harder up close. Shots deal 8% more.', mul:{damageMul:1.08,meleeDmgMul:1.24/1.08}},
  upg_knockout: {family:'Impact', badge:'+55% push', rule:'Your hits launch rivals farther. Take 15% less push.', mul:{knockMul:1.55,knockTakenMul:.85}},
  upg_shockwave: {family:'Impact', badge:'5 tiles', rule:'Block to push nearby rivals away.', add:{shockR:200,shockPushX:625,shockPushY:335}},
  upg_big_shot: {family:'Impact', badge:'+12% damage', rule:'All hits hurt more. Bullets are 40% wider.', mul:{damageMul:1.12,bulletScale:1.4}},
  upg_boom: {family:'Impact', badge:'+14% melee', rule:'Bullets burst on impact for up to 6 damage.', add:{explodeDmg:6,explodeR:66},mul:{meleeDmgMul:1.14}},

  upg_overcharge: {family:'Tempo', badge:'1.5s decoy', rule:'Block to refill ammo and leave a one-hit decoy.', refill:true,add:{decoyTime:1.5}},
  upg_big_mag: {family:'Tempo', badge:'+2 pistol ammo', rule:'Carry extra rounds and gain 5 max HP.', add:{ammo:2,maxHp:5}},
  upg_quick_reload: {family:'Tempo', badge:'−35% reload', rule:'Reload sooner. Block cooldown drops by 20%.',mul:{reloadMul:.65,blockCdMul:.8}},
  upg_double_shot: {family:'Aim', badge:'+1 shot', rule:'Fire a tight pair at 70% damage each. Melee +8%.',add:{extraShots:1,spreadDeg:5},mul:{damageMul:.7,meleeDmgMul:1.08/.7}},
  upg_grow: {family:'Impact', badge:'×2 growth', rule:'Bullets grow in size and damage. Gain 6 max HP.',add:{growRate:1,growCap:1,maxHp:6}},
  upg_drill: {family:'Tempo', badge:'Wall piercing', rule:'Bullets pass through walls. Move 6% faster.',drill:true,mul:{speedMul:1.06}},
  upg_buckshot: {family:'Tempo', badge:'+2 shots', rule:'Fire a fan at 55% damage per shot. Melee +12%.', add:{extraShots:2,spreadDeg:28},mul:{damageMul:.55,meleeDmgMul:1.12/.55}},

  upg_ricochet: {family:'Aim', badge:'+2 bounces', rule:'Shots bounce off walls. Move 8% faster.',add:{bounces:2},mul:{speedMul:1.08}},
  upg_homing: {family:'Aim', badge:'+12% melee reach', rule:'Shots curve toward your rival.',add:{homing:1.25},mul:{meleeReachMul:1.12}},
  upg_railgun: {family:'Aim', badge:'+45% shot speed', rule:'Shots fly straight. Melee hits deal 15% more.',mul:{bulletSpeedMul:1.45,bulletGravityMul:0,meleeDmgMul:1.15}},
  upg_freeze: {family:'Aim', badge:'−25% speed', rule:'Bullet hits slow rivals for 1s. Gain 8 max HP.',add:{maxHp:8,slowTime:1},mul:{slowMul:.75}},
  upg_burn: {family:'Aim', badge:'4 burn / s', rule:'Bullets burn for 2s. Gain 10% melee damage.',add:{burnDps:4,burnTime:2},mul:{meleeDmgMul:1.1}},

  upg_huge: {family:'Tank', badge:'+14 max HP', rule:'Take 20% less push. Move 5% slower.',add:{maxHp:14},mul:{knockTakenMul:.8,speedMul:.95}},
  upg_quick_shield: {family:'Tank', badge:'−30% block wait', rule:'Block more often and ignore damage for 0.3s.',mul:{blockCdMul:.7},add:{blockInvuln:.3}},
  upg_mirror: {family:'Tank', badge:'×2 reflection', rule:'Gain 5 max HP. Block to return shots.',mul:{reflectDmgMul:2},add:{maxHp:5}},
  upg_phoenix: {family:'Tank', badge:'+1 life', rule:'Lose 30 max HP. Revive once at 25% HP.',add:{maxHp:-30,revive:1,reviveHp:.25,reviveInvuln:.15}},
};

// Small penalties apply to the recipient. Equipment-specific ones include a common effect.
export const DEBUFF: Readonly<Record<string, Effect>> = {
  cur_glass_bones: {badge:'−12 max HP', rule:'Your rival starts each fight with less health.',add:{maxHp:-12}},
  cur_lead_boots: {badge:'−16% height', rule:'Your rival jumps lower and loses 4 max HP.',mul:{jumpMul:Math.sqrt(.84)},add:{maxHp:-4}},
  cur_slow_hands: {badge:'+30% reload time', rule:'Your rival waits 12% longer between blocks.',mul:{reloadMul:1.3,blockCdMul:1.12}},
  cur_kickback: {badge:'+30% recoil', rule:'Rival shots kick harder. Your hits push 20% farther.',mul:{recoilMul:1.3,knockTakenMul:1.2}},
  cur_small_mag: {badge:'−25% ammo', rule:'Rival magazines shrink. They lose 6 max HP.',mul:{ammoMul:.75},add:{maxHp:-6}},
  cur_rusty_shield: {badge:'+30% block wait', rule:'Your rival waits longer between blocks.',mul:{blockCdMul:1.3}},
  cur_sluggish: {badge:'−12% speed', rule:'Your rival moves slower.',mul:{speedMul:.88}},
  cur_featherweight: {badge:'+45% push', rule:'Your hits launch your rival farther.',mul:{knockTakenMul:1.45}},
};

export function practiceStats(kit: StarterId | undefined, ids: readonly string[]): Stats {
  const stats = baseStats();
  if (kit) stats.starter = kit;
  stats.meleeReachMul = 1;
  for (const id of ids) {
    const e = POWER[id] ?? DEBUFF[id];
    if (!e) throw new Error('Unsupported practice combat card: ' + id);
    for (const key of Object.keys(e.mul ?? {}) as (keyof Change)[]) stats[key] = (stats[key] ?? 1) * e.mul![key]!;
    for (const key of Object.keys(e.add ?? {}) as (keyof Change)[]) stats[key] = (stats[key] ?? 0) + e.add![key]!;
    if (e.drill) stats.drill = true;
    if (e.refill) stats.onBlockRefill = true;
  }
  stats.maxHp = Math.round(stats.maxHp);
  return stats;
}

const families: Family[] = ['Tank','Rush','Impact','Tempo','Aim'];
const byRole = new Map(families.map(f => [f,Object.keys(POWER).filter(id=>POWER[id].family===f)]));
export function botStarter(seed: number): StarterId {
  return STARTERS[Math.floor(seededRng(seed, 86)() * STARTERS.length)];
}

/** A four-way hand follows the public starter, always includes defense, and lets you
 * extend the previous power or pivot. Only the separate public RNG is consumed.
 * Both players see exactly the same cards in exactly the same slots. */
export function offerPowers(seed: number, kit: StarterId, previous?: string | null): string[] {
  const second = previous !== undefined;
  const random = seededRng(seed, second ? 88 : 87);
  const used = second ? offerPowers(seed,kit) : [];
  const roles = new Set<Family>([FOCUS[kit],'Tank']);
  if (previous) roles.add(POWER[previous].family);
  for (const i of shuffled(families.length,random)) {
    if (roles.size===4) break;
    roles.add(families[i]);
  }
  const hand = [...roles].map(f=>{
    const pool = byRole.get(f)!.filter(id=>!used.includes(id));
    return pool[Math.floor(random()*pool.length)];
  });
  return shuffled(hand.length,random).map(i=>hand[i]);
}
