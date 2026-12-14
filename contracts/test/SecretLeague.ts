// SecretLeague + BlindFightV6 on the Hardhat FHEVM mock (ARCH §8.1).
// The first test proves the transient-ACL callback: v6 settle -> FHE.allowTransient(total, league) -> league.credit
// computes on the handle inside the same transaction.
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { spawnSync } from "child_process";
import path from "path";
import { ethers, fhevm, network } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { maskPick } from "../client/blindfight";

/* eslint-disable @typescript-eslint/no-explicit-any */
const DAY = 900;
const GRACE = 300;
const TX_GAS_CAP = 16_777_216; // EIP-7825 per-transaction cap (Fusaka, live on Sepolia)
const LOCAL_ACL = "0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D"; // ZamaConfig._getLocalConfig (chain 31337)
const SKIP = { Unrated: 1, Late: 4 };
const GAS: Record<string, bigint[]> = {};
const logGas = (k: string, rc: any) => { (GAS[k] ??= []).push(rc.gasUsed); return rc; };

async function createBot(c: any, who: HardhatEthersSigner, values = [17, 200, 99, 133, 77]) {
  const input = fhevm.createEncryptedInput(await c.getAddress(), who.address);
  values.forEach((v) => input.add8(v));
  const enc = await input.encrypt();
  await (await c.connect(who).createBotMatch(enc.handles, enc.inputProof)).wait();
  return { id: (await c.matchCount()) as bigint, pads: values };
}

async function playToFinal(c: any, who: HardhatEthersSigner, id: bigint, pads: number[], winners = [0, 0, 0, 0, 0, 0]) {
  const pi: Record<number, number> = { 1: 0, 2: 1, 4: 2, 5: 3, 6: 4 };
  for (let r = 1; r <= 6; r++) {
    if (r !== 3) await (await c.connect(who).draft(id, r, maskPick(r === 6 ? 2 : 1, pads[pi[r]]))).wait();
    if (r === 6) await (await c.prepareScore(id)).wait();
    await (await c.connect(who).report(id, r, winners[r - 1], [], "0x", "0x")).wait();
  }
  await (await c.finalize(id)).wait();
  const m = await c.getMatch(id);
  const seed = await fhevm.publicDecrypt([m.publicSeed]);
  await (await c.publishPublicDeals(id, Number(seed.clearValues[m.publicSeed]), seed.decryptionProof)).wait();
  const out = await fhevm.publicDecrypt([m.outcomeHandle]);
  return { outcome: Number(out.clearValues[m.outcomeHandle]), proof: out.decryptionProof as string };
}

const total16 = async (c: any, id: bigint) =>
  Number(await fhevm.debugger.decryptEuint(FhevmType.euint16, (await c.getSeat(id, 0)).total));

/** Mine the given transactions together in one block at timestamp `ts`; returns their receipts (status 0 = reverted). */
async function sameBlock(ts: number, sends: (() => Promise<any>)[]) {
  await network.provider.send("evm_setAutomine", [false]);
  try {
    const txs = [];
    for (const send of sends) txs.push(await send());
    await network.provider.send("evm_mine", [ts]);
    return await Promise.all(txs.map((tx) => ethers.provider.getTransactionReceipt(tx.hash)));
  } finally {
    await network.provider.send("evm_setAutomine", [true]);
  }
}

async function rejects(p: Promise<unknown>, text: string) {
  let err: unknown = "resolved";
  try { await p; } catch (e) { err = e; }
  expect(String((err as Error)?.message ?? err)).to.contain(text);
}

describe("SecretLeague (mock)", function () {
  this.timeout(900_000);
  let signers: HardhatEthersSigner[];
  let owner: HardhatEthersSigner, alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;
  let game: any, league: any, leagueAddr: string;

  before(async function () {
    if (!fhevm.isMock) this.skip();
    signers = await ethers.getSigners();
    [owner, alice, bob, carol] = signers;
    process.env.LEAGUE_KEEPER_NO_MAIN = "1";
  });
  after(() => {
    const rows = Object.entries(GAS).map(([k, v]) => `  ${k.padEnd(30)} ${v.map(String).join(", ")}`);
    if (rows.length) console.log("    gas used (mock):\n" + rows.join("\n"));
  });

  async function deploy(start = true) {
    game = await (await ethers.getContractFactory("BlindFightV6")).connect(owner).deploy();
    await fhevm.assertCoprocessorInitialized(game, "BlindFightV6");
    league = await (await ethers.getContractFactory("SecretLeague")).connect(owner).deploy(await game.getAddress(), DAY, GRACE);
    leagueAddr = await league.getAddress();
    await fhevm.assertCoprocessorInitialized(league, "SecretLeague");
    await (await game.connect(owner).setLeague(leagueAddr)).wait();
    if (start) await (await league.connect(owner).startSeason()).wait();
  }
  async function pick(who: HardhatEthersSigner, f: number) {
    const input = fhevm.createEncryptedInput(leagueAddr, who.address);
    input.add8(f);
    const enc = await input.encrypt();
    return logGas("pickFaction", await (await league.connect(who).pickFaction(enc.handles[0], enc.inputProof)).wait());
  }
  const userPts = async (who: HardhatEthersSigner, p = who.address) => {
    const [h] = await league.myHandles(p);
    const out: number[] = [];
    for (const x of h) out.push(x === ethers.ZeroHash ? 0 : Number(await fhevm.userDecryptEuint(FhevmType.euint32, x, leagueAddr, who)));
    return out;
  };
  async function ratedMatch(who: HardhatEthersSigner, winners?: number[]) {
    const { id, pads } = await createBot(game, who);
    logGas("startRated", await (await league.connect(who).startRated(id)).wait());
    const { outcome, proof } = await playToFinal(game, who, id, pads, winners);
    return { id, outcome, proof, total: await total16(game, id) };
  }
  const events = (rc: any, c: any, name: string) =>
    rc.logs.map((l: any) => { try { return c.interface.parseLog(l); } catch { return null; } }).filter((e: any) => e?.name === name);
  const skipReasons = (rc: any) => events(rc, league, "CreditSkipped").map((e: any) => Number(e.args.reason));
  const settleTx = (who: HardhatEthersSigner, m: { id: bigint; outcome: number; proof: string }) => () =>
    game.connect(who).settle(m.id, m.outcome, m.proof, { gasLimit: 5_000_000 });
  async function publicValues(handles: string[]) {
    const dec = await fhevm.publicDecrypt(handles);
    return { v: handles.map((h) => Number(dec.clearValues[h as `0x${string}`])), proof: dec.decryptionProof };
  }

  /** Settle with exactly the node's estimate, as a client without headroom would, and check the league credit. */
  async function settleAtEstimate(who: HardhatEthersSigner, m: { id: bigint; outcome: number; proof: string }, label: string) {
    const est = await game.connect(who).settle.estimateGas(m.id, m.outcome, m.proof);
    const tx = await game.connect(who).settle(m.id, m.outcome, m.proof, { gasLimit: est });
    expect(tx.gasLimit).to.eq(est);
    const rc = logGas(label, await tx.wait());
    console.log(`    ${label}: estimate ${est}, submitted limit ${tx.gasLimit}, used ${rc.gasUsed}`);
    expect(events(rc, league, "Credited")).to.have.length(1);
    expect(events(rc, game, "LeagueCreditFailed")).to.have.length(0);
    expect((await league.rated(m.id)).credited).to.eq(true);
    return rc;
  }

  it("transient-ACL callback: settle at the exact estimate credits the encrypted total (no FHE.allow fallback)", async () => {
    await deploy();
    await pick(alice, 2);
    const m = await ratedMatch(alice);
    await settleAtEstimate(alice, m, "settle (rated, 1st credit)");
    expect(m.total).to.be.greaterThan(0);
    expect(await userPts(alice)).to.deep.eq([0, 0, m.total]);
    // The transient grant did not leak into a persistent grant for the league on the game handle.
    const tHandle = (await game.getSeat(m.id, 0)).total;
    const acl = await ethers.getContractAt(["function persistAllowed(bytes32,address) view returns (bool)"], LOCAL_ACL);
    expect(await acl.persistAllowed(tHandle, await game.getAddress())).to.eq(true); // sanity: right ACL
    expect(await acl.persistAllowed(tHandle, leagueAddr)).to.eq(false);
  });

  it("rejects the underfunded Sepolia rehearsal limit before settlement, then credits on retry", async () => {
    await deploy();
    await pick(alice, 1);
    const m = await ratedMatch(alice);
    // Block 12334443: this limit passed the old guard but the callback failed on the real gas schedule.
    await expect(game.connect(alice).settle(m.id, m.outcome, m.proof, { gasLimit: 2_855_329 }))
      .to.be.revertedWithCustomError(game, "NotReady");
    expect((await league.rated(m.id)).credited).to.eq(false);
    await settleAtEstimate(alice, m, "settle (retry after low gas)");
    expect(await userPts(alice)).to.deep.eq([0, m.total, 0]);
  });

  it("constructor checks; never auto-starts; startSeason is owner-only, once, and needs the game link", async () => {
    const F = await ethers.getContractFactory("SecretLeague");
    const v6 = await (await ethers.getContractFactory("BlindFightV6")).deploy();
    await expect(F.deploy(await v6.getAddress(), 0, GRACE)).to.be.revertedWithCustomError(F, "InvalidDayLength");
    await expect(F.deploy(alice.address, DAY, GRACE)).to.be.reverted; // no code: no LEAGUE_HOOK_VERSION
    const unlinked = await F.connect(owner).deploy(await v6.getAddress(), DAY, GRACE);
    await expect(unlinked.connect(owner).startSeason()).to.be.revertedWithCustomError(unlinked, "GameNotLinked");

    await deploy(false);
    expect(await league.seasonStart()).to.eq(0n);
    const [d, active] = await league.currentDay();
    expect([Number(d), active]).to.deep.eq([0, false]);
    const input = fhevm.createEncryptedInput(leagueAddr, alice.address);
    input.add8(1);
    const enc = await input.encrypt();
    await expect(league.connect(alice).pickFaction(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(league, "NotStarted");
    await expect(league.connect(alice).startRated(1)).to.be.revertedWithCustomError(league, "NotStarted");
    await expect(league.revealDay(0)).to.be.revertedWithCustomError(league, "NotStarted");
    await expect(league.connect(alice).startSeason()).to.be.revertedWithCustomError(league, "NotOwner");
    await expect(league.connect(owner).startSeason()).to.emit(league, "SeasonStarted");
    await expect(league.connect(owner).startSeason()).to.be.revertedWithCustomError(league, "AlreadyStarted");
    await expect(league.connect(alice).pickFaction(enc.handles[0], "0x")).to.be.revertedWithCustomError(league, "MissingProof");
    expect(await league.DAY()).to.eq(BigInt(DAY));
    expect(await league.GRACE()).to.eq(BigInt(GRACE));
  });

  it("one pick per day; a pick on the next day works; out-of-range clamps to 0; only the owner decrypts it", async () => {
    await deploy();
    await pick(alice, 7); // clamps to 0
    const input = fhevm.createEncryptedInput(leagueAddr, alice.address);
    input.add8(1);
    const enc = await input.encrypt();
    await expect(league.connect(alice).pickFaction(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(league, "AlreadyPicked");
    const h0 = await league.factionOf(alice.address, 0);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h0, leagueAddr, alice))).to.eq(0);
    expect(await league.factionOf(alice.address, 7)).to.eq(ethers.ZeroHash);
    await time.increase(DAY);
    await pick(alice, 1);
    expect(Number(await league.pickedMask(alice.address))).to.eq(3);
    const [, today] = await league.myHandles(alice.address);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, today, leagueAddr, alice))).to.eq(1);
    let denied = false;
    try { await fhevm.userDecryptEuint(FhevmType.euint8, today, leagueAddr, bob); } catch { denied = true; }
    expect(denied).to.eq(true);
    expect(await league.playerCount()).to.eq(1n);
  });

  it("startRated rejects PvP, another player's match, after the first report, duplicate ids, no pick, and the 11th start", async () => {
    await deploy();
    const m0 = await createBot(game, alice);
    await expect(league.connect(alice).startRated(m0.id)).to.be.revertedWithCustomError(league, "NoPick");
    await pick(alice, 1);
    const input = fhevm.createEncryptedInput(await game.getAddress(), alice.address);
    [1, 2, 3, 4, 5].forEach((v) => input.add8(v));
    const enc = await input.encrypt();
    await (await game.connect(alice).createPvP(bob.address, enc.handles, enc.inputProof)).wait();
    await expect(league.connect(alice).startRated(await game.matchCount())).to.be.revertedWithCustomError(league, "NotFreshBotMatch");
    const mb = await createBot(game, bob);
    await expect(league.connect(alice).startRated(mb.id)).to.be.revertedWithCustomError(league, "NotFreshBotMatch");
    const m1 = await createBot(game, alice);
    await (await game.connect(alice).draft(m1.id, 1, maskPick(1, m1.pads[0]))).wait();
    await (await game.connect(alice).report(m1.id, 1, 0, [], "0x", "0x")).wait();
    await expect(league.connect(alice).startRated(m1.id)).to.be.revertedWithCustomError(league, "NotFreshBotMatch");
    await expect(league.connect(alice).startRated(9999)).to.be.revertedWithCustomError(league, "NotFreshBotMatch");
    await (await league.connect(alice).startRated(m0.id)).wait();
    await expect(league.connect(alice).startRated(m0.id)).to.be.revertedWithCustomError(league, "AlreadyRated");
    for (let i = 0; i < 9; i++) {
      const m = await createBot(game, alice);
      await (await league.connect(alice).startRated(m.id)).wait();
    }
    expect(await league.starts(alice.address)).to.eq(10n);
    const m11 = await createBot(game, alice);
    await expect(league.connect(alice).startRated(m11.id)).to.be.revertedWithCustomError(league, "NoStartsLeft");
  });

  it("a loss also credits (2nd credit at the exact estimate, all rows populated); others get 0; no one else decrypts", async () => {
    await deploy();
    await pick(alice, 1);
    const win = await ratedMatch(alice);
    await settleAtEstimate(alice, win, "settle (rated, 1st credit)");
    const loss = await ratedMatch(alice, [1, 1, 1, 1, 1, 1]);
    expect(loss.outcome).to.eq(2);
    await settleAtEstimate(alice, loss, "settle (rated, 2nd credit)");
    expect(await userPts(alice)).to.deep.eq([0, win.total + loss.total, 0]);
    const [h] = await league.myHandles(alice.address);
    let denied = false;
    try { await fhevm.userDecryptEuint(FhevmType.euint32, h[1], leagueAddr, bob); } catch { denied = true; }
    expect(denied).to.eq(true);
    const [dp] = await league.dayHandles(0); // day totals are never granted to players
    denied = false;
    try { await fhevm.userDecryptEuint(FhevmType.euint32, dp[1], leagueAddr, alice); } catch { denied = true; }
    expect(denied).to.eq(true);
  });

  it("unrated and late matches emit CreditSkipped; a direct credit call reverts NotGame", async () => {
    await deploy();
    await pick(alice, 0);
    const u = await createBot(game, alice);
    const fu = await playToFinal(game, alice, u.id, u.pads);
    const rcU = logGas("settle (bot, unrated)", await (await game.connect(alice).settle(u.id, fu.outcome, fu.proof)).wait());
    expect(skipReasons(rcU)).to.deep.eq([SKIP.Unrated]);
    const late = await ratedMatch(alice);
    await time.increase(DAY + GRACE + 1);
    const rcL = await (await game.connect(alice).settle(late.id, late.outcome, late.proof)).wait();
    expect(skipReasons(rcL)).to.deep.eq([SKIP.Late]);
    expect(await userPts(alice)).to.deep.eq([0, 0, 0]);
    await expect(league.connect(alice).credit(alice.address, late.id, ethers.ZeroHash)).to.be.revertedWithCustomError(league, "NotGame");
  });

  it("day 0 boundary C = dayEnd+GRACE: credit at C counts on day 0 under the day-0 faction; reveal only at C+1", async () => {
    await deploy();
    await pick(alice, 2);
    await pick(carol, 1);
    const a = await ratedMatch(alice);
    const c = await ratedMatch(carol);
    await time.increaseTo(Number(await league.dayEnd(0)));
    await pick(alice, 0); // day 1: a different faction while the day-0 match is still unsettled
    const C = Number(await league.dayEnd(0)) + GRACE;
    const [atC, revealAtC] = await sameBlock(C, [settleTx(alice, a), () => league.connect(bob).revealDay(0, { gasLimit: 3_000_000 })]);
    expect(atC!.status).to.eq(1);
    expect(events(atC, league, "Credited").map((e: any) => Number(e.args.day))).to.deep.eq([0]);
    expect(revealAtC!.status).to.eq(0); // TooEarly at C
    const [afterC, revealAfterC] = await sameBlock(C + 1, [settleTx(carol, c), () => league.connect(bob).revealDay(0, { gasLimit: 3_000_000 })]);
    expect(skipReasons(afterC)).to.deep.eq([SKIP.Late]);
    expect(revealAfterC!.status).to.eq(1);
    const [pts, counts] = await league.dayHandles(0);
    const { v } = await publicValues([...pts, ...counts]);
    expect(v).to.deep.eq([0, 0, a.total, 0, 1, 1]);
    expect(await userPts(alice)).to.deep.eq([0, 0, a.total]);
  });

  it("day 6 boundary: credit at C, day and player reveal only at C+1", async () => {
    await deploy();
    await time.increase(6 * DAY);
    expect((await league.currentDay())[0]).to.eq(6n);
    await pick(alice, 1);
    await pick(carol, 0);
    const a = await ratedMatch(alice);
    const c = await ratedMatch(carol);
    const C = Number(await league.dayEnd(6)) + GRACE;
    const reveals = () => [
      () => league.connect(bob).revealDay(6, { gasLimit: 3_000_000 }),
      () => league.connect(bob).revealPlayers([alice.address, carol.address], { gasLimit: 5_000_000 }),
    ];
    const [atC, dayAtC, playersAtC] = await sameBlock(C, [settleTx(alice, a), ...reveals()]);
    expect(events(atC, league, "Credited")).to.have.length(1);
    expect([dayAtC!.status, playersAtC!.status]).to.deep.eq([0, 0]);
    const [afterC, dayAfterC, playersAfterC] = await sameBlock(C + 1, [settleTx(carol, c), ...reveals()]);
    expect(skipReasons(afterC)).to.deep.eq([SKIP.Late]);
    expect([dayAfterC!.status, playersAfterC!.status]).to.deep.eq([1, 1]);
    const [pts, counts] = await league.dayHandles(6);
    expect((await publicValues([...pts, ...counts])).v).to.deep.eq([0, a.total, 0, 1, 1, 0]);
  });

  it("revealDay timing, publishDay round-trip and a bad proof; counts are distinct pickers, not players who scored", async () => {
    await deploy();
    await pick(alice, 2);
    await pick(bob, 2); // picks, never plays: counted
    await pick(carol, 0);
    const a = await ratedMatch(alice);
    await (await game.connect(alice).settle(a.id, a.outcome, a.proof)).wait();
    const c = await ratedMatch(carol, [1, 1, 0, 1, 0, 1]);
    await (await game.connect(carol).settle(c.id, c.outcome, c.proof)).wait();
    await expect(league.revealDay(7)).to.be.revertedWithCustomError(league, "InvalidDay");
    await expect(league.revealDay(0)).to.be.revertedWithCustomError(league, "TooEarly");
    const C = Number(await league.dayEnd(0)) + GRACE;
    await time.setNextBlockTimestamp(C);
    await expect(league.revealDay(0)).to.be.revertedWithCustomError(league, "TooEarly");
    await expect(league.publishDay(0, [0, 0, 0], [0, 0, 0], "0x")).to.be.revertedWithCustomError(league, "NotRevealed");
    const rc = logGas("revealDay", await (await league.connect(bob).revealDay(0)).wait());
    await expect(league.revealDay(0)).to.be.revertedWithCustomError(league, "AlreadyRevealed");
    const ev = events(rc, league, "DayRevealed")[0];
    const handles = [...ev.args.ptsHandles, ...ev.args.countHandles] as string[];
    expect(new Set(handles).size).to.eq(6);
    const { v, proof } = await publicValues(handles);
    expect(v).to.deep.eq([c.total, 0, a.total, 1, 0, 2]);
    await expect(league.publishDay(0, [v[0], v[1], v[2] + 1], [v[3], v[4], v[5]], proof)).to.be.reverted;
    logGas("publishDay", await (await league.publishDay(0, [v[0], v[1], v[2]], [v[3], v[4], v[5]], proof)).wait());
    await expect(league.publishDay(0, [v[0], v[1], v[2]], [v[3], v[4], v[5]], proof)).to.be.revertedWithCustomError(league, "AlreadyPublished");
    const res = await league.dayResult(0);
    expect(res.published).to.eq(true);
    expect(res.pts.map(Number)).to.deep.eq(v.slice(0, 3));
    expect(res.counts.map(Number)).to.deep.eq(v.slice(3));
    expect((await league.dayResult(9)).published).to.eq(false);
    // an empty day still reveals 6 distinct zero handles
    await time.increase(DAY);
    const rc1 = logGas("revealDay (empty)", await (await league.revealDay(1)).wait());
    const ev1 = events(rc1, league, "DayRevealed")[0];
    const h1 = [...ev1.args.ptsHandles, ...ev1.args.countHandles] as string[];
    expect(new Set(h1).size).to.eq(6);
    await (await league.publishDay(1, [0, 0, 0], [0, 0, 0], (await publicValues(h1)).proof)).wait();
    expect((await league.dayResult(1)).published).to.eq(true);
  });

  it("revealPlayers / publishPlayers round-trip after the season", async () => {
    await deploy();
    await pick(alice, 1);
    await pick(bob, 0); // picks but never plays: zero row
    const a = await ratedMatch(alice);
    await (await game.connect(alice).settle(a.id, a.outcome, a.proof)).wait();
    await time.increase(DAY * 2);
    await pick(alice, 2);
    const a2 = await ratedMatch(alice);
    await (await game.connect(alice).settle(a2.id, a2.outcome, a2.proof)).wait();
    const batch = [alice.address, bob.address];
    await expect(league.revealPlayers(batch)).to.be.revertedWithCustomError(league, "TooEarly");
    await time.increase(DAY * 7 + GRACE);
    await expect(league.connect(alice).startRated(1)).to.be.revertedWithCustomError(league, "SeasonOver");
    await expect(league.revealPlayers([carol.address])).to.be.revertedWithCustomError(league, "NoPick");
    await expect(league.publishPlayers(batch, [0, 0, 0, 0, 0, 0], "0x")).to.be.revertedWithCustomError(league, "NotRevealed");
    logGas("revealPlayers (2)", await (await league.revealPlayers(batch)).wait());
    await (await league.revealPlayers(batch)).wait(); // idempotent
    const handles: string[] = [];
    for (const p of batch) handles.push(...(await league.myHandles(p))[0]);
    expect(new Set(handles).size).to.eq(6);
    const { v, proof } = await publicValues(handles);
    expect(v).to.deep.eq([0, a.total, a2.total, 0, 0, 0]);
    await expect(league.publishPlayers(batch, v.slice(0, 5), proof)).to.be.revertedWithCustomError(league, "LengthMismatch");
    await expect(league.publishPlayers([], [], proof)).to.be.revertedWithCustomError(league, "LengthMismatch");
    await expect(league.publishPlayers(batch, [...v.slice(0, 5), 1], proof)).to.be.reverted;
    await expect(league.publishPlayers([alice.address, alice.address], [...v.slice(0, 3), ...v.slice(0, 3)], proof)).to.be.revertedWithCustomError(league, "AlreadyPublished");
    logGas("publishPlayers (2)", await (await league.publishPlayers(batch, v, proof)).wait());
    const r = await league.playerResult(alice.address);
    expect([r.published, ...r.pts.map(Number)]).to.deep.eq([true, 0, a.total, a2.total]);
    expect((await league.playerResult(bob.address)).published).to.eq(true);
    await expect(league.publishPlayers(batch, v, proof)).to.be.revertedWithCustomError(league, "AlreadyPublished");
  });

  describe("keeper (scripts/league-keeper.ts)", () => {
    it("reveals and publishes days and players idempotently, then reports the season complete", async () => {
      const { keeperTick, COMPLETE } = await import("../scripts/league-keeper");
      await deploy(false);
      expect(await keeperTick(league)).to.eq("idle: season not started");
      await (await league.connect(owner).startSeason()).wait();
      await pick(alice, 2);
      const a = await ratedMatch(alice);
      await (await game.connect(alice).settle(a.id, a.outcome, a.proof)).wait();
      expect(await keeperTick(league)).to.eq("nothing due");
      await time.increaseTo(Number(await league.dayEnd(0)) + GRACE - 1); // the next pass reads chain time C: still open
      expect(await keeperTick(league, { now: Number(await league.dayEnd(0)) + GRACE })).to.eq("nothing due");
      await time.increase(2);
      expect(await keeperTick(league)).to.eq("reveal 0, publish 0");
      expect(await keeperTick(league)).to.eq("nothing due");
      expect((await league.dayResult(0)).pts.map(Number)).to.deep.eq([0, 0, a.total]);
      await time.increase(DAY * 7);
      const out = await keeperTick(league);
      expect(out).to.contain("publish 6").and.contain("revealPlayers 1").and.contain("publishPlayers 1");
      expect((await league.playerResult(alice.address)).pts.map(Number)).to.deep.eq([0, 0, a.total]);
      expect(await keeperTick(league)).to.eq(COMPLETE);
    });

    it("closes 16+1 players page by page and resumes after a failure between reveal and publish", async () => {
      const { keeperTick, COMPLETE, PAGE } = await import("../scripts/league-keeper");
      await deploy();
      const pickers = signers.slice(1, 1 + PAGE + 1); // 17: one full page without scores, then a page of one
      expect(pickers).to.have.length(17);
      for (const s of pickers) await pick(s, 0);
      const scorer = pickers[PAGE];
      await time.increase(DAY); // the scorer also picks on day 1, faction 2, and scores there
      await pick(scorer, 2);
      const m = await ratedMatch(scorer);
      await (await game.connect(scorer).settle(m.id, m.outcome, m.proof)).wait();
      await time.increaseTo(Number(await league.dayEnd(6)) + GRACE + 1);

      let failed = false;
      const flaky = async (hs: string[]) => {
        if (hs.length === 3 * PAGE && !failed) { failed = true; throw new Error("relayer down"); }
        const dec = await fhevm.publicDecrypt(hs);
        return { values: hs.map((h) => BigInt(dec.clearValues[h as `0x${string}`] as bigint)), proof: dec.decryptionProof as string };
      };
      await rejects(keeperTick(league, { decrypt: flaky }), "relayer down");
      expect(await league.playerRevealed(pickers[0].address)).to.eq(true);
      expect(await league.playerPublished(pickers[0].address)).to.eq(false);
      expect(await league.playerRevealed(scorer.address)).to.eq(false);

      expect(await keeperTick(league, { decrypt: flaky })).to.eq("publishPlayers 16, revealPlayers 1, publishPlayers 1"); // restart
      expect(await keeperTick(league)).to.eq(COMPLETE);
      for (const s of pickers.slice(0, PAGE)) {
        const r = await league.playerResult(s.address);
        expect([r.published, ...r.pts.map(Number)]).to.deep.eq([true, 0, 0, 0]);
      }
      expect((await league.playerResult(scorer.address)).pts.map(Number)).to.deep.eq([0, 0, m.total]);
      // Reconcile: per faction, the seven published day totals equal the sum of published player points.
      const dayTotals = [0, 0, 0];
      for (let d = 0; d < 7; d++) {
        const r = await league.dayResult(d);
        expect(r.published).to.eq(true);
        r.pts.forEach((p: bigint, f: number) => (dayTotals[f] += Number(p)));
      }
      expect(dayTotals).to.deep.eq([0, 0, m.total]);
      expect((await league.dayResult(0)).counts.map(Number)).to.deep.eq([17, 0, 0]);
      for (const ev of await league.queryFilter(league.filters.PlayersRevealed())) {
        const rc = await ethers.provider.getTransactionReceipt(ev.transactionHash);
        logGas(`revealPlayers (${ev.args.players.length})`, rc);
        expect(Number(rc!.gasUsed)).to.be.lessThan(TX_GAS_CAP);
      }
      for (const ev of await league.queryFilter(league.filters.PlayersPublished())) {
        logGas(`publishPlayers (${ev.args.players.length})`, await ethers.provider.getTransactionReceipt(ev.transactionHash));
      }
    });

    it("KEEPER_ONCE rethrows a failed pass; the daemon retries and stops when complete", async () => {
      const { runKeeper, COMPLETE } = await import("../scripts/league-keeper");
      const failing = async (): Promise<string> => { throw new Error("rpc down"); };
      await rejects(runKeeper(failing, { once: true, intervalMs: 1 }), "rpc down");
      const results = ["fail", "reveal 0, publish 0", COMPLETE];
      const waits: number[] = [];
      const tick = async () => { const r = results.shift()!; if (r === "fail") throw new Error("rpc down"); return r; };
      expect(await runKeeper(tick, { once: false, intervalMs: 7, wait: async (ms) => waits.push(ms) })).to.eq(COMPLETE);
      expect(waits).to.deep.eq([7, 7]); // no sleep after the final pass
    });

    it("refuses a malformed dry-run handle instead of starting a signing keeper", () => {
      const cwd = path.join(__dirname, "..");
      const env: NodeJS.ProcessEnv = { ...process.env, KEEPER_ONCE: "1", KEEPER_DRY_RUN_HANDLE: "", LEAGUE_KEEPER_PRIVATE_KEY: "" };
      delete env.LEAGUE_KEEPER_NO_MAIN;
      const r = spawnSync(process.execPath, [path.join(cwd, "node_modules/.bin/hardhat"), "run", "--no-compile", "scripts/league-keeper.ts", "--network", "hardhat"], { cwd, env, encoding: "utf8", timeout: 60_000 });
      expect(r.status, r.stdout + r.stderr).to.eq(1);
      expect(r.stderr).to.contain("KEEPER_DRY_RUN_HANDLE");
    });

    it("the keeper process exits non-zero when a KEEPER_ONCE pass fails", () => {
      const env: NodeJS.ProcessEnv = { ...process.env, KEEPER_ONCE: "1", SECRET_LEAGUE_ADDRESS: "0x000000000000000000000000000000000000dEaD" };
      delete env.LEAGUE_KEEPER_NO_MAIN;
      const cwd = path.join(__dirname, "..");
      const r = spawnSync(process.execPath, [path.join(cwd, "node_modules/.bin/hardhat"), "run", "scripts/league-keeper.ts"], { cwd, env, encoding: "utf8", timeout: 240_000 });
      expect(r.status, r.stdout + r.stderr).to.eq(1);
      expect(r.stderr).to.contain("keeper failed");
    });
  });
});
