import Phaser from 'phaser';
import { CanvasGfx } from '../render/alien/gfx';
import { FighterView } from '../render/fighter';
import { PT } from '../render/stickman/rig';
import { skinById } from '../render/alien/skins';
import { PREVIEW_MAP, previewPlayer } from '../scenes/Builder';
import { drawFinishThumb } from '../render/weapons';
import type { Look, Slot } from '../render/alien/cosmetics';
import type { GearSlot } from '../loot/catalog';
import { drawGearArt } from './gear-art';

// ---- thumbnails: the same drawing code, on a 2D canvas ----------------------------------------------

type Focus = 'body' | 'head' | 'face' | 'mouth' | 'torso' | 'back' | 'hands';
// Frame the actual rig joint, so small items remain visible after changing the pose.
function crop(v: FighterView, focus: Focus) {
  const P = v.rig.pts;
  const head = P[PT.HEAD], chest = P[PT.CHEST], hand = P[PT.HAND_A], hips = P[PT.PELVIS];
  switch (focus) {
    case 'head': return {x: head.x, y: head.y - 6, span: 37};
    case 'face': return {x: head.x + 2, y: head.y, span: 23};
    case 'mouth': return {x: head.x + 2, y: head.y + 2, span: 22};
    case 'hands': return {x: hand.x, y: hand.y, span: 29};
    case 'back': return {x: chest.x - 6, y: chest.y + 6, span: 59};
    case 'torso': return {x: (chest.x + hips.x) / 2, y: (chest.y + hips.y) / 2, span: 37};
    case 'body': return {x: hips.x + 3, y: hips.y - 8, span: 91};
  }
}

let kit: { v: FighterView; p: ReturnType<typeof previewPlayer> } | null = null;

function drawThumb(cv: HTMLCanvasElement, look: Look, focus: Focus): void {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  if (!kit) {
    const p = previewPlayer();
    const v = new FighterView(0xffffff, 0x888888, p.x, p.y, skinById(look.skin) ?? null);
    v.showHud = false;
    kit = { v, p };
  }
  const { v, p } = kit;
  // A tile shows one slot: the other slots are hidden so the item reads clearly (the body tab shows everything).
  const only = (s: Slot, f: Focus) => (focus === f ? look[s] : 'none');
  const shown: Look = focus === 'body' ? look : { ...look, hat: only('hat', 'head'), face: only('face', 'face'), mouth: only('mouth', 'mouth'), body: only('body', 'torso'), back: only('back', 'back'), hands: only('hands', 'hands') };
  const skin = skinById(look.skin);
  v.color = skin?.accent ?? 0xffffff;
  v.dark = skin?.dark ?? 0x888888;
  v.setLook(shown);
  v.reset(p.x, p.y);
  v.update(p, PREVIEW_MAP, 1 / 60); // first update snaps the rig to the standing pose
  const f = crop(v,focus);
  const S = cv.width;
  const sc = S / f.span;
  ctx.clearRect(0, 0, S, S);
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.scale(sc, sc);
  ctx.translate(-f.x, -f.y);
  v.draw(new CanvasGfx(ctx) as unknown as Phaser.GameObjects.Graphics, p, 0);
  ctx.restore();
}

const FOCUS: Record<'skin' | Exclude<GearSlot, 'finish'>, Focus> = {
  skin: 'body', hat: 'head', face: 'face', mouth: 'mouth', body: 'torso', back: 'back', hands: 'hands',
};

export function drawPreview(cv: HTMLCanvasElement, look: Look, slot: 'skin' | GearSlot): void {
  if (slot === 'finish') drawFinishThumb(cv, look.finish ?? 'none');
  else if (slot !== 'skin' && look[slot] !== 'none') drawGearArt(cv, look, slot);
  else drawThumb(cv, look, FOCUS[slot]);
}
