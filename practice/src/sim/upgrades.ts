// Upgrade and Curse effects: cards-data.json `params` applied to Stats. No card number is written here.
// Each param key has one combine rule; an unknown key throws, so a new param in the JSON cannot be ignored silently.
import { Stats, baseStats } from './constants';
import { CARD_BY_ID, type Param } from './carddata';

type Rule = (s: Stats, v: Param) => void;

const num = (v: Param): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v); // "+2", "-1"
  throw new Error(`card param is not a number: ${String(v)}`);
};
const add = (k: keyof Stats): Rule => (s, v) => { (s[k] as number) += num(v); };
const mul = (k: keyof Stats): Rule => (s, v) => { (s[k] as number) *= num(v); };
const max = (k: keyof Stats): Rule => (s, v) => { (s[k] as number) = Math.max(s[k] as number, num(v)); };
const flag = (k: keyof Stats): Rule => (s, v) => { (s[k] as boolean) = (s[k] as boolean) || v === true; };

const RULES: Record<string, Rule> = {
  airJumps: add('airJumps'), bounces: add('bounces'), ammo: add('ammo'), ammoMul: mul('ammoMul'), ammoMin: max('ammoMin'), shots: add('extraShots'), spreadDeg: add('spreadDeg'),
  leech: add('leech'), revive: add('revive'), explodeDmg: add('explodeDmg'), growRate: add('growRate'), burnDps: add('burnDps'),
  damageMul: mul('damageMul'), bulletSpeedMul: mul('bulletSpeedMul'), bulletGravityMul: mul('bulletGravityMul'), knockMul: mul('knockMul'),
  speedMul: mul('speedMul'), reloadMul: mul('reloadMul'), blockCdMul: mul('blockCdMul'), reflectDmgMul: mul('reflectDmgMul'),
  meleeDmgMul: mul('meleeDmgMul'), recoilMul: mul('recoilMul'), knockTakenMul: mul('knockTakenMul'), bulletScale: mul('bulletScale'),
  slowMul: mul('slowMul'), bodyScale: mul('bodyScale'), blockSlowMul: mul('blockSlowMul'),
  shockR: max('shockR'), shockPushX: max('shockPushX'), shockPushY: max('shockPushY'), teleport: max('teleport'),
  explodeR: max('explodeR'), homing: max('homing'), burnTime: max('burnTime'), slowTime: max('slowTime'), growCap: max('growCap'),
  reviveHp: max('reviveHp'), reviveInvuln: max('reviveInvuln'),
  decoyTime: max('decoyTime'), blockInvuln: max('blockInvuln'), blockSlowTime: max('blockSlowTime'),
  onBlockRefill: flag('onBlockRefill'), drill: flag('drill'),
  hpMul: (s, v) => { s.maxHp = Math.round(s.maxHp * num(v)); },
  maxHpMul: (s, v) => { s.maxHp = Math.round(s.maxHp * num(v)); },
  // A jump 25% lower needs sqrt(0.75) of the launch speed (height ~ speed squared).
  jumpHeightMul: (s, v) => { s.jumpMul *= Math.sqrt(num(v)); },
};

export function hasRule(key: string): boolean { return key in RULES; }

/** Applies one Upgrade or Curse (by cards-data.json id) to a Stats object. */
export function applyCard(s: Stats, id: string): void {
  const c = CARD_BY_ID[id];
  if (!c || (c.category !== 'upgrade' && c.category !== 'curse')) throw new Error(`not an upgrade or curse: ${id}`);
  for (const [k, v] of Object.entries(c.params ?? {})) {
    const rule = RULES[k];
    if (!rule) throw new Error(`card ${id}: no rule for param ${k}`);
    rule(s, v);
  }
}

/** Stats of a fighter holding these cards, in order. */
export function buildStats(ids: readonly string[]): Stats {
  const s = baseStats();
  for (const id of ids) applyCard(s, id);
  return s;
}