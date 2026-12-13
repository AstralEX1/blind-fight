import assert from 'node:assert/strict';
import { baseStats, COLS, DT, GUN, magazine, PUNCH, ROWS, TILE, type WeaponId } from '../src/sim/constants';
import { lineOfSight, parseMap, withRules } from '../src/sim/map';
import { IDLE_INPUT, makeWorld, step, type PlayerInput, type SimEvent, type World } from '../src/sim/world';
import { shoulderY } from '../src/sim/weapons';
import * as aimAssist from '../src/sim/aim-assist';

const rows = Array.from({ length: ROWS }, () => '.'.repeat(COLS));
rows[4] = `A${'.'.repeat(COLS - 2)}B`;
const template = withRules(parseMap('aim assist lab', rows), { gravity: 0 });
const stepWithAssist = step;

const touchPolicy = (aimAssist as unknown as Record<string, unknown>).canApplyTrackpadAssist;
assert.equal(typeof touchPolicy, 'function', 'trackpad assist must have a touch-input policy');
const canApplyTrackpadAssist = touchPolicy as (enabled: boolean, touchAimActive: boolean) => boolean;
assert.equal(canApplyTrackpadAssist(false, false), false, 'assist stays disabled when its checkbox is off');
assert.equal(canApplyTrackpadAssist(true, false), true, 'assist applies to an enabled pointer-mode attack');
assert.equal(canApplyTrackpadAssist(true, true), false, 'assist does not modify an active touch-stick attack');
console.log('PASS  trackpad assist requires a checked option and non-touch aim input');
const touchPointerPolicy = (aimAssist as unknown as Record<string, unknown>).shouldSuppressTouchPointer;
assert.equal(typeof touchPointerPolicy, 'function', 'coarse-device input must distinguish touch from mouse pointers');
const shouldSuppressTouchPointer = touchPointerPolicy as (isTouchDevice: boolean, pointerWasTouch: boolean) => boolean;
assert.equal(shouldSuppressTouchPointer(true, true), true, 'touch taps stay out of mouse fire input');
assert.equal(shouldSuppressTouchPointer(true, false), false, 'mouse input remains available on a touch-primary hybrid');
assert.equal(shouldSuppressTouchPointer(false, true), false, 'desktop mouse input is not suppressed');
const pointerAngleFunction = (aimAssist as unknown as Record<string, unknown>).pointerAimAngle;
assert.equal(typeof pointerAngleFunction, 'function', 'pointer aim must define its zero-length behavior');
const pointerAimAngle = pointerAngleFunction as (originX: number, originY: number, pointerX: number, pointerY: number) => number;
assert.equal(pointerAimAngle(200, 180, 200, 180), 0, 'a pointer exactly at the player has a finite zero-degree aim');
console.log('PASS  hybrid pointer input and zero-length pointer aim are defined');

function lab(): World {
  return makeWorld(template, [baseStats(), baseStats()], 17);
}

function setDuel(w: World, weapon: WeaponId | null = 'pistol', targetX = 300): void {
  const [me, bot] = w.players;
  Object.assign(me, {
    x: 200, y: 200, vx: 0, vy: 0, weapon, aim: 0, prevFire: false, pickupFire: false,
    ammo: weapon ? magazine(weapon, me.stats) : 0, reloadT: 0, cooldown: 0, sinceShot: 1, spinT: 0,
  });
  Object.assign(bot, { x: targetX, y: 200, vx: 0, vy: 0, blockT: 0, weapon: null });
}

function targetAtAngle(w: World, degrees: number, targetX = 300): number {
  const [me, bot] = w.players;
  bot.x = targetX;
  const aim = (degrees * Math.PI) / 180;
  bot.y = shoulderY(me) + Math.tan(aim) * (bot.x - me.x);
  return aim;
}

function fireStep(w: World, aim = 0, assist = false): SimEvent[] {
  const inputs: [PlayerInput, PlayerInput] = [{ ...IDLE_INPUT, aim, fire: true }, IDLE_INPUT];
  return assist ? stepWithAssist(w, inputs, { aimAssistPlayer: 0 }) : step(w, inputs);
}

function shotEvent(events: SimEvent[]): Extract<SimEvent, { t: 'shot' }> {
  const shot = events.find((event): event is Extract<SimEvent, { t: 'shot' }> => event.t === 'shot');
  assert.ok(shot, 'the attack emits a shot');
  return shot;
}

function shortAngle(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function addBody(w: World, x: number, y: number, hw: number, hh: number): void {
  w.props.bodies.push({
    id: 99, kind: 'crate', x, y, hw, hh, vx: 0, vy: 0, dyn: false, mass: 1, alive: true,
    grounded: false, fuse: -1, cd: 0, by: -1, ox: x, oy: y, path: null, fragile: false,
  });
}

function groundPlayer(w: World): void {
  const p = w.players[0];
  const floorRow = 6;
  for (const c of [4, 5]) w.map.solid[floorRow * COLS + c] = 1;
  p.y = floorRow * TILE - p.hh;
  p.grounded = true;
}

const approvedGuns: WeaponId[] = ['pistol', 'shotgun', 'sniper', 'uzi'];
const rawAngle = 0;
for (const weapon of approvedGuns) {
  const assisted = lab();
  setDuel(assisted, weapon);
  const targetAngle = targetAtAngle(assisted, 6);
  const events = fireStep(assisted, rawAngle, true);
  const shot = shotEvent(events);
  assert.ok(shot.a > rawAngle, `${weapon}: shot is pulled toward the target`);
  assert.ok(Math.abs(shortAngle(rawAngle, shot.a) - (2 * Math.PI) / 180) < 1e-7, `${weapon}: correction is capped at two degrees`);
  assert.ok(targetAngle > shot.a, `${weapon}: the shot remains on the original side of the target`);
  assert.equal(assisted.players[0].aim, rawAngle, `${weapon}: the player's raw aim stays unchanged`);

  const baseline = lab();
  setDuel(baseline, weapon);
  targetAtAngle(baseline, 6);
  fireStep(baseline, rawAngle, false);
  assert.equal(assisted.players[0].vx, baseline.players[0].vx, `${weapon}: horizontal recoil uses raw aim`);
  assert.equal(assisted.players[0].vy, baseline.players[0].vy, `${weapon}: vertical recoil uses raw aim`);
}

const groundAssist = lab();
setDuel(groundAssist, 'shotgun');
groundPlayer(groundAssist);
targetAtAngle(groundAssist, 8.8);
const groundRaw = -0.5 * Math.PI / 180;
const groundEvents = fireStep(groundAssist, groundRaw, true);
assert.ok(shotEvent(groundEvents).a > 0, 'shotgun projectile aim can cross above horizontal');
const groundBaseline = lab();
setDuel(groundBaseline, 'shotgun');
groundPlayer(groundBaseline);
targetAtAngle(groundBaseline, 8.8);
fireStep(groundBaseline, groundRaw);
assert.equal(groundAssist.players[0].grounded, groundBaseline.players[0].grounded, 'shot correction does not change shotgun ground release');
assert.equal(groundAssist.players[0].grounded, true, 'raw downward recoil keeps the grounded shotgun from releasing upward');

const throwAim = 0;
const lastRound = lab();
setDuel(lastRound, 'shotgun');
lastRound.players[0].ammo = 1;
targetAtAngle(lastRound, 6);
const lastRoundEvents = fireStep(lastRound, throwAim, true);
assert.ok(shotEvent(lastRoundEvents).a > throwAim, 'the final live shot receives the normal correction');
const thrown = lastRoundEvents.find((event): event is Extract<SimEvent, { t: 'throw' }> => event.t === 'throw');
if (!thrown) throw new Error('the empty shotgun is thrown after its last live shot');
assert.equal(thrown.a, throwAim, 'the empty-weapon throw keeps raw aim');
const thrownBullet = lastRound.bullets.find((bullet) => bullet.kind === 'thrown');
if (!thrownBullet) throw new Error('the thrown shotgun has a projectile');
assert.ok(Math.abs(shortAngle(throwAim, Math.atan2(thrownBullet.vy + 75, thrownBullet.vx))) < 1e-7, 'the thrown weapon velocity uses raw aim');
console.log('PASS  recoil, shotgun ground release, and empty-weapon throws keep raw aim');
console.log('PASS  pistol, shotgun, sniper, and Uzi receive a capped shot-only correction');

const noAssist = lab();
setDuel(noAssist, 'pistol');
targetAtAngle(noAssist, 6);
assert.equal(shotEvent(fireStep(noAssist)).a, rawAngle, 'assist is off by default');

const outsideCone = lab();
setDuel(outsideCone, 'pistol');
const outsideAim = targetAtAngle(outsideCone, 10.5);
assert.equal(shotEvent(fireStep(outsideCone, rawAngle, true)).a, rawAngle, 'aim outside the cone stays raw');
assert.ok(outsideAim > 0);

const edge = lab();
setDuel(edge, 'pistol');
const edgeAim = targetAtAngle(edge, 9);
const edgeShot = shotEvent(fireStep(edge, rawAngle, true));
assert.ok(Math.abs(shortAngle(rawAngle, edgeShot.a) - Math.PI / 180) < 1e-7, 'the final two degrees taper the correction smoothly');
assert.ok(edgeShot.a < edgeAim, 'the edge correction stays short of the target');

const wrapped = lab();
setDuel(wrapped, 'pistol', 100);
wrapped.players[0].x = 200;
wrapped.players[1].y = shoulderY(wrapped.players[0]);
const wrappedRaw = -Math.PI + Math.PI / 180;
const wrappedShot = shotEvent(fireStep(wrapped, wrappedRaw, true));
assert.ok(Math.abs(shortAngle(wrappedRaw, wrappedShot.a) + Math.PI / 180) < 1e-7, 'aim wrapping across +/-180 degrees follows the short arc');
const zeroAngle = lab();
setDuel(zeroAngle, 'pistol');
targetAtAngle(zeroAngle, 0);
const zeroPointerAim = pointerAimAngle(200, 180, 200, 180);
assert.ok(Number.isFinite(shotEvent(fireStep(zeroAngle, zeroPointerAim, true)).a), 'zero-length pointer aim stays finite');
console.log('PASS  default-off, cone edge, taper, angle wrap, and zero-angle aim');

for (const weapon of ['rocket', 'grenade', 'minigun'] as const) {
  const w = lab();
  setDuel(w, weapon);
  targetAtAngle(w, 6);
  let events: SimEvent[] = [];
  const frames = weapon === 'minigun' ? Math.ceil(0.5 / DT) : 1;
  for (let i = 0; i < frames; i++) {
    events.push(...stepWithAssist(w, [{ ...IDLE_INPUT, aim: rawAngle, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 }));
  }
  assert.ok(events.some((event) => event.t === 'shot'), `${weapon}: the attack fires`);
  assert.ok(events.filter((event): event is Extract<SimEvent, { t: 'shot' }> => event.t === 'shot').every((event) => event.a === rawAngle), `${weapon}: its aim is not assisted`);
}
console.log('PASS  rocket, grenade, and minigun remain unassisted');

for (const cover of ['tile', 'body'] as const) {
  const w = lab();
  const targetX = cover === 'tile' ? 1000 : 300;
  setDuel(w, 'pistol', targetX);
  const targetAngle = targetAtAngle(w, 6, targetX);
  if (cover === 'tile') {
    const c = 20;
    const r = 5;
    w.map.solid[r * COLS + c] = 1;
    assert.ok(lineOfSight(w.map, w.players[0].x, shoulderY(w.players[0]), w.players[1].x, w.players[1].y), 'the target remains visible along its direct bearing');
    assert.ok(targetAngle > 0);
  } else addBody(w, 250, 183, 6, 8);
  assert.equal(shotEvent(fireStep(w, rawAngle, true)).a, rawAngle, `live ${cover} cover prevents assistance`);
}
console.log('PASS  solid tile and live body cover block gun assistance');

const tileHiddenTarget = lab();
setDuel(tileHiddenTarget, 'pistol', 1000);
const tileHiddenBearing = targetAtAngle(tileHiddenTarget, 6, 1000);
const tileHiddenShooter = tileHiddenTarget.players[0];
const tileCoverX = 800;
const tileDirectY = shoulderY(tileHiddenShooter) + Math.tan(tileHiddenBearing) * (tileCoverX - tileHiddenShooter.x);
tileHiddenTarget.map.solid[6 * COLS + 20] = 1;
assert.ok(!lineOfSight(tileHiddenTarget.map, tileHiddenShooter.x, shoulderY(tileHiddenShooter), tileHiddenTarget.players[1].x, tileHiddenTarget.players[1].y), 'the tile hides the target along its direct bearing');
const tileCorrectedY = shoulderY(tileHiddenShooter) + Math.tan(2 * Math.PI / 180) * (tileCoverX - tileHiddenShooter.x);
assert.ok(tileDirectY >= 6 * TILE && tileCorrectedY < 6 * TILE, 'the corrected ray would pass below the tile');
assert.equal(shotEvent(fireStep(tileHiddenTarget, rawAngle, true)).a, rawAngle, 'a solid tile hiding the target prevents aim assistance');

const hiddenTarget = lab();
setDuel(hiddenTarget, 'pistol', 700);
const hiddenBearing = targetAtAngle(hiddenTarget, 6, 700);
const hiddenShooter = hiddenTarget.players[0];
const hiddenCoverX = 450;
const hiddenCoverY = shoulderY(hiddenShooter) + Math.tan(hiddenBearing) * (hiddenCoverX - hiddenShooter.x);
addBody(hiddenTarget, hiddenCoverX, hiddenCoverY, 2, 2);
const correctedRayX = hiddenCoverX - 2 - GUN.bulletR;
const correctedRayY = shoulderY(hiddenShooter) + Math.tan(2 * Math.PI / 180) * (correctedRayX - hiddenShooter.x);
assert.ok(Math.abs(correctedRayY - hiddenCoverY) > 2 + GUN.bulletR, 'the corrected ray clears the body that hides the target');
assert.equal(shotEvent(fireStep(hiddenTarget, rawAngle, true)).a, rawAngle, 'a live body hiding the target prevents aim assistance');
console.log('PASS  assistance does not track a target hidden behind a live body');

function startMelee(weapon: 'fist' | 'sword', withAssist: boolean, targetX: number): { world: World; events: SimEvent[]; targetAngle: number } {
  const w = lab();
  const sword = weapon === 'sword' ? 'sword' : null;
  setDuel(w, sword, targetX);
  if (sword) w.players[0].ammo = magazine('sword', w.players[0].stats);
  const aim = 2.8;
  const targetAngle = Math.atan2(w.players[1].y - shoulderY(w.players[0]), w.players[1].x - w.players[0].x);
  const events = withAssist
    ? stepWithAssist(w, [{ ...IDLE_INPUT, aim, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 })
    : step(w, [{ ...IDLE_INPUT, aim, fire: true }, IDLE_INPUT]);
  return { world: w, events, targetAngle };
}

for (const weapon of ['fist', 'sword'] as const) {
  const { world, events, targetAngle } = startMelee(weapon, true, weapon === 'fist' ? 250 : 270);
  const player = world.players[0];
  const swing = events.find((event): event is Extract<SimEvent, { t: 'punch' }> => event.t === 'punch');
  assert.ok(swing, `${weapon}: starts a swing`);
  assert.ok(Math.abs(shortAngle(player.punchDir, targetAngle)) < 1e-7, `${weapon}: locks the swing onto the target`);
  assert.equal(player.aim, 2.8, `${weapon}: raw aim remains unchanged`);
  assert.ok(player.vx < 0, `${weapon}: lunge still follows raw aim`);
  let landed: SimEvent[] = [];
  for (let i = 0; i < 12; i++) landed.push(...step(world, [{ ...IDLE_INPUT, aim: -Math.PI / 2 }, IDLE_INPUT]));
  assert.ok(landed.some((event) => event.t === 'punchHit'), `${weapon}: the unchanged attack geometry can hit after assisted targeting`);
}
console.log('PASS  fist and sword auto-aim at attack start while lunge keeps raw aim');

const crouchedTarget = lab();
setDuel(crouchedTarget, null, 250);
crouchedTarget.players[1].grounded = true;
const crouchEvents = stepWithAssist(crouchedTarget, [
  { ...IDLE_INPUT, aim: 2.8, fire: true },
  { ...IDLE_INPUT, crouch: true },
], { aimAssistPlayer: 0 });
assert.ok(crouchEvents.some((event) => event.t === 'punch'), 'a crouched target still permits an assisted swing');
assert.ok(crouchedTarget.players[1].crouching, 'the target is crouched when the swing starts');
const crouchedAngle = Math.atan2(crouchedTarget.players[1].y - shoulderY(crouchedTarget.players[0]), crouchedTarget.players[1].x - crouchedTarget.players[0].x);
assert.ok(Math.abs(shortAngle(crouchedTarget.players[0].punchDir, crouchedAngle)) < 1e-7, 'melee aim tracks the crouched target capsule');
console.log('PASS  crouched target can be selected by endpoint geometry');

const distant = startMelee('fist', true, 400);
assert.equal(distant.world.players[0].punchDir, 2.8, 'a target outside the fist endpoint geometry is not selected');

const coveredStart = lab();
setDuel(coveredStart, null, 250);
addBody(coveredStart, 230, 190, 5, 8);
stepWithAssist(coveredStart, [{ ...IDLE_INPUT, aim: 2.8, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 });
assert.equal(coveredStart.players[0].punchDir, 2.8, 'a prop already covering the attack path prevents auto-aim');

const movingCover = startMelee('fist', true, 250);
addBody(movingCover.world, 235, 190, 5, 8);
const targetHp = movingCover.world.players[1].hp;
const impact: SimEvent[] = [];
for (let i = 0; i < 12; i++) impact.push(...step(movingCover.world, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(!impact.some((event) => event.t === 'punchHit'), 'a live body that enters the path before impact stops an assisted hit');
assert.equal(movingCover.world.players[1].hp, targetHp, 'the assisted hit does not pass through new live-body cover');

const phaseTile = startMelee('fist', true, 250);
phaseTile.world.map.solid[4 * COLS + 5] = 1;
const phaseTileImpact: SimEvent[] = [];
for (let i = 0; i < 12; i++) phaseTileImpact.push(...step(phaseTile.world, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(!phaseTileImpact.some((event) => event.t === 'punchHit'), 'a solid tile that appears during windup stops the assisted hit');
assert.equal(phaseTile.world.players[1].hp, baseStats().maxHp, 'the assisted hit cannot pass through a new phase tile');

const endpointTileAtStart = lab();
setDuel(endpointTileAtStart, null, 188);
Object.assign(endpointTileAtStart.players[0], { x: 170, y: 188, vx: 0, vy: 0 });
Object.assign(endpointTileAtStart.players[1], { x: 188, y: 169, vx: 0, vy: 0 });
endpointTileAtStart.map.solid[4 * COLS + 5] = 1;
const endpointStartAim = Math.PI / 2;
stepWithAssist(endpointTileAtStart, [{ ...IDLE_INPUT, aim: endpointStartAim, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 });
assert.equal(endpointTileAtStart.players[0].punchDir, endpointStartAim, 'a tile containing the fist endpoint prevents assisted targeting at attack start');

const endpointTileDuringWindup = lab();
setDuel(endpointTileDuringWindup, null, 188);
Object.assign(endpointTileDuringWindup.players[0], { x: 170, y: 188, vx: 0, vy: 0 });
Object.assign(endpointTileDuringWindup.players[1], { x: 188, y: 169, vx: 0, vy: 0 });
const endpointWindup = stepWithAssist(endpointTileDuringWindup, [{ ...IDLE_INPUT, aim: endpointStartAim, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 });
assert.ok(endpointWindup.some((event) => event.t === 'punch'), 'a clear path starts the assisted swing');
endpointTileDuringWindup.map.solid[4 * COLS + 5] = 1;
const endpointTileImpact: SimEvent[] = [];
for (let i = 0; i < 12; i++) endpointTileImpact.push(...step(endpointTileDuringWindup, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(!endpointTileImpact.some((event) => event.t === 'punchHit'), 'a tile containing the locked fist endpoint stops the assisted hit at impact');
assert.equal(endpointTileDuringWindup.players[1].hp, baseStats().maxHp, 'the fist cannot hit through a tile that appears at its endpoint during windup');

const endpointTile = lab();
setDuel(endpointTile, null, 198);
Object.assign(endpointTile.players[0], { x: 180, y: 181, vx: 0, vy: 0 });
Object.assign(endpointTile.players[1], { x: 198, y: 142, vx: 0, vy: 0 });
const endpointPlayer = endpointTile.players[0];
const endpointTarget = endpointTile.players[1];
const endpointOriginY = shoulderY(endpointPlayer);
const endpointAim = Math.atan2(endpointTarget.y - endpointOriginY, endpointTarget.x - endpointPlayer.x);
const endpointX = endpointPlayer.x + Math.cos(endpointAim) * PUNCH.reach;
const endpointY = endpointOriginY + Math.sin(endpointAim) * PUNCH.reach;
const endpointTargetY = Math.max(endpointTarget.y - endpointTarget.hh + 4, Math.min(endpointTarget.y + endpointTarget.hh - 4, endpointOriginY));
assert.ok(lineOfSight(endpointTile.map, endpointPlayer.x, endpointOriginY, endpointTarget.x, endpointTargetY), 'the target remains visible along the body path');
const endpointStart = stepWithAssist(endpointTile, [{ ...IDLE_INPUT, aim: 0, fire: true }, IDLE_INPUT], { aimAssistPlayer: 0 });
assert.ok(endpointStart.some((event) => event.t === 'punch'), 'the clear swing starts with assisted targeting');
assert.ok(lineOfSight(endpointTile.map, endpointPlayer.x, endpointOriginY, endpointX, endpointY), 'the fist endpoint path is clear before the tile appears');
endpointTile.map.solid[3 * COLS + 5] = 1;
assert.ok(!lineOfSight(endpointTile.map, endpointPlayer.x, endpointOriginY, endpointX, endpointY), 'the new tile covers the locked fist endpoint path');
const endpointImpact: SimEvent[] = [];
for (let i = 0; i < 12; i++) endpointImpact.push(...step(endpointTile, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(!endpointImpact.some((event) => event.t === 'punchHit'), 'a tile on the locked endpoint path stops the assisted hit');
assert.equal(endpointTile.players[1].hp, baseStats().maxHp, 'the assisted hit does not pass through a tile on its endpoint path');
console.log('PASS  live body and phase-tile cover are rechecked at impact');

const blockedBot = startMelee('fist', true, 250);
blockedBot.world.players[1].blockT = 0.3;
const blockedEvents: SimEvent[] = [];
for (let i = 0; i < 12; i++) blockedEvents.push(...step(blockedBot.world, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(blockedEvents.some((event) => event.t === 'blocked'), 'the bot block still stops the assisted attack');
assert.equal(blockedBot.world.players[1].hp, baseStats().maxHp, 'a blocking bot takes no assisted melee damage');

const deadTarget = startMelee('fist', true, 250);
deadTarget.world.players[1].alive = false;
const deadEvents: SimEvent[] = [];
for (let i = 0; i < 12; i++) deadEvents.push(...step(deadTarget.world, [IDLE_INPUT, IDLE_INPUT]));
assert.ok(!deadEvents.some((event) => event.t === 'punchHit'), 'a bot that dies before impact is not hit');
assert.equal(deadTarget.world.players[1].hp, baseStats().maxHp, 'a dead bot takes no assisted damage');

const unchangedManual = startMelee('fist', false, 250);
assert.equal(unchangedManual.world.players[0].punchDir, 2.8, 'manual melee aim stays raw when assist is off');
assert.ok(!('punchAssist' in unchangedManual.world.players[0]) || !unchangedManual.world.players[0].punchAssist, 'manual swings are not marked as assisted');
console.log('PASS  melee range, cover at start/impact, blocking, death, and manual aim');

const pointerSourcePolicy = (aimAssist as unknown as Record<string, unknown>).inputPointerSource;
const inputPointerSource = typeof pointerSourcePolicy === 'function'
  ? pointerSourcePolicy as (isTouchDevice: boolean, touchAimActive: boolean, hasMousePointer: boolean) => 'active' | 'mouse'
  : () => 'active';
assert.equal(inputPointerSource(true, false, true), 'mouse', 'touch-stick movement must not replace a held mouse attack on a hybrid device');
assert.equal(inputPointerSource(true, true, true), 'active', 'an active touch aim stick keeps control of its aim');
assert.equal(inputPointerSource(true, false, false), 'active', 'touch-only devices keep their touch pointer fallback');
assert.equal(inputPointerSource(false, false, true), 'active', 'desktop input keeps its current active pointer');
const activeTouch = { wasTouch: true, pressed: true };
const heldMouse = { wasTouch: false, pressed: true };
const hybridPointer = inputPointerSource(true, false, true) === 'mouse' ? heldMouse : activeTouch;
assert.equal(hybridPointer.pressed && !shouldSuppressTouchPointer(true, hybridPointer.wasTouch), true, 'touch-stick activity does not cancel a held mouse attack');
const touchOnlyPointer = inputPointerSource(true, false, false) === 'mouse' ? heldMouse : activeTouch;
assert.equal(touchOnlyPointer.pressed && !shouldSuppressTouchPointer(true, touchOnlyPointer.wasTouch), false, 'a touch tap cannot become a mouse attack');
console.log('PASS  hybrid mouse input stays independent of touch-pointer activity');
