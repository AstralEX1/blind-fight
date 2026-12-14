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

/** Explicit test store. Never substitute this for browser storage. */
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
  const ls = globalThis.localStorage;
  if (typeof Storage === "undefined" || !(ls instanceof Storage)) throw new Error("Browser storage unavailable");
  return ls;
}

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;

/** Never create a replacement account when inspecting an existing session. */
export function loadBurner(store: KeyStore = browserStore(), existingOnly = false): { account: PrivateKeyAccount; created: boolean } {
  let key = store.getItem(BURNER_STORAGE_KEY);
  let created = false;
  if (!key || !KEY_RE.test(key)) {
    if (existingOnly || (key !== null && !(store instanceof MemoryStore))) throw new Error("Saved account unavailable");
    key = generatePrivateKey();
    created = true;
    store.setItem(BURNER_STORAGE_KEY, key);
  }
  if (store.getItem(BURNER_STORAGE_KEY) !== key) throw new Error("Cannot verify saved account");
  return { account: privateKeyToAccount(key as `0x${string}`), created };
}
