import Phaser from 'phaser';
import { Arena, PALETTE } from './scenes/Arena';
import { GalleryScene } from './render/alien/gallery';
import { RigScene } from './render/stickman/sandbox';
import { WORLD_H, WORLD_W } from './sim/constants';
import './style.css';

const q = new URLSearchParams(location.search);
// ?gallery=1: alien skin gallery (any build); ?rig=1: stickman rig sandbox (dev only).
const scene = q.has('gallery') ? [GalleryScene] : import.meta.env.DEV && q.has('rig') ? [RigScene] : [Arena];

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: WORLD_W,
  height: WORLD_H,
  backgroundColor: PALETTE.bg,
  antialias: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  input: { activePointers: 3 },
  fps: { target: 60 },
  scene,
});
if (import.meta.env.DEV) (window as unknown as { __game: Phaser.Game }).__game = game;