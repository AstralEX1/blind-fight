// Wire protocol between the browser client and the authoritative PvP game server (server/src).
// Transport: one WebSocket per player, JSON text frames. Sim: game/src/sim, unchanged, 60 Hz on both sides.
import type { LeagueRequest, LeagueReply } from '../league/types';
import type { Stats } from '../sim/constants';
import type { PlayerInput, SimEvent } from '../sim/world';
import type { WorldSnap } from './snapshot';
import type { SnapDelta } from './delta';
import type { FightReport } from './report';
import type { KillRecord } from '../sim/killfacts';

/** Server sim rate is the sim's DT (1/60 s). A snapshot goes out every SNAP_EVERY ticks (1 = 60 Hz; deltas keep it ~40 KB/s). */
export const SNAP_EVERY = 1;
/** Client sends its inputs in batches of INPUT_BATCH ticks (1 = every tick, 60 messages/s, ~2 KB/s). */
export const INPUT_BATCH = 1;
/** Seconds of the intro before a fight (map arrives, "FIGHT"); both sides use the same value. */
export const INTRO_S = 1.2;
/** Seconds after the first death before the server closes the fight (kill cam, dim, score circles). */
export const END_S = 1.9;
/** Seconds a draft stays open on the server before a seat that never locked forfeits (the client's own timer is shorter). */
export const DRAFT_S = 90;
/** Seconds the server waits after a draft closes for both clients to finish the reveal and the countdown. */
export const GO_S = 30;
/** Seconds a disconnected seat keeps its place before the opponent wins by forfeit. */
export const RECONNECT_S = 30;

/**
 * Simulation revision. The server refuses create/join/queue/resume from a client with another revision, so an
 * open tab from an older build never receives weapons or state it cannot simulate or draw. Change it whenever the
 * sim, its random pools or the snapshot meaning change.
 */
export const SIM_REV = 'w2-more-weapons';
/** Text shown to a client whose build is older or newer than the server's. */
export const SIM_REV_TEXT = 'Blind Fight was updated. Reload the page to play.';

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
  | LeagueRequest
  | { t: 'queue'; look?: unknown; addr?: string; sim?: string }
  /** Create a lobby. `name` is the fighter's display name, `look` an opaque cosmetic blob (visual only). */
  | { t: 'create'; name: string; look?: unknown; addr?: string; sealed?: true; sim?: string }
  /** Join a lobby by code (from the invite link). */
  | { t: 'join'; code: string; name: string; look?: unknown; addr?: string; sim?: string }
  /** Resume a seat after a dropped connection. */
  | { t: 'resume'; code: string; token: string; sim?: string }
  /** Inputs for ticks s, s+1, ... (client tick numbers, see `Hello.k0`). */
  | { t: 'in'; n: number; s: number; i: WireInput[] }
  /** Echo the current pairing. A nonzero choice requires the same rival.
   * Sealed invites require separate SDK consent and never accept a league choice. */
  | { t: 'ready'; choice?: number; pairing?: number; sealedAddr?: string; duelProof?: string }
  /** Both SDKs independently obtained the same public D5 deal for this bound match. */
  | { t: 'dealt'; id: string; seed: number }
  /**
   * Draft of `round`: the seat locked in. `slot` only for the public drafts (Upgrade: slot or null = skip; Curse: the
   * ban). A secret draft sends NO value: the pick goes to the ledger only (on chain: the encrypted lockPick tx).
   */
  | { t: 'lock'; round: number; slot?: number | null }
  /** The seat finished the draft reveal and countdown. Curse round: the public Curse roll the ledger returned. */
  | { t: 'go'; round: number; curse?: [string, string] }
  /** Commitment keccak256(matchKey|kind|slot|salt) of a secret pick: the room stores it, never a slot or a card. */
  | { t: 'commit'; kind: 'vulnerability' | 'mission' | 'vulnerability2' | 'mission2' | 'intrigue'; c: string }
  /** After round 6 only: this seat's secret slots and salt, relayed to the other seat once both sent theirs. */
  | { t: 'reveal'; picks: Partial<Record<'vulnerability' | 'mission' | 'vulnerability2' | 'mission2' | 'intrigue', number>>; salt: string }
  /** Optional outfit selected from the previous match's chest rewards. */
  | { t: 'rematch'; look?: unknown }
  /** Signature of the ROUND report of round `n` (EIP-712 FightReport by the seat's burner key). */
  | { t: 'sign'; n: number; sig: string; hash: string }
  | { t: 'ping'; c: number }
  /** Seat 0 binds the on-chain match id (decimal uint256 from A1's MatchCreated event) to this lobby. */
  | { t: 'bind'; id: string }
  | { t: 'leave' };

// ---------- server -> client ----------
export interface SeatInfo { name: string; look?: unknown; addr?: string; league?: { cups: number; clan: string | null; unranked?: 'limit' | 'friendly'; confirmed?: number }; online: boolean; ready?: boolean; choice?: number }
export type DraftCat = 'vulnerability' | 'mission' | 'upgrade' | 'curse' | 'intrigue';

export type ServerMsg =
  | LeagueReply
  /** An optional D5 seat challenge belongs only to this recipient. Never put it or its proof in SeatInfo. */
  | { t: 'lobby'; code: string; seat: 0 | 1; token: string; pairing?: number; seats: [SeatInfo | null, SeatInfo | null]; state: LobbyState; sealed?: string; duelChallenge?: string }
  | { t: 'err'; code: 'no-lobby' | 'full' | 'bad-token' | 'bad-msg'; text: string }
  /** A new match: `key` names it on the ledger, `seed` deals the public pools and the world/map track (both clients and the server agree). */
  | { t: 'match'; key: string; seed: number; matchN: number }
  /** The draft of `round` opens. `deadlineS` = seconds left on the server (resume). */
  | { t: 'draft'; round: number; category: DraftCat; shown: string[]; deadlineS: number }
  /** Who has locked in the current draft (never what). */
  | { t: 'locked'; round: number; seats: [boolean, boolean] }
  /** Both locked. `picks`: the public slots (Upgrade, Curse) per seat; null for a secret draft. */
  | { t: 'drafted'; round: number; picks: [number | null, number | null] | null }
  /** A battle starts. The client builds the world with makeBattleWorld(mapOf(world, map), stats, seed, n). */
  | { t: 'fight'; n: number; round: number; worldId: string; map: string; seed: number; stats: [Stats, Stats]; cards: [string[], string[]]; score: Score; introS: number; newWorld: boolean; worldN: number; /** resume only: ticks already played */ at?: number }
  /** Snapshot: tick k of fight n. `a` = last input seq of YOU consumed; `ri` = inputs of the OTHER seat applied since the last snapshot (oldest first); `mi` = YOUR applied inputs (for the report replay); `w` = full state or `d` = delta against the previous snapshot. */
  | { t: 's'; n: number; k: number; a: number; ri: WireInput[]; mi: WireInput[]; w?: WorldSnap; d?: SnapDelta; ev?: SimEvent[] }
  /** The battle is decided (first death or the timeout). `points` per seat, `records` the public kill records. */
  /** `log`: the applied inputs of both seats for every tick of the battle (the replay check's input). */
  | { t: 'end'; n: number; round: number; winner: 0 | 1; points: [number, number]; timeout: boolean; records: KillRecord[]; k: number; score: Score; report: FightReport; log?: [WireInput[], WireInput[]] }
  /** A round closed: its signed-report candidate (round, winner, kill words) and the battles it covers. */
  | { t: 'round'; round: number; winner: 0 | 1; wins: [number, number]; battles: number[]; report: FightReport }
  /** All six rounds are played. No winner here: the ledger settles the match. */
  | { t: 'done'; wins: [number, number] }
  /** The match ended without settlement: a seat left or ran out of reconnect time. */
  | { t: 'over'; winner: 0 | 1; score: Score; reason: 'forfeit' }
  /** Settlement exchange: the OTHER seat's reveal and the commitments it sent during the match. */
  | { t: 'reveal'; picks: Partial<Record<'vulnerability' | 'mission' | 'vulnerability2' | 'mission2' | 'intrigue', number>>; salt: string; commits: Partial<Record<'vulnerability' | 'mission' | 'vulnerability2' | 'mission2' | 'intrigue', string>> }
  | { t: 'signed'; n: number; sigs: [string | null, string | null] }
  | { t: 'peer'; seat: 0 | 1; online: boolean; graceS: number }
  | { t: 'pong'; c: number; srv: number }
  | { t: 'rematch'; seats: [boolean, boolean] }
  /** The lobby is bound to on-chain match `id`: (re)sign every verified report with it. */
  | { t: 'bound'; id: string };

export type LobbyState = 'waiting' | 'playing' | 'over';
export interface Score { rounds: [number, number]; battle: [number, number] }
