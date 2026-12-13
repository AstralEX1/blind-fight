// Generates the card data the contract and the client share, from cards/cards.json (A2's file, copied
// verbatim from context/10-build/cards/cards.json). A card-data change (patterns, kill-fact bits, scoring
// numbers, bot styles) requires regenerating and testing both tables. The D5 Intrigue order is fixed.
// Outputs: contracts/CardTable.sol and client/cards.gen.ts. Fails on any value the contract cannot represent.
// A new Intrigue rule (a new scoreFormula) is code, not data: the generator rejects unknown Intrigue ids.
import crypto from "crypto";
import fs from "fs";
import path from "path";

/** Intrigue kinds the contract implements (BlindFight.sol prepareScore/finalize). */
export const KINDS = {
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
export type KindName = keyof typeof KINDS;

export const SIZES = { vulnerability: 8, mission: 8, intrigue: 8, upgrade: 16, curse: 8 } as const;
export const ROUNDS = 6;
export const KILLER_BIT = 15; // kill word (docs/WIRE.md): facts bits 0-9 | selfOut << 14 | killerSeat << 15

type Category = keyof typeof SIZES;
type Fact = { id: string; bit: number };
type Card = {
  id: string;
  category: Category;
  dealIndex: number | null;
  name: string;
  text?: string;
  pattern?: { anyOf?: string[]; [k: string]: unknown };
  scoreFormula?: string;
  botStyle?: string;
};
export type CardsJson = {
  version: string;
  killFacts: Fact[];
  scoring: Record<string, unknown>;
  cards: Card[];
};

function fail(msg: string): never {
  throw new Error(`gen-cards: ${msg}`);
}

function num(j: CardsJson, key: string, min: number, max: number): number {
  const v = j.scoring[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) fail(`scoring.${key} must be an integer ${min}..${max}, got ${String(v)}`);
  return v;
}

export function factBits(j: CardsJson) {
  const bits: Record<string, number> = {};
  let all = 0;
  for (const f of j.killFacts) {
    if (!Number.isInteger(f.bit) || f.bit < 0 || f.bit >= KILLER_BIT) fail(`kill fact ${f.id}: bit must be 0..${KILLER_BIT - 1}`);
    if (all & (1 << f.bit)) fail(`kill fact ${f.id}: bit ${f.bit} used twice`);
    all |= 1 << f.bit;
    bits[f.id] = f.bit;
  }
  return { bits, all };
}

function maskOf(j: CardsJson, c: Card): number {
  const { bits } = factBits(j);
  const p = c.pattern ?? fail(`${c.id}: no pattern`);
  const keys = Object.keys(p);
  if (keys.length !== 1 || keys[0] !== "anyOf") fail(`${c.id}: only {anyOf: [...]} patterns are supported, got ${keys}`);
  let m = 0;
  for (const f of p.anyOf ?? []) {
    if (bits[f] === undefined) fail(`${c.id}: unknown kill fact ${f}`);
    m |= 1 << bits[f];
  }
  if (m === 0) fail(`${c.id}: empty pattern`);
  return m;
}

/** Deal table of one category: cards ordered by dealIndex 0..n-1 (bench cards have dealIndex null). */
export function dealTable(j: CardsJson, cat: Category): Card[] {
  const n = SIZES[cat];
  const t: Card[] = new Array(n);
  for (const c of j.cards.filter((x) => x.category === cat && x.dealIndex !== null && x.dealIndex !== undefined)) {
    const i = c.dealIndex as number;
    if (!Number.isInteger(i) || i < 0 || i >= n) fail(`${c.id}: dealIndex must be 0..${n - 1}`);
    if (t[i]) fail(`${cat}: dealIndex ${i} used twice`);
    t[i] = c;
  }
  for (let i = 0; i < n; i++) if (!t[i]) fail(`${cat}: need exactly ${n} cards in the deal table (power of two); slot ${i} empty`);
  return t;
}

export function kindOf(c: Card): number {
  const name = c.id.replace(/^int_/, "").toUpperCase() as KindName;
  const k = KINDS[name];
  if (!k) fail(`Intrigue ${c.id}: no contract rule for this card (a new Intrigue rule is a code change)`);
  return k;
}

export function packTable(j: CardsJson) {
  const fb = factBits(j);
  const vuln = dealTable(j, "vulnerability").map((c) => maskOf(j, c));
  const missionCards = dealTable(j, "mission");
  const styles = [...new Set(missionCards.map((c) => c.botStyle ?? fail(`${c.id}: botStyle missing`)))].sort();
  // The contract publishes bit 16 only (flipped with probability 1/4, S4): exactly 2 styles.
  if (styles.length !== 2) fail(`exactly 2 bot styles, got ${styles}`);
  for (const s of styles) {
    const n = missionCards.filter((c) => c.botStyle === s).length;
    if (n < 2) fail(`bot style ${s} must cover at least 2 Missions (a public style must never name one Mission)`);
  }
  const mission = missionCards.map((c) => maskOf(j, c) | (styles.indexOf(c.botStyle!) << 16));
  const intrigue = dealTable(j, "intrigue").map(kindOf);
  // BlindFight derives the kind inside FHE as card + 1. Safety Net (9) remains on the bench.
  if (intrigue.length !== 8 || intrigue.some((kind, index) => kind !== index + 1)) {
    fail("D5 requires Intrigue kinds 1..8 in deal order. Update BlindFight scoring before changing this table.");
  }
  dealTable(j, "upgrade");
  dealTable(j, "curse");

  const s = {
    roundWin: num(j, "roundWin", 0, 50),
    vulnHit: num(j, "vulnHit", 0, 50),
    bountyBonus: num(j, "bountyBonus", 0, 50),
    missionKill: num(j, "missionKill", 0, 50),
    missionCap: num(j, "missionCap", 1, 48),
    missionCapSabotaged: num(j, "missionCapSabotaged", 0, 48),
    allInFail: num(j, "allInFail", 0, 100),
    comeback: num(j, "comeback", 0, 100),
    finalBlow: num(j, "finalBlow", 0, 100),
    cleanSheet: num(j, "cleanSheet", 0, 100),
    cleanSheetMaxHits: num(j, "cleanSheetMaxHits", 0, 48),
    jackpot: num(j, "jackpot", 0, 100),
    safetyNet: num(j, "safetyNet", 0, 100),
    allInRound6Only: allInWindow(j),
  };
  // Record cap per fight report (S5): one number for the sim, the contract and the client.
  const enc = String((j as unknown as { killFactEncoding?: string }).killFactEncoding ?? "");
  const cap = /Max (\d+) kill records per round report/.exec(enc);
  if (!cap) fail('killFactEncoding must state "Max N kill records per round report"');
  const maxKillsPerFight = Number(cap![1]);
  if (maxKillsPerFight < 1 || maxKillsPerFight > 8) fail(`kill record cap ${maxKillsPerFight} outside 1..8 (hint is a uint8 bit mask)`);
  if (fb.all & ~0x3ff) fail("kill facts must fit bits 0-9 of the kill word (docs/WIRE.md)");
  const rounds = j.scoring.rounds;
  if (rounds !== undefined && rounds !== ROUNDS) fail(`scoring.rounds must be ${ROUNDS}`);
  // Score bound: every total must fit euint16 with margin.
  const maxKills = maxKillsPerFight * ROUNDS;
  const maxTotal =
    s.roundWin * ROUNDS +
    maxKills * (s.vulnHit + s.bountyBonus) +
    s.missionCap * s.missionKill * 2 +
    s.comeback + s.finalBlow + s.cleanSheet + s.jackpot + s.safetyNet + s.allInFail;
  if (maxTotal >= 1 << 15) fail(`score bound ${maxTotal} >= 2^15`);
  return { vuln, mission, intrigue, styles, factMask: fb.all, factBits: fb.bits, s, maxTotal, maxKillsPerFight };
}

function allInWindow(j: CardsJson): number {
  const w = String(j.scoring.allInWindow ?? "").trim().toLowerCase();
  if (w === "round 6 only") return 1;
  if (w === "whole match") return 0;
  return fail(`scoring.allInWindow must be "round 6 only" or "whole match", got ${JSON.stringify(j.scoring.allInWindow)}`);
}

/**
 * Intrigue rules are contract code. cards/formulas.lock.json pins a hash of each Intrigue scoreFormula that the
 * contract implements. A changed formula fails generation until a person checks BlindFight.sol prepareScore/finalize
 * and client scoreModel against it, then runs `npm run gen:cards -- --accept-formulas`.
 */
function checkFormulas(j: CardsJson, lockFile: string, accept: boolean) {
  const now: Record<string, string> = {};
  for (const c of j.cards.filter((x) => x.category === "intrigue")) {
    now[c.id] = crypto.createHash("sha256").update(c.scoreFormula ?? "").digest("hex").slice(0, 16);
  }
  if (accept || !fs.existsSync(lockFile)) {
    fs.writeFileSync(lockFile, JSON.stringify(now, null, 2) + "\n");
    return;
  }
  const locked = JSON.parse(fs.readFileSync(lockFile, "utf8")) as Record<string, string>;
  const changed = Object.keys(now).filter((id) => locked[id] !== undefined && locked[id] !== now[id]);
  if (changed.length) {
    fail(`Intrigue scoreFormula changed for ${changed.join(", ")}: check the contract rule, then run with --accept-formulas`);
  }
  const fresh = Object.keys(now).filter((id) => locked[id] === undefined);
  if (fresh.length) fail(`new Intrigue ${fresh.join(", ")}: a contract rule is needed, then run with --accept-formulas`);
}

const hex = (n: number) => "0x" + n.toString(16).padStart(4, "0");
const hex32 = (n: number) => "0x" + n.toString(16).padStart(8, "0");

export function renderSol(j: CardsJson) {
  const t = packTable(j);
  const arr = (name: string, xs: number[]) =>
    `    function ${name}() internal pure returns (uint32[8] memory t) {\n` +
    xs.map((x, i) => `        t[${i}] = ${hex32(x)};`).join("\n") +
    "\n    }\n";
  const c = (name: string, v: number) => `    uint16 internal constant ${name} = ${v};`;
  return `// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

// GENERATED by scripts/gen-cards.ts from cards/cards.json (version "${j.version}"). Do not edit.
// vulnerability[i] = kill-fact mask; mission[i] = mask | botStyle << 16 (styles: ${t.styles.join(", ")});
// intrigue[i] = rule kind (scripts/gen-cards.ts KINDS).

library CardTable {
    string internal constant VERSION = "${j.version}";
    uint16 internal constant FACT_MASK = ${hex(t.factMask)};
${c("ROUND_WIN", t.s.roundWin)}
${c("VULN_HIT", t.s.vulnHit)}
${c("BOUNTY_BONUS", t.s.bountyBonus)}
${c("MISSION_KILL", t.s.missionKill)}
${c("MISSION_CAP", t.s.missionCap)}
${c("MISSION_CAP_SABOTAGED", t.s.missionCapSabotaged)}
${c("ALL_IN_FAIL", t.s.allInFail)}
${c("COMEBACK", t.s.comeback)}
${c("FINAL_BLOW", t.s.finalBlow)}
${c("CLEAN_SHEET", t.s.cleanSheet)}
${c("CLEAN_SHEET_MAX_HITS", t.s.cleanSheetMaxHits)}
${c("JACKPOT", t.s.jackpot)}
${c("SAFETY_NET", t.s.safetyNet)}
    bool internal constant ALL_IN_ROUND6_ONLY = ${t.s.allInRound6Only ? "true" : "false"};
    uint8 internal constant MAX_KILLS = ${t.maxKillsPerFight};
    uint8 internal constant UPGRADE_CATALOG = ${SIZES.upgrade};
    uint8 internal constant CURSE_CATALOG = ${SIZES.curse};

${arr("vulnerability", t.vuln)}
${arr("mission", t.mission)}
${arr("intrigue", t.intrigue)}}
`;
}

export function renderTs(j: CardsJson) {
  const t = packTable(j);
  const ids = (cat: Category) => dealTable(j, cat).map((c) => c.id);
  const data = {
    version: j.version,
    factBits: t.factBits,
    factMask: t.factMask,
    maxKills: t.maxKillsPerFight,
    scoring: t.s,
    styles: t.styles,
    vulnMask: t.vuln,
    missionWord: t.mission,
    intrigueKind: t.intrigue,
    ids: {
      vulnerability: ids("vulnerability"),
      mission: ids("mission"),
      intrigue: ids("intrigue"),
      upgrade: ids("upgrade"),
      curse: ids("curse"),
    },
  };
  const factNames = Object.keys(t.factBits).map((n) => JSON.stringify(n)).join(" | ");
  return `// GENERATED by scripts/gen-cards.ts from cards/cards.json (version "${j.version}"). Do not edit.
// The same numbers as contracts/CardTable.sol. Card text and art come from cards.json by id.
export type FactName = ${factNames};
export type CardsData = {
  version: string;
  factBits: Record<FactName, number>;
  factMask: number;
  maxKills: number;
  scoring: Record<${Object.keys(t.s).map((n) => JSON.stringify(n)).join(" | ")}, number>;
  styles: string[];
  vulnMask: number[];
  missionWord: number[];
  intrigueKind: number[];
  ids: Record<"vulnerability" | "mission" | "intrigue" | "upgrade" | "curse", string[]>;
};
export const CARDS: CardsData = ${JSON.stringify(data, null, 2)};
`;
}

if (require.main === module) {
  const root = path.join(__dirname, "..");
  const args = process.argv.slice(2);
  const accept = args.includes("--accept-formulas");
  const src = args.find((a) => !a.startsWith("--")) ?? path.join(root, "cards", "cards.json");
  const j = JSON.parse(fs.readFileSync(src, "utf8")) as CardsJson;
  checkFormulas(j, path.join(root, "cards", "formulas.lock.json"), accept);
  fs.writeFileSync(path.join(root, "contracts", "CardTable.sol"), renderSol(j));
  fs.writeFileSync(path.join(root, "client", "cards.gen.ts"), renderTs(j));
  console.log(`gen-cards: wrote contracts/CardTable.sol and client/cards.gen.ts from ${path.relative(root, src)} (version ${j.version}, max total ${packTable(j).maxTotal})`);
}
