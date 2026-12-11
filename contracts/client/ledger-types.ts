// Types of the game's secret ledger, copied from zama-s5-integ game/src/sim/ledger.ts, pools.ts (Pools)
// and sim-chain-ledger.ts (ChainEvent, ChainJob) at commit 8e9c63a. Keep them byte-compatible with the game:
// ChainLedger must drop into the game in place of SimulatedChainLedger.
// The proposed interface changes for the chain (IC-1..IC-4, README-ledger.md) are in the second half of the file.

// ------------------------------------------------------------------ copied (game @8e9c63a)

export type Seat = 0 | 1;
export type LedgerKind = "vulnerability" | "mission" | "curse" | "intrigue";

export interface DraftReveal {
  kind: LedgerKind;
  burned?: { slot: number; card: string };
  curse?: [string, string];
}

export interface SeatSecrets {
  vulnerability?: string;
  mission?: string;
  intrigue?: string;
}

export interface FightHint {
  kill: number;
  role: "killer" | "victim";
  vulnHit?: boolean;
  missionPlus?: boolean;
  vulnWasHit?: boolean;
}

export interface SettleInput {
  wins: [number, number];
  lastRoundWinner: Seat;
}

export interface SettleOutcome {
  winner: Seat;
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

export interface Pools {
  version: number;
  seed: number;
  vulnerability: number[];
  mission: { shown: number[]; reserve: number[] };
  upgrade: number[][];
  curse: number[];
  intrigue: number[];
}

export interface SecretLedger {
  deal(pools: Pools): Promise<void>;
  lock(seat: Seat, kind: LedgerKind, slot: number): Promise<void>;
  lockBot(seat: Seat, kind: LedgerKind): Promise<void>;
  resolve(kind: LedgerKind, round: number): Promise<DraftReveal>;
  secretsOf(seat: Seat): Promise<SeatSecrets>;
  reportFight(round: number, records: number[]): Promise<void>;
  hintsOf(seat: Seat, round: number): Promise<FightHint[]>;
  settle(input: SettleInput): Promise<SettleOutcome>;
}

export type SecretKind = "vulnerability" | "mission" | "intrigue";
export type JobStage = "sent" | "mined" | "scoring" | "decrypting" | "done";

export type ChainEvent =
  | { t: "match.setupSent" }
  | { t: "match.created" }
  | { t: "deals.secretReady" }
  | { t: "deals.publicReady" }
  | { t: "pick.queued"; kind: LedgerKind; round: number }
  | { t: "pick.sent"; kind: LedgerKind; round: number }
  | { t: "pick.mined"; kind: LedgerKind; round: number }
  | { t: "card.ready"; kind: SecretKind; card: string | null; replacement: boolean; round: number }
  | { t: "burn.revealed"; kind: SecretKind; round: number; card: string | null }
  | { t: "botStyle.ready"; style: "aggressive" | "careful" }
  | { t: "report.sent"; round: number }
  | { t: "report.mined"; round: number }
  | { t: "hint.ready"; round: number; hints: FightHint[] }
  | { t: "tx.retry"; label: string; attempt: number; reason: string }
  | { t: "decrypt.retry"; label: string; attempt: number; nextIn: number }
  | { t: "final.sent" }
  | { t: "final.mined" }
  | { t: "job.stage"; id: number; label: string; stage: JobStage }
  | { t: "outcome.ready"; winner: Seat }
  | { t: "breakdown.ready"; lines: SettleLines | null }
  | { t: "settled"; winner: Seat };

export interface ChainJob {
  id: number;
  label: string;
  round: number;
  stage: JobStage;
  startedAt: number;
  attempt: number;
  readyAt: number;
  done: boolean;
}

// ------------------------------------------------------------------ proposed changes for the chain (README-ledger.md)

/**
 * The SecretLedger the chain needs. Differences to SecretLedger:
 * IC-1 deal() returns the pools the chain dealt (the match must show these, not its local dealPools(seed)).
 * IC-4 reportFight() carries the fight winner (the contract scores round wins and reads the round-6 winner).
 * IC-2 lock(viewer, 'curse', slot) may be called any time after deal(), before the round-4 fight report.
 * IC-3 resolve('mission' | 'intrigue') returns at once without `burned`; the burn arrives as a 'burn.revealed' event.
 * Both changed signatures stay assignable from LocalLedger: deal() may return void, `winner` is optional for it.
 */
export interface ChainSecretLedger extends Omit<SecretLedger, "deal" | "reportFight"> {
  deal(pools: Pools): Promise<Pools | void>;
  reportFight(round: number, records: number[], winner?: Seat): Promise<void>;
}

/** Events a chain ledger adds to the game's ChainEvent union (the sim never emits them). */
export type ChainEventExt =
  | ChainEvent
  | { t: "curse.ready"; seat: Seat; card: string }
  | { t: "tx.failed"; label: string; error: string; jobId: string | null }
  | { t: "chain.status"; relayer: "up" | "down"; rpc: "up" | "down" };
