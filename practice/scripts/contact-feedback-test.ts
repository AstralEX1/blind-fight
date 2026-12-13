// Run from game/ with node --import tsx scripts/contact-feedback-test.ts
import assert from 'node:assert/strict';
import { contactEvents } from '../src/render/contacts';
import type { SimEvent } from '../src/sim/world';

const contact = { t: 'hit', p: 1, by: 0, x: 540, y: 360, vx: 1, vy: 0, dmg: 11 } as const;
const single = [contact];
assert.equal(contactEvents(single), single);
const burst: SimEvent[] = Array.from({ length: 6 }, (_, i) => ({ ...contact, y: 340 + 8 * i }));
const death = { t: 'death', p: 1, by: 0, x: 550, y: 360, vx: 450, vy: -120, selfOut: false } as const;
burst.push(death);
const untouched = structuredClone(burst);
const grouped = contactEvents(burst);
assert.deepEqual(burst, untouched, 'visual coalescing must not change authoritative events');
assert.deepEqual(grouped, [{ ...contact, dmg: 66 }, death]);
assert.equal(grouped[1], death);
const separate: SimEvent[] = [
  contact, { ...contact, by: 1 }, { ...contact, p: 0 }, { ...contact, p: 0, x: 950 },
  { t: 'blocked', p: 0, x: 230, y: 400 }, contact, death,
];
assert.equal(contactEvents(separate), separate, 'different owners, targets, locations and non-contact events must survive');
const opposing = contactEvents([contact, { ...contact, vx: -1 }]);
assert.equal(opposing.length, 1);
assert(opposing[0].t === 'hit' && Number.isFinite(opposing[0].vx) && opposing[0].dmg === 22);
console.log('PASS direct and clustered visual contacts, ownership, KO order and immutable sim events');
