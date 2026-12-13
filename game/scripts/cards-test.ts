// Headless test: every Upgrade (25) and Curse (8) of cards-data.json changes the sim as its rule says.
// Run: npx tsx scripts/cards-test.ts   (or: npm run test:cards)
import { BLOCK, DT, GUN, MOVE, PUNCH, WORLD_H, WEAPONS, baseStats, magazine, type Stats } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { ALL_CARDS, CARD_BY_ID, dealTable } from '../src/sim/carddata';
import { buildStats, hasRule } from '../src/sim/upgrades';
import { bulletMods } from '../src/sim/weapons';
import { IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step, type Bullet } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

const row = (s: string) => s.padEnd(32, '.');
// Flat arena: floor on rows 16-17, spawns A (col 4) and B (col 27) on row 14, open sky, no walls.
const FLAT = parseMap('Flat', [
  ...Array.from({ length: 14 }, () => row('')),
  row('....A..................B.....'),
  row('.'.repeat(32)),
  '#'.repeat(32), '#'.repeat(32),
]);
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...o });

/** A settled duel: both fighters grounded on the floor, p0 at x=400, p1 `gap` px to its right, no gun drops. */
function duel(s0: Stats = baseStats(), s1: Stats = baseStats(), gap = 200): World {
  const w = makeWorld(FLAT, [s0, s1], 1);
  for (let i = 0; i < 40; i++) step(w, [inp(), inp()]);
  w.nextGunT = 1e9;
  const [a, b] = w.players;
  a.x = 400; b.x = 400 + gap; a.vx = b.vx = 0; b.y = a.y;
  return w;
}
function arm(w: World, seat: 0 | 1, weapon: 'pistol' | 'sword' = 'pistol'): void {
  const p = w.players[seat];
  p.weapon = weapon; p.ammo = magazine(weapon, p.stats); p.reloadT = 0; p.cooldown = 0;
}
/** Seat 0 fires one pistol shot at seat 1 (aim 0), then n more idle steps; returns the events. */
function shoot(w: World, n = 40, aim = 0): SimEvent[] {
  arm(w, 0);
  const ev: SimEvent[] = [];
  for (let i = 0; i < n; i++) ev.push(...step(w, [inp({ fire: i === 0, aim }), inp()]));
  return ev;
}
function run(w: World, n: number, f: (i: number) => [PlayerInput, PlayerInput]): SimEvent[] {
  const ev: SimEvent[] = [];
  for (let i = 0; i < n; i++) ev.push(...step(w, f(i)));
  return ev;
}
/** A slow bullet parked at (x, y), owned by `owner`, with the owner's card effects. */
function ghost(w: World, owner: 0 | 1, x: number, y: number): Bullet {
  const b: Bullet = {
    id: w.nextBulletId++, kind: 'bullet', weapon: 'pistol', gravity: 0, owner, x, y, vx: 1, vy: 0,
    bounces: 0, bounced: false, life: 1, damage: GUN.damage, knock: 0, ...bulletMods(w.players[owner].stats, true),
  };
  w.bullets.push(b);
  return b;
}
const hpLoss = (w: World, seat: 0 | 1): number => w.players[seat].stats.maxHp - w.players[seat].hp;
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** First 'hit' event's victim velocity after the step it happened in. */
function hitVelocity(s0: Stats, s1: Stats): number {
  const w = duel(s0, s1);
  arm(w, 0);
  for (let i = 0; i < 60; i++) {
    const ev = step(w, [inp({ fire: i === 0, aim: 0 }), inp()]);
    if (ev.some((e) => e.t === 'hit')) return w.players[1].vx;
  }
  return NaN;
}
function jumpApex(s: Stats): number {
  const w = duel(s, baseStats());
  const y0 = w.players[0].y;
  let top = y0;
  run(w, 60, (i) => { top = Math.min(top, w.players[0].y); return [inp({ jumpPressed: i === 0, jumpHeld: true }), inp()]; });
  return y0 - top;
}
function topSpeed(s: Stats): number {
  const w = duel(s, baseStats(), 600);
  let v = 0;
  run(w, 50, () => { v = Math.max(v, Math.abs(w.players[0].vx)); return [inp({ mx: 1 }), inp()]; });
  return v;
}

const tested = new Set<string>();
function card(id: string, name: string, ok: boolean, info = ''): void {
  tested.add(id);
  check(`${id}: ${name}`, ok, info);
}

// ---- Data: loader, deal tables, every param has a rule -------------------------------------------------
{
  check('data: 16 upgrades in the deal table, 9 outside the chain pool, 8 curses',
    dealTable('upgrade').length === 16 && ALL_CARDS.filter((c) => c.category === 'upgrade' && c.dealIndex === null).length === 9 && dealTable('curse').length === 8);
  const unknown = ALL_CARDS.filter((c) => c.category === 'upgrade' || c.category === 'curse')
    .flatMap((c) => Object.keys(c.params ?? {}).filter((k) => !hasRule(k)).map((k) => `${c.id}.${k}`));
  check('data: every Upgrade and Curse param has an engine rule', unknown.length === 0, unknown.join(' '));
}

// ---- Upgrades (deal table) -----------------------------------------------------------------------------
{
  const w = duel(buildStats(['upg_double_jump']));
  const jumps = (s: Stats): number => {
    const x = duel(s);
    let n = 0;
    run(x, 50, (i) => [inp({ jumpPressed: i === 0 || i === 12 || i === 24, jumpHeld: i < 30 }), inp()]).forEach((e) => { if (e.t === 'jump' && e.p === 0) n++; });
    return n;
  };
  const base = jumps(baseStats());
  const withCard = jumps(buildStats(['upg_double_jump']));
  card('upg_double_jump', 'one more jump in the air than the base double jump', w.players[0].jumpsLeft === 2 + baseStats().airJumps && withCard === base + 1, `base ${base}, card ${withCard}`);
}
{
  const bounces = (s: Stats): number => {
    const w = duel(s);
    return shoot(w, 40, 1.0).filter((e) => e.t === 'bounce').length; // down-right into the floor
  };
  const base = bounces(baseStats());
  const withCard = bounces(buildStats(['upg_ricochet']));
  card('upg_ricochet', 'bullets bounce off the floor, base bullets do not', base === 0 && withCard >= 1, `bounces ${base} -> ${withCard}`);
}
{
  const w = duel(buildStats(['upg_leech']));
  w.players[0].hp = 50;
  shoot(w);
  const healed = w.players[0].hp - 50;
  card('upg_leech', 'a hit heals a third (0.33) of the damage', near(healed, GUN.damage * 0.33, 0.01), `healed ${healed}`);
}
{
  const w = duel(buildStats(['upg_shockwave']), baseStats(), 150);
  run(w, 1, () => [inp({ block: true }), inp()]);
  const base = duel(baseStats(), baseStats(), 150);
  run(base, 1, () => [inp({ block: true }), inp()]);
  card('upg_shockwave', 'blocking pushes a foe within 200 px away (650 / 350)', w.players[1].vx >= 640 && w.players[1].vy <= -300 && base.players[1].vx === 0, `foe vx ${w.players[1].vx.toFixed(0)} vy ${w.players[1].vy.toFixed(0)}`);
}
{
  const w = duel(buildStats(['upg_blink']), baseStats(), 700);
  const x0 = w.players[0].x;
  run(w, 1, () => [inp({ block: true, aim: 0 }), inp()]);
  card('upg_blink', 'blocking teleports 240 px along the aim', near(w.players[0].x - x0, 240, 0.5), `dx ${(w.players[0].x - x0).toFixed(1)}`);
}
{
  const w = duel(buildStats(['upg_quick_shield']));
  run(w, 1, () => [inp({ block: true }), inp()]);
  card('upg_quick_shield', 'block cooldown 4 s -> 2 s', near(w.players[0].blockCd, BLOCK.cooldown * 0.5, 1e-9), `cd ${w.players[0].blockCd}`);
}
{
  const w = duel(buildStats(['upg_overcharge']));
  arm(w, 0);
  w.players[0].ammo = 0; w.players[0].reloadT = 1.5;
  run(w, 1, () => [inp({ block: true }), inp()]);
  card('upg_overcharge', 'blocking refills the magazine and ends the reload', w.players[0].ammo === magazine('pistol', w.players[0].stats) && w.players[0].reloadT === 0);
}
{
  const reflectedDamage = (s: Stats): number => {
    const w = duel(baseStats(), baseStats(), 300);
    w.players[0].stats = s;
    arm(w, 1);
    let dmg = 0;
    for (let i = 0; i < 40 && !dmg; i++) {
      step(w, [inp({ block: i === 0 }), inp({ fire: i === 1, aim: Math.PI })]);
      const b = w.bullets.find((x) => x.owner === 0);
      if (b) dmg = b.damage;
    }
    return dmg;
  };
  const base = reflectedDamage(baseStats());
  const withCard = reflectedDamage(buildStats(['upg_mirror']));
  card('upg_mirror', 'a reflected bullet carries 2x damage', near(base, GUN.damage, 1e-9) && near(withCard, GUN.damage * 2, 1e-9), `${base} -> ${withCard}`);
}
{
  const w = duel(buildStats(['upg_railgun']));
  arm(w, 0);
  step(w, [inp({ fire: true, aim: 0 }), inp()]);
  const b = w.bullets[0];
  card('upg_railgun', 'speed x1.8, no gravity, damage x0.9', near(Math.hypot(b.vx, b.vy), WEAPONS.pistol.speed * 1.8, 0.5) && b.gravity === 0 && near(b.damage, GUN.damage * 0.9, 1e-9), `speed ${Math.hypot(b.vx, b.vy).toFixed(0)} g ${b.gravity} dmg ${b.damage}`);
}
{
  const pair = duel(buildStats(['upg_double_shot']));
  shoot(pair,1);
  card('upg_double_shot','one charge fires two tightly spaced rounds', pair.bullets.length===2 &&
    pair.bullets[0].vy < pair.bullets[1].vy && near(pair.bullets[0].damage,GUN.damage*.7,1e-9) && pair.players[0].ammo===GUN.ammo-1);
  const w = duel(buildStats(['upg_buckshot']));
  arm(w, 0);
  step(w, [inp({ fire: true, aim: 0 }), inp()]);
  const ang = w.bullets.map((b) => Math.atan2(b.vy, b.vx));
  const fan = (Math.max(...ang) - Math.min(...ang)) * 180 / Math.PI;
  card('upg_buckshot', '3 bullets in a 24 degree fan at 0.65 damage, one ammo', w.bullets.length === 3 && near(fan, 24, 0.5) && near(w.bullets[0].damage, GUN.damage * 0.65, 1e-9) && w.players[0].ammo === magazine('pistol', w.players[0].stats) - 1, `n ${w.bullets.length} fan ${fan.toFixed(1)}`);
}
{
  const base = duel();
  shoot(base);
  const w = duel(buildStats(['upg_boom']));
  const ev = shoot(w);
  const blast = ev.find((e) => e.t === 'explode');
  card('upg_boom', 'a bullet explodes on impact (r 70) and adds blast damage', !!blast && blast.t === 'explode' && blast.r === 70 && hpLoss(w, 1) > hpLoss(base, 1) + 15, `loss ${hpLoss(base, 1).toFixed(1)} -> ${hpLoss(w, 1).toFixed(1)}`);
}
{
  const heading = (s: Stats): number => {
    const w = duel(s, baseStats(), 500);
    w.players[1].y -= 300; w.players[1].vy = -1000; // foe far above the line of fire
    arm(w, 0);
    for (let i = 0; i < 12; i++) step(w, [inp({ fire: i === 0, aim: 0 }), inp()]);
    const b = w.bullets[0];
    return Math.atan2(b.vy, b.vx);
  };
  const base = heading(baseStats());
  const withCard = heading(buildStats(['upg_homing']));
  card('upg_homing', 'the bullet turns toward the foe (turn rate 1.8 rad/s)', base - withCard > 0.1, `heading ${base.toFixed(3)} -> ${withCard.toFixed(3)} rad`);
}
{
  const w = duel(baseStats(), buildStats(['upg_phoenix']));
  const p = w.players[1];
  p.hp = 1;
  shoot(w, 20);
  const phoenixHp = Math.round(baseStats().maxHp * 0.65);
  const revived = p.alive && w.kills.length === 0 && p.stats.maxHp === phoenixHp && near(p.hp, phoenixHp * 0.3, 1e-9) && p.invulnT > 0 && p.revivesLeft === 0;
  // Invulnerable: a second hit does not hurt; after the window the next lethal hit kills.
  arm(w, 0);
  const hpBefore = p.hp;
  run(w, 3, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
  const b = ghost(w, 0, p.x - 5, p.y);
  b.damage = 500;
  run(w, 2, () => [inp(), inp()]);
  const held = p.alive && p.hp === hpBefore;
  run(w, 60, () => [inp(), inp()]);
  const b2 = ghost(w, 0, p.x - 5, p.y);
  b2.damage = 500;
  run(w, 2, () => [inp(), inp()]);
  card('upg_phoenix', 'max HP x0.65, revives once at 30% of it, invulnerable 0.3 s, then dies; the revive makes no kill record', revived && held && !p.alive && w.kills.length === 1, `revived ${revived} held ${held} alive ${p.alive} kills ${w.kills.length}`);
}
{
  const s = buildStats(['upg_huge']);
  const w = duel(s, baseStats());
  const ghostHits = (seat: 0 | 1): boolean => {
    const x = duel(seat === 1 ? baseStats() : baseStats(), seat === 1 ? s : baseStats());
    ghost(x, 0, x.players[1].x - 19, x.players[1].y);
    run(x, 3, () => [inp(), inp()]);
    return x.players[1].hp < x.players[1].stats.maxHp;
  };
  card('upg_huge', 'max HP x1.2, bigger hit body (x1.3), and run speed x0.9', w.players[0].hp === Math.round(baseStats().maxHp * 1.2) && ghostHits(1) && !ghostHits(0) && near(topSpeed(s), MOVE.run * 0.9, 1), `hp ${w.players[0].hp}`);
}
{
  const punchLoss = (s: Stats): number => {
    const w = duel(s, baseStats(), 50);
    run(w, 20, (i) => [inp({ fire: i === 0, aim: 0 }), inp()]);
    return hpLoss(w, 1);
  };
  const base = punchLoss(baseStats());
  const withCard = punchLoss(buildStats(['upg_haymaker']));
  card('upg_haymaker', 'fists hit 1.5x as hard', near(base, PUNCH.damage, 1e-9) && near(withCard, PUNCH.damage * 1.5, 1e-9), `${base} -> ${withCard}`);
}
{
  const base = hitVelocity(baseStats(), baseStats());
  const withCard = hitVelocity(buildStats(['upg_knockout']), baseStats());
  card('upg_knockout', 'a hit knocks the foe 2.5x farther', near(withCard / base, 2.5, 0.05), `vx ${base.toFixed(0)} -> ${withCard.toFixed(0)}`);
}

// ---- Upgrades (bench) ----------------------------------------------------------------------------------
{
  const w = duel(buildStats(['upg_big_shot']));
  arm(w, 0);
  step(w, [inp({ fire: true, aim: 0 }), inp()]);
  const b = w.bullets[0];
  card('upg_big_shot', 'radius x2.5, speed x0.75, damage x1.3', near(b.r, GUN.bulletR * 2.5, 1e-9) && near(Math.hypot(b.vx, b.vy), WEAPONS.pistol.speed * 0.75, 0.5) && near(b.damage, GUN.damage * 1.3, 1e-9));
}
{
  const w = duel(buildStats(['upg_freeze']));
  shoot(w, 20);
  const p = w.players[1];
  const slowed = p.slowT > 0 && p.slowMul === 0.5;
  p.hp = 1000; p.stats.maxHp = 1000;
  let v = 0;
  run(w, 40, () => { v = Math.max(v, Math.abs(p.vx)); return [inp(), inp({ mx: 1 })]; });
  card('upg_freeze', 'a hit halves the foe run speed for 1.5 s', slowed && v <= MOVE.run * 0.5 + 1 && v > 0, `foe top speed ${v.toFixed(0)}`);
}
{
  const w = duel(buildStats(['upg_burn']));
  shoot(w, 20);
  const p = w.players[1];
  const hp0 = p.hp;
  run(w, 60, () => [inp(), inp()]);
  card('upg_burn', 'a hit sets the foe on fire: 10 damage per second for 3 s', p.burnT > 0 && near(hp0 - p.hp, 10, 0.5), `burn loss in 1 s ${(hp0 - p.hp).toFixed(2)}`);
}
{
  const v = topSpeed(buildStats(['upg_sprinter']));
  card('upg_sprinter', 'run speed x1.25', near(v, MOVE.run * 1.25, 1), `top speed ${v.toFixed(0)}`);
}
{
  const w = duel(buildStats(['upg_big_mag']));
  card('upg_big_mag', '+2 bullets in every magazine (pistol 3 -> 5)', magazine('pistol', w.players[0].stats) === 5 && w.players[0].ammo === 5);
}
{
  const w = duel(buildStats(['upg_quick_reload']));
  arm(w, 0);
  w.players[0].ammo = 1;
  step(w, [inp({ fire: true, aim: 0 }), inp()]);
  card('upg_quick_reload', 'pistol reload 2 s -> 1 s', near(w.players[0].reloadT, GUN.reload * 0.5, 1e-9), `reloadT ${w.players[0].reloadT}`);
}
{
  const gone = (s: Stats): boolean => {
    const w = duel(s);
    arm(w, 0);
    let below = false;
    run(w, 12, (i) => { if (w.bullets.some((b) => b.owner === 0 && b.y > 17 * 40)) below = true; return [inp({ fire: i === 0, aim: Math.PI / 2 }), inp()]; });
    return below;
  };
  card('upg_drill', 'a bullet flies through the floor', !gone(baseStats()) && gone(buildStats(['upg_drill'])));
}
{
  const hit = (s: Stats): number => {
    const w = duel(s, baseStats(), 600);
    w.players[0].stats.bulletGravityMul = 0;
    shoot(w, 60);
    return hpLoss(w, 1);
  };
  const base = hit(baseStats());
  const withCard = hit(buildStats(['upg_grow']));
  card('upg_grow', 'damage grows with flight time (x1 + 1 per second, cap 2.5)', near(base, GUN.damage, 1e-9) && withCard > GUN.damage * 1.4 && withCard <= GUN.damage * 2.5, `${base} -> ${withCard.toFixed(1)}`);
}

// ---- Curses --------------------------------------------------------------------------------------------
{
  const w = duel(buildStats(['cur_glass_bones']));
  const hp = Math.round(baseStats().maxHp * 0.8);
  card('cur_glass_bones', 'max HP x0.8', w.players[0].stats.maxHp === hp && w.players[0].hp === hp);
}
{
  const base = jumpApex(baseStats());
  const withCard = jumpApex(buildStats(['cur_lead_boots']));
  card('cur_lead_boots', 'jump height x0.75', near(withCard / base, 0.75, 0.03), `apex ${base.toFixed(0)} -> ${withCard.toFixed(0)} px`);
}
{
  const w = duel(buildStats(['cur_slow_hands']));
  arm(w, 0);
  w.players[0].ammo = 1;
  step(w, [inp({ fire: true, aim: 0 }), inp()]);
  card('cur_slow_hands', 'reload takes twice as long', near(w.players[0].reloadT, GUN.reload * 2, 1e-9), `reloadT ${w.players[0].reloadT}`);
}
{
  const recoil = (s: Stats): number => {
    const w = duel(s);
    arm(w, 0);
    step(w, [inp({ fire: true, aim: 0 }), inp()]);
    return Math.abs(w.players[0].vx);
  };
  const base = recoil(baseStats());
  const withCard = recoil(buildStats(['cur_kickback']));
  card('cur_kickback', 'shots push you back three times as hard', base > 0 && near(withCard / base, 3, 1e-6), `${base.toFixed(1)} -> ${withCard.toFixed(1)}`);
}
{
  const w = duel(buildStats(['cur_small_mag']));
  card('cur_small_mag', 'all magazines halve, rounding up: pistol 2, uzi 12, grenade 2, rocket 1', w.players[0].ammo === 2 && magazine('uzi', w.players[0].stats) === 12 && magazine('grenade', w.players[0].stats) === 2 && magazine('rocket', w.players[0].stats) === 1);
}
{
  const w = duel(buildStats(['cur_rusty_shield']));
  run(w, 1, () => [inp({ block: true }), inp()]);
  card('cur_rusty_shield', 'block cooldown 4 s -> 8 s', near(w.players[0].blockCd, BLOCK.cooldown * 2, 1e-9), `cd ${w.players[0].blockCd}`);
}
{
  const v = topSpeed(buildStats(['cur_sluggish']));
  card('cur_sluggish', 'run speed x0.7', near(v, MOVE.run * 0.7, 1), `top speed ${v.toFixed(0)}`);
}
{
  const base = hitVelocity(baseStats(), baseStats());
  const withCard = hitVelocity(baseStats(), buildStats(['cur_featherweight']));
  card('cur_featherweight', 'hits knock you twice as far', near(withCard / base, 2, 0.05), `vx ${base.toFixed(0)} -> ${withCard.toFixed(0)}`);
}

// ---- Coverage: every Upgrade and Curse of the data file has its test above ------------------------------
{
  const missing = ALL_CARDS.filter((c) => (c.category === 'upgrade' || c.category === 'curse') && !tested.has(c.id)).map((c) => c.id);
  const unknown = [...tested].filter((id) => !CARD_BY_ID[id]);
  check('coverage: 25 upgrades + 8 curses tested, none missing', tested.size === 33 && missing.length === 0 && unknown.length === 0, `tested ${tested.size} missing [${missing}]`);
}
void DT; void WORLD_H;
console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
