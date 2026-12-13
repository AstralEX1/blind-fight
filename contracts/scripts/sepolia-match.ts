// One full BLIND FIGHT bot match on Sepolia, driven by script (A1 brief step 6).
// Run: D5_CONTRACT_ADDRESS=<Sepolia D5 address> npm run match:sepolia.
// Prints and writes tx hashes, gas, wall-clock timings and decrypt latencies to docs/sepolia-match.json.
// Never prints keys: the signer comes from hardhat.config.ts.
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import fs from "fs";
import path from "path";
import { encodeKill, Kill, initialBotStyle, isSecretRound, killerHint, maskPick, publicDeals, randomPads, secretPools, RULESET_VERSION, SECRET_ROUNDS, CARDS, FactName } from "../client/blindfight";

type Step = { label: string; hash?: string; gas?: string; block?: number; seconds: string; hcu?: unknown };
const steps: Step[] = [];
const out: Record<string, unknown> = { startedAt: new Date().toISOString(), cardsVersion: CARDS.version };
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function retry<T>(label: string, fn: () => Promise<T>, tries = 30, waitMs = 2000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await sleep(waitMs);
    }
  }
  throw new Error(`${label}: ${String(last).slice(0, 300)}`);
}

async function main() {
  const addr = process.env.D5_CONTRACT_ADDRESS;
  if (!addr || !ethers.isAddress(addr) || addr === ethers.ZeroAddress) throw new Error("Set D5_CONTRACT_ADDRESS to the Sepolia D5 deployment");
  if ((await ethers.provider.getNetwork()).chainId !== 11155111n) throw new Error("Expected Sepolia");
  const c = await ethers.getContractAt("BlindFight", addr);
  if (Number(await c.getFunction("RULESET_VERSION")()) !== RULESET_VERSION) throw new Error("Expected BlindFight ruleset 5");
  out.rulesetVersion = RULESET_VERSION;
  const i0 = Date.now();
  await fhevm.initializeCLIApi();
  out.initSeconds = ((Date.now() - i0) / 1000).toFixed(1);
  const [player] = await ethers.getSigners();
  out.contract = addr;
  out.player = player.address;
  console.log(`[${sec()}s] BlindFight ${addr}, player ${player.address}`);

  // The public RPC is load-balanced and can serve stale state: pin reads to the last receipt block.
  let pin = 0;
  const at = () => ({ blockTag: pin });
  const read = <T>(label: string, fn: () => Promise<T>) => retry(label, fn, 15, 2000);

  // A load-balanced public RPC can estimate gas on a node a few blocks behind the last receipt; the estimate then
  // reverts on a stale precondition (seen on report r5, match 1 of 0xAa17...280A). Nothing was broadcast, so retry.
  async function send(label: string, make: () => Promise<{ hash: string; wait: () => Promise<unknown> }>) {
    const s = Date.now();
    let tx: { hash: string; wait: () => Promise<unknown> } | undefined;
    for (let i = 0; !tx; i++) {
      try {
        tx = await make();
      } catch (e) {
        if (i >= 8 || !/execution reverted|estimateGas|nonce/i.test(String(e))) throw e;
        steps.push({ label: `${label} (estimate retry ${i + 1})`, seconds: sec() });
        console.log(`[${sec()}s] ${label}: estimate reverted, retry ${i + 1} (${String(e).slice(0, 80)})`);
        await sleep(4000);
      }
    }
    const rc = (await tx.wait()) as { gasUsed: bigint; status: number; blockNumber: number; logs: unknown[] };
    if (rc.status !== 1) throw new Error(`${label} reverted: ${tx.hash}`);
    pin = rc.blockNumber;
    let hcu: unknown;
    try {
      hcu = fhevm.computeTransactionHCU(rc as never);
    } catch {
      hcu = undefined;
    }
    const st: Step = { label, hash: tx.hash, gas: rc.gasUsed.toString(), block: rc.blockNumber, seconds: ((Date.now() - s) / 1000).toFixed(1), hcu };
    steps.push(st);
    console.log(`[${sec()}s] ${label}: ${tx.hash} gas ${rc.gasUsed} (${st.seconds}s)`);
    return rc;
  }
  async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const s = Date.now();
    const v = await fn();
    steps.push({ label, seconds: ((Date.now() - s) / 1000).toFixed(1) });
    console.log(`[${sec()}s] ${label} (${((Date.now() - s) / 1000).toFixed(1)}s)`);
    return v;
  }
  const user8 = (label: string, h: string) =>
    timed(label, () => retry(label, () => fhevm.userDecryptEuint(FhevmType.euint8, h, addr, player))).then(Number);
  const user16 = (label: string, h: string) =>
    timed(label, () => retry(label, () => fhevm.userDecryptEuint(FhevmType.euint16, h, addr, player))).then(Number);
  const pub8 = (label: string, h: string) =>
    timed(label, () => retry(label, () => fhevm.publicDecryptEuint(FhevmType.euint8, h))).then(Number);

  // ---- setup: pads encrypted once, every deal drawn in one tx
  const pads = randomPads();
  const enc = await timed("encrypt 5 pads", async () => {
    const input = fhevm.createEncryptedInput(addr, player.address);
    for (const p of pads) input.add8(p);
    return input.encrypt();
  });
  const rc0 = await send("createBotMatch", () => c.createBotMatch(enc.handles as never, enc.inputProof));
  const ev = rc0.logs
    .map((l) => {
      try {
        return c.interface.parseLog(l as { topics: string[]; data: string });
      } catch {
        return null;
      }
    })
    .find((x) => x?.name === "MatchCreated");
  const id = ev!.args[0] as bigint;
  out.matchId = id.toString();
  const m = await read("getMatch", () => c.getMatch(id, at()));

  const seed = Number(
    await timed("userDecrypt secretSeed", () =>
      retry("secretSeed", () => fhevm.userDecryptEuint(FhevmType.euint32, m.secretSeed, addr, player)),
    ),
  );
  const pools = secretPools(seed);
  out.secretPools = pools;
  const pub = await timed("publicDecrypt publicSeed", () => retry("publicSeed", () => fhevm.publicDecrypt([m.publicSeed])));
  const publicSeed = Number(pub.clearValues[m.publicSeed as `0x${string}`]);
  out.publicDeals = publicDeals(publicSeed);
  await send("publishPublicDeals", () => c.publishPublicDeals(id, publicSeed, pub.decryptionProof));
  // All three public pools (Upgrade R3, Upgrade R5, Curse) must equal the local shuffle of the verified seed (S12).
  const up3 = (await read("upgradePool", () => c.upgradePool(id, 3, at()))).map(Number);
  const up5 = (await read("upgradePool", () => c.upgradePool(id, 5, at()))).map(Number);
  const cur = (await read("cursePool", () => c.cursePool(id, at()))).map(Number);
  const local = publicDeals(publicSeed);
  out.publicDealsVerified =
    JSON.stringify(up3) === JSON.stringify(local.upgrade3) &&
    JSON.stringify(up5) === JSON.stringify(local.upgrade5) &&
    JSON.stringify(cur) === JSON.stringify(local.curse);

  const kills: Kill[][] = [];
  const f = CARDS.factBits;
  const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << f[n]), 0) });
  // A plausible match: every fight ends 2 kills to the winner (first to 2).
  const plan: { winner: 0 | 1; kills: Kill[] }[] = [
    { winner: 0, kills: [K(0, "CLOSE", "VICTIM_AIR"), K(1, "WORLD"), K(0, "MELEE", "CLOSE", "FLAWLESS")] },
    { winner: 1, kills: [K(1, "LONG"), K(1, "BLOCK", "KILLER_AIR")] },
    { winner: 0, kills: [K(0, "BLAST", "VICTIM_AIR"), { killer: 1, facts: 0, selfOut: true }, K(0, "REBOUND", "LONG")] },
    { winner: 1, kills: [K(1, "CLOSE"), K(0, "WORLD", "VICTIM_AIR"), K(1, "MELEE", "CLOSE")] },
    { winner: 0, kills: [K(0, "KILLER_AIR", "VICTIM_AIR"), K(0, "FLAWLESS")] },
    { winner: 1, kills: [K(1, "VICTIM_AIR"), K(0, "CLOSE", "BLOCK"), K(1, "WORLD", "BLAST")] },
  ];

  out.botStyle = CARDS.styles[initialBotStyle(publicSeed)];
  const fields = {
    1: ["firstVulnCard", "vulnerability", "myVulnerability", pools.vulnerability, 0],
    2: ["firstMissionCard", "mission", "myMission", pools.mission, 1],
    4: ["vulnCard", "vulnerability", "myVulnerability2", pools.vuln2, 1],
    5: ["missionCard", "mission", "myMission2", pools.mission2, 2],
    6: ["intrigueCard", "intrigue", "myIntrigue", pools.intrigue, 2],
  } as const;
  for (let round = 1; round <= 6; round++) {
    if (isSecretRound(round)) {
      const [field, category, key, offer, slot] = fields[round];
      await send(`draft r${round} (${category})`, () => c.draft(id, round, maskPick(slot, pads[SECRET_ROUNDS.indexOf(round)])));
      if (round === 6) await send("prepareScore (background)", () => c.prepareScore(id));
      const seat = await read("getSeat", () => c.getSeat(id, 0, at()));
      const pick = await user8(`userDecrypt ${category} r${round}`, seat[field]);
      if (pick !== offer[slot]) throw new Error(`round ${round}: decrypted card differs from selected slot`);
      out[key] = CARDS.ids[category][pick];
    }
    const p = plan[round - 1];
    kills.push(p.kills);
    await send(`report r${round} (${p.kills.length} kills)`, () => c.report(id, round, p.winner, p.kills.map(encodeKill), "0x", "0x"));
    const h = await read("hintOf", () => c.hintOf(id, round, 0, at()));
    if (h !== ethers.ZeroHash) {
      const hint = await user8(`userDecrypt hint r${round}`, h);
      (out.hints ??= {} as Record<string, string>) && ((out.hints as Record<string, string>)[`r${round}`] = hint.toString(2));
    }
  }

  await send("finalize", () => c.finalize(id));
  const mf = await read("getMatch", () => c.getMatch(id, at()));
  const pd = await timed("publicDecrypt outcome", () => retry("outcome", () => fhevm.publicDecrypt([mf.outcomeHandle])));
  const outcome = Number(pd.clearValues[mf.outcomeHandle as `0x${string}`]);
  out.outcome = outcome;
  await send("settle (checkSignatures)", () => c.settle(id, outcome, pd.decryptionProof));
  const settled = await read("getMatch", () => c.getMatch(id, at()));
  if (Number(settled.phase) !== 4 || Number(settled.outcome) !== outcome) throw new Error("Settlement readback differs from the verified outcome");
  await send("discloseBreakdown", () => c.discloseBreakdown(id)); // after Settled only (S11)
  const s0 = await read("getSeat", () => c.getSeat(id, 0, at()));
  const s1 = await read("getSeat", () => c.getSeat(id, 1, at()));
  out.myTotal = await user16("userDecrypt my total", s0.total);
  out.botTotal = await user16("userDecrypt bot total (granted to seat A, S11)", s1.total);
  const firstBv = await pub8("publicDecrypt bot Vulnerability r1", s1.firstVulnCard);
  const bv = await pub8("publicDecrypt bot Vulnerability r4", s1.vulnCard);
  out.botCards = {
    firstVulnerability: CARDS.ids.vulnerability[firstBv],
    firstMission: CARDS.ids.mission[await pub8("publicDecrypt bot Mission r2", s1.firstMissionCard)],
    vulnerability: CARDS.ids.vulnerability[bv],
    mission: CARDS.ids.mission[await pub8("publicDecrypt bot Mission r5", s1.missionCard)],
    intrigue: CARDS.ids.intrigue[await pub8("publicDecrypt bot Intrigue", s1.intrigueCard)],
  };
  out.hintsMatchModel = kills.every((ks, i) => {
    const got = (out.hints as Record<string, string> | undefined)?.[`r${i + 1}`];
    const want = killerHint(0, i < 3 ? firstBv : bv, ks);
    return got === undefined ? !ks.some((k) => k.killer === 0 && !k.selfOut && k.facts) : parseInt(got, 2) === want;
  });
  out.phase = Number(settled.phase);
  out.steps = steps;
  out.totalSeconds = sec();
  const file = path.join(__dirname, "..", "docs", "sepolia-match.json");
  fs.writeFileSync(file, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log(`[${sec()}s] outcome ${outcome}, my total ${out.myTotal}, bot total ${out.botTotal}; wrote ${file}`);
}

// The relayer SDK keeps handles open after the run; exit explicitly so the process never lingers.
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
