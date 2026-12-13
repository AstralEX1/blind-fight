// A device profile is distinct from both the disposable report signer and the Sepolia account.
// Only this domain-separated one-use challenge is signed. The secret never crosses the socket.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { fromHex, hex } from '../net/sign';
import type { LeagueRequest } from './types';

const storage = 'bf.league.device.v1';
let local: Uint8Array | undefined;
export function hasProfile(): boolean {
  try { return !!local || !!localStorage.getItem(storage); } catch { return !!local; }
}
export function savedProfile(): boolean {
  try { return !!localStorage.getItem(storage); } catch { return false; }
}
function device() {
  if (local) return local;
  try {
    const saved = localStorage.getItem(storage);
    if (saved && secp256k1.utils.isValidSecretKey(fromHex(saved))) return local = fromHex(saved);
  } catch { /* Private browsing may deny persistent storage. */ }
  local = secp256k1.utils.randomSecretKey();
  try { localStorage.setItem(storage, hex(local)); } catch { /* Session profile. */ }
  return local;
}
export function identityMessage(nonce: string) {
  return new TextEncoder().encode('BLIND FIGHT / league profile / v1 / ' + nonce);
}
export function proof(nonce: string): LeagueRequest {
  if (!/^[a-f0-9]{64}$/.test(nonce)) throw new Error('Invalid league challenge.');
  const secret = device();
  return { t: 'proof', publicKey: hex(secp256k1.getPublicKey(secret)), signature: hex(secp256k1.sign(identityMessage(nonce), secret)) };
}
