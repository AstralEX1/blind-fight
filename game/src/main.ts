import Phaser from 'phaser';
import { Arena, PALETTE } from './scenes/Arena';
import { GalleryScene } from './render/alien/gallery';
import { RigScene } from './render/stickman/sandbox';
import { WORLD_H, WORLD_W } from './sim/constants';
import { VIEW_SCALE } from './render/view';
import './style.css';
import './ui/title.css';
import './economy/arena';
import { installFastFill } from './render/fastfill';

installFastFill();

// Phone browsers resize the layout when the address bar shows or hides. That rescales the FIT canvas
// and looks like a zoom. Keep the stage size, and update it only when the width changes (rotation).
{
  const root = document.documentElement;
  const stage = document.getElementById('game');
  let w = 0;
  const pin = (force: boolean) => {
    const vv = window.visualViewport;
    const nw = Math.round(vv?.width ?? window.innerWidth);
    const nh = Math.round(vv?.height ?? window.innerHeight);
    if (!force && w === nw && navigator.maxTouchPoints > 0) return;
    w = nw;
    const px = `${nh}px`;
    root.style.height = px;
    document.body.style.height = px;
    // Keep the pin, but let CSS subtract the HUD and touch gutters before Phaser measures FIT.
    stage?.style.setProperty('--stage-height', px);
  };
  pin(true);
  window.addEventListener('resize', () => pin(false));
  window.addEventListener('orientationchange', () => requestAnimationFrame(() => pin(true)));
}

const q = new URLSearchParams(location.search);
// ?gallery=1: alien skin gallery (any build); ?rig=1: stickman rig sandbox (dev only).
const scene = q.has('gallery') ? [GalleryScene] : import.meta.env.DEV && q.has('rig') ? [RigScene] : [Arena];

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: Math.round(WORLD_W * VIEW_SCALE),
  height: Math.round(WORLD_H * VIEW_SCALE),
  backgroundColor: PALETTE.bg,
  antialias: true,
  roundPixels: false,
  powerPreference: 'high-performance',
  autoMobileTextures: false,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  input: { activePointers: 3 },
  fps: { target: 60 },
  scene,
});
if (import.meta.env.DEV) (window as unknown as { __game: Phaser.Game }).__game = game;
