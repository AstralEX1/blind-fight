// Full PvP match on Sepolia between two SDK clients (seat A = Hardhat signer 0, seat B = signer 1).
// Usage: npm run pvp:sepolia. Needs two funded keys in the Hardhat Sepolia accounts; exits early if seat B is missing.
// Output: docs/sepolia-pvp.json (match id, tx hashes per event, outcome, timings).
import fs from "fs";
import path from "path";
import { ethers, fhevm } from "hardhat";
import type { Hex } from "viem";
import { BlindFight__factory } from "../types";
import { BlindFightClient } from "../client/sdk";
import { CARDS, FactName, Kill } from "../client/blindfight";
import { HardhatPort, watch } from "../test/helpers/hardhatPort";
import deployment from "../deployments/sepolia/BlindFight.json";

const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << CARDS.factBits[n]), 0) });
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1);

async function main() {
  const signers = await ethers.getSigners();
  if (signers.length < 2) {
    console.log("seat B key missing in the Hardhat Sepolia accounts: PvP run skipped");
    return;
  }
  const [alice, bob] = signers;
  await fhevm.initializeCLIApi();
  const c = BlindFight__factory.connect(deployment.address, alice);
  const a = new BlindFightClient(new HardhatPort(alice, c));
  const b = new BlindFightClient(new HardhatPort(bob, c));
  const WAIT = 15 * 60_000;
  const wa = watch(a, WAIT);
  const wb = watch(b, WAIT);
  const log: { t: string; seat: string; name: string; payload: unknown }[] = [];
  const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
  for (const [seat, cl] of [["A", a], ["B", b]] as const)
    cl.onAny((name, payload) => {
      log.push({ t: sec(), seat, name, payload: j(payload) });
      if (!/chain.status/.test(name)) console.log(`[${sec()}s] ${seat} ${name} ${JSON.stringify(j(payload)).slice(0, 150)}`);
    });

  a.createPvpMatch(bob.address as Hex);
  const created = await wa.waitFor("match.created");
  b.joinPvpMatch(created.matchId);
  await Promise.all([wa.waitFor("deals.secretReady"), wb.waitFor("deals.secretReady"), wa.waitFor("deals.publicReady"), wb.waitFor("deals.publicReady")]);
  const report = async (round: number, winner: 0 | 1 | 2, kills: Kill[]) => {
    const sa = await a.signReport(round, winner, kills);
    const sb = await b.signReport(round, winner, kills);
    a.submitReport(round, winner, kills, { a: sa, b: sb });
    b.submitReport(round, winner, kills, { a: sa, b: sb });
  };
  a.submitPick(1, 0);
  b.submitPick(1, 2);
  await report(1, 0, [K(0, "CLOSE"), K(1, "WORLD"), K(0, "MELEE")]);
  a.submitPick(2, 1);
  b.submitPick(2, 2);
  await report(2, 1, [K(1, "LONG"), { killer: 0, facts: 0, selfOut: true }, K(1, "BLOCK")]);
  await report(3, 0, [K(0, "BLAST")]);
  // Round-4 screen: both seats ban, the game shows the roll and starts fight 4 on time; a late Curse applies from fight 5.
  a.lockCurseBan(0);
  b.lockCurseBan(2);
  const [ca, cb] = await Promise.all([a.awaitCurse(20_000), b.awaitCurse(20_000)]);
  console.log(`curse on time: A ${ca} B ${cb}`);
  await report(4, 2, []);
  await report(5, 1, [K(1, "FLAWLESS")]);
  a.submitPick(6, 3);
  b.submitPick(6, 0);
  await report(6, 0, [K(0, "KILLER_AIR"), K(0, "CLOSE")]);
  a.finalize();
  b.finalize();
  const [sa, sb] = await Promise.all([wa.waitFor("settled"), wb.waitFor("settled")]);
  const [ba, bb] = await Promise.all([wa.waitFor("breakdown.ready"), wb.waitFor("breakdown.ready")]);
  await Promise.all([a.whenIdle(), b.whenIdle()]);
  const m = await c.getMatch(BigInt(created.matchId));
  const out = {
    startedAt: new Date(t0).toISOString(),
    contract: deployment.address,
    matchId: created.matchId,
    seatA: alice.address,
    seatB: bob.address,
    phase: Number(m.phase),
    reportsDone: Number(m.reportsDone),
    outcome: Number(m.outcome),
    settledA: j(sa),
    settledB: j(sb),
    totals: { A: j(ba).mine.total, B: j(bb).mine.total },
    failures: [...wa.of("tx.failed"), ...wb.of("tx.failed")].map(j),
    retries: { tx: [...wa.of("tx.retry"), ...wb.of("tx.retry")].length, decrypt: [...wa.of("decrypt.retry"), ...wb.of("decrypt.retry")].length },
    seconds: sec(),
    events: log,
  };
  fs.writeFileSync(path.join(__dirname, "../docs/sepolia-pvp.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`[${sec()}s] PvP match ${created.matchId} phase ${out.phase} outcome ${out.outcome} totals A ${out.totals.A} B ${out.totals.B} failures ${out.failures.length}`);
  if (out.phase !== 4 || out.failures.length) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((e) => {
    console.error(String(e).slice(0, 400));
    process.exit(1);
  });
