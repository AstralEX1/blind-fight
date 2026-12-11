// Typed event emitter and the full event catalogue of the BlindFight client SDK
// (names and payloads follow FLOW.md section 7). Listeners can never break the emitter.
import type { Hex } from "viem";

export type CardCategory = "vulnerability" | "mission" | "intrigue";
export type JobKind = "tx" | "decrypt";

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
  cards: { vulnerability: CardRef; mission: CardRef; intrigue: CardRef | null };
}

export interface EventMap {
  "session.ready": { address: Hex; funded: boolean; balanceWei: string };
  "match.setupSent": { hash: Hex };
  "match.created": { matchId: string; block: number; hash: Hex };
  "deals.secretReady": {
    vuln: CardRef[]; // 3 cards
    mission: CardRef[]; // 4 cards (reserve is contract-only)
    intrigue: CardRef[]; // 4 cards
  };
  "deals.publicReady": { seed: number; upgrade3: CardRef[]; upgrade5: CardRef[]; curse: CardRef[] };
  "deals.publicVerified": { hash: Hex };
  "pick.queued": { round: number; slot: number };
  "pick.sent": { round: number; hash: Hex };
  "pick.mined": { round: number; hash: Hex; block: number };
  /** `card` is null when the card was burned (Intrigue only). `replacement`: Mission was replaced after a burn. */
  "card.ready": { category: CardCategory; card: CardRef | null; replacement: boolean };
  "burn.revealed": { round: number; category: "mission" | "intrigue"; card: CardRef | null };
  "botStyle.ready": { style: string; index: number };
  "report.sent": { round: number; hash: Hex };
  "report.mined": { round: number; hash: Hex; block: number };
  /** bits[i] is for the i-th own kill (killer seat 0) in kill order: true = it hit the foe Vulnerability. */
  "hint.ready": { round: number; bits: boolean[]; mask: number };
  "curse.ready": { seat: 0 | 1; slot: number; card: CardRef };
  "tx.retry": { jobId: string; label: string; attempt: number; maxAttempts: number; reason: string; nextInSec: number };
  /** `jobId` is null when the command was rejected before a job existed (nothing to retry). */
  "tx.failed": { jobId: string | null; label: string; error: string; kind: JobKind };
  "decrypt.retry": { jobId: string; label: string; attempt: number; reason: string; nextInSec: number };
  "chain.status": { relayer: "up" | "down"; rpc: "up" | "down" };
  "final.sent": { hash: Hex };
  "final.mined": { hash: Hex; block: number };
  /** outcome: 0 draw, 1 seat A (me) wins, 2 bot wins. `signatures` is the KMS signer count in the proof. */
  "outcome.ready": { outcome: 0 | 1 | 2; winner: "me" | "bot" | "draw"; signatures: number };
  "breakdown.ready": { mine: BreakdownRows; bot: BotBreakdown };
  "settled": { outcome: 0 | 1 | 2; hash: Hex };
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
