// Exercise the actual bot and PvP entry point, not just the local catalogue.
import assert from 'node:assert/strict';
import { FlowModel } from '../src/flow/model';
import { dealTable, DRAFT } from '../src/sim/carddata';
import { LocalLedger } from '../src/sim/local-ledger';
import { dealPools } from '../src/sim/pools';

const canonical = new Set(dealTable('vulnerability').map(c => c.id));
const seen = new Set<string>();
for (let seed = 0; seed < 24; seed++) {
  const bot = new FlowModel('?practice=1&lat=0', seed);
  const standard = new FlowModel('?lat=0', seed);
  const room = new FlowModel('?practice=1&lat=0', seed, { ledger: new LocalLedger(seed) });
  try {
    const [a, b] = await Promise.all([bot.matchReady, room.matchReady]);
    assert.deepEqual((await standard.matchReady).pools, dealPools(seed), 'default simulator must still replay D5');
    assert.equal(a.shown().length, DRAFT.mission.shown);
    assert.deepEqual(b.pools, dealPools(seed), 'practice extensions must stay out of PvP');
    assert.ok(b.shown().every(id => canonical.has(id)));
    assert.deepEqual(a.pools.upgrade, b.pools.upgrade);
    assert.deepEqual(a.pools.curse, b.pools.curse);
    for (const id of a.shown()) if (!dealTable('mission').some(c => c.id === id)) seen.add(id);
  } finally { bot.dispose(); room.dispose(); standard.dispose(); }
}
assert.ok(seen.size >= 4, `Play vs Bot offered only ${seen.size} new missions`);
console.log('PASS practice bot offers new missions; PvP and public drafts keep the D5 deal');
