// Wire protocol between the browser client and the authoritative PvP game server (server/src).
// Transport: one WebSocket per player, JSON text frames. Sim: game/src/sim, unchanged, 60 Hz on both sides.
import type { Stats } from '../sim/constants';
import type { PlayerInput, SimEvent } from '../sim/world';
import type { WorldSnap } from './snapshot';
import type { SnapDelta } from './delta';
import type { FightReport } from './report';

/** Server sim rate is the sim's DT (1/60 s). A snapshot goes out every SNAP_EVERY ticks (1 = 60 Hz; deltas keep it ~40 KB/s). */
export const SNAP_EVERY = 1;
/** Client sends its inputs in batches of INPUT_BATCH ticks (1 = every tick, 60 messages/s, ~2 KB/s). */
export const INPUT_BATCH = 1;
/** Seconds of the intro before a fight (map arrives, "FIGHT"); both sides use the same value. */
export const INTRO_S = 1.2;
/** Seconds after the first death before the server closes the fight (kill cam, dim, score circles). */
export const END_S = 1.6;
/** Seconds a round loser has to pick a card before the server picks for them. */
export const PICK_S = 20;
/** Seconds a disconnected seat keeps its place before the opponent wins by forfeit. */
export const RECONNECT_S = 20;

/** [mx*100, flags, aim*1000]. flags: 1 jumpHeld, 2 jumpPressed, 4 fire, 8 block, 16 crouch. Integers only. */
export type WireInput = [number, number, number];

export function quantize(i: PlayerInput): PlayerInput {
  return unpackInput(packInput(i));
}
export function packInput(i: PlayerInput): WireInput {
  const f = (i.jumpHeld ? 1 : 0) | (i.jumpPressed ? 2 : 0) | (i.fire ? 4 : 0) | (i.block ? 8 : 0) | (i.crouch ? 16 : 0);
  // aim is clamped to ±3141 (not ±3142): pack(unpack(w)) must equal w, or the server's applied log and its step
  // disagree and the report replay fails (an aim near ±π rounded to 3142 > π and re-wrapped to -3141).
  return [Math.round(Math.max(-1, Math.min(1, i.mx)) * 100), f, Math.max(-AIM_MAX, Math.min(AIM_MAX, Math.round(wrapAngle(i.aim) * 1000)))];
}
export function unpackInput(w: WireInput): PlayerInput {
  const f = w[1] | 0;
  return { mx: Math.max(-100, Math.min(100, w[0] | 0)) / 100, jumpHeld: !!(f & 1), jumpPressed: !!(f & 2), fire: !!(f & 4), block: !!(f & 8), crouch: !!(f & 16), aim: Math.max(-AIM_MAX, Math.min(AIM_MAX, w[2] | 0)) / 1000 };
}
const AIM_MAX = 3141;
/** True when `w` is a well-formed wire input (three safe integers). The server drops anything else. */
export function isWireInput(w: unknown): w is WireInput {
  return Array.isArray(w) && w.length === 3 && w.every((x) => Number.isInteger(x) && Math.abs(x) <= 1e6);
}
function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// ---------- client -> server ----------
export type ClientMsg =
  /** Create a lobby. `name` is the fighter's display name, `look` an opaque cosmetic blob (visual only). */
  | { t: 'create'; name: string; look?: unknown; addr?: string }
  /** Join a lobby by code (from the invite link). */
  | { t: 'join'; code: string; name: string; look?: unknown; addr?: string }
  /** Resume a seat after a dropped connection. */
  | { t: 'resume'; code: string; token: string }
  /** Inputs for ticks s, s+1, ... (client tick numbers, see `Hello.k0`). */
  | { t: 'in'; n: number; s: number; i: WireInput[] }
  | { t: 'pick'; card: string }
  | { t: 'rematch' }
  /** Signature of the fight report of fight `n` (EIP-712 over FightReport by the seat's burner key). */
  | { t: 'sign'; n: number; sig: string; hash: string }
  | { t: 'ping'; c: number }
  /** Seat 0 binds the on-chain match id (decimal uint256 from A1's MatchCreated event) to this lobby. */
  | { t: 'bind'; id: string }
  | { t: 'leave' };

// ---------- server -> client ----------
export interface SeatInfo { name: string; look?: unknown; addr?: string; online: boolean }

export type ServerMsg =
  | { t: 'lobby'; code: string; seat: 0 | 1; token: string; seats: [SeatInfo | null, SeatInfo | null]; state: LobbyState }
  | { t: 'err'; code: 'no-lobby' | 'full' | 'bad-token' | 'bad-msg'; text: string }
  /** A fight starts. The client builds the world with makeWorld(mapOf(world, map), stats, seed) and predicts from tick 0. */
  | { t: 'fight'; n: number; worldId: string; map: string; seed: number; stats: [Stats, Stats]; cards: [string[], string[]]; score: Score; introS: number; newWorld: boolean; worldN: number; /** resume only: ticks already played */ at?: number }
  /** Snapshot: tick k of fight n. `a` = last input seq of YOU consumed; `ri` = inputs of the OTHER seat applied since the last snapshot (oldest first); `mi` = YOUR applied inputs (for the report replay); `w` = full state or `d` = delta against the previous snapshot. */
  | { t: 's'; n: number; k: number; a: number; ri: WireInput[]; mi: WireInput[]; w?: WorldSnap; d?: SnapDelta; ev?: SimEvent[] }
  /** The fight is decided (first death). The client plays the kill cam locally; the next `fight` or `pick` follows. */
  /** `log`: the applied inputs of both seats for every tick of the fight (the replay check's input). */
  | { t: 'end'; n: number; winner: 0 | 1; k: number; score: Score; report: FightReport; log?: [WireInput[], WireInput[]] }
  | { t: 'pick'; seat: 0 | 1; options: string[]; deadlineS: number }
  | { t: 'picked'; seat: 0 | 1; card: string }
  | { t: 'over'; winner: 0 | 1; score: Score; reason: 'won' | 'forfeit' }
  | { t: 'signed'; n: number; sigs: [string | null, string | null] }
  | { t: 'peer'; seat: 0 | 1; online: boolean; graceS: number }
  | { t: 'pong'; c: number; srv: number }
  | { t: 'rematch'; seats: [boolean, boolean] }
  /** The lobby is bound to on-chain match `id`: (re)sign every verified report with it. */
  | { t: 'bound'; id: string };

export type LobbyState = 'waiting' | 'playing' | 'over';
export interface Score { rounds: [number, number]; battle: [number, number] }
