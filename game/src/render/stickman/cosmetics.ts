import Phaser from 'phaser';
import { CosmeticFx, Look, Slot } from '../alien/cosmetics';
import { Pen, artFx, drawBackArt, drawBodyArt, drawFaceArt, drawHatArt, drawMouthArt, drawHandArt } from '../alien/cosmetics-art';
import { Gfx } from '../alien/gfx';
import { SKINS, Skin } from '../alien/skins';
import { Dims, Pt, PT } from './rig';
import { drawSolarCrown, drawSolarMantle } from './solar-crown';

interface StickmanArtView {
  color: number;
  dark: number;
  skin: Skin | null;
  look: Look | null;
  cfx: CosmeticFx;
  dim: Dims;
  rig: { pts: Pt[] };
  face: 1 | -1;
  dead: boolean;
  flash: number;
  hurtT: number;
  blinkT: number;
  airUp: boolean;
  time: number;
}

const DEFAULT_FACE = SKINS[0];
function axis(from: Pt, to: Pt): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function pen(
  g: Phaser.GameObjects.Graphics,
  view: StickmanArtView,
  ox: number,
  oy: number,
  up: { x: number; y: number },
  slot: Slot,
  scale = view.dim.head / 12.5,
  sx = 1,
  sy = 1,
): Pen {
  return new Pen(
    g as unknown as Gfx,
    ox, oy, up.x, up.y, view.face, scale,
    view.flash > 0,
    view.look?.tint?.[slot] ?? 0,
    sx, sy,
  );
}

export function drawBackItem(g: Phaser.GameObjects.Graphics, view: StickmanArtView): void {
  const item = view.look?.back;
  if (!item || item === 'none') return;
  const pts = view.rig.pts;
  const pel = pts[PT.PELVIS];
  const chest = pts[PT.CHEST];
  const up = axis(pel, chest);
  const fx = artFx(view.cfx, view.face, view.airUp || view.dead);
  const p = pen(g, view, (pel.x + chest.x) / 2, (pel.y + chest.y) / 2, up, 'back', 0.66);
  if (view.look?.solarCrown) drawSolarMantle(p, fx);
  else drawBackArt(p, item, fx);
}

export function drawOutfit(g: Phaser.GameObjects.Graphics, view: StickmanArtView): void {
  const item = view.look?.body;
  if (!item || item === 'none') return;
  const pts = view.rig.pts;
  const pel = pts[PT.PELVIS];
  const chest = pts[PT.CHEST];
  const up = axis(pel, chest);
  const fx = artFx(view.cfx, view.face, view.airUp || view.dead);
  // Stretch the original accessory art along the short stick torso, without changing its width.
  const p = pen(g, view, chest.x, chest.y, up, 'body', view.dim.head / 12.5, 1.55, 3.45);
  drawBodyArt(p, item, fx);
}

export function drawHandItem(g: Phaser.GameObjects.Graphics, view: StickmanArtView, handId: number, elbowId: number, back: boolean): void {
  const item = view.look?.hands;
  if (!item || item === 'none') return;
  const pts = view.rig.pts;
  const hand = pts[handId];
  const elbow = pts[elbowId];
  const up = axis(elbow, hand);
  const fx = artFx(view.cfx, view.face, view.airUp || view.dead);
  drawHandArt(pen(g, view, hand.x, hand.y, up, 'hands', view.dim.head / 12.5, 0.9, 0.9), item, fx, back);
}

export function drawHeadDetails(g: Phaser.GameObjects.Graphics, view: StickmanArtView): void {
  const pts = view.rig.pts;
  const chest = pts[PT.CHEST];
  const head = pts[PT.HEAD];
  const up = axis(chest, head);
  const k = view.dim.head / 12.5;
  const face = pen(g, view, head.x, head.y, up, 'face');
  const dark = view.dark;

  if (view.dead) {
    for (const x of [1.7, 4.5]) {
      face.line(dark, 1.4, [[x - 1.1, 2.2], [x + 1.1, 0]]);
      face.line(dark, 1.4, [[x - 1.1, 0], [x + 1.1, 2.2]]);
    }
    face.ell(dark, 3.2, -3, 1.4, 1.8);
  } else if (view.blinkT > 0.015 || view.hurtT > 0.28) {
    face.line(dark, 1.6, [[1, 1.1], [2.5, 0.8]]);
    face.line(dark, 1.6, [[3.8, 0.8], [5.2, 1.1]]);
    face.line(dark, 0.9, [[2.2, -3.2], [3.7, -3.2]]);
  } else {
    for (const x of [1.8, 4.4]) {
      face.disc(dark, x, 1, 1.25);
      face.disc(0xffffff, x - 0.35, 1.45, 0.38, 0.9);
    }
    face.line(dark, 0.9, [[2, -3.1], [2.7, -3.5], [3.5, -3.5], [4.2, -3.1]]);
  }

  const fx = artFx(view.cfx, view.face, view.airUp || view.dead);
  const faceSkin = view.skin ?? DEFAULT_FACE;
  const mouth = view.look?.mouth;
  if (mouth && mouth !== 'none') drawMouthArt(face, mouth, fx, faceSkin);
  const faceItem = view.look?.face;
  if (faceItem && faceItem !== 'none') drawFaceArt(face, faceItem, fx, faceSkin);

  const hat = view.look?.hat;
  if (!hat || hat === 'none') {
    view.cfx.lastHat = null;
    return;
  }
  const anchor = { x: head.x + up.x * view.dim.head, y: head.y + up.y * view.dim.head };
  view.cfx.lastHat = { x: anchor.x, y: anchor.y, ux: up.x, uy: up.y, k, f: view.face };
  if (view.dead && view.cfx.piece) return;
  const hatPen = pen(g, view, anchor.x, anchor.y, up, 'hat', k);
  if (view.look?.solarCrown) drawSolarCrown(hatPen);
  else drawHatArt(hatPen, hat, fx);
}