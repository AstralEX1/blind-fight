import Phaser from 'phaser';
import { ITEM } from '../sim/constants';
import type { GunItem, World } from '../sim/world';
import { drawWeapon, WEAPON_ART } from './weapons';

// Gun items on the ground (and falling in): the Stick Fight pistol block (flat dark navy) with a gold rim.
// Client-only drawing; the sim owns the position (World.guns). The emissive part (halo bloom, white muzzle core,
// falling comet trail, rising motes) is drawn by render/fx.ts from PICK, so it sits in the additive layer.

/** Latest world and time seen by drawPickups; render/fx.ts reads it to draw the glow of each drop. */
export const PICK: { w: World | null; t: number } = { w: null, t: 0 };
export const HEALTH_COLOR = 0x54ff96;
export const BOOST_COLOR = 0x55ffd0;

/** The aura and the physical pickup must bob together, even inside a low room. */
export function pickupY(it: GunItem, time: number): number {
  if (!it.landed) return it.y;
  return it.y + Math.sin(time * 3 + it.id) * 2 - (it.kind === 'boost' ? 20 : 6);
}

/** A dark hexagonal socket keeps the bolt legible over both ice and lava. */
function drawBolt(g: Phaser.GameObjects.Graphics, x: number, y: number, pulse: number): void {
  g.lineStyle(2.5, BOOST_COLOR, 0.32 + 0.38 * pulse);
  g.strokeCircle(x, y, 24 + 3 * pulse);
  g.beginPath();
  g.moveTo(x, y - 22);
  g.lineTo(x + 19, y - 11);
  g.lineTo(x + 19, y + 11);
  g.lineTo(x, y + 22);
  g.lineTo(x - 19, y + 11);
  g.lineTo(x - 19, y - 11);
  g.closePath();
  g.fillStyle(0x0b212c, 1);
  g.fillPath();
  g.lineStyle(6, 0x081420, 1);
  g.strokePath();
  g.lineStyle(3, BOOST_COLOR, 1);
  g.strokePath();
  // The same lightning silhouette as the starter card and its socket.
  g.beginPath();
  g.moveTo(x + 4, y - 15);
  g.lineTo(x - 12, y + 3);
  g.lineTo(x - 1, y + 3);
  g.lineTo(x - 4, y + 15);
  g.lineTo(x + 12, y - 4);
  g.lineTo(x + 1, y - 4);
  g.closePath();
  g.fillStyle(0xf0fffa, 1);
  g.fillPath();
  g.lineStyle(1, BOOST_COLOR, 1);
  g.strokePath();
}

export function drawPickups(g: Phaser.GameObjects.Graphics, w: World, time: number): void {
  PICK.w = w;
  PICK.t = time;
  for (const it of w.guns) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 5 + it.id);
    const x = it.x;
    const y = pickupY(it, time);
    if (it.kind === 'health') {
      g.lineStyle(2, HEALTH_COLOR, 0.4 + 0.4 * pulse);
      g.strokeCircle(x, y, 20 + pulse * 3);
      g.fillStyle(0x102e32, 1).fillRoundedRect(x - 16, y - 16, 32, 32, 8);
      g.lineStyle(3, HEALTH_COLOR).strokeRoundedRect(x - 16, y - 16, 32, 32, 8);
      g.fillStyle(0xf5fff8).fillRect(x - 4, y - 11, 8, 22).fillRect(x - 11, y - 4, 22, 8);
      continue;
    }
    if (it.kind === 'boost') {
      drawBolt(g, x, y, pulse);
      continue;
    }
    const art = WEAPON_ART[it.kind] ?? WEAPON_ART.pistol; // never crash on an unknown id
    g.lineStyle(2, art.color, 0.45 + 0.35 * pulse);
    g.strokeCircle(x, y, ITEM.halfW + 9 + pulse * 3);
    drawWeapon(g, it.kind, x - art.center * 0.72, y, -0.13, 0.72);
  }
}
