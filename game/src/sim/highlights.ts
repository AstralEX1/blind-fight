// Local round highlights. Snapshot once a second and keep the exact fixed-step inputs in between.
// A completed round keeps a single starting snapshot. Nothing from a replay goes back into the match.
import { applyWorld, crateStartOf, encodeWorld, type WorldSnap } from '../net/snapshot';
import { DT, type Stats } from './constants';
import { makeBattleWorld } from './fight-runner';
import type { MapData } from './map';
import { ROUNDS } from './match';
import { step, type PlayerInput, type SimEvent, type World } from './world';

const SECOND = Math.round(1 / DT);
const SECONDS = 5;
type Seat = 0 | 1;

interface Battle {
  map: MapData;
  stats: [Stats, Stats];
  seed: number;
  battleNumber: number;
  crates: Uint8Array;
}

interface Frame {
  input: [PlayerInput, PlayerInput];
  assist: 0 | undefined;
  timeout: Seat | undefined;
}

interface Segment {
  snap: WorldSnap;
  kills: World['kills'];
  frames: Frame[];
}

interface Clip extends Segment {
  battle: Battle;
  winner: Seat;
}

export interface Highlight {
  readonly round: number;
  readonly winner: Seat;
  readonly world: World;
  readonly map: MapData;
  readonly done: boolean;
  readonly progress: number;
  advance(): SimEvent[];
}

export class Highlights {
  private recording?: { battle: Battle; segments: Segment[] };
  private clips = new Map<number, Clip>();

  begin(map: MapData, stats: [Stats, Stats], seed: number, battleNumber: number, world: World): void {
    const battle = { map: structuredClone(map), stats: structuredClone(stats), seed, battleNumber, crates: crateStartOf(world) };
    this.recording = { battle, segments: [] };
  }

  beforeStep(world: World, input: [PlayerInput, PlayerInput], assist: 0 | undefined): void {
    if (!this.recording) return;
    const { battle, segments } = this.recording;
    let segment = segments.at(-1);
    if (!segment || segment.frames.length === SECOND) {
      // encodeWorld shares mutable arrays with the sim until copied. WorldSnap omits the kill log.
      const snap = structuredClone(encodeWorld(world, battle.map, battle.crates, true));
      segment = { snap, kills: structuredClone(world.kills), frames: [] };
      if (segments.length === SECONDS) segments.shift();
      segments.push(segment);
    }
    // The arena itself declares a timeout between steps. A simulated KO has an earlier deadAt.
    const [a, b] = world.players;
    const timeout = !a.alive && a.deadAt === world.time ? 0 : !b.alive && b.deadAt === world.time ? 1 : undefined;
    segment.frames.push({ input: [{ ...input[0] }, { ...input[1] }], assist, timeout });
  }

  finish(round: number, winner: Seat): void {
    const recording = this.recording;
    this.recording = undefined;
    if (!recording?.segments.length || !Number.isInteger(round) || round < 1 || round > ROUNDS) return;
    const { battle, segments } = recording;
    const { snap, kills } = segments[0];
    this.clips.set(round, { battle, winner, snap, kills, frames: segments.flatMap(segment => segment.frames) });
  }

  clear(): void {
    this.recording = undefined;
    this.clips.clear();
  }

  open(round: number): Highlight | null {
    const clip = this.clips.get(round);
    if (!clip) return null;
    const { battle, frames, winner } = clip;
    const map = structuredClone(battle.map);
    const world = makeBattleWorld(map, structuredClone(battle.stats), battle.seed, battle.battleNumber);
    applyWorld(world, structuredClone(clip.snap), map, battle.crates);
    world.kills = structuredClone(clip.kills);
    let cursor = 0;
    return {
      world, map, round, winner,
      get done() { return cursor === frames.length; },
      get progress() { return cursor / frames.length; },
      advance() {
        if (cursor === frames.length) return [];
        const { input, assist, timeout } = frames[cursor++];
        if (timeout !== undefined) {
          const loser = world.players[timeout];
          loser.hp = 0;
          loser.alive = false;
          loser.deadAt = world.time;
        }
        return step(world, input, { aimAssistPlayer: assist });
      },
    };
  }
}
