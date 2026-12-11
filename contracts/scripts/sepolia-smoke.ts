// Sepolia smoke run of BlindFight (day-1 gate): setup with all deals, secret drafts (Vulnerability, Mission
// with a forced burn), one fight report with an encrypted hint, public deal publication.
// Run: npm run smoke:sepolia [-- uses deployments/sepolia/BlindFight.json]. Prints tx hashes and timings only.
import { ethers, fhevm, deployments } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import fs from "fs";
import path from "path";
import { encodeKill, maskPick, publicDeals, randomPads, secretPools, NONE } from "../client/blindfight";

const out: Record<string, unknown> = { startedAt: new Date().toISOString() };
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1);

async function retry<T>(label: string, fn: () => Promise<T>, tries = 20, waitMs = 3000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw new Error(`${label}: ${String(last).slice(0, 300)}`);
}

async function main() {
  const i0 = Date.now();
  await fhevm.initializeCLIApi();
  out.initSeconds = ((Date.now() - i0) / 1000).toFixed(1);
  const [player] = await ethers.getSigners();
  const dep = await deployments.get("BlindFight");
  const c = await ethers.getContractAt("BlindFight", dep.address);
  const addr = dep.address;
  out.contract = addr;
  out.player = player.address;
  console.log(`[${sec()}s] BlindFight ${addr}, player ${player.address}`);

  const txs: Record<string, { hash: string; gas: string; seconds: string }> = {};
  // The public RPC is load-balanced and can serve stale state: pin every read to the receipt block.
  let pin = 0;
  async function send(label: string, p: Promise<{ hash: string; wait: () => Promise<unknown> }>) {
    const s = Date.now();
    const tx = await p;
    const rc = (await tx.wait()) as { gasUsed: bigint; status: number; blockNumber: number; logs: unknown[] };
    pin = rc.blockNumber;
    txs[label] = { hash: tx.hash, gas: rc.gasUsed.toString(), seconds: ((Date.now() - s) / 1000).toFixed(1) };
    console.log(`[${sec()}s] ${label}: ${tx.hash} gas ${rc.gasUsed} (${txs[label].seconds}s)`);
    return rc;
  }
  const at = () => ({ blockTag: pin });
  const read = <T>(label: string, fn: () => Promise<T>) => retry(label, fn, 10, 2000);

  // 1. Setup: pads encrypted once, all deals drawn in one tx.
  const pads = randomPads();
  const enc0 = Date.now();
  const input = fhevm.createEncryptedInput(addr, player.address);
  for (const p of pads) input.add8(p);
  const enc = await input.encrypt();
  out.encryptSeconds = ((Date.now() - enc0) / 1000).toFixed(1);
  const rc0 = await send(
    "createBotMatch",
    c.createBotMatch(enc.handles.slice(0, 3) as unknown as [string, string, string], enc.inputProof),
  );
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
    await retry("userDecrypt secretSeed", () => fhevm.userDecryptEuint(FhevmType.euint32, m.secretSeed, addr, player)),
  );
  const pools = secretPools(seed);
  out.secretPools = pools;
  console.log(`[${sec()}s] secret pools`, JSON.stringify(pools));
  const pub = await retry("publicDecrypt publicSeed", () => fhevm.publicDecrypt([m.publicSeed]));
  const publicSeed = Number(pub.clearValues[m.publicSeed as `0x${string}`]);
  out.publicDeals = publicDeals(publicSeed);
  console.log(`[${sec()}s] public deals`, JSON.stringify(out.publicDeals));
  await send("publishPublicDeals", c.publishPublicDeals(id, publicSeed, pub.decryptionProof));
  const onChain = (await read("upgradePool", () => c.upgradePool(id, 3, at()))).map(Number);
  out.publicDealsVerified = JSON.stringify(onChain) === JSON.stringify((out.publicDeals as { upgrade3: number[] }).upgrade3);

  // 2. Vulnerability draft (ban slot 0).
  await send("draft r1", c.draft(id, 1, maskPick(0, pads[0])));
  const s1 = await read("getSeat", () => c.getSeat(id, 0, at()));
  const vuln = Number(await retry("userDecrypt vuln", () => fhevm.userDecryptEuint(FhevmType.euint8, s1.vulnCard, addr, player)));
  out.vulnerability = vuln;
  console.log(`[${sec()}s] my Vulnerability ${vuln}`);

  // 3. Fight 1 report with kills by the human; one encrypted hint.
  const kills = [
    { facts: 0b00010001, killer: 0 as const, victim: 1 as const },
    { facts: 0b00100010, killer: 0 as const, victim: 1 as const },
    { facts: 0b00000100, killer: 1 as const, victim: 0 as const },
  ];
  await send("report r1 (3 kills)", c.report(id, 1, 0, kills.map(encodeKill), "0x", "0x"));
  const hintH = await read("hintOf", () => c.hintOf(id, 1, 0, at()));
  const hint = Number(await retry("userDecrypt hint", () => fhevm.userDecryptEuint(FhevmType.euint8, hintH, addr, player)));
  out.hint = hint;
  console.log(`[${sec()}s] hint bits ${hint.toString(2)}`);

  // 4. Mission draft; the burn handle is public at once.
  await send("draft r2", c.draft(id, 2, maskPick(1, pads[1])));
  const m2 = await read("getMatch", () => c.getMatch(id, at()));
  const burned = Number(
    await retry("publicDecrypt burn", () => fhevm.publicDecryptEuint(FhevmType.euint8, m2.burnedMission)),
  );
  const style = Number(await retry("publicDecrypt style", () => fhevm.publicDecryptEuint(FhevmType.euint8, m2.botStyle)));
  const s2 = await read("getSeat", () => c.getSeat(id, 0, at()));
  const mission = Number(
    await retry("userDecrypt mission", () => fhevm.userDecryptEuint(FhevmType.euint8, s2.missionCard, addr, player)),
  );
  out.burnedMission = burned === NONE ? "none" : burned;
  out.mission = mission;
  out.botStyle = style;
  console.log(`[${sec()}s] Mission ${mission}, burned ${out.burnedMission}, bot style ${style}`);

  out.txs = txs;
  out.totalSeconds = sec();
  const file = path.join(__dirname, "..", "docs", "sepolia-smoke.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
