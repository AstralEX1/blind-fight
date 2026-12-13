// EIP-712 typed-data signing of the fight report with the seat's burner key (secp256k1 + keccak-256, @noble).
// The same digest is what the contract recovers in A1's `report(id, Report, sigA, sigB)` (DESIGN.md §Chain
// binding). Small self-contained encoder: atomic types, bytes32, string, uint32[] and nested structs.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { FightReport } from './report';

type Types = Record<string, { name: string; type: string }[]>;

const te = new TextEncoder();
export const hex = (b: Uint8Array): string => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(h: string): Uint8Array {
  const s = h.startsWith('0x') ? h.slice(2) : h;
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const kec = (b: Uint8Array) => keccak_256(b);
function concat(...a: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) { out.set(x, o); o += x.length; }
  return out;
}
function word(v: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let x = BigInt.asUintN(256, v);
  for (let i = 31; i >= 0; i--) { out[i] = Number(x & 0xffn); x >>= 8n; }
  return out;
}

function deps(primary: string, types: Types, found = new Set<string>()): Set<string> {
  if (found.has(primary) || !types[primary]) return found;
  found.add(primary);
  for (const f of types[primary]) deps(f.type.replace(/\[\]$/, ''), types, found);
  return found;
}
export function encodeType(primary: string, types: Types): string {
  const [, ...rest] = [...deps(primary, types)];
  return [primary, ...rest.sort()].map((t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(',')})`).join('');
}
const typeHash = (p: string, types: Types) => kec(te.encode(encodeType(p, types)));

function encodeValue(type: string, v: unknown, types: Types): Uint8Array {
  if (types[type]) return hashStruct(type, v as Record<string, unknown>, types);
  if (type.endsWith('[]')) {
    const inner = type.slice(0, -2);
    return kec(concat(...(v as unknown[]).map((x) => encodeValue(inner, x, types))));
  }
  if (type === 'string') return kec(te.encode(String(v)));
  if (type === 'bytes') return kec(fromHex(String(v)));
  if (type === 'bytes32') { const b = fromHex(String(v)); if (b.length !== 32) throw new Error('bytes32'); return b; }
  if (type === 'address') return word(BigInt(String(v)));
  if (type === 'bool') return word(v ? 1n : 0n);
  if (/^u?int\d*$/.test(type)) return word(BigInt(v as number | string | bigint));
  throw new Error(`eip712: unsupported type ${type}`);
}
export function hashStruct(primary: string, data: Record<string, unknown>, types: Types): Uint8Array {
  return kec(concat(typeHash(primary, types), ...types[primary].map((f) => encodeValue(f.type, data[f.name], types))));
}

export interface Domain { name: string; version: string; chainId: number; verifyingContract: string }
const DOMAIN_TYPE = [
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' },
];
export function typedDigest(domain: Domain, primary: string, types: Types, message: Record<string, unknown>): Uint8Array {
  const ds = hashStruct('EIP712Domain', domain as unknown as Record<string, unknown>, { ...types, EIP712Domain: DOMAIN_TYPE });
  return kec(concat(new Uint8Array([0x19, 0x01]), ds, hashStruct(primary, message, types)));
}

/** A seat proof uses a separate domain from reports. Its challenge is unique to this room and seat. */
export function validDuelChallenge(value: unknown): value is string {
  return typeof value === 'string' && /^0x[\da-fA-F]{64}$/.test(value);
}
export function duelSeatDigest(game: string, challenge: string): Uint8Array {
  if (!validDuelChallenge(challenge)) throw new Error('Invalid duel challenge');
  return typedDigest({ name: 'BlindFight Duel', version: '1', chainId: 11155111, verifyingContract: game },
    'DuelSeat', { DuelSeat: [{ name: 'challenge', type: 'bytes32' }] }, { challenge });
}

// ---------- fight report ----------

/** A1's struct, exactly as `BlindFight.REPORT_TYPEHASH` (feat/contracts-scaffold @ fda8769). */
export const REPORT_TYPES: Types = {
  FightReport: [
    { name: 'matchId', type: 'uint256' },
    { name: 'round', type: 'uint8' },
    { name: 'winner', type: 'uint8' },
    { name: 'killsHash', type: 'bytes32' },
  ],
};
/** Placeholder on-chain id until the lobby binds the id from A1's match-creation event (DESIGN.md §6). */
export const matchIdOf = (code: string): bigint => BigInt(hex(kec(te.encode(`blindfight:${code}`))));
/** keccak256(abi.encodePacked(uint16[])): Solidity pads each array element to 32 bytes (A1 client `killsHash`). */
export const killsHash = (words: number[]): string => hex(kec(concat(...words.map((w) => word(BigInt(w & 0xffff))))));
/** Bound on-chain ids per lobby code (set by the room when the match exists on chain). */
export const boundIds = new Map<string, bigint>();
export function reportMessage(r: FightReport): Record<string, unknown> {
  return { matchId: boundIds.get(r.match) ?? matchIdOf(r.match), round: r.n, winner: r.winner, killsHash: killsHash(r.kills) };
}
export function reportDigest(r: FightReport, d: { chainId: number; contract: string }): Uint8Array {
  return typedDigest({ name: 'BlindFight', version: '1', chainId: d.chainId, verifyingContract: d.contract }, 'FightReport', REPORT_TYPES, reportMessage(r));
}

// ---------- burner key ----------

export function addressOf(secretKey: Uint8Array): string {
  const pub = secp256k1.getPublicKey(secretKey, false); // 65 bytes, 0x04 prefix
  return hex(kec(pub.slice(1)).slice(12));
}
/** 65-byte Ethereum signature r || s || v (v = 27 + recovery bit). */
export function signDigest(digest: Uint8Array, secretKey: Uint8Array): string {
  const rec = secp256k1.sign(digest, secretKey, { prehash: false, format: 'recovered' }); // recovery byte first
  return hex(concat(rec.slice(1, 65), new Uint8Array([27 + rec[0]])));
}
export function recoverAddress(digest: Uint8Array, sig: string): string {
  const b = fromHex(sig);
  if (b.length !== 65) throw new Error('sig length');
  const v = b[64] >= 27 ? b[64] - 27 : b[64];
  const pub = secp256k1.recoverPublicKey(concat(new Uint8Array([v]), b.slice(0, 64)), digest, { prehash: false });
  const full = secp256k1.Point.fromBytes(pub).toBytes(false);
  return hex(kec(full.slice(1)).slice(12));
}
export function signReport(r: FightReport, d: { chainId: number; contract: string }, secretKey: Uint8Array): string {
  return signDigest(reportDigest(r, d), secretKey);
}
export function verifyReportSig(r: FightReport, d: { chainId: number; contract: string }, sig: string, addr: string): boolean {
  try {
    return recoverAddress(reportDigest(r, d), sig).toLowerCase() === addr.toLowerCase();
  } catch {
    return false;
  }
}
export function newBurner(): Uint8Array {
  return secp256k1.utils.randomSecretKey();
}
