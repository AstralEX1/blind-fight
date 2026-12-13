import { parseEventLogs, zeroAddress, type Abi, type Hex, type Log } from 'viem';
import abi from '../chain/BlindFight.abi.json';
import { publicDeals } from '../chain/sdk/blindfight';
import { seededRng, shuffled } from '../sim/pools';
import { BONUS_POWERS, dealTable } from '../sim/carddata';
import { fixturePicks } from '../economy/fixture-picks';
import duel from '../economy/duel-10.json';
import { savedBuild, type Build } from './builds';

export interface Tx {
  hash: Hex;
  block: bigint;
  time?: number;
  label: string;
}
interface Round extends Tx {
  winner: number;
  killsHash: Hex;
}
export interface Fight {
  id: string;
  contract: Hex;
  duel: boolean;
  seats: Hex[];
  created: Tx;
  rounds: Round[];
  transactions: Tx[];
  closed?: Tx;
  result?: Tx & { outcome: number };
  deal?: Tx & { seed: number; pools: string[][]; builds?: Build[]; source?: 'Replay' | 'This device' };
}

const upgrades = dealTable('upgrade'),
  curses = dealTable('curse');
function buildHistory(m: Fight, tx: Tx, seed: number): Fight['deal'] {
  const offer = publicDeals(seed);
  const pools = [offer.upgrade3, offer.curse, offer.upgrade5].map((indices, i) =>
    indices.map((index) => (i === 1 ? curses : upgrades)[index].id),
  );
  // Only the reproducible public exhibition has a recorded pick algorithm.
  // Match the full report sequence before using it. Other D5 logs prove offers only.
  if (
    m.contract.toLowerCase() === duel.game.toLowerCase() &&
    m.id === String(duel.matchId) &&
    seed === duel.simulationSeed &&
    m.rounds.length === 6 &&
    duel.reports.every((r, i) => r.winner === m.rounds[i].winner && r.killsHash === m.rounds[i].killsHash)
  ) {
    const pick = fixturePicks(seed);
    const builds: Build[] = [[], []];
    pools.forEach((pool, i) => {
      const [a, b] = pick(pool.length);
      // Each curse is applied to the opponent.
      builds[0].push(pool[i === 1 ? b : a]);
      builds[1].push(pool[i === 1 ? a : b]);
    });
    return { ...tx, seed, pools, builds, source: 'Replay' };
  }
  // Match.shown() adds one client-only power to each standard D5 hand.
  // Validate that slot without presenting it as an offer published by the contract.
  const order = shuffled(BONUS_POWERS.length, seededRng(seed, 91));
  const allowed = [
    [...pools[0], BONUS_POWERS[order[0]]],
    pools[1],
    [...pools[2], BONUS_POWERS[order[1]]],
  ];
  const builds = savedBuild(m.contract, m.id, m.seats, allowed);
  return { ...tx, seed, pools, builds, source: builds ? 'This device' : undefined };
}

const labels: Record<string, string> = {
  MatchCreated: 'Match opened',
  MatchJoined: 'Player joined',
  PickLocked: 'Pick locked',
  DraftResolved: 'Draft resolved',
  PublicDealsPublished: 'Public deal',
  ReportAccepted: 'Round report',
  ScorePrepared: 'Scoring prepared',
  MatchFinalized: 'Score finalized',
  MatchSettled: 'Settlement',
  MatchAborted: 'Match closed',
  SeatDisclosed: 'Seat disclosure',
  BreakdownDisclosed: 'Score breakdown',
};

// D5 emits ReportAccepted with a zero-based seat, but MatchSettled uses 0 for
// a draw, 1 for A and 2 for B. The round tally must never decide the verdict.
export function indexMatches(contract: Hex, logs: Log[]): Fight[] {
  const matches = new Map<string, Fight>();
  const deals = new Map<string, { tx: Tx; seed: number }>();
  const seen = new Set<string>();
  const events = parseEventLogs({ abi: abi as Abi, logs, strict: true });
  for (const e of events.sort((a, b) => Number(a.blockNumber! - b.blockNumber!) || a.logIndex! - b.logIndex!)) {
    if (
      e.removed ||
      !labels[e.eventName] ||
      e.address.toLowerCase() !== contract.toLowerCase() ||
      !e.transactionHash ||
      !/^0x[\da-f]{64}$/i.test(e.transactionHash) ||
      !e.blockNumber
    )
      continue;
    const key = e.transactionHash + ':' + e.logIndex;
    if (seen.has(key)) continue;
    seen.add(key);
    const args = e.args as unknown as {
      id: bigint;
      mode: number;
      seatA: Hex;
      seatB: Hex;
      round: number;
      seed: number;
      outcome: number;
      winner: Hex | number;
      killsHash: Hex;
    };
    const id = String(args.id);
    const tx: Tx = {
      hash: e.transactionHash,
      block: e.blockNumber,
      time: Number(e.blockTimestamp) || undefined,
      label: labels[e.eventName] + (args.round ? ' · R' + args.round : ''),
    };
    if (e.eventName === 'MatchCreated') {
      if (
        ![1, 2].includes(args.mode) ||
        args.seatA === zeroAddress ||
        args.seatA === args.seatB ||
        (args.mode === 1) !== (args.seatB === zeroAddress)
      )
        continue;
      matches.set(id, {
        id,
        contract,
        duel: args.mode === 2,
        seats: [args.seatA, args.seatB],
        created: tx,
        rounds: [],
        transactions: [],
      });
    }
    const m = matches.get(id);
    if (!m) continue; // Creation may be on an older page.
    if (m.transactions.at(-1)?.hash !== tx.hash) m.transactions.push(tx);
    if (e.eventName === 'PublicDealsPublished') deals.set(id, { tx, seed: args.seed });
    if (e.eventName === 'MatchAborted') m.closed = tx;
    if (
      e.eventName === 'ReportAccepted' &&
      args.round === m.rounds.length + 1 &&
      typeof args.winner === 'number' &&
      args.winner <= 2
    )
      m.rounds.push({ ...tx, winner: args.winner, killsHash: args.killsHash });
    if (
      e.eventName === 'MatchSettled' &&
      m.rounds.length === 6 &&
      deals.has(id) &&
      (args.outcome === 0 ? zeroAddress : m.seats[args.outcome - 1]) === args.winner
    )
      m.result = { ...tx, outcome: args.outcome };
  }
  for (const [id, { tx, seed }] of deals) {
    const m = matches.get(id)!;
    m.deal = buildHistory(m, tx, seed);
  }
  return [...matches.values()].reverse();
}
