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

const byId: Record<string, {name: string; rule: string}> = COPY;

export function cardLabel(c: {id: string; name: string}): string {
  return byId[c.id]?.name ?? c.name;
}

export function cardCopy(c: {id: string; text: string}, offline: boolean): string {
  const rule = byId[c.id]?.rule ?? c.text;
  if (offline) {
    if (c.id === 'int_insurance') return 'Cancel your first weakness penalty this match.';
    if (c.id === 'int_bounty') return 'Their weakness costs an extra point per KO.';
  } else if (c.id.startsWith('vul_')) {
    // Outside practice the score is still credited to the attacker.
    return 'They score if ' + rule[0].toLowerCase() + rule.slice(1);
  }
  return rule;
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
    if (id==='upg_big_mag') return {badge:'+'+(stat.maxHp-MOVE.hp)+' max HP',rule:'Most pickups also hold 2 extra charges.'};
    if (id==='upg_quick_reload') return {badge:'−'+pct(stat.blockCdMul)+' block wait',rule:'Block sooner. Fists never need to reload.'};
    if (id==='upg_overcharge') return {badge:e.badge,rule:'Block to leave a decoy that takes one hit.'};
    if (id==='cur_small_mag') return {badge:'−'+Math.abs(stat.maxHp-MOVE.hp)+' max HP',rule:'Your rival also gets smaller magazines.'};
    if (id==='cur_slow_hands') return {badge:'+'+pct(stat.blockCdMul)+' block wait',rule:'Your rival waits longer between blocks.'};
  }
  if (kit==='sword' && id==='upg_big_mag')
    return {badge:'+'+(stat.ammo-GUN.ammo)+' swings',rule:'Swing more before reloading. Gain '+(stat.maxHp-MOVE.hp)+' max HP.'};
  if (close) {
    if (id==='upg_buckshot') return {badge:'+'+pct(stat.damageMul*stat.meleeDmgMul)+' melee',rule:'Guns add '+stat.extraShots+' shots at '+Math.round(stat.damageMul*100)+'% damage per shot.'};
    if (id==='upg_ricochet') return {badge:'+'+pct(stat.speedMul)+' speed',rule:'When armed, bounce shots off walls twice.'};
    if (id==='upg_freeze') return {badge:'+'+(stat.maxHp-MOVE.hp)+' max HP',rule:'Bullet hits slow rivals by '+pct(stat.slowMul)+' for '+stat.slowTime+'s.'};
    if (id==='upg_burn') return {badge:'+'+pct(stat.meleeDmgMul)+' melee',rule:'Bullets burn for '+stat.burnDps+' damage per second for '+stat.burnTime+'s.'};
    if (id==='upg_railgun') return {badge:'+'+pct(stat.meleeDmgMul)+' melee',rule:'Shots fly straight and '+pct(stat.bulletSpeedMul)+' faster.'};
    if (id==='cur_kickback') return {badge:'+'+pct(stat.knockTakenMul)+' push',rule:'You push rivals farther. Their shots recoil more.'};
  } else {
    if (id==='upg_haymaker') return {badge:'+'+pct(stat.damageMul)+' shot damage',rule:'Shots hit harder. Melee deals '+pct(stat.meleeDmgMul*stat.damageMul)+' more damage.'};
    if (id==='upg_boom') return {badge:'Up to '+stat.explodeDmg+' blast DMG',rule:'Bullets burst on impact. Melee hits deal '+pct(stat.meleeDmgMul)+' more.'};
    if (id==='upg_homing') return {badge:'Homing shots',rule:'Bullets curve toward your rival as they fly.'};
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
    const amount = offline ? `−${SCORING.vulnHit} pts` : `+${SCORING.vulnHit} rival pts`;
    return `${amount} · ${rule}`;
  }
  const points = c.id.startsWith('mis_') ? SCORING.missionKill : intrigueRewards[c.id];
  return points ? `+${points} pts · ${rule}` : rule;
}
