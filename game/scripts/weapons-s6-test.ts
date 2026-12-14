// Run from game: npm run test:weapons  (tsx --test scripts/weapons-s6-test.ts)
// S6 weapons: deterministic per-weapon checks on a flat lab lane, plus bot pickup/use and a 30 s NaN soak.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseStats, COLS, DT, S6, WEAPONS, type WeaponId } from '../src/sim/constants';
import { makeBattleWorld } from '../src/sim/fight-runner';
import { parseMap } from '../src/sim/map';
import { IDLE_INPUT, step, type GunItem, type PlayerInput, type SimEvent, type World } from '../src/sim/world';
import { Bot, BOT_NORMAL, BOT_PRESETS } from '../src/sim/bot';
import { shoulderY } from '../src/sim/weapons';

const S6_IDS = ['club', 'charm', 'phalanx', 'venom', 'axe', 'flail', 'storm', 'summoner', 'halberd', 'crossbow'] as const satisfies readonly WeaponId[];
const lane = parseMap('S6 lab', [
  ...Array(14).fill('.'.repeat(COLS)), '....A......................B....', '#'.repeat(COLS),
], { fallOut: true });
const input = (i: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...i });
const ticks = (s: number) => Math.round(s / DT);

function world(seed = 911): World {
  const w = makeBattleWorld(lane, [baseStats(), baseStats()], seed, 1);
  w.nextGunT = Infinity;
  for (let i = 0; i < 30; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
  return w;
}
function give(w: World, kind: GunItem['kind'], seat: 0 | 1 = 0): void {
  const { x, y } = w.players[seat];
  w.guns.push({ kind, x, y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 10 });
  step(w, [IDLE_INPUT, IDLE_INPUT]);
  assert.equal(w.players[seat].weapon, kind);
  for (let i = 0; i < 20 && w.players[seat].cooldown > 1e-9; i++) step(w, [IDLE_INPUT, IDLE_INPUT]);
}
/** Foe stands `gap` px to the right of seat 0, both still. */
function place(w: World, gap: number): void {
  const [a, b] = w.players;
  b.x = a.x + gap; b.y = a.y; b.vx = b.vy = 0; a.vx = a.vy = 0; a.aim = 0;
}
function run(w: World, n: number, a: (t: number) => PlayerInput = () => IDLE_INPUT, b: (t: number) => PlayerInput = () => IDLE_INPUT): SimEvent[] {
  const all: SimEvent[] = [];
  for (let t = 1; t <= n; t++) all.push(...step(w, [a(t), b(t)]));
  return all;
}
const press = (aim: number) => (t: number) => input({ fire: t === 1, aim });
/** How many ticks bullets of `kind` stay in the world (counted from now). */
function lifetime(w: World, kind: string, max: number, a?: (t: number) => PlayerInput, b?: (t: number) => PlayerInput): { seen: number; first: number; last: number } {
  let seen = 0, first = -1, last = -1;
  for (let t = 1; t <= max; t++) {
    step(w, [a?.(t) ?? IDLE_INPUT, b?.(t) ?? IDLE_INPUT]);
    if (w.bullets.some(x => x.kind === kind)) { seen++; if (first < 0) first = t; last = t; }
  }
  return { seen, first, last };
}

test('only hammer, club and axe carry the armour flag', () => {
  const armoured = Object.entries(WEAPONS).filter(([, a]) => a.armour).map(([k]) => k).sort();
  assert.deepEqual(armoured, ['axe', 'club', 'hammer']);
});

test('club and axe swings deal their listed damage', () => {
  for (const kind of ['club', 'axe'] as const) {
    const w = world();
    give(w, kind);
    place(w, 40);
    const foe = w.players[1], hp = foe.hp;
    const ev = run(w, 40, press(0));
    const hit = ev.find((e): e is Extract<SimEvent, { t: 'punchHit' }> => e.t === 'punchHit' && e.by === 0);
    assert.ok(hit, `${kind} landed`);
    assert.ok(Math.abs(hit.dmg - WEAPONS[kind].damage) < 1e-6, `${kind} dmg ${hit.dmg}`);
    assert.ok(Math.abs(hp - foe.hp - WEAPONS[kind].damage) < 1e-6 || !foe.alive, `${kind} hp ${hp} -> ${foe.hp}`);
  }
});

test('the axe bites through a block for its pierce share', () => {
  const w = world();
  give(w, 'axe');
  place(w, 40);
  const foe = w.players[1], hp = foe.hp;
  const ev = run(w, 40, press(0), t => input({ block: t === 3 }));
  assert.ok(ev.some(e => e.t === 'blocked'));
  const bite = WEAPONS.axe.damage * WEAPONS.axe.pierce!;
  assert.ok(Math.abs(hp - foe.hp - bite) < 1e-6, `bite ${hp - foe.hp}, expected ${bite}`);
});

test("Mender's Charm heals by its listed amount and deals no damage", () => {
  const w = world();
  give(w, 'charm');
  place(w, 40);
  const [me, foe] = w.players;
  me.hp = 40;
  const foeHp = foe.hp;
  const ev = run(w, ticks(WEAPONS.charm.windup! + 0.2), press(0));
  const heal = ev.find(e => e.t === 'heal' && e.p === 0);
  assert.ok(heal, 'heal event');
  assert.ok(Math.abs(me.hp - (40 + WEAPONS.charm.heal!)) < 1e-6, `hp ${me.hp}`);
  assert.equal(foe.hp, foeHp);
  // A hit during the channel wastes it.
  const w2 = world();
  give(w2, 'charm');
  give(w2, 'pistol', 1);
  place(w2, 200);
  w2.players[0].hp = 40;
  const ev2 = run(w2, ticks(WEAPONS.charm.windup! + 0.2), press(0), t => input({ fire: t === 1, aim: Math.PI }));
  assert.ok(!ev2.some(e => e.t === 'heal' && e.p === 0), 'channel broken by a shot');
});

test('phalanx front guard: frontal shots and swings are cut, rear hits are full', () => {
  for (const [facing, front] of [[Math.PI, true], [0, false]] as const) {
    const w = world();
    give(w, 'pistol');
    give(w, 'phalanx', 1);
    place(w, 120);
    const foe = w.players[1], hp = foe.hp;
    const ev = run(w, 20, press(0), () => input({ aim: facing }));
    const hit = ev.find(e => e.t === 'hit' && e.p === 1);
    assert.ok(hit && hit.t === 'hit', 'shot landed');
    const full = WEAPONS.pistol.damage;
    assert.ok(Math.abs(hp - foe.hp - (front ? full * WEAPONS.phalanx.guard! : full)) < 1e-6, `facing ${facing}: ${hp - foe.hp}`);
    assert.equal(ev.some(e => e.t === 'guard'), front);
  }
  for (const [facing, front] of [[Math.PI, true], [0, false]] as const) {
    const w = world();
    give(w, 'sword');
    give(w, 'phalanx', 1);
    place(w, 40);
    const foe = w.players[1], hp = foe.hp;
    const ev = run(w, 30, press(0), () => input({ aim: facing }));
    assert.ok(ev.some(e => e.t === 'punchHit' && e.by === 0), 'swing landed');
    const full = WEAPONS.sword.damage;
    assert.ok(Math.abs(hp - foe.hp - (front ? full * WEAPONS.phalanx.meleeGuard! : full)) < 1e-6, `melee facing ${facing}: ${hp - foe.hp}`);
  }
});

test('venom pouch bursts into a cloud that lasts S6.cloudLife and burns only the rival', () => {
  const w = world();
  give(w, 'venom');
  place(w, 700); // out of the pouch's reach: it lands on the floor
  run(w, 1, press(-0.3));
  assert.ok(w.bullets.some(b => b.kind === 'pouch'), 'pouch in flight');
  let burstT = -1;
  for (let t = 1; t <= ticks(3) && burstT < 0; t++) {
    step(w, [IDLE_INPUT, IDLE_INPUT]);
    if (w.bullets.some(b => b.kind === 'cloud')) burstT = t;
  }
  assert.ok(burstT > 0, 'cloud formed');
  const cloud = w.bullets.find(b => b.kind === 'cloud')!;
  // Owner stands inside: immune. Then the rival walks in: burns.
  const [me, foe] = w.players;
  me.x = cloud.x; foe.x = cloud.x + 10; foe.y = me.y = cloud.y - 10;
  const meHp = me.hp, foeHp = foe.hp;
  const left = lifetime(w, 'cloud', ticks(4));
  assert.ok(Math.abs(left.seen + 1 - ticks(S6.cloudLife)) <= 2, `cloud ticks ${left.seen + 1}, expected ${ticks(S6.cloudLife)}`);
  assert.equal(me.hp, meHp, 'owner immune');
  assert.ok(foe.hp < foeHp, 'rival burned');
});

test('storm column: warning, then active for its life; hits a rival standing in it', () => {
  const probe = world();
  place(probe, 160);
  const [me, foe] = probe.players;
  // The column lands where the aim ray meets the floor, so aim just under the rival's feet.
  const aim = Math.atan2(foe.y + foe.hh + 4 - shoulderY(me), foe.x - me.x);
  let hits = 0, firstHit = -1;
  const w2 = world();
  give(w2, 'storm');
  place(w2, 160);
  const ev: SimEvent[] = [];
  const hp = w2.players[1].hp;
  let present = 0;
  for (let t = 1; t <= ticks(3); t++) {
    const e = step(w2, [press(aim)(t), IDLE_INPUT]);
    w2.players[1].x = w2.players[0].x + 160; w2.players[1].vx = 0;
    if (w2.bullets.some(b => b.kind === 'storm')) present++;
    for (const x of e) if (x.t === 'hit' && x.p === 1) { hits++; if (firstHit < 0) firstHit = t; }
    ev.push(...e);
  }
  assert.ok(Math.abs(present - ticks(WEAPONS.storm.life)) <= 2, `storm ticks ${present}, expected ${ticks(WEAPONS.storm.life)}`);
  assert.ok(firstHit >= ticks(S6.stormWarn), `first hit ${firstHit} after warning ${ticks(S6.stormWarn)}`);
  assert.ok(hits >= 5, `storm hits ${hits}`);
  assert.ok(w2.players[1].hp < hp, 'rival hurt');
  // A blocking rival is immune.
  const w3 = world();
  give(w3, 'storm');
  place(w3, 160);
  const hp3 = w3.players[1].hp;
  for (let t = 1; t <= ticks(1); t++) {
    w3.players[1].blockT = 1;
    step(w3, [press(aim)(t), IDLE_INPUT]);
    w3.players[1].x = w3.players[0].x + 160;
  }
  assert.equal(w3.players[1].hp, hp3, 'block makes the rival immune');
});

test('flail whirls for its life and strikes a close rival', () => {
  const w = world();
  give(w, 'flail');
  place(w, 50);
  const hp = w.players[1].hp;
  let present = 0;
  for (let t = 1; t <= ticks(2); t++) {
    step(w, [press(0)(t), IDLE_INPUT]);
    w.players[1].x = w.players[0].x + 50; w.players[1].vx = 0;
    if (w.bullets.some(b => b.kind === 'flail')) present++;
  }
  assert.ok(Math.abs(present - ticks(WEAPONS.flail.life)) <= 2, `flail ticks ${present}`);
  assert.ok(hp - w.players[1].hp >= WEAPONS.flail.damage - 1e-6, `flail damage ${hp - w.players[1].hp}`);
});

test('summoner raises two minions that expire after their life', () => {
  const w = world();
  give(w, 'summoner');
  place(w, 700);
  step(w, [press(0)(1), IDLE_INPUT]);
  assert.equal(w.bullets.filter(b => b.kind === 'minion').length, 2);
  let present = 0;
  for (let t = 1; t <= ticks(5); t++) {
    // Keep the rival far away so nothing kills the minions early.
    step(w, [IDLE_INPUT, IDLE_INPUT]);
    w.players[1].x = w.players[0].x + 700; w.players[1].vx = 0; w.players[1].hp = w.players[1].stats.maxHp;
    if (w.bullets.some(b => b.kind === 'minion')) present++;
  }
  assert.ok(present > 0 && Math.abs(present + 1 - ticks(WEAPONS.summoner.life)) <= 3, `minion ticks ${present + 1}, expected ${ticks(WEAPONS.summoner.life)}`);
  // A block destroys a minion on touch.
  const w2 = world();
  give(w2, 'summoner');
  place(w2, 160);
  const hp = w2.players[1].hp;
  const ev: SimEvent[] = [];
  for (let t = 1; t <= ticks(2); t++) {
    w2.players[1].blockT = 1;
    ev.push(...step(w2, [press(0)(t), IDLE_INPUT]));
  }
  assert.equal(w2.players[1].hp, hp);
  assert.ok(ev.some(e => e.t === 'blocked'), 'minion blocked');
  assert.equal(w2.bullets.filter(b => b.kind === 'minion').length, 0, 'blocked minions are gone');
});

test('the halberd reaches farther than any other melee weapon and its hook pulls the rival in', () => {
  const melee = Object.entries(WEAPONS).filter(([k, a]) => a.projectile === null && k !== 'halberd').map(([, a]) => a.reach ?? 0);
  assert.ok(WEAPONS.halberd.reach! > Math.max(...melee), `halberd reach ${WEAPONS.halberd.reach} vs ${Math.max(...melee)}`);
  const w = world();
  give(w, 'halberd');
  place(w, 100);
  const me = w.players[0], foe = w.players[1], hp = foe.hp;
  const ev = run(w, 40, press(0));
  const hit = ev.find((e): e is Extract<SimEvent, { t: 'punchHit' }> => e.t === 'punchHit' && e.by === 0);
  assert.ok(hit, 'halberd landed at 100 px');
  assert.ok(Math.abs(hp - foe.hp - WEAPONS.halberd.damage) < 1e-6, `halberd dmg ${hp - foe.hp}`);
  // Measure the pull right after the hit: the rival moves toward the wielder, never away.
  const w2 = world();
  give(w2, 'halberd');
  place(w2, 100);
  let gap0 = NaN, minGap = Infinity, pulledVx = NaN;
  for (let t = 1; t <= 40; t++) {
    const e = step(w2, [press(0)(t), IDLE_INPUT]);
    if (e.some(x => x.t === 'punchHit' && x.by === 0)) { pulledVx = w2.players[1].vx; gap0 = w2.players[1].x - w2.players[0].x; }
    if (!Number.isNaN(gap0)) minGap = Math.min(minGap, w2.players[1].x - w2.players[0].x);
  }
  assert.ok(pulledVx < 0, `rival vx after hook ${pulledVx}`);
  assert.ok(minGap < gap0 - 20, `pulled from ${gap0.toFixed(1)} to ${minGap.toFixed(1)}`);
  assert.ok(me.alive && Number.isFinite(minGap));
});

test('a crossbow bolt flies, ignores a front guard and pins the rival', () => {
  const w = world();
  give(w, 'crossbow');
  place(w, 300);
  const foe = w.players[1];
  foe.weapon = 'swordShield'; foe.ammo = WEAPONS.swordShield.ammo; foe.aim = Math.PI; // facing the shooter
  const hp = foe.hp;
  let pinnedAt = -1;
  const ev: SimEvent[] = [];
  for (let t = 1; t <= 40 && pinnedAt < 0; t++) {
    ev.push(...step(w, [press(0)(t), IDLE_INPUT]));
    if (t === 1) assert.equal(w.bullets.filter(b => b.kind === 'bolt').length, 1, 'one bolt per shot');
    if (ev.some(e => e.t === 'hit' && e.p === 1)) pinnedAt = t;
  }
  assert.ok(pinnedAt > 0, 'bolt hit');
  assert.ok(!ev.some(e => e.t === 'guard' && e.p === 1), 'the shield guard does not cut a bolt');
  assert.ok(Math.abs(hp - foe.hp - WEAPONS.crossbow.damage) < 1e-6, `bolt dmg ${hp - foe.hp}`);
  assert.ok(foe.lockT >= S6.boltPin - DT * 2, `lockT ${foe.lockT}`);
  // While pinned, holding a direction barely moves the rival.
  const x0 = foe.x;
  run(w, ticks(S6.boltPin) - 2, () => IDLE_INPUT, () => input({ mx: -1 }));
  assert.ok(Math.abs(foe.x - x0) < 20, `pinned drift ${Math.abs(foe.x - x0).toFixed(1)} px`);
  // The long reload: no second shot before the cooldown runs out.
  const w2 = world();
  give(w2, 'crossbow');
  place(w2, 600);
  const shots = run(w2, ticks(WEAPONS.crossbow.cooldown) - 2, () => input({ fire: true, aim: 0 })).filter(e => e.t === 'shot' && e.p === 0).length;
  assert.equal(shots, 1);
});

test('the bot picks up and uses each new weapon', () => {
  const report: string[] = [];
  for (const kind of S6_IDS) {
    let picked = 0, used = 0;
    for (const seed of [1, 2, 3, 4]) {
      const w = world(seed);
      const bot = new Bot(0, seed, BOT_NORMAL), foe = new Bot(1, seed + 99, BOT_PRESETS.easy);
      const g = w.players[0];
      w.guns.push({ kind, x: g.x + 120, y: g.y, id: w.nextGunId++, landed: false, vy: 0, expiresAt: w.time + 20 });
      for (let i = 0; i < ticks(12) && w.players.every(p => p.alive); i++) {
        if (kind === 'charm' && w.players[0].weapon === 'charm') w.players[0].hp = Math.min(w.players[0].hp, 40);
        const ev = step(w, [bot.think(w, DT), foe.think(w, DT)]);
        for (const e of ev) {
          if (e.t === 'pickup' && e.p === 0 && e.weapon === kind) picked++;
          if (((e.t === 'punch' || e.t === 'shot') && e.p === 0 && e.weapon === kind) || (kind === 'charm' && e.t === 'heal' && e.p === 0)) used++;
        }
      }
    }
    report.push(`${kind} ${picked}/4 used ${used}`);
    assert.ok(picked >= 3, `${kind}: picked ${picked}/4`);
    assert.ok(used > 0, `${kind}: never used`);
  }
  console.log('bot S6:', report.join(', '));
});

test('a bot holding each new weapon for 30 s of sim never produces NaN', () => {
  const finite = (...v: number[]) => v.every(Number.isFinite);
  for (const kind of S6_IDS) {
    let simT = 0, round = 0;
    while (simT < 30) {
      const w = world(100 + round);
      const bot = new Bot(0, 7 + round, BOT_PRESETS.hard), foe = new Bot(1, 50 + round, BOT_NORMAL);
      round++;
      for (let i = 0; i < ticks(30) && simT < 30 && w.players.every(p => p.alive); i++) {
        const me = w.players[0];
        if (me.weapon !== kind) { me.weapon = kind; me.ammo = WEAPONS[kind].ammo; me.usingStarter = false; }
        if (kind === 'charm' && i % ticks(3) === 0) me.hp = Math.min(me.hp, me.stats.maxHp * 0.5);
        const a = bot.think(w, DT), b = foe.think(w, DT);
        assert.ok(finite(a.aim, a.mx, b.aim, b.mx), `${kind}: NaN input at ${simT.toFixed(2)}s`);
        step(w, [a, b]);
        simT += DT;
        for (const p of w.players) assert.ok(finite(p.x, p.y, p.vx, p.vy, p.aim, p.hp), `${kind}: NaN player ${p.id} at ${simT.toFixed(2)}s`);
        for (const x of w.bullets) assert.ok(finite(x.x, x.y, x.vx, x.vy), `${kind}: NaN ${x.kind} at ${simT.toFixed(2)}s`);
      }
    }
  }
});
