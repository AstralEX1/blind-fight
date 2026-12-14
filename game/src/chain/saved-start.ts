// Only the startup window is resumable: after a private lock the local fight
// and planned cards cannot be reconstructed from the SDK's transaction journal.
import type { Hex } from 'viem';
import type { KeyStore } from './sdk/burner';

export interface StartSlot { key: string; address: Hex }
const index = (contract: Hex) => `blindfight.start.v5:${contract.toLowerCase()}`;

function readStart(contract: Hex, store: KeyStore): StartSlot | undefined {
  const raw = store.getItem(index(contract));
  if (raw === null) return;
  const slot = JSON.parse(raw) as StartSlot;
  if (!slot.key.startsWith(`${contract.toLowerCase()}:`) || !/^0x[0-9a-f]{40}$/i.test(slot.address)) throw Error('Invalid saved slot');
  return slot;
}

export function currentStart(contract: Hex, store?: KeyStore): StartSlot | undefined {
  try { return readStart(contract, store ?? localStorage); } catch { return undefined; }
}

export function verifySlot(contract: Hex, store: KeyStore, expected: StartSlot): void {
  const slot = readStart(contract, store);
  if (slot?.key !== expected.key || slot.address !== expected.address) throw Error('Saved session changed');
}

export function openStart(contract: Hex, address: Hex, store: KeyStore, expected?: StartSlot): StartSlot {
  const existing = readStart(contract, store);
  if ((expected && (existing?.key !== expected.key || expected.address !== address)) || (existing && existing.address !== address)) {
    throw new Error('Saved session changed');
  }
  const slot = existing ?? { key: `${contract.toLowerCase()}:${crypto.randomUUID()}`, address };
  if (!existing) store.setItem(index(contract), JSON.stringify(slot));
  verifySlot(contract, store, slot);
  return slot;
}

export function finishStart(contract: Hex, slot: StartSlot): void {
  try {
    if (currentStart(contract)?.key === slot.key) localStorage.removeItem(index(contract));
  } catch { /* A missing store cannot offer a resume. */ }
}

export function startState(slot: StartSlot, store: KeyStore, existing = false): 'resume' | 'check' | undefined {
  const raw = store.getItem(`blindfight.match.v5:${slot.key.toLowerCase()}:${slot.address.toLowerCase()}`);
  if (existing && raw === null) throw Error('Missing saved journal');
  if (raw === null) return;
  const s = JSON.parse(raw);
  if (s.v !== 5 || s.mode !== 'bot' || s.seat !== 0) throw new Error('Invalid saved session');
  if (!s.matchId) return s.grant || s.sending || s.hashes?.setup ? 'check' : undefined;
  return /^[1-9]\d*$/.test(s.matchId) && Array.isArray(s.pads) && s.pads.length === 5 &&
    s.pads.every((n: number) => Number.isInteger(n) && n >= 0 && n < 256) &&
    !Object.keys(s.picks ?? {}).length && !Object.keys(s.reports ?? {}).length ? 'resume' : 'check';
}

/** Local inspection only. Do not create a new account, take a lock or contact Sepolia on the title. */
export async function startAction(slot: StartSlot): Promise<'resume' | 'check' | undefined> {
  try {
    const action = startState(slot, localStorage, true);
    if (action !== 'resume') return action;
    const { browserStore, loadBurner } = await import('./sdk/burner');
    if (loadBurner(browserStore(), true).account.address !== slot.address) return 'check';
    const locks = await navigator.locks?.query();
    if (locks?.held?.some(l => l.name === `blindfight.burner.${slot.address.toLowerCase()}`)) return 'check';
    return 'resume';
  } catch { return 'check'; }
}
