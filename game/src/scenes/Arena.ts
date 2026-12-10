import Phaser from 'phaser';
import { Audio, preloadSfx } from '../render/audio';
import { FighterView } from '../render/fighter';
import { Fx, Shake } from '../render/fx';
import { Ragdoll } from '../render/ragdoll';
import { BOT_PRESETS, Bot } from '../sim/bot';
import { Card, drawCards } from '../sim/cards';
import { COLS, DT, GUN, ROWS, Stats, TILE, WORLD_H, WORLD_W, baseStats } from '../sim/constants';
import { MapData, tileSolid } from '../sim/map';
import { ROUNDS_MAPS, RoundsMapEntry } from '../sim/maps-rounds';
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
    { main: 0xff8b2c, dark: 0x5c2a06, name: 'ORANGE', css: '#ff8b2c' },
    { main: 0x33a8ff, dark: 0x0b3557, name: 'BLUE', css: '#33a8ff' },
  ],
};

type Phase = 'intro' | 'fight' | 'dying' | 'pick' | 'over';

export class Arena extends Phaser.Scene {
  private world!: World;
  private map!: MapData;
  private arena: RoundsMapEntry = ROUNDS_MAPS[0];
  private stats: [Stats, Stats] = [baseStats(), baseStats()];
  private picked: [Card[], Card[]] = [[], []];
  private views!: [FighterView, FighterView];
  private ragdolls: Ragdoll[] = [];
  private fx!: Fx;
  private shake = new Shake();
  private audio!: Audio;
  private input2!: LocalInput;
  private bot!: Bot;
  private ui!: Ui;

  private gBg!: Phaser.GameObjects.Graphics;
  private gMap!: Phaser.GameObjects.Graphics;
  private gDecal!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private gTop!: Phaser.GameObjects.Graphics;

  private acc = 0;
  private timeScale = 1;
  private hitStop = 0;
  private slowT = 0;
  private phase: Phase = 'intro';
  private phaseT = 0;
  private battle = [0, 0];
  private rounds = [0, 0];
  private trails = new Map<number, { x: number; y: number }[]>();
  private muzzle: { x: number; y: number; a: number; t: number; c: number }[] = [];
  private mapOffset = 0;
  private lastInput: PlayerInput = IDLE_INPUT;
  private battleN = 0;
  private zoomT = 0;
  private zoomFocus = { x: WORLD_W / 2, y: WORLD_H / 2 };

  constructor() {
    super('arena');
  }

  create(): void {
    // Audio loads in the background; the game never waits for it.
    preloadSfx(this);
    this.load.start();
    this.audio = new Audio(this);
    this.input2 = new LocalInput(this);
    this.fx = new Fx(() => this.map);
    this.gBg = this.add.graphics();
    this.gDecal = this.add.graphics();
    this.gMap = this.add.graphics();
    this.g = this.add.graphics();
    this.gTop = this.add.graphics();
    this.ui = new Ui({
      onStart: () => this.startMatch(),
      onPick: (card) => this.onPlayerPick(card),
      onRematch: () => this.startMatch(),
      sound: (n) => this.audio.play(n, { volume: 0.35 }),
    });
    this.arena = ROUNDS_MAPS[0];
    this.map = this.arena.map;
    this.drawBg();
    this.world = makeWorld(this.map, this.stats);
    this.views = [
      new FighterView(PALETTE.p[0].main, PALETTE.p[0].dark, this.world.players[0].x, this.world.players[0].y),
      new FighterView(PALETTE.p[1].main, PALETTE.p[1].dark, this.world.players[1].x, this.world.players[1].y),
    ];
    this.drawMap();
    this.phase = 'over';
    this.ui.showStart();
  }

  // ---------- match flow ----------

  private startMatch(): void {
    this.stats = [baseStats(), baseStats()];
    this.picked = [[], []];
    this.battle = [0, 0];
    this.rounds = [0, 0];
    this.battleN = 0;
    this.ui.setScore(this.rounds, this.battle, RULES);
    // Both players pick a starting card before the first fight; the bot picks at random.
    this.phase = 'pick';
    this.ui.showPick(drawCards(), PALETTE.p[0].css, 'PICK YOUR STARTING CARD');
  }

  // Every fight uses a new random arena (ROUNDS rule); each arena carries its own colour theme.
  private randomMap(): MapData {
    let e = ROUNDS_MAPS[0];
    if (ROUNDS_MAPS.length > 1) {
      do e = ROUNDS_MAPS[Math.floor(Math.random() * ROUNDS_MAPS.length)]; while (e.map === this.map);
    }
    this.arena = e;
    this.drawBg();
    return e.map;
  }

  private botPick(): void {
    const options = drawCards();
    const card = options[Math.floor(Math.random() * options.length)];
    card.apply(this.stats[1]);
    this.picked[1].push(card);
  }

  private startBattle(): void {
    this.battleN++;
    this.map = this.randomMap();
    this.world = makeWorld(this.map, [cloneStats(this.stats[0]), cloneStats(this.stats[1])]);
    this.bot = new Bot(1, 1000 + this.battleN, BOT_PRESETS[this.ui.difficulty()]);
    this.ragdolls = [];
    this.fx.clear();
    this.trails.clear();
    this.views[0].reset(this.world.players[0].x, this.world.players[0].y);
    this.views[1].reset(this.world.players[1].x, this.world.players[1].y);
    this.drawMap();
    this.phase = 'intro';
    this.phaseT = 0;
    this.mapOffset = WORLD_W; // ROUNDS-style map slide-in
    this.timeScale = 1;
    this.zoomT = 0;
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
      // The round loser picks a card (ROUNDS rule).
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
    this.audio.play('card_pick', { volume: 0.5 });
    this.ui.hidePick();
    if (this.battleN === 0) {
      // Starting pick: now the bot picks, then the first fight begins.
      this.botPick();
    }
    this.startBattle();
  }

  // ---------- loop ----------

  update(_t: number, deltaMs: number): void {
    const realDt = Math.min(0.05, deltaMs / 1000);
    this.phaseT += realDt;

    // Slow motion recovers over time.
    if (this.slowT > 0) {
      this.slowT -= realDt;
      this.timeScale = this.slowT > 0.2 ? 0.25 : 0.25 + (1 - 0.25) * (1 - this.slowT / 0.2);
      if (this.slowT <= 0) this.timeScale = 1;
    }

    if (this.phase === 'intro') {
      this.mapOffset = WORLD_W * Math.pow(Math.max(0, 1 - this.phaseT / 0.45), 3);
      if (this.phaseT > 0.55) {
        this.mapOffset = 0;
        this.phase = 'fight';
        this.phaseT = 0;
        this.audio.play('countdown_go', { volume: 0.35, jitter: 0 });
      }
    }

    const p0 = this.world.players[0];
    const inp = this.phase === 'fight' || this.phase === 'dying' ? this.input2.read(p0.x, p0.y) : IDLE_INPUT;
    this.lastInput = inp;

    if (this.hitStop > 0) {
      this.hitStop -= realDt;
    } else if (this.phase === 'fight' || this.phase === 'dying') {
      this.acc += realDt * this.timeScale;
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

    const simDt = this.hitStop > 0 ? 0 : realDt * this.timeScale;
    this.fx.update(simDt);
    for (const r of this.ragdolls) r.update(this.map, simDt);
    this.views[0].update(this.world.players[0], this.map, simDt);
    this.views[1].update(this.world.players[1], this.map, simDt);
    for (const m of this.muzzle) m.t -= realDt;
    this.muzzle = this.muzzle.filter((m) => m.t > 0);
    this.shake.update(realDt);

    if (this.phase === 'dying' && this.phaseT > 1.25) {
      this.endBattle(winnerOf(this.world));
    }

    this.updateCamera(realDt);
    this.render();
  }

  private updateCamera(dt: number): void {
    const cam = this.cameras.main;
    if (this.phase === 'dying') this.zoomT = Math.min(1, this.zoomT + dt / 0.25);
    else this.zoomT = Math.max(0, this.zoomT - dt / 0.3);
    const e = this.zoomT * this.zoomT * (3 - 2 * this.zoomT);
    const zoom = 1 + 0.25 * e;
    cam.setZoom(zoom);
    const fx = WORLD_W / 2 + (this.zoomFocus.x - WORLD_W / 2) * e;
    const fy = WORLD_H / 2 + (this.zoomFocus.y - WORLD_H / 2) * e;
    cam.centerOn(fx + this.shake.x, fy + this.shake.y);
    cam.setRotation(this.shake.rot);
  }

  // ---------- events → juice ----------

  private handleEvents(events: SimEvent[]): void {
    for (const e of events) {
      switch (e.t) {
        case 'shot': {
          const c = PALETTE.p[e.p].main;
          this.views[e.p].onShot();
          this.muzzle.push({ x: e.x, y: e.y, a: e.a, t: 0.05, c });
          this.fx.burst(e.x, e.y, 4, { color: 0xffffff, speed: 260, dir: e.a, spread: 0.7, size: 3, life: 0.12, drag: 10 });
          this.fx.add({ x: e.x, y: e.y, vx: Math.cos(e.a) * 40, vy: -30, size: 7, life: 0.35, color: 0xb9bccc, kind: 'smoke', drag: 3 });
          this.audio.play('shot_light', { volume: 0.32 });
          if (e.p === 0) this.shake.add(0.1);
          break;
        }
        case 'bounce':
          this.fx.burst(e.x, e.y, 5, { color: PALETTE.p[e.owner].main, speed: 300, dir: Math.atan2(e.ny, e.nx), spread: 1.6, size: 2.5, life: 0.18, kind: 'spark' });
          this.audio.play('ricochet', { volume: 0.22, pitch: 1.2 });
          break;
        case 'impact':
          this.fx.burst(e.x, e.y, 8, { color: 0xffffff, speed: 380, dir: Math.atan2(e.ny, e.nx), spread: 2, size: 2.5, life: 0.2, kind: 'spark' });
          this.fx.ring(e.x, e.y, PALETTE.p[e.owner].main, 18, 0.18);
          this.audio.play('hit_wall', { volume: 0.25 });
          this.shake.add(0.03);
          break;
        case 'hit': {
          const victim = PALETTE.p[e.p];
          this.views[e.p].onHit();
          this.hitStop = Math.max(this.hitStop, 0.05);
          const a = Math.atan2(e.vy, e.vx);
          this.fx.burst(e.x, e.y, 16, { color: victim.main, speed: 520, dir: a, spread: 1.4, size: 5, life: 0.5, grav: 1200, drag: 1.5, paint: true });
          this.fx.burst(e.x, e.y, 6, { color: 0xffffff, speed: 420, dir: a, spread: 1, size: 3, life: 0.15, kind: 'spark' });
          this.fx.ring(e.x, e.y, 0xffffff, 26, 0.2);
          this.audio.play('hit_body', { volume: 0.5 });
          this.shake.add(e.p === 0 ? 0.35 : 0.22);
          if (e.p === 0) this.ui.hurtFlash();
          if (e.p === 0 && navigator.vibrate) navigator.vibrate(30);
          break;
        }
        case 'death': {
          const v = PALETTE.p[e.p];
          const pl = this.world.players[e.p];
          this.ragdolls.push(new Ragdoll(v.main, v.dark, pl.x, pl.y, e.vx * 0.9, e.vy * 0.9));
          this.fx.burst(pl.x, pl.y, 40, { color: v.main, speed: 900, size: 6, life: 0.8, grav: 1200, drag: 1, paint: true });
          this.fx.burst(pl.x, pl.y, 14, { color: 0xffffff, speed: 700, size: 3, life: 0.25, kind: 'spark' });
          this.fx.ring(pl.x, pl.y, 0xffffff, 60, 0.3);
          this.hitStop = 0.12;
          this.slowT = 0.9;
          this.shake.add(0.7);
          this.audio.play('death', { volume: 0.6 });
          this.audio.play('hit_body_heavy', { volume: 0.6 });
          this.zoomFocus = { x: pl.x, y: pl.y };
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
          this.shake.add(0.12);
          break;
        case 'edge':
          this.fx.burst(e.x, e.y, 14, { color: PALETTE.p[e.p].main, speed: 520, size: 4, life: 0.4, grav: 800, drag: 1.5 });
          this.fx.ring(e.x, e.y, 0xffffff, 40, 0.25);
          this.audio.play('hit_body_heavy', { volume: 0.5 });
          this.shake.add(0.4);
          if (e.p === 0) this.ui.hurtFlash();
          break;
        case 'edgeBounce':
          this.fx.ring(e.x, e.y, 0xffffff, 60, 0.3);
          this.fx.burst(e.x, e.y, 10, { color: 0xffffff, speed: 600, size: 3, life: 0.25, kind: 'spark' });
          this.audio.play('block', { volume: 0.35, pitch: 1.4 });
          this.shake.add(0.2);
          break;
        case 'reload':
          if (e.p === 0) this.audio.play('reload_rack', { volume: 0.12, pitch: 1.6, jitter: 0 });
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
    g.fillStyle(this.arena.bg, 1);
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
    const solid = (c: number, r: number) => tileSolid(this.map, c, r);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!this.map.solid[r * COLS + c]) continue;
        const x = c * TILE;
        const y = r * TILE;
        g.fillStyle(this.arena.ground, 1);
        g.fillRect(x - 0.5, y - 0.5, TILE + 1, TILE + 1);
        // Top surface line (moss, snow, planks on Stick Fight levels); ROUNDS maps have accent === ground.
        if (!solid(c, r - 1) && r > 0 && this.arena.accent !== this.arena.ground) {
          g.fillStyle(this.arena.accent, 1);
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
    const off = this.mapOffset;
    this.gMap.x = off;
    this.gDecal.x = off;
    this.g.x = off;
    this.gTop.x = off;

    // Decals (paint that stuck to walls)
    const d = this.gDecal;
    d.clear();
    for (const dc of this.fx.decals) {
      d.fillStyle(dc.color, 0.9);
      d.fillCircle(dc.x, dc.y, dc.r);
    }

    const g = this.g;
    g.clear();

    // Bullets with trails
    const seen = new Set<number>();
    for (const b of this.world.bullets) {
      seen.add(b.id);
      let tr = this.trails.get(b.id);
      if (!tr) { tr = []; this.trails.set(b.id, tr); }
      tr.push({ x: b.x, y: b.y });
      if (tr.length > 9) tr.shift();
      const c = PALETTE.p[b.owner].main;
      for (let i = 1; i < tr.length; i++) {
        const t = i / tr.length;
        g.lineStyle(1 + GUN.bulletR * 1.6 * t, c, 0.75 * t);
        g.lineBetween(tr[i - 1].x, tr[i - 1].y, tr[i].x, tr[i].y);
      }
      g.fillStyle(c, 1);
      g.fillCircle(b.x, b.y, GUN.bulletR + 1.5);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(b.x, b.y, GUN.bulletR - 1);
    }
    for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);

    for (const r of this.ragdolls) r.draw(g);
    for (const p of this.world.players) if (p.alive) this.views[p.id].draw(g, p, this.phaseT);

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
      } else {
        g.fillStyle(p.color, 1);
        g.fillCircle(p.x, p.y, p.size * Math.min(1, t * 2));
      }
    }

    // Muzzle flashes on top
    const top = this.gTop;
    top.clear();
    for (const m of this.muzzle) {
      const s = 1 + Math.random() * 0.4;
      top.fillStyle(0xffffff, 1);
      top.fillCircle(m.x, m.y, 9 * s);
      top.fillStyle(m.c, 0.8);
      top.fillTriangle(
        m.x + Math.cos(m.a) * 26 * s, m.y + Math.sin(m.a) * 26 * s,
        m.x + Math.cos(m.a + 1.6) * 8, m.y + Math.sin(m.a + 1.6) * 8,
        m.x + Math.cos(m.a - 1.6) * 8, m.y + Math.sin(m.a - 1.6) * 8,
      );
    }
    void this.lastInput;
  }
}

function cloneStats(s: Stats): Stats {
  return { ...s };
}
