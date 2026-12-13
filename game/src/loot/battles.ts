import type { Chest } from './rewards';
import type { Seal } from './fhe';
import { wardrobe, type LootStore } from './store';

const MAX_CHESTS = 5;

/** Reserve the private bonus until the end, even when its decrypt races a rematch. */
export class BattleDrops {
  private finished = new WeakSet<object>();
  private hits = new WeakMap<object, Seal>();
  private awaitingHit = new WeakSet<object>();
  constructor(private readonly store: LootStore = wardrobe,
    private readonly onAward?: (match: object, chests: Chest[]) => void) {}

  async privateHit(match: object, seal: Seal): Promise<void> {
    if (seal.source !== 'hit' || this.hits.has(match)) return;
    this.hits.set(match, seal);
    if (this.awaitingHit.delete(match)) {
      const chest = await this.store.grant(seal);
      this.onAward?.(match, [chest]);
    }
  }

  async finish(match: object, wins: number, autoplay: boolean, deal?: Seal): Promise<void> {
    if (this.finished.has(match)) return;
    this.finished.add(match);
    if (autoplay) return;
    // One for finishing and one per round won. D5 bot matches reserve the fifth slot.
    const count = Math.min(1 + wins, MAX_CHESTS - Number(!!deal));
    const seals: (Seal | undefined)[] = Array(count).fill(undefined);
    seals[0] = deal;
    const hit = this.hits.get(match);
    if (deal && hit) seals.push(hit);
    else if (deal) this.awaitingHit.add(match);
    const chests = await this.store.grantBatch(seals);
    this.onAward?.(match, chests);
  }
}
