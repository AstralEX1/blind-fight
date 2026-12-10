import Phaser from 'phaser';
import { Arena, PALETTE } from './scenes/Arena';
import { RigScene } from './render/stickman/sandbox';
import { WORLD_H, WORLD_W } from './sim/constants';
import './style.css';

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
  scene: import.meta.env.DEV && new URLSearchParams(location.search).has('rig') ? [RigScene] : [Arena],
});
if (import.meta.env.DEV) (window as unknown as { __game: Phaser.Game }).__game = game;
