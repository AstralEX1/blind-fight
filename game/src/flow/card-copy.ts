// Shared by the draft, popovers, screen readers and the private reveal banner.
// This module must stay free of DOM, Phaser and CSS imports for FlowModel.
import COPY from './v4/copy-overrides.json';
import { POWER, DEBUFF, practiceStats } from '../sim/builds';
import { GUN, MOVE } from '../sim/constants';
import type { StarterId } from '../sim/starters';
import { SCORING, type CardCategory } from '../sim/carddata';
import { FINALE_POINTS } from '../sim/practice-cards';

export const practiceLabel: Record<CardCategory,string> = {
  vulnerability:'Weakness', mission:'Mission', upgrade:'Power', curse:'Debuff', intrigue:'Twist',
};

// Use the catalog names on every screen. Protocol category IDs never change.
export function categoryLabel(category: CardCategory, offline: boolean): string {
  return category === 'curse' && !offline ? 'Curse' : practiceLabel[category];
}

const byId: Record<string, {name: string; rule: string}> = COPY;

export function cardLabel(c: {id: string; name: string}): string {
  return byId[c.id]?.name ?? c.name;
}

export function cardCopy(c: {id: string; text: string}, offline: boolean): string {
  const rule = byId[c.id]?.rule ?? c.text;
  if (c.id === 'int_bounty' && offline) return 'Their weakness costs an extra point per KO.';
  return rule;
}

// The hand already shows the amount and recipient under the rule. Keep the full
// wording in the library, the build history and the screen reader description.
const shortRules: Record<string,string> = {
  mis_skeet: 'KO an airborne rival.',
  mis_dive_bomb: 'Get a KO while airborne.',
  mis_brawler: 'Get a melee or close-range KO.',
  mis_ring_out: 'KO with melee, a blast or a hazard.',
  mis_daredevil: 'KO from midair or with a hazard.',
  mis_bouncer: 'KO by long shot, ricochet or hazard.',
  mis_extremes: 'KO up close or with a long shot.',
  mis_clean_cut: 'KO by ricochet or while missing ≤35 HP.',
  int_final_blow: 'Land the last KO.',
  int_sabotage: 'Limit your rival’s mission KOs.',
  int_double_match: 'Match your mission and their weakness in one round 6 KO.',
  int_shutout: 'Get a KO in round 6 and allow none.',
};
const shortClassic: Record<string,string> = {
  upg_leech: 'Heal from damage dealt.',
  upg_blink: 'Block to blink forward.',
  upg_mirror: 'Block to reflect shots.',
  upg_railgun: 'Shots fly straight. Deal 10% less damage.',
  upg_buckshot: 'Fire a fan. Deal 35% less damage.',
  upg_huge: 'Grow 30% bigger. Move 10% slower.',
  upg_haymaker: 'Melee hits deal more damage.',
  upg_knockout: 'Knock rivals farther back.',
  upg_quick_shield: 'Block for 0.3s immunity. Half speed for 0.75s.',
  upg_overcharge: 'Block to refill ammo and leave a 1-hit decoy.',
  cur_small_mag: 'Smaller magazines. Minimum 1 shot.',
  cur_rusty_shield: 'Block recharges slower.',
};

export function handRule(c: {id:string; text:string}, offline: boolean, effect?: Face): string {
  // Both variants name the recipient on the badge. Repeating “They score if”
  // ahead of every weakness would hide the differences between the choices.
  if (c.id.startsWith('vul_')) return cardCopy(c, true);
  return effect?.rule ?? shortRules[c.id] ?? (!offline ? shortClassic[c.id] : undefined) ?? cardCopy(c, offline);
}

type Face = {badge: string; rule: string};
const pct = (mul: number) => Math.round(Math.abs(mul-1)*100)+'%';

/** The library shows the whole effect. In the hand, put the immediate benefit for
 * this starter (or the recipient of a debuff) in the colored strip. */
export function practiceFace(id: string, kit?: StarterId): Face | undefined {
  const e = POWER[id] ?? DEBUFF[id];
  if (!kit || !e) return e;
  const stat = practiceStats(kit,[id]);
  const close = kit==='sword' || kit==='fists';
  if (kit==='fists') {
    if (id==='upg_big_mag') return {badge:'+'+(stat.maxHp-MOVE.hp)+' max HP',rule:'Most pickups hold 2 extra charges.'};
    if (id==='upg_quick_reload') return {badge:'−'+pct(stat.blockCdMul)+' block wait',rule:'Block sooner. Fists need no reload.'};
    if (id==='upg_overcharge') return {badge:e.badge,rule:'Block to leave a one-hit decoy.'};
    if (id==='cur_small_mag') return {badge:'−'+Math.abs(stat.maxHp-MOVE.hp)+' max HP',rule:'Rival magazines shrink.'};
    if (id==='cur_slow_hands') return {badge:'+'+pct(stat.blockCdMul)+' block wait',rule:'Rival blocks less often.'};
  }
  if (kit==='sword' && id==='upg_big_mag')
    return {badge:'+'+(stat.ammo-GUN.ammo)+' swings',rule:'Longer combos. Gain '+(stat.maxHp-MOVE.hp)+' max HP.'};
  if (close) {
    if (id==='upg_buckshot' || id==='upg_double_shot') return {badge:'+'+pct(stat.damageMul*stat.meleeDmgMul)+' melee',rule:'Fire '+(stat.extraShots+1)+' shots at '+Math.round(stat.damageMul*100)+'% damage per shot.'};
    if (id==='upg_ricochet') return {badge:'+'+pct(stat.speedMul)+' speed',rule:'Shots bounce off walls twice.'};
    if (id==='upg_freeze') return {badge:'+'+(stat.maxHp-MOVE.hp)+' max HP',rule:'Bullet hits slow rivals by '+pct(stat.slowMul)+' for '+stat.slowTime+'s.'};
    if (id==='upg_burn') return {badge:'+'+pct(stat.meleeDmgMul)+' melee',rule:'Shots burn for '+stat.burnDps+' DMG/s for '+stat.burnTime+'s.'};
    if (id==='upg_railgun') return {badge:'+'+pct(stat.meleeDmgMul)+' melee',rule:'Shots fly straight and '+pct(stat.bulletSpeedMul)+' faster.'};
    if (id==='cur_kickback') return {badge:'+'+pct(stat.knockTakenMul)+' push',rule:'You push rivals farther. Their shots recoil more.'};
  } else {
    if (id==='upg_haymaker') return {badge:'+'+pct(stat.damageMul)+' shot damage',rule:'Melee deals '+pct(stat.meleeDmgMul*stat.damageMul)+' more damage.'};
    if (id==='upg_boom') return {badge:'Up to '+stat.explodeDmg+' blast DMG',rule:'Bullets burst on impact. Melee hits deal '+pct(stat.meleeDmgMul)+' more.'};
    if (id==='upg_homing') return {badge:'Homing shots',rule:'Shots curve. Gain '+pct(stat.meleeReachMul??1)+' melee reach.'};
  }
  return e;
}

// The private reveal has no score badge. Keep its value alongside the trigger.
export const intrigueRewards: Record<string, number> = {
  int_safety_net: SCORING.safetyNet, int_copycat: SCORING.copycat,
  int_comeback: SCORING.comeback, int_clean_sheet: SCORING.cleanSheet, int_final_blow: SCORING.finalBlow,
  int_jackpot: SCORING.jackpot, int_double_match: FINALE_POINTS, int_shutout: FINALE_POINTS,
};
export function revealRule(c: {id: string; text: string}, offline: boolean): string {
  const rule = cardCopy(c, offline);
  if (c.id === 'int_all_in') return `×2 mission points · ${rule}`;
  if (c.id.startsWith('vul_')) {
    const amount = `−${SCORING.vulnHit} pts`;
    return `${amount} · ${cardCopy(c, true)}`;
  }
  const points = c.id.startsWith('mis_') ? SCORING.missionKill : intrigueRewards[c.id];
  return points ? `+${points} pts · ${rule}` : rule;
}

// Only the owner sees the prompt. Each cue gives a concrete move for this specific card.
const tactics: Record<string,string> = {
  mis_skeet: 'Catch them at the top of a jump.',
  mis_dive_bomb: 'Jump first, then finish on the way down.',
  mis_brawler: 'Close the gap and hold attack.',
  mis_ring_out: 'Pressure the edge with melee or blasts.',
  mis_trick_shot: 'Fire from a high platform or jump.',
  mis_riposte: 'Block, then counter within 3 seconds.',
  mis_flawless: 'Keep your distance and protect your HP.',
  mis_daredevil: 'Jump into a strike near the edge.',
  mis_bouncer: 'Look for long lanes or bank shots.',
  mis_extremes: 'Get right in or stay three tiles away.',
  mis_reversal: 'Block before you push them back.',
  mis_clean_cut: 'Guard your HP and look for ricochets.',
  vul_clipped_wings: 'Stay grounded when low on HP.',
  vul_glass_jaw: 'Back away before they close in.',
  vul_vertigo: 'Hold the centre and keep jumps low.',
  vul_brittle: 'Keep space and avoid exposed edges.',
  vul_blindside: 'Stay at midrange, away from hazards.',
  vul_outclassed: 'Chip away at their HP early.',
  vul_parried: 'Back off for 3 seconds after their block.',
  vul_dive_bombed: 'Block when they jump towards you.',
  vul_wrong_foot: 'Keep space and avoid bouncing shots.',
  vul_crossfire: 'Fight from just outside melee range.',
  vul_ledge: 'Chip their HP and stay near the centre.',
  vul_counter: 'Block aerial attacks and ricochets.',
  int_comeback: 'Keep it close and chase mission KOs.',
  int_insurance: 'Take one risk, then protect your weakness.',
  int_all_in: 'Save a mission finish for round 6.',
  int_sabotage: 'Deny round wins while their mission is capped.',
  int_final_blow: 'Save your best attack for the last KO.',
  int_bounty: 'Repeat the KOs that trigger a private hit.',
  int_clean_sheet: 'Play safe after the first weakness hit.',
  int_jackpot: 'Play for rounds. The coin flip is a bonus.',
  int_double_match: 'Match your last mission to a rival clue.',
  int_shutout: 'Protect your lead throughout round 6.',
};
export function playstyle(id: string): string { return tactics[id] ?? ''; }
