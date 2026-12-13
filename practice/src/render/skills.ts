import type Phaser from 'phaser';
import type { Decoy, World } from '../sim/world';

/** Draws the public block skills after fighters and before their transient particles. */
export function drawSkills(
  g: Phaser.GameObjects.Graphics,
  world: World,
  colors: readonly [number, number],
  time: number,
): void {
  for (const decoy of world.decoys) drawDecoy(g, decoy, colors[decoy.owner], time);
  for (const p of world.players) {
    if (!p.alive) continue;
    if (p.stats.blockInvuln > 0 && p.invulnT > 0) drawShield(g, p.x, p.y, p.hh, p.invulnT, time);
    if (p.blockSlowT > 0) drawSlow(g, p.x, p.y + p.hh, p.blockSlowT / p.stats.blockSlowTime);
  }
}

function drawDecoy(g: Phaser.GameObjects.Graphics, d: Decoy, color: number, time: number): void {
  const s = d.bodyScale;
  const fade = Math.min(1, d.life / 0.25);
  const pulse = 0.5 + 0.5 * Math.sin(time * 12 + d.owner);
  const alpha = (0.28 + 0.24 * pulse) * fade;
  const headY = d.y - 25 * s;

  // Original hologram silhouette: the outline and orbit rings make it read as a temporary clone.
  g.lineStyle(2, color, alpha * 0.7);
  g.strokeCircle(d.x, d.y, 26 * s + pulse * 2);
  g.lineStyle(2, color, alpha * 0.9);
  g.strokeCircle(d.x, d.y + 33 * s, 17 * s);
  g.fillStyle(color, alpha * 0.2);
  g.fillCircle(d.x - 21 * s, d.y - 17 * s, 2.5 * s);
  g.fillCircle(d.x + 21 * s, d.y + 4 * s, 2.5 * s);

  g.lineStyle(4 * s, color, alpha);
  g.strokeCircle(d.x, headY, 7 * s);
  g.beginPath();
  g.moveTo(d.x, d.y - 17 * s);
  g.lineTo(d.x, d.y + 8 * s);
  g.moveTo(d.x, d.y - 11 * s);
  g.lineTo(d.x - 13 * s, d.y + 1 * s);
  g.moveTo(d.x, d.y - 11 * s);
  g.lineTo(d.x + 13 * s, d.y + 1 * s);
  g.moveTo(d.x, d.y + 8 * s);
  g.lineTo(d.x - 11 * s, d.y + 29 * s);
  g.moveTo(d.x, d.y + 8 * s);
  g.lineTo(d.x + 11 * s, d.y + 29 * s);
  g.strokePath();
  g.lineStyle(1.5, 0xffffff, alpha * 0.65);
  g.strokeCircle(d.x, headY, 7 * s);
}

function drawShield(g: Phaser.GameObjects.Graphics, x: number, y: number, halfHeight: number, left: number, time: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * 22);
  const radius = halfHeight + 9 + pulse * 3;
  const alpha = Math.min(0.9, 0.35 + left * 1.8);
  g.lineStyle(2.5 + pulse, 0x8cf5ff, alpha);
  g.strokeCircle(x, y, radius);
  g.lineStyle(1, 0xffffff, alpha * 0.65);
  g.strokeCircle(x, y, radius - 4);
  g.fillStyle(0x8cf5ff, 0.12 + pulse * 0.08);
  g.fillCircle(x, y, radius - 5);
}

function drawSlow(g: Phaser.GameObjects.Graphics, x: number, feet: number, remaining: number): void {
  const alpha = 0.5 + 0.35 * Math.min(1, remaining);
  g.lineStyle(2.5, 0xffbd62, alpha);
  g.strokeCircle(x, feet - 1, 18);
  for (let i = -1; i <= 1; i++) {
    const sx = x + i * 7;
    g.beginPath();
    g.moveTo(sx - 4, feet + 7);
    g.lineTo(sx + 4, feet + 7);
    g.strokePath();
  }
}