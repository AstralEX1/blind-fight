// D5 source: contracts/client/blindfight.ts. Sync changes from the contract workspace.
// BLIND FIGHT: plaintext game logic shared by the browser client and the contract tests.
// Every function here mirrors contracts/BlindFight.sol exactly; tests check the agreement.
// Layout and rules: docs/DESIGN.md.
import { encodePacked, keccak256 } from "viem";

export const ROUNDS = 6;
export const NONE = 255;
export const RULESET_VERSION = 5;
export const SECRET_ROUNDS = [1, 2, 4, 5, 6] as const;
export type SecretRound = (typeof SECRET_ROUNDS)[number];
export type PickPads = [number, number, number, number, number];
export const isSecretRound = (round: number): round is SecretRound => SECRET_ROUNDS.some((r) => r === round);
export type SecretCategory = 0 | 1 | 2; // 0 Vulnerability, 1 Mission, 2 Intrigue

export { CARDS } from "./cards.gen";
import { CARDS, FactName } from "./cards.gen";

export const MAX_KILLS = CARDS.maxKills; // cards.json killFactEncoding (S5)
export type { FactName } from "./cards.gen";

/** Intrigue rule kinds (CardTable.intrigue, scripts/gen-cards.ts KINDS). */
export const KIND = {
  NONE: 0,
  COMEBACK: 1,
  INSURANCE: 2,
  ALL_IN: 3,
  SABOTAGE: 4,
  FINAL_BLOW: 5,
  BOUNTY: 6,
  CLEAN_SHEET: 7,
  JACKPOT: 8,
  SAFETY_NET: 9,
} as const;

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

/** Two disjoint Vulnerability and Mission offers, and the final Intrigue offer. */
export function secretPools(secretSeed: number) {
  const pos = (c: SecretCategory, n: number, start = 0) => Array.from({ length: n }, (_, i) => cardAt(secretSeed, c, start + i));
  return { vulnerability: pos(0, 3), mission: pos(1, 4), vuln2: pos(0, 3, 3), mission2: pos(1, 4, 4), intrigue: pos(2, 4) };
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

export function randomPads(): PickPads {
  const b = crypto.getRandomValues(new Uint8Array(SECRET_ROUNDS.length));
  return [b[0], b[1], b[2], b[3], b[4]];
}

/** Public style is a function of the public seed only. */
export const initialBotStyle = (publicSeed: number) => (publicSeed >>> 0) % CARDS.styles.length;

/** Ban 1 of 3, then a fair coin picks one of the other two: k = ban+1+coin; slot = k>=3 ? k-3 : k. */
export function banResult(ban: number, coin: number) {
  const k = ban + 1 + coin;
  return k >= 3 ? k - 3 : k;
}

// ---------------------------------------------------------------- kills, hints

/**
 * One kill record (docs/WIRE.md). `selfOut`: a self-kill or self-out; facts must be 0, the record counts for no
 * secret card and not for Final Blow (`killer` is the seat credited with the round point). A credited kill may
 * have facts = 0 (a plain gunshot): it matches no card but it is still the last kill.
 */
export type Kill = { facts: number; killer: 0 | 1; selfOut?: boolean };

export const KILLER_BIT = 0x8000;
export const SELF_OUT_BIT = 0x4000;
export const encodeKill = (k: Kill) => {
  if (k.facts & ~CARDS.factMask) throw new Error(`facts 0x${k.facts.toString(16)} use undefined bits`);
  if (k.selfOut && k.facts !== 0) throw new Error("a self-out carries no facts");
  return (k.facts | (k.selfOut ? SELF_OUT_BIT : 0) | (k.killer << 15)) & 0xffff;
};
export const decodeKill = (w: number): Kill => {
  const k: Kill = { facts: w & 0x3fff, killer: ((w >>> 15) & 1) as 0 | 1 };
  if (w & SELF_OUT_BIT) k.selfOut = true;
  return k;
};

/** The contract's public lastKiller after these reports: 2 = no credited kill yet. Self-outs do not count. */
export function lastKillerOf(reports: { round: number; kills: Kill[] }[]): 0 | 1 | 2 {
  let last: 0 | 1 | 2 = 2;
  for (const r of [...reports].sort((a, b) => a.round - b.round)) for (const k of r.kills) if (!k.selfOut) last = k.killer;
  return last;
}

/** Kill-fact mask from fact names, e.g. factMask("CLOSE", "VICTIM_AIR"). */
export function factMask(...names: FactName[]) {
  return names.reduce((m, n) => m | (1 << CARDS.factBits[n]), 0);
}

export const vulnMaskOf = (card: number) => CARDS.vulnMask[card];
export const missionMaskOf = (card: number) => CARDS.missionWord[card] & 0x7fff;
export const missionStyleIndex = (card: number) => (CARDS.missionWord[card] >>> 16) & 1;
export const missionStyleOf = (card: number) => CARDS.styles[missionStyleIndex(card)];

/** Contract-only bits 18-19 of privateDraws; both set (p = 1/4) flips the public bot style (S4). */
export const STYLE_FLIP_OFF = 18;
export const styleFlipOf = (privateDraws: number) => ((privateDraws >>> STYLE_FLIP_OFF) & 3) === 3;
/** The bot's sealed Vulnerability ban: bits 20-31 of privateDraws mod 3 (S9: 1366/1365/1365 of 4096). */
export const BOT_BAN_OFF = 20;
export const botVulnBan = (privateDraws: number) => ((privateDraws >>> BOT_BAN_OFF) & 0xfff) % 3;
/** The public bot style index the contract publishes after the Mission draft. */
export const botPublicStyle = (botMission: number, privateDraws: number) =>
  missionStyleIndex(botMission) ^ (styleFlipOf(privateDraws) ? 1 : 0);
export const intrigueKindOf = (card: number) => (card === NONE ? 0 : CARDS.intrigueKind[card]);

/**
 * Hints the owner of `seat` derives locally from its own cards and the public kill list
 * (the contract's encrypted killer hint covers only the foe's Vulnerability).
 */
export function localHints(seat: 0 | 1, myVuln: number, myMission: number, round: number, kills: Kill[]) {
  let myVulnHit = 0; // bit k: kill k hit my Vulnerability
  let missionHits = 0; // bit k: kill k advanced my Mission
  kills.forEach((k, i) => {
    if (k.facts === 0) return;
    if (k.killer !== seat && (vulnMaskOf(myVuln) & k.facts) !== 0) myVulnHit |= 1 << i;
    if (round >= 2 && k.killer === seat && (missionMaskOf(myMission) & k.facts) !== 0) missionHits |= 1 << i;
  });
  return { myVulnHit, missionHits };
}

/** The killer's hint bits as the contract computes them: bit k = kill k (by `seat`) hit the foe's Vulnerability. */
export function killerHint(seat: 0 | 1, foeVuln: number, kills: Kill[]) {
  let h = 0;
  kills.forEach((k, i) => {
    if (k.facts !== 0 && k.killer === seat && (vulnMaskOf(foeVuln) & k.facts) !== 0) h |= 1 << i;
  });
  return h;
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

/** keccak256(abi.encodePacked(uint16[])): Solidity pads each array element to 32 bytes. */
export const killsHash = (words: number[]) =>
  keccak256(words.length ? encodePacked(words.map(() => "uint256" as const), words.map((w) => BigInt(w & 0xffff))) : "0x");

export const reportDomain = (chainId: number, verifyingContract: `0x${string}`) => ({
  name: "BlindFight",
  version: "1",
  chainId,
  verifyingContract,
});

// ---------------------------------------------------------------- plaintext score model (CARDS.md 5.2)

/** Original picks plus the picks that replace them from rounds 4 and 5. */
export type SeatCards = { vuln: number; mission: number; vuln2?: number; mission2?: number; intrigue: number; jackpotCoin: 0 | 1 };
export type MatchFacts = {
  wins: [number, number];
  lastKiller: 0 | 1 | 2;
  round6Winner: 0 | 1 | 2;
  reports: { round: number; kills: Kill[] }[];
};

export type SeatScore = {
  hitsOn: number;
  missionKills: number;
  paidHitsOn: number;
  vulnPts: number;
  missionPts: number;
  bonus: number;
  total: number;
};

/** Plaintext model of prepareScore + finalize. outcome: 1 seat A wins, 2 seat B wins, 0 draw. */
export function scoreModel(cards: [SeatCards, SeatCards], f: MatchFacts) {
  const S = CARDS.scoring;
  const hitsOn = [0, 0];
  const mk = [0, 0];
  const mkBefore6 = [0, 0];
  for (const r of [...f.reports].sort((a, b) => a.round - b.round)) {
    if (r.round === ROUNDS) [mkBefore6[0], mkBefore6[1]] = mk;
    for (const k of r.kills) {
      if (k.selfOut || k.facts === 0) continue;
      const v = cards[1 - k.killer];
      const a = cards[k.killer];
      const vuln = r.round >= 4 ? (v.vuln2 ?? v.vuln) : v.vuln;
      const mission = r.round >= 5 ? (a.mission2 ?? a.mission) : a.mission;
      if (vulnMaskOf(vuln) & k.facts) hitsOn[1 - k.killer]++;
      if (r.round >= 2 && (missionMaskOf(mission) & k.facts)) mk[k.killer]++;
    }
  }
  const kind: number[] = cards.map((c) => intrigueKindOf(c.intrigue));
  const paidHitsOn = [0, 1].map((s) => hitsOn[s] - (kind[s] === KIND.INSURANCE && hitsOn[s] > 0 ? 1 : 0));
  const allInOk = [0, 1].map((s) => kind[s] === KIND.ALL_IN && (S.allInRound6Only ? mk[s] > mkBefore6[s] : mk[s] > 0));
  const seats: SeatScore[] = [0, 1].map((s) => {
    const q = 1 - s;
    const perHit = kind[s] === KIND.BOUNTY ? S.vulnHit + S.bountyBonus : S.vulnHit;
    const vulnPts = paidHitsOn[q] * perHit;
    const cap = kind[q] === KIND.SABOTAGE ? S.missionCapSabotaged : S.missionCap;
    const missionPts = Math.min(mk[s], cap) * (allInOk[s] ? 2 * S.missionKill : S.missionKill);
    let bonus = 0;
    if (kind[s] === KIND.JACKPOT && cards[s].jackpotCoin) bonus += S.jackpot;
    if (kind[s] === KIND.CLEAN_SHEET && hitsOn[s] <= S.cleanSheetMaxHits) bonus += S.cleanSheet;
    if (kind[s] === KIND.SAFETY_NET && mk[s] === 0) bonus += S.safetyNet;
    if (kind[q] === KIND.ALL_IN && !allInOk[q]) bonus += S.allInFail;
    if (kind[s] === KIND.COMEBACK && f.wins[s] < f.wins[q]) bonus += S.comeback;
    if (kind[s] === KIND.FINAL_BLOW && f.lastKiller === s) bonus += S.finalBlow;
    const total = vulnPts + missionPts + bonus + S.roundWin * f.wins[s];
    return { hitsOn: hitsOn[s], missionKills: mk[s], paidHitsOn: paidHitsOn[s], vulnPts, missionPts, bonus, total };
  });
  const tie = f.wins[0] > f.wins[1] ? 1 : f.wins[1] > f.wins[0] ? 2 : f.round6Winner < 2 ? f.round6Winner + 1 : 0;
  const outcome = seats[0].total > seats[1].total ? 1 : seats[1].total > seats[0].total ? 2 : tie;
  return { seats, outcome };
}
