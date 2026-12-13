// One consented D5 session. Only the SDK handles secrets or submits transactions.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { Hex } from 'viem';
import type { ClientMsg } from '../net/protocol';
import { flipSeat, flipWord } from '../net/pvp';
import type { FightReport } from '../net/report';
import { killsHash, recoverAddress, REPORT_TYPES, typedDigest } from '../net/sign';
import { KILL_WIRE } from '../sim/killfacts';
import type { EventMap, EventName } from './sdk/events';
import type { BlindFightClient } from './sdk/sdk';

export type SealedClient = Pick<BlindFightClient,
  'address' | 'seat' | 'mode' | 'matchId' | 'onAny' | 'createPvpMatch' | 'joinPvpMatch' |
  'verifyPvpMatch' | 'signReport' | 'submitReport' | 'finalize'>;
export interface SealedIO { send(msg: ClientMsg): void; fail(reason: string): void }

type Seat = 0 | 1;
type Result = { winner: Seat; kills: number[] };
type Round = {
  booked?: Result;
  replayed?: Result;
  signing?: boolean;
  mine?: Hex;
  sigs: [Hex | null, Hex | null];
  approved?: { a: Hex; b: Hex };
};

const signature = /^0x[\da-fA-F]{128}1[bBcC]$/;
const isAddress = (x: string): x is Hex => typeof x === 'string' && /^0x[\da-fA-F]{40}$/.test(x) && !/^0x0{40}$/.test(x);
const same = (a: Result, b: Result) => a.winner === b.winner && a.kills.length === b.kills.length &&
  a.kills.every((word, i) => word === b.kills[i]);
function validWord(word: number): boolean {
  const { facts, selfOut, killerShift } = KILL_WIRE;
  return Number.isInteger(word) && word >= 0 && word <= 0xffff && !(word & ~(facts | selfOut | (1 << killerShift))) &&
    (!(word & selfOut) || !(word & facts));
}

// The contract accepts only canonical 65-byte Ethereum signatures, in seat order.
function matches(digest: Uint8Array, sig: string, address: Hex): sig is Hex {
  try {
    return signature.test(sig) && !secp256k1.Signature.fromHex(sig.slice(2, -2)).hasHighS() &&
      recoverAddress(digest, sig).toLowerCase() === address;
  } catch { return false; }
}

export class SealedDuel {
  private readonly off: () => void;
  private seats?: [Hex, Hex];
  private id?: bigint;
  private boundOk = false;
  private phase: 'idle' | 'waiting' | 'opening' | 'created' | 'checking' | 'active' = 'idle';
  private secretReady = false;
  private publicSeed?: number;
  private lobby?: string;
  private readonly rounds: Round[] = Array.from({ length: 6 }, () => ({ sigs: [null, null] }));
  private next = 1;
  private finishing = false;
  private finalized = false;
  private stopped = false;

  constructor(
    readonly client: SealedClient,
    readonly seat: Seat,
    private readonly game: Hex,
    private readonly io: SealedIO,
    // Only the local Hardhat harness overrides Sepolia. A relay message never selects the domain.
    private readonly chainId: 11155111 | 31337 = 11155111,
  ) {
    this.off = client.onAny((name, payload) => this.event(name, payload));
  }

  pair(seats: readonly [string, string]): void {
    if (this.stopped) return;
    if (!Array.isArray(seats) || seats.length !== 2 || !isAddress(seats[0]) || !isAddress(seats[1]) || !isAddress(this.game))
      return this.fail('Invalid duel addresses.');
    const a = seats[0].toLowerCase() as Hex, b = seats[1].toLowerCase() as Hex;
    if (a === b || this.client.address.toLowerCase() !== [a, b][this.seat] ||
        (this.seats && (a !== this.seats[0] || b !== this.seats[1]))) return this.fail('Duel players changed.');
    if (this.seats) return;
    if (this.client.matchId !== undefined || this.client.mode === 'bot') return this.fail('This client already has a match.');
    this.seats = [a, b];
    this.advance();
  }

  bound(id: bigint): void {
    if (this.stopped) return;
    if (typeof id !== 'bigint' || id <= 0n || id >= (1n << 256n) || (this.id !== undefined && this.id !== id) ||
        (this.seat === 0 && this.id === undefined)) return this.fail('Unexpected duel ID.');
    if (this.boundOk) {
      if (this.phase === 'active') {
        if (!this.ownsMatch()) return this.fail('Duel account changed.');
        for (let n = this.next; n <= 6 && !this.stopped; n++) {
          const sig = this.rounds[n - 1].mine;
          if (sig) this.send({ t: 'sign', n, sig, hash: '' });
        }
      }
      return;
    }
    this.id = id;
    this.boundOk = true;
    this.advance();
  }

  accepts(seed: number): boolean {
    return !this.stopped && this.phase === 'active' && this.publicSeed === seed && this.ownsMatch();
  }

  private ownsMatch(): boolean {
    return this.id !== undefined && this.client.matchId === this.id.toString() && this.client.mode === 'pvp' &&
      this.client.seat === this.seat && this.client.address.toLowerCase() === this.seats?.[this.seat];
  }

  private event(name: EventName, data: EventMap[EventName]): void {
    if (this.stopped) return;
    if (name === 'session.locked' || name === 'match.aborted' ||
        (name === 'tx.failed' && (data as EventMap['tx.failed']).jobId === null))
      return this.fail('The duel session is unavailable.');
    if (name === 'match.created') {
      const { matchId } = data as EventMap['match.created'];
      if (typeof matchId !== 'string' || !/^[1-9]\d{0,77}$/.test(matchId) || BigInt(matchId) >= (1n << 256n) ||
          (this.id !== undefined && this.id.toString() !== matchId)) return this.fail('Unexpected match creation.');
      this.id = BigInt(matchId);
      if (!this.ownsMatch()) return this.fail('Wrong duel account or match.');
      if (this.phase !== 'opening') return;
      this.phase = 'created';
      if (this.seat === 0) this.send({ t: 'bind', id: matchId });
    } else if (name === 'deals.secretReady' || name === 'deals.publicReady') {
      if (!this.ownsMatch()) return this.fail('The deal belongs to a different match.');
      if (name === 'deals.secretReady') this.secretReady = true;
      else {
        const { seed } = data as EventMap['deals.publicReady'];
        if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
            (this.publicSeed !== undefined && this.publicSeed !== seed)) return this.fail('Invalid public deal.');
        this.publicSeed = seed;
      }
    } else return;
    this.advance();
  }

  private advance(): void {
    void this.setup().catch(() => this.fail('Could not verify the duel.'));
  }

  private async setup(): Promise<void> {
    if (this.stopped || !this.seats) return;
    if (this.phase === 'idle') {
      if (this.seat === 0) {
        this.phase = 'opening';
        this.client.createPvpMatch(this.seats[1]);
      } else if (this.id !== undefined) {
        this.phase = 'waiting';
        const id = this.id.toString();
        const ok = await this.client.verifyPvpMatch(id, this.seats, 'waiting');
        if (this.stopped) return;
        if (!ok || this.client.matchId !== undefined || this.client.address.toLowerCase() !== this.seats[1])
          return this.fail('Invalid duel invitation.');
        this.phase = 'opening';
        this.client.joinPvpMatch(id);
      }
      return;
    }
    if (this.phase !== 'created' || !this.boundOk || !this.secretReady || this.publicSeed === undefined) return;
    if (!this.ownsMatch()) return this.fail('Duel account changed.');
    this.phase = 'checking';
    const id = this.id!.toString();
    const ok = await this.client.verifyPvpMatch(id, this.seats, 'active');
    if (this.stopped) return;
    if (!ok || !this.ownsMatch()) return this.fail('The active duel did not match the invitation.');
    this.phase = 'active';
    this.send({ t: 'dealt', id, seed: this.publicSeed });
    for (let n = 1; n <= 6; n++) this.check(n);
  }

  /** The local game shows me as seat zero. Only the first four records go on the wire. */
  book(n: number, winner: Seat, localWords: number[]): void {
    if (this.stopped) return;
    if (!Array.isArray(localWords) || (winner !== 0 && winner !== 1)) return this.fail('Invalid local round.');
    const words = localWords.slice(0, KILL_WIRE.maxKills);
    if (![...words].every(validWord)) return this.fail('Invalid local records.');
    this.record(n, 'booked', { winner: flipSeat(winner, this.seat), kills: words.map(w => flipWord(w, this.seat)) });
  }

  /** NetSession calls this only after replaying every battle covered by the round. */
  verified(report: FightReport): void {
    if (this.stopped) return;
    if (!report || report.ticks !== 0 || report.hash !== '' || !report.match || typeof report.match !== 'string' ||
        (this.lobby !== undefined && report.match !== this.lobby) || !Array.isArray(report.kills) ||
        report.kills.length > KILL_WIRE.maxKills || ![...report.kills].every(validWord) ||
        (report.winner !== 0 && report.winner !== 1)) return this.fail('Invalid replayed round.');
    this.lobby = report.match;
    this.record(report.n, 'replayed', { winner: report.winner, kills: [...report.kills] });
  }

  private record(n: number, source: 'booked' | 'replayed', result: Result): void {
    const row = this.round(n);
    if (!row) return;
    if ((row.booked && !same(row.booked, result)) || (row.replayed && !same(row.replayed, result)))
      return this.fail('Local round and replay disagree.');
    row[source] = result;
    this.check(n);
  }

  signed(n: number, sigs: [string | null, string | null]): void {
    if (this.stopped) return;
    const row = this.round(n);
    if (!row) return;
    if (!Array.isArray(sigs) || sigs.length !== 2) return this.fail('Invalid signature pair.');
    for (const i of [0, 1] as const) {
      const sig = sigs[i];
      if (sig === null) continue;
      if (typeof sig !== 'string' || !signature.test(sig) ||
          (row.sigs[i] && row.sigs[i] !== sig.toLowerCase())) return this.fail('Invalid or conflicting signature.');
      row.sigs[i] = sig.toLowerCase() as Hex;
    }
    this.check(n);
  }

  private round(n: number): Round | undefined {
    if (Number.isInteger(n) && n >= 1 && n <= 6) return this.rounds[n - 1];
    this.fail('Invalid duel round.');
  }

  private check(n: number): void {
    if (this.stopped || this.phase !== 'active' || n < this.next) return;
    const row = this.rounds[n - 1];
    if (!row.booked || !row.replayed || row.approved) return;
    if (!this.ownsMatch()) return this.fail('Duel account changed.');
    const { winner, kills } = row.replayed;
    const digest = typedDigest(
      { name: 'BlindFight', version: '1', chainId: this.chainId, verifyingContract: this.game },
      'FightReport', REPORT_TYPES, { matchId: this.id, round: n, winner, killsHash: killsHash(kills) },
    );
    for (const i of [0, 1] as const) {
      const sig = row.sigs[i];
      if (sig && !matches(digest, sig, this.seats![i])) return this.fail('Duel signature does not match the replay.');
    }
    if (!row.signing) {
      row.signing = true;
      void this.sign(n, row, digest).catch(() => this.fail('Could not sign the verified round.'));
    }
    if (row.mine && row.sigs[this.seat] && row.sigs[this.seat] !== row.mine)
      return this.fail('The relay returned a different signature.');
    const [a, b] = row.sigs;
    if (row.mine && a && b) {
      row.approved = { a, b };
      this.flush();
    }
  }

  private async sign(n: number, row: Round, digest: Uint8Array): Promise<void> {
    const { winner, kills } = row.replayed!;
    const sig = await this.client.signReport(n, winner, [...kills]);
    if (this.stopped) return;
    if (!this.ownsMatch() || !matches(digest, sig, this.seats![this.seat])) return this.fail('Incorrect local signature.');
    row.mine = sig.toLowerCase() as Hex;
    if (row.sigs[this.seat] && row.sigs[this.seat] !== row.mine) return this.fail('The relay returned a different signature.');
    this.send({ t: 'sign', n, sig: row.mine, hash: '' });
    this.check(n);
  }

  finish(): void {
    this.finishing = true;
    this.flush();
  }

  private flush(): void {
    if (this.stopped || this.phase !== 'active') return;
    if (!this.ownsMatch()) return this.fail('Duel account changed.');
    try {
      while (!this.stopped && this.next <= 6) {
        const row = this.rounds[this.next - 1];
        if (!row.approved) return;
        const { winner, kills } = row.replayed!;
        this.client.submitReport(this.next++, winner, [...kills], row.approved);
      }
      if (!this.stopped && this.finishing && !this.finalized) {
        this.finalized = true;
        this.client.finalize();
      }
    } catch { this.fail('Could not queue the verified duel.'); }
  }

  private send(msg: ClientMsg): void {
    try { this.io.send(msg); } catch { this.fail('Duel relay unavailable.'); }
  }

  private fail(reason: string): void {
    if (this.stopped) return;
    this.dispose();
    this.io.fail(reason);
  }

  dispose(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.off();
    this.rounds.length = 0;
  }
}
