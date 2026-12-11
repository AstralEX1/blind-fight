import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm, network } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import fs from "fs";
import path from "path";
import { BlindFight, BlindFight__factory } from "../types";
import {
  banResult,
  cardAt,
  encodeKill,
  Kill,
  killsHash,
  maskPick,
  publicDeals,
  reportTypes,
  scoreModel,
  SeatCards,
  secretPools,
  CARDS,
  killerHint,
  shuffle,
  unmask,
  NONE,
  botPublicStyle,
  lastKillerOf,
  botVulnBan,
  MAX_KILLS,
} from "../client/blindfight";

const N_CURSE = Number(process.env.N_CURSE ?? 8);
const ser = (o: unknown) => JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v));
const gasLog: Record<string, { gas: string; hcu: unknown }[]> = {};

async function expectRejected(p: Promise<unknown>) {
  let threw = false;
  try {
    await p;
  } catch {
    threw = true;
  }
  expect(threw, "expected the promise to reject").to.eq(true);
}

// Deterministic PRNG for test data.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Random kill records over the defined kill facts; about 10% self-outs (facts 0). */
function randomKills(r: () => number, n: number, allowSelf = true): Kill[] {
  const out: Kill[] = [];
  const bits = Object.values(CARDS.factBits);
  for (let i = 0; i < n; i++) {
    const killer = (r() < 0.5 ? 0 : 1) as 0 | 1;
    let facts = 0;
    for (const b of bits) if (r() < 0.25) facts |= 1 << b;
    if (allowSelf && r() < 0.1) {
      out.push({ facts: 0, killer, selfOut: true }); // self-out: counts for nothing
      continue;
    }
    if (facts === 0 && !allowSelf) facts = 1 << bits[0];
    out.push({ facts, killer }); // facts may be 0: a credited plain kill (S6)
  }
  return out;
}

const coinOf = (pdw: number, seat: number) => ((pdw >>> (16 + seat)) & 1) as 0 | 1;

describe("BlindFight (mock)", function () {
  let deployer: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let c: BlindFight;
  let addr: string;

  before(async function () {
    [deployer, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const f = (await ethers.getContractFactory("BlindFight")) as BlindFight__factory;
    c = (await f.deploy()) as BlindFight;
    addr = await c.getAddress();
    await fhevm.assertCoprocessorInitialized(c, "BlindFight");
  });

  after(function () {
    if (Object.keys(gasLog).length) {
      fs.writeFileSync(path.join(__dirname, "..", "docs", "gas-hcu-mock.json"), ser(gasLog) + "\n");
    }
  });

  async function send(label: string, p: Promise<{ wait: () => Promise<unknown> }>) {
    const tx = await p;
    const rc = (await tx.wait()) as Awaited<ReturnType<typeof ethers.provider.getTransactionReceipt>>;
    const hcu = fhevm.computeTransactionHCU(rc!);
    (gasLog[label] ??= []).push({ gas: rc!.gasUsed.toString(), hcu });
    return rc!;
  }

  async function pads(who: HardhatEthersSigner, values: [number, number, number]) {
    const input = fhevm.createEncryptedInput(addr, who.address);
    for (const v of values) input.add8(v);
    const enc = await input.encrypt();
    return { handles: enc.handles.slice(0, 3) as unknown as [string, string, string], proof: enc.inputProof };
  }

  const dbg8 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, h));
  const dbg16 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint16, h));
  const dbg32 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint32, h));
  const user8 = async (h: string, who: HardhatEthersSigner) =>
    Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, who));

  async function newBotMatch(who = alice, p: [number, number, number] = [17, 200, 99]) {
    const e = await pads(who, p);
    await send("createBotMatch", c.connect(who).createBotMatch(e.handles, e.proof));
    const id = await c.matchCount();
    return { id, pads: p };
  }

  // ------------------------------------------------------------------ pure agreement

  it("TS shuffle and deal helpers agree with the contract", async function () {
    for (const seed of [0, 1, 0xdeadbeef, 0xffffffff, 123456789]) {
      const onChain16 = (await c.shuffle(seed, 1, 16)).map(Number);
      expect(onChain16).to.deep.eq(shuffle(seed, 1, 16));
      const onChain8 = (await c.shuffle(seed, 2, 8)).map(Number).slice(0, 8);
      expect(onChain8).to.deep.eq(shuffle(seed, 2, 8));
    }
    // Affine secret deal: 8 distinct cards for every key, per-position uniform.
    for (let key = 0; key < 256; key++) {
      const seed = key << 8; // category 1 key
      const all = Array.from({ length: 8 }, (_, i) => cardAt(seed, 1, i));
      expect(new Set(all).size).to.eq(8);
    }
    for (let i = 0; i < 8; i++) {
      const counts = new Array(8).fill(0);
      for (let key = 0; key < 256; key++) counts[cardAt(key, 0, i)]++;
      expect(counts.every((n) => n === 32)).to.eq(true);
    }
    // Pad trick and ban circuit, exhaustive.
    for (let pad = 0; pad < 256; pad++) for (let s = 0; s < 4; s++) expect(unmask(pad, maskPick(s, pad))).to.eq(s);
    for (let ban = 0; ban < 3; ban++) {
      const got = [banResult(ban, 0), banResult(ban, 1)].sort();
      expect(got).to.deep.eq([0, 1, 2].filter((x) => x !== ban));
    }
  });

  // ------------------------------------------------------------------ full bot match

  it("plays a full bot match end to end and matches the plaintext score model", async function () {
    const r = rng(42);
    const { id, pads: p } = await newBotMatch();
    const m0 = await c.getMatch(id);
    expect(m0.phase).to.eq(2n);
    const secretSeed = await user8Like32(m0.secretSeed, alice);
    const privateDraws = await dbg32(m0.privateDraws);


    const allKills: { round: number; kills: Kill[] }[] = [];
    const wins: [number, number] = [0, 0];
    let lastKiller: 0 | 1 | 2 = 2;
    let round6Winner: 0 | 1 | 2 = 2;
    for (let round = 1; round <= 6; round++) {
      // Round 1: ban slot 1. Round 2: Mission slot 2.
      if (round === 1) await send("draft r1", c.connect(alice).draft(id, 1, maskPick(1, p[0])));
      if (round === 2) await send("draft r2", c.connect(alice).draft(id, 2, maskPick(2, p[1])));
      if (round === 6) {
        await send("draft r6", c.connect(alice).draft(id, 6, maskPick(0, p[2])));
        await send("prepareScore", c.prepareScore(id));
      }
      if (round === 4) await send("lockCurseBan", c.connect(alice).lockCurseBan(id, 2)); // round-4 screen (D-A1-1)
      const kills = randomKills(r, MAX_KILLS);
      const winner = round % 3 === 0 ? 2 : round % 2;
      if (winner < 2) wins[winner]++;
      if (round === 6) round6Winner = winner as 0 | 1 | 2;
      for (const k of kills) if (!k.selfOut) lastKiller = k.killer;
      allKills.push({ round, kills });
      await send(`report r${round} (8 kills)`, c.connect(alice).report(id, round, winner, kills.map(encodeKill), "0x", "0x"));
    }
    await send("finalize", c.finalize(id));

    // Expected secrets from the plaintext model of the draws.
    const seats = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
    const pools = secretPools(secretSeed);
    const humanVuln = cardAt(secretSeed, 0, banResult(1, privateDraws & 1));
    const botVuln = cardAt(secretSeed, 0, banResult(botVulnBan(privateDraws), (privateDraws >>> 1) & 1));
    expect(await user8(seats[0].vulnCard, alice)).to.eq(humanVuln);
    expect(await dbg8(seats[1].vulnCard)).to.eq(botVuln);
    expect(pools.vulnerability).to.include(humanVuln);

    const botMissionSlot = (privateDraws >>> 8) & 3;
    const sameM = botMissionSlot === 2;
    const humanMission = sameM ? cardAt(secretSeed, 1, 4 + ((privateDraws >>> 2) & 3)) : pools.mission[2];
    const botMission = sameM ? cardAt(secretSeed, 1, 4 + ((privateDraws >>> 4) & 3)) : pools.mission[botMissionSlot];
    expect(await user8(seats[0].missionCard, alice)).to.eq(humanMission);
    expect(await dbg8(seats[1].missionCard)).to.eq(botMission);
    const m1 = await c.getMatch(id);
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, m1.burnedMission)).to.eq(BigInt(sameM ? pools.mission[2] : NONE));

    const botIntrigueSlot = (privateDraws >>> 10) & 3;
    const sameI = botIntrigueSlot === 0;
    const humanIntrigue = sameI ? NONE : pools.intrigue[0];
    const botIntrigue = sameI ? NONE : pools.intrigue[botIntrigueSlot];
    expect(await user8(seats[0].intrigueCard, alice)).to.eq(humanIntrigue);

    // Bot style is public: the Mission style, flipped by contract-only bits 18-19 (S4).
    const style = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, m1.botStyle));
    expect(style).to.eq(botPublicStyle(botMission, privateDraws));

    // Curse: human ban 2, coin from privateDraws bit 12.
    const curseSlot = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, seats[0].curseSlot));
    expect(curseSlot).to.eq(banResult(2, (privateDraws >>> 12) & 1));

    const model = scoreModel(
      [
        { vuln: humanVuln, mission: humanMission, intrigue: humanIntrigue, jackpotCoin: coinOf(privateDraws, 0) },
        { vuln: botVuln, mission: botMission, intrigue: botIntrigue, jackpotCoin: coinOf(privateDraws, 1) },
      ],
      { wins, lastKiller, round6Winner, reports: allKills },
    );
    const m2 = await c.getMatch(id);
    expect(m2.phase).to.eq(3n);
    const pd = await fhevm.publicDecrypt([m2.outcomeHandle]);
    const outcome = Number(pd.clearValues[m2.outcomeHandle as `0x${string}`]);
    expect(outcome).to.eq(model.outcome);

    // S11: no breakdown before Settled.
    await expect(c.discloseBreakdown(id)).to.be.revertedWithCustomError(c, "BadPhase");

    // Settlement needs the public deals published first.
    await expect(c.settle(id, outcome, pd.decryptionProof)).to.be.revertedWithCustomError(c, "NotReady");
    const ps = await fhevm.publicDecrypt([m2.publicSeed]);
    const seed = Number(ps.clearValues[m2.publicSeed as `0x${string}`]);
    await expect(c.connect(carol).publishPublicDeals(id, (seed + 1) >>> 0, ps.decryptionProof)).to.be.reverted;
    await send("publishPublicDeals", c.connect(carol).publishPublicDeals(id, seed, ps.decryptionProof));
    await expect(c.publishPublicDeals(id, seed, ps.decryptionProof)).to.be.revertedWithCustomError(c, "AlreadyDone");
    const deals = publicDeals(seed);
    expect((await c.upgradePool(id, 3)).map(Number)).to.deep.eq(deals.upgrade3);
    expect((await c.upgradePool(id, 5)).map(Number)).to.deep.eq(deals.upgrade5);
    expect((await c.cursePool(id)).map(Number)).to.deep.eq(deals.curse);

    // Wrong clear value or a proof for another handle fails; the correct one settles once.
    await expect(c.settle(id, (outcome + 1) % 3, pd.decryptionProof)).to.be.reverted;
    await expect(c.settle(id, outcome, ps.decryptionProof)).to.be.reverted;
    await expect(c.connect(carol).settle(id, outcome, pd.decryptionProof)).to.emit(c, "MatchSettled");
    await expect(c.settle(id, outcome, pd.decryptionProof)).to.be.revertedWithCustomError(c, "BadPhase");
    expect((await c.getMatch(id)).outcome).to.eq(BigInt(outcome));

    // Breakdown after Settled: the human user-decrypts both rows; only the bot cards become public (S11).
    await send("discloseBreakdown", c.discloseBreakdown(id));
    const s0 = await c.getSeat(id, 0);
    const s1 = await c.getSeat(id, 1);
    const u16 = async (h: string) => Number(await fhevm.userDecryptEuint(FhevmType.euint16, h, addr, alice));
    expect(await u16(s0.total)).to.eq(model.seats[0].total);
    expect(await u16(s0.vulnPts)).to.eq(model.seats[0].vulnPts);
    expect(await u16(s0.missionPts)).to.eq(model.seats[0].missionPts);
    expect(await u16(s0.bonus)).to.eq(model.seats[0].bonus);
    expect(await user8(s0.paidHitsOn, alice)).to.eq(model.seats[0].paidHitsOn);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint16, s1.total, addr, bob));
    expect(await u16(s1.total)).to.eq(model.seats[1].total);
    expect(await u16(s1.missionPts)).to.eq(model.seats[1].missionPts);
    await expectRejected(fhevm.publicDecrypt([s1.missionPts]));
    expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint8, s1.vulnCard))).to.eq(botVuln);
    console.log(`      outcome ${outcome}, totals ${model.seats[0].total}/${model.seats[1].total}`);
  });

  // secretSeed is a euint32 granted to the human seat.
  async function user8Like32(h: string, who: HardhatEthersSigner) {
    return Number(await fhevm.userDecryptEuint(FhevmType.euint32, h, addr, who));
  }

  it("scores match the model over many random matches (collisions included)", async function () {
    let collisions = 0;
    for (let trial = 0; trial < 6; trial++) {
      const r = rng(1000 + trial);
      const padVals: [number, number, number] = [Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)];
      const { id } = await newBotMatch(alice, padVals);
      const m = await c.getMatch(id);
      const secretSeed = await user8Like32(m.secretSeed, alice);
      const pdw = await dbg32(m.privateDraws);
      // Every other trial copies the bot pick to force a collision.
      const force = trial % 2 === 0;
      const ban = force ? botVulnBan(pdw) : Math.floor(r() * 3);
      const mSlot = force ? (pdw >>> 8) & 3 : Math.floor(r() * 4);
      const iSlot = force ? (pdw >>> 10) & 3 : Math.floor(r() * 4);
      const reports: { round: number; kills: Kill[] }[] = [];
      const wins: [number, number] = [0, 0];
      let last: 0 | 1 | 2 = 2;
      let r6: 0 | 1 | 2 = 2;
      for (let round = 1; round <= 6; round++) {
        if (round === 1) await (await c.connect(alice).draft(id, 1, maskPick(ban, padVals[0]))).wait();
        if (round === 2) await (await c.connect(alice).draft(id, 2, maskPick(mSlot, padVals[1]))).wait();
        if (round === 6) {
          await (await c.connect(alice).draft(id, 6, maskPick(iSlot, padVals[2]))).wait();
          await (await c.prepareScore(id)).wait();
        }
        const kills = randomKills(r, 1 + Math.floor(r() * MAX_KILLS));
        const winner = Math.floor(r() * 3);
        if (winner < 2) wins[winner]++;
        if (round === 6) r6 = winner as 0 | 1 | 2;
        for (const k of kills) if (!k.selfOut) last = k.killer;
        reports.push({ round, kills });
        await (await c.connect(alice).report(id, round, winner, kills.map(encodeKill), "0x", "0x")).wait();
      }
      await (await c.finalize(id)).wait();
      const s = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
      const cards = await Promise.all(
        [0, 1].flatMap((i) => [dbg8(s[i].vulnCard), dbg8(s[i].missionCard), dbg8(s[i].intrigueCard)]),
      );
      const mEnd = await c.getMatch(id);
      expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint8, mEnd.botStyle)), "public bot style").to.eq(botPublicStyle(cards[4], pdw));
      const burned = await fhevm.publicDecryptEuint(FhevmType.euint8, (await c.getMatch(id)).burnedMission);
      if (Number(burned) !== NONE) {
        collisions++;
        // Replacement is a reserve card: never the burned card, never in the shared pool.
        const pool = secretPools(secretSeed).mission;
        expect(pool).to.not.include(cards[1]);
        expect(pool).to.not.include(cards[4]);
      }
      const sec = (i: number): SeatCards => ({
        vuln: cards[3 * i],
        mission: cards[3 * i + 1],
        intrigue: cards[3 * i + 2],
        jackpotCoin: coinOf(pdw, i),
      });
      const model = scoreModel([sec(0), sec(1)], { wins, lastKiller: last, round6Winner: r6, reports });
      const out = await fhevm.publicDecryptEuint(FhevmType.euint8, (await c.getMatch(id)).outcomeHandle);
      expect(Number(out)).to.eq(model.outcome);
      for (const i of [0, 1]) {
        expect(await dbg16(s[i].total), `total ${i}`).to.eq(model.seats[i].total);
        expect(await dbg16(s[i].bonus), `bonus ${i}`).to.eq(model.seats[i].bonus);
        expect(await dbg8(s[i].paidHitsOn)).to.eq(model.seats[i].paidHitsOn);
      }
    }
    expect(collisions).to.be.greaterThan(0);
  });

  // ------------------------------------------------------------------ ACL and confidentiality

  it("keeps bot secrets and contract-only draws away from every account", async function () {
    const { id, pads: p } = await newBotMatch();
    await (await c.connect(alice).draft(id, 1, maskPick(0, p[0]))).wait();
    await (await c.connect(alice).report(id, 1, 0, [], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 2, maskPick(0, p[1]))).wait();
    const m = await c.getMatch(id);
    const bot = await c.getSeat(id, 1);
    const human = await c.getSeat(id, 0);
    for (const who of [alice, bob, deployer]) {
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, bot.vulnCard, addr, who));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, bot.missionCard, addr, who));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint32, m.privateDraws, addr, who));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint32, human.vulnProps, addr, who));
    }
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, human.vulnCard, addr, bob));
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint32, m.secretSeed, addr, bob));
    await expectRejected(fhevm.publicDecrypt([bot.vulnCard]));
    await expectRejected(fhevm.publicDecrypt([m.privateDraws]));
    await expectRejected(fhevm.publicDecrypt([m.secretSeed]));
    // Granted handles are never the bot's or another seat's values.
    const granted = [human.vulnCard, human.missionCard, m.secretSeed, ...human.pad];
    for (const h of [bot.vulnCard, bot.missionCard, bot.vulnProps, bot.missionProps, m.privateDraws]) {
      expect(granted).to.not.include(h);
    }
  });

  it("gives the killer an encrypted hint only for its own kills", async function () {
    const { id, pads: p } = await newBotMatch();
    await (await c.connect(alice).draft(id, 1, maskPick(0, p[0]))).wait();
    const bot = await c.getSeat(id, 1);
    const botVuln = await dbg8(bot.vulnCard);
    const botVulnMask = CARDS.vulnMask[botVuln];
    const hitBit = botVulnMask & -botVulnMask;
    const missBit = CARDS.factMask & ~botVulnMask;
    const kills: Kill[] = [
      { facts: hitBit, killer: 0 },
      { facts: 1, killer: 1 },
      { facts: 0, killer: 0, selfOut: true }, // self-out: ignored
      { facts: hitBit | (missBit & -missBit), killer: 0 },
    ]; // at most MAX_KILLS = 4 records (S5)
    await (await c.connect(alice).report(id, 1, 0, kills.map(encodeKill), "0x", "0x")).wait();
    const h = await c.hintOf(id, 1, 0);
    expect(await user8(h, alice)).to.eq(0b1001);
    expect(killerHint(0, botVuln, kills)).to.eq(0b1001);
    expect(await dbg8((await c.getSeat(id, 1)).hitsOn)).to.eq(2);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h, addr, bob));
    expect(await c.hintOf(id, 1, 1)).to.eq(ethers.ZeroHash);
  });

  // ------------------------------------------------------------------ guards

  it("enforces phase, round order, seat binding and pad single use", async function () {
    const { id, pads: p } = await newBotMatch();
    await expect(c.connect(alice).report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "NotReady");
    await expect(c.connect(bob).draft(id, 1, 0)).to.be.revertedWithCustomError(c, "NotSeat");
    await expect(c.connect(alice).draft(id, 2, 0)).to.be.revertedWithCustomError(c, "BadRound");
    await expect(c.connect(alice).draft(id, 3, 0)).to.be.revertedWithCustomError(c, "BadRound");
    await (await c.connect(alice).draft(id, 1, maskPick(0, p[0]))).wait();
    await expect(c.connect(alice).draft(id, 1, 0)).to.be.revertedWithCustomError(c, "AlreadyDone");
    await expect(c.connect(alice).report(id, 2, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadRound");
    await expect(c.connect(alice).report(id, 1, 3, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
    await expect(c.connect(alice).report(id, 1, 0, new Array(MAX_KILLS + 1).fill(1), "0x", "0x")).to.be.revertedWithCustomError(
      c,
      "BadReport",
    );
    const undefinedBit = 1 << 13; // reserved bits 10-13 (docs/WIRE.md)
    expect(CARDS.factMask & undefinedBit).to.eq(0);
    await expect(c.connect(alice).report(id, 1, 0, [undefinedBit], "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
    await expect(c.connect(bob).report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "NotSeat");
    await (await c.connect(alice).report(id, 1, 0, [], "0x", "0x")).wait();
    await expect(c.connect(alice).report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadRound");
    await expect(c.finalize(id)).to.be.revertedWithCustomError(c, "NotReady");
    await expect(c.prepareScore(id)).to.be.revertedWithCustomError(c, "NotReady");
    await expect(c.settle(id, 0, "0x")).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(c.getMatch(99)).to.not.be.reverted;
    await expect(c.connect(alice).draft(99, 1, 0)).to.be.revertedWithCustomError(c, "UnknownMatch");

    // Same pad handles + proof cannot open a second match.
    const e = await pads(alice, [1, 2, 3]);
    await (await c.connect(alice).createBotMatch(e.handles, e.proof)).wait();
    await expect(c.connect(alice).createBotMatch(e.handles, e.proof)).to.be.revertedWithCustomError(c, "PadReused");
    // A proof made for alice does not work for bob.
    const e2 = await pads(alice, [4, 5, 6]);
    await expectRejected(c.connect(bob).createBotMatch(e2.handles, e2.proof));

    // Curse ban: only on the round-4 screen (after report 3, before report 4), one per seat, value range.
    await expect(c.connect(alice).lockCurseBan(id, 0)).to.be.revertedWithCustomError(c, "BadRound");
    await (await c.connect(alice).draft(id, 2, maskPick(0, p[1]))).wait();
    await (await c.connect(alice).report(id, 2, 1, [], "0x", "0x")).wait();
    await (await c.connect(alice).report(id, 3, 0, [], "0x", "0x")).wait();
    await expect(c.connect(alice).lockCurseBan(id, 3)).to.be.revertedWithCustomError(c, "BadValue");
    await (await c.connect(alice).lockCurseBan(id, 0)).wait();
    await expect(c.connect(alice).lockCurseBan(id, 0)).to.be.revertedWithCustomError(c, "AlreadyDone");
    const bot = await c.getSeat(id, 1);
    expect(bot.curseLocked).to.eq(true);
    expect(bot.curseBan).to.eq(255n); // bot ban stays hidden
    const botCurse = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, bot.curseSlot));
    expect(botCurse).to.be.within(0, 2);
  });

  // ------------------------------------------------------------------ PvP

  async function signReport(who: HardhatEthersSigner, id: bigint, round: number, winner: number, words: number[]) {
    const { chainId } = await ethers.provider.getNetwork();
    return who.signTypedData(
      { name: "BlindFight", version: "1", chainId, verifyingContract: addr },
      { FightReport: [...reportTypes.FightReport] },
      { matchId: id, round, winner, killsHash: killsHash(words) },
    );
  }

  async function newPvP() {
    const pa: [number, number, number] = [3, 140, 77];
    const pb: [number, number, number] = [250, 9, 31];
    const ea = await pads(alice, pa);
    await send("createPvP", c.connect(alice).createPvP(bob.address, ea.handles, ea.proof));
    const id = await c.matchCount();
    await expect(c.connect(carol).joinPvP(id, ea.handles, ea.proof)).to.be.revertedWithCustomError(c, "NotSeat");
    const eb = await pads(bob, pb);
    await send("joinPvP", c.connect(bob).joinPvP(id, eb.handles, eb.proof));
    return { id, pa, pb };
  }

  it("PvP: locks, collision burn, signed reports, replay and wrong-signer rejection", async function () {
    const { id, pa, pb } = await newPvP();
    const m = await c.getMatch(id);
    const seedA = await user8Like32(m.secretSeed, alice);
    expect(await user8Like32(m.secretSeed, bob)).to.eq(seedA);

    await (await c.connect(alice).lockPick(id, 1, maskPick(1, pa[0]))).wait();
    await expect(c.connect(alice).lockPick(id, 1, 0)).to.be.revertedWithCustomError(c, "AlreadyDone");
    await expect(c.connect(carol).lockPick(id, 1, 0)).to.be.revertedWithCustomError(c, "NotSeat");
    await send("lockPick r1 (resolves)", c.connect(bob).lockPick(id, 1, maskPick(1, pb[0])));

    const words = [encodeKill({ facts: 0b00010001, killer: 0 })];
    const sa = await signReport(alice, id, 1, 0, words);
    const sb = await signReport(bob, id, 1, 0, words);
    await expect(c.connect(carol).report(id, 1, 0, words, sb, sa)).to.be.revertedWithCustomError(c, "BadSignature");
    await expect(c.connect(carol).report(id, 1, 1, words, sa, sb)).to.be.revertedWithCustomError(c, "BadSignature");
    const sc = await signReport(carol, id, 1, 0, words);
    await expect(c.connect(carol).report(id, 1, 0, words, sa, sc)).to.be.revertedWithCustomError(c, "BadSignature");
    await send("report PvP r1 (1 kill)", c.connect(carol).report(id, 1, 0, words, sa, sb));
    await expect(c.connect(carol).report(id, 1, 0, words, sa, sb)).to.be.revertedWithCustomError(c, "BadRound");

    // Round 2: both pick the same Mission -> public burn, both get distinct-from-pool reserve cards.
    await (await c.connect(alice).lockPick(id, 2, maskPick(3, pa[1]))).wait();
    await (await c.connect(bob).lockPick(id, 2, maskPick(3, pb[1]))).wait();
    const pool = secretPools(seedA).mission;
    const m2 = await c.getMatch(id);
    expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint8, m2.burnedMission))).to.eq(pool[3]);
    const a = await user8((await c.getSeat(id, 0)).missionCard, alice);
    const b = await user8((await c.getSeat(id, 1)).missionCard, bob);
    expect(pool).to.not.include(a);
    expect(pool).to.not.include(b);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, (await c.getSeat(id, 1)).missionCard, addr, alice));

    // A signature for match id does not work on another match.
    const other = await newPvP();
    await (await c.connect(alice).lockPick(other.id, 1, maskPick(0, other.pa[0]))).wait();
    await (await c.connect(bob).lockPick(other.id, 1, maskPick(0, other.pb[0]))).wait();
    await expect(c.connect(carol).report(other.id, 1, 0, words, sa, sb)).to.be.revertedWithCustomError(c, "BadSignature");
    await expect(c.connect(alice).draft(id, 1, 0)).to.be.revertedWithCustomError(c, "BadMode");
  });

  it("PvP: forceLock draws a sealed pick after the window; abort only after the report window", async function () {
    const { id, pa } = await newPvP();
    await (await c.connect(alice).lockPick(id, 1, maskPick(2, pa[0]))).wait();
    await expect(c.forceLock(id, 1)).to.be.revertedWithCustomError(c, "DeadlineNotPassed");
    await network.provider.send("evm_increaseTime", [121]);
    await network.provider.send("evm_mine");
    await expect(c.connect(bob).lockPick(id, 1, 0)).to.be.revertedWithCustomError(c, "DeadlinePassed");
    await send("forceLock", c.connect(carol).forceLock(id, 1));
    expect((await c.getMatch(id)).drafted & 2n).to.eq(2n);
    expect(await user8((await c.getSeat(id, 1)).vulnCard, bob)).to.be.within(0, 7);

    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "DeadlineNotPassed");
    await network.provider.send("evm_increaseTime", [601]);
    await network.provider.send("evm_mine");
    // S5: a report signed by both seats is too late after the window; only abort is valid.
    const sa = await signReport(alice, id, 1, 0, []);
    const sb = await signReport(bob, id, 1, 0, []);
    await expect(c.connect(carol).report(id, 1, 0, [], sa, sb)).to.be.revertedWithCustomError(c, "DeadlinePassed");
    await expect(c.connect(carol).abort(id)).to.emit(c, "MatchAborted");
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(c.report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadPhase");

    // R2-6: after the report window a forced draft cannot revive a stalled match; only abort is valid.
    const { id: stalled } = await newPvP();
    await network.provider.send("evm_increaseTime", [601]);
    await network.provider.send("evm_mine");
    await expect(c.forceLock(stalled, 1)).to.be.revertedWithCustomError(c, "DeadlinePassed");
    await expect(c.connect(carol).abort(stalled)).to.emit(c, "MatchAborted");

    const { id: botId } = await newBotMatch(carol, [1, 1, 1]);
    await expect(c.abort(botId)).to.be.revertedWithCustomError(c, "NotSeat"); // bot: only seat A (S8)
  });
  it("no public handle equals a private seat handle; skipped Curse bans are auto-locked at fight 4", async function () {
    const counts = [0, 0, 0];
    for (let trial = 0; trial < N_CURSE; trial++) {
      const { id, pads: p } = await newBotMatch(alice, [trial, 2 * trial + 1, 3 * trial + 2]);
      const m0 = await c.getMatch(id);
      const pdw = await dbg32(m0.privateDraws);
      const iSlot = (pdw >>> 10) & 3; // force an Intrigue collision on even trials
      for (let round = 1; round <= 6; round++) {
        if (round === 1) await (await c.connect(alice).draft(id, 1, maskPick(1, p[0]))).wait();
        if (round === 2) await (await c.connect(alice).draft(id, 2, maskPick(0, p[1]))).wait();
        if (round === 6) await (await c.connect(alice).draft(id, 6, maskPick(trial % 2 ? (iSlot + 1) & 3 : iSlot, p[2]))).wait();
        await (await c.connect(alice).report(id, round, 0, [], "0x", "0x")).wait();
      }
      const m = await c.getMatch(id);
      const seats = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
      expect(seats[0].curseLocked && seats[1].curseLocked).to.eq(true);
      expect(seats[0].curseBan).to.eq(255n);
      const slot = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, seats[0].curseSlot));
      counts[slot]++;
      if (process.env.CURSE_DEBUG) console.log(`      coin ${(pdw >>> 12) & 1} slot ${slot}`);
      const pub = [m.publicSeed, m.burnedMission, m.burnedIntrigue, m.botStyle, seats[0].curseSlot, seats[1].curseSlot];
      const priv = seats.flatMap((st) => [st.vulnCard, st.missionCard, st.intrigueCard, st.vulnProps, st.missionProps, st.intrigueProps, st.hitsOn, st.missionKills]);
      priv.push(m.secretSeed, m.privateDraws);
      for (const h of pub) expect(priv).to.not.include(h);
    }
    expect(counts.reduce((a, b) => a + b)).to.eq(N_CURSE);
    console.log(`      auto Curse slots over ${N_CURSE} matches: ${counts}`);
  });

  it("PvP: abort is closed once all six fights are reported", async function () {
    const { id, pa, pb } = await newPvP();
    for (let round = 1; round <= 6; round++) {
      const d: number = round === 1 ? 0 : round === 2 ? 1 : round === 6 ? 2 : -1;
      if (d >= 0) {
        await (await c.connect(alice).lockPick(id, round, maskPick(0, pa[d as 0]))).wait();
        await (await c.connect(bob).lockPick(id, round, maskPick(1, pb[d as 0]))).wait();
      }
      const sa = await signReport(alice, id, round, 2, []);
      const sb = await signReport(bob, id, round, 2, []);
      await (await c.connect(carol).report(id, round, 2, [], sa, sb)).wait();
    }
    await network.provider.send("evm_increaseTime", [601]);
    await network.provider.send("evm_mine");
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "BadPhase");
    await (await c.prepareScore(id)).wait();
    await (await c.finalize(id)).wait();
    const h = (await c.getMatch(id)).outcomeHandle;
    const pd = await fhevm.publicDecrypt([h]);
    const ps = await fhevm.publicDecrypt([(await c.getMatch(id)).publicSeed]);
    const seed = Number(ps.clearValues[(await c.getMatch(id)).publicSeed as `0x${string}`]);
    await (await c.publishPublicDeals(id, seed, ps.decryptionProof)).wait();
    await (await c.settle(id, Number(pd.clearValues[h as `0x${string}`]), pd.decryptionProof)).wait();
    await expect(c.connect(bob).disclose(id)).to.be.revertedWithCustomError(c, "NotReady");
    await (await c.discloseBreakdown(id)).wait();
    await (await c.connect(bob).disclose(id)).wait();
    const sB = await c.getSeat(id, 1);
    const sA = await c.getSeat(id, 0);
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, sB.vulnCard)).to.be.within(0n, 7n);
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, sB.hitsOn)).to.eq(0n);
    await expectRejected(fhevm.publicDecrypt([sB.total]));
    await expectRejected(fhevm.publicDecrypt([sB.bonus]));
    await expectRejected(fhevm.publicDecrypt([sA.vulnCard]));
    expect(await fhevm.userDecryptEuint(FhevmType.euint16, sB.total, addr, bob)).to.be.a("bigint"); // own total: granted
  });
  it("every Intrigue rule scores as the plaintext model (CARDS.md 5.2)", async function () {
    const seen = new Set<number>();
    for (let trial = 0; trial < 40 && seen.size < 8; trial++) {
      const r = rng(7000 + trial);
      const padVals: [number, number, number] = [Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)];
      const { id } = await newBotMatch(alice, padVals);
      const m = await c.getMatch(id);
      const seed = await user8Like32(m.secretSeed, alice);
      const pool = secretPools(seed).intrigue;
      const pdw = await dbg32(m.privateDraws);
      const botSlot = (pdw >>> 10) & 3;
      // Pick a not-yet-seen rule that the bot does not also pick (a burn tests nothing here).
      const slot = [0, 1, 2, 3].find((i) => i !== botSlot && !seen.has(CARDS.intrigueKind[pool[i]]));
      if (slot === undefined) continue;
      const kindWanted = CARDS.intrigueKind[pool[slot]];
      seen.add(kindWanted);
      const reports: { round: number; kills: Kill[] }[] = [];
      const wins: [number, number] = [0, 0];
      let last: 0 | 1 | 2 = 2;
      let r6: 0 | 1 | 2 = 2;
      for (let round = 1; round <= 6; round++) {
        if (round === 1) await (await c.connect(alice).draft(id, 1, maskPick(Math.floor(r() * 3), padVals[0]))).wait();
        if (round === 2) await (await c.connect(alice).draft(id, 2, maskPick(Math.floor(r() * 4), padVals[1]))).wait();
        if (round === 6) {
          await (await c.connect(alice).draft(id, 6, maskPick(slot, padVals[2]))).wait();
          await (await c.prepareScore(id)).wait();
        }
        const kills = randomKills(r, Math.floor(r() * 5), round !== 6 || trial % 2 === 0);
        const winner = Math.floor(r() * 3);
        if (winner < 2) wins[winner]++;
        if (round === 6) r6 = winner as 0 | 1 | 2;
        for (const k of kills) if (!k.selfOut) last = k.killer;
        reports.push({ round, kills });
        await (await c.connect(alice).report(id, round, winner, kills.map(encodeKill), "0x", "0x")).wait();
      }
      await (await c.finalize(id)).wait();
      const s = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
      const cards = await Promise.all([0, 1].flatMap((i) => [dbg8(s[i].vulnCard), dbg8(s[i].missionCard), dbg8(s[i].intrigueCard)]));
      expect(cards[2]).to.eq(pool[slot]);
      const sec = (i: number): SeatCards => ({ vuln: cards[3 * i], mission: cards[3 * i + 1], intrigue: cards[3 * i + 2], jackpotCoin: coinOf(pdw, i) });
      const model = scoreModel([sec(0), sec(1)], { wins, lastKiller: last, round6Winner: r6, reports });
      for (const i of [0, 1]) {
        expect(await dbg8(s[i].hitsOn), `hitsOn ${i}`).to.eq(model.seats[i].hitsOn);
        expect(await dbg8(s[i].missionKills), `missionKills ${i}`).to.eq(model.seats[i].missionKills);
        expect(await dbg16(s[i].vulnPts), `vulnPts ${i}`).to.eq(model.seats[i].vulnPts);
        expect(await dbg16(s[i].missionPts), `missionPts ${i}`).to.eq(model.seats[i].missionPts);
        expect(await dbg16(s[i].bonus), `bonus ${i} kind ${kindWanted}`).to.eq(model.seats[i].bonus);
        expect(await dbg16(s[i].total), `total ${i}`).to.eq(model.seats[i].total);
      }
      const out = await fhevm.publicDecryptEuint(FhevmType.euint8, (await c.getMatch(id)).outcomeHandle);
      expect(Number(out)).to.eq(model.outcome);
    }
    console.log(`      Intrigue rules covered: ${[...seen].sort()}`);
    expect(seen.size).to.eq(8);
  });
  it("S5: cards.json, generator, contract and client share one kill record cap", async function () {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "cards", "cards.json"), "utf8"));
    const cap = Number(/Max (\d+) kill records per round report/.exec(j.killFactEncoding)![1]);
    expect(cap).to.eq(4);
    expect(CARDS.maxKills).to.eq(cap);
    expect(MAX_KILLS).to.eq(cap);
    expect(Number(await c.MAX_KILLS())).to.eq(cap);
    const { id } = await newBotMatch(alice, [0, 0, 0]);
    await (await c.connect(alice).draft(id, 1, maskPick(0, 0))).wait();
    await (await c.connect(alice).report(id, 1, 0, new Array(cap).fill(1), "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 2, maskPick(0, 0))).wait();
    await expect(c.connect(alice).report(id, 2, 0, new Array(cap + 1).fill(1), "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
  });

  it("S6: a zero-fact kill is the last kill; a self-out after it does not move lastKiller", async function () {
    const { id, pads: p } = await newBotMatch();
    await (await c.connect(alice).draft(id, 1, maskPick(0, p[0]))).wait();
    // Credited plain gunshot by the bot (facts 0) after a fact kill by the human.
    const r1: Kill[] = [{ facts: 1, killer: 0 }, { facts: 0, killer: 1 }];
    await (await c.connect(alice).report(id, 1, 1, r1.map(encodeKill), "0x", "0x")).wait();
    expect((await c.getMatch(id)).lastKiller).to.eq(1n);
    expect(lastKillerOf([{ round: 1, kills: r1 }])).to.eq(1);
    await (await c.connect(alice).draft(id, 2, maskPick(0, p[1]))).wait();
    // A self-out (round point to the human) after it: lastKiller stays with the bot.
    const r2: Kill[] = [{ facts: 0, killer: 0, selfOut: true }];
    await (await c.connect(alice).report(id, 2, 0, r2.map(encodeKill), "0x", "0x")).wait();
    expect((await c.getMatch(id)).lastKiller).to.eq(1n);
    expect(lastKillerOf([{ round: 1, kills: r1 }, { round: 2, kills: r2 }])).to.eq(1);
    // A self-out with facts is malformed.
    await expect(c.connect(alice).report(id, 3, 0, [0x4000 | 1], "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
    expect(() => encodeKill({ facts: 1, killer: 0, selfOut: true })).to.throw();
  });

  it("S10: pads need a nonempty input proof and nonzero handles", async function () {
    const enc = await fhevm.createEncryptedInput(addr, alice.address).add8(1).add8(2).add8(3).encrypt();
    const [h0, h1, h2] = enc.handles;
    await expect(c.connect(alice).createBotMatch([h0, h1, h2], "0x")).to.be.revertedWithCustomError(c, "BadValue");
    await expect(c.connect(alice).createBotMatch([ethers.ZeroHash, h1, h2], enc.inputProof)).to.be.revertedWithCustomError(c, "BadValue");
    await (await c.connect(alice).createBotMatch([h0, h1, h2], enc.inputProof)).wait();
  });

  it("S5/S8: a late PvP report reverts (only abort is valid); bot seat A can abort an Active practice match", async function () {
    const { id } = await newBotMatch();
    await expect(c.connect(bob).abort(id)).to.be.revertedWithCustomError(c, "NotSeat");
    await expect(c.connect(alice).abort(id)).to.emit(c, "MatchAborted");
    await expect(c.connect(alice).abort(id)).to.be.revertedWithCustomError(c, "BadPhase");
  });
});
