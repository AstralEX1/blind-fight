import { MOVE } from '../sim/constants';
import type { SimEvent } from '../sim/world';

/**
 * A point-blank spread can land six times in one step. Present that as one contact with the summed damage.
 * Preserve event order and the authoritative data. The common path returns the incoming array unchanged.
 */
export function contactEvents(events: readonly SimEvent[]): readonly SimEvent[] {
  let output: SimEvent[] | undefined;
  for (let i = 1; i < events.length; i++) {
    const prev = output ? output[output.length - 1] : events[i - 1];
    const next = events[i];
    if (prev.t === 'hit' && next.t === 'hit' && prev.p === next.p && prev.by === next.by
      && Math.hypot(prev.x - next.x, prev.y - next.y) <= MOVE.hh * 2) {
      output ??= events.slice(0, i);
      const dmg = prev.dmg + next.dmg;
      const k = dmg > 0 ? next.dmg / dmg : 0;
      output[output.length - 1] = {
        ...prev, dmg,
        x: prev.x + (next.x - prev.x) * k, y: prev.y + (next.y - prev.y) * k,
      };
    } else output?.push(next);
  }
  return output ?? events;
}
