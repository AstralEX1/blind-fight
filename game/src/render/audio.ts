import Phaser from 'phaser';

// SFX from /assets/sfx (Kenney CC0 and others, see assets/LICENSES.md); optional Landfall override below.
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
  shot_heavy: 3,
  shot_shotgun: 3,
  shot_small: 3,
  explosion_big: 3,
  explosion_small: 3,
  dash: 3,
  spring: 1,
};
const SINGLE = ['countdown_beep', 'countdown_go', 'reload_rack', 'reload_shell'];

// Slots that only the Landfall set has (weapons, map parts): the CC0 sound used when the Landfall set is absent.
// '' = silent without Landfall.
const FALLBACK: Record<string, string> = {
  shot_sniper: 'shot_heavy', shot_rifle: 'shot_small', shot_minigun: 'shot_small', shot_rocket: 'explosion_small',
  grenade_throw: 'dash', explosion: 'explosion_big', swing: 'dash', sword_swing: 'dash', sword_draw: 'reload_rack',
  sword_hit: 'hit_body_heavy', punch_hit: 'hit_body_heavy', pickup: 'card_pick', throw: 'dash', crate: 'hit_wall',
  glass_break: 'hit_wall', laser_charge: '', laser_fire: 'shot_heavy', saw_cut: 'hit_body_heavy', chain: '',
  crumble: 'land', crusher: 'hit_wall', fuse: 'reload_shell', teleport: 'spring', implosion: 'explosion_big',
  wind: '', footstep: '', parry: 'block', edge_ko: '',
};

// Optional Landfall set (gitignored). vite.config.ts injects the manifest of assets/landfall/sfx/index.json
// at build/dev start, or null when the folder is absent: then nothing under landfall/ is ever requested.
declare const __LANDFALL_SFX__: Record<string, number> | null;
const LF: Record<string, number> =
  typeof __LANDFALL_SFX__ !== 'undefined' && __LANDFALL_SFX__ && !location.search.includes('nolf') ? __LANDFALL_SFX__ : {}; // ?nolf = force CC0 set
const LF_SINGLE = (name: string) => SINGLE.includes(name);

export function preloadSfx(scene: Phaser.Scene): void {
  for (const [name, n] of Object.entries(LF)) {
    if (LF_SINGLE(name)) scene.load.audio(`lf_${name}`, `landfall/sfx/${name}.ogg`);
    else for (let i = 1; i <= n; i++) scene.load.audio(`lf_${name}_${i}`, `landfall/sfx/${name}_${i}.ogg`);
  }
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
    const pick = (prefix: string, n: number | undefined) => (n ? `${prefix}${name}_${1 + Math.floor(Math.random() * n)}` : `${prefix}${name}`);
    const lfKey = name in LF ? pick('lf_', LF[name]) : '';
    if (!(lfKey && this.scene.cache.audio.exists(lfKey)) && FALLBACK[name] !== undefined) {
      if (FALLBACK[name]) this.play(FALLBACK[name], opts);
      return;
    }
    const key = lfKey && this.scene.cache.audio.exists(lfKey) ? lfKey : pick('', SFX[name]);
    if (!this.scene.cache.audio.exists(key)) return;
    const jitter = opts.jitter ?? 0.1;
    const rate = (opts.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * jitter);
    this.scene.sound.play(key, { volume: opts.volume ?? 0.5, rate });
  }
}
