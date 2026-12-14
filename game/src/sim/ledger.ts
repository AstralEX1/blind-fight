// The secret side of a match. Everything the arch section 3 marks as secret (Vulnerability, Mission, Intrigue, the rolls,
// the per-kill matches, the score) lives behind this interface. Methods are shaped like chain calls: async, one call per
// transaction, `seat` is the caller (msg.sender on chain). The match layer talks only to this interface, so a chain-backed
// ledger (FHEVM contract) can replace LocalLedger without touching it.
import type { Pools } from './pools';

export type Seat = 0 | 1;
/** Draft categories that go through the ledger. Upgrade is public and off chain (the match layer handles it). */
export type LedgerKind = 'vulnerability' | 'mission' | 'intrigue';

/** What a draft round reveals to everybody. Secret results are never in here. */
export interface DraftReveal {
  kind: LedgerKind | 'curse';
  /** The public debuff received by each seat, selected by the other player. */
  curse?: [string, string];
}

/** The caller's own secret cards (owner-only read). A missing key = not dealt yet. */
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
  /** Local standard rows include uncharged hits above. D5 already reports paid hits. */
  paidHitsOn?: [number, number];
  missionKills: [number, number];
  /** Only for the local practice recap, after insurance and mission limits. */
  counted?: { missions: [number, number]; losses: [number, number] };
}

/** On-chain score rows reveal points but not the uncapped mission kill counts. */
export type ResultLines = Omit<SettleLines, 'missionKills'> & Partial<Pick<SettleLines, 'missionKills'>>;

export interface SecretLedger {
  /** Setup transaction: all card deals of the match (offers, jackpots, bot values). `pools` are the public pools. */
  /** A chain ledger returns the pools the chain dealt from its on-chain seeds; the match then shows those, not `pools`. */
  deal(pools: Pools): Promise<Pools | void>;
  /** Chain only (FAST-START): null when the public hands are in the dealt pools; else settles when they are. */
  publicPending?(): Promise<void> | null;
  /** Human or script: lock the chosen private slot. */
  lock(seat: Seat, kind: LedgerKind, slot: number, round?: number): Promise<void>;
  /** Bot seat: the contract fills the choice from its published policy over a dealt randEuint8(4). */
  lockBot(seat: Seat, kind: LedgerKind): Promise<void>;
  /** Close the draft of `kind` once both seats locked. Returns only public information. */
  resolve(kind: LedgerKind, round: number): Promise<DraftReveal>;
  /** Owner-only read of the caller's secret cards. */
  secretsOf(seat: Seat): Promise<SeatSecrets>;
  /** One report per fight: the packed uint16 kill records (mask | killerSeat << 15), in order. */
  /** `winner`: the round winner (the contract scores round wins from it; local ledgers ignore it). */
  reportFight(round: number, records: number[], winner?: Seat): Promise<void>;
  /** Owner-only read of the hints of one reported fight. */
  hintsOf(seat: Seat, round: number): Promise<FightHint[]>;
  /** The settlement pass. Only the winner enum comes back. */
  settle(input: SettleInput): Promise<SettleOutcome>;
}
