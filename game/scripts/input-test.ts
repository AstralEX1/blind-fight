// Exercise DOM events against Phaser's actual update loop, including render frames with no sim tick.
// From game/ run node --import tsx scripts/input-test.ts. Use --local for event tests without a server or browser.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { LocalInput } from '../src/input';

const failed: string[] = [];
function check(name: string, ok: boolean): void {
  console.log(ok ? 'PASS' : 'FAIL', name);
  if (!ok) failed.push(name);
}

// Only the --local process installs this small event fixture. All gesture handling is the real LocalInput.
function localChecks(): void {
  class Pad extends EventTarget {
    dataset: { held?: string } = {};
    style = { transform: '' };
    capture: number | null = null;
    setPointerCapture(id: number) { this.capture = id; }
    hasPointerCapture(id: number) { return this.capture === id; }
    releasePointerCapture() { this.capture = null; }
    querySelector() { return this; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
  }
  const pads = { '#stick-move': new Pad(), '#stick-zone': new Pad(), '#btn-aim': new Pad(), '#btn-jump': new Pad(), '#btn-block': new Pad() };
  const touchUi = { hidden: true, querySelector: (s: keyof typeof pads) => pads[s] };
  const orientation = new EventTarget();
  const win = Object.assign(new EventTarget(), {
    innerWidth: 800, innerHeight: 400,
    matchMedia: (q: string) => q.includes('orientation') ? orientation : { matches: true },
  });
  const doc = Object.assign(new EventTarget(), {
    hidden: false, body: { classList: { add() {} } }, getElementById: () => touchUi,
  });
  Object.assign(globalThis, { window: win, document: doc, HTMLElement: Pad });
  const scene = { events: { once() {} }, game: { canvas: new Pad() }, input: { setDefaultCursor() {} } };
  const input = new LocalInput(scene as unknown as ConstructorParameters<typeof LocalInput>[0]);
  const send = (el: EventTarget, type: string, data = {}) => el.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data));
  // The stick floats: a press in the left zone centres it under the thumb, so a stick "press at (x, y)"
  // is a press at the ring centre (50, 50) followed by a slide to (x, y).
  const thumb = (pad: keyof typeof pads, id: number, x = 50, y = 50, type = 'pointerdown') => {
    const at = (cx: number, cy: number, t: string) =>
      send(pad === '#stick-move' ? pads['#stick-zone'] : pads[pad], t, { pointerId: id, button: 0, pointerType: 'touch', clientX: cx, clientY: cy });
    if (pad === '#stick-move' && type === 'pointerdown') { at(50, 50, 'pointerdown'); at(x, y, 'pointermove'); }
    else at(x, y, type);
  };
  const read = () => input.read(0, 0, 0);
  const idle = () => {
    const i = read();
    return !i.mx && !i.jumpHeld && !i.jumpPressed && !i.fire && !i.block && !i.crouch && !input.isTouchAimActive
      && Object.values(pads).every(p => p.capture === null && p.dataset.held === undefined && !p.style.transform);
  };
  const start = () => { input.setMode('off'); input.setMode('ready'); input.setMode('fight'); };
  const hold = () => {
    thumb('#stick-move', 1, 95);
    thumb('#btn-aim', 2, 95);
    thumb('#btn-jump', 3);
    thumb('#btn-block', 4);
  };
  start();
  hold();
  const live = read();
  check('Movement, aim and two action buttons can be held together', live.mx > .8 && live.fire && live.jumpPressed && live.block);
  send(win, 'blur');
  check('Blur releases every captured finger and pending tap', idle());
  hold();
  send(orientation, 'change');
  thumb('#btn-aim', 2, 5, 50, 'pointermove');
  check('A tablet layout rotation releases thumbs even when the fight remains visible', idle());
  hold();
  send(win, 'orientationchange');
  check('A physical rotation also releases captures on older mobile browsers', idle());
  start();
  hold();
  input.setMode('off');
  check('Menu entry hides and releases all controls immediately', touchUi.hidden && idle());
  start();
  check('An immediate round restart carries no stale input', !touchUi.hidden && idle());
  send(win, 'keydown', { code: 'KeyJ' });
  input.consume();
  const heldFire = input.read(0, 0, 0, undefined, () => 1.25);
  check('Hold J for the same rival aim as the touch pad', heldFire.fire && heldFire.aim === 1.25);
  send(win, 'keyup', { code: 'KeyJ' });
  check('Release J to stop attacking', idle());
  send(win, 'keydown', { code: 'KeyJ' });
  send(win, 'keyup', { code: 'KeyJ' });
  check('A short J tap survives until the simulation tick', read().fire);
  input.consume();
  check('A tap is consumed once', idle());
  doc.hidden = true;
  send(doc, 'visibilitychange');
  send(win, 'keydown', { code: 'KeyF' });
  hold();
  check('Hidden documents do not accept keyboard or touch presses', idle());
  doc.hidden = false;
  send(doc, 'visibilitychange');
  check('Events queued while the document is hidden cannot escape into play', idle());
  for (const first of ['stick', 'button', 'hybrid'] as const) {
    start();
    if (first === 'stick') thumb('#stick-move', 1, 50, 0);
    thumb('#btn-jump', 3);
    if (first === 'button') thumb('#stick-move', 1, 50, 0);
    if (first === 'hybrid') send(win, 'keydown', { code: 'KeyW' });
    if (first === 'stick') thumb('#stick-move', 1, 50, 0, 'pointercancel');
    else thumb('#btn-jump', 3, 50, 50, 'pointercancel');
    const pressed = read();
    input.consume();
    const held = read();
    check(`Cancelling one of two jump sources keeps a single press (${first})`,
      pressed.jumpPressed && held.jumpHeld && !held.jumpPressed);
  }
  start();
  thumb('#btn-jump', 3);
  input.consume();
  thumb('#stick-move', 1, 50, 0);
  const overlap = read();
  check('A second thumb after the jump tick cannot spend another jump', overlap.jumpHeld && !overlap.jumpPressed);
  start();
  thumb('#stick-move', 1, 50, 0);
  thumb('#btn-jump', 3);
  thumb('#btn-jump', 3, 50, 50, 'pointercancel');
  thumb('#stick-move', 1, 50, 0, 'pointercancel');
  check('Cancelling both jump sources leaves no phantom jump', idle());
  start();
  thumb('#stick-move', 1, 50, 0);
  const player = {grounded:true,jumpsLeft:2,wallDir:0,vy:0} as any;
  const heldUp = () => input.read(0,0,0,player);
  check('Up triggers takeoff',heldUp().jumpPressed);
  input.consume(); player.grounded = false; player.jumpsLeft=1; player.vy=-300;
  check('Held up preserves the air jump while rising',!heldUp().jumpPressed);
  player.vy=5;
  check('Held up uses the second jump at the apex',heldUp().jumpPressed);
  input.consume(); player.jumpsLeft=0;
  check('Empty jump storage cannot repeat in the air',!heldUp().jumpPressed);
  player.grounded = true;
  check('Held up repeats after landing without recentering',heldUp().jumpPressed);
  thumb('#stick-move',1,50,50,'pointerup');
  input.consume();
  check('Releasing the stick ends the jump cycle',!heldUp().jumpPressed);

}

async function enterFight(page: Page): Promise<void> {
  await page.evaluate(() => {
    const a = (window as any).__arena;
    // Drive the real scene with exact deltas, independent of compositor scheduling.
    document.querySelector<HTMLElement>('#screen-start')!.hidden = true;
    (document.activeElement as HTMLElement)?.blur();
    a.startBattle();
    a.introLen = 0;
    a.update(0, 1);
    a.acc = 0;
  });
}

async function sample(page: Page, ms: number): Promise<any> {
  return page.evaluate((dt) => {
    const a = (window as any).__arena;
    a.update(0, dt);
    const p = a.world.players[0];
    return { ...a.lastInput, touch: a.input2.isTouchAimActive, prevJump: p.prevJumpHeld, jumps: p.jumpsLeft, vy: p.vy, blockT: p.blockT, punch: p.punchT, tick: a.world.time };
  }, ms);
}

async function desktop(page: Page): Promise<void> {
  check('A keyboard-only player faces the arena until the first mouse event', await page.evaluate(() => {
    const a = (window as any).__arena;
    a.input2.setMode('fight');
    const input = a.input2.read(440, 350, Math.PI);
    a.input2.setMode('off');
    return input.aim === Math.PI && !input.fire;
  }));
  await page.locator('#choose-mode').click();
  await page.locator('#home-modes #btn-friend').click();
  await page.locator('#btn-join-code').click();
  const code = page.locator('#lobby-code-in');
  await code.pressSequentially('wasdfe');
  check('All movement and block letters work in a lobby code', (await code.inputValue()).toUpperCase() === 'WASDFE');
  await page.locator('#btn-lobby-cancel').click();
  await page.locator('#open-options').click();
  const opt = page.locator('#trackpad-aim-assist');
  const old = await opt.isChecked();
  await opt.press('Space');
  check('Space toggles the native start-screen checkbox', await opt.isChecked() !== old);
  const canvas = page.locator('#game canvas');
  const cursor = () => canvas.evaluate((el) => getComputedStyle(el).cursor);
  check('No aiming cursor in menus', !(await cursor()).includes('crosshair'));
  await page.keyboard.press('Escape');
  await enterFight(page);
  check('Aiming cursor on the live canvas only', (await cursor()).includes('crosshair'));
  const current = await cursor();
  check('The vector cursor decodes with its hotspot at the centre', await page.evaluate(async value => {
    const source = value.match(/url\("?([^"\)]+)/)?.[1];
    if (!source || !value.includes('15 15')) return false;
    const image = new Image();
    image.src = source;
    await image.decode();
    return image.naturalWidth === 30 && image.naturalHeight === 30;
  }, current));
  await page.keyboard.down('w');
  const idle = await sample(page, 4);
  const jump = await sample(page, 13);
  const held = await sample(page, 17);
  check('A 4 ms render frame cannot consume a jump', idle.tick === 0 && jump.vy < 0 && jump.jumpPressed);
  check('Holding jump does not repeat the edge', !held.jumpPressed && held.jumpHeld);
  await page.keyboard.up('w');
  await sample(page, 17);
  await page.keyboard.press('Space');
  await page.keyboard.press('f');
  const expected = await page.evaluate(() => {
    const a = (window as any).__arena;
    const p = a.world.players[0];
    const w = a.cameras.main.getWorldPoint(a.scale.transformX(580), a.scale.transformY(312));
    return Math.atan2(w.y - p.y, w.x - p.x);
  });
  await page.mouse.click(580, 312);
  await page.mouse.move(910, 618);
  const taps = await sample(page, 17);
  check('Sub-frame jump, click and block all reach the same physics tick',
    taps.jumpPressed && taps.jumpHeld && taps.fire && taps.block && taps.blockT > 0 && taps.punch > 0);
  check('Buffered click uses its actual canvas point, even after moving the mouse', Math.abs(expected - taps.aim) < 1e-6);
  const released = await sample(page, 17);
  check('Fast taps release cleanly on the following tick', !released.jumpPressed && !released.jumpHeld && !released.fire && !released.block);
  await page.evaluate(() => { (window as any).__arena.camRig.hitStop = 0.045; });
  await page.keyboard.down('ArrowUp');
  const stop = await sample(page, 10);
  await page.keyboard.up('ArrowUp');
  await sample(page, 15);
  const resumed = await sample(page, 25);
  check('Brief hit-stop retains the jump until play resumes', stop.tick === released.tick && resumed.jumpPressed && resumed.tick > stop.tick);
  await sample(page, 17);
  // Model a focusable overlay independently of which HUD buttons the current skin displays.
  await page.evaluate(() => {
    const overlay = document.createElement('button');
    overlay.id = 'test-overlay';
    overlay.textContent = 'Inspect';
    overlay.style.cssText = 'position:fixed;left:300px;top:140px;z-index:9999';
    document.body.append(overlay);
  });
  const button = page.locator('#test-overlay');
  await button.hover();
  await page.mouse.down();
  const ui = await sample(page, 17);
  await page.mouse.up();
  check('Holding a HUD button never fires', !ui.fire && !(await button.evaluate((el) => getComputedStyle(el).cursor)).includes('crosshair'));
  await button.focus();
  await page.keyboard.press('Space');
  check('Space on a focused HUD control cannot also jump', !(await sample(page, 17)).jumpPressed);
  await page.mouse.move(620, 325);
  await page.mouse.down();
  await page.mouse.down({ button: 'right' });
  const chord = await sample(page, 17);
  check('Left and right mouse buttons work together', chord.fire && chord.block);
  await page.keyboard.down('d');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const clear = await sample(page, 17);
  check('Blur clears movement and both mouse buttons', !clear.fire && !clear.block && !clear.mx);
  await page.keyboard.up('d');
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  check('Solo practice pauses on lost focus', await page.locator('#practice-pause').isVisible());
  await page.keyboard.press('Escape');
  const afterPause = await sample(page, 17);
  check('Resuming after blur does not reissue the mouse chord', !afterPause.fire && !afterPause.block && !afterPause.mx);
  await page.mouse.click(601, 358);
  await page.keyboard.press('Space');
  check('Clicking back into the arena restores Space after HUD focus', (await sample(page, 17)).jumpPressed);
  await page.mouse.move(710, 370);
  await page.mouse.down();
  await sample(page, 17);
  const hud = (await button.boundingBox())!;
  await page.mouse.move(hud.x + hud.width / 2, hud.y + hud.height / 2);
  const hudAim = await page.evaluate(() => {
    const a = (window as any).__arena;
    const p = a.world.players[0];
    const box = document.getElementById('test-overlay')!.getBoundingClientRect();
    const w = a.cameras.main.getWorldPoint(a.scale.transformX(box.left + box.width / 2), a.scale.transformY(box.top + box.height / 2));
    return Math.atan2(w.y - p.y, w.x - p.x);
  });
  const drag = await sample(page, 17);
  check('An existing canvas drag keeps tracking across an overlay', drag.fire && Math.abs(hudAim - drag.aim) < 0.01);
  await page.mouse.up();
  check('Release over the HUD cannot leave a stuck mouse button', !(await sample(page, 17)).fire);
  await page.keyboard.press('f');
  await page.evaluate(() => { (window as any).__arena.phase = 'draft'; });
  await sample(page, 1);
  check('Draft immediately restores the normal cursor', !(await cursor()).includes('crosshair'));
  await page.evaluate(() => { (window as any).__arena.phase = 'fight'; });
  const fresh = await sample(page, 17);
  check('No queued actions across phase changes', !fresh.block && !fresh.fire && !fresh.jumpPressed);
  await page.keyboard.press('w');
  const render = await sample(page, 50);
  check('A single tap is released inside a catch-up frame', render.jumpPressed && !render.prevJump);
  await page.keyboard.down('w');
  await sample(page, 17);
  await page.keyboard.down('ArrowUp');
  check('Overlapping jump aliases do not spend an extra air jump', !(await sample(page, 17)).jumpPressed);
  await page.keyboard.up('w');
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('s');
  check('Quick drop-through is captured once', (await sample(page, 17)).crouch && !(await sample(page, 17)).crouch);
  await page.keyboard.press('a');
  await page.keyboard.down('ArrowRight');
  check('An immediate reversal moves in the held direction on its first tick', (await sample(page, 17)).mx === 1);
  await page.keyboard.down('a');
  check('Holding both directions still cancels movement', (await sample(page, 17)).mx === 0);
  await page.keyboard.up('a');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  check('A brief direction tap still lasts one tick', (await sample(page, 17)).mx === -1 && !(await sample(page, 17)).mx);
  await page.evaluate(() => {
    const a = (window as any).__arena;
    a.phase = 'intro';
    a.phaseT = 0;
    a.introLen = 0.01;
  });
  await sample(page, 1);
  await page.keyboard.down('d');
  await page.keyboard.down('Space');
  await page.mouse.click(710, 310);
  const intro = await sample(page, 17);
  check('Intro retains held movement and jump but discards released clicks', intro.mx === 1 && intro.jumpPressed && !intro.fire);
  await page.keyboard.up('d');
  await page.keyboard.up('Space');
}

// Use the real guest-seat prediction loop with a local sink, without opening a socket or room.
async function guest(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const a = (window as any).__arena;
    const sessionSource = '/src/net/session.ts';
    const predSource = '/src/net/predictor.ts';
    const { NetSession } = await import(sessionSource);
    const { Predictor } = await import(predSource);
    const session = new NetSession(() => {});
    a.net = { session };
    session.you = a.me = 1;
    session.seats = [{ online: true }, { online: true }];
    session.phase = 'fight';
    session.pred = new Predictor(1, a.map, a.stats, 19);
    a.world = session.pred.world;
  });
  await page.keyboard.press('f');
  await page.keyboard.press('w');
  await page.mouse.click(590, 385);
  await sample(page, 1); // first NetSession.frame establishes its clock, consumes no inputs
  const tick = async () => page.evaluate(() => {
    const a = (window as any).__arena;
    const s = a.net.session;
    s.lastNow = -1;
    s.acc = 1 / 60;
    a.update(0, 17);
    return s.pred.pending.at(-1)?.inp;
  });
  const input = await tick();
  check('Guest prediction receives taps after a zero-step frame', input?.fire && input.block && input.jumpPressed);
  const rest = await tick();
  check('Guest prediction consumes each tap only once', rest && !rest.fire && !rest.block && !rest.jumpPressed);
  await page.keyboard.press('w');
  check('A jump is pending when the peer disconnects before the next step', await page.evaluate(() => {
    const a = (window as any).__arena;
    const s = a.net.session;
    const seq = s.pred.seq;
    s.lastNow = -1;
    s.acc = 0;
    a.update(0, 1);
    return a.lastInput.jumpPressed && s.pred.seq === seq;
  }));
  await page.evaluate(() => {
    const a = (window as any).__arena;
    a.peerAwayUntil = performance.now() + 30000;
    a.net.session.handle({ t: 'peer', seat: 0, online: false, graceS: 30 }, performance.now());
    a.update(0, 17);
  });
  await page.keyboard.press('f');
  await page.keyboard.press('w');
  await page.mouse.click(595, 350);
  await sample(page, 17);
  await page.evaluate(() => {
    const a = (window as any).__arena;
    a.peerAwayUntil = 0;
    a.net.session.handle({ t: 'peer', seat: 0, online: true, graceS: 30 }, performance.now());
  });
  const resumed = await tick();
  check('A pending jump and taps during the peer pause are discarded on resume', resumed && !resumed.fire && !resumed.block && !resumed.jumpPressed);
}

async function touch(page: Page): Promise<void> {
  const controls = page.locator('#touch');
  check('Touch controls stay hidden on the title screen', await controls.isHidden());
  await enterFight(page);
  check('Touch controls are active during battle', await controls.isVisible());
  check('One stick and a button overlay a full-bleed arena', await page.evaluate(() => {
    const b = document.querySelector('#game canvas')!.getBoundingClientRect();
    return document.querySelectorAll('#touch .stick').length === 1 && !!document.querySelector('button#btn-aim')
      && b.left <= 0 && b.right >= innerWidth && b.top <= 0 && b.bottom >= innerHeight;
  }));
  await page.locator('#btn-jump').tap();
  await page.locator('#btn-block').tap();
  const tap = await sample(page, 17);
  check('A quick touch jump and block survive until a physics step', tap.jumpPressed && tap.block && !tap.fire && tap.vy < 0);
  const unheld = await sample(page, 17);
  check('Released touch buttons stay released', !unheld.jumpPressed && !unheld.block && !unheld.jumpHeld);
  const session = await page.context().newCDPSession(page);
  const aim = (await page.locator('#btn-aim').boundingBox())!;
  const point = { id: 1, x: aim.x + 0.92 * aim.width, y: aim.y + 0.5 * aim.height };
  const second = { id: 2, x: aim.x + 0.08 * aim.width, y: point.y };
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point, second] });
  const simultaneous = await sample(page, 17);
  check('Aim button tracks the rival regardless of finger position', simultaneous.fire && simultaneous.touch && Number.isFinite(simultaneous.aim));
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  const cancel = await sample(page, 17);
  check('Touch cancellation releases aim', !cancel.touch && !cancel.fire);
  await page.locator('#btn-aim').tap();
  const flick = await sample(page, 17);
  check('A tap aims and fires once', flick.fire && Number.isFinite(flick.aim));
  const idle = await sample(page, 17);
  check('No firing after the tap', !idle.fire);
  const move = (await page.locator('#stick-move').boundingBox())!;
  const go = { id: 1, x: move.x + move.width * 0.93, y: move.y + move.height * 0.5 };
  // The stick appears under the thumb: put the thumb down at the ring centre, then slide right.
  const centre = { id: 1, x: move.x + move.width * 0.5, y: move.y + move.height * 0.5 };
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [centre] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [go] });
  const moveOnly = await sample(page, 17);
  check('Moving with the left stick cannot hijack aim or fire', moveOnly.mx > 0.7 && !moveOnly.fire && Math.abs(moveOnly.aim - flick.aim) < 0.05);
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await page.locator('#btn-jump').tap();
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [centre] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [go] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  check('Cancelling movement does not erase a completed jump-button tap', (await sample(page, 17)).jumpPressed);
  await page.mouse.move(500, 190);
  await page.mouse.down();
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [centre] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [go] });
  const hybrid = await sample(page, 17);
  check('A hybrid device can run on the stick and fire with a mouse', hybrid.mx > 0.7 && hybrid.fire && !hybrid.touch);
  await page.mouse.up();
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const cleared = await sample(page, 17);
  check('Blur releases the aim button and clears firing', !cleared.fire && !cleared.touch);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('Touch focus loss pauses local practice', await page.locator('#practice-pause').isVisible());
  await page.locator('#resume-fight').tap();
  const afterPause = await sample(page, 17);
  check('Resuming after blur does not reissue touch aim', !afterPause.touch && !afterPause.fire);
  await page.evaluate(() => { (window as any).__arena.phase = 'draft'; });
  await sample(page, 1);
  check('Touch controls leave the draft unobstructed', await controls.isHidden());
  await page.evaluate(() => { (window as any).__arena.phase = 'fight'; });
  await sample(page, 17);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  check('The first touch gesture asks for fullscreen', await page.evaluate(() => !!document.fullscreenElement));
  // Headless Chromium cannot resize a fullscreen window; leave it before the rotation checks.
  await page.evaluate(async () => { if (document.fullscreenElement) await document.exitFullscreen(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page, 17);
  check('Portrait overlay releases controls and hides controls', await controls.isHidden() &&
    await page.locator('#rotate').isVisible() && await page.locator('#touch [data-held]').count() === 0);
  await page.setViewportSize({ width: 844, height: 390 });
  const rotateBack = await sample(page, 17);
  check('Returning to landscape never replays a held shot', await controls.isVisible() && !rotateBack.fire && !rotateBack.touch);
  for (const [width, height] of [[740, 360], [932, 430], [667, 375], [568, 320], [960, 540],
    [1024, 768], [1194, 834], [834, 1194], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    check(`All controls remain reachable over the arena at ${width}×${height}`, await page.evaluate(() => {
      // Manually run the size check while Phaser's game loop is asleep.
      const { scale } = (window as any).__arena;
      if (scale.getParentBounds()) scale.refresh();
      const b = document.querySelector('#game canvas')!.getBoundingClientRect();
      const pads = Array.from(document.querySelectorAll('#touch .stick, #touch .tbtn'));
      return (innerWidth < innerHeight || (b.left <= 0 && b.right >= innerWidth && b.top <= 0 && b.bottom >= innerHeight))
        && pads.length === 4 && pads.every(el => {
          const p = el.getBoundingClientRect();
          return p.width > 0 && p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight;
        });
    }));
  }
}
async function browserChecks(): Promise<void> {
  const { chromium } = await import('playwright');
  const { createServer } = await import('vite');
  const app = await createServer({
    envDir: false, cacheDir: 'test-artifacts/controls/vite',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  });
  await app.listen();
  try {
    const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--disable-gpu'];
    const browser = await chromium.launch({ args });
    try {
      for (const hasTouch of [false, true]) {
        const page = await browser.newPage({ hasTouch, viewport: hasTouch ? { width: 844, height: 390 } : { width: 1280, height: 800 } });
        page.on('pageerror', e => failed.push(e.message));
        const url = app.resolvedUrls!.local[0];
        await page.route('**/*', route => {
          if (route.request().url().startsWith(url)) return route.continue();
          failed.push('Unexpected external request');
          return route.abort();
        });
        // Keep Create room local: exercise the code input without contacting a room server.
        await page.routeWebSocket('**/*', () => {});
        // Desktop checks the lobby code input in the old room sheet, now behind the `?rooms` deep link (S6 home).
        await page.goto(url + (hasTouch ? '?' : '?rooms&') + 'lat=0&nolf&seed=642');
        await page.waitForFunction(() => !!(window as any).__arena);
        await page.evaluate(() => (window as any).__arena.game.loop.sleep());
        if (hasTouch) await touch(page);
        else { await desktop(page); await guest(page); }
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await app.close(); }
}
if (process.argv.includes('--local')) localChecks();
else await browserChecks();
assert.deepEqual(failed, []);
