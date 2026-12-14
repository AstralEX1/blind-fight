import { CARD_BY_ID } from '../sim/carddata';
import { BLOCK, GUN, TILE, magazine, type Stats } from '../sim/constants';
import { OFFLINE_VERSION } from '../sim/practice-cards';
import { buildStats } from '../sim/upgrades';
import { practiceStats } from '../sim/builds';
import { STARTER_PROFILES, type StarterId } from '../sim/starters';
import type { Match } from '../sim/match';

type PublicBuild = Pick<Match, 'upgrades' | 'curse'> & Partial<Pick<Match, 'starters' | 'pools'>>;
type Measure = readonly [label: string, value: (s: Stats) => string | number];

const rounded = (n: number) => Math.round(n * 100) / 100;
const percent = (n: number) => rounded(100 * n) + '%';
const hp: Measure = ['Max HP', s => s.maxHp];
const magazineSize: Measure = ['Pistol ammo', s => magazine('pistol', s)];
const cooldown: Measure = ['Block cooldown', s => rounded(s.blockCdMul * BLOCK.cooldown) + 's'];
const reload: Measure = ['Reload time', s => rounded(s.reloadMul * GUN.reload) + 's'];
const code: Record<string, Measure> = {
  upg_double_jump: ['Air jumps', s => s.airJumps],
  upg_ricochet: ['Bounces', s => s.bounces],
  upg_leech: ['Life steal', s => percent(s.leech)],
  upg_shockwave: ['Wave radius', s => rounded(s.shockR / TILE) + ' tiles'],
  upg_blink: ['Max blink', s => rounded(s.teleport / TILE) + ' tiles'],
  upg_quick_shield: cooldown,
  upg_overcharge: ['Decoy time', s => s.decoyTime + 's'],
  upg_mirror: ['Reflect damage', s => percent(s.reflectDmgMul)],
  upg_railgun: ['Shot speed', s => percent(s.bulletSpeedMul)],
  upg_buckshot: ['Extra shots', s => s.extraShots],
  upg_double_shot: ['Extra shots', s => s.extraShots],
  upg_boom: ['Max blast damage', s => s.explodeDmg],
  upg_homing: ['Homing', s => s.homing ? 'On' : 'Off'],
  upg_phoenix: hp,
  upg_huge: hp,
  upg_haymaker: ['Melee damage', s => percent(s.damageMul * s.meleeDmgMul)],
  upg_knockout: ['Knockback', s => percent(s.knockMul)],
  upg_big_shot: ['Shot damage', s => percent(s.damageMul)],
  upg_freeze: ['Slow duration', s => s.slowTime + 's'],
  upg_burn: ['Burn per sec', s => s.burnDps],
  upg_sprinter: ['Run speed', s => percent(s.speedMul)],
  upg_big_mag: magazineSize,
  upg_quick_reload: reload,
  upg_drill: ['Drill', s => s.drill ? 'On' : 'Off'],
  upg_grow: ['Max growth', s => '×' + s.growCap],
  cur_glass_bones: hp,
  cur_lead_boots: ['Jump height', s => percent(s.jumpMul ** 2)],
  cur_slow_hands: reload,
  cur_kickback: ['Recoil', s => percent(s.recoilMul)],
  cur_small_mag: magazineSize,
  cur_rusty_shield: cooldown,
  cur_sluggish: ['Run speed', s => percent(s.speedMul)],
  cur_featherweight: ['Push taken', s => percent(s.knockTakenMul)],
};

// Preview the stat the player can use right now. A fighter with no magazine sees the
// health or block trade-off instead. Timed pickups and mid-fight charges expire at KO.
function forKit(id: string, kit: StarterId): Measure {
  const basic = STARTER_PROFILES[kit][0];
  const close = kit === 'sword' || kit === 'fists';
  const strike: Measure = ['Melee damage', s => rounded(basic.damage * s.damageMul * s.meleeDmgMul)];
  const shot: Measure = ['Shot damage', s => rounded(basic.damage * s.damageMul)];
  if (id==='cur_small_mag' || id==='upg_big_mag')
    return kit==='fists' ? hp : ['Starter ammo', s => magazine(kit, s)];
  if (id==='cur_slow_hands' || id==='upg_quick_reload')
    return kit==='fists' ? cooldown : ['Reload time', s => rounded(s.reloadMul * basic.reload) + 's'];
  if (id==='upg_haymaker' || id==='upg_big_shot') return close ? strike : shot;
  if (close) {
    if (['upg_railgun', 'upg_burn', 'upg_buckshot', 'upg_double_shot', 'upg_boom'].includes(id)) return strike;
    if (id==='upg_ricochet') return code.upg_sprinter;
    if (id==='upg_freeze') return hp;
    if (id==='upg_homing') return ['Melee reach',s=>percent(s.meleeReachMul??1)];
    if (id==='cur_kickback') return code.cur_featherweight;
  }
  return code[id];
}

/** Match.statsOf applies powers first, then the curse. In a draft the debuff goes to the other seat.
 * Both ledgers expose the local player as seat zero. Hidden picks never enter this calculation. */
export function forecastPick(id: string, match: PublicBuild | null) {
  const metric = code[id];
  const card = CARD_BY_ID[id];
  if (!match || !metric || (card?.category !== 'upgrade' && card?.category !== 'curse')) return null;
  const seat = card.category === 'curse' ? 1 : 0;
  const powers = match.upgrades[seat], curse = match.curse[seat];
  const suffix = curse ? [curse] : [];
  const kit = match.starters?.[seat];
  const stats = (ids: string[]) => kit || match.pools?.version === OFFLINE_VERSION ? practiceStats(kit,ids) : buildStats(ids);
  const [label, read] = kit ? forKit(id, kit) : metric;
  const before = stats([...powers, ...suffix]);
  const after = stats(seat ? [...powers, id] : [...powers, id, ...suffix]);
  const from = read(before), to = read(after);
  // A small pickup can round back to the same capacity. Show the real cost instead.
  if (!kit && id === 'cur_small_mag' && from === to && before.maxHp !== after.maxHp) {
    return { target: 'Rival', label: hp[0], from: String(before.maxHp), to: String(after.maxHp) };
  }
  return { target: seat ? 'Rival' : 'You', label, from: String(from), to: String(to) };
}
