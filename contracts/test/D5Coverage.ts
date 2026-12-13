import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm, network } from "hardhat";
import {
  CARDS,
  KIND,
  MAX_KILLS,
  Mode,
  Phase,
  SECRET_ROUNDS,
  encodeKill,
  intrigueKindOf,
  killerHint,
  killsHash,
  lastKillerOf,
  maskPick,
  missionMaskOf,
  publicDeals,
  reportDomain,
  reportTypes,
  scoreModel,
  secretPools,
  vulnMaskOf,
  type Kill,
  type PickPads,
  type SeatCards,
  type SeatScore,
} from "../client/blindfight";

type Signer = Awaited<ReturnType<typeof ethers.getSigners>>[number];
type Pools = ReturnType<typeof secretPools>;
type Picks = [number, number, number, number, number]; // V1, M1, V2, M2, Intrigue
type Hand = Required<SeatCards>;
type Report = { round: number; winner: 0 | 1 | 2; kills: Kill[] };
const padsA: PickPads = [17, 202, 99, 128, 77];
const padsB: PickPads = [254, 9, 32, 143, 50];
const bit = (mask: number) => mask & -mask;
const kill = (killer: 0 | 1, facts: number): Kill => ({ killer, facts });
const draftIndex = (round: number) => SECRET_ROUNDS.findIndex((r) => r === round);
const deploy = () => ethers.deployContract("BlindFight");

function hand(pool: Pools, picks: Picks, draws: number, seat: 0 | 1): Hand {
  return {
    vuln: pool.vulnerability[picks[0]],
    mission: pool.mission[picks[1]],
    vuln2: pool.vuln2[picks[2]],
    mission2: pool.mission2[picks[3]],
    intrigue: pool.intrigue[picks[4]],
    jackpotCoin: ((draws >>> (30 + seat)) & 1) as 0 | 1,
  };
}

// Choose four non-overlapping masks from this deal, not a lucky seed. Each probe then
// targets exactly one card. Equal picks keep both seats on the same four patterns.
function epochProbes(pool: Pools) {
  const i = pool.intrigue.findIndex((card) => {
    const kind = intrigueKindOf(card);
    return kind !== KIND.ALL_IN && kind !== KIND.SABOTAGE && kind !== KIND.JACKPOT;
  });
  const replacements = pool.mission2.map(missionMaskOf);
  for (const [a, v1] of pool.vulnerability.map(vulnMaskOf).entries()) {
    for (const [b, m1] of pool.mission.map(missionMaskOf).entries()) {
      if (v1 & m1) continue;
      for (const [c, v2] of pool.vuln2.map(vulnMaskOf).entries()) {
        if (v2 & (v1 | m1)) continue;
        const d = replacements.findIndex((m2) => !(m2 & (v1 | m1 | v2)));
        if (d >= 0) {
          const picks: Picks = [a, b, c, d, i];
          return { picks, v1: bit(v1), m1: bit(m1), v2: bit(v2), m2: bit(replacements[d]) };
        }
      }
    }
  }
  throw new Error("No disjoint epoch probes in this deal");
}

describe("BlindFight D5 functional regressions (in-process FHEVM)", function () {
  this.timeout(120_000);
  const id = 1n; // Each test starts with a fresh contract, connected to a non-player relay.
  let alice: Signer, bob: Signer;
  let c: Awaited<ReturnType<typeof deploy>>, a: typeof c, b: typeof c;
  let address: `0x${string}`;

  beforeEach(async function () {
    if (network.name !== "hardhat" || !fhevm.isMock) this.skip();
    [, alice, bob] = await ethers.getSigners();
    c = await deploy();
    await c.waitForDeployment();
    await fhevm.assertCoprocessorInitialized(c, "BlindFight");
    address = (await c.getAddress()) as `0x${string}`;
    a = await ethers.getContractAt("BlindFight", address, alice);
    b = await ethers.getContractAt("BlindFight", address, bob);
  });

  async function pads(who: Signer, values: PickPads) {
    const input = fhevm.createEncryptedInput(address, who.address);
    for (const value of values) input.add8(value);
    const { handles, inputProof } = await input.encrypt();
    return [handles as [string, string, string, string, string], inputProof] as const;
  }

  async function invite() {
    await expect(a.createPvP(bob.address, ...(await pads(alice, padsA))))
      .to.emit(c, "MatchCreated")
      .withArgs(id, Mode.PvP, alice.address, bob.address);
    const waiting = await c.getMatch(id);
    expect(waiting.phase).to.equal(Phase.WaitingForB);
    expect(waiting.secretSeed).to.equal(ethers.ZeroHash);
  }

  async function join() {
    await invite();
    await expect(a.lockPick(id, 1, 0)).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(b.joinPvP(id, ...(await pads(bob, padsB))))
      .to.emit(c, "MatchJoined")
      .withArgs(id, bob.address);
  }

  async function deal() {
    const m = await c.getMatch(id);
    expect(m.phase).to.equal(Phase.Active);
    expect(m.lastKiller).to.equal(2);
    const seed = await fhevm.userDecryptEuint(FhevmType.euint32, m.secretSeed, address, alice);
    // Only the mock debugger can read the bot choices and Jackpot coins. Derive both
    // expected hands from the deal, never from the contract's resolved cards or scores.
    const draws = Number(await fhevm.debugger.decryptEuint(FhevmType.euint32, m.privateDraws));
    return { pool: secretPools(Number(seed)), draws };
  }

  async function lockBoth(round: number, picksA: Picks, picksB: Picks = picksA) {
    const index = draftIndex(round);
    if (index < 0) return; // R3 has no secret draft.
    await expect(a.lockPick(id, round, maskPick(picksA[index], padsA[index])))
      .to.emit(c, "PickLocked")
      .withArgs(id, round, 0);
    expect(Number((await c.getMatch(id)).drafted) & (1 << round)).to.equal(0);
    await expect(b.lockPick(id, round, maskPick(picksB[index], padsB[index])))
      .to.emit(c, "DraftResolved")
      .withArgs(id, round);
  }

  async function signatures({ round, winner, kills }: Report) {
    const domain = reportDomain(Number((await ethers.provider.getNetwork()).chainId), address);
    const types = { FightReport: [...reportTypes.FightReport] };
    const words = kills.map(encodeKill);
    const message = { matchId: id, round, winner, killsHash: killsHash(words) };
    const sa = await alice.signTypedData(domain, types, message);
    const sb = await bob.signTypedData(domain, types, message);
    return { words, sa, sb };
  }

  async function signedReport(report: Report) {
    const { round, winner } = report;
    const { words, sa, sb } = await signatures(report);
    if (round === 1 && words.length) {
      await expect(c.report(id, round, winner, words, sb, sb)).to.be.revertedWithCustomError(c, "BadSignature");
      await expect(c.report(id, round, winner, words, sa, sa)).to.be.revertedWithCustomError(c, "BadSignature");
      const fewer = words.slice(1);
      const changed = (winner + 1) % 3;
      await expect(c.report(id, round, winner, fewer, sa, sb)).to.be.revertedWithCustomError(c, "BadSignature");
      await expect(c.report(id, round, changed, words, sa, sb)).to.be.revertedWithCustomError(c, "BadSignature");
      expect((await c.getMatch(id)).reportsDone).to.equal(0);
    }
    const submit = () => c.report(id, round, winner, words, sa, sb);
    await expect(submit()).to.emit(c, "ReportAccepted").withArgs(id, round, winner, killsHash(words));
    expect((await c.getMatch(id)).reportsDone).to.equal(round);
    if (round === 1) await expect(submit()).to.be.revertedWithCustomError(c, "BadRound");
  }

  async function hint(round: number, seat: 0 | 1, expected: number | null) {
    const handle = await c.hintOf(id, round, seat);
    if (expected === null) return expect(handle).to.equal(ethers.ZeroHash);
    expect(handle).not.to.equal(ethers.ZeroHash);
    const bits = await fhevm.userDecryptEuint(FhevmType.euint8, handle, address, seat === 0 ? alice : bob);
    expect(Number(bits), `R${round} hint for seat ${seat}`).to.equal(expected);
  }

  async function publishPools() {
    await expect(c.upgradePool(id, 3)).to.be.revertedWithCustomError(c, "NotReady");
    await expect(c.cursePool(id)).to.be.revertedWithCustomError(c, "NotReady");
    const handle = (await c.getMatch(id)).publicSeed as `0x${string}`;
    const { clearValues, decryptionProof } = await fhevm.publicDecrypt([handle]);
    const seed = Number(clearValues[handle]);
    await expect(c.publishPublicDeals(id, (seed + 1) >>> 0, decryptionProof)).to.be.reverted;
    await expect(c.publishPublicDeals(id, seed, decryptionProof))
      .to.emit(c, "PublicDealsPublished")
      .withArgs(id, seed);
    const m = await c.getMatch(id);
    expect(m.dealsPublished).to.equal(true);
    expect(m.publicSeedClear).to.equal(seed);
    const deals = publicDeals(seed);
    expect((await c.upgradePool(id, 3)).map(Number)).to.deep.equal(deals.upgrade3);
    expect((await c.upgradePool(id, 5)).map(Number)).to.deep.equal(deals.upgrade5);
    expect((await c.cursePool(id)).map(Number)).to.deep.equal(deals.curse);
    await expect(c.upgradePool(id, 4)).to.be.revertedWithCustomError(c, "BadRound");
    await expect(c.publishPublicDeals(id, seed, decryptionProof)).to.be.revertedWithCustomError(c, "AlreadyDone");
  }

  async function readSeat(seat: 0 | 1, expected: Hand, mode: Mode.Bot | Mode.PvP): Promise<SeatScore> {
    const s = await c.getSeat(id, seat);
    const who = seat === 0 || mode === Mode.Bot ? alice : bob;
    const read16 = async (h: string) => Number(await fhevm.userDecryptEuint(FhevmType.euint16, h, address, who));
    const row = {
      hitsOn: Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, s.hitsOn)),
      missionKills: Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, s.missionKills)),
      paidHitsOn: Number(await fhevm.userDecryptEuint(FhevmType.euint8, s.paidHitsOn, address, who)),
      vulnPts: await read16(s.vulnPts),
      missionPts: await read16(s.missionPts),
      bonus: await read16(s.bonus),
      total: await read16(s.total),
    };
    if (mode === Mode.PvP) {
      await expect((seat === 0 ? a : b).disclose(id))
        .to.emit(c, "SeatDisclosed")
        .withArgs(id, seat);
      expect(await fhevm.publicDecryptEuint(FhevmType.euint8, s.hitsOn)).to.equal(row.hitsOn);
      expect(await fhevm.publicDecryptEuint(FhevmType.euint8, s.missionKills)).to.equal(row.missionKills);
    }
    const values = [];
    for (const h of [s.firstVulnCard, s.firstMissionCard, s.vulnCard, s.missionCard, s.intrigueCard]) {
      const value =
        mode === Mode.Bot && seat === 0
          ? await fhevm.userDecryptEuint(FhevmType.euint8, h, address, alice)
          : await fhevm.publicDecryptEuint(FhevmType.euint8, h);
      values.push(Number(value));
    }
    expect(values, `cards for seat ${seat}`).to.deep.equal([
      expected.vuln,
      expected.mission,
      expected.vuln2,
      expected.mission2,
      expected.intrigue,
    ]);
    return row;
  }

  async function finish(cards: [Hand, Hand], reports: Report[], mode: Mode.Bot | Mode.PvP) {
    const wins: [number, number] = [0, 0];
    for (const { winner } of reports) if (winner !== 2) wins[winner]++;
    const lastKiller = lastKillerOf(reports);
    const round6Winner = reports[5].winner;
    const model = scoreModel(cards, { wins, lastKiller, round6Winner, reports });
    const active = await c.getMatch(id);
    expect(active.mode).to.equal(mode);
    expect(active.phase).to.equal(Phase.Active);
    expect(active.reportsDone).to.equal(6);
    expect(active.drafted).to.equal(0b1110110);
    expect([Number(active.winsA), Number(active.winsB)]).to.deep.equal(wins);
    expect(active.lastKiller).to.equal(lastKiller);
    expect(active.round6Winner).to.equal(round6Winner);
    expect(active.scorePrepared).to.equal(true);
    await expect(c.prepareScore(id)).to.be.revertedWithCustomError(c, "AlreadyDone");
    await expect(c.settle(id, 0, "0x")).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(c.finalize(id)).to.emit(c, "MatchFinalized");
    const finalized = await c.getMatch(id);
    expect(finalized.phase).to.equal(Phase.Finalized);
    await expect(c.discloseBreakdown(id)).to.be.revertedWithCustomError(c, "BadPhase");
    const handle = finalized.outcomeHandle as `0x${string}`;
    const { clearValues, decryptionProof } = await fhevm.publicDecrypt([handle]);
    const outcome = Number(clearValues[handle]);
    expect(outcome).to.equal(model.outcome);
    if (mode === Mode.Bot) {
      await expect(c.settle(id, outcome, decryptionProof)).to.be.revertedWithCustomError(c, "NotReady");
      await publishPools();
    }
    await expect(c.settle(id, (outcome + 1) % 3, decryptionProof)).to.be.reverted;
    const winner = [ethers.ZeroAddress, alice.address, mode === Mode.Bot ? ethers.ZeroAddress : bob.address][outcome];
    await expect(c.settle(id, outcome, decryptionProof))
      .to.emit(c, "MatchSettled")
      .withArgs(id, outcome, winner);
    const settled = await c.getMatch(id);
    expect(settled.phase).to.equal(Phase.Settled);
    expect(settled.outcome).to.equal(model.outcome);
    expect(settled.breakdownDisclosed).to.equal(false);
    await expect(c.settle(id, outcome, decryptionProof)).to.be.revertedWithCustomError(c, "BadPhase");
    if (mode === Mode.PvP) await expect(b.disclose(id)).to.be.revertedWithCustomError(c, "NotReady");
    await expect(c.discloseBreakdown(id)).to.emit(c, "BreakdownDisclosed").withArgs(id);
    expect((await c.getMatch(id)).breakdownDisclosed).to.equal(true);
    await expect(c.discloseBreakdown(id)).to.be.revertedWithCustomError(c, "AlreadyDone");

    const seats = [await readSeat(0, cards[0], mode), await readSeat(1, cards[1], mode)];
    expect(seats).to.deep.equal(model.seats);
    return { seats, outcome: Number(settled.outcome) };
  }

  it("reconciles the bot's five private draws, indexed hints, both score rows and late deal publication", async () => {
    await (await a.createBotMatch(...(await pads(alice, padsA)))).wait();
    const { pool, draws } = await deal();
    const bot: Picks = [
      (draws & 0xfff) % 3,
      (draws >>> 24) & 3,
      ((draws >>> 12) & 0xfff) % 3,
      (draws >>> 26) & 3,
      (draws >>> 28) & 3,
    ];
    const human: Picks = [2, 1, 0, 3, (bot[4] + 1) % 4];
    const me = hand(pool, human, draws, 0);
    const foe = hand(pool, bot, draws, 1);
    const v1 = vulnMaskOf(foe.vuln);
    const v2 = vulnMaskOf(foe.vuln2);
    const hit = kill(0, bit(v1));
    const missionHit = (seat: 0 | 1, card: number) => kill(seat, bit(missionMaskOf(card)));
    const miss = (mask: number) => kill(0, bit(CARDS.factMask & ~mask));
    const selfOut: Kill = { killer: 0, facts: 0, selfOut: true };
    const reports: Report[] = [
      { round: 1, winner: 0, kills: [hit, kill(1, bit(vulnMaskOf(me.vuln))), miss(v1), hit] },
      { round: 2, winner: 1, kills: [missionHit(0, me.mission), missionHit(1, foe.mission)] },
      { round: 3, winner: 2, kills: [] },
      { round: 4, winner: 1, kills: [kill(1, bit(vulnMaskOf(me.vuln2))), miss(v2), kill(0, bit(v2))] },
      { round: 5, winner: 0, kills: [missionHit(1, foe.mission2), missionHit(0, me.mission2)] },
      { round: 6, winner: 0, kills: [missionHit(0, me.mission2), kill(1, 0), selfOut] },
    ];
    expect(await c.MAX_KILLS()).to.equal(MAX_KILLS);
    expect(reports[0].kills).to.have.length(MAX_KILLS);
    for (const { round, winner, kills } of reports) {
      const index = draftIndex(round);
      if (index >= 0) {
        await expect(a.report(id, round, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "NotReady");
        await (await a.draft(id, round, maskPick(human[index], padsA[index]))).wait();
      }
      if (round === 1) {
        const tooMany = [...reports[0].kills, hit].map(encodeKill);
        await expect(a.report(id, 1, 0, tooMany, "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
      }
      if (round === 6) {
        await expect(c.prepareScore(id)).to.emit(c, "ScorePrepared");
        await expect(c.finalize(id)).to.be.revertedWithCustomError(c, "NotReady");
      }
      await (await a.report(id, round, winner, kills.map(encodeKill), "0x", "0x")).wait();
      const hasHint = kills.some((k) => k.killer === 0 && k.facts !== 0);
      await hint(round, 0, hasHint ? killerHint(0, round < 4 ? foe.vuln : foe.vuln2, kills) : null);
      await hint(round, 1, null);
    }
    expect((await c.getMatch(id)).lastKiller).to.equal(1);
    await finish([me, foe], reports, Mode.Bot);
  });

  it("requires both PvP signatures and applies one Mission cap across the R4 and R5 replacements", async () => {
    await join();
    const { pool, draws } = await deal();
    await publishPools();
    const { picks, v1, m1, v2, m2 } = epochProbes(pool);
    const reports: Report[] = [
      {
        round: 1,
        winner: 0,
        kills: [kill(0, v1), kill(1, v1), { killer: 1, facts: 0, selfOut: true }, kill(0, v1 | m1)],
      },
      { round: 2, winner: 1, kills: [kill(0, m1), kill(1, m1), kill(0, m2)] },
      { round: 3, winner: 2, kills: [kill(0, v2), kill(1, v2)] },
      { round: 4, winner: 0, kills: [kill(0, v2 | m1), kill(1, v1 | m2)] },
      { round: 5, winner: 1, kills: [kill(0, m2), kill(1, m2), kill(0, m1), kill(1, v2)] },
      { round: 6, winner: 0, kills: [kill(0, m2), kill(1, 0), { killer: 0, facts: 0, selfOut: true }] },
    ];
    await expect(c.prepareScore(id)).to.be.revertedWithCustomError(c, "NotReady");
    for (const report of reports) {
      await lockBoth(report.round, picks);
      await signedReport(report);
    }
    await hint(1, 0, 0b1001);
    await hint(1, 1, 0b0010);
    await hint(3, 0, 0); // Encrypted miss, not an absent hint.
    await hint(4, 0, 0b0001);
    await hint(4, 1, 0);
    await hint(5, 1, 0b1000);
    await hint(6, 1, null); // No fact-bearing kill by B.
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(c.finalize(id)).to.be.revertedWithCustomError(c, "NotReady");
    await (await c.prepareScore(id)).wait();
    const result = await finish([hand(pool, picks, draws, 0), hand(pool, picks, draws, 1)], reports, Mode.PvP);
    // A earned two Mission hits per epoch. B earned one per epoch. Only A reaches the cap.
    expect(result.seats.map((s) => [s.hitsOn, s.missionKills, s.missionPts])).to.deep.equal([
      [2, 4, 6],
      [3, 2, 4],
    ]);
  });

  it("changes the winner with one hidden Mission and identical public fight reports", async () => {
    await join();
    const { pool, draws } = await deal();
    await publishPools();
    // Choose a fact in exactly one of two offered Missions. Keep both Vulnerabilities
    // and the final twist neutral for these reports, regardless of the on-chain shuffle.
    const fact = pool.mission2.some((card) => missionMaskOf(card) & 32) ? 32 : 64;
    const hit = pool.mission2.findIndex((card) => (missionMaskOf(card) & fact) !== 0);
    const miss = pool.mission2.findIndex((card) => !(missionMaskOf(card) & fact));
    const v = pool.vuln2.findIndex((card) => !(vulnMaskOf(card) & fact));
    const twist = pool.intrigue.findIndex((card) =>
      [KIND.COMEBACK, KIND.INSURANCE, KIND.BOUNTY].some((kind) => kind === intrigueKindOf(card)),
    );
    expect(Math.min(hit, miss, v, twist)).to.be.gte(0);
    const picksB: Picks = [0, 0, v, hit, twist];
    const reports: Report[] = [
      { round: 1, winner: 0, kills: [kill(0, 0), kill(0, 0)] },
      { round: 2, winner: 1, kills: [kill(1, 0), kill(1, 0)] },
      { round: 3, winner: 0, kills: [kill(0, 0), kill(0, 0)] },
      { round: 4, winner: 1, kills: [kill(1, 0), kill(1, 0)] },
      { round: 5, winner: 0, kills: [kill(0, fact), kill(0, fact)] },
      { round: 6, winner: 1, kills: [kill(1, fact), kill(1, 0)] },
    ];
    for (const report of reports.slice(0, 4)) {
      await lockBoth(report.round, picksB);
      await signedReport(report);
    }
    // Snapshot BEFORE the R5 draft. Both branches use the same deal and the same signed facts.
    const snapshot = await network.provider.send("evm_snapshot");
    const play = async (mission: number) => {
      const picksA: Picks = [0, 0, v, mission, twist];
      for (const report of reports.slice(4)) {
        await lockBoth(report.round, picksA, picksB);
        await signedReport(report);
      }
      await (await c.prepareScore(id)).wait();
      return finish([hand(pool, picksA, draws, 0), hand(pool, picksB, draws, 1)], reports, Mode.PvP);
    };
    const first = await play(miss);
    expect(first.seats.map((s) => s.total)).to.deep.equal([12, 14]);
    expect(first.outcome).to.equal(2);
    expect(await network.provider.send("evm_revert", [snapshot])).to.equal(true);
    const second = await play(hit);
    expect(second.seats.map((s) => s.total)).to.deep.equal([16, 14]);
    expect(second.outcome).to.equal(1);
  });

  for (const { name, winners, outcome } of [
    { name: "keeps an all-draw match tied", winners: [2, 2, 2, 2, 2, 2], outcome: 0 },
    { name: "uses the R6 winner when totals and round wins tie", winners: [0, 1, 2, 2, 0, 1], outcome: 2 },
  ] as const) {
    it(`PvP: ${name}`, async () => {
      await join();
      const { pool, draws } = await deal();
      await publishPools();
      // Distinct picks, no kills and the same non-random Intrigue keep the two rows equal.
      const i = pool.intrigue.findIndex((card) => intrigueKindOf(card) !== KIND.JACKPOT);
      const first: Picks = [0, 1, 2, 3, i];
      const second: Picks = [2, 3, 0, 1, i];
      const reports: Report[] = winners.map((winner, index) => ({ round: index + 1, winner, kills: [] }));
      for (const report of reports) {
        await lockBoth(report.round, first, second);
        await signedReport(report);
      }
      await (await c.prepareScore(id)).wait();
      const result = await finish([hand(pool, first, draws, 0), hand(pool, second, draws, 1)], reports, Mode.PvP);
      expect(result.seats[0].total).to.equal(result.seats[1].total);
      expect(result.outcome).to.equal(outcome);
    });
  }

  it("rejects malformed records without advancing the fight and lets the human abort practice", async () => {
    await (await a.createBotMatch(...(await pads(alice, padsA)))).wait();
    await (await a.draft(id, 1, maskPick(2, padsA[0]))).wait();
    // Reserved fact; self-out carrying facts.
    for (const word of [1 << 13, 0x4000 | 1]) {
      await expect(a.report(id, 1, 0, [word], "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
    }
    expect((await c.getMatch(id)).reportsDone).to.equal(0);
    await expect(a.abort(id)).to.emit(c, "MatchAborted").withArgs(id);
    expect((await c.getMatch(id)).phase).to.equal(Phase.Aborted);
    await expect(a.report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadPhase");
  });

  it("expires a waiting invitation without dealing or starting the match", async () => {
    await invite();
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "DeadlineNotPassed");
    await network.provider.send("evm_increaseTime", [Number(await c.JOIN_WINDOW()) + 1]);
    await network.provider.send("evm_mine");
    await expect(c.abort(id)).to.emit(c, "MatchAborted").withArgs(id);
    expect((await c.getMatch(id)).phase).to.equal(Phase.Aborted);
    await expect(b.joinPvP(id, ...(await pads(bob, padsB)))).to.be.revertedWithCustomError(c, "BadPhase");
  });

  it("resolves a missing pick after the lock window, then aborts instead of accepting a late signed report", async () => {
    await join();
    await (await a.lockPick(id, 1, maskPick(1, padsA[0]))).wait();
    await expect(c.forceLock(id, 1)).to.be.revertedWithCustomError(c, "DeadlineNotPassed");
    await network.provider.send("evm_increaseTime", [Number(await c.LOCK_WINDOW()) + 1]);
    await network.provider.send("evm_mine");
    await expect(c.forceLock(id, 1)).to.emit(c, "DraftResolved").withArgs(id, 1);
    const { words, sa, sb } = await signatures({ round: 1, winner: 2, kills: [] });
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "DeadlineNotPassed");
    await network.provider.send("evm_increaseTime", [Number(await c.REPORT_WINDOW()) + 1]);
    await network.provider.send("evm_mine");
    await expect(c.report(id, 1, 2, words, sa, sb)).to.be.revertedWithCustomError(c, "DeadlinePassed");
    await expect(c.abort(id)).to.emit(c, "MatchAborted").withArgs(id);
    const closed = await c.getMatch(id);
    expect(closed.phase).to.equal(Phase.Aborted);
    expect(closed.reportsDone).to.equal(0);
    await expect(c.finalize(id)).to.be.revertedWithCustomError(c, "BadPhase");
  });
});
