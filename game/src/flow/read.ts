import { DRAFT, SCORING, patternMask } from '../sim/carddata';
import { KILL_WIRE } from '../sim/killfacts';
import type { Pools } from '../sim/pools';
import { DISPLAY_CARDS, tableFor } from '../sim/practice-cards';
import type { HintRow } from './model';

export interface ReadResult {
  candidates: string[];
  /** Credited KOs with nonempty facts and a private answer, and positives among them. */
  tested: number;
  confirmed: number;
  /** A fact in commonMask works against every surviving card. possibleMask is their union. */
  commonMask: number;
  possibleMask: number;
}

const inMatch = (round: number) => Number.isInteger(round) && round >= 1 && round <= SCORING.rounds;

/** The three offers visible to the player, never either seat's chosen slot. */
export function weaknessOffers(pools: Pools, nextRound: number): string[] {
  if (!inMatch(nextRound)) return [];
  const hand = nextRound < 4 ? pools.vulnerability : pools.vulnerability2;
  const table = tableFor(pools, 'vulnerability');
  if (!Array.isArray(hand) || hand.length !== DRAFT.vulnerability.shown || new Set(hand).size !== hand.length ||
      ![...hand].every(i => Number.isInteger(i) && table[i])) return [];
  return hand.map(i => table[i].id);
}

const blank = (offer: readonly string[] = []): ReadResult =>
  ({ candidates: [...offer], tested: 0, confirmed: 0, commonMask: 0, possibleMask: 0 });

/**
 * Rebuild from bounded, owner-only observations each time a result arrives. A hit means
 * at least one recorded fact matched. No individual fact is proven by a multi-fact hit.
 */
export function deduceRead(offer: readonly string[], rows: Iterable<HintRow>, nextRound: number): ReadResult {
  if (!inMatch(nextRound) || !Array.isArray(offer) || offer.length !== DRAFT.vulnerability.shown ||
      new Set(offer).size !== offer.length ||
      ![...offer].every(id => typeof id === 'string' && DISPLAY_CARDS[id]?.category === 'vulnerability')) return blank();
  const first = nextRound < 4 ? 1 : 4;
  const seen = new Set<number>();
  let candidates = offer.map(id => ({ id, mask: patternMask(DISPLAY_CARDS[id]) }));
  let tested = 0, confirmed = 0, received = 0;
  for (const row of rows) {
    // The model keeps at most one snapshot per round, including pending reads.
    if (++received > SCORING.rounds) return blank(offer);
    if (row?.state !== 'ready' || !inMatch(row.round) || row.round < first || row.round >= nextRound) continue;
    if (seen.has(row.round) || !Array.isArray(row.recs) || !Array.isArray(row.bits) ||
        row.recs.length > KILL_WIRE.maxKills || row.bits.length !== row.kills) return blank(offer);
    seen.add(row.round);
    // Bits follow own credited KOs, including zero-fact ones. Self-outs consume no bit.
    let index = 0;
    for (const rec of row.recs) {
      if (!rec || (rec.killer !== 0 && rec.killer !== 1) || rec.victim !== 1 - rec.killer ||
          typeof rec.selfOut !== 'boolean' || !Number.isInteger(rec.mask) || rec.mask < 0 ||
          rec.mask > KILL_WIRE.facts || (rec.selfOut && rec.mask !== 0)) return blank(offer);
      if (rec.selfOut || rec.killer !== 0) continue;
      const hit = row.bits[index++];
      if (typeof hit !== 'boolean' || (rec.mask === 0 && hit)) return blank(offer);
      if (!rec.mask) continue;
      tested++;
      if (hit) confirmed++;
      candidates = candidates.filter(c => ((c.mask & rec.mask) !== 0) === hit);
      if (!candidates.length) return blank(offer);
    }
    if (index !== row.kills) return blank(offer);
  }
  if (!tested) return blank(offer);
  return {
    candidates: candidates.map(c => c.id), tested, confirmed,
    commonMask: candidates.reduce<number>((mask, c) => mask & c.mask, KILL_WIRE.facts),
    possibleMask: candidates.reduce((mask, c) => mask | c.mask, 0),
  };
}

/** 'all' requires a single shared trigger, even if several different triggers might work. */
export function missionFit(read: ReadResult, missionId: string): 'all' | 'some' | 'none' {
  const card = DISPLAY_CARDS[missionId];
  if (!read.tested || card?.category !== 'mission') return 'none';
  const mask = patternMask(card);
  return mask & read.commonMask ? 'all' : mask & read.possibleMask ? 'some' : 'none';
}
