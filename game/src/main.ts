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

// Follow the visible viewport when mobile browser chrome expands or collapses.
{
  const root = document.documentElement;
  const stage = document.getElementById('game');
  let w = 0, h = 0;
  const pin = (force: boolean) => {
    const vv = window.visualViewport;
    const nw = Math.round(vv?.width ?? window.innerWidth);
    const nh = Math.round(vv?.height ?? window.innerHeight);
    if (!force && w === nw && h === nh) return;
    h = nh;
    w = nw;
    const px = `${nh}px`;
    root.style.height = px;
    document.body.style.height = px;
    stage?.style.setProperty('--stage-height', px);
  };
  pin(true);
  window.addEventListener('resize', () => pin(false));
  window.visualViewport?.addEventListener('resize', () => pin(false));
  window.addEventListener('orientationchange', () => requestAnimationFrame(() => pin(true)));
}

const q = new URLSearchParams(location.search);
// ?gallery=1: alien skin gallery (any build); ?rig=1: stickman rig sandbox (dev only).
const scene = q.has('gallery') ? [GalleryScene] : import.meta.env.DEV && q.has('rig') ? [RigScene] : [Arena];
export const loadingArena = scene[0] === Arena;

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
  // Reuse native PNG preloads. Blob XHRs would request the same sheets again.
  loader: { imageLoadType: 'HTMLImageElement' },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  input: { activePointers: 3 },
  fps: { target: 60 },
  scene,
});
if (import.meta.env.DEV) (window as unknown as { __game: Phaser.Game }).__game = game;
