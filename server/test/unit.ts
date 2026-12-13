// Unit checks of the net layer: EIP-712 against the spec's reference vector, signature round trip, snapshot
// delta round trip, input quantization, report replay = server report, match flow totals.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { Bot, BOT_PRESETS } from '../../game/src/sim/bot';
import { DT } from '../../game/src/sim/constants';
import { IDLE_INPUT, makeWorld, step } from '../../game/src/sim/world';
import { WORLDS } from '../../game/src/sim/worlds';
import { SnapDiffer, mergeSnap } from '../../game/src/net/delta';
import { packInput, unpackInput, quantize } from '../../game/src/net/protocol';
import { MAX_KILLS, buildReport, replayReport, roundReport, sameReport } from '../../game/src/net/report';
import { makeBattleWorld } from '../../game/src/sim/fight-runner';
import { KILL_WIRE, packRecord, unpackRecord } from '../../game/src/sim/killfacts';
import { PublicLedger, MirrorLedger } from '../../game/src/net/pvp';
import { PvpLedger, commitOf, type Reveal } from '../../game/src/net/pvp-ledger';
import { Match } from '../../game/src/sim/match';
import { LocalLedger } from '../../game/src/sim/local-ledger';
import { addressOf, hex, recoverAddress, reportDigest, signReport, typedDigest, verifyReportSig } from '../../game/src/net/sign';
import { crateStartOf, encodeWorld, worldHash, applyWorld } from '../../game/src/net/snapshot';

let fails = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) fails++;
};

// 1. EIP-712 reference example (eips.ethereum.org/EIPS/eip-712, "Mail" example; signer key = keccak256("cow")).
{
  const types = {
    Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }],
    Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }],
  };
  const digest = typedDigest(
    { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC' },
    'Mail', types,
    { from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' }, to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' }, contents: 'Hello, Bob!' },
  );
  ok('eip712 digest = spec vector', hex(digest) === '0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2', hex(digest));
  const cow = keccak_256(new TextEncoder().encode('cow'));
  ok('address of keccak("cow") = spec vector', addressOf(cow).toLowerCase() === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826', addressOf(cow));
  const specSig = '0x4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c';
  ok('recover(spec signature) = Cow', recoverAddress(digest, specSig).toLowerCase() === '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826');
}

// 2. Input wire format.
{
  const i = { mx: -0.734, jumpHeld: true, jumpPressed: false, fire: true, block: false, crouch: true, aim: 3.5 };
  const q = quantize(i);
  ok('input pack/unpack is idempotent', JSON.stringify(unpackInput(packInput(q))) === JSON.stringify(q));
  ok('aim wraps to (-pi, pi]', Math.abs(q.aim - (3.5 - 2 * Math.PI)) < 0.001, String(q.aim));
}

// 3. Snapshot delta round trip on every map + report replay = server report.
{
  let deltaOk = true, n = 0, fullB = 0, deltaB = 0, replayOk = 0, replays = 0;
  for (const map of WORLDS.flatMap((w) => w.maps)) {
    const st = [{ ...baseStatsOf() }, { ...baseStatsOf() }] as [ReturnType<typeof baseStatsOf>, ReturnType<typeof baseStatsOf>];
    const w = makeBattleWorld(map, [{ ...st[0] }, { ...st[1] }], 77, 1);
    const c0 = crateStartOf(w);
    const shadow = makeBattleWorld(map, [{ ...st[0] }, { ...st[1] }], 77, 1);
    const bots = [new Bot(0, 3, BOT_PRESETS.hard), new Bot(1, 4, BOT_PRESETS.hard)];
    const log: [ReturnType<typeof packInput>[], ReturnType<typeof packInput>[]] = [[], []];
    const differ = new SnapDiffer();
    let base = differ.next(encodeWorld(w, map, c0, true)).w!;
    let reachSent: unknown = w.reach;
    let k = 0;
    for (; k < 1800; k++) {
      const ins = [quantize(bots[0].think(w, DT)), quantize(bots[1].think(w, DT))] as const;
      log[0].push(packInput(ins[0])); log[1].push(packInput(ins[1]));
      step(w, [ins[0], ins[1]]);
      if (k % 2 === 1) {
        // like the server: the reach table goes out once, when it changes
        const cur = encodeWorld(w, map, c0, w.reach !== null && w.reach !== reachSent);
        if (w.reach) reachSent = w.reach;
        const d = differ.next(cur).d!;
        base = mergeSnap(base, d);
        fullB += JSON.stringify(cur).length; deltaB += JSON.stringify(d).length; n++;
        applyWorld(shadow, structuredClone(base), map, c0);
        if (worldHash(shadow, map, c0) !== worldHash(w, map, c0)) deltaOk = false;
      }
      if (!w.players[0].alive || !w.players[1].alive) { k++; break; }
    }
    const rep = buildReport('TEST01', 1, w, k, map, c0, 0);
    const mine = replayReport('TEST01', 1, map, st, 77, log, k, 0);
    replays++;
    if (mine && sameReport(mine, rep)) replayOk++;
  }
  ok('delta merge reproduces the server world on every map', deltaOk, `${n} snapshots, full avg ${Math.round(fullB / n)} B, delta avg ${Math.round(deltaB / n)} B`);
  ok('client replay of the input log = server fight report', replayOk === replays, `${replayOk}/${replays} maps`);
}

// 3b. Wire inputs are canonical: pack(unpack(w)) == w for every aim (the server logs pack(applied) and steps applied).
{
  let bad = 0;
  for (let a = -3.3; a <= 3.3; a += 0.00005) {
    const w = packInput({ ...IDLE_INPUT, aim: a });
    const w2 = packInput(unpackInput(w));
    if (w2[2] !== w[2]) bad++;
  }
  ok('wire input round trip is exact for every aim (incl. ±π)', bad === 0, `${bad} non-canonical aims`);
}

// 4. Report signature: A1's FightReport struct (golden digest from viem hashTypedData, A1's client library),
//    sign, verify, reject a changed report.
{
  const g = { match: 'ABCDEF', n: 3, winner: 1 as const, kills: [0x8000 | 0b101001, 0x0008, 0], ticks: 900, hash: 'x' };
  ok('report digest = viem hashTypedData (A1 struct)', hex(reportDigest(g, { chainId: 11155111, contract: '0x1111111111111111111111111111111111111111' })) === '0x344c747cda44d3a23b797d0f87116b604715d315fce13b1007f1e585a12c1e0a');
}
{
  const key = new Uint8Array(32).fill(7);
  const addr = addressOf(key);
  const rep = { match: 'ABCDEF', n: 3, winner: 1 as const, kills: [0x8001], ticks: 900, hash: 'deadbeef' };
  const d = { chainId: 11155111, contract: '0x1111111111111111111111111111111111111111' };
  const sig = signReport(rep, d, key);
  ok('report signature verifies for the signer', verifyReportSig(rep, d, sig, addr));
  ok('report signature fails for a changed winner', !verifyReportSig({ ...rep, winner: 0 }, d, sig, addr));
  ok('report signature fails on another contract', !verifyReportSig(rep, { ...d, contract: '0x2222222222222222222222222222222222222222' }, sig, addr));
}

// 5. Kill words: one layout (sim/killfacts KILL_WIRE), max 4 per signed round report.
{
  ok('kill word layout: facts 0-9, self-out bit 14, killer bit 15, max 4', KILL_WIRE.killerShift === 15 && KILL_WIRE.selfOut === 1 << 14 && KILL_WIRE.maxKills === 4 && MAX_KILLS === 4);
  const r = { tick: 1, killer: 1 as const, victim: 0 as const, selfOut: true, mask: 0b1000000001, cause: 'fall' as never };
  const u = packRecord(r), back = unpackRecord(u);
  ok('kill word round trip (self-out, killer seat 1)', back.killer === 1 && back.selfOut && back.mask === 0 && u === 0xc000, `0x${u.toString(16)}`);
  let threw = false;
  try { roundReport('X', 1, 0, [1, 2, 3, 4, 5]); } catch { threw = true; }
  ok('round report refuses more than MAX_KILLS kill words', threw);
}

// 6. The room's ledger is public-only; the PvP simulated ledger settles the same winner on both clients.
await (async () => {
  const pub = new PublicLedger();
  let readThrows = 0;
  for (const f of [() => pub.secretsOf(), () => pub.hintsOf(), () => pub.settle({ wins: [3, 3], lastRoundWinner: 0 }), () => pub.lock()]) { try { await f(); } catch { readThrows++; } }
  ok('PublicLedger throws on every secret read, lock and settle', readThrows === 4);

  // Two clients, one match: each locks only its own secret picks; the reveal exchange happens after round 6.
  const seed = 4242, key = 'TEST-1';
  const commits: [Record<string, string>, Record<string, string>] = [{}, {}];
  const reveals: (Reveal | null)[] = [null, null];
  const waiters: ((r: { reveal: Reveal; commits: Record<string, string> }) => void)[] = [];
  const mk = (me: 0 | 1) => new PvpLedger(seed, key, me, {
    commit: (kind, c) => { commits[me][kind] = c; },
    exchange: (mine) => new Promise((res) => {
      reveals[me] = mine; waiters[me] = res;
      if (reveals[0] && reveals[1]) for (const s of [0, 1] as const) waiters[s]({ reveal: reveals[1 - s]!, commits: commits[1 - s] });
    }),
  });
  const L = [mk(0), mk(1)];
  const M = await Promise.all([0, 1].map((me) => Match.create({ seed, ledger: new MirrorLedger(L[me], me as 0 | 1), bots: [false, false], remote: [1] })));
  const ref = await Match.create({ seed, ledger: new LocalLedger((seed * 7919 + 3) >>> 0), bots: [false, false] });
  const slots: [number, number][] = [[0, 1], [2, 2], [1, 3], [0, 2], [3, 3], [1, 1]];
  let secretsOnWire = false;
  for (let r = 0; r < 6; r++) {
    while (ref.phase === 'draft') {
      const cat = M[0].category;
      const [a, b] = cat === 'curse' ? [0, 2] : r === 4 && cat === 'upgrade' ? [3, 3] : slots[r];
      const isPublic = cat === 'upgrade' || cat === 'curse';
      await M[0].draft(isPublic ? [a, b] : [a, undefined]);
      await M[1].draft(isPublic ? [b, a] : [b, undefined]);
      await ref.draft([a, b]);
    }
    for (const c of Object.values(commits[0]).concat(Object.values(commits[1]))) if (!/^0x[0-9a-f]{64}$/.test(c)) secretsOnWire = true;
    // seat 0 wins round r with one kill on seat 1 (mask from the fact table), seat 1 mirrored
    const rec = { tick: 10, killer: (r % 2) as 0 | 1, victim: (1 - (r % 2)) as 0 | 1, selfOut: false, mask: 0b11 << (r % 4), cause: 'shot' as never };
    for (let k = 0; k < 2; k++) {
      const pts: [number, number] = r % 2 === 0 ? [1, 0] : [0, 1];
      await ref.recordBattle({ records: [rec], points: pts });
      await M[0].recordBattle({ records: [rec], points: pts });
      await M[1].recordBattle({ records: [{ ...rec, killer: rec.victim, victim: rec.killer }], points: [pts[1], pts[0]] });
    }
  }
  ok('PvP: commitments only (no slot, no card id) leave a client', !secretsOnWire && Object.keys(commits[0]).join() === 'vulnerability,mission,vulnerability2,mission2,intrigue');
  ok('PvP commitment binds the slot', commitOf(key, 'mission', 2, 'aa') !== commitOf(key, 'mission', 3, 'aa'));
  const [o0, o1, oref] = await Promise.all([M[0].settle(), M[1].settle(), ref.settle()]);
  ok('PvP: both clients settle the same winner as one shared ledger', o0.winner === oref.winner && o1.winner === (1 - oref.winner), `ref ${oref.winner}, A sees ${o0.winner}, B sees ${o1.winner}`);
})();

import { baseStats as baseStatsOf } from '../../game/src/sim/constants';

console.log(fails ? `RESULT: ${fails} FAILED` : 'RESULT: all unit checks passed');
process.exitCode = fails ? 1 : 0;
