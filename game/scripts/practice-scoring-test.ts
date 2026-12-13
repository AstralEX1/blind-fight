// A weakness takes points from its owner only in offline play. Exercise real picks,
// replacement timing, signed totals and the standard ledger used by other modes.
import assert from 'node:assert/strict';
import { FACT_BIT, SCORING, patternMask } from '../src/sim/carddata';
import { LocalLedger } from '../src/sim/local-ledger';
import { dealPools } from '../src/sim/pools';
import { DISPLAY_CARDS, practicePools, tableFor } from '../src/sim/practice-cards';
import { packRecord } from '../src/sim/killfacts';
import type { Seat } from '../src/sim/ledger';
import { cardCopy, revealRule } from '../src/flow/card-copy';

for (const row of Object.values(DISPLAY_CARDS)) {
  if (row.visibility !== 'secret' || row.dealIndex === null) continue;
  for (const offline of [true, false]) {
    const text = cardCopy(row, offline);
    assert.ok(text.length > 0 && text.length <= 60, `rule size: ${row.id} ${text.length}`);
    assert.doesNotMatch(text, /\bpays?\b|\bfoe\b|any(?:thing)? but a bullet/i);
    const banner = revealRule(row, offline);
    if (row.category === 'mission') assert.ok(banner.startsWith(`+${SCORING.missionKill} pts`));
    if (row.category === 'vulnerability') {
      assert.ok(banner.startsWith(offline ? `−${SCORING.vulnHit} pts` : `+${SCORING.vulnHit} rival pts`));
      if (offline) assert.doesNotMatch(text, /(?:they|rival) score/i);
      else assert.match(text, /^They score if /);
    }
    if (row.id === 'int_all_in') assert.match(banner, /×2 mission points.*round 6.*\+2/);
    if (row.id === 'mis_dive_bomb') assert.doesNotMatch(text, /blast|explosion/i);
    if (row.pattern?.anyOf.includes('FLAWLESS')) assert.match(text, /35 HP/);
  }
}
console.log('PASS short rules and signed private reveals in both scoring modes');

const broad = ['KILLER_AIR','VICTIM_AIR','BLOCK','FLAWLESS'] as const;
const offered = new Set<string>();
for (let seed = 0; seed < 2048; seed++) {
  const p = practicePools(dealPools(seed));
  for (const kind of ['mission','vulnerability'] as const) {
    const rows = tableFor(p, kind);
    const hands = kind === 'mission' ? [p.mission.shown, p.mission2] : [p.vulnerability, p.vulnerability2];
    assert.equal(new Set(hands.flat()).size, hands.flat().length);
    for (const hand of hands) {
      const cards = hand.map(i => rows[i]);
      const routes = cards.map(c => broad.filter(f => c.pattern!.anyOf.includes(f)));
      assert.ok(routes.filter(r => r.length).length >= 2 && new Set(routes.flat()).size >= 2,
        `seed ${seed} has too few universal ${kind} options: ${cards.map(c => c.id)}`);
      const count = (f: keyof typeof FACT_BIT) => cards.filter(c => c.pattern!.anyOf.includes(f)).length;
      if (kind === 'vulnerability') assert.ok(count('CLOSE') + count('FLAWLESS') >= 1);
      else assert.ok(count('MELEE') <= 1 && count('LONG') <= 2);
      for (const a of cards) {
        offered.add(a.id);
        for (const b of cards) if (a !== b) {
          assert.notEqual(patternMask(a) & patternMask(b), patternMask(a), `${a.id} is a subset of ${b.id}`);
        }
      }
    }
  }
}
const goals = Object.values(DISPLAY_CARDS).filter(c => c.category === 'mission' || c.category === 'vulnerability');
assert.deepEqual(offered, new Set(goals.map(c => c.id)));
console.log('PASS 8192 hands with distinct build-independent routes, no repeats or dominance, all goals reachable');

const word = (killer: Seat, mask: number, selfOut = false) => packRecord({ killer, mask, selfOut });
const all = Object.values(FACT_BIT).reduce((mask, bit) => mask | (1 << bit), 0);
for (const seat of [0,1] as const) {
  const q = seat === 0 ? 1 : 0;
  for (const mode of ['standard', 'practice'] as const) {
    for (const [own, rival, charged] of [
      ['int_sabotage', 'int_sabotage', 4], ['int_insurance', 'int_sabotage', 2],
      ['int_sabotage', 'int_bounty', 6], ['int_insurance', 'int_bounty', 3],
    ] as const) {
      // Find a real offer that supports both final choices.
      let seed = 0;
      for (; seed < 4096; seed++) {
        const p = mode === 'practice' ? practicePools(dealPools(seed)) : dealPools(seed);
        const table = tableFor(p, 'intrigue');
        const ids = p.intrigue.map(i => table[i].id);
        if (!ids.includes(own) || !ids.includes(rival)) continue;
        const ledger = new LocalLedger(99, mode);
        await ledger.deal(dealPools(seed));
        const vs = tableFor(p, 'vulnerability');
        const early = patternMask(vs[p.vulnerability[0]]);
        // Pick a replacement with a new, mutually exclusive way to trigger.
        const slot = p.vulnerability2.findIndex(i => (early & ~patternMask(vs[i])) && (patternMask(vs[i]) & ~early));
        if (slot < 0) continue;
        const late = patternMask(vs[p.vulnerability2[slot]]);
        for (const [round, kind] of [[1,'vulnerability'],[2,'mission'],[4,'vulnerability'],[5,'mission'],[6,'intrigue']] as const) {
          const pick = round === 4 ? slot : 0;
          await ledger.lock(seat, kind, kind === 'intrigue' ? ids.indexOf(own) : pick);
          await ledger.lock(q, kind, kind === 'intrigue' ? ids.indexOf(rival) : pick);
          await ledger.resolve(kind, round);
          if (round === 1) await ledger.reportFight(1, [word(q, early & ~late), word(q, all, true)]);
          if (round === 4) await ledger.reportFight(4, [word(q, early & ~late), word(q, late & ~early)]);
        }
        const hints = await ledger.hintsOf(seat, 1);
        assert.equal(hints.length, 1);
        assert.equal(hints[0].vulnWasHit, true);
        const {winner, debug: d} = await ledger.settle({ wins: seat ? [6,0] : [0,6], lastRoundWinner: q });
        assert.equal(winner, q);
        assert.equal(d!.hitsOn[seat], 2);
        if (mode==='standard') assert.equal(d!.counted,undefined);
        else {
          assert.equal(d!.counted!.losses[seat],own==='int_insurance'?1:2);
          assert.equal(d!.counted!.missions[q],Math.min(d!.missionKills[q],own==='int_sabotage'?1:3));
        }
        assert.equal(d!.vuln[seat], mode === 'practice' ? -charged : 0);
        assert.equal(d!.vuln[q], mode === 'practice' ? 0 : charged);
        assert.equal(d!.total[seat], mode === 'practice' ? -charged : 0);
        assert.equal(d!.total[q] - d!.total[seat], 6 * SCORING.roundWin + d!.mission[q] + charged);
        break;
      }
      assert.ok(seed < 4096, `missing case ${mode} ${own} ${rival}`);
    }
  }
}
console.log('PASS both seats, replacement, self-outs, Insurance, Bounty, negative totals and D5 scoring');
