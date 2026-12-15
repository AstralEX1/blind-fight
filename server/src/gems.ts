// S6 Secret League: wallet link (EIP-191) and the in-game Gems jackpot. Gems have no cash value.
import type { DatabaseSync } from 'node:sqlite';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { walletMessage, type JackpotResult } from '../../game/src/league/types';

export const JACKPOT_TOTAL = 1250;
const SHARES = [600, 300, 100];
const OVERALL = 250;
type Faction = 0 | 1 | 2;
export type PlayerPoints = { address: string; pts: [number, number, number] };

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** EIP-191 personal_sign recovery. Returns the lowercase signer address, or null for any malformed or invalid input. */
export function recoverPersonal(message: string, signature: string): string | null {
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return null;
  const body = new TextEncoder().encode(message);
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`);
  const digest = keccak_256(new Uint8Array([...prefix, ...body]));
  const raw = Buffer.from(signature.slice(2), 'hex');
  const v = raw[64], recovery = v >= 27 ? v - 27 : v;
  if (recovery !== 0 && recovery !== 1) return null;
  try {
    const sig = secp256k1.Signature.fromBytes(raw.subarray(0, 64), 'compact');
    if (sig.hasHighS()) return null; // EIP-2: one valid encoding per signature
    const point = sig.addRecoveryBit(recovery).recoverPublicKey(digest);
    return '0x' + hex(keccak_256(point.toBytes(false).subarray(1)).subarray(12));
  } catch { return null; }
}

/** True only if `signature` is the burner's EIP-191 signature of the wallet link text for `nonce`. */
export function verifyWalletLink(address: unknown, signature: unknown, nonce: unknown): boolean {
  if (typeof address !== 'string' || !ADDRESS.test(address) || typeof nonce !== 'string' || !/^[0-9a-f]{64}$/.test(nonce)) return false;
  return recoverPersonal(walletMessage(nonce), String(signature)) === address.toLowerCase();
}

// Floor split of `amount` among `n` winners; any remainder is not paid (owner rule: ties split, floor).
const split = (amount: number, n: number) => Math.floor(amount / n);

/**
 * Pure jackpot table (ARCH §6, owner rule 2026-12-14: the league is scored by POINTS, never by player counts).
 * Faction pool: factions rank by season points = the sum of the 7 published day totals (`totals`; defaults to the sum of
 * the published player points, which is the same number). Fewest positive points gets 600, next 300, third 100; factions with
 * equal points pool their shares and split them (floor). A faction with 0 points gets nothing. Inside a faction the share
 * goes to the player with the most points there among players whose prize faction it is (prize faction = the faction
 * where the player has the most points, lowest id on a tie); ties split (floor). No such player: the share is not paid.
 * Top Overall: +250 to the most total points, ties split. Daily pick counts are public information only.
 */
export function jackpot(players: PlayerPoints[], totals?: readonly [number, number, number]): JackpotResult {
  const clean = (n: unknown) => Math.max(0, Math.floor(Number(n) || 0));
  const live = players
    .map(p => ({ address: p.address.toLowerCase(), pts: p.pts.map(clean) as number[] }))
    .filter(p => p.pts.some(n => n > 0));
  const awards: JackpotResult['awards'] = [];
  const score = ([0, 1, 2] as Faction[]).map(f => totals ? clean(totals[f]) : live.reduce((a, p) => a + p.pts[f], 0));
  if (!live.length) return { awards };
  const prize = live.map(p => p.pts.indexOf(Math.max(...p.pts)) as Faction); // indexOf = lowest id on a tie
  // Lower positive season totals earn larger shares. Factions with equal points pool and split their shares.
  const order = ([0, 1, 2] as Faction[]).filter(f => score[f] > 0).sort((a, b) => score[a] - score[b] || a - b);
  const share = [0, 0, 0];
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j < order.length && score[order[j]] === score[order[i]]) j++;
    const pool = SHARES.slice(i, j).reduce((a, b) => a + b, 0);
    for (let k = i; k < j; k++) share[order[k]] = split(pool, j - i);
    i = j;
  }
  for (const f of [...order].sort()) { // output in faction id order
    const members = live.filter((p, i) => prize[i] === f && p.pts[f] > 0);
    if (!members.length) continue;
    const best = Math.max(...members.map(p => p.pts[f]));
    const top = members.filter(p => p.pts[f] === best);
    const amount = split(share[f], top.length);
    if (amount > 0) for (const p of top) awards.push({ address: p.address, reason: 'faction', faction: f, amount });
  }
  const total = live.map(p => p.pts[0] + p.pts[1] + p.pts[2]);
  const max = Math.max(...total);
  const overall = live.filter((_, i) => total[i] === max);
  const amount = split(OVERALL, overall.length);
  if (amount > 0) for (const p of overall) awards.push({ address: p.address, reason: 'overall', faction: null, amount });
  return { awards };
}

/** Wallet links and Gems ledger in the league database. Every write is idempotent. */
export class Gems {
  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS league_wallets (player INTEGER PRIMARY KEY, address TEXT UNIQUE NOT NULL, linkedAt INTEGER);
      CREATE TABLE IF NOT EXISTS gem_awards (
        season TEXT NOT NULL, address TEXT NOT NULL, reason TEXT NOT NULL, faction INTEGER, amount INTEGER NOT NULL,
        claimedBy INTEGER, PRIMARY KEY(season,address,reason));
      CREATE TABLE IF NOT EXISTS gems (player INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0);
    `);
  }
  wallet(player: number): string | null {
    return (this.db.prepare('SELECT address FROM league_wallets WHERE player=?').get(player)?.address as string | undefined) ?? null;
  }
  balance(player: number): number {
    return Number(this.db.prepare('SELECT balance FROM gems WHERE player=?').get(player)?.balance ?? 0);
  }
  /** One permanent address per profile and one profile per address. Re-linking the same pair is a no-op. */
  link(player: number, address: string, now: number): 'linked' | 'same' | 'taken' | 'other' {
    const addr = address.toLowerCase();
    const mine = this.wallet(player);
    if (mine) return mine === addr ? 'same' : 'other';
    if (this.db.prepare('SELECT 1 FROM league_wallets WHERE address=?').get(addr)) return 'taken';
    this.db.prepare('INSERT INTO league_wallets VALUES(?,?,?)').run(player, addr, now);
    this.claim(addr);
    return 'linked';
  }
  /** Store a season's awards once; credit any linked profile. Call inside the caller's transaction. */
  award(season: string, result: JackpotResult): number {
    let added = 0;
    for (const a of result.awards) {
      added += Number(this.db.prepare('INSERT OR IGNORE INTO gem_awards(season,address,reason,faction,amount) VALUES(?,?,?,?,?)')
        .run(season, a.address.toLowerCase(), a.reason, a.faction, a.amount).changes);
      this.claim(a.address.toLowerCase());
    }
    return added;
  }
  private claim(address: string): void {
    const owner = this.db.prepare('SELECT player FROM league_wallets WHERE address=?').get(address)?.player;
    if (owner === undefined) return;
    const due = this.db.prepare('SELECT coalesce(sum(amount),0) n FROM gem_awards WHERE address=? AND claimedBy IS NULL').get(address);
    const amount = Number(due?.n ?? 0);
    if (!amount) return;
    this.db.prepare('UPDATE gem_awards SET claimedBy=? WHERE address=? AND claimedBy IS NULL').run(owner as number, address);
    this.db.prepare('INSERT INTO gems VALUES(?,?) ON CONFLICT(player) DO UPDATE SET balance=balance+excluded.balance').run(owner as number, amount);
  }
  awarded(season: string): JackpotResult | null {
    const rows = this.db.prepare('SELECT address,reason,faction,amount FROM gem_awards WHERE season=? ORDER BY reason DESC, faction, address').all(season);
    return rows.length ? { awards: rows.map(r => ({ address: String(r.address), reason: r.reason as 'faction' | 'overall',
      faction: r.faction === null ? null : Number(r.faction) as Faction, amount: Number(r.amount) })) } : null;
  }
}
