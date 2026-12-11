import Phaser from 'phaser';
import { ITEM } from '../sim/constants';
import { World } from '../sim/world';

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
    // Gold ring (the soft halo is additive, in fx.ts)
    g.lineStyle(2, 0xfbbf21, 0.45 + 0.4 * pulse);
    g.strokeCircle(x, y, ITEM.halfW + 8 + pulse * 3);
    // Pistol: gold rim under a dark body, barrel left-to-right, grip down.
    g.fillStyle(0xffe27a, 0.95);
    g.fillRect(x - ITEM.halfW - 1.5, y - ITEM.halfH - 1.5, ITEM.halfW * 2 + 3, ITEM.halfH * 1.4 + 3);
    g.fillRect(x - ITEM.halfW + 3.5, y + ITEM.halfH * 0.4 - 1.5, 10, 13);
    g.fillStyle(0x080818, 1);
    g.fillRect(x - ITEM.halfW, y - ITEM.halfH, ITEM.halfW * 2, ITEM.halfH * 1.4);
    g.fillRect(x - ITEM.halfW + 5, y + ITEM.halfH * 0.4, 6, 10);
    g.fillStyle(0xffffff, 1);
    g.fillRect(x + ITEM.halfW - 5, y - ITEM.halfH + 2, 3, 3); // muzzle spot (white-hot core)
  }
}
