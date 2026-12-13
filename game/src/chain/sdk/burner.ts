// D5 source: contracts/client/burner.ts. Sync changes from the contract workspace.
// Burner session key: a random private key kept in localStorage, used as a viem local account.
// No wallet pop-ups. The key is never logged or returned; only the account object leaves this file.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { PrivateKeyAccount } from "viem/accounts";

export const BURNER_STORAGE_KEY = "blindfight.burner.v1";

export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** In-memory fallback for environments without localStorage (tests, private mode). */
export class MemoryStore implements KeyStore {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

export function browserStore(): KeyStore {
  try {
    const ls = (globalThis as { localStorage?: KeyStore }).localStorage;
    if (ls) return ls;
  } catch {
    // Access to localStorage can throw (sandboxed iframe); fall through.
  }
  return new MemoryStore();
}

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;

/** Load the burner account, creating and persisting a new key on first use or if the stored value is malformed. */
export function loadBurner(store: KeyStore = browserStore()): { account: PrivateKeyAccount; created: boolean } {
  let key: string | null = null;
  try {
    key = store.getItem(BURNER_STORAGE_KEY);
  } catch {
    key = null;
  }
  let created = false;
  if (!key || !KEY_RE.test(key)) {
    key = generatePrivateKey();
    created = true;
    try {
      store.setItem(BURNER_STORAGE_KEY, key);
    } catch {
      // Not persisted: the key lives for this page only.
    }
  }
  return { account: privateKeyToAccount(key as `0x${string}`), created };
}
