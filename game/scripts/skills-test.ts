// Headless tests for block-triggered public skills. Run with: npx tsx scripts/skills-test.ts
import { BLOCK, GUN, MOVE, baseStats, magazine, type Stats } from '../src/sim/constants';
import { parseMap } from '../src/sim/map';
import { CARD_BY_ID, dealTable } from '../src/sim/carddata';
import { buildStats, hasRule } from '../src/sim/upgrades';
import { bulletMods } from '../src/sim/weapons';
import { IDLE_INPUT, type Bullet, type Player, type PlayerInput, type SimEvent, type World, makeWorld, step } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  ${info}` : ''}`);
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
const run = (w: World, n: number, f: (i: number) => [PlayerInput, PlayerInput]): SimEvent[] => {
  const events: SimEvent[] = [];
  for (let i = 0; i < n; i++) events.push(...step(w, f(i)));
  return events;
};
function duel(s0: Stats, gap = 600): World {
  const w = makeWorld(FLAT, [s0, baseStats()], 1);
  run(w, 40, () => [inp(), inp()]);
  w.nextGunT = 1e9;
  w.players[0].x = 400;
  w.players[1].x = 400 + gap;
  w.players[0].vx = w.players[1].vx = 0;
  w.players[1].y = w.players[0].y;
  return w;
}
function arm(p: Player): void {
  p.weapon = 'pistol';
  p.ammo = magazine('pistol', p.stats);
  p.reloadT = 0;
  p.cooldown = 0;
}
function bullet(w: World, owner: 0 | 1, x: number, y: number, vx: number): Bullet {
  const b: Bullet = {
    id: w.nextBulletId++, kind: 'bullet', weapon: 'pistol', gravity: 0, owner,
    x, y, vx, vy: 0, bounces: 0, bounced: false, life: 1, damage: GUN.damage, knock: 0,
    ...bulletMods(w.players[owner].stats, true),
  };
  w.bullets.push(b);
  return b;
}
type DecoyWorld = World & { decoys?: { owner: 0 | 1; x: number; y: number; life: number }[] };

const DEAL_IDS = [
  'upg_double_jump', 'upg_ricochet', 'upg_leech', 'upg_shockwave', 'upg_blink', 'upg_quick_shield',
  'upg_overcharge', 'upg_mirror', 'upg_railgun',  'upg_buckshot', 'upg_boom', 'upg_homing',
  'upg_phoenix', 'upg_huge', 'upg_haymaker', 'upg_knockout',
];
const overcharge = CARD_BY_ID.upg_overcharge;
const quickShield = CARD_BY_ID.upg_quick_shield;
check('upgrade deal keeps all 16 IDs and indices',
  dealTable('upgrade').length === 16 && dealTable('upgrade').every((c, i) => c.id === DEAL_IDS[i] && c.dealIndex === i));
check('Overcharge keeps its ID, slot, reload and adds a one-hit decoy',
  overcharge?.dealIndex === 6 && overcharge.name === 'Echo Reload' && overcharge.params?.decoyTime === 1.5
    && overcharge.params?.onBlockRefill === true && hasRule('decoyTime')
    && overcharge.text.includes('clone') && overcharge.text.includes('1 hit') && overcharge.text.length <= 60);
check('Quick Shield keeps its ID, slot and recharge while adding block guard rules',
  quickShield?.dealIndex === 5 && quickShield.name === 'Quick Shield' && quickShield.params?.blockCdMul === 0.5
    && quickShield.params?.blockInvuln === 0.3 && quickShield.params?.blockSlowMul === 0.5
    && quickShield.params?.blockSlowTime === 0.75 && hasRule('blockInvuln') && hasRule('blockSlowMul')
    && hasRule('blockSlowTime') && quickShield.text.includes('immune')
    && quickShield.text.includes('half-speed') && quickShield.text.length <= 60);

{
  const w = duel(buildStats(['upg_overcharge']));
  const p = w.players[0];
  arm(p);
  p.ammo = 0;
  p.reloadT = 1.2;
  run(w, 1, () => [inp({ block: true }), inp()]);
  const decoys = (w as DecoyWorld).decoys ?? [];
  check('Overcharge block still refills and ends reload', p.ammo === magazine('pistol', p.stats) && p.reloadT === 0);
  check('block creates one visible, temporary clone between the fighters',
    decoys.length === 1 && decoys[0].owner === 0 && decoys[0].life > 1.4
      && decoys[0].x > p.x && decoys[0].x < w.players[1].x);
  if (decoys.length) {
    const d = decoys[0];
    const hp = p.hp;
    bullet(w, 1, d.x + 40, d.y, -1000);
    const events = run(w, 4, () => [inp(), inp()]);
    check('clone absorbs one incoming shot without hurting its owner',
      events.some((e) => (e as { t?: string }).t === 'decoyHit') && p.hp === hp
        && !(w as DecoyWorld).decoys?.some((x) => x.owner === 0));
  } else {
    check('clone absorbs one incoming shot without hurting its owner', false, 'no decoy was spawned');
  }
}
{
  const w = duel(buildStats(['upg_overcharge']));
  run(w, 1, () => [inp({ block: true }), inp()]);
  const spawned = !!(w as DecoyWorld).decoys?.some((d) => d.owner === 0);
  run(w, 100, () => [inp(), inp()]);
  check('clone expires after its 1.5 s window', spawned && !(w as DecoyWorld).decoys?.length);
}
{
  const w = duel(buildStats(['upg_quick_shield']));
  const p = w.players[0];
  p.hp = 1;
  p.burnT = 1;
  p.burnDps = 10000;
  p.burnBy = 1;
  run(w, 1, () => [inp({ block: true }), inp()]);
  check('Quick Shield keeps its 2 s block cooldown and blocks lethal damage briefly',
    Math.abs(p.blockCd - BLOCK.cooldown * 0.5) < 1e-9 && p.alive && p.hp === 1 && p.invulnT > 0);
}
{
  const w = duel(buildStats(['upg_quick_shield']));
  const p = w.players[0];
  run(w, 1, () => [inp({ block: true }), inp()]);
  run(w, 25, () => [inp({ mx: 1 }), inp()]);
  const slowSpeed = Math.abs(p.vx);
  run(w, 30, () => [inp(), inp()]);
  p.vx = 0;
  let fastSpeed = 0;
  run(w, 35, () => { fastSpeed = Math.max(fastSpeed, Math.abs(p.vx)); return [inp({ mx: 1 }), inp()]; });
  check('Quick Shield slows movement temporarily, then restores full speed',
    slowSpeed <= MOVE.run * 0.5 + 1 && fastSpeed >= MOVE.run - 1,
    `speed ${slowSpeed.toFixed(0)} -> ${fastSpeed.toFixed(0)}`);
}

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed !== 0) throw new Error(`${failed} skill test(s) failed`);