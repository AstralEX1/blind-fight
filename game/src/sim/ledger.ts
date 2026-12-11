// The secret side of a match. Everything the arch section 3 marks as secret (Vulnerability, Mission, Intrigue, the rolls,
// the per-kill matches, the score) lives behind this interface. Methods are shaped like chain calls: async, one call per
// transaction, `seat` is the caller (msg.sender on chain). The match layer talks only to this interface, so a chain-backed
// ledger (FHEVM contract) can replace LocalLedger without touching it.
import type { Pools } from './pools';

export type Seat = 0 | 1;
/** Draft categories that go through the ledger. Upgrade is public and off chain (the match layer handles it). */
export type LedgerKind = 'vulnerability' | 'mission' | 'curse' | 'intrigue';

/** What a draft round reveals to everybody. Secret results are never in here. */
export interface DraftReveal {
  kind: LedgerKind;
  /** Mission or Intrigue: both seats locked the same slot. The burned card is public and held by nobody. */
  burned?: { slot: number; card: string };
  /** Curse only: the rolled card of each seat (public by the design: the Curse changes physics off chain). */
  curse?: [string, string];
}

/** The caller's own secret cards (owner-only read). A missing key = not dealt yet or burned. */
export interface SeatSecrets {
  vulnerability?: string;
  mission?: string;
  intrigue?: string;
}

/** One private answer for one kill of a fight (arch section 6). Only the addressed seat can read it. */
export interface FightHint {
  /** Index of the kill record inside the fight report. */
  kill: number;
  role: 'killer' | 'victim';
  /** killer: the kill matched the victim's Vulnerability (● / ○). */
  vulnHit?: boolean;
  /** killer: the kill matched the killer's own Mission (Mission +1). */
  missionPlus?: boolean;
  /** victim: the kill matched the victim's own Vulnerability ("your Vulnerability was hit"). */
  vulnWasHit?: boolean;
}

/** Public inputs of settlement. */
export interface SettleInput {
  /** Rounds won by each seat. */
  wins: [number, number];
  /** Winner of round 6 (the last tie-break). */
  lastRoundWinner: Seat;
}

export interface SettleOutcome {
  /** The only value decrypted on chain. */
  winner: Seat;
  /** LocalLedger only: the plaintext score lines. A chain ledger leaves this out. */
  debug?: SettleLines;
}

export interface SettleLines {
  total: [number, number];
  roundPts: [number, number];
  vuln: [number, number];
  mission: [number, number];
  bonus: [number, number];
  hitsOn: [number, number];
  missionKills: [number, number];
}

export interface SecretLedger {
  /** Setup transaction: all card deals of the match (rolls, reserves, jackpots, bot values). `pools` are the public pools. */
  deal(pools: Pools): Promise<void>;
  /** Human or script: lock a secret pick (Mission, Intrigue) or ban (Vulnerability, Curse) as a slot of the shown pool. */
  lock(seat: Seat, kind: LedgerKind, slot: number): Promise<void>;
  /** Bot seat: the contract fills the choice from its published policy over a dealt randEuint8(4). */
  lockBot(seat: Seat, kind: LedgerKind): Promise<void>;
  /** Close the draft of `kind` once both seats locked. Returns only public information. */
  resolve(kind: LedgerKind, round: number): Promise<DraftReveal>;
  /** Owner-only read of the caller's secret cards. */
  secretsOf(seat: Seat): Promise<SeatSecrets>;
  /** One report per fight: the packed uint16 kill records (mask | killerSeat << 15), in order. */
  reportFight(round: number, records: number[]): Promise<void>;
  /** Owner-only read of the hints of one reported fight. */
  hintsOf(seat: Seat, round: number): Promise<FightHint[]>;
  /** The settlement pass. Only the winner enum comes back. */
  settle(input: SettleInput): Promise<SettleOutcome>;
}
