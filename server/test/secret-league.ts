// S6 Secret League server: jackpot tables, EIP-191 wallet link, no legacy cups, Gems idempotency and the
// chain reader against a mocked JSON-RPC. No network, no keys, no chain transactions.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { identityMessage } from '../../game/src/league/identity';
import { walletMessage, type LeagueReply } from '../../game/src/league/types';
import { hex } from '../../game/src/net/sign';
import { jackpot, recoverPersonal, verifyWalletLink, JACKPOT_TOTAL, type PlayerPoints } from '../src/gems';
import { League, LeagueError, type Verdict } from '../src/league';
import { LeagueConnection } from '../src/league-connection';
import { SELECTORS, SecretLeagueReader, type Transport } from '../src/secret-league';

const settled: Verdict = { winner: 0, reason: 'settled', rounds: 6 };
const addr = (n: number) => '0x' + n.toString(16).padStart(40, '0');
const P = (n: number, pts: [number, number, number]): PlayerPoints => ({ address: addr(n), pts });
const table = (ps: PlayerPoints[]) => jackpot(ps).awards.map(a => [Number(a.address), a.reason, a.faction, a.amount]);

// --- jackpot() -------------------------------------------------------------------------------------------
test('jackpot: factions rank by ascending positive season points 600/300/100, top Overall gets 250', () => {
  // season points: faction 0 = 10, faction 1 = 12, faction 2 = 14. Prize factions: 0 x1, 1 x2, 2 x3.
  const rows = [P(1, [9, 0, 0]), P(2, [0, 5, 0]), P(3, [0, 7, 1]), P(4, [0, 0, 4]), P(5, [0, 0, 6]), P(6, [1, 0, 3])];
  assert.deepEqual(table(rows), [
    [1, 'faction', 0, 600], [3, 'faction', 1, 300], [5, 'faction', 2, 100], [1, 'overall', null, 250]]);
  assert.equal(JACKPOT_TOTAL, 600 + 300 + 100 + 250);
});

test('jackpot: every landing scene agrees with the server, including projected prizes', () => {
  const read = (file: string) => readFileSync(new URL('../../assets/' + file, import.meta.url), 'utf8');
  const scenes: { points: number[]; gems: number[] }[] =
    runInNewContext(read('landing/arena.js') + '\nseasonData', {}, { timeout: 1000 });
  assert.equal(scenes.length, 3);
  for (const { points, gems } of scenes) {
    const players = [P(1, [points[0], 0, 0]), P(2, [0, points[1], 0]), P(3, [0, 0, points[2]])];
    const awards = jackpot(players).awards.filter(a => a.reason === 'faction');
    assert.deepEqual(awards.map(a => a.amount), Array.from(gems));
  }
  const html = read('landing.html');
  const order = html.split('class="prizeOrder"')[1].split('class="prizeRule"')[0];
  assert.match(order, /Fewest points.*>600<.*Middle.*>300<.*Most points.*>100</s);
});

test('jackpot: published guide example and a tie for the lowest total', () => {
  const rows = [P(1, [770, 0, 0]), P(2, [0, 990, 0]), P(3, [0, 0, 1220])];
  assert.deepEqual(table(rows), [
    [1, 'faction', 0, 600], [2, 'faction', 1, 300], [3, 'faction', 2, 100], [3, 'overall', null, 250]]);
  rows[1].pts[1] = 770;
  assert.deepEqual(table(rows).map(row => row[3]), [450, 450, 100, 250]);
});

test('jackpot: player counts never decide prizes; three players can share the top prize ahead of a solo player', () => {
  // faction 0: one player with 100. Faction 1: three players with 10 each. Points win, not the head count.
  const rows = [P(1, [100, 0, 0]), P(2, [0, 10, 0]), P(3, [0, 10, 0]), P(4, [0, 10, 0])];
  assert.deepEqual(table(rows), [
    [1, 'faction', 0, 300], [2, 'faction', 1, 200], [3, 'faction', 1, 200], [4, 'faction', 1, 200], [1, 'overall', null, 250]]);
});

test('jackpot: tied season points pool their shares and split them equally (floor)', () => {
  // points: 0 -> 7, 1 -> 7, 2 -> 1. Factions 0 and 1 split 300+100 = 200 each; faction 2 gets 600.
  const rows = [P(1, [3, 0, 0]), P(2, [4, 0, 0]), P(3, [0, 2, 0]), P(4, [0, 5, 0]), P(5, [0, 0, 1])];
  assert.deepEqual(table(rows), [
    [2, 'faction', 0, 200], [4, 'faction', 1, 200], [5, 'faction', 2, 600], [4, 'overall', null, 250]]);
  // all three totals equal: (600+300+100)/3 = 333 each
  assert.deepEqual(table([P(1, [1, 0, 0]), P(2, [0, 1, 0]), P(3, [0, 0, 1])]).filter(r => r[1] === 'faction').map(r => r[3]), [333, 333, 333]);
});

test('jackpot: a faction with 0 points gets nothing; published day totals rank the factions', () => {
  const rows = [P(1, [5, 0, 0]), P(2, [0, 1, 0]), P(3, [0, 2, 0])];
  assert.deepEqual(table(rows), [[1, 'faction', 0, 300], [3, 'faction', 1, 600], [1, 'overall', null, 250]]);
  assert.ok(!jackpot(rows).awards.some(a => a.faction === 2));
  // Sum of the 7 day totals passed explicitly (same number in practice): it decides the order.
  assert.deepEqual(jackpot(rows, [1, 9, 0]).awards.map(a => [Number(a.address), a.faction, a.amount]),
    [[1, 0, 600], [3, 1, 300], [1, null, 250]]);
});

test('jackpot: ties inside a faction split the share; argmax ties pick the lowest id; no prize member -> unpaid', () => {
  // points: 0 -> 14, 1 -> 7, 2 -> 1. P1 and P2 both prize faction 0 with 7 (P2 ties 0/1 -> lowest id 0).
  // Faction 1 (second, 300) has nobody whose prize faction it is, so its share is not paid.
  const rows = [P(1, [7, 0, 0]), P(2, [7, 7, 0]), P(3, [0, 0, 1])];
  assert.deepEqual(table(rows), [
    [1, 'faction', 0, 50], [2, 'faction', 0, 50], [3, 'faction', 2, 600], [2, 'overall', null, 250]]);
  // 100 split three ways floors to 33 (points: 0 -> 9, 1 -> 8, 2 -> 12)
  const three = [P(1, [0, 0, 4]), P(2, [0, 0, 4]), P(3, [0, 0, 4]), P(4, [9, 0, 0]), P(5, [0, 4, 0]), P(6, [0, 4, 0])];
  assert.deepEqual(table(three).filter(r => r[2] === 2).map(r => r[3]), [33, 33, 33]);
});

test('jackpot: Overall ties split 250 (floor); all-zero players are skipped; empty season pays nothing', () => {
  const rows = [P(1, [4, 0, 0]), P(2, [0, 4, 0]), P(3, [0, 0, 4]), P(4, [0, 0, 0])];
  assert.deepEqual(table(rows).filter(r => r[1] === 'overall'), [[1, 'overall', null, 83], [2, 'overall', null, 83], [3, 'overall', null, 83]]);
  assert.ok(!jackpot(rows).awards.some(a => a.address === addr(4)));
  assert.deepEqual(table([P(1, [2, 0, 0]), P(2, [0, 2, 0])]).filter(r => r[1] === 'overall').map(r => r[3]), [125, 125]);
  assert.deepEqual(jackpot([P(9, [0, 0, 0])]).awards, []);
  assert.deepEqual(jackpot([]).awards, []);
});

// --- wallet signature --------------------------------------------------------------------------------------
// Fixed vector produced by viem `signMessage` with the public Hardhat test account #0 (never a real key).
const VIEM = {
  address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', nonce: 'ab'.repeat(32),
  signature: '0x3a46a50d2625399373b459e1ddd1be837e6cca351b0507d05d06f74603dbf61f6731150ec5ea88ae71ec20727bc9794d6c3735c11a9310b9a5cd7d5dd30e45cd1c',
};
function burner() {
  const key = secp256k1.utils.randomSecretKey();
  const address = '0x' + hex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12)).slice(2);
  const sign = (message: string) => {
    const body = new TextEncoder().encode(message);
    const digest = keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`), ...body]));
    const rec = secp256k1.sign(digest, key, { prehash: false, format: 'recovered' }); // [recovery, r, s]
    return hex(new Uint8Array([...rec.subarray(1), 27 + rec[0]]));
  };
  return { address, sign };
}

test('wallet: EIP-191 recovery matches viem; wrong nonce, address, high-s and malformed input are rejected', () => {
  assert.equal(recoverPersonal(walletMessage(VIEM.nonce), VIEM.signature), VIEM.address.toLowerCase());
  assert.ok(verifyWalletLink(VIEM.address, VIEM.signature, VIEM.nonce));
  assert.ok(!verifyWalletLink(VIEM.address, VIEM.signature, 'cd'.repeat(32)));
  assert.ok(!verifyWalletLink(addr(1), VIEM.signature, VIEM.nonce));
  // v as 0/1 (some wallets) is accepted; v = 29 is not
  const raw = VIEM.signature.slice(0, 130);
  assert.ok(verifyWalletLink(VIEM.address, raw + '01', VIEM.nonce));
  assert.ok(!verifyWalletLink(VIEM.address, raw + '1d', VIEM.nonce));
  // the malleable twin (s' = n - s, flipped v) is refused
  const s = BigInt('0x' + VIEM.signature.slice(66, 130));
  const twin = VIEM.signature.slice(0, 66) + (secp256k1.Point.CURVE().n - s).toString(16).padStart(64, '0') + '1b';
  assert.ok(!verifyWalletLink(VIEM.address, twin, VIEM.nonce));
  for (const bad of ['', '0x', '0x1234', VIEM.signature + '00', 'zz'.repeat(65)]) assert.ok(!verifyWalletLink(VIEM.address, bad, VIEM.nonce));
  assert.ok(!verifyWalletLink(VIEM.address, VIEM.signature, 'not-hex'));
  const b = burner();
  assert.ok(verifyWalletLink(b.address, b.sign(walletMessage(VIEM.nonce)), VIEM.nonce));
});

function tempDb(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'blind-fight-s6-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'league.sqlite');
}

test('wallet: link needs the connection nonce, is permanent and one profile per address', t => {
  const league = new League(tempDb(t));
  t.after(() => league.close());
  const a = league.identify('device-a'), c = league.identify('device-c');
  const nonce = '11'.repeat(32), w = burner(), signature = w.sign(walletMessage(nonce));
  const link = (id: number, address: string, sig: string, n: string, session = n) =>
    league.request(id, { op: 'wallet', address, signature: sig, nonce: n }, session);
  assert.throws(() => link(a, w.address, signature, nonce, ''), /signature rejected/, 'no answered challenge');
  assert.throws(() => link(a, w.address, signature, nonce, '22'.repeat(32)), /signature rejected/, 'stale nonce');
  assert.equal(league.request(a, { op: 'view' }).wallet, null);
  const board = link(a, w.address.toUpperCase().replace('0X', '0x'), signature, nonce);
  assert.equal(board.wallet, w.address);
  assert.equal(board.gems, 0);
  assert.equal(link(a, w.address, signature, nonce).wallet, w.address, 'same pair is a no-op');
  assert.throws(() => link(c, w.address, signature, nonce), (e: unknown) => e instanceof LeagueError && /another fighter/.test(e.message));
  const other = burner();
  assert.throws(() => link(a, other.address, other.sign(walletMessage(nonce)), nonce), /already has a linked wallet/);
});

test('wallet: a LeagueConnection binds the link to its own identity challenge', t => {
  const league = new League(tempDb(t));
  t.after(() => league.close());
  const key = secp256k1.utils.randomSecretKey(), w = burner();
  const replies: LeagueReply[] = [];
  const conn = new LeagueConnection(league, r => replies.push(r));
  conn.handle({ t: 'identify' });
  const challenge = replies.shift();
  assert.equal(challenge?.t, 'challenge');
  const nonce = (challenge as { nonce: string }).nonce;
  conn.handle({ t: 'proof', publicKey: hex(secp256k1.getPublicKey(key)), signature: hex(secp256k1.sign(identityMessage(nonce), key)) });
  conn.handle({ t: 'league', action: { op: 'wallet', address: w.address, signature: w.sign(walletMessage(nonce)), nonce } });
  const reply = replies.shift();
  assert.equal(reply?.t, 'league');
  assert.equal(reply?.t === 'league' && reply.board.wallet, w.address);
  // A signature over some other nonce on a fresh connection is refused.
  const second = new LeagueConnection(league, r => replies.push(r));
  second.handle({ t: 'identify' });
  const n2 = (replies.shift() as { nonce: string }).nonce;
  second.handle({ t: 'proof', publicKey: hex(secp256k1.getPublicKey(key)), signature: hex(secp256k1.sign(identityMessage(n2), key)) });
  second.handle({ t: 'league', action: { op: 'wallet', address: w.address, signature: w.sign(walletMessage(nonce)), nonce } });
  assert.equal(replies.shift()?.t, 'league-error');
});

// --- legacy cups are off -----------------------------------------------------------------------------------
test('no legacy cups: room/duel results write no standings, the monthly rollover is off, old balances stay', t => {
  const file = tempDb(t);
  let now = Date.UTC(2026, 11, 20);
  // Seed history with the retired ladder: one ranked win.
  const legacy = new League(file, () => now, undefined, { legacyRanking: true });
  const a = legacy.identify('a'), b = legacy.identify('b');
  legacy.finish(legacy.start([a, b]), settled);
  assert.equal(legacy.profile(a).cups, 10);
  legacy.close();

  const league = new League(file, () => now);
  t.after(() => league.close());
  const before = league.request(a, { op: 'view' });
  for (const source of ['room', 'duel'] as const) {
    const awards = league.finish(league.start([a, b]), settled, source);
    assert.deepEqual(awards.map(x => [x.result, x.reason, x.delta]), [['unranked', 'friendly', 0], ['unranked', 'friendly', 0]]);
  }
  const after = league.request(a, { op: 'view' });
  assert.deepEqual([after.me.cups, after.me.wins, after.recent.length], [before.me.cups, before.me.wins, before.recent.length]);
  assert.equal(after.me.cups, 10, 'old balance preserved');
  // Crossing a month neither grants prizes nor resets.
  now = Date.UTC(2027, 0, 2);
  league.rollover();
  const january = league.request(a, { op: 'view' });
  assert.equal(january.me.cups, 10);
  assert.deepEqual(january.podium, []);
  assert.deepEqual(january.prizes, []);
});

test('no legacy cups: a staked economy room still settles on the real winner', t => {
  const decided: string[] = [];
  const league = new League(tempDb(t), Date.now, () => ({
    finish: (_f, _v, outcome) => { decided.push(outcome.map(o => o.result).join('/')); return outcome; },
  }));
  t.after(() => league.close());
  const a = league.identify('a'), b = league.identify('b');
  league.finish(league.start([a, b]), { winner: 1, reason: 'settled', rounds: 6 });
  assert.deepEqual(decided, ['loss/win']);
  assert.equal(league.profile(b).cups, 0);
});

// --- Gems ------------------------------------------------------------------------------------------------
test('gems: awards are idempotent and unlinked addresses collect when they link', t => {
  const league = new League(tempDb(t));
  t.after(() => league.close());
  const linked = burner(), later = burner();
  const p1 = league.identify('p1'), p2 = league.identify('p2');
  const nonce = '33'.repeat(32);
  league.request(p1, { op: 'wallet', address: linked.address, signature: linked.sign(walletMessage(nonce)), nonce }, nonce);
  const result = jackpot([{ address: linked.address, pts: [10, 0, 0] }, { address: later.address, pts: [0, 3, 0] }]);
  const season = addr(0xabc);
  assert.equal(league.atomic(() => league.gems.award(season, result)), 3);
  assert.equal(league.atomic(() => league.gems.award(season, result)), 0, 'second write is a no-op');
  // Faction 0 has 10 points (300 + Overall 250), faction 1 has 3 points (600).
  assert.equal(league.gems.balance(p1), 300 + 250);
  assert.equal(league.gems.balance(p2), 0);
  league.request(p2, { op: 'wallet', address: later.address, signature: later.sign(walletMessage(nonce)), nonce }, nonce);
  assert.equal(league.gems.balance(p2), 600);
  league.atomic(() => league.gems.award(season, result));
  assert.deepEqual([league.gems.balance(p1), league.gems.balance(p2)], [550, 600]);
  assert.equal(league.request(p1, { op: 'view' }).gems, 550);
  assert.deepEqual(league.gems.awarded(season)?.awards.map(a => a.amount).sort((x, y) => x - y), [250, 300, 600]);
});

// --- chain reader over mocked JSON-RPC --------------------------------------------------------------------
const LEAGUE = '0x' + 'aa'.repeat(20);
function chain() {
  const state = {
    seasonStart: 0, day: 900, grace: 300,
    days: new Map<number, { pts: number[]; counts: number[] }>(),
    players: [] as string[], results: new Map<string, number[]>(), calls: 0, fail: false,
  };
  const w = (n: number | bigint) => BigInt(n).toString(16).padStart(64, '0');
  const transport: Transport = async req => {
    state.calls++;
    if (state.fail) throw new Error('network down');
    assert.equal(req.method, 'eth_call');
    const [{ to, data }, tag] = req.params as [{ to: string; data: string }, string];
    assert.equal(to, LEAGUE);
    assert.equal(tag, 'latest');
    const sel = data.slice(2, 10), arg = data.slice(10);
    let out: string;
    if (sel === SELECTORS.seasonStart) out = w(state.seasonStart);
    else if (sel === SELECTORS.DAY) out = w(state.day);
    else if (sel === SELECTORS.GRACE) out = w(state.grace);
    else if (sel === SELECTORS.dayResult) {
      const d = state.days.get(Number(BigInt('0x' + arg)));
      out = w(d ? 1 : 0) + [...(d?.pts ?? [0, 0, 0]), ...(d?.counts ?? [0, 0, 0])].map(w).join('');
    } else if (sel === SELECTORS.playerCount) out = w(state.players.length);
    else if (sel === SELECTORS.players) out = w(BigInt(state.players[Number(BigInt('0x' + arg))]));
    else if (sel === SELECTORS.playerResult) {
      const r = state.results.get('0x' + arg.slice(24));
      out = w(r ? 1 : 0) + (r ?? [0, 0, 0]).map(w).join('');
    } else return { jsonrpc: '2.0', id: req.id, error: { code: -32000, message: 'execution reverted' } };
    return { jsonrpc: '2.0', id: req.id, result: '0x' + out };
  };
  return { state, transport };
}

test('reader: not started -> sealed days; mid-season -> published days only; failures keep the last snapshot', async () => {
  const { state, transport } = chain();
  let now = 1_000_000_000_000;
  const reader = new SecretLeagueReader(LEAGUE, transport, undefined, () => now);
  assert.deepEqual(reader.view(), { season: null, days: [], jackpot: null });
  let snap = await reader.refresh();
  assert.equal(snap.season?.started, false);
  assert.equal(snap.days.length, 7);
  assert.ok(snap.days.every(d => !d.published));
  const t0 = now / 1000;
  state.seasonStart = t0;
  state.days.set(0, { pts: [120, 80, 5], counts: [3, 2, 1] });
  now += (2 * 900 + 301) * 1000; // day 2, day 0 and day 1 reveal windows passed
  snap = await reader.refresh();
  assert.deepEqual(snap.season, { started: true, seasonStart: t0, day: 2, active: true, dayLen: 900, grace: 300, ended: false, nextDayAt: t0 + 3 * 900 });
  assert.deepEqual(snap.days[0], { day: 0, published: true, pts: [120, 80, 5], counts: [3, 2, 1] });
  assert.equal(snap.days[1].published, false);
  assert.equal(snap.jackpot, null);
  state.fail = true;
  await assert.rejects(reader.refresh());
  assert.deepEqual(reader.view(), snap, 'last good snapshot is served');
});

test('reader: season close computes the jackpot once all players are published, writes Gems idempotently', async t => {
  const league = new League(tempDb(t));
  t.after(() => league.close());
  const { state, transport } = chain();
  const t0 = 2_000_000_000;
  let now = (t0 + 7 * 900 + 301) * 1000;
  state.seasonStart = t0;
  // Day totals reconcile with the published player points (faction sums 50 / 35 / 1).
  for (let d = 0; d < 7; d++) state.days.set(d, d === 0 ? { pts: [50, 35, 1], counts: [1, 2, 1] } : { pts: [0, 0, 0], counts: [0, 0, 0] });
  const w1 = burner(), w2 = burner();
  const w3 = burner();
  state.players = [w1.address, w2.address, w3.address, addr(77)];
  state.results.set(w1.address, [50, 10, 0]); // faction 0, 50 points -> 100
  state.results.set(w2.address, [0, 20, 0]);  // faction 1, pop 2 -> 300, best
  state.results.set(w3.address, [0, 5, 1]);
  const p1 = league.identify('p1');
  const nonce = '44'.repeat(32);
  league.request(p1, { op: 'wallet', address: w1.address, signature: w1.sign(walletMessage(nonce)), nonce }, nonce);
  const reader = new SecretLeagueReader(LEAGUE, transport, league.gems, () => now, fn => league.atomic(fn));
  let snap = await reader.refresh();
  assert.equal(snap.season?.ended, true);
  assert.equal(snap.season?.active, false);
  assert.equal(snap.jackpot, null, 'player 3 not yet published');
  state.results.set(addr(77), [0, 0, 0]); // published, all zero -> skipped
  snap = await reader.refresh();
  assert.deepEqual(snap.jackpot?.awards.map(a => [a.address, a.reason, a.faction, a.amount]).sort(), [
    [w1.address, 'faction', 0, 100], [w1.address, 'overall', null, 250], [w2.address, 'faction', 1, 300]].sort());
  assert.equal(league.gems.balance(p1), 350);
  const calls = state.calls;
  await reader.refresh();
  assert.ok(state.calls - calls <= 1, 'published days and jackpot are cached; only seasonStart is re-read');
  // A restarted reader picks the recorded jackpot from SQLite and never pays twice.
  const again = new SecretLeagueReader(LEAGUE, transport, league.gems, () => now, fn => league.atomic(fn));
  assert.ok(again.view().jackpot);
  await again.refresh();
  assert.equal(league.gems.balance(p1), 350);
  now += 1;
});

test('reader: rejects malformed RPC replies and a bad address', async () => {
  assert.throws(() => new SecretLeagueReader('0x1234', async () => ({})));
  const replies: unknown[] = [{ jsonrpc: '2.0', id: 99, result: '0x' + '0'.repeat(64) }, { jsonrpc: '2.0', id: 1, result: '0xzz' }, null];
  for (const reply of replies) {
    const reader = new SecretLeagueReader(LEAGUE, async () => reply);
    await assert.rejects(reader.refresh(), /unavailable/);
  }
});
