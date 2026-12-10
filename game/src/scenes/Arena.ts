import Phaser from 'phaser';
import { Audio, preloadSfx } from '../render/audio';
import { FighterView } from '../render/fighter';
import { skinById, skinsFromUrl } from '../render/alien/skins';
import { Look, botLookFor, loadStoredLook, randomLook } from '../render/alien/cosmetics';
import { initBuilder } from '../ui/builder';
import { Fx } from '../render/fx';
import { CameraRig } from '../render/camera';
import { BOT_PRESETS, Bot, rng } from '../sim/bot';
import { Card, applyCounter, drawCards } from '../sim/cards';
import { COLS, DT, GUN, ROWS, Stats, TILE, WORLD_H, WORLD_W, baseStats } from '../sim/constants';
import { K, MapData, tileSolid } from '../sim/map';
import { ThemeId, WORLDS, WorldDef, nextWorld, pickMap, worldOfMap } from '../sim/worlds';
import { MapView, THEMES, buildBackground, buildMapLayer, preloadKenney } from '../render/kenney';
import { AmbientFx } from '../render/ambient';
import { IDLE_INPUT, PlayerInput, SimEvent, World, makeWorld, step, winnerOf } from '../sim/world';
import { LocalInput } from '../input';
import { Ui } from '../ui/ui';

// ROUNDS match rules (rounds-reference.md): both players pick 1 of 5 cards before the first fight;
// a fight ends on one death; first to 2 fight wins takes the round; the round loser picks 1 of 5 cards;
// first to 5 rounds wins the match; every fight is on a new random arena; duplicate cards are allowed.
export const RULES = { battlesPerRound: 2, roundsToWin: 5 };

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

type Phase = 'intro' | 'fight' | 'dying' | 'pick' | 'over';

/** Flat colours per world theme (used only with ?skin=flat). */
const FLAT_THEME: Record<ThemeId, { bg: number; ground: number; accent: number }> = {
  grass: { bg: 0x000114, ground: 0x59a331, accent: 0x59a331 },
  jungle: { bg: 0x1d1633, ground: 0x409f6e, accent: 0x409f6e },
  frost: { bg: 0x00132e, ground: 0x2c7a7f, accent: 0xf5f5eb },
  canyon: { bg: 0x2a1a10, ground: 0x4a3632, accent: 0x4a3632 },
  steel: { bg: 0x1a1f2a, ground: 0x4c5568, accent: 0x7ee08a },
  lava: { bg: 0x1a0604, ground: 0x4a2018, accent: 0xff7a3c },
  space: { bg: 0x05061a, ground: 0x3c3880, accent: 0xb9a6ff },
};

// Dev URL switches: ?skin=flat draws flat-colour tiles; ?map=a,b plays only those maps; ?world=frost,orbit plays
// only those worlds (world ids in sim/worlds.ts).
const PARAMS = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const FLAT = PARAMS.get('skin') === 'flat';
const ONLY = (PARAMS.get('map') ?? '').toLowerCase().split(',').filter(Boolean);
const ONLY_WORLDS = (PARAMS.get('world') ?? '').toLowerCase().split(',').filter(Boolean);
const FILTERED: WorldDef[] = WORLDS.filter((w) => !ONLY_WORLDS.length || ONLY_WORLDS.includes(w.id))
  .map((w) => ({ ...w, maps: ONLY.length ? w.maps.filter((m) => ONLY.includes(m.name.toLowerCase())) : w.maps }))
  .filter((w) => w.maps.length > 0);
const PLAY_WORLDS = FILTERED.length ? FILTERED : WORLDS;
const ALL_MAPS = WORLDS.flatMap((w) => w.maps);

export class Arena extends Phaser.Scene {
  private world!: World;
  private map!: MapData;
  /** Current world of the match; worlds advance after each round (research/13). */
  private cur: WorldDef = PLAY_WORLDS[0];
  private visited = new Set<string>();
  private worldN = 0;
  private newWorld = false;
  private matchRnd: () => number = rng(1);
  private mapView!: MapView;
  private ambient!: AmbientFx;
  private stats: [Stats, Stats] = [baseStats(), baseStats()];
  private picked: [Card[], Card[]] = [[], []];
  private views!: [FighterView, FighterView];
  private fx!: Fx;
  private camRig!: CameraRig;
  private audio!: Audio;
  private input2!: LocalInput;
  private bot!: Bot;
  private ui!: Ui;
  private look!: Look;
  private botLook: Look | null = null;
  private urlPair: ReturnType<typeof skinsFromUrl>['pair'] | null = null;

  private bgLayer!: Phaser.GameObjects.Container;
  private mapLayer!: Phaser.GameObjects.Container;
  private gBg!: Phaser.GameObjects.Graphics;
  private gMap!: Phaser.GameObjects.Graphics;
  private gAmb!: Phaser.GameObjects.Graphics;
  private gDecal!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private gTop!: Phaser.GameObjects.Graphics;

  private acc = 0;
  private phase: Phase = 'intro';
  private phaseT = 0;
  private battle = [0, 0];
  private rounds = [0, 0];
  private trails = new Map<number, { x: number; y: number }[]>();
  private muzzle: { p: 0 | 1; a: number; t: number }[] = [];
  private lastInput: PlayerInput = IDLE_INPUT;
  private battleN = 0;
  private introLen = 0.55;

  constructor() {
    super('arena');
  }

  preload(): void {
    preloadKenney(this);
  }

  create(): void {
    this.camRig = new CameraRig(this.cameras.main);
    // Audio loads in the background; the game never waits for it.
    preloadSfx(this);
    this.load.start();
    this.audio = new Audio(this);
    this.input2 = new LocalInput(this);
    this.fx = new Fx(() => this.world.map); // live map (crates break, phase blocks switch)
    this.bgLayer = this.add.container();
    this.gBg = this.add.graphics();
    this.gDecal = this.add.graphics();
    this.mapLayer = this.add.container();
    this.gMap = this.add.graphics();
    this.gAmb = this.add.graphics();
    this.ambient = new AmbientFx(this.gAmb);
    this.g = this.add.graphics();
    this.gTop = this.add.graphics();
    this.ui = new Ui({
      onStart: () => this.startMatch(),
      onPick: (card) => this.onPlayerPick(card),
      onRematch: () => this.startMatch(),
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
    // Character look (hat, face, back; visual only, ui/builder.ts). Never opened the builder: a random look every load.
    this.look = loadStoredLook() ?? randomLook();
    if (looks.custom && looks.pair[0]) this.look = { ...this.look, skin: looks.pair[0].id };
    this.urlPair = looks.custom ? looks.pair : null;
    this.applyLooks(true);
    initBuilder(this, { getLook: () => this.look, setLook: (l) => { this.look = l; this.applyLooks(); }, sound: (n) => this.audio.play(n, { volume: 0.35 }) });
    this.drawMap();
    this.phase = 'over';
    this.ui.showStart();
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
    if (rerollBot || !this.botLook) this.botLook = botLookFor(this.look);
    if (this.urlPair?.[1]) this.botLook = { ...this.botLook, skin: this.urlPair[1].id };
    [this.look, this.botLook].forEach((l, i) => {
      const sk = skinById(l.skin);
      if (!sk) return;
      PALETTE.p[i] = { main: sk.accent, dark: sk.dark, name: i === 0 ? 'YOU' : sk.name.toUpperCase(), css: sk.css };
      this.views[i].color = sk.accent; this.views[i].dark = sk.dark;
      this.views[i].setLook(l);
    });
  }

  // ---------- match flow ----------

  private startMatch(): void {
    this.applyLooks(true); // a new random bot look every match
    this.stats = [baseStats(), baseStats()];
    this.picked = [[], []];
    this.battle = [0, 0];
    this.rounds = [0, 0];
    this.battleN = 0;
    // Worlds: tier 1 first, then a random world of the next tier after each round. One seed per match drives the
    // world and map order (an online match will take the seed from the lobby so both clients agree).
    this.matchRnd = rng((Math.random() * 2 ** 32) >>> 0);
    this.visited = new Set();
    this.worldN = 0;
    this.enterWorld(nextWorld(null, this.visited, this.matchRnd, PLAY_WORLDS));
    this.ui.setScore(this.rounds, this.battle, RULES);
    // Starting cards are dealt at random, no click: Play goes straight into the first fight (Alex, 2026-12-10:
    // "minimum clicks"). The map is random too (world pool).
    for (const p of [0, 1] as const) {
      const options = drawCards();
      const card = options[Math.floor(Math.random() * options.length)];
      card.apply(this.stats[p]);
      this.picked[p].push(card);
    }
    this.ui.setChips(this.picked);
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
    const m = pickMap(this.cur, this.map, this.matchRnd);
    this.drawBg();
    return m;
  }

  private botPick(): void {
    const options = drawCards();
    const card = options[Math.floor(Math.random() * options.length)];
    card.apply(this.stats[1]);
    this.picked[1].push(card);
    this.ui.setChips(this.picked);
  }

  private startBattle(): void {
    this.battleN++;
    this.map = this.randomMap();
    const fightStats: [Stats, Stats] = [cloneStats(this.stats[0]), cloneStats(this.stats[1])];
    applyCounter(fightStats[0], fightStats[1], this.picked[0].map((c) => c.id), this.picked[1].map((c) => c.id));
    this.world = makeWorld(this.map, fightStats);
    this.bot = new Bot(1, 1000 + this.battleN, BOT_PRESETS[this.ui.difficulty()]);
    this.fx.clear();
    this.trails.clear();
    this.views[0].reset(this.world.players[0].x, this.world.players[0].y);
    this.views[1].reset(this.world.players[1].x, this.world.players[1].y);
    this.drawMap();
    this.phase = 'intro';
    this.phaseT = 0;
    this.camRig.startBattle(); // new map scrolls in vertically (ROUNDS, measured)
    // A new world gets a banner (name + its one new mechanic) and a longer intro so the line can be read.
    this.introLen = this.newWorld ? 1.6 : 0.55; // not in sources: chosen
    if (this.newWorld) {
      this.ui.showWorld(this.worldN, this.cur.name, this.cur.line, THEMES[this.cur.theme].css);
      this.newWorld = false;
    }
    this.ui.setWorld(this.worldN, this.cur.name, THEMES[this.cur.theme].css);
  }

  private endBattle(winner: 0 | 1): void {
    this.battle[winner]++;
    this.audio.play('round_win', { volume: 0.4, jitter: 0 });
    if (this.battle[winner] >= RULES.battlesPerRound) {
      this.rounds[winner]++;
      this.battle = [0, 0];
      this.ui.setScore(this.rounds, this.battle, RULES);
      if (this.rounds[winner] >= RULES.roundsToWin) {
        this.phase = 'over';
        this.audio.play('match_win_fanfare', { volume: 0.4, jitter: 0 });
        this.ui.showMatchOver(winner, PALETTE.p[winner].name, PALETTE.p[winner].css, this.picked);
        return;
      }
      // Next world (research/13), then the round loser picks a card (ROUNDS rule).
      this.enterWorld(nextWorld(this.cur, this.visited, this.matchRnd, PLAY_WORLDS));
      const loser = (1 - winner) as 0 | 1;
      this.phase = 'pick';
      if (loser === 0) {
        this.ui.showPick(drawCards(), PALETTE.p[0].css, 'PICK A CARD');
      } else {
        this.ui.showBotPicking(PALETTE.p[1].css);
        this.time.delayedCall(1300, () => {
          this.botPick();
          this.ui.hidePick();
          this.startBattle();
        });
      }
      return;
    }
    this.ui.setScore(this.rounds, this.battle, RULES);
    this.startBattle();
  }

  private onPlayerPick(card: Card): void {
    card.apply(this.stats[0]);
    this.picked[0].push(card);
    this.ui.setChips(this.picked);
    this.audio.play('card_pick', { volume: 0.5 });
    this.ui.hidePick();
    this.startBattle();
  }

  // ---------- loop ----------

  update(_t: number, deltaMs: number): void {
    const realDt = Math.min(0.05, deltaMs / 1000);
    this.phaseT += realDt;

    // Camera rig: slow motion, hit-stop, map arrival, shake and kill zoom (src/render/camera.ts).
    this.camRig.update(realDt, this.phase === 'dying');

    if (this.phase === 'intro') {
      if (this.phaseT > this.introLen) {
        this.phase = 'fight';
        this.phaseT = 0;
        this.audio.play('countdown_go', { volume: 0.35, jitter: 0 });
      }
    }

    const p0 = this.world.players[0];
    const inp = this.phase === 'fight' || this.phase === 'dying' ? this.input2.read(p0.x, p0.y) : IDLE_INPUT;
    this.lastInput = inp;

    if (this.camRig.hitStop > 0) {
      // sim frozen (hit-stop)
    } else if (this.phase === 'fight' || this.phase === 'dying') {
      this.acc += realDt * this.camRig.timeScale;
      let jp = inp.jumpPressed;
      while (this.acc >= DT) {
        this.acc -= DT;
        const i0 = { ...inp, jumpPressed: jp };
        jp = false;
        const i1 = this.bot.think(this.world, DT);
        const events = step(this.world, [i0, i1]);
        this.handleEvents(events);
      }
    }

    const simDt = this.camRig.hitStop > 0 ? 0 : realDt * this.camRig.timeScale;
    this.fx.update(simDt);
    this.views[0].update(this.world.players[0], this.world.map, simDt);
    this.views[1].update(this.world.players[1], this.world.map, simDt);
    this.mapView.sync(this.world, simDt);
    this.ambient.update(realDt);
    for (const m of this.muzzle) m.t -= realDt;
    this.muzzle = this.muzzle.filter((m) => m.t > 0);

    if (this.phase === 'dying' && this.phaseT > 1.25) {
      this.endBattle(winnerOf(this.world));
    }

    this.render();
  }

  // ---------- events → juice ----------

  private handleEvents(events: SimEvent[]): void {
    for (const e of events) {
      this.camRig.event(e); // shake, hit-stop, slow motion, kill zoom focus
      switch (e.t) {
        case 'shot': {
          this.views[e.p].onShot(e.recoil, e.a);
          // Flash and smoke come out of the drawn barrel (view.muzzle()), not the sim spawn point.
          const m = this.views[e.p].muzzle();
          this.muzzle.push({ p: e.p, a: e.a, t: 0.05 });
          this.fx.burst(m.x, m.y, 4, { color: 0xfbbf21, speed: 260, dir: e.a, spread: 0.7, size: 3, life: 0.12, drag: 10 });
          this.fx.add({ x: m.x, y: m.y, vx: Math.cos(e.a) * 40, vy: -30, size: 7, life: 0.35, color: 0xb9bccc, kind: 'smoke', drag: 3 });
          this.audio.play('shot_light', { volume: 0.32 });
          break;
        }
        case 'bounce':
          this.fx.burst(e.x, e.y, 5, { color: PALETTE.p[e.owner].main, speed: 300, dir: Math.atan2(e.ny, e.nx), spread: 1.6, size: 2.5, life: 0.18, kind: 'spark' });
          this.audio.play('ricochet', { volume: 0.22, pitch: 1.2 });
          break;
        case 'impact':
          this.fx.burst(e.x, e.y, 8, { color: 0xffffff, speed: 380, dir: Math.atan2(e.ny, e.nx), spread: 2, size: 2.5, life: 0.2, kind: 'spark' });
          this.fx.halo(e.x, e.y, PALETTE.p[e.owner].main, 18, 0.18);
          this.audio.play('hit_wall', { volume: 0.25 });
          break;
        case 'hit': {
          const victim = PALETTE.p[e.p];
          this.views[e.p].hit(e.x, e.y, e.vx, e.vy);
          const a = Math.atan2(e.vy, e.vx);
          this.fx.burst(e.x, e.y, 16, { color: victim.main, speed: 520, dir: a, spread: 1.4, size: 5, life: 0.5, grav: 1200, drag: 1.5, paint: true });
          this.fx.burst(e.x, e.y, 6, { color: 0xffffff, speed: 420, dir: a, spread: 1, size: 3, life: 0.15, kind: 'spark' });
          this.fx.halo(e.x, e.y, PALETTE.p[1 - e.p].main, 30, 0.2);
          this.audio.play('hit_body', { volume: 0.5 });
          if (e.p === 0) this.ui.hurtFlash();
          if (e.p === 0 && navigator.vibrate) navigator.vibrate(30);
          break;
        }
        case 'death': {
          const v = PALETTE.p[e.p];
          const pl = this.world.players[e.p];
          this.views[e.p].die(e.vx * 0.9, e.vy * 0.9);
          this.fx.burst(pl.x, pl.y, 40, { color: v.main, speed: 900, size: 6, life: 0.8, grav: 1200, drag: 1, paint: true });
          this.fx.burst(pl.x, pl.y, 14, { color: 0xffffff, speed: 700, size: 3, life: 0.25, kind: 'spark' });
          this.fx.halo(pl.x, pl.y, v.main, 70, 0.3);
          this.audio.play('death', { volume: 0.6 });
          this.audio.play('hit_body_heavy', { volume: 0.6 });
          if (this.phase === 'fight') {
            this.phase = 'dying';
            this.phaseT = 0;
          }
          break;
        }
        case 'jump':
          if (e.kind === 'air') {
            this.fx.ring(e.x, e.y, 0xffffff, 16, 0.2);
            this.audio.play('double_jump', { volume: 0.18 });
          } else {
            this.fx.burst(e.x, e.y, 6, { color: 0xc8cad8, speed: 120, dir: e.kind === 'wall' ? 0 : -Math.PI / 2, spread: Math.PI, size: 4, life: 0.3, kind: 'smoke' });
            this.audio.play('jump', { volume: 0.15 });
          }
          this.views[e.p].onJump();
          break;
        case 'land':
          this.views[e.p].onLand(e.speed);
          if (e.speed > 500) {
            this.fx.burst(e.x, e.y, 6, { color: 0xc8cad8, speed: 160, dir: -Math.PI / 2, spread: Math.PI, size: 4, life: 0.3, kind: 'smoke' });
            this.audio.play('land', { volume: 0.18 });
          }
          break;
        case 'block':
          this.fx.ring(e.x, e.y, 0xffffff, 44, 0.25);
          this.audio.play('block', { volume: 0.35 });
          break;
        case 'blocked':
          this.fx.burst(e.x, e.y, 10, { color: 0xffffff, speed: 400, size: 3, life: 0.2, kind: 'spark' });
          this.audio.play('parry', { volume: 0.3 });
          break;
        case 'edge':
          this.fx.burst(e.x, e.y, 14, { color: PALETTE.p[e.p].main, speed: 520, size: 4, life: 0.4, grav: 800, drag: 1.5 });
          this.fx.ring(e.x, e.y, 0xffffff, 40, 0.25);
          this.audio.play('hit_body_heavy', { volume: 0.5 });
          this.audio.play('edge_ko', { volume: 0.4, jitter: 0.04 }); // Landfall set only
          if (e.p === 0) this.ui.hurtFlash();
          break;
        case 'edgeBounce':
          this.fx.ring(e.x, e.y, 0xffffff, 60, 0.3);
          this.fx.burst(e.x, e.y, 10, { color: 0xffffff, speed: 600, size: 3, life: 0.25, kind: 'spark' });
          this.audio.play('block', { volume: 0.35, pitch: 1.4 });
          break;
        case 'reload':
          if (e.p === 0) this.audio.play('reload_rack', { volume: 0.12, pitch: 1.6, jitter: 0 });
          break;
        case 'tile': {
          const x = e.c * TILE + TILE / 2;
          const y = e.r * TILE + TILE / 2;
          if (e.k === K.CRATE) {
            // Crate cracked (hp 1) or broke (hp 0): wood chips + dust.
            const n = e.hp === 0 ? 18 : 6;
            this.fx.burst(x, y, n, { color: 0x9a6531, speed: e.hp === 0 ? 420 : 220, size: 4, life: 0.5, grav: 1400, drag: 1 });
            if (e.hp === 0) this.fx.burst(x, y, 8, { color: 0xd8c6a8, speed: 120, size: 8, life: 0.5, kind: 'smoke', drag: 3 });
            this.audio.play(e.hp === 0 ? 'hit_body_heavy' : 'hit_wall', { volume: e.hp === 0 ? 0.35 : 0.25, pitch: 0.8 });
          } else if (e.solid) {
            this.fx.halo(x, y, e.k === K.PHASE_R ? 0xff5050 : 0x60e070, 26, 0.15);
          }
          break;
        }
        case 'spring':
          this.mapView.spring(e.x, e.y);
          this.fx.ring(e.x, e.y, 0xffffff, 30, 0.2);
          this.audio.play('double_jump', { volume: 0.3, pitch: 0.7 });
          this.views[e.p].onJump();
          break;
        case 'hazard':
          this.fx.burst(e.x, e.y, e.blocked ? 8 : 14, { color: e.blocked ? 0xffffff : PALETTE.p[e.p].main, speed: 420, dir: -Math.PI / 2, spread: 1.4, size: 4, life: 0.35, grav: 900, drag: 1.5 });
          this.audio.play(e.blocked ? 'block' : 'hit_body_heavy', { volume: 0.45 });
          if (e.p === 0 && !e.blocked) this.ui.hurtFlash();
          break;
        case 'empty':
          if (e.p === 0) this.audio.play('empty_click', { volume: 0.3 });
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
  }

  private render(): void {
    const off = this.camRig.mapOffsetY;
    this.gMap.y = off;
    this.mapLayer.y = off;
    this.gAmb.y = off;
    this.gDecal.y = off;
    this.g.y = off;
    this.gTop.y = off;

    // Decals (paint that stuck to walls)
    const d = this.gDecal;
    d.clear();
    for (const dc of this.fx.decals) {
      d.fillStyle(dc.color, 0.9);
      d.fillCircle(dc.x, dc.y, dc.r);
    }

    const g = this.g;
    g.clear();

    // Bullets: lit round on dark ROUNDS backdrops (research/08 item 11): white core #fbf6fc, #fbbf21 flame, ~40 px trail.
    const seen = new Set<number>();
    for (const b of this.world.bullets) {
      seen.add(b.id);
      let tr = this.trails.get(b.id);
      if (!tr) { tr = []; this.trails.set(b.id, tr); }
      tr.push({ x: b.x, y: b.y });
      if (tr.length > 8) tr.shift();
      // Walk the trail back from the bullet until 40 px of path, tapering width and alpha.
      let len = 0;
      for (let i = tr.length - 1; i > 0 && len < 40; i--) {
        const seg = Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y);
        const t0 = 1 - len / 40;
        const k = Math.min(1, (40 - len) / (seg || 1));
        len += seg;
        g.lineStyle(1 + GUN.bulletR * 1.4 * t0, 0xfbbf21, 0.85 * t0);
        g.lineBetween(tr[i].x, tr[i].y, tr[i].x + (tr[i - 1].x - tr[i].x) * k, tr[i].y + (tr[i - 1].y - tr[i].y) * k);
      }
      g.fillStyle(0xfbbf21, 1);
      g.fillCircle(b.x, b.y, GUN.bulletR);
      g.fillStyle(0xfbf6fc, 1);
      g.fillCircle(b.x, b.y, GUN.bulletR - 1.8);
    }
    for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);

    const lead = this.rounds[0] === this.rounds[1] ? -1 : this.rounds[0] > this.rounds[1] ? 0 : 1;
    for (const p of this.world.players) this.views[p.id].draw(g, p, this.phaseT, p.id === lead);

    // Particles
    for (const p of this.fx.parts) {
      const t = p.life / p.max;
      if (p.kind === 'ring') {
        g.lineStyle(3 * t + 1, p.color, t);
        g.strokeCircle(p.x, p.y, p.size * (1.4 - t));
      } else if (p.kind === 'spark') {
        g.lineStyle(p.size * t + 0.5, p.color, 1);
        g.lineBetween(p.x, p.y, p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      } else if (p.kind === 'smoke') {
        g.fillStyle(p.color, 0.45 * t);
        g.fillCircle(p.x, p.y, p.size * (2 - t));
      } else if (p.kind === 'halo') {
        g.fillStyle(p.color, 0.5 * t);
        g.fillCircle(p.x, p.y, p.size * (1.3 - 0.6 * t));
      } else {
        g.fillStyle(p.color, 1);
        g.fillCircle(p.x, p.y, p.size * Math.min(1, t * 2));
      }
    }

    // Muzzle flashes on top, at the drawn barrel tip (follows the recoiling hand).
    const top = this.gTop;
    top.clear();
    for (const fl of this.muzzle) {
      const m = this.views[fl.p].muzzle();
      const s = 1 + Math.random() * 0.4;
      top.fillStyle(0xfbbf21, 0.9);
      top.fillTriangle(
        m.x + Math.cos(fl.a) * 20 * s, m.y + Math.sin(fl.a) * 20 * s,
        m.x + Math.cos(fl.a + 1.6) * 6, m.y + Math.sin(fl.a + 1.6) * 6,
        m.x + Math.cos(fl.a - 1.6) * 6, m.y + Math.sin(fl.a - 1.6) * 6,
      );
      top.fillStyle(0xfbf6fc, 1);
      top.fillCircle(m.x, m.y, 6 * s);
    }
    void this.lastInput;
  }
}

function cloneStats(s: Stats): Stats {
  return { ...s };
}