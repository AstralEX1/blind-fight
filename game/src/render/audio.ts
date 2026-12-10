import Phaser from 'phaser';

// SFX from /assets/sfx (Kenney CC0 and others, see assets/LICENSES.md).
// Each key has variants name_1..N; play() picks one at random and varies pitch.

export const SFX: Record<string, number> = {
  shot_light: 3,
  hit_body: 3,
  hit_body_heavy: 2,
  hit_wall: 3,
  ricochet: 3,
  jump: 3,
  double_jump: 3,
  land: 3,
  death: 3,
  block: 3,
  empty_click: 2,
  round_win: 3,
  match_win_fanfare: 2,
  card_hover: 3,
  card_pick: 3,
  ui_click: 3,
};
const SINGLE = ['countdown_beep', 'countdown_go', 'reload_rack'];

export function preloadSfx(scene: Phaser.Scene): void {
  for (const [name, n] of Object.entries(SFX)) {
    for (let i = 1; i <= n; i++) scene.load.audio(`${name}_${i}`, `sfx/${name}_${i}.ogg`);
  }
  for (const name of SINGLE) scene.load.audio(name, `sfx/${name}.ogg`);
}

export class Audio {
  muted = false;
  constructor(private scene: Phaser.Scene) {}

  play(name: string, opts: { volume?: number; pitch?: number; jitter?: number } = {}): void {
    if (this.muted) return;
    const n = SFX[name];
    const key = n ? `${name}_${1 + Math.floor(Math.random() * n)}` : name;
    if (!this.scene.cache.audio.exists(key)) return;
    const jitter = opts.jitter ?? 0.1;
    const rate = (opts.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * jitter);
    this.scene.sound.play(key, { volume: opts.volume ?? 0.5, rate });
  }
}
