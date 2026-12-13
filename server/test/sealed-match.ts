// In-process duel, no socket, RPC, persistent account, sponsor or chain writes.
// Run from server/ with node --import tsx test/sealed-match.ts.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { ChainLedger, type LedgerClient } from '../../game/src/chain/chain-ledger';
import { SealedDuel, type SealedClient } from '../../game/src/chain/sealed-duel';
import { CARDS, killsHash, publicDeals, reportDomain, reportTypes, secretPools } from '../../game/src/chain/sdk/blindfight';
import { Emitter } from '../../game/src/chain/sdk/events';
import { FlowModel } from '../../game/src/flow/model';
import type { ClientMsg, DraftCat, ServerMsg } from '../../game/src/net/protocol';
import { BattleTrack, flipPair, flipRecord } from '../../game/src/net/pvp';
import { NetSession } from '../../game/src/net/session';
import { addressOf, boundIds, newBurner, signDigest, typedDigest } from '../../game/src/net/sign';
import { Bot, BOT_PRESETS } from '../../game/src/sim/bot';
import { DT } from '../../game/src/sim/constants';
import { IDLE_INPUT } from '../../game/src/sim/world';
import { Room, type Conn } from '../src/room';

type Seat = 0 | 1;
type Hex = `0x${string}`;
const seats = [0, 1] as const;
const game = ('0x' + 'd5'.repeat(20)) as Hex;
const id = String(2n ** 64n + 13n), seed = 0xf1234567;
const expected = [1, 2, 3, 4, 5, 6];
const publicDeal = publicDeals(seed);
const challenge = () => '0x' + randomBytes(32).toString('hex');
const cards = (kind: keyof typeof CARDS.ids, slots: number[]) =>
  slots.map(index => ({ index, id: CARDS.ids[kind][index] }));

// The only stand-in is the SDK boundary. Each port owns its own disposable signer and private deals.
// No raw packets, signatures, addresses or private cards are included in assertions or diagnostics.
class LocalPort implements SealedClient, LedgerClient {
  private readonly key = newBurner();
  readonly address = addressOf(this.key) as Hex;
  readonly events = new Emitter();
  readonly onAny = this.events.onAny.bind(this.events);
  readonly picks: number[] = [];
  readonly reports: number[] = [];
  readonly signed: number[] = [];
  finalized = 0;
  mode: 'pvp' | undefined;
  matchId: string | undefined;
  constructor(readonly seat: Seat, private room: Room) {}
  prewarm() { return { jobId: null }; }
  createMatch(): never { throw new Error('Unexpected bot match'); }
  retry() { return false; }
  retrySettlement(): never { throw new Error('Unexpected retry'); }
  jobs() { return []; }
  proof(value: string, contract = game) {
    const hash = typedDigest(
      { name: 'BlindFight Duel', version: '1', chainId: 11155111, verifyingContract: contract },
      'DuelSeat', { DuelSeat: [{ name: 'challenge', type: 'bytes32' }] }, { challenge: value });
    return signDigest(hash, this.key);
  }

  private created() {
    this.mode = 'pvp';
    this.matchId = id;
    this.events.emit('match.created', { matchId: id, hash: '0x', block: 1 });
    return { jobId: null };
  }
  createPvpMatch(peer: Hex) {
    assert.ok(this.seat === 0 && this.room.seats[1]?.info.addr === peer);
    return this.created();
  }
  joinPvpMatch(matchId: string) {
    assert.ok(this.seat === 1 && matchId === id && this.room.boundId === id);
    return this.created();
  }
  async verifyPvpMatch(matchId: string, pair: readonly [Hex, Hex], state: 'waiting' | 'active') {
    return matchId === id && (state === 'active' ? this.mode === 'pvp' : !this.mode) &&
      seats.every(i => pair[i] === this.room.seats[i]?.info.addr);
  }
  deal() {
    const s = secretPools(321 + this.seat);
    this.events.emit('deals.secretReady', {
      vuln: cards('vulnerability', s.vulnerability), mission: cards('mission', s.mission),
      vuln2: cards('vulnerability', s.vuln2), mission2: cards('mission', s.mission2),
      intrigue: cards('intrigue', s.intrigue),
    });
    this.events.emit('deals.publicReady', {
      seed, upgrade3: cards('upgrade', publicDeal.upgrade3), upgrade5: cards('upgrade', publicDeal.upgrade5),
      curse: cards('curse', publicDeal.curse),
    });
  }
  submitPick(round: number, slot: number) {
    assert.ok(Number.isInteger(slot) && slot >= 0 && slot < 4);
    this.picks.push(round);
    return { jobId: null };
  }
  async signReport(n: number, winner: number, words: readonly unknown[]) {
    this.signed.push(n);
    // Build the D5 message independently of the room's lobby -> match binding.
    const digest = typedDigest(reportDomain(11155111, game), 'FightReport', { FightReport: [...reportTypes.FightReport] },
      { matchId: BigInt(id), round: n, winner, killsHash: killsHash(words as number[]) });
    return signDigest(digest, this.key) as Hex;
  }
  submitReport(n: number, winner: number, words: readonly unknown[], sigs?: { a: Hex; b: Hex }) {
    const r = this.room.reports[n - 1];
    assert.ok(r && r.n === n && r.winner === winner && words.length === r.kills.length &&
      words.every((w, i) => w === r.kills[i]) && !!sigs && r.sigs[0] === sigs.a && r.sigs[1] === sigs.b);
    this.reports.push(n);
    return { jobId: null };
  }
  finalize() {
    assert.deepEqual(this.reports, expected);
    this.finalized++;
    return { jobId: null };
  }
}

test('each seat sees its own challenge and proves it on the configured game before ready', () => {
  const room = new Room('PAIR42', game);
  const ports = seats.map(i => new LocalPort(i, room));
  const pair: [string, string] = [challenge(), challenge()];
  let failed = 0;
  const seen = [false, false];
  for (const seat of seats) {
    if (seat === 1) room.duelChallenges = pair;
    room.addSeat({ close() {}, send(m) {
      if (m.t === 'err') failed++;
      if (m.t !== 'lobby' || !m.seats.every(Boolean)) return;
      assert.ok(m.duelChallenge === pair[seat] && !JSON.stringify(m).includes(pair[1 - seat]));
      assert.ok(!('duelProof' in m) && !m.seats.some(s => s && ('duelProof' in s || 'duelChallenge' in s)));
      seen[seat] = true;
    } }, 'Player', undefined, undefined);
  }
  assert.ok(seen.every(Boolean));
  const ready = (seat: Seat, duelProof?: string) =>
    room.onMessage(seat, { t: 'ready', sealedAddr: ports[seat].address, duelProof });
  const wrongDomain = ('0x' + '12'.repeat(20)) as Hex;
  const rejects = [undefined, 'bad', ports[0].proof(pair[1]), ports[1].proof(pair[0]),
    ports[0].proof(pair[0], wrongDomain), ports[0].proof(challenge())];
  for (const proof of rejects) {
    ready(0, proof);
    assert.ok(!room.seats[0]!.info.ready && room.seats[0]!.info.addr === undefined);
  }
  assert.equal(failed, rejects.length);
  for (const seat of seats) ready(seat, ports[seat].proof(pair[seat]));
  assert.ok(room.seats.every(s => s?.info.ready));
  assert.equal(room.matchN, 0);
});

test('two sealed clients replay and co-sign all six real Room rounds before local settlement', async t => {
  const room = new Room('DUEL42', game);
  room.snapEvery = 6;
  room.seedOverride = 1; // A room seed must never displace the agreed D5 public deal.
  let leagueCalls = 0;
  room.onMatchStart = room.onVerdict = () => { leagueCalls++; };
  const ranked: Extract<ServerMsg, { t: 'cups' }> = {
    t: 'cups', matchId: 'd5:' + createHash('sha256').update('11155111/' + game + '/' + id).digest('hex'),
    award: { season: '2026-12', delta: 10, cups: 10, clan: null, clanDelta: 0, result: 'win', reason: 'settled' },
  };
  const pair: [string, string] = [challenge(), challenge()];
  let starts = 0, receipts = 0, relayed = 0;
  room.onSealedStart = () => { starts++; };
  room.onSealedSigned = ev => {
    receipts++;
    assert.equal(relayed, 12);
    assert.ok(ev.id === id && ev.seed === seed && ev.players.every((p, i) => p === room.seats[i]?.info.addr));
    assert.deepEqual(Object.keys(ev).sort(), ['id', 'players', 'reports', 'seed']);
    assert.equal(ev.reports.length, 6);
    for (const [i, r] of ev.reports.entries()) {
      assert.deepEqual(Object.keys(r).sort(), ['killsHash', 'round', 'winner']);
      assert.ok(r.round === i + 1 && r.winner === room.reports[i].winner && r.killsHash === killsHash(room.reports[i].kills));
    }
  };
  let now = 0, failed = false;
  const queue: (() => void)[] = [];
  function pump() {
    // Serialise even in-process. Server mutation of a seat, score, applied log or signature pair
    // cannot retroactively alter a packet that has already left the room.
    while (queue.length) queue.shift()!();
    assert.ok(!failed, 'A client rejected the duplex exchange');
  }
  async function sync() {
    do { pump(); await flush(); } while (queue.length);
    assert.ok(!failed, 'A coordinator rejected the duel');
  }

  const clients = seats.map(me => {
    const port = new LocalPort(me, room);
    const track = new BattleTrack(seed);
    const seen = { drafts: [] as string[], publicLocks: 0, privateLocks: 0, go: [] as number[], verified: [] as number[],
      signed: [] as number[], done: 0, sentSigns: 0, lastRound: 1, awards: [] as string[] };
    let model: FlowModel, bot: Bot;
    let offer: { round: number; category: DraftCat; shown: string[] } | undefined;
    let ack: { round: number; picks: [number | null, number | null] | null } | undefined;
    const duel = new SealedDuel(port, me, game, {
      send: msg => session.sendSealed(msg), fail: () => { failed = true; },
    });
    const ledger = new ChainLedger({ address: game }, { client: async () => port, duel });
    const conn: Conn = { close() {}, send(msg) {
      if (msg.t === 'signed' && msg.sigs.every(Boolean)) relayed++;
      const frame = JSON.parse(JSON.stringify(msg)) as ServerMsg;
      queue.push(() => {
        assert.ok(!['err', 'over', 'reveal', 'rematch'].includes(frame.t));
        session.handle(frame, now);
      });
    } };
    const transmit = (msg: ClientMsg) => {
      const frame = JSON.parse(JSON.stringify(msg)) as ClientMsg;
      queue.push(() => {
        assert.ok(['create', 'join', 'ready', 'bind', 'dealt', 'lock', 'go', 'in', 'ping', 'sign'].includes(frame.t));
        if (frame.t === 'create' || frame.t === 'join') {
          assert.ok(frame.t === 'create' ? frame.sealed && me === 0 : frame.code === room.code && me === 1);
          if (frame.t === 'join') room.duelChallenges = pair;
          assert.equal(room.addSeat(conn, frame.name, frame.look, frame.addr), me);
          return;
        }
        if (frame.t === 'ready') assert.ok(frame.sealedAddr === port.address && !!frame.duelProof && !('choice' in frame));
        if (frame.t === 'dealt') assert.ok(frame.id === id && frame.seed === seed);
        if (frame.t === 'lock') {
          const pub = offer?.category === 'upgrade' || offer?.category === 'curse';
          assert.ok(offer && offer.round === frame.round && room.phase === 'draft' && room.match?.category === offer.category);
          if (pub) { assert.equal(frame.slot, me); seen.publicLocks++; }
          else { assert.ok(Object.keys(frame).length === 2 && !('slot' in frame)); seen.privateLocks++; }
        }
        if (frame.t === 'go') { assert.ok(room.phase === 'drafted'); seen.go.push(frame.round); }
        if (frame.t === 'sign') {
          assert.ok(seen.verified.includes(frame.n) && port.signed.includes(frame.n) && frame.hash === '');
          seen.sentSigns++;
        }
        room.onMessage(me, frame);
      });
    };

    // An ordinary signer exists in production too. It must never sign on behalf of the SDK account.
    const key = newBurner();
    const session: NetSession = new NetSession(transmit, {
      lobby: (code, seat, peers, address) => {
        assert.ok(code === room.code && seat === me && address === game && peers.every(p => !p?.league));
        if (peers[0]?.ready && peers[1]?.ready) duel.pair([peers[0].addr!, peers[1].addr!]);
      },
      bound: value => duel.bound(value),
      match: (_key, value) => {
        assert.ok(value === seed && duel.accepts(value));
        model = new FlowModel('', value, { ledger });
      },
      draft: (round, category, shown) => {
        offer = { round, category, shown };
        seen.drafts.push(round + '/' + category);
      },
      drafted: (round, picks) => { assert.ok(!ack); ack = { round, picks }; },
      fight: info => {
        if (info.round !== seen.lastRound) { track.nextRound(); seen.lastRound = info.round; }
        const stage = track.battle(info.n);
        assert.ok(info.map.name === stage.map.name && info.worldId === stage.world.id && info.seed === stage.seed);
        bot = new Bot(me, 1000 + info.n * 2 + me, me ? BOT_PRESETS.normal : BOT_PRESETS.hard);
      },
      end: e => {
        const b = { records: e.records.map(r => flipRecord(r, me)), points: flipPair(e.points, me) };
        void model.recordBattle(b, e.round).then(() => {
          if (model.match?.phase === 'settle') return model.match.settle();
        }).catch(() => { failed = true; });
      },
      verifiedReport: r => { seen.verified.push(r.n); duel.verified(r); },
      signed: (n, sigs) => {
        if (sigs.every(Boolean)) seen.signed.push(n);
        duel.signed(n, sigs);
      },
      // Deliberately early. The SDK still needs both signatures from round six.
      done: () => { seen.done++; room.send(me, ranked); },
      cups: frame => { seen.awards.push(frame.award.result); },
      error: () => { failed = true; },
    }, { key, addr: addressOf(key) });

    return {
      port, session, ledger, seen, get model() { return model; },
      lock() {
        const m = model.match!;
        assert.ok(offer && offer.round === m.round && offer.category === m.category);
        const pub = m.category === 'upgrade' || m.category === 'curse';
        if (pub) assert.deepEqual(offer.shown, m.shown());
        else assert.ok(m.shown().every(Boolean) && offer.shown.length === m.shown().length && offer.shown.every(x => x === ''));
        session.lock(m.round, pub ? me : undefined);
      },
      async accept() {
        const m = model.match!, round = m.round, cat = m.category;
        assert.ok(ack && ack.round === round);
        if (cat === 'upgrade' || cat === 'curse') {
          assert.ok(ack.picks && ack.picks[me] === me);
          await m.draft([me, ack.picks[1 - me]]);
        } else {
          assert.ok(ack.picks === null);
          if (round !== 3) model.lockSecret(cat, round);
          await m.draft([(round + me) % m.shown().length, undefined]);
          assert.equal(port.picks.at(-1), round === 3 ? 2 : round);
        }
        ack = undefined;
        // Rounds four through six have another draft, and no intermediate countdown.
        if (m.phase === 'fight') session.go(round);
      },
      frame() {
        const input = session.pred && session.phase === 'fight' ? bot.think(session.pred.world, DT) : IDLE_INPUT;
        session.frame(now, input);
      },
    };
  });
  t.after(() => { clients.forEach(c => c.ledger.dispose()); boundIds.delete(room.code); });

  clients[0].session.create('A', undefined, true);
  clients[1].session.join(room.code, 'B');
  pump();
  await Promise.all(clients.map(c => c.ledger.prepareDuel()));
  for (const c of clients) {
    assert.ok(c.session.duelChallenge === pair[c.port.seat]);
    c.session.ready(c.port.address, c.port.proof(c.session.duelChallenge!));
  }
  await sync();
  assert.ok(clients.every(c => c.port.matchId === id && c.session.boundId === id));
  clients[0].port.deal();
  await sync();
  assert.equal(room.matchN, 0);
  assert.equal(starts, 0);
  clients[1].port.deal();
  await sync();
  assert.equal(room.matchN, 1);
  assert.equal(starts, 1);
  assert.ok(room.seed === seed && room.match?.pools.seed === seed);
  for (const c of clients) {
    await c.model.matchReady;
    assert.ok(c.model.ledger === c.ledger && c.model.match?.pools.seed === seed);
  }

  for (let tick = 0; room.phase !== 'done' && tick < 60 * 600; tick++) {
    if (room.phase === 'draft') {
      for (const c of clients) c.lock();
      await sync();
      await Promise.all(clients.map(c => c.accept()));
      await sync();
      continue;
    }
    now += DT * 1000;
    clients.forEach(c => c.frame());
    pump();
    room.tick();
    pump();
    if (room.phase === 'between' || tick % 120 === 0) await sync();
  }
  assert.equal(room.phase, 'done');
  for (const c of clients) c.session.drainReplay();
  await sync();
  assert.ok(room.battlesPlayed >= 12 && room.reports.length === 6);
  assert.ok(room.reports.some(r => r.kills.length > 0));
  assert.ok(room.reports.every(r => r.sigs.every(Boolean) && r.kills.length <= CARDS.maxKills));
  assert.equal(receipts, 1);
  for (const seat of seats) room.onMessage(seat, { t: 'sign', n: 6, sig: room.reports[5].sigs[seat]!, hash: '' });
  const drafts = ['1/vulnerability', '2/mission', '3/vulnerability', '4/vulnerability', '4/upgrade', '5/mission', '5/curse', '6/intrigue', '6/upgrade'];
  for (const c of clients) {
    assert.deepEqual(c.seen.drafts, drafts);
    assert.equal(c.seen.privateLocks, 6);
    assert.equal(c.seen.publicLocks, 3);
    assert.deepEqual(c.seen.go, expected);
    assert.equal(c.seen.done, 1);
    assert.equal(c.session.verifiedBad, 0);
    assert.equal(c.session.verifiedOk, room.battlesPlayed);
    assert.deepEqual(c.seen.verified, expected);
    assert.equal(c.seen.sentSigns, 6);
    assert.deepEqual(c.seen.signed, expected);
    assert.deepEqual(c.port.picks, [1, 2, 4, 5, 6]);
    assert.deepEqual(c.port.signed, expected);
    assert.deepEqual(c.port.reports, expected);
    assert.equal(c.port.finalized, 1);
    assert.equal(c.model.match?.phase, 'settle');
    c.session.rematch();
    // Synthetic SDK receipt, only after both sides requested settlement. Guest sees seat B as self.
    c.port.events.emit('settled', { outcome: 2, hash: '0x', verified: true });
  }
  await sync();
  assert.ok(clients.every(c => c.model.match?.phase === 'done' && c.model.verified));
  assert.ok(clients[0].model.outcome === 1 && clients[1].model.outcome === 0);
  // Exercise both receipt variants independently over the serialized Room -> NetSession link.
  room.broadcast({ ...ranked, matchId: 'classic' });
  pump();
  assert.ok(clients.every(c => !c.seen.awards.length));
  room.send(0, { t: 'cups', matchId: '', award: { ...ranked.award, delta: 0, cups: 0, result: 'unranked', reason: 'offline' } });
  room.send(1, ranked);
  room.send(1, ranked); // reconnect replay
  pump();
  assert.deepEqual(clients[0].seen.awards, ['unranked']);
  assert.deepEqual(clients[1].seen.awards, ['win']);
  assert.equal(room.matchN, 1);
  assert.equal(leagueCalls, 0);
  assert.equal(receipts, 1);
});
