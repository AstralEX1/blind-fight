// Mirrored FHE encryption key. deploy/mirror-fhe-keys.cjs copies the relayer's public key and CRS
// into /fhe/ at build time, so the first encryption downloads about 4.6 MB from this site instead of
// a remote S3 bucket. Without the mirror the SDK downloads the same files itself, as before.
//
// Safety: the SDK checks provided key bytes against KMSGeneration on Sepolia before it uses them.
// This module also offers the bytes only while the relayer still names the same key ids.

export interface MirroredFheKey {
  publicKeyBytes: { id: string; bytes: Uint8Array };
  crsBytes: { id: string; capacity: number; bytes: Uint8Array };
  metadata: { relayerUrl: string; chainId: number };
}

interface Manifest {
  relayerUrl: string;
  chainId: number;
  publicKey: { id: string; file: string; size: number };
  crs: { id: string; capacity: number; file: string; size: number };
}

const BASE = '/fhe/';
// Never follow a redirect off this origin before Play.
const SAME_ORIGIN: RequestInit = { mode: 'same-origin', redirect: 'error' };
const ID = /^\d{1,100}$/;
const FILE = /^[a-z]+-[0-9]{1,16}\.bin$/;

function valid(m: Manifest | null): m is Manifest {
  return !!m && /^https:\/\/[a-z0-9.-]+$/.test(m.relayerUrl) && Number.isSafeInteger(m.chainId) &&
    ID.test(m.publicKey?.id) && FILE.test(m.publicKey?.file) && m.publicKey.size > 0 &&
    ID.test(m.crs?.id) && FILE.test(m.crs?.file) && m.crs.size > 0 && m.crs.capacity === 2048;
}

async function bytes(file: string, size: number): Promise<Uint8Array> {
  const res = await fetch(BASE + file, SAME_ORIGIN);
  if (!res.ok) throw new Error('mirror ' + res.status);
  const out = new Uint8Array(await res.arrayBuffer());
  if (out.byteLength !== size) throw new Error('mirror size');
  return out;
}

let mirror: Promise<{ m: Manifest; pk: Uint8Array; crs: Uint8Array } | undefined> | undefined;

/** Same-origin static download only. Safe to start on the title screen; it never contacts Sepolia. */
export function preloadFheKey(): Promise<{ m: Manifest; pk: Uint8Array; crs: Uint8Array } | undefined> {
  mirror ??= (async () => {
    const res = await fetch(BASE + 'keys.json', SAME_ORIGIN);
    if (!res.ok) return undefined;
    const m = (await res.json().catch(() => null)) as Manifest | null;
    if (!valid(m)) return undefined;
    const [pk, crs] = await Promise.all([bytes(m.publicKey.file, m.publicKey.size), bytes(m.crs.file, m.crs.size)]);
    return { m, pk, crs };
  })().catch(() => {
    mirror = undefined; // A later Play may try again.
    return undefined;
  });
  return mirror;
}

async function liveIds(relayerUrl: string): Promise<{ pk: string; crs: string } | undefined> {
  const res = await fetch(relayerUrl + '/v2/keyurl', { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return undefined;
  const r = (await res.json()) as { response?: { fheKeyInfo?: { fhePublicKey?: { dataId?: string } }[]; crs?: Record<string, { dataId?: string }> } };
  const pk = r.response?.fheKeyInfo?.[0]?.fhePublicKey?.dataId;
  const crs = r.response?.crs?.['2048']?.dataId;
  return pk && crs ? { pk, crs } : undefined;
}

/**
 * After Play: returns the mirrored key when it matches the relayer's current key ids, else undefined.
 * Undefined is always safe; the SDK then downloads the key from the relayer as before.
 */
export async function mirroredFheKey(relayerUrl: string, chainId: number, waitMs = 45_000): Promise<MirroredFheKey | undefined> {
  try {
    // Stop as soon as either side is missing, or after waitMs. The SDK then downloads the key itself.
    const timer = new Promise<undefined>((r) => setTimeout(() => r(undefined), waitMs));
    const need = <T>(p: Promise<T | undefined>) => p.then((v) => v ?? Promise.reject(new Error('missing')));
    const both = await Promise.race([Promise.all([need(preloadFheKey()), need(liveIds(relayerUrl))]), timer]);
    if (!both) return undefined;
    const [local, live] = both;
    const { m, pk, crs } = local;
    if (m.relayerUrl !== relayerUrl || m.chainId !== chainId || m.publicKey.id !== live.pk || m.crs.id !== live.crs) return undefined;
    // The SDK takes ownership of the buffers it receives. Keep the originals for a later session.
    return {
      publicKeyBytes: { id: m.publicKey.id, bytes: pk.slice() },
      crsBytes: { id: m.crs.id, capacity: m.crs.capacity, bytes: crs.slice() },
      metadata: { relayerUrl, chainId },
    };
  } catch {
    return undefined;
  }
}
