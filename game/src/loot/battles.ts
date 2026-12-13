import type { Seal } from './fhe';
import { wardrobe, type LootStore } from './store';
import type { Chest } from './rewards';

/** Match objects survive a reconnect but are replaced on rematch. A tied timeout
 * is replayed without a point. A double KO is one battle, even with two points. */
export class BattleDrops {
  private booked = new WeakMap<object, number>();
  constructor(private readonly store: LootStore = wardrobe) {}

  async record(match: object, number: number, points: readonly [number, number], autoplay: boolean, seal?: Seal): Promise<Chest | null> {
    if (autoplay || (!points[0] && !points[1]) || number <= (this.booked.get(match) ?? 0)) return null;
    // Reserve before awaiting the write, so repeated end messages cannot award twice.
    const first = !this.booked.has(match);
    this.booked.set(match, number);
    return this.store.grant(first ? seal : undefined);
  }
}
