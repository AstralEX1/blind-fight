import Phaser from 'phaser';
import { beforeAudio } from '../chain/startup-assets';

// Local audio assets are listed in assets/LICENSES.md. Each variant key is name_1..N.
// Music is queued with the effects, but it starts only after startMusic() is called.

export const SFX: Record<string, number> = {
  shot_light: 3,
  hit_body: 3,
  hit_body_heavy: 2,
  hit_wall: 3,
  ricochet: 3,
  land: 3,
  block: 3,
  empty_click: 2,
  coin_stake: 3,
  card_hover: 1,
  card_pick: 1,
  card_shuffle: 2,
  card_deal: 1,
  card_tick: 1,
  card_slide: 1,
  card_land: 1,
  ui_click: 3,
  shot_heavy: 3,
  shot_shotgun: 3,
  shot_small: 3,
  explosion_big: 3,
  explosion_small: 3,
  dash: 3,
  spring: 1,
};
const SINGLE = ['ui_error', 'countdown_beep', 'countdown_go', 'reload_rack', 'reload_shell'];
const CARD_WAV = new Set(['card_hover', 'card_pick', 'card_shuffle', 'card_deal']);
// Measured peaks differ by about 15 dB between the papery WAVs and normalized transients.
// Preserve relative call-site levels. Lock and landing read as separate beats without drowning out combat.
const CARD_GAIN: Record<string,number> = {
  card_hover: 1.65, card_deal: 1.8, card_pick: 2, card_shuffle: .86,
  card_tick: .26, card_slide: .34, card_land: .38, coin_stake: .72, ui_error: .6,
};
declare const __LANDFALL_MUSIC__: string[] | undefined;
const CC0_MUSIC = [
  { key: 'music_battle_loop_8bit', path: 'music/battle_loop_8bit.ogg' },
  { key: 'music_action_boss_145bpm', path: 'music/action_boss_145bpm.ogg' },
];
// The Stick Fight OST is used only when the gitignored pack was present at build time; ?nolf forces CC0.
const LF_MUSIC = (typeof __LANDFALL_MUSIC__ === 'undefined' ? [] : __LANDFALL_MUSIC__)
  .map((path) => ({ key: `music_${path.split('/').pop()!.replace('.ogg', '')}`, path }));
const NO_LF = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nolf');
const MUSIC = LF_MUSIC.length && !NO_LF ? LF_MUSIC : CC0_MUSIC;

// Keep generic weapon and map cues usable without any optional asset packs.
// Empty values are intentionally silent.
const FALLBACK: Record<string, string> = {
  shot_sniper: 'shot_heavy', shot_rifle: 'shot_small', shot_minigun: 'shot_small', shot_rocket: 'explosion_small',
  grenade_throw: 'dash', explosion: 'explosion_big', swing: 'dash', sword_swing: 'dash', sword_draw: 'reload_rack',
  sword_hit: 'hit_body_heavy', punch_hit: 'hit_body_heavy', pickup: 'card_pick', throw: 'dash', crate: 'hit_wall',
  glass_break: 'hit_wall', laser_charge: '', laser_fire: 'shot_heavy', saw_cut: 'hit_body_heavy', chain: '',
  crumble: 'land', crusher: 'hit_wall', fuse: 'reload_shell', teleport: 'spring', implosion: 'explosion_big',
  wind: '', footstep: '', parry: 'block', edge_ko: '',
};

// A quick Play can precede the download. startMusic already waits for loader completion,
// and only the initial shuffle can catch up while its animation is still running.
export function deferAudio(scene: Phaser.Scene): void {
  const inputs = new AbortController();
  const start = async () => {
    inputs.abort();
    await beforeAudio();
    if (!scene.sys.isActive()) return;
    preloadSfx(scene);
    scene.load.start();
  };
  for (const name of ['pointerdown', 'keydown', 'touchstart', 'click']) {
    window.addEventListener(name, start, { capture: true, passive: true, signal: inputs.signal });
  }
  scene.events.once('shutdown', () => inputs.abort());
}

function preloadSfx(scene: Phaser.Scene): void {
  for (const [name, n] of Object.entries(SFX)) {
    const extension = CARD_WAV.has(name) ? 'wav' : 'ogg';
    for (let i = 1; i <= n; i++) scene.load.audio(`${name}_${i}`, `sfx/${name}_${i}.${extension}`);
  }
  for (const name of SINGLE) scene.load.audio(name, `sfx/${name}.ogg`);
  // Boot loads one track; the next one streams in while the current one plays.
  scene.load.audio(MUSIC[0].key, MUSIC[0].path);
}

export class Audio {
  muted = false;
  private musicEnabled = true;
  private musicStarted = false;
  private musicTrackIndex = -1;
  private waitingForMusic = false;
  private music: Phaser.Sound.BaseSound | undefined;

  constructor(private scene: Phaser.Scene) {
    scene.events.once('shutdown', this.cleanupMusic);
  }

  play(name: string, opts: { volume?: number; pitch?: number; jitter?: number } = {}): void {
    if (this.muted) return;
    const pick = (n: number | undefined) => (n ? `${name}_${1 + Math.floor(Math.random() * n)}` : name);
    if (FALLBACK[name] !== undefined && !SFX[name] && !SINGLE.includes(name)) {
      if (FALLBACK[name]) this.play(FALLBACK[name], opts);
      return;
    }
    const key = pick(SFX[name]);
    // In practice the shuffle starts on the very same click that kicks off loading.
    // Let it play during the opening animation, but never replay stale combat cues.
    const play = () => {
      const jitter = opts.jitter ?? (name in CARD_GAIN ? 0.025 : 0.1);
      const rate = (opts.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * jitter);
      const volume = Math.min(1, (opts.volume ?? 0.5) * (CARD_GAIN[name] ?? 1));
      this.scene.sound.play(key, { volume, rate });
    };
    if (this.scene.cache.audio.exists(key)) play();
    else if (name === 'card_shuffle') {
      const until = performance.now() + 1200;
      this.scene.load.once(`filecomplete-audio-${key}`, () => {
        if (!this.muted && performance.now() < until) play();
      });
    }
  }

  /** Call from the Play gesture. Repeated calls do not restart the current track. */
  startMusic(): void {
    this.musicStarted = true;
    if (!this.musicEnabled) return;
    if (this.music?.isPaused) { this.music.resume(); return; }
    if (this.music?.isPlaying) return;
    this.playNextMusic();
  }

  /** Toggle music without changing the existing SFX mute. Returns the new music state. */
  toggleMusic(): boolean {
    this.musicEnabled = !this.musicEnabled;
    if (!this.musicEnabled) this.music?.pause();
    else if (this.musicStarted) {
      if (this.music?.isPaused) this.music.resume();
      else if (!this.music?.isPlaying) this.startMusic();
    }
    return this.musicEnabled;
  }

  private playNextMusic(): void {
    if (!this.musicStarted || !this.musicEnabled) return;
    let next = -1;
    for (let step = 1; step <= MUSIC.length; step++) {
      const index = (this.musicTrackIndex + step) % MUSIC.length;
      if (this.scene.cache.audio.exists(MUSIC[index].key)) { next = index; break; }
    }
    if (next < 0) {
      if (!this.waitingForMusic) {
        this.waitingForMusic = true;
        this.scene.load.once('complete', this.onMusicLoaded);
      }
      return;
    }

    this.musicTrackIndex = next;
    const sound = this.scene.sound.add(MUSIC[next].key, { volume: 0.22 });
    this.music = sound;
    sound.once(Phaser.Sound.Events.COMPLETE, () => {
      if (this.music === sound) this.music = undefined;
      sound.destroy();
      this.playNextMusic();
    });
    sound.play();
    const upcoming = MUSIC[(next + 1) % MUSIC.length];
    if (!this.scene.cache.audio.exists(upcoming.key)) {
      this.scene.load.audio(upcoming.key, upcoming.path);
      if (!this.scene.load.isLoading()) this.scene.load.start();
    }
  }

  private onMusicLoaded = (): void => {
    this.waitingForMusic = false;
    this.playNextMusic();
  };

  private cleanupMusic = (): void => {
    this.scene.load.off('complete', this.onMusicLoaded);
    this.waitingForMusic = false;
    if (this.music) {
      this.music.stop();
      this.music.destroy();
      this.music = undefined;
    }
  };
}