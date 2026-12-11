// Snapshot delta: the server sends only the top-level keys (and, for players, the fields) that changed since
// the last snapshot sent to that client. TCP delivers in order, so the client merges each delta into the last
// full snapshot it holds. The first snapshot of a fight (and after a resume) is full.
// encodeWorld() returns live references into the world, so the differ keeps JSON text, never objects.
import type { WorldSnap } from './snapshot';

export type SnapDelta = Partial<Omit<WorldSnap, 'p' | 'rn'>> & { p?: [Record<string, unknown>, Record<string, unknown>]; rn?: 0 | 1 };

export class SnapDiffer {
  private keys: Map<string, string> | null = null;
  private pl: [Map<string, string>, Map<string, string>] | null = null;

  reset(): void { this.keys = null; this.pl = null; }

  /** Full snapshot (and the new base) when no base exists, else the delta. */
  next(cur: WorldSnap): { w?: WorldSnap; d?: SnapDelta } {
    const keys = new Map<string, string>();
    for (const k of Object.keys(cur)) if (k !== 'p') keys.set(k, JSON.stringify((cur as unknown as Record<string, unknown>)[k]));
    const pl: [Map<string, string>, Map<string, string>] = [new Map(), new Map()];
    for (const i of [0, 1] as const) for (const [f, v] of Object.entries(cur.p[i])) pl[i].set(f, JSON.stringify(v));
    const prevK = this.keys, prevP = this.pl;
    this.keys = keys; this.pl = pl;
    keys.delete('rc'); // the reach table is one-shot: never part of the base
    if (!prevK || !prevP) return { w: JSON.parse(JSON.stringify(cur)) };
    const d: Record<string, unknown> = {};
    for (const [k, v] of keys) if (prevK.get(k) !== v) d[k] = JSON.parse(v);
    if (cur.rc) d.rc = cur.rc;
    if (prevK.has('rn') && !keys.has('rn')) d.rn = 0;
    const pd: [Record<string, unknown>, Record<string, unknown>] = [{}, {}];
    let any = false;
    for (const i of [0, 1] as const) for (const [f, v] of pl[i]) if (prevP[i].get(f) !== v) { pd[i][f] = JSON.parse(v); any = true; }
    if (any) d.p = pd;
    return { d: d as SnapDelta };
  }
}

/** Client side: apply a delta to the last base. Shallow: clone the result before the sim may touch it. */
export function mergeSnap(prev: WorldSnap, d: SnapDelta): WorldSnap {
  const out = { ...prev, ...d, p: [{ ...prev.p[0], ...(d.p?.[0] ?? {}) }, { ...prev.p[1], ...(d.p?.[1] ?? {}) }] } as WorldSnap & { rn?: number };
  if (!d.rc) delete out.rc;
  if (d.rn === 0) delete out.rn;
  return out;
}
