// Unit checks of the net layer: EIP-712 against the spec's reference vector, signature round trip, snapshot
// delta round trip, input quantization, report replay = server report, match flow totals.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { Bot, BOT_PRESETS } from '../../game/src/sim/bot';
import { DT } from '../../game/src/sim/constants';
import { IDLE_INPUT, makeWorld, step } from '../../game/src/sim/world';
import { WORLDS } from '../../game/src/sim/worlds';
import { SnapDiffer, mergeSnap } from '../../game/src/net/delta';
import { MatchFlow } from '../../game/src/net/match';
import { packInput, unpackInput, quantize } from '../../game/src/net/protocol';
import { KillTracker, buildReport, replayReport, sameReport } from '../../game/src/net/report';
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
    const w = makeWorld(map, [{ ...st[0] }, { ...st[1] }], 77);
    const c0 = crateStartOf(w);
    const shadow = makeWorld(map, [{ ...st[0] }, { ...st[1] }], 77);
    const bots = [new Bot(0, 3, BOT_PRESETS.hard), new Bot(1, 4, BOT_PRESETS.hard)];
    const log: [ReturnType<typeof packInput>[], ReturnType<typeof packInput>[]] = [[], []];
    const kt = new KillTracker();
    const differ = new SnapDiffer();
    let base = differ.next(encodeWorld(w, map, c0, true)).w!;
    let reachSent: unknown = w.reach;
    let k = 0;
    for (; k < 1800; k++) {
      const ins = [quantize(bots[0].think(w, DT)), quantize(bots[1].think(w, DT))] as const;
      log[0].push(packInput(ins[0])); log[1].push(packInput(ins[1]));
      kt.observe(w, k + 1, step(w, [ins[0], ins[1]]));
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
    const rep = buildReport('TEST01', 1, w, k, kt.kills, map, c0);
    const mine = replayReport('TEST01', 1, map, st, 77, log, k);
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

// 5. Match flow: rounds and card picks reach a winner.
{
  const f = new MatchFlow(99);
  let fights = 0, picks = 0, res;
  do { f.nextFight(); fights++; res = f.endFight((fights % 3 === 0 ? 1 : 0)); if (res.kind === 'pick') { f.give(res.loser, res.options[0]); picks++; } } while (res.kind !== 'over');
  ok('match flow ends with a winner', res.kind === 'over' && f.rounds[res.winner] === 5, `${fights} fights, ${picks} picks, rounds ${f.rounds}`);
  const g = new MatchFlow(99);
  ok('same seed = same first map', g.nextFight().map.name === new MatchFlow(99).nextFight().map.name);
}

import { baseStats as baseStatsOf } from '../../game/src/sim/constants';

console.log(fails ? `RESULT: ${fails} FAILED` : 'RESULT: all unit checks passed');
process.exitCode = fails ? 1 : 0;
