// BLIND FIGHT: plaintext game logic shared by the browser client and the contract tests.
// Every function here mirrors contracts/BlindFight.sol exactly; tests check the agreement.
// Layout and rules: docs/DESIGN.md.
import { encodePacked, keccak256 } from "viem";

export const ROUNDS = 6;
export const MAX_KILLS = 8;
export const NONE = 255;
export const SECRET_ROUNDS = [1, 2, 6] as const;
export type SecretCategory = 0 | 1 | 2; // 0 Vulnerability, 1 Mission, 2 Intrigue

export const KIND = { NONE: 0, COMEBACK: 1, INSURANCE: 2, ALL_IN: 3, SABOTAGE: 4, FINAL_BLOW: 5, HUNTER: 6 } as const;

export enum Mode {
  None = 0,
  Bot = 1,
  PvP = 2,
}
export enum Phase {
  None = 0,
  WaitingForB = 1,
  Active = 2,
  Finalized = 3,
  Settled = 4,
  Aborted = 5,
}

const bits = (x: number, off: number, mask: number) => (x >>> off) & mask;

// ---------------------------------------------------------------- secret deals (from secretSeed)

/** Deal key of category c: r (3 bits), step = 2s+1, x (3 bits) at bit 8*c of secretSeed. */
export function dealKey(secretSeed: number, c: SecretCategory) {
  const base = 8 * c;
  return { r: bits(secretSeed, base, 7), step: (bits(secretSeed, base + 3, 3) << 1) | 1, x: bits(secretSeed, base + 5, 7) };
}

/** card(i) = ((r + step*i) mod 8) XOR x. Positions 0..7 give 8 distinct cards. */
export function cardAt(secretSeed: number, c: SecretCategory, i: number) {
  const { r, step, x } = dealKey(secretSeed, c);
  return (((r + ((step * i) & 0xff)) & 0xff) & 7) ^ x;
}

/** Shared secret pools: Vulnerability 3 cards, Mission 4, Intrigue 4. Mission reserve = positions 4..7 (contract only). */
export function secretPools(secretSeed: number) {
  const pos = (c: SecretCategory, n: number) => Array.from({ length: n }, (_, i) => cardAt(secretSeed, c, i));
  return { vulnerability: pos(0, 3), mission: pos(1, 4), intrigue: pos(2, 4) };
}

// ---------------------------------------------------------------- public deals (from publicSeed)

/** Catalog ids sorted by keccak256(abi.encodePacked(uint32 seed, uint8 domain, uint8 id)). Mirrors BlindFight.shuffle. */
export function shuffle(seed: number, domain: number, n: number): number[] {
  const keyed = Array.from({ length: n }, (_, i) => ({
    i,
    k: BigInt(keccak256(encodePacked(["uint32", "uint8", "uint8"], [seed >>> 0, domain, i]))),
  }));
  keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  return keyed.map((e) => e.i);
}

export function publicDeals(publicSeed: number) {
  const up = shuffle(publicSeed, 1, 16);
  return { upgrade3: up.slice(0, 4), upgrade5: up.slice(4, 8), curse: shuffle(publicSeed, 2, 8).slice(0, 3) };
}

// ---------------------------------------------------------------- picks

/** Pad trick: the public byte sent at pick time. Uniform and independent of `slot` because `pad` is uniform. */
export function maskPick(slot: number, pad: number) {
  if (slot < 0 || slot > 3) throw new Error("slot must be 0..3");
  return (slot - pad + 256) & 0xff;
}
export const unmask = (pad: number, masked: number) => ((pad + masked) & 0xff) & 3;

export function randomPads(): [number, number, number] {
  const b = new Uint8Array(3);
  crypto.getRandomValues(b);
  return [b[0], b[1], b[2]];
}

/** Ban 1 of 3, then a fair coin picks one of the other two: k = ban+1+coin; slot = k>=3 ? k-3 : k. */
export function banResult(ban: number, coin: number) {
  const k = ban + 1 + coin;
  return k >= 3 ? k - 3 : k;
}

// ---------------------------------------------------------------- kills, hints

export type Kill = { facts: number; killer: 0 | 1; victim: 0 | 1 };

export const encodeKill = (k: Kill) => ((k.facts & 0xffff) | (k.killer << 16) | (k.victim << 17)) >>> 0;
export const decodeKill = (w: number): Kill => ({ facts: w & 0xffff, killer: ((w >>> 16) & 1) as 0 | 1, victim: ((w >>> 17) & 1) as 0 | 1 });

// Card property words (scripts/gen-cards.ts, docs/DESIGN.md section 4).
export const maskOfProps = (p: number) => p & 0xffff;
export const hitOf = (props: number, facts: number) => (maskOfProps(props) & facts) !== 0;

/**
 * Hints the owner of `seat` derives locally from its own cards and the public kill list
 * (the contract's encrypted killer hint covers the opponent's Vulnerability).
 */
export function localHints(seat: 0 | 1, myVulnProps: number, myMissionProps: number, round: number, kills: Kill[]) {
  let myVulnHit = 0; // bit k: kill k hit my Vulnerability
  let missionHits = 0; // bit k: kill k advanced my Mission
  kills.forEach((k, i) => {
    if (k.killer === k.victim) return;
    if (k.victim === seat && hitOf(myVulnProps, k.facts)) myVulnHit |= 1 << i;
    if (round >= 2 && k.killer === seat && hitOf(myMissionProps, k.facts)) missionHits |= 1 << i;
  });
  return { myVulnHit, missionHits };
}

// ---------------------------------------------------------------- EIP-712 fight report (PvP)

export const reportTypes = {
  FightReport: [
    { name: "matchId", type: "uint256" },
    { name: "round", type: "uint8" },
    { name: "winner", type: "uint8" },
    { name: "killsHash", type: "bytes32" },
  ],
} as const;

/** keccak256(abi.encodePacked(uint32[])): Solidity pads each array element to 32 bytes. */
export const killsHash = (words: number[]) =>
  keccak256(words.length ? encodePacked(words.map(() => "uint256" as const), words.map((w) => BigInt(w >>> 0))) : "0x");

export const reportDomain = (chainId: number, verifyingContract: `0x${string}`) => ({
  name: "BlindFight",
  version: "1",
  chainId,
  verifyingContract,
});

// ---------------------------------------------------------------- plaintext score model

export type SeatSecrets = { vuln: number; mission: number; intrigue: number }; // packed property words (0 = none)
export type MatchFacts = { wins: [number, number]; lastKiller: 0 | 1 | 2; reports: { round: number; kills: Kill[] }[] };

/** Plaintext model of prepareScore + finalize. Returns the breakdown and the outcome (0 draw, 1 A, 2 B). */
export function scoreModel(roundWinPoints: number, sec: [SeatSecrets, SeatSecrets], f: MatchFacts) {
  const vulnHits = [0, 0];
  const progress = [0, 0];
  const hunter = [0, 0];
  for (const r of f.reports) {
    for (const k of r.kills) {
      if (k.killer === k.victim) continue;
      if (hitOf(sec[k.victim].vuln, k.facts)) vulnHits[k.victim]++;
      if (r.round >= 2 && hitOf(sec[k.killer].mission, k.facts)) progress[k.killer]++;
      if (r.round === ROUNDS && hitOf(sec[k.killer].intrigue, k.facts)) hunter[k.killer]++;
    }
  }
  const kind = sec.map((s) => (s.intrigue >>> 24) & 0xf);
  const param = sec.map((s) => (s.intrigue >>> 16) & 0xff);
  const out = [0, 1].map((s) => {
    const o = 1 - s;
    const vPts = (sec[s].vuln >>> 16) & 0xff;
    const shield = kind[s] === KIND.INSURANCE ? param[s] : 0;
    const effHits = Math.max(0, vulnHits[s] - shield);
    const target = (sec[s].mission >>> 24) & 0xf;
    const mReward = (sec[s].mission >>> 16) & 0xff;
    const base = kind[s] === KIND.ALL_IN ? mReward * 2 : mReward;
    const cut = kind[o] === KIND.SABOTAGE ? param[o] : 0;
    const met = progress[s] >= target;
    const reward = met ? Math.max(0, base - cut) : 0;
    const penalty = !met && kind[s] === KIND.ALL_IN ? param[s] : 0;
    let bonus = hunter[s] * param[s];
    if (f.wins[s] < f.wins[o] && kind[s] === KIND.COMEBACK) bonus += param[s];
    if (f.lastKiller === s && kind[s] === KIND.FINAL_BLOW) bonus += param[s];
    return { effHits, gainFromOpp: 0, reward, penalty, bonus, met, vPts };
  });
  out[0].gainFromOpp = out[1].effHits * out[1].vPts;
  out[1].gainFromOpp = out[0].effHits * out[0].vPts;
  const pos = [0, 1].map((s) => roundWinPoints * f.wins[s] + out[s].gainFromOpp + out[s].reward + out[s].bonus);
  const aStar = pos[0] + out[1].penalty;
  const bStar = pos[1] + out[0].penalty;
  const tie = f.wins[0] > f.wins[1] ? 1 : f.wins[1] > f.wins[0] ? 2 : 0;
  const outcome = aStar > bStar ? 1 : bStar > aStar ? 2 : tie;
  return { seats: out, pos, net: [pos[0] - out[0].penalty, pos[1] - out[1].penalty], outcome };
}
