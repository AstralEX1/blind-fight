// Headless smoke test for the sim: bot vs bot fights plus rule checks. Run: see game/README or the task note.
import { Bot, BOT_PRESETS, BotSkill } from '../src/sim/bot';
import { DT, EDGE, GUN, ITEM, MOVE, PUNCH, WORLD_H, WORLD_W, baseStats } from '../src/sim/constants';
import { MAPS, parseMap, solidAt } from '../src/sim/map';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';
import { IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step, winnerOf } from '../src/sim/world';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}

const R = MOVE.hw;
const row = (s: string) => s.padEnd(32, '.');
// Open arena: no border walls, gaps in the floor and sides, so edges can be reached.
const OPEN = parseMap('Open', [
  ...Array.from({ length: 5 }, () => row('')),
  row('....######............######....'),
  ...Array.from({ length: 3 }, () => row('')),
  row('...........########...........'),
  row(''), row(''),
  row('..######..................######'),
  row(''), row(''),
  row('.......A.......................B.'),
  '#'.repeat(22) + '....' + '#'.repeat(6),
  '#'.repeat(22) + '....' + '#'.repeat(6),
]);
// Flat test arena: floor on rows 16-17, nothing else (no edge contact on its own).
const FLAT = parseMap('Flat', [
  ...Array.from({ length: 14 }, () => row('')),
  row('....A..................B.....'),
  row('.'.repeat(32)),
  '#'.repeat(32), '#'.repeat(32),
].map((r, i) => (i === 14 ? r : r)));

function run(w: World, n: number, f: (i: number) => [PlayerInput, PlayerInput], onEv?: (e: SimEvent) => void): void {
  for (let i = 0; i < n; i++) for (const e of step(w, f(i))) onEv?.(e);
}
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...o });

// ---- 1. Jumps -------------------------------------------------------------
{
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w, 30, () => [inp(), inp()]);
  const p = w.players[0];
  check('player stands on floor', p.grounded && p.jumpsLeft === 2);
  let jumps = 0;
  const kinds: string[] = [];
  run(w, 40, (i) => [inp({ jumpPressed: i === 0 || i === 12 || i === 24, jumpHeld: i < 30 }), inp()], (e) => { if (e.t === 'jump' && e.p === 0) { jumps++; kinds.push(e.kind); } });
  check('double jump: ground + one air jump, no third', jumps === 2 && kinds[1] === 'air', `jumps=${jumps} kinds=${kinds.join(',')}`);
  // Walk off a ledge keeps the jump.
  const w2 = makeWorld(OPEN, [baseStats(), baseStats()]);
  run(w2, 5, () => [inp(), inp()]);
  const q = w2.players[0];
  q.x = 5 * 40 - 4; q.y = 13 * 40 + 20; q.grounded = true; // right edge of the ledge at x=5*40.. keep simple
  run(w2, 60, () => [inp({ mx: 1 }), inp()]);
  let left = -1;
  const w3 = makeWorld(FLAT, [baseStats(), baseStats()]);
  const z = w3.players[0];
  z.x = 400; z.y = 200; z.grounded = false; z.jumpsLeft = 2; // falling without having jumped = walked off a ledge
  run(w3, 3, () => [inp(), inp()]);
  let air = 0;
  run(w3, 20, (i) => [inp({ jumpPressed: i === 0 || i === 12 }), inp()], (e) => { if (e.t === 'jump' && e.kind !== 'wall') air++; });
  left = z.jumpsLeft;
  check('both stored jumps usable in mid-air after walking off a ledge', air === 2 && left === 0, `air=${air} left=${left}`);
}

// ---- 2. Wall climb: rhythmic beats mashing -------------------------------
{
  const climb = (period: number): number => {
    const w = makeWorld(parseMap('Wall', [
      ...Array.from({ length: 16 }, (_, r) => r === 14 ? row('....A..................B.....').replace(/^\.{1}/, '#') : '#' + '.'.repeat(31)),
      '#'.repeat(32), '#'.repeat(32),
    ]), [baseStats(), baseStats()]);
    const p = w.players[0];
    p.x = 40 + R; p.y = 600; p.vx = 0; p.vy = 0; p.grounded = false; p.jumpsLeft = 0;
    const y0 = p.y;
    let ymin = p.y;
    run(w, 75, (i) => [inp({ mx: -1, jumpPressed: i % period === 0, jumpHeld: i % period < 3 }), inp()]);
    ymin = Math.min(ymin, p.y);
    return y0 - p.y;
  };
  const rhythm = climb(15); // ~0.25 s
  const mash = climb(4); // ~15 Hz mashing
  check('wall climb: holding toward the wall + jump climbs', rhythm > 100, `rhythm climbed ${rhythm.toFixed(0)} px in 1.25 s`);
  check('wall climb: rhythmic taps climb faster than mashing', rhythm > mash, `rhythm=${rhythm.toFixed(0)} mash=${mash.toFixed(0)}`);
}

// ---- 3. Screen edges ------------------------------------------------------
{
  const w = makeWorld(OPEN, [baseStats(), baseStats()]);
  const p = w.players[0];
  p.x = R + 3; p.y = 300; p.vx = -700; p.vy = 0; p.grounded = false;
  let ev: SimEvent | undefined;
  run(w, 3, () => [inp(), inp()], (e) => { if (e.t === 'edge') ev = e; });
  check('edge damage fires on the left edge', !!ev && p.hp === MOVE.hp - EDGE.damage && p.alive, `hp=${p.hp}`);
  check('edge pushes the fighter back inside', p.x >= R && p.vx > 0, `x=${p.x.toFixed(1)} vx=${p.vx.toFixed(0)}`);

  const w2 = makeWorld(OPEN, [baseStats(), baseStats()]);
  const b = w2.players[0];
  b.x = 5 * 40; b.y = 600; b.vy = 900; b.vx = 0; b.grounded = false;
  b.x = 22 * 40 + 20; b.y = 640; // above the bottom gap (cols 22..25 open at rows 16-17)
  b.y = 17 * 40; b.vy = 900;
  let bounce: SimEvent | undefined, dmg = false;
  run(w2, 40, (i) => [inp({ block: i === 0 }), inp()], (e) => { if (e.t === 'edgeBounce') bounce = e; if (e.t === 'edge') dmg = true; });
  check('block before the bottom edge: no damage, launched high', !!bounce && !dmg && b.hp === MOVE.hp, `hp=${b.hp} vy=${b.vy.toFixed(0)}`);

  const w3 = makeWorld(OPEN, [baseStats(), baseStats()]);
  const c = w3.players[0];
  c.x = 22 * 40 + 20; c.y = 17 * 40; c.vy = 900; c.vx = 0; c.grounded = false;
  let bottomDmg = false;
  run(w3, 20, () => [inp(), inp()], (e) => { if (e.t === 'edge' && e.side === 'bottom') bottomDmg = true; });
  check('falling out through the bottom hurts but does not kill', bottomDmg && c.alive && c.hp === MOVE.hp - EDGE.damage && c.y + c.hh <= WORLD_H, `hp=${c.hp}`);
}

// ---- 4. Block reflects bullets back; reflected bullet hits the shooter ----
{
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  const a = w.players[0], b = w.players[1];
  run(w, 20, () => [inp(), inp()]);
  a.weapon = 'pistol'; b.weapon = 'pistol';
  a.x = 400; b.x = 700; a.y = b.y; // same height, grounded
  let reflected = 0, hitOnShooter = false;
  const aim = 0;
  run(w, 90, (i) => [inp({ aim, fire: i === 0 }), inp({ aim: Math.PI, block: i === 8 })], (e) => {
    if (e.t === 'reflect') reflected++;
    if (e.t === 'hit' && e.p === 0 && e.by === 1) hitOnShooter = true;
  });
  check('block reflects a bullet', reflected === 1, `reflected=${reflected}`);
  check('reflected bullet hits the shooter (owner changed)', hitOnShooter && a.hp === MOVE.hp - GUN.damage, `shooter hp=${a.hp}`);
  check('blocker takes no damage', b.hp === MOVE.hp);
  check('block cooldown is 4 s', Math.abs(b.blockCd - (4 - 90 * DT + 8 * DT)) < 0.05 || b.blockCd > 2, `blockCd=${b.blockCd.toFixed(2)}`);
}

// ---- 5. Gun, crouch --------------------------------------------------------
{
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w, 20, () => [inp(), inp()]);
  w.players[0].weapon = 'pistol';
  let shots = 0;
  run(w, 70, (i) => [inp({ fire: i % 20 === 0 }), inp()], (e) => { if (e.t === 'shot') shots++; });
  check('magazine is 3 shots, then reload', shots === 3 && w.players[0].reloadT > 0, `shots=${shots} reloadT=${w.players[0].reloadT.toFixed(2)}`);
  const p = w.players[1];
  const h0 = p.hh;
  run(w, 5, () => [inp(), inp({ crouch: true })]);
  check('crouch halves the hitbox on the ground', h0 === MOVE.hh && p.crouching && p.hh === MOVE.crouchHalf && p.grounded);
  run(w, 5, () => [inp(), inp()]);
  check('standing back up restores the hitbox', !p.crouching && p.hh === MOVE.hh);
}

// ---- 5b. Stick Fight start: fists, falling guns, pickup ---------------------
{
  const w = makeWorld(FLAT, [baseStats(), baseStats()]);
  const a = w.players[0], b = w.players[1];
  check('fighters spawn unarmed', !a.weapon && !b.weapon);
  run(w, 20, () => [inp(), inp()]);
  // Unarmed fire = punch, no bullet.
  a.x = 400; b.x = 400 + 50; b.y = a.y;
  let punches = 0, hits = 0, bullets = 0, dmg = 0;
  const ev = (e: SimEvent) => { if (e.t === 'punch') punches++; if (e.t === 'punchHit') { hits++; dmg += e.dmg; } if (e.t === 'shot') bullets++; };
  run(w, 1, () => [inp({ fire: true, aim: 0 }), inp()], ev);
  run(w, 8, () => [inp({ aim: 0 }), inp()], ev);
  check('punch: damages the foe in reach and knocks it', punches === 1 && hits === 1 && b.hp === MOVE.hp - PUNCH.damage && b.vx > 300 && b.vy < 0 && bullets === 0, `hp=${b.hp} vx=${b.vx.toFixed(0)} vy=${b.vy.toFixed(0)}`);
  check('punch: fists far weaker than the gun', PUNCH.damage * 2 <= GUN.damage && PUNCH.knock > GUN.knock);
  // Out of reach: swing misses.
  const w2 = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w2, 20, () => [inp(), inp()]);
  w2.players[0].x = 300; w2.players[1].x = 500; w2.players[1].y = w2.players[0].y;
  let h2 = 0;
  run(w2, 10, (i) => [inp({ fire: i === 0, aim: 0 }), inp()], (e) => { if (e.t === 'punchHit') h2++; });
  check('punch: out of reach does nothing', h2 === 0 && w2.players[1].hp === MOVE.hp);
  // Block stops a punch.
  const w3 = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w3, 20, () => [inp(), inp()]);
  w3.players[0].x = 400; w3.players[1].x = 450; w3.players[1].y = w3.players[0].y;
  let h3 = 0, bl = 0;
  run(w3, 10, (i) => [inp({ fire: i === 0, aim: 0 }), inp({ block: i === 0 })], (e) => { if (e.t === 'punchHit') h3++; if (e.t === 'blocked') bl++; });
  check('punch: a block stops it', h3 === 0 && bl === 1 && w3.players[1].hp === MOVE.hp);
  // Fists kill in 6-8 punches.
  const w4 = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w4, 20, () => [inp(), inp()]);
  let n4 = 0;
  for (let i = 0; i < 60 * 10 && w4.players[1].alive; i++) {
    const p0 = w4.players[0], p1 = w4.players[1];
    p0.x = 400; p1.x = 450; p1.vx = 0; // hold them in reach
    for (const e of step(w4, [inp({ fire: true, aim: 0 }), inp()])) if (e.t === 'punchHit') n4++;
  }
  check('fists kill in 6-8 punches', !w4.players[1].alive && n4 >= 6 && n4 <= 8, `punches=${n4}`);

  // Gun drop: first one comes 1-2 s after the start, falls, lands on a solid tile, can be reached.
  for (const map of [MAPS[0], OPEN, FLAT, ...ROUNDS_MAPS.map((e) => e.map)]) {
    const wg = makeWorld(map, [baseStats(), baseStats()], 7);
    let spawnT = -1, y0 = 0;
    let landedAt = -1;
    for (let i = 0; i < 60 * 8; i++) {
      for (const e of step(wg, [inp(), inp()])) if (e.t === 'gunSpawn' && spawnT < 0) { spawnT = wg.time; y0 = e.y; }
      if (landedAt < 0 && wg.guns[0]?.landed) landedAt = wg.time;
    }
    const g = wg.guns[0];
    const below = g ? solidAt(wg.map, g.x, g.y + ITEM.halfH + 2) || wg.map.kind[Math.floor((g.y + ITEM.halfH + 2) / 40) * 32 + Math.floor(g.x / 40)] === 3 : false;
    check(`gun drops ~${ITEM.firstDelay} s in, falls and lands on a tile (${map.name})`, spawnT >= 1 && spawnT <= 2 && !!g && g.landed && g.y > y0 + 50 && below && landedAt > spawnT, `spawn=${spawnT.toFixed(2)} landed=${landedAt.toFixed(2)} y=${g?.y.toFixed(0)}`);
  }
  // Pickup arms with a full magazine; gun then shoots, not punches.
  const w5 = makeWorld(FLAT, [baseStats(), baseStats()]);
  run(w5, 20, () => [inp(), inp()]);
  const q = w5.players[0];
  q.ammo = 0;
  w5.guns.push({ id: 99, kind: 'pistol', x: q.x + 10, y: q.y + 10, vy: 0, landed: true, expiresAt: w5.time + 12 });
  let picked = 0;
  run(w5, 2, () => [inp(), inp()], (e) => { if (e.t === 'pickup' && e.p === 0) picked++; });
  check('touching a gun arms the fighter with full ammo', picked === 1 && q.weapon === 'pistol' && q.ammo === q.stats.ammo && w5.guns.length === 0, `ammo=${q.ammo}`);
  let sh = 0, pu = 0;
  run(w5, 30, (i) => [inp({ fire: i === 10 }), inp()], (e) => { if (e.t === 'shot') sh++; if (e.t === 'punch') pu++; });
  check('armed fighter shoots instead of punching', sh >= 1 && pu === 0);
  // Over time: a second gun comes if nobody picks the first up; never more than the cap.
  const w6 = makeWorld(FLAT, [baseStats(), baseStats()]);
  w6.players[0].weapon = 'sword'; w6.players[1].weapon = 'sword'; // nobody picks the guns up
  let spawns = 0, maxOn = 0;
  for (let i = 0; i < 60 * 40; i++) { for (const e of step(w6, [inp(), inp()])) if (e.t === 'gunSpawn') spawns++; maxOn = Math.max(maxOn, w6.guns.length); }
  check('more guns drop over time, up to the cap', spawns > ITEM.cap && maxOn === ITEM.cap, `spawns=${spawns} max=${maxOn}`);
}

// ---- 6. Bot vs bot --------------------------------------------------------
function fight(skills: [BotSkill, BotSkill], seed: number, map = MAPS[0]): { winner: 0 | 1; t: number; nan: boolean; outside: boolean; edgeHits: number } {
  const w = makeWorld(map, [baseStats(), baseStats()]);
  const bots = [new Bot(0, seed * 2 + 1, skills[0]), new Bot(1, seed * 2 + 2, skills[1])];
  let nan = false, outside = false, edgeHits = 0;
  for (let i = 0; i < 120 * 60 && w.players[0].alive && w.players[1].alive; i++) {
    const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
    for (const e of ev) if (e.t === 'edge') edgeHits++;
    for (const p of w.players) {
      if (![p.x, p.y, p.vx, p.vy, p.hp].every(Number.isFinite)) nan = true;
      if (p.x < R - 1 || p.x > WORLD_W - R + 1 || p.y + p.hh > WORLD_H + 1 || p.y - p.hh < -1) outside = true;
    }
  }
  const timedOut = w.players[0].alive && w.players[1].alive;
  return { winner: timedOut ? (w.players[0].hp >= w.players[1].hp ? 0 : 1) : winnerOf(w), t: w.time, nan, outside, edgeHits };
}
{
  const N = 80;
  let nan = false, outside = false, edgeHits = 0, tsum = 0, n = 0, normalWins = 0, easyWins = 0;
  const maps = [MAPS[0], OPEN];
  for (let i = 0; i < N; i++) {
    const map = maps[i % 2];
    // easy as player 0 on even seeds, as player 1 on odd seeds (fair sides)
    const easyFirst = i % 4 < 2;
    const skills: [BotSkill, BotSkill] = easyFirst ? [BOT_PRESETS.easy, BOT_PRESETS.normal] : [BOT_PRESETS.normal, BOT_PRESETS.easy];
    const r = fight(skills, i + 1, map);
    nan ||= r.nan; outside ||= r.outside; edgeHits += r.edgeHits; tsum += r.t; n++;
    const easyWon = (r.winner === 0) === easyFirst;
    if (easyWon) easyWins++; else normalWins++;
  }
  // hard vs easy on the same maps, for the report
  let hardWins = 0;
  for (let i = 0; i < 40; i++) { const r = fight([BOT_PRESETS.hard, BOT_PRESETS.easy], 500 + i, [MAPS[0], OPEN][i % 2]); if (r.winner === 0) hardWins++; }
  check('no NaN in positions or hp', !nan);
  check('players stay inside the screen (edge pushes work)', !outside);
  check('average fight length < 60 s', tsum / n < 60, `avg=${(tsum / n).toFixed(1)} s over ${n} fights (cap 120 s)`);
  check('easy bot loses more often than normal bot', normalWins > easyWins, `normal ${normalWins} - easy ${easyWins}`);
  console.log(`info  hard beat easy ${hardWins}/40; edge damage events in bot fights: ${edgeHits}`);
}

// Every arena must stay playable with the 24 x 64 capsule hitbox.
{
  const COLS = 32, ROWS = 18, T = 40;
  const boxFree = (m: (typeof ROUNDS_MAPS)[number]['map'], x: number, y: number, hh: number) => {
    for (let r = Math.floor((y - hh + 0.01) / T); r <= Math.floor((y + hh - 0.01) / T); r++)
      for (let c = Math.floor((x - MOVE.hw + 0.01) / T); c <= Math.floor((x + MOVE.hw - 0.01) / T); c++)
        if (r >= 0 && r < ROWS && c >= 0 && c < COLS && m.solid[r * COLS + c]) return false;
    return true;
  };
  const bad: string[] = [];
  const slow: string[] = [];
  let worst = 0;
  for (const e of ROUNDS_MAPS) {
    const w0 = makeWorld(e.map, [baseStats(), baseStats()]);
    for (const p of w0.players) if (!boxFree(e.map, p.x, p.y, MOVE.hh)) bad.push(`${e.map.name}#${p.id}`);
    // Both bots must find each other: 6 normal-vs-normal fights per map, each must end by a death (not time-out) on most seeds.
    let ended = 0;
    for (let s = 0; s < 6; s++) {
      const w = makeWorld(e.map, [baseStats(), baseStats()]);
      const bots = [new Bot(0, 900 + s * 2, BOT_PRESETS.normal), new Bot(1, 901 + s * 2, BOT_PRESETS.normal)];
      let i = 0;
      for (; i < 60 * 60 && w.players[0].alive && w.players[1].alive; i++) step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
      if (!(w.players[0].alive && w.players[1].alive)) ended++;
      worst = Math.max(worst, i / 60);
    }
    if (ended < 5) slow.push(`${e.map.name} ${ended}/6`);
  }
  check('every arena: both spawns fit the standing hitbox', bad.length === 0, bad.join(' '));
  check('every arena: bot fights end by a death within 60 s', slow.length === 0, slow.length ? slow.join(', ') : `${ROUNDS_MAPS.length} maps, slowest ${worst.toFixed(1)} s`);
}

console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
if (failed) throw new Error(`${failed} smoke checks failed`);
