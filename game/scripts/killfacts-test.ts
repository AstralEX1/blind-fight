// Headless test: each of the 10 public kill facts (CARDS.md section 2) triggers on a constructed kill and does not
// on a counter-example. Run: npx tsx scripts/killfacts-test.ts   (or: npm run test:killfacts)
import { GUN, baseStats, magazine, type Stats } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { FACTS, FACT_BIT, type FactId } from '../src/sim/carddata';
import { packRecord, unpackRecord, type KillRecord } from '../src/sim/killfacts';
import { buildStats } from '../src/sim/upgrades';
import { blastAt } from '../src/sim/props';
import { bulletMods } from '../src/sim/weapons';
import { IDLE_INPUT, PlayerInput, World, makeWorld, step, type Bullet } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

const row = (s: string) => s.padEnd(32, '.');
const FLAT = parseMap('Flat', [
  ...Array.from({ length: 14 }, () => row('')),
  row('....A..................B.....'),
  row('.'.repeat(32)),
  '#'.repeat(32), '#'.repeat(32),
]);
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...o });
const bit = (f: FactId): number => 1 << FACT_BIT[f];

function duel(s0: Stats = baseStats(), s1: Stats = baseStats(), gap = 200): World {
  const w = makeWorld(FLAT, [s0, s1], 1);
  for (let i = 0; i < 40; i++) step(w, [inp(), inp()]);
  w.nextGunT = 1e9;
  const [a, b] = w.players;
  a.x = 400; b.x = 400 + gap; a.vx = b.vx = 0; b.y = a.y;
  return w;
}
function idle(w: World, n: number, f: (i: number) => [PlayerInput, PlayerInput] = () => [inp(), inp()]): void {
  for (let i = 0; i < n; i++) step(w, f(i));
}
function ghost(w: World, owner: 0 | 1, at: 0 | 1, o: Partial<Bullet> = {}): void {
  const t = w.players[at];
  w.bullets.push({
    id: w.nextBulletId++, kind: 'bullet', weapon: 'pistol', gravity: 0, owner, x: t.x - 3, y: t.y, vx: 1, vy: 0,
    bounces: 0, bounced: false, life: 1, damage: 500, knock: 0, ...bulletMods(w.players[owner].stats, true), ...o,
  });
}
/** A lethal gun hit from `owner` on the other fighter, in one step. Returns the new kill records. */
function lethal(w: World, owner: 0 | 1, o: Partial<Bullet> = {}): KillRecord[] {
  const n = w.kills.length;
  ghost(w, owner, owner === 0 ? 1 : 0, o);
  idle(w, 1);
  return w.kills.slice(n);
}
const one = (rs: KillRecord[]): KillRecord => { if (rs.length !== 1) throw new Error(`expected 1 record, got ${rs.length}`); return rs[0]; };
const has = (r: KillRecord, f: FactId): boolean => (r.mask & bit(f)) !== 0;

/** Baseline: pistol hit at 200 px, both grounded, killer at full HP: exactly LONG and FLAWLESS. */
{
  const r = one(lethal(duel(), 0));
  check('baseline: a gun kill at 200 px, both grounded, full HP = LONG | FLAWLESS only', r.mask === (bit('LONG') | bit('FLAWLESS')) && r.killer === 0 && r.victim === 1 && r.cause === 'gun', `mask 0x${r.mask.toString(16)}`);
}
{
  const bits = FACTS.map((f) => f.bit).join(',');
  check('vocabulary: 10 facts on bits 0-9 as in cards-data.json', FACTS.length === 10 && bits === '0,1,2,3,4,5,6,7,8,9');
}

function fact(id: FactId, positive: () => KillRecord, counter: () => KillRecord, what: string): void {
  const p = positive();
  const c = counter();
  check(`${id}: ${what}`, has(p, id) && !has(c, id), `positive 0x${p.mask.toString(16)}, counter 0x${c.mask.toString(16)}`);
}
const noG: Stats = { ...baseStats(), bulletGravityMul: 0 };

// 0 MELEE: fist and sword
fact('MELEE', () => {
  const w = duel(baseStats(), baseStats(), 50);
  w.players[1].hp = 1;
  idle(w, 20, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  return one(w.kills);
}, () => one(lethal(duel(), 0)), 'a punch kill sets it, a gunshot does not');
{
  const w = duel(baseStats(), baseStats(), 50);
  w.players[0].weapon = 'sword'; w.players[0].ammo = magazine('sword', w.players[0].stats); w.players[1].hp = 1;
  idle(w, 20, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  check('MELEE: a sword kill sets it too', w.kills.length === 1 && has(w.kills[0], 'MELEE') && w.kills[0].cause === 'melee');
}
// 1 BLAST
fact('BLAST', () => {
  const w = duel(baseStats(), baseStats(), 200);
  w.players[1].hp = 1;
  w.players[0].weapon = 'rocket'; w.players[0].ammo = 2; w.players[0].cooldown = 0;
  idle(w, 60, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  return one(w.kills);
}, () => one(lethal(duel(), 0)), 'a rocket kill sets it, a gunshot does not');
{
  const w = duel(buildStats(['upg_boom']), baseStats(), 200);
  w.players[1].hp = 40; // the bullet (28) alone leaves 12 HP; the explosion on top kills
  w.players[0].weapon = 'pistol'; w.players[0].ammo = 3;
  idle(w, 40, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  check('BLAST: a Boom explosion that kills sets it (bullet alone does not kill)', w.kills.length === 1 && has(w.kills[0], 'BLAST') && w.kills[0].cause === 'blast', `kills ${w.kills.length} mask 0x${(w.kills[0]?.mask ?? 0).toString(16)}`);
}
// 2 WORLD
{
  const arenaFall = (wait: number) => {
    const w = duel();
    ghost(w, 0, 1, { damage: 1 });
    idle(w, wait);
    w.players[1].hp = 1; w.players[1].x = 3; w.players[1].vx = -100;
    idle(w, 1);
    return one(w.kills);
  };
  const inside = arenaFall(180);
  const outside = arenaFall(181);
  check('WORLD: arena credit includes exactly 3 seconds, not the next step', has(inside, 'WORLD') && outside.selfOut && outside.mask === 0);
}
{
  const w = duel();
  ghost(w, 0, 1, { damage: 1 });
  idle(w, 1);
  const victim = w.players[1];
  victim.hp = 1;
  blastAt(w, victim.x, victim.y, 40, -1, []);
  const record = one(w.kills);
  check('BLAST: a neutral barrel after a recent foe hit retains the blast fact', has(record, 'BLAST') && !has(record, 'LONG'));
}
fact('WORLD', () => {
  const w = duel();
  ghost(w, 0, 1, { damage: 1 });
  idle(w, 1);
  w.players[1].hp = 1; w.players[1].x = 3; w.players[1].vx = -100;
  idle(w, 10);
  return one(w.kills);
}, () => one(lethal(duel(), 0)), 'a screen-edge death sets it and is credited to the foe');
{
  const w = duel();
  w.players[1].hp = 1; w.players[1].x = 3;
  idle(w, 10);
  check('WORLD: unassisted fall is a self-out, not a fact', w.kills.length === 1 && w.kills[0].killer === 0 && w.kills[0].selfOut && w.kills[0].mask === 0);
}
{
  const w = duel(buildStats(['upg_shockwave']), baseStats(), 150);
  idle(w, 1, () => [inp({ block: true }), inp()]);
  w.players[1].hp = 1; w.players[1].x = 3; w.players[1].vx = -100;
  idle(w, 1);
  check('WORLD: Shockwave knockback without damage earns arena credit', w.kills.length === 1 && has(w.kills[0], 'WORLD'));
}
{
  const w = duel(baseStats(), baseStats(), 50);
  for (const p of w.players) { p.hp = 1; p.punchT = 0.001; p.punchDir = p.id === 0 ? 0 : Math.PI; }
  idle(w, 1);
  // Seat-neutral rule (main 2188915): both lethal swings land in the same tick, both fighters die, one record per killer.
  const neutral = w.kills.length === 2 && new Set(w.kills.map((k) => k.killer)).size === 2 && !w.players[0].alive && !w.players[1].alive && w.players[0].deadAt === w.players[1].deadAt;
  // Mirror: seat 1 on the left, seat 0 on the right gives the same outcome.
  const m = duel(baseStats(), baseStats(), 50);
  [m.players[0].x, m.players[1].x] = [m.players[1].x, m.players[0].x];
  for (const p of m.players) { p.hp = 1; p.punchT = 0.001; p.punchDir = p.id === 0 ? Math.PI : 0; }
  idle(m, 1);
  const mirrored = m.kills.length === 2 && new Set(m.kills.map((k) => k.killer)).size === 2;
  check('simultaneous lethal melee swings are seat-neutral: both land, two records, same death tick (also mirrored)', neutral && mirrored, `records ${w.kills.length}/${m.kills.length}`);
}
// 3 CLOSE (<= 64 px) and 4 LONG (>= 120 px), centre to centre
fact('CLOSE', () => one(lethal(duel(noG, baseStats(), 64), 0)), () => one(lethal(duel(noG, baseStats(), 65), 0)), 'at 64 px yes, at 65 px no');
fact('LONG', () => one(lethal(duel(noG, baseStats(), 120), 0)), () => one(lethal(duel(noG, baseStats(), 119), 0)), 'at 120 px yes, at 119 px no');
// 5 VICTIM_AIR and 6 KILLER_AIR
const airRecord = (seat: 0 | 1, air: boolean): KillRecord => {
  const w = duel();
  if (air) { w.players[seat].y -= 250; w.players[seat].grounded = false; }
  idle(w, 16);
  return one(lethal(w, 0));
};
fact('VICTIM_AIR', () => airRecord(1, true), () => airRecord(1, false), 'victim falling yes, victim on the floor no');
fact('KILLER_AIR', () => airRecord(0, true), () => airRecord(0, false), 'killer falling yes, killer on the floor no');
{
  // Trade: the killer dies in the same tick; the fact still reads the killer's air state.
  const w = duel();
  w.players[0].y -= 250; w.players[0].grounded = false;
  idle(w, 16);
  ghost(w, 0, 1); ghost(w, 1, 0);
  idle(w, 1);
  check('KILLER_AIR: still set when the killer dies in the same tick (two records)', w.kills.length === 2 && has(w.kills.find((k) => k.killer === 0)!, 'KILLER_AIR'), `records ${w.kills.length}`);
}
{
  // The victim's knock-back from the killing bullet must not make a grounded victim "in the air".
  const w = duel(baseStats(), baseStats(), 200);
  const r = one(lethal(w, 0));
  check('VICTIM_AIR: reads the state before the killing hit (the knock-back sets grounded false, the fact stays clear)', !has(r, 'VICTIM_AIR') && w.players[1].grounded === false);
}
{
  const w = duel();
  const p = w.players[1];
  // Start airborne, land during movement, then get hit by the waiting projectile.
  p.y -= 1; p.vy = 140; p.grounded = false;
  p.airTime = 0.3;
  check('VICTIM_AIR: a victim landing during the kill step was airborne at its start', has(one(lethal(w, 0)), 'VICTIM_AIR'));
}
// 7 REBOUND
fact('REBOUND', () => {
  // Real bank shot: aim at the floor between the fighters, the bullet bounces up into the foe.
  const w = duel(buildStats(['upg_ricochet']), baseStats(), 200);
  w.players[0].stats.bulletGravityMul = 0;
  w.players[1].hp = 1; w.players[0].weapon = 'pistol'; w.players[0].ammo = 3;
  const sy = w.players[0].y - 20;
  idle(w, 40, (i) => [inp({ fire: i === 0, aim: Math.atan2(640 - sy, 100) }), inp()]);
  return one(w.kills);
}, () => {
  const w = duel(buildStats(['upg_ricochet']), baseStats(), 200);
  w.players[0].stats.bulletGravityMul = 0;
  w.players[1].hp = 1; w.players[0].weapon = 'pistol'; w.players[0].ammo = 3;
  idle(w, 40, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  return one(w.kills);
}, 'a bank shot yes, a straight shot no');
{
  const w = duel(baseStats(), baseStats(), 200);
  w.players[1].hp = 1;
  const r = one(lethal(w, 0, { reflected: true }));
  check('REBOUND: a block-reflected bullet counts (reflected flag, bounced stays false)', has(r, 'REBOUND'));
}
{
  // Real reflect: seat 1 shoots a blocking seat 0; the reflected bullet kills seat 1.
  const w = duel(noG, baseStats(), 300);
  w.players[1].hp = 1; w.players[1].weapon = 'pistol'; w.players[1].ammo = 3;
  idle(w, 40, (i) => [inp({ block: i === 0 }), inp({ fire: i === 1, aim: Math.PI })]);
  const r = w.kills[0];
  check('REBOUND + BLOCK: shooting a raised block kills the shooter with a reflected bullet', w.kills.length === 1 && r.killer === 0 && has(r, 'REBOUND') && has(r, 'BLOCK'), `mask 0x${r?.mask.toString(16)}`);
}
{
  const w = duel(baseStats(), baseStats(), 200);
  w.players[1].hp = 1;
  w.bullets.push({
    id: w.nextBulletId++, kind: 'grenade', weapon: 'grenade', gravity: 0, owner: 0, x: w.players[1].x, y: w.players[1].y, vx: 0, vy: 0,
    bounces: 0, bounced: true, life: 0, damage: 55, knock: 1000, ...bulletMods(w.players[0].stats, false),
  });
  idle(w, 2);
  check("REBOUND: a grenade's normal bounce does not count (BLAST only)", w.kills.length === 1 && has(w.kills[0], 'BLAST') && !has(w.kills[0], 'REBOUND'));
}
// 8 BLOCK (killer's block active or ended <= 3.0 s before)
const blockRecord = (n: number): KillRecord => {
  const w = duel();
  idle(w, n, (i) => [inp({ block: i === 0 }), inp()]);
  return one(lethal(w, 0));
};
fact('BLOCK', () => blockRecord(190), () => blockRecord(230), 'kill inside 3 s yes, outside no');
// 9 FLAWLESS
fact('FLAWLESS', () => { const w = duel(); w.players[0].hp = 65; return one(lethal(w, 0)); }, () => { const w = duel(); w.players[0].hp = 64; return one(lethal(w, 0)); }, '35 HP lost yes, 36 no');
{
  const w = duel(buildStats(['upg_huge']), baseStats());
  w.players[0].hp = w.players[0].stats.maxHp - 36; // 36 HP lost (84 of 120 in v2.1)
  const r = one(lethal(w, 0));
  check('FLAWLESS: compares to the real max HP (Huge at 84/120 is not flawless)', !has(r, 'FLAWLESS'));
}

// ---- Reporting rules -------------------------------------------------------------------------------------
{
  const w2 = duel();
  ghost(w2, 1, 1, { bounced: true });
  idle(w2, 1);
  const r = w2.kills[0];
  check('self-kill: own bounced bullet gives the foe a point and no facts', w2.kills.length === 1 && r.killer === 0 && r.victim === 1 && r.selfOut && r.mask === 0 && packRecord(r) === 0x4000);
}
{
  const w = duel();
  ghost(w, 0, 1); ghost(w, 1, 0);
  idle(w, 1);
  check('both die in the same tick: two records, one per killer', w.kills.length === 2 && new Set(w.kills.map((k) => k.killer)).size === 2);
}
{
  const w = duel();
  w.players[1].hp = 1; w.players[1].burnT = 2; w.players[1].burnDps = 30; w.players[1].burnBy = 0;
  idle(w, 20);
  const r = w.kills[0];
  check('burn kill counts as a gunshot: no cause bit, credited to who lit it', w.kills.length === 1 && r.killer === 0 && (r.mask & (bit('MELEE') | bit('BLAST') | bit('WORLD'))) === 0 && r.cause === 'gun');
}
{
  const r = one(lethal(duel(), 0));
  const u = packRecord(r);
  const back = unpackRecord(u);
  const r1 = one(lethal(duel(), 1));
  check('wire format: credited kill uses bits 0-9 and 15 only', back.killer === 0 && back.mask === r.mask && (packRecord(r1) >> 15) === 1 && (u & 0x7c00) === 0 && u <= 0xffff);
}
{
  const run = (): string => {
    const w = duel(buildStats(['upg_ricochet']), baseStats(), 300);
    w.players[1].hp = 1; w.players[0].weapon = 'pistol'; w.players[0].ammo = 3;
    idle(w, 60, (i) => [inp({ fire: i === 0, aim: 0.1 }), inp()]);
    return JSON.stringify(w.kills);
  };
  check('deterministic: the same fight gives the same records', run() === run());
}
void GUN;
console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
