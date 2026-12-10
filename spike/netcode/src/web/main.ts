// Debug canvas client: local prediction + reconcile, remote interpolation, desktop keys/mouse and touch buttons.
import { DT, Interp, MAPS, Predictor, packInput } from '../core';
import type { PlayerInput, SnapMsg } from '../core';
import { inputs, simHash } from '../simhash';
import { COLS, ROWS, TILE } from '../../../../game/src/sim/constants';
import { MOVE } from '../../../../game/src/sim/constants';

(window as any).__simHash = (n = 3600) => simHash(inputs(42, n)); // compare with `npm run determinism`

const cv = document.getElementById('c') as HTMLCanvasElement;
const g = cv.getContext('2d')!;
const hud = document.getElementById('hud')!;
const q = new URLSearchParams(location.search);
const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/${location.search}`);
const simLag = Number(q.get('lag') ?? 0); // artificial one-way delay in ms, both directions
const delayed = (fn: () => void) => (simLag ? setTimeout(fn, simLag) : fn());

let pred: Predictor | null = null;
const interp = new Interp();
let rtt = 0, snaps = 0, lastCorr = 0, maxCorr = 0, bigCorr = 0, tickAcc = 0, lastT = performance.now();
let unsent: ReturnType<typeof packInput>[] = [], firstSeq = 1;

// input state
const keys = new Set<string>();
let aim = 0, fire = false, jumpEdge = false, blockEdge = false, mouse = { x: 640, y: 360 };
const hold = (id: string, k: string) => {
  const el = document.getElementById(id)!;
  el.addEventListener('pointerdown', (e) => { keys.add(k); e.preventDefault(); });
  const up = () => keys.delete(k);
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up);
};
hold('bl', 'a'); hold('br', 'd'); hold('bj', 'w'); hold('bc', 's'); hold('bb', 'e');
addEventListener('keydown', (e) => { if (!keys.has(e.key.toLowerCase())) { if (['w', ' ', 'arrowup'].includes(e.key.toLowerCase())) jumpEdge = true; if (e.key.toLowerCase() === 'e' || e.key === 'Shift') blockEdge = true; } keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
const toWorld = (e: { clientX: number; clientY: number }) => { const r = cv.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 1280, y: ((e.clientY - r.top) / r.height) * 720 }; };
cv.addEventListener('pointermove', (e) => { mouse = toWorld(e); });
cv.addEventListener('pointerdown', (e) => { mouse = toWorld(e); fire = true; });
addEventListener('pointerup', () => (fire = false));
document.getElementById('bj')!.addEventListener('pointerdown', () => (jumpEdge = true));
document.getElementById('bb')!.addEventListener('pointerdown', () => (blockEdge = true));

function readInput(): PlayerInput {
  const me = pred!.world.players[pred!.you];
  aim = Math.atan2(mouse.y - (me.y + pred!.offY - 20), mouse.x - (me.x + pred!.offX));
  const mx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  const inp = { mx, jumpHeld: keys.has('w') || keys.has(' ') || keys.has('arrowup'), jumpPressed: jumpEdge, aim, fire, block: blockEdge, crouch: keys.has('s') || keys.has('arrowdown') };
  jumpEdge = false; blockEdge = false; // edges are consumed exactly once per fixed tick
  return inp;
}

ws.onmessage = (ev) => {
  const str = ev.data as string;
  delayed(() => {
    const m = JSON.parse(str);
    if (m.t === 'hello') { pred = new Predictor(m.you, m.map, m.stats); requestAnimationFrame(frame); }
    else if (m.t === 's' && pred) {
      const c = pred.onSnapshot(m as SnapMsg);
      snaps++; lastCorr = c.mag; if (c.mag > maxCorr) maxCorr = c.mag; if (c.mag > 8) bigCorr++;
      const r = (m as SnapMsg).w.p[pred.you === 0 ? 1 : 0];
      interp.push(performance.now(), r.x, r.y, r.aim);
    } else if (m.t === 'pong') rtt = performance.now() - m.c;
  });
};
const send = (o: unknown) => { const s = JSON.stringify(o); delayed(() => ws.readyState === 1 && ws.send(s)); };
setInterval(() => send({ t: 'ping', c: performance.now() }), 1000);

function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(now - lastT, 100); lastT = now; tickAcc += dt;
  while (tickAcc >= DT * 1000) { // fixed 60 Hz regardless of display rate (120 Hz phones run 2 frames per tick)
    tickAcc -= DT * 1000;
    const rec = pred!.localStep(readInput());
    if (!unsent.length) firstSeq = rec.seq;
    unsent.push(packInput(rec.inp));
  }
  if (unsent.length >= 2) { send({ t: 'in', s: firstSeq, i: unsent }); unsent = []; }
  pred!.decay(dt / 1000);
  draw(now);
}

function draw(now: number) {
  const w = pred!.world, you = pred!.you;
  g.fillStyle = '#1b1f2a'; g.fillRect(0, 0, 1280, 720);
  g.fillStyle = '#556';
  const map = MAPS[0];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (map.solid[r * COLS + c]) g.fillRect(c * TILE, r * TILE, TILE, TILE);
  const rem = interp.at(now);
  w.players.forEach((p, i) => {
    let x = p.x, y = p.y, a = p.aim;
    if (i === you) { x += pred!.offX; y += pred!.offY; } else if (rem) { x = rem.x; y = rem.y; a = rem.aim; }
    g.fillStyle = !p.alive ? '#633' : i === you ? '#4cf' : '#fa4';
    g.fillRect(x - MOVE.hw, y - p.hh, MOVE.hw * 2, p.hh * 2);
    g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(x, y - 20); g.lineTo(x + Math.cos(a) * 34, y - 20 + Math.sin(a) * 34); g.stroke();
    g.fillStyle = '#fff'; g.fillText(`hp ${Math.max(0, p.hp)} ammo ${p.ammo}`, x - 30, y - p.hh - 6);
  });
  g.fillStyle = '#ff0'; for (const b of w.bullets) { g.beginPath(); g.arc(b.x, b.y, 5, 0, 7); g.fill(); }
  hud.textContent = `you=${you}  rtt ${rtt.toFixed(0)} ms${simLag ? ` (+${simLag * 2} simulated)` : ''}  snaps ${snaps}\nlast correction ${lastCorr.toFixed(1)} px  max ${maxCorr.toFixed(0)}  >8px: ${bigCorr}\npending inputs ${pred!.pending.length}`;
}
