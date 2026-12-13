// One lobby = one room: two seats, the 6-round match and the authoritative 60 Hz battles.
// The match is the same `Match` (game/src/sim/match.ts) the bot game runs: six drafts in the fixed order, first to two
// battles per round, seat-neutral ties, v2.1 card stats from Match.statsOf. Until combat ends the room sees only
// commitments. After the sixth round it checks both openings and replays its own reports for the ladder.
// Opt-in D5 invites instead relay signed public reports. The clients and the contract handle every private step.
// Transport-free: a seat talks through `Conn`, so the same Room runs behind real WebSockets (server.ts) and behind
// simulated links with latency and loss (test/harness.ts).
import { randomBytes, randomInt } from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { CARDS, publicDeals } from '../../game/src/chain/sdk/blindfight';
import { dealTable } from '../../game/src/sim/carddata';
import { DT, TILE, type Stats } from '../../game/src/sim/constants';
import { IDLE_INPUT, step } from '../../game/src/sim/world';
import type { PlayerInput, SimEvent, World } from '../../game/src/sim/world';
import type { MapData } from '../../game/src/sim/map';
import type { WorldDef } from '../../game/src/sim/worlds';
import { hopDistances } from '../../game/src/sim/nav';
import { Match, ROUNDS } from '../../game/src/sim/match';
import { battlePoints, makeBattleWorld } from '../../game/src/sim/fight-runner';
import { LIVE_BATTLE_TIMEOUT_S } from '../../game/src/match-config';
import { validLook, type Look } from '../../game/src/render/alien/cosmetics';
import { BattleTrack, PublicLedger } from '../../game/src/net/pvp';
import { replayPvp, secretKey, validReveal, type Commitments, type Reveal } from '../../game/src/net/pvp-ledger';
import { DRAFT_S, END_S, GO_S, INTRO_S, RECONNECT_S, SNAP_EVERY, packInput, unpackInput, isWireInput } from '../../game/src/net/protocol';
import type { ClientMsg, LobbyState, Score, SeatInfo, ServerMsg, WireInput } from '../../game/src/net/protocol';
import { crateStartOf, encodeWorld } from '../../game/src/net/snapshot';
import { SnapDiffer } from '../../game/src/net/delta';
import { MAX_KILLS, battleWinner, buildReport, roundReport, type FightReport } from '../../game/src/net/report';
import { verifyReportSig, boundIds, duelSeatDigest, killsHash, recoverAddress, validDuelChallenge } from '../../game/src/net/sign';

export interface RoomVerdict {
  winner: 0 | 1 | null;
  reason: 'settled' | 'forfeit' | 'void';
  rounds: number;
}

/** Public inputs for a separate receipt check. This is not itself a verified outcome. */
export interface SealedSigned {
  id: string;
  players: [string, string];
  seed: number;
  reports: { round: number; winner: 0 | 1; killsHash: string }[];
}

export interface Conn { send(m: ServerMsg): void; close(): void }

export function isSealedAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value);
}

function sealedLedger(seed: number): PublicLedger {
  const offers = publicDeals(seed);
  // The SDK indexes its catalogue. The simulator indexes dealTable, whose ordering can differ.
  const indices = (category: 'upgrade' | 'curse', slots: number[]) => {
    const table = dealTable(category);
    return slots.map(slot => {
      const index = table.findIndex(c => c.id === CARDS.ids[category][slot]);
      if (index < 0) throw new Error('The D5 and game card catalogues disagree.');
      return index;
    });
  };
  return new PublicLedger({
    upgrade: [indices('upgrade', offers.upgrade3), indices('upgrade', offers.upgrade5)],
    curse: indices('curse', offers.curse),
  });
}

// The contract uses OpenZeppelin ECDSA.recover: 65 bytes, a low s and recovery byte 27 or 28.
function contractSignature(sig: string): boolean {
  if (!/^0x[0-9a-fA-F]{128}1[bBcC]$/.test(sig)) return false;
  try { return !secp256k1.Signature.fromHex(sig.slice(2, -2)).hasHighS(); }
  catch { return false; }
}

function provesSeat(game: string, challenge: string, proof: unknown, addr: string): boolean {
  if (!validDuelChallenge(challenge) || typeof proof !== 'string' || !contractSignature(proof)) return false;
  try { return recoverAddress(duelSeatDigest(game, challenge), proof).toLowerCase() === addr.toLowerCase(); }
  catch { return false; }
}

const HZ = Math.round(1 / DT);
/** Jitter buffer depth limit (ticks). */
const MAX_WANT = 4;
/** Consecutive ticks without input after which a seat's held input is dropped to idle (250 ms). */
const STALE_TICKS = 15;
const MAX_QUEUE = 40;
/** A connected seat that sends no input for this long in a live fight (tab hidden, phone locked) counts as away:
 *  the fight freezes and the reconnect grace runs, exactly as for a dropped socket. */
const AWAY_S = 3;

interface Seat {
  info: SeatInfo;
  token: string;
  conn: Conn | null;
  q: { seq: number; inp: PlayerInput }[];
  last: PlayerInput;
  ack: number;
  want: number;
  calm: number;
  over: number;
  hungry: boolean;
  starveN: number;
  /** Live-fight ticks since the last input message; `away` = treated as offline. */
  silentT: number;
  away: boolean;
  applied: WireInput[];
  sentApplied: number;
  offlineT: number;
  rematch: boolean;
  msgs: number;
  /** Delta base of this seat (reset = next snapshot is full). */
  differ: SnapDiffer;
}

type Opening = Reveal | null | undefined;

export interface RoomStats { ticks: number; stepMs: number; maxStepMs: number; starved: number; skipped: number; bytesOut: number; msgsOut: number }

type Phase = 'waiting' | 'starting' | 'draft' | 'drafted' | 'intro' | 'fight' | 'ending' | 'between' | 'done' | 'over';

interface Fight {
  n: number; round: number; world: WorldDef; map: MapData; seed: number; stats: [Stats, Stats]; newWorld: boolean; worldN: number;
  sim: World; template: MapData; crate0: Uint8Array; tick: number; deathTick: number; timedOut: boolean; ev: SimEvent[]; reachSent: unknown;
}

type Signed = FightReport & { sigs: [string | null, string | null] };

export class Room {
  phase: Phase = 'waiting';
  seats: [Seat | null, Seat | null] = [null, null];
  /** Changes when a new pair forms, never on a Ready update or a resume. */
  private pairing = 0;
  match: Match | null = null;
  ledger = new PublicLedger();
  track: BattleTrack | null = null;
  fight: Fight | null = null;
  timer = 0;
  matchN = 0;
  seed = 0;
  /** Current draft: who locked, the public slots, who finished the reveal. */
  draft = { locks: [false, false] as [boolean, boolean], picks: [undefined, undefined] as [number | null | undefined, number | null | undefined], goes: [false, false] as [boolean, boolean] };
  battle: [number, number] = [0, 0];
  /** Battles finished in this room (all matches; stats and tests). */
  battlesPlayed = 0;
  roundBattles: number[] = [];
  roundWords: number[] = [];
  /** Round reports (the signed ones). */
  reports: Signed[] = [];
  stats: RoomStats = { ticks: 0, stepMs: 0, maxStepMs: 0, starved: 0, skipped: 0, bytesOut: 0, msgsOut: 0 };
  createdAt = Date.now();
  lastActive = Date.now();
  /** Test hook: called for every input the fight consumes (seat, client seq, server tick). */
  onApply: ((seat: 0 | 1, seq: number, tick: number, inp: PlayerInput) => void) | null = null;
  /** Send snapshot deltas (false = always full state; for A/B in the harness). */
  delta = true;
  /** Snapshot every N ticks (1 = 60 Hz). */
  snapEvery = SNAP_EVERY;
  /** Fixed seed for tests (harness): same match every run. */
  seedOverride: number | null = null;
  /** Battle timeout in seconds (tests may shorten it). */
  battleTimeoutS = LIVE_BATTLE_TIMEOUT_S;
  /** The last battle's end message, resent to a seat that resumes before it saw it. */
  lastEnd: Extract<ServerMsg, { t: 'end' }> | null = null;
  lastRound: Extract<ServerMsg, { t: 'round' }> | null = null;
  /** On-chain match id bound by the host ('' = not bound; reports are signed over the placeholder id). */
  boundId = '';
  /** EIP-712 domain fields used to verify report signatures (chain id, contract). */
  domain = { chainId: 11155111, contract: '0x0000000000000000000000000000000000000000' };
  private lastOver: Extract<ServerMsg, { t: 'over' }> | null = null;
  onMatchStart?: () => void;
  onVerdict?: (result: RoomVerdict) => void;
  /** Only a server with receipt verification enabled allocates these, before the second seat joins. */
  duelChallenges?: [string, string];
  onSealedStart?: () => void;
  onSealedSigned?: (event: SealedSigned) => void;
  private signedNotified = false;
  private resolved = false;
  private commits: [Commitments, Commitments] = [{}, {}];
  /** undefined = pending, null = invalid. Only verified openings survive to the exchange. */
  private reveals: [Opening, Opening] = [undefined, undefined];

  private readonly deals: [number | null, number | null] = [null, null];
  constructor(public code: string, readonly sealed?: string) {
    if (sealed !== undefined && !isSealedAddress(sealed)) throw new Error('Invalid sealed game address.');
  }

  static newCode(): string {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += A[randomInt(A.length)];
    return s;
  }

  // ---------- lobby ----------

  state(): LobbyState {
    return this.phase === 'waiting' ? 'waiting' : this.phase === 'over' || this.phase === 'done' ? 'over' : 'playing';
  }

  /** Adds a player. Returns the seat index or null when full. */
  addSeat(conn: Conn, name: string, look: unknown, addr: string | undefined, league?: SeatInfo['league']): 0 | 1 | null {
    if (this.phase !== 'waiting') return null;
    const i = this.seats[0] ? (this.seats[1] ? null : 1) : 0;
    if (i === null) return null;
    this.seats[i] = {
      info: { name: clean(name), look, league: this.sealed ? undefined : league,
        addr: !this.sealed && typeof addr === 'string' && /^0x[0-9a-fA-F]{40}$/.test(addr) ? addr : undefined, online: true, ready: false },
      token: randomBytes(16).toString('hex'), conn, q: [], last: { ...IDLE_INPUT }, ack: 0, want: 1, calm: 0, over: 0, hungry: false, starveN: 0, silentT: 0, away: false,
      applied: [], sentApplied: 0, offlineT: 0, rematch: false, msgs: 0, differ: new SnapDiffer(),
    };
    if (this.seats[0] && this.seats[1]) this.pairing++;
    this.broadcastLobby();
    return i;
  }

  resume(conn: Conn, token: string): 0 | 1 | null {
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && s.token === token) {
        // A replacement socket can arrive before the old connection's close event.
        if (this.sealed && this.phase === 'waiting' && s.conn !== conn) { this.cancelSetup(); return null; }
        if (s.conn && s.conn !== conn) s.conn.close();
        s.conn = conn;
        s.info.online = true;
        s.offlineT = 0;
        s.away = false;
        s.silentT = 0;
        s.q = [];
        this.sendLobby(i);
        this.broadcast({ t: 'peer', seat: i, online: true, graceS: 0 });
        this.sendState(i);
        return i;
      }
    }
    return null;
  }

  /** Brings a (returning) seat to the current state. */
  private sendState(i: 0 | 1): void {
    // An expired game must not restart the draft or settlement on the reconnecting client.
    if (this.lastOver) { this.send(i, this.lastOver); return; }
    const m = this.match;
    if (this.sealed && this.boundId && !m) this.send(i, { t: 'bound', id: this.boundId });
    if (!m || this.phase === 'waiting') return;
    this.send(i, { t: 'match', key: this.matchKey(), seed: this.seed, matchN: this.matchN });
    if (this.sealed) this.send(i, { t: 'bound', id: this.boundId });
    // A drop can span the end and the next battle's intro. Deliver the report before replacing the predictor.
    if (this.lastEnd) this.send(i, this.lastEnd);
    if (this.lastRound) this.send(i, this.lastRound);
    if (this.sealed) for (const r of this.reports) {
      if (r.sigs[0] && r.sigs[1]) this.send(i, { t: 'signed', n: r.n, sigs: [...r.sigs] });
    }
    if (this.phase === 'draft' || this.phase === 'drafted') {
      // Rounds 4/5 advance straight into a public choice. A commitment confirms that the previous
      // reply arrived. D5 has no commitments, so NetSession deduplicates this slot-free reply.
      const key = secretKey(m.round);
      if (m.doubleDraft && this.isPublic() && key && !this.commits[i][key]) {
        this.send(i, { t: 'drafted', round: m.round, picks: null });
      }
      this.send(i, this.draftMsg(Math.max(1, ((this.phase === 'draft' ? DRAFT_S : GO_S) * HZ - this.timer) / HZ)));
      this.send(i, { t: 'locked', round: m.round, seats: [...this.draft.locks] });
      if (this.phase === 'drafted') this.send(i, this.draftedMsg());
    }
    if (this.fight && (this.phase === 'intro' || this.phase === 'fight' || this.phase === 'ending')) this.sendFight(i, true);
    if (this.phase === 'done') { this.send(i, { t: 'done', wins: [m.wins[0], m.wins[1]] }); if (this.resolved && !this.sealed) this.sendReveals(i); }
  }

  /** True if `conn` is the seat's current connection (a superseded socket's late messages are ignored). */
  owns(seat: 0 | 1, conn: Conn): boolean { return this.seats[seat]?.conn === conn; }

  drop(conn: Conn): void {
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && s.conn === conn) {
        s.conn = null;
        s.info.online = false;
        if (this.phase === 'waiting') {
          if (this.sealed) { this.cancelSetup(); return; }
          this.seats[i] = null;
          for (const o of this.seats) if (o) { o.info.ready = false; delete o.info.choice; }
          this.broadcastLobby();
          return;
        }
        this.broadcast({ t: 'peer', seat: i, online: false, graceS: RECONNECT_S });
      }
    }
  }

  empty(): boolean {
    return !this.seats.some((s) => s?.conn);
  }

  matchKey(): string { return `${this.code}-${this.matchN}`; }

  private cancelSetup(text = 'A player left the sealed invite. Create a new room to play.'): void {
    // Never reuse either consent, SDK account or pending match ID with a replacement player.
    this.phase = 'over';
    this.broadcast({ t: 'err', code: 'no-lobby', text });
    const old = this.seats;
    this.seats = [null, null];
    for (const seat of old) seat?.conn?.close();
  }

  private bothReady(): boolean {
    return this.seats.every(s => s?.conn && s.info.ready);
  }

  // ---------- messages ----------

  onMessage(seatIdx: 0 | 1, m: ClientMsg): void {
    const s = this.seats[seatIdx];
    if (!s) return;
    this.lastActive = Date.now();
    s.msgs++;
    switch (m.t) {
      case 'in': {
        if (!this.fight || m.n !== this.fight.n || !Array.isArray(m.i) || m.i.length > 8) return;
        s.silentT = 0;
        if (s.away) { s.away = false; s.info.online = true; s.offlineT = 0; this.broadcast({ t: 'peer', seat: seatIdx, online: true, graceS: 0 }); }
        const first = Number.isInteger(m.s) && m.s > 0 ? m.s : 0;
        if (!first || first > s.ack + 600) return; // no seq, or a jump far past anything this seat sent
        m.i.forEach((w, k) => {
          const seq = first + k;
          if (seq <= s.ack || s.q.some((x) => x.seq === seq)) return; // duplicate or already consumed
          if (isWireInput(w)) s.q.push({ seq, inp: unpackInput(w) });
        });
        s.q.sort((a, b) => a.seq - b.seq);
        if (s.q.length > MAX_QUEUE) s.q.splice(0, s.q.length - MAX_QUEUE);
        return;
      }
      case 'ready': {
        if (this.phase !== 'waiting' || s.info.ready) return;
        // Delayed consent for a previous rival cannot follow a replacement into a duel.
        // Legacy clients may still send an unversioned free Ready.
        if ((m.pairing !== undefined || (!this.sealed && m.choice)) && (!this.seats[1 - seatIdx] || m.pairing !== this.pairing)) {
          this.sendLobby(seatIdx);
          return;
        }
        if (this.sealed) {
          const peer = this.seats[1 - seatIdx];
          if (!peer?.conn || m.choice !== undefined || !isSealedAddress(m.sealedAddr) ||
              m.sealedAddr.toLowerCase() === peer.info.addr?.toLowerCase()) {
            this.send(seatIdx, { t: 'err', code: 'bad-msg', text: 'Both players need distinct D5 accounts and no league stake.' });
            return;
          }
          if (this.duelChallenges && !provesSeat(this.sealed, this.duelChallenges[seatIdx], m.duelProof, m.sealedAddr)) {
            this.send(seatIdx, { t: 'err', code: 'bad-msg', text: 'Duel account confirmation failed.' });
            return;
          }
          s.info.addr = m.sealedAddr;
          s.info.ready = true;
          this.broadcastLobby();
          return;
        }
        if (m.sealedAddr !== undefined || m.duelProof !== undefined) return;
        s.info.ready = true;
        if (typeof m.choice === 'number' && Number.isInteger(m.choice) && m.choice >= 0 && m.choice < 256) s.info.choice = m.choice;
        this.broadcastLobby();
        if (this.bothReady()) this.startMatch();
        return;
      }
      case 'dealt': {
        if (!this.sealed || this.phase !== 'waiting' || !this.bothReady() || !this.boundId || m.id !== this.boundId ||
          !Number.isInteger(m.seed) || m.seed < 0 || m.seed > 0xffffffff || this.deals[seatIdx] !== null) return;
        this.deals[seatIdx] = m.seed;
        const [a, b] = this.deals;
        if (a === null || b === null) return;
        if (a !== b) { this.cancelSetup('The public D5 deals disagree. The match cannot start.'); return; }
        this.startMatch(a);
        return;
      }
      case 'lock': this.onLock(seatIdx, m.round, m.slot); return;
      case 'commit': {
        if (this.sealed) return;
        // Clients commit on receipt of "drafted". In rounds 4/5 the public draft may already be open.
        if (!this.match || (this.phase !== 'draft' && this.phase !== 'drafted') ||
          typeof m.kind !== 'string' || m.kind !== secretKey(this.match.round) ||
          typeof m.c !== 'string' || !/^0x[0-9a-f]{64}$/.test(m.c)) return;
        if (!this.commits[seatIdx][m.kind]) this.commits[seatIdx][m.kind] = m.c;
        return;
      }
      case 'reveal': {
        if (this.sealed) return;
        if (this.phase !== 'done' || this.resolved || this.reveals[seatIdx] !== undefined) return;
        this.reveals[seatIdx] = validReveal(this.matchKey(), this.match!.pools, m, this.commits[seatIdx])
          ? { picks: m.picks, salt: m.salt } : null;
        if (this.reveals.every((r) => r !== undefined)) this.checkResult();
        return;
      }
      case 'go': this.onGo(seatIdx, m.round); return;
      case 'rematch': {
        if (this.sealed || this.phase !== 'done' || !this.resolved) return;
        // startMatch sends both looks before the next draft. Only the league can grant a crown.
        const look = validLook(m.look);
        if (look) s.info.look = { ...look, solarCrown: (s.info.look as Look | undefined)?.solarCrown === true };
        s.rematch = true;
        this.broadcast({ t: 'rematch', seats: [!!this.seats[0]?.rematch, !!this.seats[1]?.rematch] });
        if (this.seats[0]?.rematch && this.seats[1]?.rematch) this.startMatch();
        return;
      }
      case 'sign': {
        const rep = this.reports.find((r) => r.n === m.n);
        if (!rep || typeof m.sig !== 'string') return;
        if (this.sealed && (this.phase === 'over' || rep.sigs[seatIdx] ||
          boundIds.get(this.code) !== BigInt(this.boundId) || !contractSignature(m.sig))) return;
        const ok = s.info.addr ? verifyReportSig(rep, this.domain, m.sig, s.info.addr) : false;
        if (!ok) return;
        rep.sigs[seatIdx] = m.sig;
        this.broadcast({ t: 'signed', n: m.n, sigs: [...rep.sigs] });
        if (this.sealed && !this.signedNotified && this.reports.length === ROUNDS && this.reports.every(r => r.sigs.every(Boolean))) {
          this.signedNotified = true;
          this.onSealedSigned?.({
            id: this.boundId, players: [this.seats[0]!.info.addr!, this.seats[1]!.info.addr!], seed: this.seed,
            reports: this.reports.map(r => ({ round: r.n, winner: r.winner, killsHash: killsHash(r.kills) })),
          });
        }
        return;
      }
      case 'ping':
        this.send(seatIdx, { t: 'pong', c: m.c, srv: Date.now() });
        return;
      case 'bind': {
        // Once per match, by the host (A1: seat A calls createPvP). Signatures over the placeholder id are dropped.
        if (seatIdx !== 0 || this.boundId || typeof m.id !== 'string' || !/^[0-9]{1,78}$/.test(m.id)) return;
        if (this.sealed && (this.phase !== 'waiting' || !this.bothReady() || m.id.startsWith('0') || BigInt(m.id) >= (1n << 256n))) return;
        this.boundId = m.id;
        if (!this.sealed) boundIds.set(this.code, BigInt(m.id));
        for (const r of this.reports) r.sigs = [null, null];
        this.broadcast({ t: 'bound', id: m.id });
        return;
      }
      case 'leave':
        if (this.sealed && this.phase === 'waiting') { this.cancelSetup(); return; }
        if (this.phase === 'waiting') { this.seats[seatIdx] = null; for (const o of this.seats) if (o) { o.info.ready = false; delete o.info.choice; } this.broadcastLobby(); return; }
        this.forfeit(seatIdx);
        return;
    }
  }

  // ---------- match ----------

  private startMatch(publicSeed?: number): void {
    for (const s of this.seats) if (s) s.rematch = false;
    if (this.sealed) {
      this.domain.contract = this.sealed;
      boundIds.set(this.code, BigInt(this.boundId));
    } else {
      // A regular rematch needs a new bind. Its signing domain remains the zero-address test domain.
      this.boundId = '';
      boundIds.delete(this.code);
    }
    this.lastEnd = null;
    this.lastRound = null;
    this.lastOver = null;
    this.matchN++;
    this.seed = publicSeed ?? this.seedOverride ?? randomInt(2 ** 31);
    this.ledger = this.sealed ? sealedLedger(this.seed) : new PublicLedger();
    this.track = new BattleTrack(this.seed);
    this.reports = [];
    this.commits = [{}, {}];
    this.reveals = [undefined, undefined];
    this.resolved = false;
    this.battle = [0, 0];
    this.roundBattles = [];
    this.roundWords = [];
    this.fight = null;
    this.match = null;
    this.phase = 'starting';
    if (this.sealed) this.onSealedStart?.();
    else this.onMatchStart?.();
    for (const s of this.seats) if (s) delete s.info.choice;
    this.broadcastLobby();
    this.broadcast({ t: 'match', key: this.matchKey(), seed: this.seed, matchN: this.matchN });
    if (this.sealed) this.broadcast({ t: 'bound', id: this.boundId });
    const n = this.matchN;
    void Match.create({ seed: this.seed, ledger: this.ledger, bots: [false, false], remote: [0, 1] }).then((m) => {
      if (this.matchN !== n || this.phase !== 'starting') return;
      this.match = m;
      this.openDraft();
    });
  }

  private draftMsg(deadlineS: number): Extract<ServerMsg, { t: 'draft' }> {
    const m = this.match!;
    const shown = m.shown();
    if (this.sealed && !this.isPublic()) shown.fill('');
    return { t: 'draft', round: m.round, category: m.category, shown, deadlineS };
  }
  private isPublic(): boolean {
    const c = this.match!.category;
    return c === 'upgrade' || c === 'curse';
  }
  private draftedMsg(): Extract<ServerMsg, { t: 'drafted' }> {
    const p = this.draft.picks;
    return { t: 'drafted', round: this.match!.round, picks: this.isPublic() ? [p[0] ?? null, p[1] ?? null] : null };
  }

  private openDraft(): void {
    this.phase = 'draft';
    this.timer = 0;
    this.draft = { locks: [false, false], picks: [undefined, undefined], goes: [false, false] };
    this.broadcast(this.draftMsg(DRAFT_S));
  }

  private onLock(seat: 0 | 1, round: number, slot: number | null | undefined): void {
    const m = this.match;
    if (!m || this.phase !== 'draft' || round !== m.round || this.draft.locks[seat]) return;
    if (this.sealed && !this.isPublic() && slot !== undefined) return;
    const n = m.shown().length;
    const cat = m.category;
    if (cat === 'upgrade') {
      if (slot !== null && !(Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < n)) return;
      this.draft.picks[seat] = slot ?? null;
    } else if (cat === 'curse') {
      if (!(Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < n)) return;
      this.draft.picks[seat] = slot as number;
    } // a secret draft keeps no value even if one was sent
    this.draft.locks[seat] = true;
    this.broadcast({ t: 'locked', round, seats: [...this.draft.locks] });
    if (this.draft.locks[0] && this.draft.locks[1]) {
      this.phase = 'drafted';
      this.timer = 0;
      this.broadcast(this.draftedMsg());
      // A shared intermission has a second, public choice before anyone starts the countdown.
      if (m.doubleDraft && !this.isPublic()) this.closeDraft();
    }
  }

  private onGo(seat: 0 | 1, round: number): void {
    const m = this.match;
    if (!m || this.phase !== 'drafted' || round !== m.round || this.draft.goes[seat]) return;
    this.draft.goes[seat] = true;
    if (this.draft.goes[0] && this.draft.goes[1]) this.closeDraft();
  }

  private closeDraft(): void {
    const m = this.match!;
    this.phase = 'between';
    const picks: [number | null | undefined, number | null | undefined] = this.isPublic() ? [this.draft.picks[0] ?? null, this.draft.picks[1] ?? null] : [undefined, undefined];
    const n = this.matchN;
    void m.draft(picks).then(() => { if (this.matchN === n && this.phase === 'between') { if (m.phase === 'draft') this.openDraft(); else this.startBattle(); } })
      .catch((err) => console.error(`[room ${this.code}] draft failed`, err));
  }

  private verdict(winner: 0 | 1 | null, reason: RoomVerdict['reason']): void {
    if (this.resolved) return;
    this.resolved = true;
    this.onVerdict?.({ winner, reason, rounds: this.reports.length });
  }

  /** Called once both seats replied, or the reveal window expired. The clients never send a winner. */
  private checkResult(): void {
    const [a, b] = this.reveals;
    if (!a || !b) { this.abort(a ? 0 : b ? 1 : null); return; }
    const m = this.match!;
    if (this.reports.length !== ROUNDS) { this.abort(null); return; }
    const fights = this.reports.map((r) => ({ round: r.n, words: r.kills }));
    void replayPvp(this.seed, m.pools, [a.picks, b.picks], fights,
      { wins: m.wins, lastRoundWinner: m.roundWinners[ROUNDS - 1] }).then((result) => {
        this.sendReveals();
        this.verdict(result.winner, 'settled');
      }, () => this.abort(null));
  }

  /** Each seat gets only the other's verified opening, including on reconnect. */
  private sendReveals(only?: 0 | 1): void {
    const [a, b] = this.reveals;
    if (!a || !b) return;
    for (const i of [0, 1] as const) {
      if (only !== undefined && only !== i) continue;
      const o = (1 - i) as 0 | 1;
      this.send(i, { t: 'reveal', picks: this.reveals[o]!.picks, salt: this.reveals[o]!.salt, commits: { ...this.commits[o] } });
    }
  }

  score(): Score {
    const w = this.match?.wins ?? [0, 0];
    return { rounds: [w[0], w[1]], battle: [...this.battle] };
  }

  private startBattle(): void {
    const m = this.match!;
    const n = m.nextBattleNumber;
    const t = this.track!.battle(n);
    const stats: [Stats, Stats] = [m.statsOf(0), m.statsOf(1)];
    const world = makeBattleWorld(t.map, [structuredClone(stats[0]), structuredClone(stats[1])], t.seed, n);
    // Warm the drop-reach cache during the intro (an 18 ms BFS per spawn would otherwise land inside a fight tick).
    for (const sp of t.map.spawns) hopDistances(world.map, Math.floor(sp.x / TILE), Math.floor(sp.y / TILE));
    this.fight = { n, round: m.round, world: t.world, map: t.map, seed: t.seed, stats, newWorld: t.newWorld, worldN: t.worldN, sim: world, template: t.map, crate0: crateStartOf(world), tick: 0, deathTick: -1, timedOut: false, ev: [], reachSent: null };
    for (const s of this.seats) if (s) { s.q = []; s.ack = 0; s.last = { ...IDLE_INPUT }; s.hungry = false; s.over = 0; s.applied = []; s.sentApplied = 0; s.differ.reset(); s.silentT = 0; }
    this.phase = 'intro';
    this.timer = 0;
    for (const i of [0, 1] as const) this.sendFight(i, false);
  }

  private cards(): [string[], string[]] {
    const m = this.match!;
    return [0, 1].map((s) => [...m.upgrades[s], ...(m.curse[s] ? [m.curse[s] as string] : [])]) as [string[], string[]];
  }

  private sendFight(i: 0 | 1, resume: boolean): void {
    const f = this.fight!;
    this.send(i, {
      t: 'fight', n: f.n, round: f.round, worldId: f.world.id, map: f.map.name, seed: f.seed, stats: f.stats,
      cards: this.cards(), score: this.score(), introS: resume ? 0 : INTRO_S,
      newWorld: f.newWorld, worldN: f.worldN, ...(resume ? { at: this.seats[i]!.applied.length } : {}),
    });
    if (resume) {
      const s = this.seats[i]!;
      s.sentApplied = 0; // resend the whole applied-input log with the next snapshot
      // the resumed client starts a new Predictor (seq from 1): restart this seat's input sequence with it
      // and never repeat the old connection's held input: the seat stands idle until the new inputs arrive
      s.ack = 0; s.q = []; s.hungry = false; s.starveN = 0; s.last = { ...IDLE_INPUT, aim: s.last.aim, crouch: false };
      s.differ.reset(); // and a full state
    }
  }

  private forfeit(loser: 0 | 1): void {
    if (this.phase === 'over' || this.phase === 'done' || this.phase === 'waiting') return;
    const winner = loser === 0 ? 1 : 0;
    const peer = this.seats[winner];
    this.abort(peer?.conn && !peer.away ? winner : null);
  }

  private abort(winner: 0 | 1 | null): void {
    // The legacy over packet always carries a seat, even when both disappeared. Only the verdict grants cups.
    this.phase = 'over';
    this.reveals = [undefined, undefined];
    this.lastOver = { t: 'over', winner: winner ?? 0, score: this.score(), reason: 'forfeit' };
    this.broadcast(this.lastOver);
    if (this.sealed) return;
    const eligible = winner !== null && this.reports.length > 0 && this.reports.every(({ n }) => {
      const key = secretKey(n);
      return !key || this.commits[winner][key];
    });
    if (eligible) this.verdict(winner, 'forfeit');
    else this.verdict(null, 'void');
  }

  // ---------- 60 Hz ----------

  tick(): void {
    if (this.phase === 'done') {
      // Leave time for the final replay and a reconnect. Once both players have signed,
      // their SDKs can finish settlement independently of the room and this timer.
      if (this.sealed) {
        if (!this.signedNotified && ++this.timer >= 2 * RECONNECT_S * HZ) this.abort(null);
      } else if (!this.resolved && this.reveals.includes(undefined) && ++this.timer >= RECONNECT_S * HZ) this.checkResult();
      return;
    }
    // Reconnect grace: the match freezes while a seat is offline; after RECONNECT_S the other seat wins.
    let offline = false;
    for (const i of [0, 1] as const) {
      const s = this.seats[i];
      if (s && (!s.conn || s.away) && this.phase !== 'waiting' && this.phase !== 'over') {
        offline = true;
        if (++s.offlineT > RECONNECT_S * HZ) { this.forfeit(i); return; }
      }
    }
    if (offline && (this.phase === 'fight' || this.phase === 'ending' || this.phase === 'intro')) return;
    if (this.phase === 'fight') {
      for (const i of [0, 1] as const) {
        const s = this.seats[i];
        if (s && s.conn && !s.away && ++s.silentT > AWAY_S * HZ) {
          s.away = true; s.info.online = false;
          this.broadcast({ t: 'peer', seat: i, online: false, graceS: RECONNECT_S });
        }
      }
    }
    if (!offline) this.timer++;
    if (this.phase === 'intro' && this.timer >= INTRO_S * HZ) { this.phase = 'fight'; this.timer = 0; }
    else if (this.phase === 'fight' || this.phase === 'ending') this.stepFight();
    else if (this.phase === 'draft' && this.timer >= DRAFT_S * HZ) {
      if (!this.draft.locks.some(Boolean)) this.abort(null);
      else this.forfeit(this.draft.locks[0] ? 1 : 0);
    }
    else if (this.phase === 'drafted' && this.timer >= GO_S * HZ) {
      this.closeDraft();
    }
  }

  private takeInput(s: Seat, idx: 0 | 1): PlayerInput {
    // Adaptive jitter buffer. `want` = target queue depth in ticks (1..MAX_WANT). A starved tick repeats the held
    // input and raises `want`; a queue above target is drained by consuming 2 inputs in one tick; `want` falls
    // back after 5 s without starvation. Lower depth = less delay before the opponent sees the input.
    if (++s.calm > 300 && s.want > 1) { s.want--; s.calm = 0; }
    let n = 1;
    if (s.q.length > s.want + 1) s.over = 30;
    else if (s.q.length === s.want + 1) s.over++;
    else s.over = 0;
    if (s.over >= 30) { n = 2; this.stats.skipped++; if (s.q.length <= s.want + 2) s.over = 0; }
    let cur: PlayerInput | null = null;
    for (let k = 0; k < n && s.q.length; k++) {
      const r = s.q.shift()!;
      // merge the edge flag of a skipped input so a jump press is never lost
      cur = cur ? { ...r.inp, jumpPressed: cur.jumpPressed || r.inp.jumpPressed } : r.inp;
      s.ack = r.seq;
      this.onApply?.(idx, r.seq, this.fight!.tick + 1, r.inp);
    }
    if (cur) { s.last = cur; s.hungry = false; s.starveN = 0; }
    else {
      // Starved: repeat the held input without a new edge. After STALE_TICKS without input (tab hidden, phone
      // locked, connection stalled) the seat goes idle, so a held run/fire never continues on its own.
      s.last = ++s.starveN > STALE_TICKS ? { ...IDLE_INPUT, aim: s.last.aim, crouch: false } : { ...s.last, jumpPressed: false };
      this.stats.starved++;
      // one step deeper per starvation episode (not per starved tick); no stall before the first input arrives
      if (s.ack > 0 && !s.hungry) s.want = Math.min(s.want + 1, MAX_WANT);
      s.hungry = true;
      s.calm = 0;
    }
    return s.last;
  }

  private stepFight(): void {
    const f = this.fight!;
    const t0 = performance.now();
    const ins = [this.takeInput(this.seats[0]!, 0), this.takeInput(this.seats[1]!, 1)] as [PlayerInput, PlayerInput];
    this.seats[0]!.applied.push(packInput(ins[0]));
    this.seats[1]!.applied.push(packInput(ins[1]));
    const ev = step(f.sim, ins);
    f.tick++;
    if (ev.length) f.ev.push(...ev);
    const ms = performance.now() - t0;
    this.stats.ticks++; this.stats.stepMs += ms; if (ms > this.stats.maxStepMs) this.stats.maxStepMs = ms;
    if (f.deathTick < 0 && f.sim.players.some((p) => !p.alive)) { f.deathTick = f.tick; this.phase = 'ending'; }
    if (f.tick % this.snapEvery === 0) this.snapshot();
    // No kill within the battle timeout: the battle ends now (more HP wins, a tie scores nothing and is replayed).
    if (this.phase === 'fight' && f.tick >= Math.round(this.battleTimeoutS * HZ)) { f.timedOut = true; this.finishFight(); return; }
    if (this.phase === 'ending' && f.tick - f.deathTick >= END_S * HZ) this.finishFight();
  }

  private snapshot(): void {
    const f = this.fight!;
    const withReach = f.sim.reach !== null && f.sim.reach !== f.reachSent;
    if (withReach) f.reachSent = f.sim.reach;
    const w = encodeWorld(f.sim, f.template, f.crate0, withReach);
    const ev = f.ev;
    f.ev = [];
    for (const i of [0, 1] as const) {
      const s = this.seats[i]!, o = this.seats[1 - i]!;
      if (!s.conn) continue;
      const from = s.sentApplied;
      // A resumed seat (sentApplied reset to 0) also needs the full reach table.
      const ww = from === 0 && f.sim.reach && !withReach ? encodeWorld(f.sim, f.template, f.crate0, true) : w;
      const msg: ServerMsg = { t: 's', n: f.n, k: f.tick, a: s.ack, ri: o.applied.slice(from), mi: s.applied.slice(from) };
      if (!this.delta) s.differ.reset();
      const out = s.differ.next(ww);
      if (out.d) msg.d = out.d; else msg.w = out.w;
      if (ev.length) msg.ev = ev;
      s.sentApplied = s.applied.length;
      this.send(i, msg);
    }
  }

  private finishFight(): void {
    const f = this.fight!;
    const m = this.match!;
    if (f.tick % this.snapEvery !== 0) this.snapshot(); // the last ticks' inputs must reach both logs before `end`
    const points = battlePoints(f.sim);
    this.battlesPlayed++;
    const winner = battleWinner(points);
    const report = buildReport(this.code, f.n, f.sim, f.tick, f.template, f.crate0, winner);
    const records = f.sim.kills.map((r) => ({ ...r }));
    this.roundBattles.push(f.n);
    this.roundWords.push(...report.kills);
    this.phase = 'between';
    this.timer = 0;
    const n = this.matchN;
    void m.recordBattle({ records, points }).then((roundWinner) => {
      if (this.matchN !== n || this.phase !== 'between') return;
      if (roundWinner === null) { this.battle[0] += points[0]; this.battle[1] += points[1]; }
      else this.battle = [0, 0];
      this.lastEnd = { t: 'end', n: f.n, round: f.round, winner, points, timeout: f.timedOut, records, k: f.tick, score: this.score(), report, log: [this.seats[0]!.applied, this.seats[1]!.applied] };
      this.broadcast(this.lastEnd);
      if (roundWinner === null) { this.startBattle(); return; }
      let words = this.roundWords;
      if (words.length > MAX_KILLS) { console.warn(`[room ${this.code}] round ${f.round}: ${words.length} kill words, cut to ${MAX_KILLS}`); words = words.slice(0, MAX_KILLS); }
      const rep: Signed = { ...roundReport(this.code, f.round, roundWinner, words), sigs: [null, null] };
      this.reports.push(rep);
      this.lastRound = { t: 'round', round: f.round, winner: roundWinner, wins: [m.wins[0], m.wins[1]], battles: [...this.roundBattles], report: roundReport(this.code, f.round, roundWinner, words) };
      this.broadcast(this.lastRound);
      this.roundBattles = [];
      this.roundWords = [];
      if (m.phase === 'settle') {
        // Only regular rooms enter the reveal window. D5 clients can continue signing after the final battle.
        this.phase = 'done';
        this.timer = 0;
        this.broadcast({ t: 'done', wins: [m.wins[0], m.wins[1]] });
        return;
      }
      this.track!.nextRound();
      this.openDraft();
    }).catch((err) => console.error(`[room ${this.code}] battle booking failed`, err));
  }

  // ---------- send ----------

  private lobbyMsg(i: 0 | 1): ServerMsg {
    const s = this.seats[i]!;
    const pairing = this.seats[0] && this.seats[1] ? this.pairing : undefined;
    return { t: 'lobby', code: this.code, seat: i, token: s.token, pairing, seats: [this.seats[0]?.info ?? null, this.seats[1]?.info ?? null],
      state: this.state(), ...(this.sealed ? { sealed: this.sealed } : {}),
      ...(this.sealed && this.duelChallenges ? { duelChallenge: this.duelChallenges[i] } : {}) };
  }
  private sendLobby(i: 0 | 1): void {
    if (this.seats[i]) this.send(i, this.lobbyMsg(i));
  }
  private broadcastLobby(): void {
    this.sendLobby(0);
    this.sendLobby(1);
  }
  send(i: 0 | 1, m: ServerMsg): void {
    const c = this.seats[i]?.conn;
    if (!c) return;
    c.send(m);
    this.stats.msgsOut++;
  }
  broadcast(m: ServerMsg): void {
    this.send(0, m);
    this.send(1, m);
  }
}

function clean(name: unknown): string {
  return String(name ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 16) || 'Player';
}
