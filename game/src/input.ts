import type Phaser from 'phaser';
import type { Player, PlayerInput } from './sim/world';
import { inputPointerSource, pointerAimAngle, shouldSuppressTouchPointer } from './sim/aim-assist';

const JUMP = new Set(['KeyW', 'Space', 'ArrowUp']);
const BLOCK = new Set(['ShiftLeft', 'ShiftRight', 'KeyF', 'KeyE']);
const KEYS = new Set([...JUMP, ...BLOCK, 'KeyJ', 'KeyA', 'KeyS', 'KeyD', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);

// A native cursor stays under the pointer even if a frame stalls. The dark keyline works on snow and sky.
const marks = 'M15 3v5m0 14v5M3 15h5m14 0h5';
const sight = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" fill="none" stroke-linecap="round">
  <path d="${marks}" stroke="#171625" stroke-width="5"/><path d="${marks}" stroke="#fff" stroke-width="2"/>
  <circle cx="15" cy="15" r="2.5" fill="#ffcd54" stroke="#171625" stroke-width="1.5"/></svg>`;
const CURSOR = `url("data:image/svg+xml,${encodeURIComponent(sight)}") 15 15, crosshair`;

// Screen input and simulation run at different rates. Keep a press through frames with no physics tick,
// including hit-stop. A held action stays live after consume(), a released tap lasts exactly one tick.
export class LocalInput {
  private mode: 'off' | 'ready' | 'fight' = 'off';
  private readonly events = new AbortController();
  private readonly keys = new Set<string>();
  private readonly taps = new Set<string>();
  private mouseButtons = 0;
  private dragId: number | null = null;
  private worldPoint?: Phaser.Math.Vector2;
  private mouseShot: { x: number; y: number } | null = null;
  private touch = { mx: 0, my: 0, aim: false, jump: false, block: false };
  private readonly cancelPads: (() => void)[] = [];
  readonly isTouch = window.matchMedia('(pointer: coarse)').matches;
  private mouseAim = !this.isTouch;

  constructor(private scene: Phaser.Scene) {
    const opts = { signal: this.events.signal };
    const canvas = scene.game.canvas;
    scene.input.mouse?.disableContextMenu();
    // Phaser's default key captures also swallow WASDFE in the lobby's room-code field.
    window.addEventListener('keydown', (e) => {
      if (!this.acceptingInput || !KEYS.has(e.code) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select') ||
        (e.code === 'Space' && e.target.closest('button,[role="button"]')))) return;
      e.preventDefault();
      if (e.repeat || this.keys.has(e.code)) return;
      if (JUMP.has(e.code)) this.queueJump(e.code);
      else this.taps.add(e.code);
      this.keys.add(e.code);
    }, opts);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), opts);

    // Only a press originating on the canvas counts. Phaser also observes clicks on the window (HUD).
    // Pointer Events deliver a second mouse button as a pointermove while the first is still down.
    const mouse = (e: PointerEvent) => {
      if (!this.acceptingInput || e.pointerType === 'touch') return;
      this.mouseButtons &= e.buttons;
      if (e.target !== canvas) return;
      this.mouseAim = true;
      if (e.button < 0) return;
      if (e.type === 'pointerdown' && (e.buttons & 3)) {
        // Keep the drag live over HUD controls, including the final pointerup.
        this.dragId = e.pointerId;
        canvas.setPointerCapture(e.pointerId);
        // Phaser cancels mousedown, which otherwise leaves Space bound to a focused button.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }
      if (e.button === 0 && e.buttons & 1) {
        this.mouseButtons |= 1;
        this.mouseShot = { x: scene.scale.transformX(e.pageX), y: scene.scale.transformY(e.pageY) };
      }
      if (e.button === 2 && e.buttons & 2) {
        this.mouseButtons |= 2;
        this.taps.add('mouseBlock');
      }
    };
    canvas.addEventListener('pointerdown', mouse, opts);
    canvas.addEventListener('lostpointercapture', e => {
      if (e.pointerId !== this.dragId) return;
      this.dragId = null;
      this.mouseButtons = 0;
    }, opts);
    window.addEventListener('pointermove', mouse, opts);
    window.addEventListener('pointerup', mouse, opts);
    window.addEventListener('pointercancel', (e) => {
      if (e.pointerType === 'touch') return;
      this.mouseButtons = 0;
      this.mouseShot = null;
      this.taps.delete('mouseBlock');
    }, opts);
    const reset = () => this.reset();
    window.addEventListener('blur', reset, opts);
    document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); }, opts);
    if (this.isTouch) {
      // Wide tablets can rotate without entering the phone's portrait pause. Both pads move.
      window.matchMedia('(orientation: landscape)').addEventListener?.('change', reset, opts);
      window.addEventListener('orientationchange', reset, opts);
      this.mountTouch();
    }
    scene.events.once('shutdown', () => {
      this.setMode('off');
      this.events.abort();
    });
  }

  setMode(mode: 'off' | 'ready' | 'fight'): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'off') this.reset();
    if (mode === 'fight') {
      // Let players hold a direction during the intro without replaying old clicks.
      this.consume();
      for (const code of JUMP) if (this.keys.has(code)) this.taps.add(code);
      if (this.touch.jump) this.taps.add('jump');
      if (this.touch.my < -0.6) this.taps.add('stickJump');
    }
    this.scene.input.setDefaultCursor(mode === 'fight' ? CURSOR : '');
    if (this.isTouch) document.getElementById('touch')!.hidden = mode === 'off';
  }

  private reset(): void {
    this.keys.clear();
    const canvas = this.scene.game.canvas;
    if (this.dragId !== null && canvas.hasPointerCapture(this.dragId)) canvas.releasePointerCapture(this.dragId);
    this.dragId = null;
    this.mouseButtons = 0;
    this.mouseAim = !this.isTouch;
    for (const cancel of this.cancelPads) cancel();
    this.consume();
  }

  consume(): void {
    if (this.taps.size) this.taps.clear();
    this.mouseShot = null;
  }

  get isTouchAimActive(): boolean { return this.touch.aim || this.taps.has('aim') || this.down('KeyJ'); }
  private get acceptingInput(): boolean { return this.mode !== 'off' && !document.hidden; }

  private jumpHeld(): boolean {
    return this.keys.has('KeyW') || this.keys.has('Space') || this.keys.has('ArrowUp') || this.touch.jump || this.touch.my < -0.6;
  }

  private jumpPending(): boolean {
    return this.taps.has('jump') || this.taps.has('stickJump') || this.taps.has('KeyW') || this.taps.has('Space') || this.taps.has('ArrowUp');
  }

  private queueJump(source: string): void {
    // Before the tick, either thumb may be cancelled. After it, an overlapping source must not jump again.
    if (!this.jumpHeld() || this.jumpPending()) this.taps.add(source);
  }

  private down(key: string): boolean { return this.keys.has(key) || this.taps.has(key); }

  read(px: number, py: number, facing: number, player?: Player, touchAim?: () => number): PlayerInput {
    const t = this.touch;
    // A released thumb keeps its last facing. A phantom mouse at (0, 0) must not pull it up-left.
    let aim = facing;
    let fire = false;
    if (this.isTouchAimActive) {
      aim = touchAim?.() ?? facing;
      fire = true;
    } else if (this.mouseAim || this.mouseShot || (this.mouseButtons & 1)) {
      const { activePointer, mousePointer } = this.scene.input;
      const source = inputPointerSource(this.isTouch, false, mousePointer !== null);
      const p = source === 'mouse' ? mousePointer! : activePointer;
      // Phaser starts every pointer at (0,0), even if the player has only used the keyboard.
      if (this.mouseShot || p.event) {
        const pointer = this.mouseShot ?? p;
        this.worldPoint = this.scene.cameras.main.getWorldPoint(pointer.x, pointer.y, this.worldPoint);
        aim = pointerAimAngle(px, py, this.worldPoint.x, this.worldPoint.y);
      }
      fire = !!(this.mouseButtons & 1 || this.mouseShot) && !shouldSuppressTouchPointer(this.isTouch, p.wasTouch);
    }
    let mx = t.mx;
    if (Math.abs(mx) <= 0.2) {
      // A quick reversal can leave a tap from the previous direction before this tick.
      const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
      const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
      mx = right || left ? Number(right) - Number(left)
        : Number(this.taps.has('KeyD') || this.taps.has('ArrowRight')) - Number(this.taps.has('KeyA') || this.taps.has('ArrowLeft'));
    }
    // A held stick retriggers on landing, at the apex or when the wall restores a jump.
    // Emit ordinary press edges so prediction, replays and rooms use the same jump rules.
    const repeat = t.my < -0.6 && player && (player.grounded || (player.wallDir !== 0
      ? player.wallRestoreT <= 0 : player.jumpsLeft > 0 && player.vy >= 0));
    const jumpPressed = this.jumpPending() || !!repeat;
    const jumpHeld = jumpPressed || this.jumpHeld();
    const crouch = this.down('KeyS') || this.down('ArrowDown') || t.my > 0.6 || this.taps.has('drop');
    const block = this.down('ShiftLeft') || this.down('ShiftRight') || this.down('KeyF') || this.down('KeyE')
      || !!(this.mouseButtons & 2) || this.taps.has('mouseBlock') || t.block || this.taps.has('block');
    return { mx, jumpHeld, jumpPressed, aim, fire, block, crouch };
  }

  private mountTouch(): void {
    const root = document.getElementById('touch')!;
    const opts = { signal: this.events.signal };
    document.body.classList.add('touch');
    // Fullscreen needs a direct gesture, so the first tap anywhere asks for it; Play and Ready ask again
    // after the player left fullscreen. iPhone Safari has no page fullscreen API: there the arena still
    // covers the visible viewport, and Add to Home Screen opens it full screen (play.webmanifest).
    let asked = false;
    const goFullscreen = (e: Event) => {
      if (!e.isTrusted || document.fullscreenElement) return;
      const page = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
      if (!document.fullscreenEnabled && !page.webkitRequestFullscreen) return;
      const play = e.target instanceof Element && e.target.closest('#btn-play, #btn-ranked, #btn-lobby-ready, #btn-rematch');
      if (asked && !play) return;
      asked = true;
      const lock = () => {
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        void o?.lock?.('landscape').catch(() => {});
      };
      if (document.fullscreenEnabled) void page.requestFullscreen({ navigationUI: 'hide' }).then(lock, () => {});
      else page.webkitRequestFullscreen?.();
    };
    document.addEventListener('click', goFullscreen, { ...opts, capture: true });
    document.addEventListener('pointerup', e => { if (e.pointerType === 'touch') goFullscreen(e); }, { ...opts, capture: true });
    // Each pad has its own owner. Lifting another finger or sliding past the edge does not release it.
    const pad = (sel: string, press: (e: PointerEvent) => void, release: (cancel: boolean) => void, move?: (e: PointerEvent) => void) => {
      const el = root.querySelector<HTMLElement>(sel)!;
      let id: number | null = null;
      const finish = (cancel: boolean) => {
        if (id === null) return;
        const old = id;
        id = null;
        delete el.dataset.held;
        if (el.hasPointerCapture(old)) el.releasePointerCapture(old);
        release(cancel);
      };
      this.cancelPads.push(() => finish(true));
      el.addEventListener('pointerdown', (e) => {
        if (!this.acceptingInput || id !== null || e.button !== 0) return;
        e.preventDefault();
        id = e.pointerId;
        el.setPointerCapture(id);
        el.dataset.held = '';
        press(e);
      }, opts);
      if (move) el.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); }, opts);
      el.addEventListener('pointerup', e => { if (e.pointerId === id) finish(false); }, opts);
      const cancel = (e: PointerEvent) => { if (e.pointerId === id) finish(true); };
      el.addEventListener('pointercancel', cancel, opts);
      el.addEventListener('lostpointercapture', cancel, opts);
    };
    const t = this.touch;
    const el = root.querySelector<HTMLElement>('#stick-move')!;
    const knob = el.querySelector<HTMLElement>('.knob')!;
    // Floating stick: the press point becomes the stick centre (clamped so the ring stays on screen).
    // Releasing returns the ring to its resting corner.
    let ox = 0, oy = 0, radius = 1;
    const place = (e: PointerEvent) => {
      el.style.left = el.style.top = el.style.bottom = '';
      const rest = el.getBoundingClientRect();
      radius = rest.width / 2;
      const vw = window.innerWidth, vh = window.visualViewport?.height ?? window.innerHeight;
      ox = Math.max(radius + 4, Math.min(vw - radius - 4, e.clientX));
      // Keep the whole ring inside the thumb zone, which starts below the top HUD strip.
      const top = zone.getBoundingClientRect().top;
      oy = Math.max(top + radius + 4, Math.min(vh - radius - 4, e.clientY));
      el.style.left = `${ox - radius}px`;
      el.style.top = `${oy - radius}px`;
      el.style.bottom = 'auto';
    };
    const move = (e: PointerEvent) => {
      let x = (e.clientX - ox) / radius;
      let y = (e.clientY - oy) / radius;
      const length = Math.hypot(x, y);
      if (length > 1) { x /= length; y /= length; }
      const travel = radius * 0.52;
      knob.style.transform = `translate(${x * travel}px, ${y * travel}px)`;
      if (y < -0.6 && t.my >= -0.6) this.queueJump('stickJump');
      if (y > 0.6 && t.my <= 0.6) this.taps.add('drop');
      t.mx = x; t.my = y;
    };
    const zone = root.querySelector<HTMLElement>('#stick-zone')!;
    pad('#stick-zone', (e) => {
      delete zone.dataset.held; // the visible ring carries the held state
      place(e);
      el.dataset.held = '';
      move(e);
    }, (cancel) => {
      delete el.dataset.held;
      el.style.left = el.style.top = el.style.bottom = '';
      knob.style.transform = '';
      t.mx = t.my = 0;
      if (cancel) { this.taps.delete('stickJump'); this.taps.delete('drop'); }
    }, move);
    for (const key of ['jump', 'block', 'aim'] as const) {
      pad('#btn-' + key, () => {
        if (key === 'aim') this.mouseAim = false;
        if (key === 'jump') this.queueJump(key);
        else this.taps.add(key);
        t[key] = true;
      }, (cancel) => {
        t[key] = false;
        if (cancel) this.taps.delete(key);
      });
    }
  }
}
