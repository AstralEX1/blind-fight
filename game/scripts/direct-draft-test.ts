import assert from 'node:assert/strict';
import { LocalLedger } from '../src/sim/local-ledger';
import { Match } from '../src/sim/match';

// A collision must produce two copies of the chosen card, not a public equality signal.
for (let slot = 0; slot < 4; slot++) {
  const m = await Match.create({ seed: 112 + slot, ledger: new LocalLedger(28), bots: [false, false], viewSeats: [0, 1] });
  while (m.phase !== 'settle') {
    assert.equal(m.phase, 'draft');
    const kind = m.category;
    const index = slot % m.shown().length;
    const id = m.shown()[index];
    const revealed = await m.draft([index, index]);
    for (const seat of [0, 1] as const) {
      if (kind === 'upgrade') assert.ok(m.upgrades[seat].includes(id));
      else if (kind === 'curse') assert.equal(m.curse[seat], id);
      else if(m.round===3) assert.equal(revealed,null,'Round 3 never locks a future card on chain');
      else {
        assert.equal((await m.mySecrets(seat))[kind], id, `round ${m.round}, ${kind}, seat ${seat}`);
        assert.deepEqual(revealed, { kind });
      }
    }
    assert.ok(m.events.every(e => String(e.t) !== 'burn'));
    while (String(m.phase) === 'fight') await m.recordBattle({ records: [], points: [1, 0] });
  }
  await m.settle();
}
console.log('PASS direct picks: both seats keep every shared slot, no public collision event');
