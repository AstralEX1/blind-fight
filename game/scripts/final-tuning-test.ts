import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, DT, ITEM, MOVE, WEAPONS, WORLD_H, baseStats, magazine } from '../src/sim/constants';
import { parseMap, withRules } from '../src/sim/map';
import { IDLE_INPUT, makeWorld, step, type SimEvent } from '../src/sim/world';
import { BOT_PRESETS, Bot } from '../src/sim/bot';
import { BattleDrops } from '../src/loot/battles';
import { LootStore } from '../src/loot/store';
import { earn, emptyInventory, openChests } from '../src/loot/rewards';

function arena(seed = 1, floor = false) {
  const rows = Array.from({length: ROWS}, () => '.'.repeat(COLS));
  rows[5] = '....A' + '.'.repeat(COLS - 10) + 'B....';
  if (floor) rows[12] = '#'.repeat(COLS);
  const w = makeWorld(withRules(parseMap('Test', rows), {gravity: floor ? 1 : 0}), [baseStats(),baseStats()],seed);
  const [p, q] = w.players;
  p.x = 300; q.x = 346; p.y = q.y = 300;
  return w;
}
const idle = () => [IDLE_INPUT, IDLE_INPUT] as [typeof IDLE_INPUT,typeof IDLE_INPUT];

for (const weapon of [null,'sword','spear','chainsaw','swordShield','hammer'] as const) {
  test((weapon ?? 'fists') + ' auto-aims at close range even with assist off and repeats while held', () => {
    const w = arena(), [p,q] = w.players;
    assert.equal(p.weapon,null);
    assert.equal(q.weapon,null);
    p.weapon = weapon;
    if (weapon) p.ammo = magazine(weapon,p.stats);
    const events: SimEvent[] = [];
    for (let i = 0; i < 50; i++) events.push(...step(w, [{...IDLE_INPUT,fire:true,aim: Math.PI},IDLE_INPUT]));
    assert.ok(events.some(e => e.t === 'punchHit' && e.p === 1), 'hit in the opposite direction');
    assert.ok(events.filter(e => e.t === 'punch').length >= 2, 'second strike on cooldown');
  });
}
test('wall and floor remove one tenth of actual max HP', () => {
  for (const side of ['left','bottom']) {
    const w = arena(), p = w.players[0];
    p.stats.maxHp = p.hp = 145;
    if (side === 'left') p.x = 0; else p.y = WORLD_H;
    const ev = step(w,idle());
    assert.ok(ev.some(e => e.t === 'edge' && e.side === side && e.dmg === 14.5));
    assert.equal(p.hp,130.5);
  }
});
test('the original drop clock serves different openers and occasional health', () => {
  const kinds = new Set<string>();
  let meds = 0;
  for (let i=0; i<120; i++) {
    const w = arena(i,true);
    assert.equal(w.nextGunT, ITEM.firstDelay);
    w.time = w.nextGunT;
    step(w,idle());
    assert.equal(w.guns.length,1);
    kinds.add(w.guns[0].kind);
    assert.equal(w.nextGunT,ITEM.firstDelay + ITEM.interval);
    w.time = w.nextGunT;
    step(w,idle());
    if (w.guns[1]?.kind === 'health') meds++;
  }
  assert.ok(kinds.size >= 6 && !kinds.has('health'));
  assert.ok(meds > 5 && meds < 36);
});
test('health stays for someone injured and never replaces their gear or exceeds max HP', () => {
  const w = arena(), p = w.players[0];
  p.weapon = 'sword'; p.ammo = WEAPONS.sword.ammo;
  w.guns.push({id:1,kind:'health',x:p.x,y:p.y,vy:0,landed:false,expiresAt:15});
  step(w,idle()); assert.equal(w.guns.length,1);
  p.hp -= 8;
  step(w,idle()); assert.equal(p.hp,p.stats.maxHp);
  assert.equal(p.weapon,'sword'); assert.equal(w.guns.length,0);
});
test('easy waits in its firing band, preserves aim error and lead, avoids random hopping', () => {
  const w = arena(123,true), p = w.players[0];
  p.weapon='pistol'; w.players[1].x = p.x + 300;
  for (const x of w.players) { x.y = 480-MOVE.hh; x.grounded=true; }
  const b = new Bot(0, 11, BOT_PRESETS.easy);
  const actions = Array.from({length:600}, () => b.think(w,DT));
  assert.equal(BOT_PRESETS.easy.aimError,.3); assert.equal(BOT_PRESETS.easy.lead,.15);
  assert.ok(actions.filter(a => a.jumpPressed).length <= 1);
  assert.ok(actions.filter(a => a.mx===0).length > 300);
});
test('1–2 cosmetics including first and private draws, with the selected finish', () => {
  const state = emptyInventory();
  for (let i=0;i<120;i++) {
    const seal = i===1 ? {source:'hit' as const,finish:'taxi'} : undefined;
    const chest = earn(state,Math.random,seal);
    const {drops} = openChests(state,[chest.id],Math.random);
    assert.ok(drops.length >= 1 && drops.length <= 2);
    if (seal) assert.equal(drops.at(-1)?.item.id,seal.finish);
  }
});
test('nothing before settlement, including private hit, up to five once per match', async () => {
  const store = new LootStore(() => 0);
  const drops = new BattleDrops(store), game={};
  await drops.privateHit(game,{source:'hit',finish:'taxi'});
  assert.equal(store.read().earned,0);
  await Promise.all([drops.finish(game,6,false,{source:'deal',finish:'aurora'}),drops.finish(game,6,false)]);
  assert.equal(store.read().earned,5);
  assert.equal(store.read().pending.filter(x=>x.seal).length,2);
  await drops.privateHit(game,{source:'hit',finish:'taxi'});
  await drops.finish({},6,true);
  assert.equal(store.read().earned,5);
});

test('a full-screen phone crop follows both bodies and prioritizes the local one at opposite edges', async () => {
  const { cropFocus } = await import('../src/render/view');
  assert.equal(cropFocus(720, 720, 20, 700, 24), .5);
  assert.equal(cropFocus(720, 580, 250, 440, 30), .5);
  assert.equal(cropFocus(720, 580, 30, 440, 30), 0);
  assert.equal(cropFocus(720, 580, 340, 690, 30), 1);
  assert.equal(cropFocus(1280, 950, 20, 1260, 20), 0);
  assert.equal(cropFocus(1280, 950, 1260, 20, 20), 1);
});

test('all ranged drops keep firing on hold and stop immediately on release', () => {
  for (const id of Object.keys(WEAPONS) as (keyof typeof WEAPONS)[]) {
    if (!WEAPONS[id].projectile) continue;
    const w = arena(), [p,q] = w.players;
    w.nextGunT=Infinity; q.x=975; q.y=520; p.weapon=id; p.ammo=9;
    const log:SimEvent[]=[];
    for(let f=0;f<82;f++)log.push(...step(w,[{...IDLE_INPUT,fire:true,aim:0},IDLE_INPUT]));
    assert.ok(log.filter(e=>e.t==='shot').length>=2,id);
    for(let f=0;f<66;f++)assert.equal(step(w,idle()).some(e=>e.t==='shot'),false,id);
  }
});
test('the arena pool contains only conventional gear',()=>{
  assert.deepEqual(Object.keys(WEAPONS).sort(),['pistol','shotgun','sniper','uzi','minigun','rocket','grenade','sword','spear','chainsaw','swordShield','hammer',
    // S6 (owner approved in random drops in all modes)
    'club','charm','phalanx','venom','axe','flail','storm','summoner','halberd','crossbow',
    // Pair guns, rifle and turret (Alex 2026-12-14)
    'akimbo','akimboUzi','m4','turret'].sort());
});

test('sword and shield softens a frontal shot only, leaving rear hits at full damage', () => {
  for (const facing of [Math.PI, 0]) {
    const w = arena(), [a,b] = w.players;
    a.weapon = 'pistol'; a.ammo = 3;
    b.weapon = 'swordShield'; b.ammo = 12; b.x = a.x + 85;
    const log: SimEvent[] = [];
    for (let i = 0; i < 10; i++) {
      log.push(...step(w,[{...IDLE_INPUT,fire:i === 0,aim:0},{...IDLE_INPUT,aim:facing}]));
    }
    const hit = log.find(e => e.t === 'hit' && e.p === 1);
    assert.ok(hit?.t === 'hit');
    assert.equal(hit.dmg,WEAPONS.pistol.damage * (facing ? .55 : 1));
    assert.equal(log.some(e => e.t === 'guard'),!!facing);
  }
});
test('a chainsaw hit allows counterattacks while a hammer launches the opponent', () => {
  for (const id of ['chainsaw','hammer'] as const) {
    const w = arena(), [a,b] = w.players;
    a.weapon = id; a.ammo = WEAPONS[id].ammo;
    b.punchT = .3;
    let contact = false;
    for (let i = 0; i < 15; i++) {
      if (step(w,[{...IDLE_INPUT,fire:i === 0},IDLE_INPUT]).some(e => e.t === 'punchHit')) {
        contact = true; break;
      }
    }
    assert.ok(contact);
    assert.equal(b.punchT > 0, id === 'chainsaw');
    assert.equal(b.lockT < .05, id === 'chainsaw');
    assert.equal(b.vy < -250, id === 'hammer');
  }
});
test('letting go during a pickup cannot queue a shot', () => {
  const w = arena(), p = w.players[0];
  p.weapon = 'pistol'; p.ammo = 3; p.cooldown = .1;
  w.guns.push({ id:1, kind:'shotgun', x:p.x, y:p.y, vy:0, landed:true, expiresAt:10 });
  step(w,[{...IDLE_INPUT,fire:true},IDLE_INPUT]);
  assert.equal(p.weapon,'shotgun');
  for (let i=0; i < 60; i++) assert.equal(step(w,idle()).some(e=>e.t==='shot'),false);
  assert.equal(p.ammo,WEAPONS.shotgun.ammo);
});

test('easy can leave a short ledge without pacing in place when a rival stays close', async () => {
  const { subSeed, WORLDS } = await import('../src/sim/worlds');
  const { makeBattleWorld } = await import('../src/sim/fight-runner');
  const w = makeBattleWorld(WORLDS[0].maps[0],[baseStats(),baseStats()],subSeed(456,3,1),1);
  const bot = new Bot(1,1001,BOT_PRESETS.easy);
  const [foe,me] = w.players;
  foe.x = 156; me.x = 175; me.weapon = 'rocket'; me.ammo = 1;
  let travelled = 0;
  for (let frame = 0; frame < 6 / DT; frame++) {
    step(w,[IDLE_INPUT,bot.think(w,DT)]);
    travelled = Math.max(travelled, Math.abs(me.x - 175));
    if (!me.alive || !foe.alive) break;
  }
  assert.ok(travelled > 125, 'bot reversed its path every few frames');
});
