// Run from game with: node scripts/chain-parity-test.cjs /path/to/compiled/contracts
// This uses deterministic synthetic reports. It needs no wallet, RPC, relayer or private inputs.
// Compare the game against the independent SDK model, including both replacement rounds.
const { createRequire } = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const manifest = path.resolve(__dirname, '..', 'package.json');
const rules = path.resolve(process.argv[2] || path.resolve(__dirname, '../../contracts'));
const game = path.dirname(manifest);
const load = createRequire(manifest)('tsx/cjs/api').require;
const { LocalLedger } = load('./src/sim/local-ledger.ts', manifest);
const { Match, PRIVATE_BUILD, pickRound } = load('./src/sim/match.ts', manifest);
const { SCORING, dealTable, patternMask, FACT_BIT } = load('./src/sim/carddata.ts', manifest);
const { seededRng } = load('./src/sim/pools.ts', manifest);
const { packRecord, unpackRecord } = load('./src/sim/killfacts.ts', manifest);
const { CARDS, scoreModel, lastKillerOf, encodeKill, decodeKill, killerHint, localHints } = load(
  './src/chain/sdk/blindfight.ts',
  manifest,
);
const abiFile = path.resolve(rules, 'artifacts/contracts/BlindFightV6.sol/BlindFightV6.json');
assert(fs.existsSync(abiFile), 'Compile BlindFightV6 first and pass the contracts package directory.');
{
  assert.deepStrictEqual(
    JSON.parse(fs.readFileSync(abiFile)).abi,
    JSON.parse(fs.readFileSync(path.resolve(game, 'src/chain/BlindFight.abi.json'))),
  );
  console.log('ABI == compiled artifact');
}
for (const file of [
  'blindfight.ts',
  'burner.ts',
  'cards.gen.ts',
  'chain.ts',
  'events.ts',
  'fhe.ts',
  'gas.ts',
  'queue.ts',
  'sdk.ts',
]) {
  assert.strictEqual(
    fs.readFileSync(path.resolve(game, 'src/chain/sdk', file), 'utf8').replace(/^\/\/ D5 source:.*\n/, ''),
    fs.readFileSync(path.resolve(rules, 'client', file), 'utf8'),
    file,
  );
}
console.log('9 SDK files identical except source headers');
for (const [k, vs] of Object.entries(CARDS.ids))
  assert.deepStrictEqual(
    dealTable(k).map((c) => c.id),
    vs,
    k,
  );
assert.deepStrictEqual(CARDS.factBits, FACT_BIT);
assert.deepStrictEqual(CARDS.vulnMask, dealTable('vulnerability').map(patternMask));
assert.deepStrictEqual(
  CARDS.missionWord.map((w) => w & 0x7fff),
  dealTable('mission').map(patternMask),
);
for (const [k, v] of Object.entries(CARDS.scoring)) if (k !== 'allInRound6Only') assert.strictEqual(v, SCORING[k], k);
let wireCases = 0;
for (let killer = 0; killer < 2; killer++)
  for (let mask = 0; mask < 1024; mask++)
    for (const selfOut of mask === 0 ? [false, true] : [false]) {
      const f = { killer, mask, selfOut },
        enc = packRecord(f);
      assert.strictEqual(enc, encodeKill({ killer, facts: mask, selfOut }));
      assert.deepStrictEqual(unpackRecord(enc), f);
      const d = decodeKill(enc);
      assert.strictEqual(d.killer, killer);
      assert.strictEqual(d.facts, mask);
      assert.strictEqual(!!d.selfOut, selfOut);
      wireCases++;
    }
console.log('card IDs, masks, scoring constants, kill codec matched', wireCases);
(async () => {
  let tied = 0,
    bothTied = 0,
    fightsReversed = 0,
    samePick = 0,
    selfOuts = 0,
    lastZeroFact = 0,
    hintsChecked = 0;
  const count = 10000;
  let maxReports = 0,
    maxKills = 0;
  const key = { 1: 'vuln', 2: 'mission', 4: 'vuln2', 5: 'mission2', 6: 'intrigue' };
  for (let x = 1; x <= count; x++) {
    const local = new LocalLedger(x + 100);
    const m = await Match.create({ seed: x, ledger: local, bots: [false, false] });
    const rng = seededRng(x + 200, 77);
    const idx = (n) => Math.floor(rng() * n);
    const cards = [{}, {}],
      reports = [];
    const active = [{}, {}], plan = new Map();
    for (let round = 1; round <= 6; round++) {
      for (const [slot, kind] of PRIVATE_BUILD) {
        if (pickRound(slot, false) !== round) continue;
        const hand = m.privateHand(slot, kind);
        plan.set(slot, [hand[idx(hand.length)], hand[idx(hand.length)]]);
      }
      while (m.phase === 'draft') {
        const cat = m.category, list = m.shown();
        const secret = !['upgrade', 'curse'].includes(cat);
        const slots = secret ? plan.get(m.secretSlot).map(id => list.indexOf(id)) : [idx(list.length), idx(list.length)];
        assert(slots.every(slot => slot >= 0));
        if (round === 3) {
          // Both clients signal readiness. The first weakness still scores this round.
          assert.equal(m.secretSlot, 4);
          assert.equal(await m.draft(slots), null);
          continue;
        }
        if (secret) {
          assert.equal(m.secretSlot, round);
          if (slots[0] === slots[1]) samePick++;
          for (let s = 0; s < 2; s++) {
            const i = CARDS.ids[cat].indexOf(list[slots[s]]);
            assert(i >= 0);
            cards[s][key[round]] = i;
            active[s][cat] = i;
          }
        }
        await m.draft(slots);
      }
      assert.equal(m.phase, 'fight');
      const kills = [];
      while (m.phase === 'fight') {
        const killer = idx(2),
          double = idx(15) === 0;
        const records = (double ? [killer, 1 - killer] : [killer]).map((k) => {
          const selfOut = idx(10) === 0,
            mask = selfOut || idx(7) === 0 ? 0 : (1 << idx(10)) | (1 << idx(10));
          kills.push({ killer: k, selfOut, facts: mask });
          if (selfOut) selfOuts++;
          return { tick: kills.length, killer: k, victim: 1 - k, selfOut, mask, cause: 'gun' };
        });
        await m.recordBattle({ records, points: double ? [1, 1] : [1 - killer, killer] });
      }
      maxKills = Math.max(maxKills, kills.length);
      reports.push({ round, kills });
      for (let s = 0; s < 2; s++) {
        const hints = await local.hintsOf(s, round),
          mask = killerHint(s, active[1 - s].vulnerability, kills);
        const { missionHits, myVulnHit } = localHints(
          s,
          active[s].vulnerability,
          active[s].mission ?? 0,
          round,
          kills,
        );
        for (const h of hints) {
          hintsChecked++;
          if (h.role === 'killer') {
            assert.equal(h.vulnHit, !!(mask & (1 << h.kill)));
            assert.equal(h.missionPlus, !!(missionHits & (1 << h.kill)));
          } else assert.equal(h.vulnWasHit, !!(myVulnHit & (1 << h.kill)));
        }
      }
    }
    maxReports = Math.max(maxReports, reports.length);
    const all = local.peekAllForTests();
    for (let s = 0; s < 2; s++) cards[s].jackpotCoin = +all.jackpot[s];
    const predicted = scoreModel(cards, {
      wins: m.wins,
      lastKiller: lastKillerOf(reports),
      round6Winner: m.roundWinners[5],
      reports,
    });
    const settled = await m.settle();
    const d = settled.debug;
    assert.equal(settled.winner, predicted.outcome - 1);
    if (d.total[0] === d.total[1]) {
      tied++;
      if (m.wins[0] === m.wins[1]) bothTied++;
    }
    if (m.wins[settled.winner] < m.wins[1 - settled.winner]) fightsReversed++;
    if (
      reports
        .flatMap((r) => r.kills)
        .filter((k) => !k.selfOut)
        .at(-1)?.facts === 0
    )
      lastZeroFact++;
    for (let s = 0; s < 2; s++) {
      const row = predicted.seats[s];
      for (const [l, r] of [
        ['total', 'total'],
        ['hitsOn', 'hitsOn'],
        ['missionKills', 'missionKills'],
        ['vuln', 'vulnPts'],
        ['mission', 'missionPts'],
        ['bonus', 'bonus'],
      ])
        assert.equal(d[l][s], row[r], l);
      assert.equal(d.roundPts[s], m.wins[s] * CARDS.scoring.roundWin);
    }
  }
  assert.equal(maxReports, 6);
  assert.equal(maxKills, 4);
  assert(hintsChecked > 0 && tied && bothTied && samePick && lastZeroFact && fightsReversed && selfOuts);
  console.log({
    count,
    hintsChecked,
    tied,
    bothTied,
    fightsReversed,
    samePick,
    selfOuts,
    lastZeroFact,
    maxReports,
    maxKills,
  });
})();
