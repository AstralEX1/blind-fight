import { sealedFinish, type Seal } from './fhe';
import { GEAR, STARTERS, TIERS } from './catalog';
import { earn, emptyInventory, openChests, unlock, type Chest, type Inventory, type Random } from './rewards';

export const LOOT_KEY = 'bf.wardrobe.v1';

const random: Random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000;

export function decode(raw: string | null): Inventory {
  if (!raw) return emptyInventory();
  let saved: Partial<Inventory>;
  try { saved = JSON.parse(raw); } catch { return emptyInventory(); }
  if (!saved || typeof saved !== 'object') return emptyInventory();
  const nat = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  const earned = nat(saved.earned) ? saved.earned : 0;
  const seen = new Set<number>();
  const pending: Chest[] = [];
  if (Array.isArray(saved.pending)) for (const c of saved.pending) {
    if (!c || !nat(c.id) || c.id < 1 || c.id > earned || seen.has(c.id) || !TIERS.includes(c.tier)) continue;
    seen.add(c.id);
    const chest: Chest = { id: c.id, tier: c.tier };
    if (c.seal && sealedFinish(c.seal)?.rarity === c.tier) chest.seal = { source: c.seal.source, finish: c.seal.finish };
    pending.push(chest);
  }
  return {
    pending, earned,
    shards: nat(saved.shards) ? saved.shards : 0,
    owned: [...new Set([...STARTERS, ...(Array.isArray(saved.owned) ? saved.owned.filter(key => GEAR.has(key)) : [])])],
  };
}

/** One write covers removal, unlocks and refunds. Web Locks serialize tabs on supported origins.
 * Storage-restricted players can keep collecting in this page, with a visible session-only label. */
export class LootStore {
  private memory: Inventory | null = null;
  private listeners = new Set<() => void>();
  constructor(private readonly rng: Random = random) {}

  get temporary(): boolean { return this.memory !== null; }

  read(): Inventory {
    if (this.memory) return structuredClone(this.memory);
    try { return decode(localStorage.getItem(LOOT_KEY)); }
    catch { this.memory = emptyInventory(); return emptyInventory(); }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    const refresh = (event: StorageEvent) => {
      if (!this.temporary && (event.key === null || event.key === LOOT_KEY)) listener();
    };
    window.addEventListener('storage', refresh);
    return () => { this.listeners.delete(listener); window.removeEventListener('storage', refresh); };
  }

  private async update<T>(change: (state: Inventory) => T): Promise<T> {
    let entered = false;
    const write = () => {
      entered = true;
      const state = this.read();
      const result = change(state);
      try {
        if (this.memory) this.memory = state;
        else localStorage.setItem(LOOT_KEY, JSON.stringify(state));
      } catch { this.memory = state; }
      return result;
    };
    let result: T;
    try {
      result = !this.temporary && typeof navigator !== 'undefined' && navigator.locks
        ? await navigator.locks.request(LOOT_KEY, write) : write();
    } catch (error) {
      if (entered) throw error;
      // Web Locks may be blocked independently of storage (e.g. embedded contexts).
      result = write();
    }
    this.listeners.forEach(fn => fn());
    return result;
  }

  grantBatch(seals: (Seal | undefined)[]): Promise<Chest[]> {
    return this.update(state => seals.map(seal => earn(state, this.rng, seal)));
  }
  grant(seal?: Seal): Promise<Chest> { return this.update(state => earn(state, this.rng, seal)); }
  open(ids: readonly number[]) { return this.update(state => openChests(state, ids, this.rng)); }
  buy(key: string) { return this.update(state => unlock(state, key)); }
}

export const wardrobe = new LootStore();
