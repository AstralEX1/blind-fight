import type Phaser from 'phaser';
import { TILE, WEAPONS, type WeaponId } from '../sim/constants';
import { solidAt, type MapData } from '../sim/map';
import { returning, toyFlight } from '../sim/toys';
import type { Bullet, Player } from '../sim/world';
import type { FighterView } from './fighter';
import { CanvasGfx, type Gfx } from './alien/gfx';
import { finishById } from '../loot/finishes';
import { drawDecal } from './finish-art';

type Graphics = Phaser.GameObjects.Graphics;
// Art dimensions and tints: not in sources: chosen.
export const WEAPON_ART: Record<WeaponId, { color: number; tip: number; center: number }> = {
  pistol:  { color: 0xffcc68, tip: 16, center: 5 },
  shotgun: { color: 0xff9877, tip: 27, center: 9 },
  sniper:  { color: 0x7deaff, tip: 44, center: 12 },
  uzi:     { color: 0xb2ff97, tip: 16, center: 4 },
  minigun: { color: 0xffd572, tip: 35, center: 9 },
  rocket:  { color: 0xffa75d, tip: 33, center: 8 },
  grenade: { color: 0xb9eb68, tip: 7, center: 1 },
  sword:   { color: 0xbfc4ff, tip: 44, center: 18 },
  arcLance:{ color: 0x75f3e8, tip: 68, center: 25 },
  mitt:    { color: 0xff526f, tip: 29, center: 11 },
  jelly:   { color: 0xd88aff, tip: 17, center: 3 },
  loop:    { color: 0x9bff56, tip: 24, center: 10 },
  puff:    { color: 0x52e7ff, tip: 25, center: 8 },
  hopstar: { color: 0xffdc3f, tip: 24, center: 8 },
};

// The shared rig calls drawWeapon with a grip transform, not a player. Scope the action
// pose to that one draw: never apply it to a pickup or to the projectile itself.
const activeGrip = new WeakMap<Gfx, FighterView>();
export function drawEquipped(g: Graphics, view: FighterView, p: Player, time: number, leader: boolean, shots: readonly Bullet[]): void {
  const active = (p.weapon === 'mitt' && view.punchAge < 0.22) ||
    (p.weapon === 'loop' && shots.some(b => b.kind === 'loop'));
  if (!active) return view.draw(g, p, time, leader);
  activeGrip.set(g, view);
  try { view.draw(g, p, time, leader); }
  finally { activeGrip.delete(g); }
}

/** Same vector silhouettes on a grip, a pickup, and a discarded spinning weapon. */
export function drawWeapon(g: Gfx, kind: WeaponId, x: number, y: number, a: number, scale = 1, flip = 1, white = false, finishId?: string): void {
  const c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  const finish = white ? undefined : finishById(finishId);
  const accent = white ? 0xffffff : finish?.trim ?? WEAPON_ART[kind].color;
  const edge = white ? 0xffffff : 0x100f20;
  const metal = white ? 0xffffff : finish?.base ?? 0x41455d;
  const shade = white ? 0xffffff : finish?.shadow ?? 0x292a3d;
  const enamel = finish?.base ?? accent;
  const point = (u: number, v: number) => ({ x: x + c * u - s * v * flip, y: y + s * u + c * v * flip });
  const poly = (color: number, coords: number[]) => {
    g.fillStyle(color, 1);
    const first = point(coords[0], coords[1]);
    g.beginPath(); g.moveTo(first.x, first.y);
    for (let i = 2; i < coords.length; i += 2) {
      const q = point(coords[i], coords[i + 1]); g.lineTo(q.x, q.y);
    }
    g.closePath(); g.fillPath();
  };
  const box = (color: number, x0: number, y0: number, w: number, h: number) => poly(color, [x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h]);
  const circle = (color: number, u: number, v: number, r: number) => {
    const q = point(u, v); g.fillStyle(color, 1); g.fillCircle(q.x, q.y, r * scale);
  };
  const decal = (u: number, v: number, w: number, h: number) => {
    if (finish) drawDecal(finish, u, v, w, h, poly, circle);
  };
  const panel = (u: number, v: number, w: number, h: number) => {
    box(metal, u, v, w, h);
    decal(u, v, w, h);
  };
  switch (kind) {
    case 'mitt': {
      // Pleated cuff, padded knuckles and a separate thumb.
      const age = activeGrip.get(g)?.punchAge ?? 0;
      const extend = 13 * Math.max(0, Math.min(age / 0.08, (0.22 - age) / 0.14));
      const fold = 4 + extend / 3;
      box(edge,-7,-9,9,18); box(finish?.trim ?? 0xffcf5a,-5,-7,5,14);
      for (let i = 0; i < 3; i++) {
        const u = fold * i;
        poly(edge,[u,-8,u+fold+1,-5,u+fold+1,5,u,8]);
        box(0xfff3c9,u+1,-5,fold*0.45,10);
      }
      circle(edge,18+extend,-2,12); circle(edge,12+extend,6,7);
      circle(enamel,18+extend,-2,9.5); circle(enamel,12+extend,6,4.6);
      decal(10+extend,-5,16,7);
      circle(0xffffff,16+extend,-7,2.5); box(finish?.shadow ?? 0xb62653,18+extend,3,6,2);
      break;
    }
    case 'jelly':
      // A mushroom handle grips the thick, soft stamp face.
      circle(edge,2,-7,8); circle(accent,2,-7,5.5); circle(0xffffff,0,-9,1.9);
      box(edge,-2,-3,8,7); box(0xffe0ff,0,-3,4,7);
      poly(edge,[-13,11,-10,0,14,0,17,11,14,14,-10,14]);
      poly(enamel,[-10,10,-8,2,12,2,14,10,12,11,-8,11]);
      if (finish) decal(-8,2,20,7);
      else box(0xffffff,-7,4,10,2);
      box(finish?.shadow ?? 0x8e46c8,-9,9,22,2);
      break;
    case 'loop': {
      if (activeGrip.has(g)) {
        // The ring is away. Leave the cuff and the ammo display in place.
        box(edge,-5,-6,10,12); box(accent,-2,-5,4,10);
        break;
      }
      const q = point(10,0);
      g.lineStyle(9 * scale,edge,1); g.strokeCircle(q.x,q.y,10 * scale);
      g.lineStyle(5 * scale,enamel,1); g.strokeCircle(q.x,q.y,10 * scale);
      if (finish) {
        circle(shade,3,7,2.5); circle(shade,17,-7,2.5);
      }
      circle(finish?.trim ?? 0xffffff,3,-7,2.5); circle(finish?.trim ?? 0xffffff,17,7,2.5);
      break;
    }
    case 'puff':
      // The fish faces the aim ray. Its fins stay legible at pickup scale.
      poly(edge,[-11,-9,4,0,-11,9]); poly(accent,[-9,-5,0,0,-9,5]);
      poly(edge,[0,-6,3,-15,9,-10,16,-15,17,-5,14,14,7,10,1,14]);
      circle(edge,9,0,12); circle(enamel,9,0,9.6);
      circle(finish?.shadow ?? 0xe4fbff,9,4,5.5); decal(1,-3,15,5);
      circle(edge,13,-3,3.8); circle(0xffffff,14,-4,1.5);
      circle(edge,21,1,4); circle(0xffac56,21,1,2.4); circle(0xffffff,5,-4,2);
      break;
    case 'hopstar':
      poly(edge,[8,-17,14,-6,26,-5,17,4,19,16,8,10,-3,16,-1,4,-10,-5,2,-6]);
      poly(enamel,[8,-12,12,-4,21,-3,14,3,16,11,8,7,0,11,2,3,-5,-3,4,-4]);
      poly(finish?.trim ?? 0xffffff,[8,-7,10,-1,15,0,10,2,8,6,6,2,1,0,6,-1]);
      break;
    case 'pistol':
      poly(edge, [-7,-6,16,-6,16,3,4,3,2,13,-6,13,-4,3,-7,3]);
      panel(-5,-4,19,5); box(accent,8,-4,6,2);
      break;
    case 'shotgun':
      poly(edge, [-13,-6,27,-6,27,5,5,5,2,11,-6,11,-5,5,-13,9]);
      panel(-11,-4,36,5); box(accent,8,1,14,5);
      box(shade,11,2,2,3); box(shade,16,2,2,3); box(shade,21,2,1.5,3);
      break;
    case 'sniper':
      poly(edge, [-20,-4,7,-4,7,-2,39,-2,39,-4,44,-4,44,3,10,3,5,6,1,12,-5,12,-4,5,-19,8]);
      panel(-16,-2,55,3); box(edge,-4,-12,20,6);
      box(metal,-3,-11,18,3); box(accent,12,-12,4,5); box(accent,40,-3,3,3);
      break;
    case 'uzi':
      poly(edge, [-10,-8,13,-8,13,-3,16,-3,16,2,9,2,9,15,1,15,1,5,-8,5]);
      panel(-8,-6,19,7); box(accent,2,-5,8,3); box(shade,3,4,4,9);
      break;
    case 'minigun':
      circle(edge,2,8,12); circle(metal,2,8,9); circle(accent,2,8,5); circle(shade,2,8,2);
      box(edge,-14,-10,29,15); panel(-11,-8,24,6); box(accent,-10,-7,3,10);
      box(edge,12,-8,23,12); box(metal,13,-6,21,2); box(metal,13,-1,21,2);
      box(accent,28,-9,4,14);
      break;
    case 'rocket':
      poly(edge, [-18,-10,-10,-7,19,-7,24,-11,33,-11,33,10,23,10,18,6,4,6,1,13,-6,13,-4,6,-11,6,-18,10]);
      panel(-13,-5,38,8); box(accent,5,-6,5,11); box(accent,24,-8,6,13); box(shade,29,-7,3,12);
      break;
    case 'grenade':
      circle(edge,1,1,8.5); circle(accent,1,1,6.5); circle(shade,1,2,4.7);
      box(edge,-4,-12,10,6); box(metal,-3,-11,8,3); circle(accent,7,-8,2.5);
      break;
    case 'sword':
      poly(edge, [-9,-3,4,-3,4,-9,9,-9,9,-5,36,-5,44,0,36,5,9,5,9,9,4,9,4,3,-9,3]);
      poly(enamel, [9,-3,35,-3,42,0,35,3,9,3]);
      if (finish) decal(9,-3,26,6);
      else poly(0xffffff, [10,-2,35,-2,40,0,10,0]);
      box(finish?.trim ?? 0xffcb6b,5,-7,3,14); box(metal,-8,-2,11,4);
      break;
    case 'arcLance':
      circle(edge,-8,0,10); circle(accent,-8,0,7); circle(0xffffff,-8,0,3);
      poly(edge, [-2,-6,42,-4,68,0,42,4,-2,6]);
      poly(enamel, [0,-2,42,-2,60,0,42,2,0,2]);
      if (finish) decal(0,-2,42,4);
      else poly(0xffffff, [12,-1,47,-1,56,0,47,1,12,1]);
      break;
  }
}

/** The same held-item art as the builder, including the original "none" finish. */
export function drawFinishThumb(canvas: HTMLCanvasElement, id: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const scale = Math.min(width / 63, height / 49);
  const angle = -Math.PI / 6;
  ctx.clearRect(0, 0, width, height);
  drawWeapon(new CanvasGfx(ctx), 'rocket', width / 2 - 7.5 * Math.cos(angle) * scale,
    height / 2 - 7.5 * Math.sin(angle) * scale, angle, scale, 1, false, id);
}

export function drawSight(g: Graphics, map: MapData, x: number, y: number, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  let d = 0;
  for (; d < 1600; d += 4) if (solidAt(map, x + c * d, y + s * d)) break;
  const ex = x + c * d, ey = y + s * d;
  g.lineStyle(2.5, 0xa90051, 0.86); g.lineBetween(x, y, ex, ey);
  g.lineStyle(1, 0xff427f, 0.87); g.lineBetween(x, y, ex, ey);
  if (d < 1600) { g.fillStyle(0xff8aa7, 1); g.fillCircle(ex, ey, 2.4); }
}

function drawToyAction(g: Graphics, b: Bullet): void {
  const { x, y, age, weapon } = b;
  const art = WEAPON_ART[weapon];
  if (b.kind === 'jelly') {
    const wobble = Math.sin(age * 9);
    const width = TILE - 3 + wobble * 2;
    g.fillStyle(0x241535,1); g.fillEllipse(x,y-4,TILE+2,12);
    g.fillStyle(0x9f40d6,1); g.fillEllipse(x,y-6,width,10);
    g.fillStyle(art.color,1); g.fillEllipse(x,y-9-wobble,width,8);
    g.lineStyle(2,0xffecff,1); g.strokeEllipse(x,y-9-wobble,width-2,7);
    const top = y - 21 - 2 * wobble;
    g.lineStyle(5,0x38164e,1); g.lineBetween(x-6,top+5,x,top); g.lineBetween(x,top,x+6,top+5);
    g.lineStyle(2.5,0xffffff,1); g.lineBetween(x-6,top+5,x,top); g.lineBetween(x,top,x+6,top+5);
    return;
  }
  const dir = Math.atan2(b.vy,b.vx), dx = Math.cos(dir), dy = Math.sin(dir);
  if (b.kind === 'puff') {
    const r = b.r + 1.5 + Math.sin(age * 11);
    g.fillStyle(art.color,0.32); g.fillCircle(x,y,r);
    g.lineStyle(3.5,0x16314e,0.92); g.strokeCircle(x,y,r);
    g.lineStyle(1.8,0xc9ffff,1); g.strokeCircle(x,y,r);
    g.fillStyle(0xffffff,1); g.fillCircle(x-r*0.45,y-r*0.62,2.2);
    for (let i = 0; i < 2; i++) {
      const d = r + 5 + i*7;
      g.strokeCircle(x-dx*d,y-dy*d-i*4,2.5-i);
    }
    drawWeapon(g,weapon,x-dx*5,y-dy*5,dir,0.56,dx < 0 ? -1 : 1);
    return;
  }
  // The wake flips with the disc. A white glint marks the return, not a ricochet.
  const home = returning(b);
  for (const side of [-1,1]) {
    const ex = x - dy*side*6, ey = y + dx*side*6;
    g.lineStyle(3,home ? 0xffffff : art.color,0.74);
    g.lineBetween(ex-dx*7,ey-dy*7,ex-dx*25,ey-dy*25);
  }
  const angle = (home ? -1 : 1) * age * (b.kind === 'loop' ? 10 : 6);
  const scale = b.kind === 'loop' ? 0.92 : 0.79;
  const offset = scale * art.center;
  drawWeapon(g,weapon,x-Math.cos(angle)*offset,y-Math.sin(angle)*offset,angle,scale);
}

export function drawSpecialProjectiles(g: Graphics, bullets: readonly Bullet[]): void {
  for (const b of bullets) {
    if (toyFlight(b.kind)) { drawToyAction(g, b); continue; }
    if (b.kind === 'thrown') drawWeapon(g, b.weapon, b.x, b.y, b.life * 18 + b.id, 0.72);
    if (b.kind === 'grenade') {
      const a = b.life * 11;
      drawWeapon(g, 'grenade', b.x, b.y, a, 0.78);
      const warn = b.life <= 0.6;
      if (warn) {
        g.lineStyle(1.5, 0xff9468, 0.16 + 0.14 * (1 - Math.max(0, b.life) / 0.6)); // not in sources: chosen
        g.strokeCircle(b.x, b.y, WEAPONS.grenade.blast!);
      }
      const lit = Math.cos(b.life * (warn ? 27 : 11)) > -0.1;
      if (lit) {
        g.fillStyle(warn ? 0xff784f : 0xffde9a, 0.28); g.fillCircle(b.x, b.y, 11);
        g.fillStyle(warn ? 0xff9a6a : 0xffeed0, 1); g.fillCircle(b.x, b.y, 3);
      }
    }
    if (b.kind === 'rocket') {
      const n = Math.hypot(b.vx, b.vy) || 1, dx = b.vx / n, dy = b.vy / n;
      g.lineStyle(10, 0x282333, 1); g.lineBetween(b.x - dx * 13, b.y - dy * 13, b.x, b.y);
      g.lineStyle(6, 0xff9958, 1); g.lineBetween(b.x - dx * 8, b.y - dy * 8, b.x + dx * 4, b.y + dy * 4);
      g.fillStyle(0xffe0a5, 1); g.fillCircle(b.x, b.y, 3.6);
    }
  }
}

export function drawWeaponPop(g: Graphics, p: Player, kind: WeaponId, left: number, text: Phaser.GameObjects.Text | null): Phaser.GameObjects.Text | null {
  if (left <= 0 || !p.alive) { text?.setVisible(false); return text; }
  if (!text) {
    text = g.scene.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '15px', fontStyle: 'bold', stroke: '#141319', strokeThickness: 4 }).setOrigin(0.5).setDepth(23);
    if (g.parentContainer) g.parentContainer.add(text);
  }
  if (text.text !== WEAPONS[kind].name) text.setText(WEAPONS[kind].name).setColor(`#${WEAPON_ART[kind].color.toString(16).padStart(6, '0')}`);
  return text.setPosition(g.x + p.x, g.y + p.y - p.hh - 41 - (1 - left / 0.8) * 12)
    .setVisible(true).setAlpha(Math.min(1, left * 7)).setScale(1 + Math.sin(Math.max(0, left - 0.63) * 18) * 0.3);
}
