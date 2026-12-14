// Secret League rehearsal on Sepolia (deploy with LEAGUE_DAY=300 LEAGUE_GRACE=300). Two phases, both as the deployer:
//   PHASE=play    pickFaction(encrypted) -> createBotMatch (V6) -> startRated -> full bot match -> settle
//                 -> check Credited in the settle receipt -> user-decrypt myHandles.
//   PHASE=publish strictly after dayEnd(0)+GRACE: one keeper pass (revealDay + publicDecrypt + publishDay), read dayResult.
// Run: SECRET_LEAGUE_ADDRESS=<rehearsal league> PHASE=play npx hardhat run scripts/league-rehearsal.ts --network sepolia
// Never prints keys: the signer comes from hardhat.config.ts. Results are merged into docs/league-deploy.json.
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import fs from "fs";
import path from "path";
import { encodeKill, Kill, isSecretRound, maskPick, publicDeals, randomPads, secretPools, RULESET_VERSION, SECRET_ROUNDS, CARDS, FactName } from "../client/blindfight";

const REHEARSAL_MAX_DAY = 3600;
const FACTION = Number(process.env.FACTION ?? 1);
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FILE = path.join(__dirname, "..", "docs", "league-deploy.json");
type Step = { label: string; hash?: string; gas?: string; block?: number; seconds: string };
const steps: Step[] = [];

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

/* eslint-disable @typescript-eslint/no-explicit-any */
function saveRehearsal(patch: (r: any) => void) {
  const doc = JSON.parse(fs.readFileSync(FILE, "utf8"));
  patch(doc.rehearsal);
  fs.writeFileSync(FILE, JSON.stringify(doc, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

let pin = 0;
const at = () => ({ blockTag: pin });
const read = <T>(label: string, fn: () => Promise<T>) => retry(label, fn, 15, 2000);

async function send(label: string, make: () => Promise<{ hash: string; wait: () => Promise<unknown> }>) {
  const s = Date.now();
  let tx: { hash: string; wait: () => Promise<unknown> } | undefined;
  for (let i = 0; !tx; i++) {
    try {
      tx = await make();
    } catch (e) {
      if (i >= 8 || !/execution reverted|estimateGas|nonce/i.test(String(e))) throw e;
      console.log(`[${sec()}s] ${label}: estimate reverted, retry ${i + 1} (${String(e).slice(0, 120)})`);
      await sleep(4000);
    }
  }
  const rc = (await tx.wait()) as { hash: string; gasUsed: bigint; status: number; blockNumber: number; logs: any[] };
  if (rc.status !== 1) throw new Error(`${label} reverted: ${tx.hash}`);
  pin = rc.blockNumber;
  const st: Step = { label, hash: tx.hash, gas: rc.gasUsed.toString(), block: rc.blockNumber, seconds: ((Date.now() - s) / 1000).toFixed(1) };
  steps.push(st);
  console.log(`[${sec()}s] ${label}: ${tx.hash} block ${rc.blockNumber} gas ${rc.gasUsed} (${st.seconds}s)`);
  return rc;
}
const txRef = (rc: { hash: string; blockNumber: number; gasUsed: bigint }) => ({ tx: rc.hash, block: rc.blockNumber, gas: rc.gasUsed.toString() });

function parseAll(ifaces: { addr: string; iface: any }[], logs: any[]) {
  const outEv: { address: string; name: string; args: any }[] = [];
  for (const l of logs) {
    const m = ifaces.find((x) => x.addr.toLowerCase() === String(l.address).toLowerCase());
    if (!m) continue;
    try {
      const p = m.iface.parseLog(l);
      if (p) outEv.push({ address: l.address, name: p.name, args: p.args });
    } catch {
      /* not ours */
    }
  }
  return outEv;
}

async function play(leagueAddr: string) {
  const [player] = await ethers.getSigners();
  const league = await ethers.getContractAt("SecretLeague", leagueAddr, player);
  const gameAddr = await league.GAME();
  const c = await ethers.getContractAt("BlindFightV6", gameAddr, player);
  if ((await c.league()).toLowerCase() !== leagueAddr.toLowerCase()) throw new Error("BlindFightV6.league is not the rehearsal league");
  if (Number(await c.RULESET_VERSION()) !== RULESET_VERSION) throw new Error("ruleset mismatch");
  const start = Number(await league.seasonStart());
  if (start === 0) throw new Error("Rehearsal season not started");
  const [day, active] = await league.currentDay();
  // REHEARSAL_ANY_DAY=1 lets a later day of a running rehearsal season be played (publish then reads that day).
  if (!active || (Number(day) !== 0 && process.env.REHEARSAL_ANY_DAY !== "1")) throw new Error(`Expected active day 0, got day ${day} active ${active}`);
  console.log(`[${sec()}s] league ${leagueAddr} game ${gameAddr} player ${player.address} seasonStart ${start} dayEnd0 ${await league.dayEnd(0)}`);
  await fhevm.initializeCLIApi();

  // 1. pickFaction (encrypted input bound to the league contract)
  const encF = await fhevm.createEncryptedInput(leagueAddr, player.address).add8(FACTION).encrypt();
  const rcPick = await send(`pickFaction(${FACTION})`, () => league.pickFaction(encF.handles[0], encF.inputProof));
  saveRehearsal((r) => (r.flow.pickFaction = { ...txRef(rcPick), faction: FACTION }));

  // 2. createBotMatch on V6
  const pads = randomPads();
  const input = fhevm.createEncryptedInput(gameAddr, player.address);
  for (const p of pads) input.add8(p);
  const enc = await input.encrypt();
  const rc0 = await send("createBotMatch", () => c.createBotMatch(enc.handles as never, enc.inputProof));
  const created = parseAll([{ addr: gameAddr, iface: c.interface }], rc0.logs).find((x) => x.name === "MatchCreated");
  const id = created!.args[0] as bigint;
  saveRehearsal((r) => (r.flow.createBotMatch = { ...txRef(rc0), matchId: id.toString() }));

  // 3. startRated
  const rcR = await send(`startRated(${id})`, () => league.startRated(id));
  saveRehearsal((r) => (r.flow.startRated = txRef(rcR)));

  // 4. the bot match, exactly as sepolia-match.ts
  const m = await read("getMatch", () => c.getMatch(id, at()));
  const seed = Number(await retry("secretSeed", () => fhevm.userDecryptEuint(FhevmType.euint32, m.secretSeed, gameAddr, player)));
  const pools = secretPools(seed);
  const pub = await retry("publicSeed", () => fhevm.publicDecrypt([m.publicSeed]));
  const publicSeed = Number(pub.clearValues[m.publicSeed as `0x${string}`]);
  await send("publishPublicDeals", () => c.publishPublicDeals(id, publicSeed, pub.decryptionProof));
  const up3 = (await read("upgradePool", () => c.upgradePool(id, 3, at()))).map(Number);
  if (JSON.stringify(up3) !== JSON.stringify(publicDeals(publicSeed).upgrade3)) throw new Error("public deals differ");

  const f = CARDS.factBits;
  const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << f[n]), 0) });
  const plan: { winner: 0 | 1; kills: Kill[] }[] = [
    { winner: 0, kills: [K(0, "CLOSE", "VICTIM_AIR"), K(1, "WORLD"), K(0, "MELEE", "CLOSE", "FLAWLESS")] },
    { winner: 1, kills: [K(1, "LONG"), K(1, "BLOCK", "KILLER_AIR")] },
    { winner: 0, kills: [K(0, "BLAST", "VICTIM_AIR"), { killer: 1, facts: 0, selfOut: true }, K(0, "REBOUND", "LONG")] },
    { winner: 1, kills: [K(1, "CLOSE"), K(0, "WORLD", "VICTIM_AIR"), K(1, "MELEE", "CLOSE")] },
    { winner: 0, kills: [K(0, "KILLER_AIR", "VICTIM_AIR"), K(0, "FLAWLESS")] },
    { winner: 1, kills: [K(1, "VICTIM_AIR"), K(0, "CLOSE", "BLOCK"), K(1, "WORLD", "BLAST")] },
  ];
  const fields = {
    1: ["firstVulnCard", pools.vulnerability, 0],
    2: ["firstMissionCard", pools.mission, 1],
    4: ["vulnCard", pools.vuln2, 1],
    5: ["missionCard", pools.mission2, 2],
    6: ["intrigueCard", pools.intrigue, 2],
  } as const;
  for (let round = 1; round <= 6; round++) {
    if (isSecretRound(round)) {
      const [field, offer, slot] = fields[round];
      await send(`draft r${round}`, () => c.draft(id, round, maskPick(slot, pads[SECRET_ROUNDS.indexOf(round)])));
      if (round === 6) await send("prepareScore", () => c.prepareScore(id));
      const seat = await read("getSeat", () => c.getSeat(id, 0, at()));
      const pick = Number(await retry("pick", () => fhevm.userDecryptEuint(FhevmType.euint8, seat[field], gameAddr, player)));
      if (pick !== offer[slot]) throw new Error(`round ${round}: decrypted card differs from selected slot`);
    }
    const p = plan[round - 1];
    await send(`report r${round}`, () => c.report(id, round, p.winner, p.kills.map(encodeKill), "0x", "0x"));
  }
  await send("finalize", () => c.finalize(id));
  const mf = await read("getMatch", () => c.getMatch(id, at()));
  const pd = await retry("outcome", () => fhevm.publicDecrypt([mf.outcomeHandle]));
  const outcome = Number(pd.clearValues[mf.outcomeHandle as `0x${string}`]);
  const rcS = await send("settle", () => c.settle(id, outcome, pd.decryptionProof));
  const evs = parseAll(
    [
      { addr: gameAddr, iface: c.interface },
      { addr: leagueAddr, iface: league.interface },
    ],
    rcS.logs,
  );
  const names = evs.map((e) => e.name);
  console.log(`[${sec()}s] settle events: ${names.join(", ")}`);
  // A settled match is not proof of credit: require the league event and the league's own flag.
  const ratedRow = await read("rated", () => league.rated(id, at()));
  const credited = names.includes("Credited") && !names.includes("CreditSkipped") && !names.includes("LeagueCreditFailed") && ratedRow.credited;
  const skip = evs.find((e) => e.name === "CreditSkipped");

  // 5. my total (match) and my league points (user-decrypt, league contract)
  const s0 = await read("getSeat", () => c.getSeat(id, 0, at()));
  const myTotal = Number(await retry("total", () => fhevm.userDecryptEuint(FhevmType.euint16, s0.total, gameAddr, player)));
  const mh = await read("myHandles", () => league.myHandles(player.address, at()));
  const pts: number[] = [];
  for (const h of mh[0] as string[]) {
    pts.push(h === ethers.ZeroHash ? -1 : Number(await retry("pts", () => fhevm.userDecryptEuint(FhevmType.euint32, h, leagueAddr, player))));
  }
  const todayFaction =
    mh[1] === ethers.ZeroHash ? null : Number(await retry("faction", () => fhevm.userDecryptEuint(FhevmType.euint8, mh[1], leagueAddr, player)));
  const ok = credited && pts[FACTION] === myTotal && pts.every((v, i) => i === FACTION || v === 0);
  console.log(
    `[${sec()}s] match ${id} outcome ${outcome} myTotal ${myTotal}; league pts ${JSON.stringify(pts)} faction ${todayFaction} starts ${mh[2]} picked ${mh[3]}; credited ${credited} ${ok ? "OK" : "MISMATCH"}`,
  );
  saveRehearsal((r) => {
    r.flow.settleCredit = {
      ...txRef(rcS),
      outcome,
      events: names,
      credited,
      creditSkippedReason: skip ? Number(skip.args[1]) : null,
      myMatchTotal: myTotal,
      userDecryptedLeaguePts: pts,
      userDecryptedTodayFaction: todayFaction,
      startsUsed: Number(mh[2]),
      check: ok ? "OK" : "MISMATCH",
    };
    r.matchSteps = steps;
    r.playSeconds = sec();
  });
  if (!ok) throw new Error("Credit check failed");
}

async function publish(leagueAddr: string) {
  const [signer] = await ethers.getSigners();
  const league = await ethers.getContractAt("SecretLeague", leagueAddr, signer);
  const now = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const due = Number(await league.dayEnd(0)) + Number(await league.GRACE());
  // Day 0 is closed strictly after dayEnd(0) + GRACE (SecretLeague._closed); at exactly `due` it still takes credit.
  if (now <= due) throw new Error(`Too early: chain time ${now}, day 0 closes after ${due} (${due - now + 1}s left)`);
  await fhevm.initializeCLIApi();
  process.env.LEAGUE_KEEPER_NO_MAIN = "1";
  const { keeperTick } = await import("./league-keeper");
  const from = (await ethers.provider.getBlockNumber()) - 2;
  console.log(`[${sec()}s] keeper pass: ${await keeperTick(league)}`);
  const to = await ethers.provider.getBlockNumber();
  const ref = async (name: string) => {
    const logs = await league.queryFilter(league.filters[name as "DayRevealed"](0), from, to);
    if (!logs.length) return null;
    const rc = (await ethers.provider.getTransactionReceipt(logs[0].transactionHash))!;
    return { tx: rc.hash, block: rc.blockNumber, gas: rc.gasUsed.toString() };
  };
  const rev = await ref("DayRevealed");
  const pubRef = await ref("DayPublished");
  const [published, pts, counts] = await read("dayResult", () => league.dayResult(0));
  const doc = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const credited = doc.rehearsal?.flow?.settleCredit?.userDecryptedLeaguePts as number[] | undefined;
  const fac = doc.rehearsal?.flow?.pickFaction?.faction ?? FACTION;
  const cnt = counts.map(Number);
  const p = pts.map(Number);
  const ok = published && cnt.every((v: number, i: number) => v === (i === fac ? 1 : 0)) && credited !== undefined && p.every((v: number, i: number) => v === credited[i]);
  console.log(`[${sec()}s] dayResult(0): published ${published} pts ${JSON.stringify(p)} counts ${JSON.stringify(cnt)} -> ${ok ? "OK" : "MISMATCH"}`);
  saveRehearsal((r) => {
    if (rev) r.flow.revealDay = rev;
    if (pubRef) r.flow.publishDay = pubRef;
    r.dayResult0 = { published, pts: p, counts: cnt, check: ok ? "OK" : "MISMATCH" };
  });
  if (!ok) throw new Error("dayResult check failed");
}

async function main() {
  const addr = process.env.SECRET_LEAGUE_ADDRESS ?? "";
  if (!ethers.isAddress(addr)) throw new Error("Set SECRET_LEAGUE_ADDRESS to the rehearsal league");
  // Rehearsal leagues have short days (LEAGUE_DAY=300); refuse a live 1-day league.
  const dayLen = Number(await (await ethers.getContractAt("SecretLeague", addr)).DAY());
  if (dayLen > REHEARSAL_MAX_DAY) throw new Error(`DAY=${dayLen}s: this script runs against a rehearsal league only`);
  if ((await ethers.provider.getNetwork()).chainId !== 11155111n) throw new Error("Expected Sepolia");
  const phase = process.env.PHASE ?? "play";
  if (phase === "play") await play(addr);
  else if (phase === "publish") await publish(addr);
  else throw new Error("PHASE must be play or publish");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
