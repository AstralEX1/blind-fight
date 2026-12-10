// FNV-1a over the JSON of the full state every 10 ticks. JSON number text is shortest-round-trip, so equal text == equal bits.
import { MAPS, baseStats, makeWorld, step } from './core';
import type { PlayerInput } from './core';
import { rng } from '../../../game/src/sim/bot';

export function inputs(seed: number, n: number): [PlayerInput, PlayerInput][] {
  const r = rng(seed);
  const mk = (): PlayerInput => ({
    mx: Math.round((r() * 2 - 1) * 100) / 100, jumpHeld: r() < 0.5, jumpPressed: r() < 0.1,
    aim: Math.round(r() * 6283) / 1000 - 3.1415, fire: r() < 0.15, block: r() < 0.02, crouch: r() < 0.1,
  });
  return Array.from({ length: n }, () => [mk(), mk()]);
}

export function simHash(ins: [PlayerInput, PlayerInput][]): string {
  const w = makeWorld(MAPS[0], [baseStats(), baseStats()]);
  let h = 0x811c9dc5;
  ins.forEach((i, k) => {
    step(w, i);
    if (k % 10 === 0) {
      const s = JSON.stringify({ p: w.players, b: w.bullets, nb: w.nextBulletId, t: w.time });
      for (let c = 0; c < s.length; c++) { h ^= s.charCodeAt(c); h = Math.imul(h, 0x01000193) >>> 0; }
    }
  });
  return h.toString(16);
}
