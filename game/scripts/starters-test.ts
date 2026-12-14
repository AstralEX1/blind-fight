// Offline starter rules use the real simulation at its fixed timestep.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseStats, COLS, DT, GUN, ITEM, magazine, PUNCH, TILE, WEAPONS, type Stats, type WeaponId } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { parseMap } from '../src/sim/map';
import { IDLE_INPUT, step, type GunItem, type PlayerInput, type World } from '../src/sim/world';
import { activeStarter, STARTER_PROFILES, practiceDrop, type StarterId } from '../src/sim/starters';
import { WORLDS } from '../src/sim/worlds';
import { BOT_PRESETS, Bot } from '../src/sim/bot';
import { crateStartOf, worldHash } from '../src/net/snapshot';

const STYLES: StarterId[] = ['fists', 'sword', 'pistol', 'sniper'];
const lane = parseMap('Training', [
  ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
], { fallOut: true });
const kit = (starter: StarterId): Stats => ({ ...baseStats(), starter });
const input = (i: Partial<PlayerInput> = {}) => ({ ...IDLE_INPUT, ...i });
function duel(a: StarterId, b: StarterId = 'fists') {
  const w = makeBattleWorld(lane, [kit(a), kit(b)], 517, 1);
  w.nextGunT = Infinity;
  for (let i = 0; i < 30; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  return w;
}
function drop(w: World, kind: GunItem['kind'], seat = 0) {
  const { x, y } = w.players[seat];
  w.guns.push({ kind, x, y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 10 });
  return step(w, [IDLE_INPUT, IDLE_INPUT]);
}
function tick(w: World, n: number) {
  for (let i = 0; i < n; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
}

test('unstaged players still spawn empty and keep the original capacities, first drop and wire keys', () => {
  assert.ok(!('meleeReachMul' in baseStats()));
  const w = makeBattleWorld(lane, [baseStats(), baseStats()], 517, 2);
  for (const p of w.players) {
    assert.equal(p.weapon, null);
    for (const key of ['usingStarter', 'boosted', 'loanT']) assert.ok(!(key in p), key);
    assert.equal(magazine('pistol', p.stats), GUN.ammo);
  }
  tick(w, Math.ceil(ITEM.firstDelay / DT) + 2);
  assert.equal(w.guns.length,1);
  assert.ok(w.guns[0].kind !== 'boost' && w.guns[0].kind !== 'health');
});

test('melee reach scales only the current starter, including its charged row and return from a loan', () => {
  const templates = structuredClone(STARTER_PROFILES);
  for (const id of STYLES) {
    const stats: Stats = { ...kit(id), meleeReachMul: 1.12 };
    const w = makeBattleWorld(lane, [stats, { ...kit(id), meleeReachMul: 1 }], 517, 1);
    w.nextGunT = Infinity;
    tick(w, 30);
    const [p, other] = w.players;
    for (const level of [0, 1] as const) {
      if (level) drop(w,'boost');
      const row = STARTER_PROFILES[id][level];
      if (id === 'fists' || id === 'sword') {
        const expected = { ...row, reach: row.reach! * 1.12 };
        assert.deepEqual(activeStarter(p), expected);
        assert.deepEqual(activeStarter(p), expected, 'repeat reads must not compound the bonus');
      } else assert.equal(activeStarter(p), row);
      assert.equal(activeStarter(other), STARTER_PROFILES[id][0]);
    }
    const charged = activeStarter(p);
    drop(w, 'sword');
    assert.equal(activeStarter(p), undefined, 'even an identical borrowed blade keeps its own reach');
    tick(w, 301);
    assert.deepEqual(activeStarter(p), charged);
    assert.deepEqual(STARTER_PROFILES, templates);
  }
});

test('every arena has a first charge, including enclosed floors and disconnected navigation islands', () => {
  for (const map of WORLDS.flatMap(w => w.maps)) {
    const w = makeBattleWorld(map, [kit('pistol'), kit('sniper')], 551, 1);
    let found = false;
    for (let i = 0; i < 4 / DT; i++) {
      step(w, [IDLE_INPUT, IDLE_INPUT]);
      const bolt = w.guns.find(g => g.kind === 'boost');
      if (!bolt) continue;
      found = true;
      if (['Meadow','Rimfall','Whiteout','Laser Hall'].includes(map.name)) {
        assert.ok(Math.abs(bolt.x - COLS * TILE / 2) <= 3 * TILE, map.name + ': free bolt at a spawn');
      }
      break;
    }
    assert.ok(found, map.name + ': no first bolt');
  }
});

test('recorded inputs reproduce the same charges, loans, kit resets and combat state', () => {
  const seen = new Set<string>();
  for (const [index, map] of WORLDS.flatMap(w => w.maps).entries()) {
    const seed = index + 247;
    const setup = () => makeBattleWorld(map, [kit(STYLES[index % 4]), kit(STYLES[(index+1)%4])], seed, 1 + index % 2);
    const w = setup(), replay = setup();
    const crates = crateStartOf(w);
    const bots = [new Bot(0, seed * 2, BOT_PRESETS.normal), new Bot(1, seed * 2 + 1, BOT_PRESETS.normal)];
    for (let i = 0; i < 12 / DT && w.players.every(p => p.alive); i++) {
      const inputs: [PlayerInput, PlayerInput] = [bots[0].think(w,DT),bots[1].think(w,DT)];
      const events = step(w,inputs);
      for (const e of events) seen.add(e.t);
      assert.deepEqual(step(replay,inputs), events);
    }
    assert.equal(worldHash(w,map,crates),worldHash(replay,map,crates), map.name);
    assert.deepEqual(w.kills,replay.kills);
  }
  for (const kind of ['boost','pickup','shot','punch','punchHit']) assert.ok(seen.has(kind), kind);
});

test('the public kit follows the seat, the pickup boost does not leak across respawns', () => {
  for (const starter of STYLES) {
    const stats = kit(starter);
    const initial = structuredClone(stats);
    for (const battle of [1, 2]) {
      const w = makeBattleWorld(lane, [stats, kit('fists')], 517, battle);
      const p = w.players[0];
      assert.equal(p.weapon, starter === 'fists' ? null : starter);
      assert.equal(p.usingStarter, true);
      assert.equal(p.boosted, false);
      assert.ok(drop(w, 'boost').some(e => e.t === 'boost' && e.p === 0));
      assert.equal(p.boosted, true);
      assert.equal(w.players[1].boosted, false);
      assert.deepEqual(stats, initial);
      assert.ok(!drop(w, 'boost').some(e => e.t === 'boost'));
      assert.equal(w.guns.length, 1, 'the other fighter can claim the second bolt');
    }
  }
});

test('practice magazines, block refill, and starter recharge share one capacity calculation', () => {
  const practice = kit('pistol');
  assert.equal(magazine('pistol', practice), 6);
  assert.equal(magazine('pistol', {...practice, ammo: practice.ammo + 2}), 8);
  assert.equal(magazine('pistol', {...practice, ammoMul: 0.5}), 3);
  for (const id of Object.keys(WEAPONS) as WeaponId[]) {
    assert.ok(magazine(id, practice) > magazine(id, baseStats()), id);
  }
  for (const starter of ['pistol', 'sniper', 'sword'] as const) {
    const w = duel(starter);
    const p = w.players[0], capacity = magazine(starter, p.stats);
    assert.equal(p.ammo, capacity);
    p.ammo = 1;
    step(w, [input({ fire: true, aim: -Math.PI / 2 }), IDLE_INPUT]);
    tick(w, 10);
    assert.equal(p.weapon, starter);
    assert.equal(p.ammo, 0);
    assert.ok(p.reloadT > 0);
    tick(w, Math.ceil(p.reloadT / DT) + 1);
    assert.equal(p.ammo, capacity);
    assert.equal(p.usingStarter, true);
    p.ammo = 1;
    p.stats.onBlockRefill = true;
    step(w, [input({ block: true }), IDLE_INPUT]);
    assert.equal(p.ammo, capacity);
  }
});

test('each kind of loan returns to the same kit after five seconds or after the final attack', () => {
  for (const starter of STYLES) {
    for (const item of ['pistol','sniper','sword','chainsaw','swordShield','uzi','hammer'] as const) {
      const w = duel(starter), p = w.players[0];
      drop(w, item);
      assert.equal(p.weapon, item);
      assert.equal(p.usingStarter, false);
      assert.equal(p.loanT, 5);
      drop(w, 'boost');
      assert.equal(p.boosted, true);
      assert.equal(p.weapon, item);
      assert.equal(p.usingStarter, false);
      tick(w, Math.floor(5 / DT) - 3);
      assert.equal(p.weapon, item);
      tick(w, 4);
      assert.equal(p.weapon, starter === 'fists' ? null : starter);
      assert.equal(p.usingStarter, true);
      assert.equal(p.boosted, true);
      assert.equal(p.reloadT, 0);
      assert.equal(p.ammo, p.weapon ? magazine(p.weapon, p.stats) : 0);
      drop(w, item);
      tick(w, 12);
      p.ammo = 1;
      const ev = step(w, [input({fire: true}), IDLE_INPUT]);
      if (WEAPONS[item].projectile === null) {
        assert.equal(p.usingStarter, false, 'the last swing must still use the borrowed item');
        // Wait out the item's own wind-up (the hammer swings slower than PUNCH.windup).
        tick(w, Math.ceil((WEAPONS[item].windup ?? PUNCH.windup) / DT) + 3);
      } else {
        assert.ok(ev.some(e=>e.t==='shot' && e.weapon===item), 'last shot should fire');
      }
      assert.equal(p.usingStarter, true, starter + ' + ' + item);
      assert.equal(p.weapon, starter === 'fists' ? null : starter);
      assert.equal(p.boosted, true);
    }
  }
});

test('waiting on another drop does not silently replace the starter again at the end of the loan', () => {
  const w = duel('fists');
  const p = w.players[0];
  drop(w,'chainsaw');
  tick(w,60);
  drop(w,'uzi');
  tick(w,241);
  assert.equal(p.usingStarter,true);
  assert.equal(w.guns.length,1);
  p.x += 80;
  tick(w,1);
  p.x -= 80;
  tick(w,1);
  assert.equal(p.weapon,'uzi');
});

test('holding attack repeats through reloads, loans and ordinary pickups', () => {
  function heldShots(w: World, seconds: number) {
    let fired = 0;
    for (let i = 0; i < seconds / DT; i++) {
      const events = step(w,[input({fire:true,aim:0}), IDLE_INPUT]);
      fired += events.filter(e => (e.t === 'shot' || e.t === 'punch') && e.p === 0).length;
    }
    return fired;
  }
  const w = duel('pistol');
  assert.ok(heldShots(w, 3.5) > magazine('pistol',w.players[0].stats), 'stopped on reload');
  for (const item of ['pistol','sword','chainsaw'] as const) {
    const loan = duel('fists');
    drop(loan,item);
    assert.ok(heldShots(loan,1) >= 2, 'stopped on pickup of ' + item);
  }
  const plain = makeBattleWorld(lane,[baseStats(),baseStats()],517,1);
  plain.nextGunT = Infinity;
  drop(plain,'pistol');
  tick(plain,10);
  assert.equal(heldShots(plain,1),3, 'standard hold empties magazine');
});

test('all four starter attacks gain power on collecting a bolt, without inflating other gear', () => {
  function sample(starter: StarterId, powered: boolean) {
    const w = duel(starter), p = w.players[0], foe = w.players[1];
    if (powered) drop(w, 'boost');
    foe.x = p.x + (starter === 'fists' ? 58 : starter === 'sword' ? 76 : 120);
    const before = foe.hp;
    step(w, [input({fire:true}), IDLE_INPUT]);
    tick(w, 12);
    return before - foe.hp;
  }
  for (const starter of STYLES) {
    const base = sample(starter, false), boosted = sample(starter, true);
    assert.ok(base > 0 && boosted > base, starter + ': ' + base + ' → ' + boosted);
    const w = duel(starter), p = w.players[0];
    drop(w, 'boost');
    drop(w, 'uzi');
    tick(w, 10);
    step(w, [input({fire:true}), IDLE_INPUT]);
    assert.equal(w.bullets[0].damage, WEAPONS.uzi.damage);
    assert.equal(p.usingStarter, false);
  }
});

test('both starter swings use the same frame, even at the edge of reach', () => {
  for(const id of ['fists','sword'] as const) {
    let trades=0, misses=0;
    for(let gap=20;gap<125;gap++) {
      const w=duel(id,id);
      const [a,b]=w.players;
      a.x=480;
      b.x=a.x+gap;
      a.punchDir=0;
      b.punchDir=Math.PI;
      a.punchT=b.punchT=DT;
      const hits=step(w,[IDLE_INPUT,IDLE_INPUT]).filter(e=>e.t==='punchHit');
      assert.notEqual(hits.length,1,id+' one-sided trade at gap '+gap);
      assert.equal(a.hp,b.hp);
      assert.equal(a.x,480,'push applies to movement on the next tick');
      assert.equal(b.x,480+gap);
      if(hits.length===2)trades++;
      else misses++;
    }
    assert.ok(trades>40 && misses>15);
  }
});

test('a strike one tick late is interrupted on either seat, only matching ticks trade', () => {
  for(const late of [0,1] as const) {
    const w=duel('sword','sword');
    const [a,b]=w.players;
    a.x=480; b.x=525; a.punchDir=0; b.punchDir=Math.PI;
    a.punchT=b.punchT=DT;
    w.players[late].punchT=2*DT;
    const hits=step(w,[IDLE_INPUT,IDLE_INPUT]).filter(e=>e.t==='punchHit');
    assert.equal(hits.length,1);
    assert.equal(w.players[late].punchT,0);
    assert.equal(w.players[1-late].hp,w.players[1-late].stats.maxHp);
  }
});

test('equal swings heal both fighters equally and still allow double KOs', () => {
  for(const lethal of [false,true]) {
    const w=duel('fists','fists');
    const [a,b]=w.players;
    a.x=480; b.x=525; a.punchDir=0; b.punchDir=Math.PI;
    a.stats.leech=b.stats.leech=.15;
    if (lethal) a.hp=b.hp=10;
    a.punchT=b.punchT=DT;
    step(w,[IDLE_INPUT,IDLE_INPUT]);
    assert.equal(a.hp,b.hp);
    assert.equal(w.kills.length,lethal?2:0);
    const damage=STARTER_PROFILES.fists[0].damage;
    assert.equal(a.hp,lethal ? 0 : a.stats.maxHp-damage+damage*.15);
  }
});

test('a melee swing turns toward close rivals on either side', () => {
  for (const starter of ['fists','sword'] as const) for (const assist of [false, true]) {
    const w = duel(starter), [p, foe] = w.players;
    drop(w,'boost');
    foe.x = p.x + 27;
    step(w,[input({fire:true}), IDLE_INPUT], {aimAssistPlayer: assist ? 0 : undefined});
    tick(w,8);
    assert.ok(foe.hp < foe.stats.maxHp, starter + ': point-blank sweep missed');
    const u = duel(starter);
    u.players[1].x = u.players[0].x - 27;
    step(u,[input({fire:true}), IDLE_INPUT]);
    tick(u,8);
    assert.ok(u.players[1].hp < u.players[1].stats.maxHp);
  }
});

test('a drawn-out fight can roll heavy equipment without sacrificing the other player’s bolt', () => {
  const w = duel('pistol','sword');
  const draw = (n:number, time:number) => {
    w.nextGunId = n;
    w.time = time;
    return practiceDrop(w,'pistol',()=>0);
  };
  assert.equal(draw(1,1.5),'boost');
  assert.equal(draw(2,4.4),'pistol');
  assert.equal(draw(3,7.99),'pistol');
  assert.equal(draw(3,8.4),'sniper');
  assert.equal(draw(4,11.6),'boost');
  assert.equal(draw(5,14.8),'sniper');
  assert.equal(draw(6,17.2),'pistol');
  w.players[0].boosted = w.players[1].boosted = true;
  assert.notEqual(draw(7,19.6),'boost');
});

test('drop timing ramps up, featured items stay first, boosts are reachable and replay identically', () => {
  function schedule(name: string) {
    const w = makeBattleWorld({...lane, name}, [kit('sniper'), kit('sword')], 611, 1);
    const result: { time: number; kind: GunItem['kind']; x: number }[] = [];
    for (let i = 0; i < 23 / DT; i++) {
      const events = step(w, [IDLE_INPUT, IDLE_INPUT]);
      if (events.some(e => e.t === 'gunSpawn')) {
        const {kind,x} = w.guns[0];
        result.push({time:w.time,kind,x});
        assert.ok(x > 0 && x < COLS * TILE);
        w.guns.length = 0;
      }
    }
    return result;
  }
  const a = schedule('Training');
  assert.deepEqual(a, schedule('Training'));
  assert.equal(a[0].kind, 'boost');
  assert.ok(a[0].time <= 1.6);
  assert.ok(a[1].kind !== 'boost');
  assert.ok(a.length >= 7);
  assert.ok(a.at(-1)!.time - a.at(-2)!.time < a[2].time - a[1].time);
  for (const [name, item] of Object.entries({ Bookends:'shotgun', Footprints:'chainsaw', Turnstile:'uzi', 'High Five':'hammer', 'Trapdoor Derby':'swordShield' })) {
    const sequence = schedule(name);
    assert.equal(sequence[0].kind, item);
    assert.equal(sequence[1].kind, 'boost');
    assert.ok(sequence[1].time < 4);
  }
});
