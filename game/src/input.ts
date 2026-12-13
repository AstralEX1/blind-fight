import Phaser from 'phaser';
import { PlayerInput } from './sim/world';
import { inputPointerSource, pointerAimAngle, shouldSuppressTouchPointer } from './sim/aim-assist';

// Keyboard + mouse for desktop; two DOM touch sticks + buttons for phones.
// Left stick: move (push up = jump, pull down = crouch). Keys: S / Down = crouch. Right stick: aim, fires while held past the dead zone.

export class LocalInput {
  private keys: Record<string, Phaser.Input.Keyboard.Key>;
  private prevJump = false;
  private touch = { mx: 0, my: 0, ax: 0, ay: 0, aiming: false, jump: false, block: false };
  isTouch = false;

  constructor(private scene: Phaser.Scene) {
    const kb = scene.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,SPACE,UP,DOWN,LEFT,RIGHT,SHIFT,F,E') as Record<string, Phaser.Input.Keyboard.Key>;
    // Keep Space as a native key so it can toggle the start-screen checkbox; the fixed game page cannot scroll.
    kb.removeCapture('SPACE');
    scene.input.mouse?.disableContextMenu();
    this.isTouch = window.matchMedia('(pointer: coarse)').matches;
    if (this.isTouch) this.mountTouch();
  }

  get isTouchAimActive(): boolean { return this.isTouch && this.touch.aiming; }

  read(px: number, py: number): PlayerInput {
    const k = this.keys;
    const activePointer = this.scene.input.activePointer;
    const mousePointer = this.scene.input.mousePointer;
    const source = inputPointerSource(this.isTouch, this.touch.aiming, mousePointer !== null);
    const p = source === 'mouse' ? mousePointer! : activePointer;
    let mx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    let jumpHeld = k.W.isDown || k.SPACE.isDown || k.UP.isDown;
    let block = k.SHIFT.isDown || k.F.isDown || k.E.isDown || p.rightButtonDown();
    let crouch = k.S.isDown || k.DOWN.isDown;
    let fire = p.leftButtonDown();
    const cam = this.scene.cameras.main;
    const wp = cam.getWorldPoint(p.x, p.y);
    let aim = pointerAimAngle(px, py, wp.x, wp.y);

    if (this.isTouch) {
      const t = this.touch;
      if (Math.abs(t.mx) > 0.2) mx = t.mx;
      jumpHeld = jumpHeld || t.jump || t.my < -0.6;
      block = block || t.block;
      crouch = crouch || t.my > 0.6;
      if (t.aiming) {
        aim = Math.atan2(t.ay, t.ax);
        fire = Math.hypot(t.ax, t.ay) > 0.55;
      } else if (shouldSuppressTouchPointer(this.isTouch, p.wasTouch)) {
        fire = false;
      }
    }
    const jumpPressed = jumpHeld && !this.prevJump;
    this.prevJump = jumpHeld;
    return { mx, jumpHeld, jumpPressed, aim, fire, block, crouch };
  }

  private mountTouch(): void {
    const root = document.getElementById('touch')!;
    root.hidden = false;
    document.body.classList.add('touch'); // phone landscape CSS keeps arena gutters for the controls
    const stick = (el: HTMLElement, cb: (x: number, y: number, active: boolean) => void) => {
      const knob = el.querySelector('.knob') as HTMLElement;
      let id: number | null = null;
      const move = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        const r = el.getBoundingClientRect();
        let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
        let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        const l = Math.hypot(x, y);
        if (l > 1) { x /= l; y /= l; }
        const travel = r.width * 0.26; // knob travel scales with the stick (smaller sticks in phone landscape)
        knob.style.transform = `translate(${x * travel}px, ${y * travel}px)`;
        cb(x, y, true);
      };
      el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(e.pointerId); move(e); });
      el.addEventListener('pointermove', move);
      const end = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = null;
        knob.style.transform = '';
        cb(0, 0, false);
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    };
    stick(root.querySelector('#stick-move')!, (x, y) => { this.touch.mx = x; this.touch.my = y; });
    stick(root.querySelector('#stick-aim')!, (x, y, a) => { this.touch.ax = x; this.touch.ay = y; this.touch.aiming = a; });
    const btn = (sel: string, key: 'jump' | 'block') => {
      const el = root.querySelector(sel) as HTMLElement;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touch[key] = true; });
      const up = () => { this.touch[key] = false; };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };
    btn('#btn-jump', 'jump');
    btn('#btn-block', 'block');
  }
}
