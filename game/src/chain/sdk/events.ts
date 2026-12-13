// D5 source: contracts/client/events.ts. Sync changes from the contract workspace.
// Typed event emitter and the full event catalogue of the BlindFight client SDK
// (names and payloads follow FLOW.md section 7). Listeners can never break the emitter.
import type { Hex } from "viem";
import type { SecretRound } from "./blindfight";

export type CardCategory = "vulnerability" | "mission" | "intrigue";
export type JobKind = "tx" | "decrypt";
export type TxOperation = "createBotMatch" | "createPvP" | "joinPvP" | "abort" | "publishPublicDeals"
  | "draft" | "lockPick" | "forceLock" | "report" | "prepareScore" | "finalize" | "settle" | "discloseBreakdown";
/** Public receipt metadata only. Never include call arguments, a private slot or a provider error. */
export type TxProgress = { operation: TxOperation; round?: number; hash: Hex } & (
  | { status: "submitted" | "unknown"; block?: never }
  | { status: "confirmed" | "failed"; block: number }
);

/** A card as the game needs it: deal index (contract value) and catalogue id from cards.gen.ts. */
export interface CardRef {
  index: number;
  id: string;
}

export interface BreakdownRows {
  total: number;
  vulnPts: number;
  missionPts: number;
  bonus: number;
  paidHitsOn: number;
}

export interface BotBreakdown extends BreakdownRows {
  /** The latest V/M cards keep their original keys; first picks are included separately. */
  cards: { firstVulnerability: CardRef; firstMission: CardRef; vulnerability: CardRef; mission: CardRef; intrigue: CardRef };
}

export interface EventMap {
  "tx.progress": TxProgress;
  /** `funded`: balance >= needWei (gas price x match gas x 2), the usable-balance gate of setup (S2). */
  /** R2-8: another tab owns this burner; this client is read-only (no sends, decrypt loops or saved-state writes). */
  "session.locked": { address: Hex };
  /** The prewarmed pad encryption finished (first FHE encryption of the page: key fetch + WASM + proof). */
  "pads.encrypted": { ms: number };
  "session.ready": { address: Hex; funded: boolean; balanceWei: string; needWei: string };
  "funding.requested": { address: Hex; needWei: string };
  /** Setup is blocked until the burner holds needWei; retry the setup job after funding. */
  "funding.needed": { address: Hex; balanceWei: string; needWei: string };
  "match.setupSent": { hash: Hex };
  "match.created": { matchId: string; block: number; hash: Hex };
  /** PvP seat A: seat B joined, the deal is drawn. */
  "match.joined": { matchId: string };
  /** resume() read the persisted match back from contract views. phase: PHASE values in sdk.ts. */
  "match.resumed": { matchId: string; mode: "bot" | "pvp"; seat: 0 | 1; phase: number; reportsDone: number; drafted: number };
  "match.aborted": { hash: Hex };
  "deals.secretReady": {
    vuln: CardRef[]; // 3 cards
    mission: CardRef[]; // 4 cards, round 2
    vuln2: CardRef[]; // 3 cards, round 4
    mission2: CardRef[]; // 4 cards, round 5
    intrigue: CardRef[]; // 4 cards, round 6
  };
  "deals.publicReady": { seed: number; upgrade3: CardRef[]; upgrade5: CardRef[]; curse: CardRef[] };
  "deals.publicVerified": { hash: Hex };
  "pick.queued": { round: number; slot: number };
  "pick.sent": { round: number; hash: Hex };
  "pick.mined": { round: number; hash: Hex; block: number };
  /** The draft of this round is resolved on chain (PvP: after both locks or forceLock). */
  "pick.resolved": { round: number };
  /** The owner's selected card, tagged with its draft round even when decrypted later. */
  "card.ready": { round: SecretRound; category: CardCategory; card: CardRef };
  "botStyle.ready": { style: string; index: number }; // Bot mode only; derived from the public seed at deal time.
  "report.sent": { round: number; hash: Hex };
  "report.mined": { round: number; hash: Hex; block: number };
  /** bits[i] is for the i-th own kill (killer seat 0) in kill order: true = it hit the foe Vulnerability. */
  "hint.ready": { round: number; bits: boolean[]; mask: number };
  /** R2-4: the hint handle read as zero although this seat made credited kills; no hint is shown (never a negative). */
  "hint.unavailable": { round: number };
  /** R2-3: settle waited the bounded time for the public deals; the result stays "pending verification". */
  "settle.pending": { reason: string };
  /** R2-2: a gas-exhausted receipt; the write is resent with a higher gas limit. */
  "tx.gasBump": { key: string; hash: Hex; attempt: number };
  "tx.retry": { jobId: string; label: string; attempt: number; maxAttempts: number; reason: string; nextInSec: number };
  /** `jobId` is null when the command was rejected before a job existed (nothing to retry). */
  "tx.failed": { jobId: string | null; label: string; error: string; kind: JobKind };
  "decrypt.retry": { jobId: string; label: string; attempt: number; reason: string; nextInSec: number };
  "chain.status": { relayer: "up" | "down"; rpc: "up" | "down" };
  "final.sent": { hash: Hex };
  "final.mined": { hash: Hex; block: number };
  /**
   * outcome: 0 draw, 1 seat A wins, 2 seat B wins. `signatures` is the KMS signer count in the proof.
   * verified is false: the value is not yet checked on chain. Show "pending verification", never a final winner.
   */
  "outcome.ready": { outcome: 0 | 1 | 2; winner: "me" | "bot" | "foe" | "draw"; signatures: number; verified: false };
  /** After Settled only. `bot` is null in PvP (the foe's rows are not granted). */
  "breakdown.ready": { mine: BreakdownRows; bot: BotBreakdown | null };
  /** The contract checked the KMS proof (settle): the verified result. */
  "settled": { outcome: 0 | 1 | 2; hash: Hex; verified: true };
  "aclStatus": { handle: Hex; publicDecryptable: boolean; allowed: Record<string, boolean> };
}

export type EventName = keyof EventMap;
type Listener<K extends EventName> = (payload: EventMap[K]) => void;
type AnyListener = <K extends EventName>(name: K, payload: EventMap[K]) => void;

export class Emitter {
  private map = new Map<EventName, Set<Listener<EventName>>>();
  private any = new Set<AnyListener>();

  on<K extends EventName>(name: K, fn: Listener<K>): () => void {
    let s = this.map.get(name);
    if (!s) this.map.set(name, (s = new Set()));
    s.add(fn as Listener<EventName>);
    return () => this.off(name, fn);
  }
  off<K extends EventName>(name: K, fn: Listener<K>) {
    this.map.get(name)?.delete(fn as Listener<EventName>);
  }
  once<K extends EventName>(name: K, fn: Listener<K>): () => void {
    const un = this.on(name, (p) => {
      un();
      fn(p);
    });
    return un;
  }
  /** Subscribe to every event (logging, tests). */
  onAny(fn: AnyListener): () => void {
    this.any.add(fn);
    return () => this.any.delete(fn);
  }
  emit<K extends EventName>(name: K, payload: EventMap[K]) {
    for (const fn of [...this.any]) this.safe(() => fn(name, payload));
    for (const fn of [...(this.map.get(name) ?? [])]) this.safe(() => (fn as Listener<K>)(payload));
  }
  private safe(f: () => void) {
    try {
      f();
    } catch {
      // A throwing listener must never reach the game loop or the queue.
    }
  }
}
