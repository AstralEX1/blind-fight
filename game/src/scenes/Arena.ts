import Phaser from 'phaser';
import { LIVE_BATTLE_TIMEOUT_S } from '../match-config';
import { Highlights, type Highlight } from '../sim/highlights';
import { makeBattleWorld } from '../sim/fight-runner';
import { Audio, preloadSfx } from '../render/audio';
import { FighterView } from '../render/fighter';
import { BOOST_COLOR, HEALTH_COLOR, drawPickups } from '../render/pickups';
import { artOf, drawSpecialProjectiles } from '../render/weapons';
import { drawSkills } from '../render/skills';
import { skinById, skinsFromUrl } from '../render/alien/skins';
import { Look, botLookFor, loadStoredLook } from '../render/alien/cosmetics';
import { starterLook, wearable } from '../loot/catalog';
import { wardrobe } from '../loot/store';
import { BattleDrops } from '../loot/battles';
import { dealSeal, onSecretHit } from '../loot/fhe';
import type { LootPanel } from '../loot/panel';
import { initBuilder } from '../ui/builder';
import { Fx } from '../render/fx';
import { cropFocus } from '../render/view';
import { CameraRig, reduceShakeEnabled } from '../render/camera';
import { contactEvents } from '../render/contacts';
import { BOT_PRESETS, Bot, rng } from '../sim/bot';
import { Flow } from '../flow/flow';
import { chainConfig } from '../chain/config';
import { DuelLobby, duelConfig } from '../chain/duel-lobby';
import { COLS, DT, MOVE, ROWS, S6, Stats, TILE, WORLD_H, WORLD_W, baseStats, magazine, WEAPONS, type WeaponId } from '../sim/constants';
import { K, MapData, kindAt, tileSolid } from '../sim/map';
import { ThemeId, WORLDS, WorldDef, nextWorld, pickMap, practiceBotSeed, subSeed, worldOfMap } from '../sim/worlds';
import { ATLAS, MapView, THEMES, buildBackground, buildMapLayer, preloadKenney } from '../render/kenney';
import { PropView } from '../render/props';
import { FieldView } from '../render/fields';
import { AmbientFx } from '../render/ambient';
import { warmBackdropStep } from '../render/backdrop';
import { Lighting } from '../render/light';
import { IDLE_INPUT, type Player, PlayerInput, SimEvent, World, makeWorld, step, winnerOf } from '../sim/world';
import { initLeague, showCupResult, showLeagueLobby } from '../league/panel';
import { nickname } from '../league/nickname';
import { seasonLook } from '../league/skin';
import { initTitle } from '../ui/title';
import { initDocs } from '../docs';
import { socialDocs } from '../docs/social';
import { initLibrary } from '../ui/library';
import { PracticePause } from '../ui/pause';
import { grenadeAim, weaponAim } from '../sim/bot-weapons';
import { canApplyTrackpadAssist } from '../sim/aim-assist';
import { LocalInput } from '../input';
import { Ui } from '../ui/ui';
import { CARDS, type Card } from '../sim/cards';
import { SCORING } from '../sim/carddata';
import { NetClient, inviteLink } from '../net/client';
import type { BattleEnd, FightInfo } from '../net/session';
import { MirrorLedger, flipPair, flipRecord } from '../net/pvp';
import { PvpLedger, type Reveal, type SecretPickKind } from '../net/pvp-ledger';
import type { Score } from '../net/protocol';

/** Phone crop easing, seconds: roughly the time the view needs to settle on a new framing. */
const TOUCH_CROP_SMOOTH = 0.28;
/** Critically damped follow (Game Programming Gems 4, 1.10). Returns the new value and velocity. */
function smoothDamp(cur: number, target: number, vel: number, dt: number): [number, number] {
  const omega = 2 / TOUCH_CROP_SMOOTH, x = omega * dt;
  const e = 1 / (1 + x + .48*x*x + .235*x*x*x);
  const change = cur - target, temp = (vel + omega * change) * dt;
  return [target + (change + temp) * e, (vel - omega * temp) * e];
}

// BLIND FIGHT match rules: 6 rounds, each a first-to-2 of single-kill battles on a new random arena. Between rounds the
// players draft cards (flow/flow.ts, sim/match.ts); the match is decided by the ledger at settlement, not by round count.
// `roundsToWin` is only the number of score pips (one per round).
export const RULES = { battlesPerRound: 2, roundsToWin: 6 };

export const PALETTE = {
  bg: 0x2b2e3b,
  bgDeep: 0x1f2130,
  ground: 0x101118,
  groundEdge: 0x3a3e52,
  p: [
    // Stick Fight in-game fills (research/08 1.2): red/coral and blue. No dark outline colour in SF.
    { main: 0xea726d, dark: 0xea726d, name: 'RED', css: '#ea726d' },
    { main: 0x6cb1d4, dark: 0x6cb1d4, name: 'BLUE', css: '#6cb1d4' },
  ],
};

type Phase = 'warmup' | 'intro' | 'fight' | 'dying' | 'pick' | 'over' | 'draft' | 'between';

/** Flat colours per world theme (used only with ?skin=flat). */
const FLAT_THEME: Record<ThemeId, { bg: number; ground: number; accent: number }> = {
  grass: { bg: 0x000114, ground: 0x59a331, accent: 0x59a331 },
  jungle: { bg: 0x1d1633, ground: 0x409f6e, accent: 0x409f6e },
  frost: { bg: 0x00132e, ground: 0x2c7a7f, accent: 0xf5f5eb },
  canyon: { bg: 0x2a1a10, ground: 0x4a3632, accent: 0x4a3632 },
  steel: { bg: 0x1a1f2a, ground: 0x4c5568, accent: 0x7ee08a },
  lava: { bg: 0x1a0604, ground: 0x4a2018, accent: 0xff7a3c },
  space: { bg: 0x05061a, ground: 0x3c3880, accent: 0xb9a6ff },
  factory: { bg: 0x1a120c, ground: 0x5a4a3c, accent: 0xffb838 },
  castle: { bg: 0x0e1124, ground: 0x4a5070, accent: 0xa8c4ff },
  sky: { bg: 0x2a2a5a, ground: 0x7a5a8a, accent: 0xffd08a },
};

// Dev URL switches: ?skin=flat draws flat-colour tiles; ?map=a,b plays only those maps; ?world=frost,orbit plays
// only those worlds (world ids in sim/worlds.ts).
const PARAMS = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const OFFLINE = PARAMS.has('practice');
const FLAT = PARAMS.get('skin') === 'flat';
const ONLY = (PARAMS.get('map') ?? '').toLowerCase().split(',').filter(Boolean);
const ONLY_WORLDS = (PARAMS.get('world') ?? '').toLowerCase().split(',').filter(Boolean);
const FILTERED: WorldDef[] = WORLDS.filter((w) => !ONLY_WORLDS.length || ONLY_WORLDS.includes(w.id))
  .map((w) => ({ ...w, maps: ONLY.length ? w.maps.filter((m) => ONLY.includes(m.name.toLowerCase())) : w.maps }))
  .filter((w) => w.maps.length > 0);
const PLAY_WORLDS = FILTERED.length ? FILTERED : WORLDS;
const ALL_MAPS = WORLDS.flatMap((w) => w.maps);
/** Dev flags: ?autoplay=1 the human fighter is bot-controlled and drafts pick by themselves; ?speed=N runs the sim N times faster. */
// A URL must never start a Sepolia session or drive a player's real match.
const PRACTICE = !chainConfig(PARAMS.toString());
const AUTOPLAY = PRACTICE && PARAMS.get('autoplay') === '1';
const SPEED = PRACTICE ? Math.min(8, Math.max(1, Number(PARAMS.get('speed') ?? 1) || 1)) : 1;
const PORTRAIT_FIGHT = matchMedia('(max-width: 760px) and (orientation: portrait)');
const DEV_FIGHT_RESULT = import.meta.env.DEV && AUTOPLAY ? PARAMS.get('journeyResult') : null;
/** Real seconds after the kill before the ROUNDS dim + score circles (the explosion reads first). D: chosen by eye. */
const END_DIM_AT = 0.45;
// Shot sound per weapon (render/audio.ts maps each to a licensed clip).
const SHOT_SFX: Record<WeaponId, string> = {
  pistol: 'shot_light', shotgun: 'shot_shotgun', sniper: 'shot_sniper', uzi: 'shot_rifle', minigun: 'shot_minigun',
  rocket: 'shot_rocket', grenade: 'grenade_throw', sword: 'sword_swing', spear: 'swing',
  swordShield: 'sword_swing', hammer: 'swing', chainsaw: 'saw_cut',
  club: 'swing', charm: 'pickup', phalanx: 'sword_swing', venom: 'grenade_throw', axe: 'sword_swing',
  flail: 'swing', storm: 'laser_fire', summoner: 'throw', halberd: 'swing', crossbow: 'shot_sniper',
  akimbo: 'shot_light', akimboUzi: 'shot_rifle', m4: 'shot_rifle', turret: 'throw',
};
// Extra sound of a hazard hit by source (on top of the body hit).
const HAZARD_SFX: Record<string, string> = { saw: 'saw_cut', crush: 'crusher', slab: 'chain', ball: 'chain' };
/** Kill animation length (s) before the next fight or the card pick (+0.1 s over the old 1.25 so the kill word holds ~1 s). */
const DYING_S = 1.35 + END_DIM_AT - 0.25;

export class Arena extends Phaser.Scene {
  private world!: World;
  private warmT = 0;
  private warmDone = false;
  private map!: MapData;
  /** Current world of the match; worlds advance after each round (research/13). */
  private cur: WorldDef = PLAY_WORLDS[0];
  private visited = new Set<string>();
  private worldN = 0;
  private newWorld = false;
  private matchSeed = 1;
  private mapView!: MapView;
  /** Moving parts: loose crates, barrels, platforms, saws, lasers (render/props.ts). */
  private propView!: PropView;
  private propLayer!: Phaser.GameObjects.Container;
  /** Gates, black holes, wind (render/fields.ts): under the fighters (fieldLayer) and over them (fieldTop). */
  private fieldView!: FieldView;
  private fieldLayer!: Phaser.GameObjects.Container;
  private fieldTop!: Phaser.GameObjects.Container;
  private ambient!: AmbientFx;
  private light!: Lighting;
  private stats: [Stats, Stats] = [baseStats(), baseStats()];
  private flow!: Flow;
  private readonly highlights = new Highlights();
  private replay: Highlight | null = null;
  private warmupN = 0;
  private respawnAt = 0;
  private bot0: Bot | null = null;
  private holdBanners = false;
  private aimAssist = false;
  private views!: [FighterView, FighterView];
  private fx!: Fx;
  private camRig!: CameraRig;
  private audio!: Audio;
  private input2!: LocalInput;
  private readonly touchAim = (): number => {
    const w = this.world, me = w.players[this.me], foe = w.players[1 - this.me];
    if (!foe.alive) return me.aim;
    if (!me.weapon || !WEAPONS[me.weapon].projectile) return Math.atan2(foe.y - me.y, foe.x - me.x);
    if (me.weapon === 'grenade') return grenadeAim(w, me, foe, 0.6) ?? Math.atan2(foe.y - me.y, foe.x - me.x);
    return weaponAim(w, me, foe, 0.6, 0);
  };
  private bot!: Bot;
  private ui!: Ui;
  private look!: Look;
  private loot!: LootPanel;
  private drops = new BattleDrops(wardrobe, (match, chests) => this.loot.awarded(match, chests));
  private botLook: Look | null = null;
  private urlPair: ReturnType<typeof skinsFromUrl>['pair'] | null = null;

  private bgLayer!: Phaser.GameObjects.Container;
  private mapLayer!: Phaser.GameObjects.Container;
  private gBg!: Phaser.GameObjects.Graphics;
  private gMap!: Phaser.GameObjects.Graphics;
  private gAmb!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private gTop!: Phaser.GameObjects.Graphics;

  private acc = 0;
  private phase: Phase = 'intro';
  private practicePause!: PracticePause;
  private phaseT = 0;
  private rotate = document.getElementById('rotate')!;
  private hiddenForRotation = false;
  private battle = [0, 0];
  private rounds = [0, 0];
  private lastInput: PlayerInput = IDLE_INPUT;
  private battleN = 0;
  private introLen = 0.55;
  /** Round-end overlay waiting for the explosion to peak (shown END_DIM_AT s into the dying phase). */
  private pendingEnd: Parameters<Ui['roundEnd']>[0] | null = null;
  // ---------- PvP (net/) ----------
  /** Online match by lobby link; null in bot mode. */
  private net: NetClient | null = null;
  /** Sim index of the local player: 0 in bot mode, the lobby seat online. */
  private me: 0 | 1 = 0;
  private netLooks: [Look | null, Look | null] = [null, null];
  /** Server messages that wait until the kill animation has played (next fight, card pick, match over). */
  private netLater: (() => void)[] = [];
  private netShownAt = 0;
  private lobbyCode = '';
  private autoBot: Bot | null = null;
  private autoHeld = false;
  private autoSeat = -1;
  private picked: [Card[], Card[]] = [[], []];

  constructor() {
    super('arena');
  }

  preload(): void {
    const loading = document.getElementById('bf-load');
    const bar = loading?.querySelector('progress');
    if (loading && bar) {
      loading.querySelector('p')!.textContent = 'Loading arena…';
      const report = (value: number) => { if (value < 1) bar.value = value; };
      this.load.on(Phaser.Loader.Events.PROGRESS, report);
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.load.off(Phaser.Loader.Events.PROGRESS, report));
    }
    preloadKenney(this);
  }

  create(): void {
    // Phaser enters create even if a file failed. Stop before autoplay or optional audio.
    if (this.load.totalFailed || Object.values(ATLAS).some(key => !this.textures.exists(key))) {
      (window as Window & { retryBoot?: () => void }).retryBoot?.();
      this.scene.stop();
      return;
    }
    this.camRig = new CameraRig(this.cameras.main);
    // Audio loads in the background; the game never waits for it.
    preloadSfx(this);
    this.load.start();
    this.audio = new Audio(this);
    const music = document.querySelector<HTMLButtonElement>('#bf-music')!;
    const toggleMusic = () => {
      const on = this.audio.toggleMusic();
      music.setAttribute('aria-pressed', String(on));
      try { localStorage.setItem('bf.music', on ? 'on' : 'off'); } catch { /* optional */ }
    };
    try { if (localStorage.getItem('bf.music') === 'off') toggleMusic(); } catch { /* optional */ }
    music.onclick = toggleMusic;
    initTitle(this.audio);
    this.input2 = new LocalInput(this);
    this.fx = new Fx(() => this.world.map); // live map (crates break, phase blocks switch)
    this.bgLayer = this.add.container();
    this.gBg = this.add.graphics();
    this.mapLayer = this.add.container();
    this.gMap = this.add.graphics();
    this.propLayer = this.add.container();
    this.propView = new PropView(this, this.propLayer);
    this.fieldLayer = this.add.container();
    this.gAmb = this.add.graphics();
    this.ambient = new AmbientFx(this.gAmb);
    this.g = this.add.graphics();
    this.gTop = this.add.graphics();
    this.fieldTop = this.add.container();
    this.fieldView = new FieldView(this, this.fieldLayer, this.fieldTop);
    this.fx.mount(this, this.gMap, this.g); // decals above the tiles, particles above the fighters
    this.fx.muzzleOf = (p, weapon) => this.views[p].muzzle(weapon);
    this.fx.colorOf = (p) => PALETTE.p[p].main; // bullets, flashes and the shield bubble use the player colour
    this.fx.bodyOf = (p) => this.shown(p); // track the same corrected pose as the fighter
    // Lightmap, shadows, shafts, grade and shock (render/light.ts); sits between the tiles and the fighters.
    this.light = new Lighting(this, { bg: this.gBg, map: this.mapLayer, fighters: this.g });
    this.fx.onLight = (x, y, r, c, i, life) => this.light.light(x, y, r, c, i, life);
    this.fx.onShock = (x, y, s) => {
      if (reduceShakeEnabled()) return;
      this.light.shock(x, y, s);
      this.light.pulse(s);
    };
    this.propView.onBeam = (sx, sy, ex, ey, dx, dy, dt) => this.fx.laserTick(sx, sy, ex, ey, dx, dy, dt); // end sparks + light
    this.flow = new Flow({ sound: (n) => this.audio.play(n, { volume: 0.35 }), autoplay: AUTOPLAY, replay: round => this.showReplay(round) }, location.search);
    const leave = () => location.assign('./');
    this.rotate.querySelector<HTMLButtonElement>('.rotate-leave')!.onclick = () => {
      const { pvp, ledger } = this.flow.model;
      if (pvp || ledger.kind === 'chain') this.rotateConfirm.showModal();
      else leave();
    };
    this.rotate.querySelector<HTMLButtonElement>('#rotate-exit')!.onclick = leave;
    const catalog = () => ({offline:this.flow.model.offline, kind:this.flow.model.ledger.kind});
    initLibrary(catalog, key => this.audio.play(key, {volume:.25}));
    initDocs(catalog, () => this.audio.play('ui_click', {volume:.22}), socialDocs);
    this.practicePause = new PracticePause(this.flow, () => this.stopInput(),
      key => this.audio.play(key, { volume:.25 }));
    this.events.once('shutdown', () => this.practicePause.dispose());
    // Read-only probe for the journey test (scripts/journey.ts): round, phase, and the Stats the live fighter really has.
    (window as unknown as { __bf: unknown }).__bf = {
      round: () => this.flow.round,
      phase: () => this.phase,
      wins: () => this.flow.wins,
      live: () => ({ flow: this.flow.statsOf(0), world: this.world.players[0].stats, kills: this.world.kills.length }),
      spawns: () => this.map.spawns.map((s) => ({ x: s.x, y: s.y })),
      fighters: () => this.world.players.map((p) => ({ x: p.x, y: p.y })),
    };
    this.ui = new Ui({
      onStart: () => this.startMatch(),
      onRematch: () => (this.net ? this.netRematch() : this.startMatch()),
      onFriend: () => duelConfig()
        ? this.ui.chooseInvite(sealed => this.netOpen('', false, sealed))
        : this.netOpen(''),
      onLobbyJoin: (code) => this.netJoin(code),
      onLobbyReady: () => {
        if (this.duelRoom) { void this.duelRoom.confirm(); return; }
        const detail: { choice?: number } = {};
        window.dispatchEvent(new CustomEvent('bf:league-ready', { detail }));
        this.net?.session.ready(detail.choice);
      },
      onLobbyCancel: () => this.netClose(true),
      sound: (n) => this.audio.play(n, { volume: 0.35 }),
    });
    this.cur = PLAY_WORLDS[0];
    this.map = this.cur.maps[0];
    this.drawBg();
    this.world = makeWorld(this.map, this.stats);
    // Fighter looks: Kenney-style aliens (render/alien), ?skins=a,b to choose, 'stick' for the stickman.
    // A chosen pair recolours the player palette (bullets, paint, UI) to the skins' accent colours.
    const looks = skinsFromUrl();
    if (looks.custom) looks.pair.forEach((sk, i) => { if (sk) PALETTE.p[i] = { main: sk.accent, dark: sk.dark, name: sk.name.toUpperCase(), css: sk.css }; });
    this.views = [
      new FighterView(PALETTE.p[0].main, PALETTE.p[0].dark, this.world.players[0].x, this.world.players[0].y, looks.pair[0]),
      new FighterView(PALETTE.p[1].main, PALETTE.p[1].dark, this.world.players[1].x, this.world.players[1].y, looks.pair[1]),
    ];
    // Ignore locked items in looks saved before wardrobe progression was added.
    this.look = wearable(loadStoredLook() ?? starterLook('squib'), wardrobe.read().owned);
    if (looks.custom && looks.pair[0]) this.look = { ...this.look, skin: looks.pair[0].id };
    this.urlPair = looks.custom ? looks.pair : null;
    this.applyLooks(true);
    if (!OFFLINE) {
      const dispose = initLeague(() => this.netOpen('', true), () => this.applyLooks(),
        () => this.netClose(true), () => this.audio.play('ui_click', { volume: .24 }));
      this.events.once('shutdown', dispose);
    }
    this.loot = initBuilder(this, { getLook: () => this.look, setLook: (l) => { this.look = l; this.applyLooks(); }, sound: (n) => this.audio.play(n, { volume: 0.35 }) });
    this.drawMap();
    this.phase = 'over';
    // Practice takes precedence over a stale invite or a PvP autoplay URL.
    if (OFFLINE) {
      for (const button of document.querySelectorAll<HTMLButtonElement>('#btn-friend, #btn-join-code, #btn-lobby-join')) {
        button.hidden = true;
        button.disabled = true;
      }
    }
    const invite = OFFLINE ? '' : (PARAMS.get('lobby') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (invite) { this.lobbyCode = invite; this.ui.showLobbyGuest(''); }
    else this.ui.showStart();
    document.getElementById('bf-load')?.remove();
    // ?autoplay=1 (tests): the bot match starts by itself; with &pvp=host it opens a PvP room instead.
    if (AUTOPLAY && !invite) window.setTimeout(() => (document.getElementById(!OFFLINE && PARAMS.get('pvp') === 'host' ? 'btn-friend' : 'btn-play') as HTMLButtonElement).click(), 400);
    if (AUTOPLAY && invite) window.setTimeout(() => (document.getElementById('btn-lobby-join') as HTMLButtonElement)?.click(), 600);
    // Dev hook for map previews and screenshots: __showArena('Meadow') swaps the arena behind the start screen.
    if (import.meta.env.DEV) {
      (window as unknown as { __arena: Arena }).__arena = this; // dev: inspect world state (lava, phase) from the console
      (window as unknown as { __showArena: (n: string) => string[] }).__showArena = (name: string) => {
        const e = ALL_MAPS.find((m) => m.name.toLowerCase() === name.toLowerCase());
        if (e) {
          this.cur = worldOfMap(e.name) ?? this.cur;
          this.map = e;
          this.world = makeWorld(this.map, this.stats);
          this.views[0].reset(this.world.players[0].x, this.world.players[0].y);
          this.views[1].reset(this.world.players[1].x, this.world.players[1].y);
          this.drawBg();
          this.drawMap();
        }
        return ALL_MAPS.map((m) => m.name);
      };
    }
  }

  /** Player look from the builder; the bot gets a random look with another team colour. Visual only: the sim never reads it. */
  private applyLooks(rerollBot = false): void {
    if (this.net) { this.applyNetLooks(); return; }
    if (rerollBot || !this.botLook) this.botLook = botLookFor(this.look);
    if (this.urlPair?.[1]) this.botLook = { ...this.botLook, skin: this.urlPair[1].id };
    [this.look, this.botLook].forEach((l, i) => {
      const sk = skinById(l.skin);
      if (!sk) return;
      PALETTE.p[i] = { main: sk.accent, dark: sk.dark, name: i === this.me ? 'YOU' : sk.name.toUpperCase(), css: sk.css };
      this.views[i].color = sk.accent; this.views[i].dark = sk.dark;
      this.views[i].setLook(i === 0 ? seasonLook(l) : l);
    });
  }

  // ---------- match flow ----------

  private startMatch(): void {
    this.audio.startMusic();
    this.aimAssist = this.ui.aimAssistEnabled() && !AUTOPLAY;
    this.applyLooks(true); // a new random bot look every match
    this.ui.setTeams(this.me, false, PALETTE.p);
    this.highlights.clear();
    this.replay = null;
    this.flow.newMatch();
    const model = this.flow.model;
    if (!AUTOPLAY) onSecretHit(model.ledger, seal => {
      void this.drops.privateHit(model, seal).catch(() => { /* Never interrupt a match for a cosmetic storage error. */ });
    });
    this.stats = [baseStats(), baseStats()];
    this.battle = [0, 0];
    this.rounds = [0, 0];
    this.battleN = 0;
    // Worlds: tier 1 first, then a random world of the next tier after each round. One seed per match drives the
    // world and map order through pure sub-streams (worlds.ts subSeed); an online match will take the seed from the
    // lobby so both clients agree. Here it is the match seed of the card deal.
    this.matchSeed = this.flow.seed;
    this.visited = new Set();
    this.worldN = 0;
    this.enterWorld(nextWorld(null, this.visited, rng(subSeed(this.matchSeed, 1, 0)), PLAY_WORLDS));
    this.ui.setScore(this.rounds, this.battle, RULES);
    if (this.flow.model.ledger.kind === 'chain') void this.warmup();
    else void this.runDraft();
  }

  /** A local, unscored world on an independent seed. Never call battle() or advance the match RNG here. */
  private async warmup(): Promise<void> {
    const model = this.flow.model;
    this.warmupN = 0;
    this.flow.view.warmup();
    this.map = this.cur.maps[0];
    this.drawBg();
    this.restartWarmup();
    try {
      await model.matchReady;
    } catch {
      // The chain error overlay owns retries. Do not fall through into an uninitialised draft.
      return;
    }
    if (this.flow.model !== model || !this.sys.isActive()) return;
    this.stopInput();
    this.acc = 0;
    this.setRotatePrompt(false);
    this.flow.view.showHud(true);
    this.audio.play('card_shuffle', { volume: 0.35 });
    await this.runDraft();
  }

  private restartWarmup(): void {
    const seed = subSeed(this.matchSeed, 91, ++this.warmupN);
    this.world = makeBattleWorld(this.map, [baseStats(), baseStats()], seed, 1);
    this.bot = new Bot(1, seed, BOT_PRESETS.easy);
    this.bot0 = null;
    this.respawnAt = 0;
    this.phase = 'warmup';
    this.ui.clearEnd(0);
    this.resetArenaView(false);
  }

  private resetArenaView(animateEntry: boolean): void {
    this.acc = 0;
    this.phaseT = 0;
    this.fx.clear();
    this.pendingEnd = null;
    for (const i of [0, 1]) {
      const p = this.world.players[i];
      this.views[i].reset(p.x, p.y);
      if (this.replay && !p.alive) this.views[i].die(0, 0);
    }
    this.drawMap();
    this.camRig.startBattle(animateEntry);
    this.touchCrop = null; // a new map frames itself at once, then eases
  }

  /** Replays never feed controls, deaths, sound, haptics or reports back to the completed match. */
  private showReplay(round: number | null): boolean {
    this.replay = round === null ? null : this.highlights.open(round);
    if (!this.replay) return false;
    this.stopInput();
    this.world = this.replay.world;
    this.map = this.replay.map;
    this.cur = worldOfMap(this.map.name) ?? this.cur;
    this.drawBg();
    this.resetArenaView(false);
    return true;
  }

  private advanceReplay(dt: number): void {
    const replay = this.replay!;
    this.acc += dt * (replay.progress > .64 ? .58 : 1);
    while (this.acc >= DT && !replay.done) {
      this.acc -= DT;
      const [a, b] = replay.world.players;
      const alive = [a.alive, b.alive];
      const events = replay.advance();
      for (const e of events) {
        if (e.t === 'death') {
          const p = this.world.players[e.p];
          this.views[e.p].die(e.vx * .9, e.vy * .9);
          this.fx.death(p.x, p.y, e.vx, e.vy, PALETTE.p[e.p].main);
        } else if (e.t === 'jump') this.views[e.p].onJump();
        else if (e.t === 'hit' || e.t === 'punchHit') {
          this.views[e.p].hit(e.x, e.y, e.vx, e.vy);
          if (e.t === 'hit') this.fx.hit(e, PALETTE.p[e.p].main);
          else {
            this.fx.punchHit(e, PALETTE.p[e.p].main);
            if (this.views[e.by].heavySwing) this.fx.hammerHit(e.x, e.y);
          }
        } else if (e.t === 'block') this.fx.block(e.p, e.x, e.y);
        else if (e.t === 'punch') this.views[e.p].onPunch(e.dir, e.weapon);
        else if (e.t === 'shot') this.views[e.p].onShot(e.recoil, e.a, e.weapon);
        else if (e.t === 'gate' && (e.who === 0 || e.who === 1)) this.views[e.who].reset(e.x2, e.y2);
        else if (e.t === 'ability' && e.kind === 'teleport') {
          const p = this.world.players[e.p];
          this.views[e.p].reset(p.x, p.y);
        }
      }
      // Timeout is resolved between simulation steps, without a normal death event.
      for (const i of [0, 1]) {
        if (alive[i] && !replay.world.players[i].alive && !events.some(e => e.t === 'death' && e.p === i)) {
          this.views[i].die(0, 0);
        }
      }
    }
    this.flow.view.replayProgress(replay.progress, replay.done && this.acc >= .55);
  }

  /** The draft of the current round (FLOW.md), then the next fight. The draft never blocks on the chain after the first deal. */
  private async runDraft(): Promise<void> {
    this.phase = 'draft';
    this.ui.clearEnd(0);
    try {
      await this.flow.draft(this.cur.name, this.newWorld ? this.cur.line : undefined);
    } catch (err) {
      console.error('draft failed', err);
    }
    this.flow.closeScreens();
    this.stats = [this.flow.statsOf(0), this.flow.statsOf(1)];
    this.startBattle();
  }

  private enterWorld(w: WorldDef): void {
    this.cur = w;
    this.visited.add(w.id);
    this.worldN++;
    this.newWorld = true;
  }

  // Every fight uses a new random map (ROUNDS rule) from the current world's pool.
  private randomMap(): MapData {
    // The first battle in a world plays its teaching map (also on a rematch).
    const m = pickMap(this.cur, this.newWorld ? null : this.map, rng(subSeed(this.matchSeed, 2, this.battleN)));
    this.drawBg();
    return m;
  }

  private startBattle(): void {
    this.battleN = this.flow.nextBattleNumber;
    this.map = this.randomMap();
    this.world = makeBattleWorld(this.map, [cloneStats(this.stats[0]), cloneStats(this.stats[1])], subSeed(this.matchSeed, 3, this.battleN), this.battleN);
    const kits = !!this.stats[0].starter;
    const rival = kits ? practiceBotSeed(this.matchSeed,this.battleN,1) : 1000 + this.battleN;
    const auto = kits ? practiceBotSeed(this.matchSeed,this.battleN,0) : 2000 + this.battleN;
    this.bot = new Bot(1, rival, BOT_PRESETS[this.ui.difficulty()]);
    this.bot0 = AUTOPLAY ? new Bot(0, auto, BOT_PRESETS.normal) : null;
    if (this.flow.model.ledger.kind === 'chain') {
      this.highlights.begin(this.map, this.stats, subSeed(this.matchSeed, 3, this.battleN), this.battleN, this.world);
    }
    if (import.meta.env.DEV || import.meta.env.MODE === 'weapon-preview') {
      const preview = new URLSearchParams(location.search).get('weapon');
      if (preview && Object.hasOwn(WEAPONS, preview)) for (const p of this.world.players) {
        p.weapon = preview as WeaponId;
        p.ammo = magazine(p.weapon, p.stats);
      }
    }
    this.phase = 'intro';
    this.resetArenaView(true);
    this.ui.cut(); // hard cut: dim + circles + word vanish, the new map fades in from dark in ~130 ms
    // The local countdown already taught the new world. Wait only for the map slide.
    this.introLen = this.newWorld ? 0.3 : 0.55;
    this.newWorld = false;
    this.ui.setWorld(this.worldN, this.cur.name, THEMES[this.cur.theme].css);
  }

  private readonly pads = document.getElementById('touch')!;
  private touchPosition = '';
  /** Eased crop window (0..1 per axis) and the viewport it was measured for; null snaps on the next frame. */
  private touchCrop: { x: number; y: number; vx: number; vy: number; w: number; h: number } | null = null;

  private frameTouchArena(dt: number, displayed?: readonly Player[]): void {
    const width = window.innerWidth, height = window.visualViewport?.height ?? window.innerHeight;
    if (width < height || !height) return;
    const cam = this.cameras.main;
    const scale = Math.max(width / cam.width, height / cam.height);
    const bodies = displayed ?? this.world.players; const me = bodies[this.me], rival = bodies[1 - this.me];
    const x = (p: Player) => cam.width / 2 + (p.x - cam.scrollX - cam.width / 2) * cam.zoom;
    const y = (p: Player) => cam.height / 2 + (p.y - cam.scrollY - cam.height / 2) * cam.zoom;
    const tx = cropFocus(cam.width, width / scale, x(me), x(rival), (MOVE.hw + 8) * cam.zoom);
    const ty = cropFocus(cam.height, height / scale, y(me), y(rival), (Math.max(me.hh, rival.hh) + 16) * cam.zoom);
    // The crop target jumps whenever a fighter crosses an edge margin (jumps, springs, respawns).
    // Ease towards it so the phone view glides instead of snapping every frame.
    // A critically damped spring (no overshoot) also eases the start, so the view never lurches.
    let c = this.touchCrop;
    if (!c || c.w !== width || c.h !== height) c = this.touchCrop = { x: tx, y: ty, vx: 0, vy: 0, w: width, h: height };
    else {
      [c.x, c.vx] = smoothDamp(c.x, tx, c.vx, Math.min(dt, .1));
      [c.y, c.vy] = smoothDamp(c.y, ty, c.vy, Math.min(dt, .1));
    }
    const fx = c.x, fy = c.y;
    const position = `${(100*fx).toFixed(2)}% ${(100*fy).toFixed(2)}%`;
    if (this.touchPosition !== position) {
      this.game.canvas.style.objectPosition = this.touchPosition = position;
    }
    // The pads retain their full touch targets when a fighter passes behind them.
    const nearPad = (p: Player, left: boolean) => {
      const px = x(p)*scale - fx*(cam.width*scale - width);
      const py = y(p)*scale - fy*(cam.height*scale - height);
      // Landscape pads sit on the bottom edge (style.css).
      const bottom = height;
      return py > bottom - Math.min(212, height*.5) && py < bottom + 64 && (left ? px < 170 : width-px < 210);
    };
    this.pads.classList.toggle('near-left', nearPad(me, true) || nearPad(rival, true));
    this.pads.classList.toggle('near-right', nearPad(me, false) || nearPad(rival, false));
  }

  private rewardMatch(): void {
    const model = this.flow.model;
    this.loot.settlement(model);
    void this.drops.finish(model, this.flow.wins[0], AUTOPLAY, dealSeal(model.ledger))
      .catch(() => { /* Cosmetics must never block settlement. */ });
  }

  private holdingEnd(): boolean {
    // A matching KO gets time for the flip before the next full-screen draft.
    // Do not delay a fresh battle within the same round.
    return this.phaseT < DYING_S ||
      (this.battle[winnerOf(this.world)] + 1 >= RULES.battlesPerRound && this.flow.view.showingCardCue);
  }

  private endBattle(winner: 0 | 1, draw = false): void {
    const w = this.world;
    const points: [number, number] = draw ? [0, 0] : !w.players[0].alive && !w.players[1].alive ? [1, 1] : winner === 0 ? [1, 0] : [0, 1];
    this.phase = 'between';
    const round = this.flow.round;
    const model = this.flow.model;
    void this.flow.battle({ records: [...w.kills], points }).then(async (roundWinner) => {
      if (model !== this.flow.model) return;
      this.battle[0] += points[0];
      this.battle[1] += points[1];
      if (roundWinner === null) {
        this.ui.setScore(this.rounds, this.battle, RULES);
        this.startBattle();
        return;
      }
      this.highlights.finish(round, roundWinner);
      this.rounds = this.flow.wins;
      this.battle = [0, 0];
      this.ui.setScore(this.rounds, this.battle, RULES);
      if (this.flow.phase === 'settle') {
        this.phase = 'over';
        this.ui.clearEnd(220);
        this.flow.settlement(() => this.startMatch(), () => this.ui.showStart(true));
        this.rewardMatch();
        return;
      }
      // Next world (research/13), then the draft of the next round.
      this.enterWorld(nextWorld(this.cur, this.visited, rng(subSeed(this.matchSeed, 1, this.worldN)), PLAY_WORLDS));
      await this.runDraft();
    }).catch((err) => console.error('round end failed', err));
  }

  /** Skin name (the fighter's name in the score text); 'YOU' only as a last resort. */
  private fighterName(p: 0 | 1): string {
    const l = this.net ? (p === this.me ? this.look : this.netLooks[p] ?? this.look) : p === 0 ? this.look : this.botLook ?? this.look;
    const sk = skinById(l.skin);
    return (sk?.name ?? PALETTE.p[p].name).toUpperCase();
  }

  /** The killing blow just landed: announcer word, kill dim and ROUNDS score circles (all timing in CSS / ui.ts). endBattle() books the score later. */
  private beginEnd(selfOut = false): void {
    const w = winnerOf(this.world);
    const double = this.world.players.every(p => !p.alive);
    const target = RULES.battlesPerRound;
    const n = this.battle[w] + 1;
    const role = w === this.me ? 'YOU' : this.net ? 'RIVAL' : 'BOT';
    // A simultaneous KO can go to the first scorer. Never project a winner from the tie seed.
    const full = !double && n >= target;
    const score = (p: number) => this.rounds[p] + Number(full && p === w);
    const label = double ? 'DOUBLE KO' : `${role} · ${full ? `R${this.flow.round} +${SCORING.roundWin}` : `${n}/${target}`}`;
    const before: [number, number] = [this.battle[0] / target, this.battle[1] / target];
    const after: [number, number] = [...before];
    after[w] = n / target;
    if (double) after[1 - w] += 1 / target;
    this.ui.announce(PALETTE.p[w].css, w === this.me, selfOut);
    // The dim + score circles wait until the death explosion has peaked (it would be hidden under the dim otherwise).
    this.pendingEnd = {
      winner: w,
      colors: [PALETTE.p[0].css, PALETTE.p[1].css],
      before, after, label,
      rounds: full ? `Rounds ${score(this.me)}–${score(1 - this.me)}` : '',
      event: double ? '' : selfOut ? 'Fall' : this.world.kills.length ? 'KO' : 'Time',
    };
  }

  // ---------- PvP: lobby by link (net/, context/10-build/multiplayer/DESIGN.md) ----------

  /** Drawn player state: the predicted body plus the decaying correction offset (corrections slide, never jump). */
  private shown(i: 0 | 1) {
    const p = this.world.players[i];
    const o = this.net?.session.pred?.off[i];
    const view = o && (o.x || o.y) ? { ...p, x: p.x + o.x, y: p.y + o.y } : p;
    // Before the first tick, grounded is still false. Draw a guard, not a mid-jump tuck, on solid spawns.
    if (this.world.time === 0 && !p.grounded && tileSolid(this.world.map, Math.floor(p.x / TILE), Math.floor((p.y + p.hh) / TILE))) {
      return { ...view, grounded: true };
    }
    return view;
  }

  private applyNetLooks(): void {
    const looks: [Look, Look] = [this.netLooks[0] ?? this.look, this.netLooks[1] ?? this.look];
    looks[this.me] = this.look;
    // Same skin on both sides would make the fighters indistinguishable: the guest gets a recoloured copy.
    if (looks[0].skin === looks[1].skin) {
      const rival = this.me === 0 ? 1 : 0;
      looks[rival] = { ...looks[rival], skin: botLookFor(this.look).skin };
    }
    looks.forEach((l, i) => {
      const sk = skinById(l.skin);
      if (!sk) return;
      PALETTE.p[i] = { main: sk.accent, dark: sk.dark, name: i === this.me ? 'YOU' : sk.name.toUpperCase(), css: sk.css };
      this.views[i].color = sk.accent; this.views[i].dark = sk.dark;
      this.views[i].setLook(seasonLook(l, this.netLooks[i]?.solarCrown === true));
    });
  }

  /** Create a lobby (code '') or join one (invite link or typed code). */
  private netOpen(code: string, ranked = false, wantDuel = false): void {
    if (OFFLINE) return;
    this.netClose(false);
    const host = !code;
    const typed = !host && !document.getElementById('lobby-code-row')!.hidden;
    if (ranked) this.ui.searchForRival();
    else if (host) this.ui.showLobbyHost('', 'Connecting…');
    const net = new NetClient({
      lobby: (c, seat, seats, sealed) => {
        if (this.net !== net) return;
        if (sealed !== undefined) {
          const cfg = duelConfig();
          if (!cfg || typeof sealed !== 'string' || cfg.address.toLowerCase() !== sealed.toLowerCase()
            || ranked || (host && !wantDuel) || (this.duelRoom && this.duelRoom.seat !== seat)) {
            this.failDuel('This room needs a matching Sepolia build.');
            return;
          }
          this.duelRoom ??= new DuelLobby(cfg, seat, net.session, {
            waiting: text => this.ui.lobbyStatus(text, true),
            fail: text => { if (this.net === net) this.failDuel(text); },
          });
        } else if (wantDuel || this.duelRoom) {
          this.failDuel('Sealed duels are unavailable.');
          return;
        }
        this.me = seat;
        this.lobbyCode = c;
        this.netLooks = [(seats[0]?.look as Look) ?? null, (seats[1]?.look as Look) ?? null];
        this.applyNetLooks();
        if (this.pvpKey) return; // in a match: the lobby message is only a seat refresh
        if (seats[0] && seats[1]) {
          if (!this.netPaired) this.audio.play('card_pick', { volume: 0.4 });
          this.netPaired = true;
          this.ui.showLobbyPaired([seats[0].name, seats[1].name], [!!seats[0].ready, !!seats[1].ready], seat);
          if (this.duelRoom) {
            // Clear any credit controls from a previous regular room before prompting for consent.
            showLeagueLobby(c, seat, [null, null]);
            this.duelRoom.pairedSeats([seats[0], seats[1]]);
            return;
          }
          showLeagueLobby(c, seat, seats);
          if (AUTOPLAY && !seats[seat]?.ready) window.setTimeout(() => (document.getElementById('btn-lobby-ready') as HTMLButtonElement)?.click(), 600);
        } else if (ranked) { this.netPaired = false; this.ui.searchForRival(); }
        else if (host || this.netPaired) {
          this.ui.showLobbyHost(inviteLink(c), this.netPaired ? 'Rival left. Waiting…' : 'Waiting for your friend…', c);
          if (this.duelRoom) document.getElementById('lobby-title')!.textContent = 'SEALED DUEL';
          this.netPaired = false;
          history.replaceState(null, '', location.pathname + location.search); // the host's own URL stays clean
        }
      },
      bound: id => { if (this.net === net) this.duelRoom?.duel?.bound(id); },
      signed: (n, sigs) => { if (this.net === net) this.duelRoom?.duel?.signed(n, sigs); },
      verifiedReport: report => { if (this.net === net) this.duelRoom?.duel?.verified(report); },
      match: (key, seed) => { if (this.net === net) this.pvpMatch(key, seed); },
      draft: (round, category) => {
        this.oppLock = false;
        this.roomDraft = { round, category }; // checked against the local Match when its draft opens (pvpDraft)
      },
      locked: (_round, seats) => {
        this.oppLock = seats[1 - this.me];
        if (this.oppLock) this.flow.view.setOpp('Opponent: locked ✓');
      },
      drafted: (round, picks) => {
        const w = this.lockWait;
        if (w && w.round === round) { this.lockWait = null; w.resolve(picks ? picks[1 - this.me] : undefined); }
        else this.lockEarly = { round, opp: picks ? picks[1 - this.me] : undefined };
      },
      fight: (f, score, resume) => {
        const go = () => this.netFight(f, score);
        if (resume && this.fightN === f.n) { go(); return; }
        if (this.draftBusy || (this.phase === 'dying' && !resume)) this.netLater.push(go); else go();
      },
      end: (e) => {
        // Only a room-confirmed result may trigger an online score notification.
        this.flow.view.flashCards(this.flow.model.feedback(e.round, e.records.map(r => flipRecord(r, this.me))));
        this.netLater.push(() => this.netBattleEnd(e));
      },
      over: (winner, score) => this.netForfeit(winner, score),
      cups: ({ matchId, award }) => {
        if (this.net === net && (!this.duelRoom || net.session.duelChallenge)) showCupResult(matchId, award);
      },
      peer: (seat, online, grace) => {
        if (seat === this.me) return;
        this.netShownRtt = -1;
        this.peerAwayUntil = online ? 0 : performance.now() + grace * 1000;
        if (!online) this.ui.netStatus(`Opponent disconnected — waiting for them to come back… ${grace} s`, true);
        if (online) this.ui.netStatus('Opponent is back ✓');
        if (online) window.setTimeout(() => { if (!this.peerAwayUntil) this.ui.netStatus(''); }, 1500);
      },
      rematch: (seats) => {
        if (seats[1 - this.me] && !seats[this.me]) this.ui.netStatus('Your opponent wants a rematch. Press REMATCH.');
      },
      reveal: (m) => { const r = this.revealWait; this.revealWait = null; r?.(m); },
      error: (code, text) => {
        if (this.net !== net) return;
        if (this.duelRoom || wantDuel) { this.failDuel(text); return; }
        if (!this.pvpKey && typed && !this.netPaired) {
          this.ui.showLobbyCode(code === 'no-lobby' ? 'Room not found. Check the code.' : text);
        } else if (!this.pvpKey) {
          this.ui.showLobbyGuest('');
          document.getElementById('btn-lobby-join')!.hidden = true;
          this.ui.lobbyStatus(text, false);
        } else this.ui.netStatus(text, true);
        if (code === 'no-lobby' || code === 'full' || code === 'bad-token') { this.net?.close(); this.net = null; this.pvpKey = ''; }
      },
      verified: (n, ok) => {
        if (this.net !== net) return;
        if (!ok && this.duelRoom) { this.failDuel('Round replay disagreed. Match stopped.'); return; }
        if (!ok) console.warn(`[net] battle ${n}: report replay MISMATCH, not signed`); },
    });
    net.onState = (st) => {
      if (this.net !== net) return;
      if (st === 'failed' && this.duelRoom) { this.failDuel('Room connection lost.'); return; }
      if (st === 'lost' && this.phase !== 'over') this.ui.netStatus('Connection lost. Reconnecting…', true);
      else if (st === 'open') { if (!this.peerAwayUntil) this.ui.netStatus(''); }
      else if (st === 'failed') {
        const message = 'Could not reach the game server.';
        if (typed && !this.pvpKey && !this.netPaired) this.ui.showLobbyCode(message);
        else if (ranked && !this.pvpKey) this.ui.showLobbyNote('MATCHMAKING', '', message, false);
        else { this.ui.netStatus(message, true); this.ui.lobbyStatus(message, false); }
      }
    };
    this.net = net;
    this.applyNetLooks();
    if (ranked) net.session.queue(this.look);
    else if (host) net.session.create(nickname() ?? this.fighterName(0), this.look, wantDuel);
    else net.session.join(code, nickname() ?? this.fighterName(0), this.look);
    if (import.meta.env.DEV || AUTOPLAY) (window as unknown as { __net: NetClient }).__net = net;
  }

  private duelRoom: DuelLobby | null = null;

  private failDuel(reason: string): void {
    this.netClose(true);
    this.ui.showLobbyNote('DUEL STOPPED', '', reason, false);
  }

  private netJoin(code?: string): void {
    if (code) this.lobbyCode = code;
    this.netOpen(this.lobbyCode);
    this.ui.lobbyStatus('Joining…', true);
  }

  /** Leave the online match; `toStart` shows the start screen (bot mode stays as it was). */
  private netClose(toStart: boolean): void {
    this.duelRoom?.dispose();
    this.duelRoom = null;
    this.revealWait = null;
    this.lockEarly = null;
    this.roomDraft = null;
    if (this.net) { this.net.session.leave(); this.net.close(); this.net = null; }
    this.netLater = [];
    this.me = 0;
    this.pvpKey = '';
    this.netPaired = false;
    this.peerAwayUntil = 0;
    this.lockWait = null;
    this.draftBusy = false;
    this.ui.netStatus('');
    if (toStart) {
      this.ui.hideLobby();
      this.flow.closeScreens();
      this.flow.view.showHud(false);
      this.flow.leavePvp();
      this.netGone = false;
      if (PARAMS.get('lobby')) history.replaceState(null, '', location.pathname);
      this.applyLooks(true);
      this.phase = 'over';
      this.ui.showStart();
    }
  }

  // ---------- PvP match: the same Flow screens as the bot match, the room as the opponent's side ----------

  private pvpKey = '';
  private netPaired = false;
  private oppLock = false;
  private lockWait: { round: number; resolve: (opp: number | null | undefined) => void } | null = null;
  private lockEarly: { round: number; opp: number | null | undefined } | null = null;
  private revealWait: ((m: { picks: Reveal['picks']; salt: string; commits: Partial<Record<SecretPickKind, string>> }) => void) | null = null;
  private draftBusy = false;
  private fightN = 0;
  private peerAwayUntil = 0;

  /** Classic mirrors seat order. A sealed ledger already works in local coordinates. */
  private pvpMatch(key: string, seed: number): void {
    if (key === this.pvpKey) return; // resent on a resume
    this.pvpKey = key;
    const s = this.net!.session;
    const me = this.me;
    const chain = this.duelRoom?.take(seed);
    if (this.duelRoom && !chain) { this.failDuel('Unverified deal. Match stopped.'); return; }
    const ledger = chain ?? new MirrorLedger(new PvpLedger(seed, key, me, {
      commit: (kind, c) => s.commit(kind, c),
      exchange: (mine) => new Promise((resolve) => {
        this.revealWait = (m) => resolve({ reveal: { picks: m.picks, salt: m.salt }, commits: m.commits });
        s.reveal(mine.picks, mine.salt);
      }),
    }), me);
    this.audio.startMusic();
    this.ui.setTeams(me, true, PALETTE.p);
    this.flow.newPvpMatch(seed, ledger, {
      lock: (round, cat, slot) => new Promise((resolve) => {
        const pub = cat === 'upgrade' || cat === 'curse';
        s.lock(round, pub ? slot : undefined);
        if (this.lockEarly?.round === round) { const o = this.lockEarly.opp; this.lockEarly = null; resolve(o); return; }
        this.lockWait = { round, resolve };
      }),
      go: (round) => s.go(round),
      oppLocked: () => this.oppLock,
    });
    this.ui.hideLobby();
    document.getElementById('screen-over')!.hidden = true;
    this.ui.netStatus('');
    this.stats = [baseStats(), baseStats()];
    this.battle = [0, 0];
    this.rounds = [0, 0];
    this.fightN = 0;
    this.lockEarly = null;
    this.ui.setScore(this.rounds, this.battle, RULES);
    void this.pvpDraft();
  }

  /** One draft of the PvP match; a fight that arrives meanwhile waits in netLater until the draft screen closes. */
  private roomDraft: { round: number; category: string } | null = null;
  private async pvpDraft(): Promise<void> {
    this.phase = 'draft';
    const m = this.flow.model.match, rd = this.roomDraft;
    if (m && rd && rd.round === m.round && rd.category !== m.category) console.error(`[pvp] draft mismatch: room ${rd.round}/${rd.category}, local ${m.category}`);
    this.draftBusy = true;
    this.ui.clearEnd(0);
    try {
      await this.flow.draft(this.cur.name);
    } catch (err) {
      console.error('draft failed', err);
    }
    this.draftBusy = false;
  }

  /** A battle ended on the server: book it in the local Match (mirrored: you = 0). Next: fight, draft or settlement. */
  private netBattleEnd(e: BattleEnd): void {
    const me = this.me;
    this.battle = [...e.score.battle];
    this.rounds = [...e.score.rounds];
    const key = this.pvpKey;
    void this.flow.battle({ records: e.records.map((r) => flipRecord(r, me)), points: flipPair(e.points, me) }).then((roundWinner) => {
      if (key !== this.pvpKey) return;
      if (roundWinner === null) { this.ui.setScore(this.rounds, this.battle, RULES); return; }
      this.battle = [0, 0];
      this.ui.setScore(this.rounds, this.battle, RULES);
      if (this.flow.phase === 'settle') {
        this.phase = 'over';
        this.ui.clearEnd(220);
        this.flow.settlement(() => this.netRematch());
        this.rewardMatch();
        return;
      }
      void this.pvpDraft();
    }).catch((err) => console.error('[pvp] battle booking failed', err));
  }

  /** The opponent left or ran out of reconnect time (or I did): the forfeit screen. */
  private netForfeit(winner: 0 | 1, score: Score): void {
    if (this.duelRoom) { this.failDuel('Incomplete duel. No cups awarded.'); return; }
    this.phase = 'over';
    this.draftBusy = false;
    this.lockWait = null;
    this.flow.closeScreens();
    this.flow.view.showHud(false);
    this.rounds = [...score.rounds];
    this.ui.setScore(this.rounds, [0, 0], RULES);
    this.netLater = [];
    this.revealWait = null;
    this.stopInput();
    document.getElementById('league-over')!.hidden = true;
    this.audio.play('ui_click', { volume: 0.4, jitter: 0 });
    this.ui.showMatchOver(winner, this.fighterName(winner), PALETTE.p[winner].css, this.picked, this.me,
      'Forfeit or incomplete match. No secret card scores were revealed.');
    const title = document.getElementById('over-title');
    if (title) title.textContent = 'MATCH ABORTED';
    document.querySelectorAll('#screen-over .confetti').forEach((n) => n.remove());
    document.getElementById('screen-over')?.classList.remove('lose');
    this.ui.netStatus('');
    this.peerAwayUntil = 0;
    this.netShownRtt = -1;
    this.netGone = true;
    this.ui.rematchState('BACK TO MENU');
    this.pvpKey = '';
  }

  private netFight(f: FightInfo, score: Score): void {
    const s = this.net!.session;
    this.fightN = f.n;
    this.ui.hideLobby();
    this.flow.closeScreens();
    document.getElementById('screen-over')!.hidden = true;
    this.stats = [cloneStats(f.stats[0]), cloneStats(f.stats[1])];
    this.picked = f.cards.map((ids) => ids.map((id) => CARDS.find((c) => c.id === id)).filter((c): c is Card => !!c)) as [Card[], Card[]];
    this.rounds = [...score.rounds];
    this.battle = [...score.battle];
    this.ui.setScore(this.rounds, this.battle, RULES);
    const wd = WORLDS.find((w) => w.id === f.worldId) ?? this.cur;
    const changed = wd !== this.cur;
    this.cur = wd;
    this.worldN = f.worldN;
    this.newWorld = f.newWorld;
    this.map = f.map;
    this.world = s.pred!.world;
    if (changed || f.newWorld) this.drawBg();
    this.fx.clear();
    this.pendingEnd = null;
    this.views[0].reset(this.world.players[0].x, this.world.players[0].y);
    this.views[1].reset(this.world.players[1].x, this.world.players[1].y);
    this.drawMap();
    this.phase = 'intro';
    this.phaseT = 0;
    this.introLen = f.introS;
    this.camRig.startBattle();
    this.ui.cut();
    if (this.newWorld) {
      this.ui.showWorld(this.worldN, this.cur.name, this.cur.line, THEMES[this.cur.theme].css);
      this.newWorld = false;
    }
    this.ui.setWorld(this.worldN, this.cur.name, THEMES[this.cur.theme].css);
  }

  private netGone = false;
  private netRematch(): void {
    if (this.netGone || this.duelRoom) { this.netGone = false; this.netClose(true); return; }
    this.loot.lockRematch();
    this.net!.session.rematch(this.look);
    this.ui.netStatus('Rematch asked. Waiting for your opponent…');
  }

  private netShownRtt = -1;
  private netHud(): void {
    const s = this.net!.session;
    const now = performance.now();
    const el = document.getElementById('net-status')!;
    // Opponent offline: a live countdown of the 30 s reconnect grace (the room forfeits them after it).
    if (this.peerAwayUntil) {
      const left = Math.ceil((this.peerAwayUntil - now) / 1000);
      if (left !== this.netShownRtt + 100000) { this.netShownRtt = left - 100000; this.ui.netStatus(left > 0 ? `Opponent disconnected — waiting for them to come back… ${left} s` : 'Opponent did not come back…', true); }
      return;
    }
    // the ping chip belongs to the fight; warnings (opponent away, reconnecting) show in any phase
    if (s.phase !== 'intro' && s.phase !== 'fight' && s.phase !== 'ending') {
      if (!el.classList.contains('warn') && this.netShownRtt !== -1) { this.ui.netStatus(''); this.netShownRtt = -1; }
      return;
    }
    if (now - this.netShownAt < 500 || !s.rtt) return;
    this.netShownAt = now;
    const r = Math.round(s.rtt);
    if (r === this.netShownRtt) return;
    this.netShownRtt = r;
    if (!el.classList.contains('warn')) this.ui.netStatus(`${r} ms`);
  }

  private stopInput(): void {
    this.input2.setMode('off');
    this.lastInput = IDLE_INPUT;
  }

  /** Show or hide the portrait prompt. While it shows, everything behind it is inert and focus sits on Leave match. */
  private readonly rotateConfirm = this.rotate.querySelector<HTMLDialogElement>('#rotate-confirm')!;
  private rotateInert: HTMLElement[] = [];
  private setRotatePrompt(show: boolean): void {
    if (!show) this.rotateConfirm.close();
    else {
      // Rotation stops local simulation, not the room clock (including FHE Duel).
      this.rotate.querySelector('#rotate-title')!.textContent = this.net ? 'Turn your phone' : 'Fight paused';
      this.rotate.querySelector('#rotate-text')!.textContent = this.net ? 'The fight is still running.' : 'Turn your phone to continue.';
    }
    this.rotate.hidden = !show;
    this.rotateInert.forEach(el => { el.inert = false; });
    this.rotateInert = [];
    if (!show) return;
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === this.rotate || el.tagName === 'SCRIPT' || el.inert) continue;
      el.inert = true;
      this.rotateInert.push(el);
    }
    this.rotate.querySelector<HTMLElement>('.rotate-leave')?.focus({ preventScroll:true });
  }

  // ---------- loop ----------

  update(_t: number, deltaMs: number): void {
    const realDt = Math.min(0.05, deltaMs / 1000);
    const warming = this.phase === 'warmup';
    const inBattle = warming || this.phase === 'intro' || this.phase === 'fight' || this.phase === 'dying';
    // The portrait warm-up remains playable. Never obscure the retry and practice actions.
    const rotate = inBattle && !warming && !this.flow.model.chainFail && PORTRAIT_FIGHT.matches;
    if (this.rotate.hidden === rotate) this.setRotatePrompt(rotate);
    const canPause = this.phase === 'fight' && !this.net && !AUTOPLAY && !this.bot0 &&
      !this.flow.model.pvp && this.flow.model.ledger.kind === 'simulated';
    const paused = this.practicePause.update(canPause);
    // Only the rotate prompt is opaque. Keep Phaser ticking and restore the world behind pause.
    const hideForRotation = rotate && !this.net && this.flow.model.offline && this.flow.model.ledger.kind === 'simulated';
    if (hideForRotation && this.sys.settings.visible) {
      this.scene.setVisible(false);
      this.hiddenForRotation = true;
    } else if (!hideForRotation && this.hiddenForRotation) {
      this.hiddenForRotation = false;
      if (inBattle) this.scene.setVisible(true);
    }
    if (paused || rotate || this.flow.model.chainFail) { this.stopInput(); return; }
    this.phaseT += realDt;

    // Idle moments (menu, card pick): build the backdrop textures of the worlds one part per 50 ms, so a round start never has to.
    if (!this.warmDone && (this.phase === 'over' || this.phase === 'pick') && (this.warmT += realDt) > 0.05) {
      this.warmT = 0;
      this.warmDone = !warmBackdropStep(this, THEMES[this.cur.theme].bd?.id);
    }

    // Camera rig: slow motion, hit-stop, map arrival, shake and kill zoom (src/render/camera.ts).
    this.camRig.advance(realDt);

    if (this.phase === 'intro') {
      if (!this.peerAwayUntil && this.phaseT > this.introLen) {
        this.phase = 'fight';
        this.phaseT = 0;
        this.audio.play('countdown_go', { volume: 0.35, jitter: 0 });
        this.ui.fight();
      }
    }

    // A disconnected peer freezes prediction. Do not replay clicks made while waiting for them.
    const playable = warming || this.phase === 'fight';
    this.input2.setMode(!inBattle || this.peerAwayUntil ? 'off' : playable ? 'fight' : 'ready');
    const p0 = this.world.players[this.me];
    let inp = playable || this.phase === 'dying' ? this.input2.read(p0.x, p0.y, p0.aim, p0, this.touchAim) : IDLE_INPUT;
    // DEV ?autoplay=1 (PvP tests): the local fighter is driven by the sim bot reading the predicted world.
    if (AUTOPLAY && this.net && this.phase === 'fight') {
      if (!this.autoBot || this.autoSeat !== this.me) { this.autoBot = new Bot(this.me, 7 + this.me, BOT_PRESETS.hard); this.autoSeat = this.me; }
      const bi = this.autoBot.think(this.world, DT);
      inp = { ...bi, jumpPressed: bi.jumpHeld && !this.autoHeld };
      // test driver only: break bot-vs-bot stalemates (both parked without a gun) after 25 s
      const f = this.net.session.pred;
      if (f && f.seq > 1500) {
        const me = this.world.players[this.me], op = this.world.players[1 - this.me];
        const gun = this.world.guns[0];
        const tx = me.weapon || !gun ? op.x : gun.x;
        const hop = Math.floor(f.seq / 40) % 2 === 0;
        inp = { ...inp, mx: Math.sign(tx - me.x) || 1, jumpHeld: hop, jumpPressed: hop && !this.autoHeld, fire: true };
        this.autoHeld = hop;
      } else this.autoHeld = bi.jumpHeld;
    }
    const hold = this.phase === 'dying' || this.phase === 'intro';
    if (hold !== this.holdBanners) { this.holdBanners = hold; this.flow.setHold(hold); }
    this.lastInput = inp;

    if (this.net) {
      // Online: the session runs the predicted world on real time (hit-stop and slow motion stay visual only, the
      // server never pauses). Own movement and shots come from local prediction in this same frame.
      const r = this.net.session.frame(performance.now(), inp);
      if (r.steps) this.input2.consume();
      const pred = this.net.session.pred;
      if (pred && pred.world !== this.world && this.phase !== 'over' && this.phase !== 'pick') this.world = pred.world;
      if (r.preview && pred?.world === this.world && this.phase === 'fight') {
        // A quiet, short glint. Sound, recoil, damage and hit-stop wait for confirmation.
        const target = this.shown(this.me === 0 ? 1 : 0);
        this.fx.glow(target.x, target.y, 0xffffff, 16, 0.075);
      }
      if (r.events.length) this.handleEvents(r.events);
      if (this.netLater.length && !(this.phase === 'dying' && this.holdingEnd())) this.netLater.shift()!();
      this.netHud();
    } else if (this.replay) {
      this.advanceReplay(realDt);
    } else if (this.camRig.hitStop > 0) {
      // sim frozen (hit-stop)
    } else if ((playable || this.phase === 'dying') && !DEV_FIGHT_RESULT) {
      this.acc += realDt * this.camRig.timeScale * SPEED;
      while (this.acc >= DT) {
        this.acc -= DT;
        const i0 = this.bot0 ? this.bot0.think(this.world, DT) : inp;
        const i1 = this.bot.think(this.world, DT);
        const aimAssistPlayer = canApplyTrackpadAssist(this.aimAssist, this.input2.isTouchAimActive) ? 0 : undefined;
        const pair: [PlayerInput, PlayerInput] = [i0, i1];
        if (!warming) this.highlights.beforeStep(this.world, pair, aimAssistPlayer);
        const events = step(this.world, pair, { aimAssistPlayer });
        this.input2.consume();
        if (this.acc >= DT && !this.bot0) inp = this.input2.read(p0.x, p0.y, p0.aim, p0, this.touchAim);
        this.handleEvents(events);
      }
    }

    if (warming && this.world.players.some(p => !p.alive)) {
      if (!this.respawnAt) this.respawnAt = this.phaseT + .75;
      if (this.phaseT >= this.respawnAt) this.restartWarmup();
    }

    // Keep the input gate, warmup, network and match clocks alive under opaque DOM screens.
    // Skip submitting an invisible world and its lighting every frame. Terrain preview tools can hide the title.
    const onTitle = this.phase === 'over' && document.getElementById('screen-start');
    const onLobby = this.phase === 'over' && document.getElementById('screen-lobby');
    const covered = (this.phase === 'draft' || this.phase === 'over') &&
      (this.flow.view.coversArena || (onLobby && !onLobby.hidden) ||
        (onTitle && !onTitle.hidden && getComputedStyle(onTitle).visibility === 'visible' && onTitle.getClientRects().length > 0));
    const showArena = !covered;
    if (this.sys.settings.visible !== showArena) this.scene.setVisible(showArena);
    if (covered) return;

    const displayed = this.net && this.net.session.pred?.world === this.world
      ? [this.shown(0), this.shown(1)] : undefined;
    this.camRig.present(realDt, this.phase === 'dying', displayed);
    if (this.input2.isTouch && inBattle && this.phase !== 'dying') this.frameTouchArena(realDt, displayed);
    const simDt = this.camRig.hitStop > 0 ? 0 : realDt * this.camRig.timeScale;
    this.fx.update(simDt);
    this.views[0].update(this.shown(0), this.world.map, simDt);
    this.views[1].update(this.shown(1), this.world.map, simDt);
    this.mapView.sync(this.world, simDt);
    this.propView.sync(this.world, simDt);
    this.fieldView.sync(this.world, simDt);
    this.ambient.update(realDt);
    this.light.setPlayerColors(PALETTE.p[0].main, PALETTE.p[1].main);
    this.light.update(realDt, displayed ?? this.world.players, this.camRig.mapOffsetY, this.world.map, this.world.lavaY);
    this.light.propShadows(this.world.props, this.camRig.mapOffsetY); // moving parts cast wedges from the same light

    if (this.phase === 'fight' && DEV_FIGHT_RESULT && this.phaseT > 1.7) {
      // Exercise the real round booking, settlement and verdict with a deterministic fight score.
      const forcedWinner = DEV_FIGHT_RESULT === 'tie' ? this.flow.round % 2 : DEV_FIGHT_RESULT === 'lose' ? 1 : 0;
      this.world.players[forcedWinner === 0 ? 1 : 0].hp = 0;
      this.timeoutBattle();
    }
    if (!this.net && this.phase === 'fight') {
      this.ui.closingSeconds(LIVE_BATTLE_TIMEOUT_S - this.phaseT);
      if (this.phaseT > LIVE_BATTLE_TIMEOUT_S) this.timeoutBattle();
    }
    if (this.phase === 'dying' && this.pendingEnd && this.phaseT > END_DIM_AT) {
      if (this.pendingEnd.rounds) {
        // The round card and HUD must show the same total during the booking delay.
        const wins = [...this.rounds];
        wins[this.pendingEnd.winner]++;
        this.ui.setScore(wins, [0, 0], RULES);
      }
      this.ui.roundEnd(this.pendingEnd);
      this.pendingEnd = null;
    }
    if (!this.net && this.phase === 'dying' && !this.holdingEnd()) {
      this.endBattle(winnerOf(this.world));
    }

    this.render();
  }

  /** No kill within LIVE_BATTLE_TIMEOUT_S: the fighter with more health wins; a tie is replayed with no point. */
  private timeoutBattle(): void {
    const [a, b] = this.world.players;
    if (a.hp === b.hp) {
      this.phase = 'dying';
      this.phaseT = 10; // skip the dying delay: nothing exploded
      this.pendingEnd = null;
      this.endBattle(0, true);
      return;
    }
    const loser = a.hp > b.hp ? b : a;
    loser.hp = 0;
    loser.alive = false;
    loser.deadAt = this.world.time;
    this.views[loser.id].die(0, 0);
    this.phase = 'dying';
    this.phaseT = 0;
    this.beginEnd();
  }

  // ---------- events → juice ----------

  private handleEvents(events: SimEvent[]): void {
    for (const event of contactEvents(events)) {
      // Network contacts can arrive well behind the visible body. Keep the full
      // confirmed effect on that body without writing into the server event.
      let e = event;
      if (this.net && this.net.session.pred?.world === this.world && (event.t === 'hit' || event.t === 'punchHit')) {
        const target = this.shown(event.p);
        const dx = event.x - target.x, dy = event.y - target.y;
        const scale = Math.min(1, target.hh / Math.max(1, Math.hypot(dx, dy)));
        e = { ...event, x: target.x + dx * scale, y: target.y + dy * scale };
      }
      this.camRig.event(e, this.me); // local and remote impulses follow the actual PvP seat
      switch (e.t) {
        case 'shot': {
          if (e.weapon === 'turret') {
            // Deploy: no muzzle flash, a short placing sound.
            this.audio.play('throw', { volume: 0.3, pitch: 0.8 });
            break;
          }
          const view = this.views[e.p];
          view.nextHand(e.weapon); // pair guns fire from alternate hands
          const m = view.muzzle(e.weapon);
          this.fx.shot(e.p, m.x, m.y, e.a, e.recoil, e.weapon);
          view.onShot(e.recoil, e.a, e.weapon);
          const rapid = WEAPONS[e.weapon].rapid;
          this.audio.play(SHOT_SFX[e.weapon], { volume: rapid ? 0.16 : e.weapon === 'pistol' ? 0.32 : 0.42 });
          break;
        }
        case 'bounce':
          this.fx.bounce(e.x, e.y, e.nx, e.ny);
          this.audio.play('ricochet', { volume: 0.22, pitch: 1.2 });
          break;
        case 'impact':
          this.fx.impact(e.x, e.y, e.nx, e.ny, PALETTE.p[e.owner].main);
          this.audio.play('hit_wall', { volume: 0.25 });
          break;
        case 'hit': {
          const victim = PALETTE.p[e.p];
          this.views[e.p].hit(e.x, e.y, e.vx, e.vy);
          this.fx.hit(e, victim.main);
          this.audio.play('hit_body', { volume: 0.5 });
          const pinned = this.world.players[e.p];
          if (pinned.slowMul === S6.boltPinSlow && pinned.slowT > S6.boltPin - 0.05) {
            // Crossbow bolt: a heavy thud and a pin flash.
            this.fx.pinHit(e.x, e.y, e.vx);
            this.audio.play('crate', { volume: 0.35, pitch: 0.8 });
          }
          if (e.p === this.me) this.ui.hurtFlash();
          if (e.p === this.me && navigator.vibrate) navigator.vibrate(30);
          break;
        }
        case 'death': {
          const v = PALETTE.p[e.p];
          const pl = this.world.players[e.p];
          this.views[e.p].die(e.vx * 0.9, e.vy * 0.9);
          this.fx.death(pl.x, pl.y, e.vx, e.vy, v.main);
          if (this.phase === 'fight') {
            this.phase = 'dying';
            this.phaseT = 0;
            if (!this.net) this.flow.view.flashCards(this.flow.model.feedback(this.flow.round, this.world.kills));
            this.beginEnd(e.selfOut);
          }
          break;
        }
        case 'jump':
          this.fx.jump(e.x, e.y, e.kind, -this.world.players[e.p].wallDir); // white dust puffs / air ring
          this.views[e.p].onJump();
          break;
        case 'land':
          this.views[e.p].onLand(e.speed);
          this.fx.land(e.x, e.y, e.speed);
          break;
        case 'block':
          this.fx.block(e.p, e.x, e.y); // shield bubble pop (the bubble follows the body while blockT > 0)
          this.audio.play('block', { volume: 0.35 });
          break;
        case 'ability': {
          const from = e.kind === 'teleport' ? events.find(v => v.t === 'block' && v.p === e.p) : undefined;
          this.fx.ability(e, from?.t === 'block' ? from : undefined);
          if (e.kind === 'teleport') this.views[e.p].reset(e.x, e.y);
          break;
        }
        case 'revive':
          this.fx.revive(e);
          break;
        case 'blocked':
          this.fx.blocked(e.p, e.x, e.y); // white rays on the bubble + star + light
          this.audio.play('parry', { volume: 0.3 });
          break;
        case 'decoyHit':
          this.fx.ring(e.x, e.y, 0xffffff, 34, 0.22);
          this.fx.glow(e.x, e.y, PALETTE.p[e.owner].main, 46, 0.24);
          break;
        case 'turretShot': {
          const col = PALETTE.p[e.owner].main, c = Math.cos(e.a), s = Math.sin(e.a);
          this.fx.burst(e.x + c * 4, e.y + s * 4, 3, { color: 0xffd23a, speed: 600, dir: e.a, spread: 0.4, size: 1.5, life: 0.1, drag: 6, kind: 'spark', add: true });
          this.fx.glow(e.x + c * 6, e.y + s * 6, col, 26, 0.06);
          this.fx.light(e.x + c * 10, e.y + s * 10, 70, col, 0.4, 0.08);
          this.audio.play('shot_light', { volume: 0.18, pitch: 1.25 });
          break;
        }
        case 'turretHit':
          this.fx.burst(e.x, e.y, 5, { color: 0xffffff, speed: 380, dir: -Math.PI / 2, spread: 2.6, size: 1.6, life: 0.16, drag: 5, kind: 'spark', add: true });
          this.audio.play('hit_wall', { volume: 0.28, pitch: 1.3 });
          break;
        case 'turretBreak':
          this.fx.ring(e.x, e.y, 0xffffff, 40, 0.25);
          this.fx.glow(e.x, e.y, PALETTE.p[e.owner].main, 52, 0.25);
          this.fx.burst(e.x, e.y, 10, { color: 0xc9cde0, speed: 420, dir: -Math.PI / 2, spread: 2.4, size: 2.2, life: 0.4, drag: 3, kind: 'spark' });
          this.audio.play('hit_wall', { volume: 0.4, pitch: 0.7 });
          break;
        case 'edge':
          this.fx.edge(e.x, e.y, PALETTE.p[e.p].main);
          this.audio.play('hit_body_heavy', { volume: 0.5 });
          if (e.p === this.me) this.ui.hurtFlash();
          break;
        case 'edgeBounce':
          this.fx.edgeBounce(e.x, e.y);
          this.audio.play('block', { volume: 0.35, pitch: 1.4 });
          break;
        // Fists and gun drops (render hooks; sound and particles for these events are added by the fx owners).
        case 'punch':
          this.views[e.p].onPunch(e.dir, e.weapon);
          if (e.weapon === 'chainsaw') {
            const point = this.views[e.p].muzzle(e.weapon);
            this.fx.puffs(point.x,point.y,2,e.dir+Math.PI/2,.7,75,3,0xffbe64);
            this.audio.play('saw_cut', {volume:.12,pitch:1.6});
          } else {
            this.fx.punch(e.x, e.y, e.dir, PALETTE.p[e.p].main, !!e.weapon);
            this.audio.play(e.weapon ? SHOT_SFX[e.weapon] : 'swing', { volume:e.weapon ? .31 : .22, pitch:e.weapon === 'hammer' ? .72 : e.weapon === 'club' ? .6 : e.weapon === 'axe' ? .8 : e.weapon === 'phalanx' ? .9 : e.weapon === 'charm' ? 1.2 : e.weapon === 'halberd' ? .75 : 1 });
          }
          break;
        case 'guard':
          this.fx.ring(e.x, e.y, 0x8adfff, 19, .14);
          this.audio.play('block', {volume:.12});
          break;
        case 'punchHit':
          this.views[e.p].hit(e.x, e.y, e.vx, e.vy);
          this.fx.punchHit(e, PALETTE.p[e.p].main);
          this.audio.play(this.world.players[e.by].weapon === 'sword' ? 'sword_hit' : 'punch_hit', { volume: 0.5 });
          if (this.views[e.by].heavySwing) {
            this.fx.hammerHit(e.x, e.y);
            this.audio.play('crate', { volume: 0.45, pitch: 0.6 });
          }
          if (this.world.players[e.by].weapon === 'halberd') {
            // Halberd hook: arrows point back at the wielder (the rival is pulled in).
            this.fx.hookHit(e.x, e.y, -Math.sign(e.vx || 1));
            this.audio.play('sword_hit', { volume: 0.3, pitch: 0.7 });
          }
          if (e.p === this.me) this.ui.hurtFlash();
          break;
        case 'heal':
        case 'boost':
          this.fx.boost(e);
          this.audio.play('pickup', { volume: 0.4, pitch: 1.4, jitter: 0 });
          break;
        case 'pickup':
          this.views[e.p].onPickup(e.weapon);
          this.fx.pickup(e);
          this.audio.play(e.weapon === 'sword' ? 'sword_draw' : 'pickup', { volume: 0.35 });
          break;
        case 'throw':
          this.audio.play('throw', { volume: 0.3 });
          break;
        case 'reflect':
          this.fx.bounce(e.x, e.y, 0, -1);
          this.audio.play('parry', { volume: 0.35, pitch: 1.2 });
          break;
        case 'gunSpawn':
          this.fx.gunSpawn(e.x, e.y, this.world.guns.some(g => g.id === e.id && (g.kind === 'boost' || g.kind === 'health')));
          break;
        case 'gunExpire':
          this.fx.gunExpire(e.x, e.y, e.weapon === 'boost' ? BOOST_COLOR : e.weapon === 'health' ? HEALTH_COLOR : artOf(e.weapon).color);
          break;
        case 'reload':
          if (e.p === this.me) this.audio.play('reload_rack', { volume: 0.12, pitch: 1.6, jitter: 0 });
          break;
        case 'tile': {
          const x = e.c * TILE + TILE / 2;
          const y = e.r * TILE + TILE / 2;
          // Render-only: paint on a cell that is gone must not float; the baked block shadows follow the cell (throttled).
          if (!e.solid) this.fx.eraseCell(e.c, e.r);
          if (e.k !== K.PHASE_R && e.k !== K.PHASE_G) this.light.tileChanged();
          if (e.k === K.CRATE) {
            // Crate cracked (hp 1) or broke (hp 0): wood chips + dust.
            this.fx.crate(x, y, e.hp === 0, TILE / 2);
            this.audio.play('crate', { volume: e.hp === 0 ? 0.45 : 0.3, pitch: e.hp === 0 ? 0.85 : 1 });
          } else if (e.k === K.GLASS && !e.solid) {
            this.fx.glass(x, y);
            this.audio.play('glass_break', { volume: 0.4 });
          } else if (e.k === K.CRUMBLE && !e.solid) {
            this.audio.play('crumble', { volume: 0.25, pitch: 1.2 });
          } else if (e.solid) {
            this.fx.halo(x, y, e.k === K.PHASE_R ? 0xff5050 : 0x60e070, 26, 0.15);
          }
          break;
        }
        case 'spring': {
          const row = Math.round(e.y / TILE);
          const left = Math.floor((e.x - MOVE.hw) / TILE), right = Math.floor((e.x + MOVE.hw) / TILE);
          if (kindAt(this.map, left, row) === K.SPRING || kindAt(this.map, right, row) === K.SPRING) {
            this.mapView.spring(e.x, e.y);
          }
          this.fx.ring(e.x, e.y, 0xffffff, 30, 0.2);
          this.views[e.p].onJump();
          break;
        }
        case 'hazard':
          this.fx.hazard(e.x, e.y, PALETTE.p[e.p].main, e.blocked);
          this.audio.play(e.blocked ? 'block' : 'hit_body_heavy', { volume: 0.45 });
          if (!e.blocked && e.src && HAZARD_SFX[e.src]) this.audio.play(HAZARD_SFX[e.src], { volume: 0.4 });
          if (e.p === this.me && !e.blocked) this.ui.hurtFlash();
          break;
        case 'empty':
          if (e.p === this.me) this.audio.play('empty_click', { volume: 0.3 });
          break;
        // Moving parts (sim/props.ts).
        case 'body':
          if (e.what === 'punch') {
            this.fx.ring(e.x, e.y, 0xffffff, 26, 0.15);
            this.audio.play('crate', { volume: 0.4 });
          } else if (e.what === 'bump' || e.what === 'land') {
            const k = Math.min(1, (e.speed - 300) / 700);
            this.fx.land(e.x, e.y, 300 + k * 600);
            if (k > 0.15) this.audio.play(e.kind === 'platform' || e.kind === 'crusher' ? 'land' : 'crate', { volume: 0.1 + 0.25 * k, pitch: 0.8 });
          } else if (e.what === 'break' || e.what === 'cut') {
            if (e.kind === 'debris') this.fx.shatter(e.x, e.y, TILE, TILE, 0xc9a26a);
            else this.fx.crate(e.x, e.y, true, TILE / 2);
            this.audio.play(e.what === 'cut' ? 'saw_cut' : 'crate', { volume: 0.4, pitch: e.what === 'cut' ? 1 : 0.8 });
          } else if (e.what === 'burn') {
            this.fx.puffs(e.x, e.y, 4, -Math.PI / 2, 0.8, 90, 9, 0x555555);
          }
          break;
        case 'fuse':
          // Fuse lit: hot spark spray off the barrel top + a small warm light.
          this.fx.glow(e.x, e.y - 20, 0xffc040, 40, 0.3);
          this.fx.burst(e.x, e.y - 30, 6, { color: 0xffd060, speed: 260, dir: -Math.PI / 2, spread: 1.6, size: 1.5, life: 0.25, drag: 3, grav: 700, kind: 'spark', add: true });
          this.fx.light(e.x, e.y - 20, 70, 0xffb040, 0.5, 0.3);
          this.audio.play('fuse', { volume: 0.35 });
          break;
        case 'explode': {
          this.fx.blast(e.x, e.y, e.r); // flash, fire blobs, capsules, crescents, black smoke, embers, shards, rings, light
          // Camera: the blast shakes like a heavy hazard hit (fighters caught in it add their own hazard shake).
          this.camRig.event({ t: 'hazard', p: 0, x: e.x, y: e.y, dmg: 30, blocked: false, src: 'blast' });
          // Fighters inside the radius blink white for a few frames.
          for (const pl of this.world.players) {
            if (pl.alive && Math.hypot(pl.x - e.x, pl.y - e.y) < e.r + 20) this.views[pl.id].flash = Math.max(this.views[pl.id].flash, 0.07);
          }
          this.audio.play('explosion', { volume: 0.7, jitter: 0.06 });
          break;
        }
        case 'laser': {
          const l = this.world.props.lasers[e.i];
          if (l) this.fx.laserOn(l.sx, l.sy, l.ex, l.ey, l.dx, l.dy);
          if (e.on) this.audio.play('laser_fire', { volume: 0.3 });
          break;
        }
        // Field mechanics (sim/fields.ts): something went through a gate, or a black hole ate a bullet.
        case 'gate':
          this.fieldView.gate(e.x, e.y, e.x2, e.y2, e.who);
          if (e.who === 0 || e.who === 1) {
            this.views[e.who].reset(e.x2, e.y2); // the rig snaps to the exit (no limbs stretched across the arena)
            this.audio.play('teleport', { volume: 0.35 });
          } else if (e.who === -3) {
            this.fx.glow(e.x2, e.y2, 0xb07cff, 30, 0.15);
            this.audio.play('implosion', { volume: 0.15, pitch: 1.5 });
          }
          break;
      }
    }
  }

  // ---------- drawing ----------

  private drawBg(): void {
    const g = this.gBg;
    g.clear();
    this.ambient.set(THEMES[this.cur.theme].ambient);
    if (!FLAT) {
      buildBackground(this, this.bgLayer, THEMES[this.cur.theme]);
      return;
    }
    this.bgLayer.removeAll(true);
    g.fillStyle(FLAT_THEME[this.cur.theme].bg, 1);
    g.fillRect(-400, -400, WORLD_W + 800, WORLD_H + 800);
    // Soft radial light behind the arena centre.
    for (let i = 10; i > 0; i--) {
      g.fillStyle(0xffffff, 0.012);
      g.fillCircle(WORLD_W / 2, WORLD_H * 0.42, 90 * i);
    }
  }

  private drawMap(): void {
    const g = this.gMap;
    g.clear();
    // The view follows the live per-fight map (this.world.map); the template only gives the layout.
    this.mapView = buildMapLayer(this, this.mapLayer, this.map, THEMES[this.cur.theme]);
    // ?skin=flat: hide the Kenney tiles (flat rectangles below); mechanic cells stay.
    if (FLAT) for (const o of this.mapLayer.list) if ((o as Phaser.GameObjects.Image).texture?.key === 'k_tiles') (o as Phaser.GameObjects.Image).setVisible(false);
    const flat = FLAT_THEME[this.cur.theme];
    const solid = (c: number, r: number) => tileSolid(this.map, c, r);
    for (let r = 0; r < ROWS && FLAT; r++) {
      for (let c = 0; c < COLS; c++) {
        const k = this.map.kind[r * COLS + c];
        if (k !== K.SOLID && k !== K.ICE) continue;
        const x = c * TILE;
        const y = r * TILE;
        g.fillStyle(flat.ground, 1);
        g.fillRect(x - 0.5, y - 0.5, TILE + 1, TILE + 1);
        // Top surface line (moss, snow, planks on Stick Fight levels); ROUNDS maps have accent === ground.
        if (!solid(c, r - 1) && r > 0 && flat.accent !== flat.ground) {
          g.fillStyle(flat.accent, 1);
          g.fillRect(x - 0.5, y - 0.5, TILE + 1, 4);
        }
      }
    }
    // Damaging screen edges (ROUNDS): dark frame outside the grid.
    g.fillStyle(0x000000, 1);
    g.fillRect(-400, -400, 400, WORLD_H + 800);
    g.fillRect(WORLD_W, -400, 400, WORLD_H + 800);
    g.fillRect(-400, WORLD_H, WORLD_W + 800, 400);
    this.light.bake(this.map, THEMES[this.cur.theme], this.cur.theme); // shadows, shafts, spot, vignette for this map
  }

  private render(): void {
    const off = this.camRig.mapOffsetY;
    this.gMap.y = off;
    this.mapLayer.y = off;
    this.propLayer.y = off;
    this.fieldLayer.y = off;
    this.fieldTop.y = off;
    this.gAmb.y = off;
    this.g.y = off;
    this.gTop.y = off;

    const g = this.g;
    g.clear();

    const lead = this.rounds[0] === this.rounds[1] ? -1 : this.rounds[0] > this.rounds[1] ? 0 : 1;
    drawPickups(g, this.world, this.phaseT);
    const shots = this.world.bullets;
    drawSpecialProjectiles(g, shots, this.world.players, [PALETTE.p[0].main, PALETTE.p[1].main]);
    this.flow.view.updateEquipment(this.world.players, this.me);
    FighterView.drawPair(g, this.views, this.shown(0), this.shown(1), this.phaseT, lead, this.me);
    drawSkills(g, this.world, [PALETTE.p[0].main, PALETTE.p[1].main], this.world.time);

    // Particles, decals, bullet tracers and muzzle flashes: pooled atlas images (render/fx.ts).
    this.fx.render(shots, off);
    this.gTop.clear();
    void this.lastInput;
  }
}

function cloneStats(s: Stats): Stats {
  return { ...s };
}
