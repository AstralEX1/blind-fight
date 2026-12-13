import type Phaser from 'phaser';
import { WEAPONS, type WeaponId } from '../sim/constants';
import { solidAt, type MapData } from '../sim/map';
import type { Bullet, Player } from '../sim/world';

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
};

/** Same vector silhouettes on a grip, a pickup, and a discarded spinning weapon. */
export function drawWeapon(g: Graphics, kind: WeaponId, x: number, y: number, a: number, scale = 1, flip = 1, white = false): void {
  const c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  const accent = white ? 0xffffff : WEAPON_ART[kind].color;
  const edge = white ? 0xffffff : 0x100f20;
  const metal = white ? 0xffffff : 0x41455d;
  const shade = white ? 0xffffff : 0x292a3d;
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
  switch (kind) {
    case 'pistol':
      poly(edge, [-7,-6,16,-6,16,3,4,3,2,13,-6,13,-4,3,-7,3]);
      box(metal,-5,-4,19,5); box(accent,8,-4,6,2);
      break;
    case 'shotgun':
      poly(edge, [-13,-6,27,-6,27,5,5,5,2,11,-6,11,-5,5,-13,9]);
      box(metal,-11,-4,36,5); box(accent,8,1,14,5);
      box(shade,11,2,2,3); box(shade,16,2,2,3); box(shade,21,2,1.5,3);
      break;
    case 'sniper':
      poly(edge, [-20,-4,7,-4,7,-2,39,-2,39,-4,44,-4,44,3,10,3,5,6,1,12,-5,12,-4,5,-19,8]);
      box(metal,-16,-2,55,3); box(edge,-4,-12,20,6);
      box(metal,-3,-11,18,3); box(accent,12,-12,4,5); box(accent,40,-3,3,3);
      break;
    case 'uzi':
      poly(edge, [-10,-8,13,-8,13,-3,16,-3,16,2,9,2,9,15,1,15,1,5,-8,5]);
      box(metal,-8,-6,19,7); box(accent,2,-5,8,3); box(shade,3,4,4,9);
      break;
    case 'minigun':
      circle(edge,2,8,12); circle(metal,2,8,9); circle(accent,2,8,5); circle(shade,2,8,2);
      box(edge,-14,-10,29,15); box(metal,-11,-8,24,6); box(accent,-10,-7,3,10);
      box(edge,12,-8,23,12); box(metal,13,-6,21,2); box(metal,13,-1,21,2);
      box(accent,28,-9,4,14);
      break;
    case 'rocket':
      poly(edge, [-18,-10,-10,-7,19,-7,24,-11,33,-11,33,10,23,10,18,6,4,6,1,13,-6,13,-4,6,-11,6,-18,10]);
      box(metal,-13,-5,38,8); box(accent,5,-6,5,11); box(accent,24,-8,6,13); box(shade,29,-7,3,12);
      break;
    case 'grenade':
      circle(edge,1,1,8.5); circle(accent,1,1,6.5); circle(shade,1,2,4.7);
      box(edge,-4,-12,10,6); box(metal,-3,-11,8,3); circle(accent,7,-8,2.5);
      break;
    case 'sword':
      poly(edge, [-9,-3,4,-3,4,-9,9,-9,9,-5,36,-5,44,0,36,5,9,5,9,9,4,9,4,3,-9,3]);
      poly(accent, [9,-3,35,-3,42,0,35,3,9,3]);
      poly(0xffffff, [10,-2,35,-2,40,0,10,0]);
      box(0xffcb6b,5,-7,3,14); box(metal,-8,-2,11,4);
      break;
    case 'arcLance':
      circle(edge,-8,0,10); circle(accent,-8,0,7); circle(0xffffff,-8,0,3);
      poly(edge, [-2,-6,42,-4,68,0,42,4,-2,6]);
      poly(accent, [0,-2,42,-2,60,0,42,2,0,2]);
      poly(0xffffff, [12,-1,47,-1,56,0,47,1,12,1]);
      break;
  }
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

export function drawSpecialProjectiles(g: Graphics, bullets: readonly Bullet[]): void {
  for (const b of bullets) {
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