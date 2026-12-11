import Phaser from 'phaser';
import { ITEM } from '../sim/constants';
import { World } from '../sim/world';
import { drawWeapon, WEAPON_ART } from './weapons';

// Gun items on the ground (and falling in): the Stick Fight pistol block (flat dark navy) with a gold rim.
// Client-only drawing; the sim owns the position (World.guns). The emissive part (halo bloom, white muzzle core,
// falling comet trail, rising motes) is drawn by render/fx.ts from PICK, so it sits in the additive layer.

/** Latest world and time seen by drawPickups; render/fx.ts reads it to draw the glow of each drop. */
export const PICK: { w: World | null; t: number } = { w: null, t: 0 };

export function drawPickups(g: Phaser.GameObjects.Graphics, w: World, time: number): void {
  PICK.w = w;
  PICK.t = time;
  for (const it of w.guns) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 5 + it.id);
    const bob = it.landed ? Math.sin(time * 3 + it.id) * 2 - 6 : 0; // lifted a little so it reads on the floor
    const x = it.x;
    const y = it.y + bob;
    const art = WEAPON_ART[it.kind];
    g.lineStyle(2, art.color, 0.45 + 0.35 * pulse);
    g.strokeCircle(x, y, ITEM.halfW + 9 + pulse * 3);
    drawWeapon(g, it.kind, x - art.center * 0.72, y, -0.13, 0.72);
  }
}
