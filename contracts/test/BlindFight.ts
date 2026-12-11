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
  SeatSecrets,
  secretPools,
  shuffle,
  unmask,
  NONE,
} from "../client/blindfight";
import { packTable, CardsJson } from "../scripts/gen-cards";

const CARDS = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "cards", "cards.json"), "utf8")) as CardsJson;
const TABLE = packTable(CARDS);
const W = TABLE.W;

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

/** Realistic kill facts: exactly one zone bit (0-3) + random feature bits (4-7). */
function randomKills(r: () => number, n: number, allowSelf = true): Kill[] {
  const out: Kill[] = [];
  for (let i = 0; i < n; i++) {
    const killer = (r() < 0.5 ? 0 : 1) as 0 | 1;
    let victim = (1 - killer) as 0 | 1;
    if (allowSelf && r() < 0.1) victim = killer;
    let facts = 1 << Math.floor(r() * 4);
    for (let b = 4; b < 8; b++) if (r() < 0.3) facts |= 1 << b;
    if (victim === killer) facts = 0;
    out.push({ facts, killer, victim });
  }
  return out;
}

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
    for (let round = 1; round <= 6; round++) {
      // Round 1: ban slot 1. Round 2: Mission slot 2.
      if (round === 1) await send("draft r1", c.connect(alice).draft(id, 1, maskPick(1, p[0])));
      if (round === 2) await send("draft r2", c.connect(alice).draft(id, 2, maskPick(2, p[1])));
      if (round === 6) {
        await send("draft r6", c.connect(alice).draft(id, 6, maskPick(0, p[2])));
        await send("prepareScore", c.prepareScore(id));
      }
      if (round === 3) await send("lockCurseBan", c.connect(alice).lockCurseBan(id, 2));
      const kills = randomKills(r, 8);
      const winner = round % 3 === 0 ? 2 : round % 2;
      if (winner < 2) wins[winner]++;
      for (const k of kills) if (k.killer !== k.victim) lastKiller = k.killer;
      allKills.push({ round, kills });
      await send(`report r${round} (8 kills)`, c.connect(alice).report(id, round, winner, kills.map(encodeKill), "0x", "0x"));
    }
    await send("finalize", c.finalize(id));

    // Expected secrets from the plaintext model of the draws.
    const seats = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
    const pools = secretPools(secretSeed);
    const humanVuln = cardAt(secretSeed, 0, banResult(1, privateDraws & 1));
    const botBanRaw = (privateDraws >>> 6) & 3;
    const botVuln = cardAt(secretSeed, 0, banResult(botBanRaw === 3 ? 0 : botBanRaw, (privateDraws >>> 1) & 1));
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

    // Bot style bit is public and equals the Mission style.
    const style = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, m1.botStyle));
    expect(style).to.eq(CARDS.mission[botMission].style);

    // Curse: human ban 2, coin from privateDraws bit 12.
    const curseSlot = Number(await fhevm.publicDecryptEuint(FhevmType.euint8, seats[0].curseSlot));
    expect(curseSlot).to.eq(banResult(2, (privateDraws >>> 12) & 1));

    const props = (v: number, mi: number, ii: number): SeatSecrets => ({
      vuln: TABLE.vuln[v],
      mission: TABLE.mission[mi],
      intrigue: ii === NONE ? 0 : TABLE.intrigue[ii],
    });
    const model = scoreModel(W, [props(humanVuln, humanMission, humanIntrigue), props(botVuln, botMission, botIntrigue)], {
      wins,
      lastKiller,
      reports: allKills,
    });
    const m2 = await c.getMatch(id);
    expect(m2.phase).to.eq(3n);
    const pd = await fhevm.publicDecrypt([m2.outcomeHandle]);
    const outcome = Number(pd.clearValues[m2.outcomeHandle as `0x${string}`]);
    expect(outcome).to.eq(model.outcome);

    // Breakdown: human user-decrypts own values; bot values become public.
    await send("discloseBreakdown", c.discloseBreakdown(id));
    const s0 = await c.getSeat(id, 0);
    const s1 = await c.getSeat(id, 1);
    const u16 = async (h: string) => Number(await fhevm.userDecryptEuint(FhevmType.euint16, h, addr, alice));
    expect(await u16(s0.pos)).to.eq(model.pos[0]);
    expect(await u16(s0.reward)).to.eq(model.seats[0].reward);
    expect(await u16(s0.bonus)).to.eq(model.seats[0].bonus);
    expect(await u16(s1.gainV)).to.eq(model.seats[1].gainFromOpp);
    expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint16, s1.pos))).to.eq(model.pos[1]);
    expect(Number(await fhevm.publicDecryptEuint(FhevmType.euint8, s1.vulnCard))).to.eq(botVuln);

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
    console.log(`      outcome ${outcome}, model net ${model.net}, pos ${model.pos}`);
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
      const ban = force ? ((pdw >>> 6) & 3) % 3 : Math.floor(r() * 3);
      const mSlot = force ? (pdw >>> 8) & 3 : Math.floor(r() * 4);
      const iSlot = force ? (pdw >>> 10) & 3 : Math.floor(r() * 4);
      const reports: { round: number; kills: Kill[] }[] = [];
      const wins: [number, number] = [0, 0];
      let last: 0 | 1 | 2 = 2;
      for (let round = 1; round <= 6; round++) {
        if (round === 1) await (await c.connect(alice).draft(id, 1, maskPick(ban, padVals[0]))).wait();
        if (round === 2) await (await c.connect(alice).draft(id, 2, maskPick(mSlot, padVals[1]))).wait();
        if (round === 6) {
          await (await c.connect(alice).draft(id, 6, maskPick(iSlot, padVals[2]))).wait();
          await (await c.prepareScore(id)).wait();
        }
        const kills = randomKills(r, 1 + Math.floor(r() * 8));
        const winner = Math.floor(r() * 3);
        if (winner < 2) wins[winner]++;
        for (const k of kills) if (k.killer !== k.victim) last = k.killer;
        reports.push({ round, kills });
        await (await c.connect(alice).report(id, round, winner, kills.map(encodeKill), "0x", "0x")).wait();
      }
      await (await c.finalize(id)).wait();
      const s = await Promise.all([c.getSeat(id, 0), c.getSeat(id, 1)]);
      const cards = await Promise.all(
        [0, 1].flatMap((i) => [dbg8(s[i].vulnCard), dbg8(s[i].missionCard), dbg8(s[i].intrigueCard)]),
      );
      const burned = await fhevm.publicDecryptEuint(FhevmType.euint8, (await c.getMatch(id)).burnedMission);
      if (Number(burned) !== NONE) {
        collisions++;
        // Replacement is a reserve card: never the burned card, never in the shared pool.
        const pool = secretPools(secretSeed).mission;
        expect(pool).to.not.include(cards[1]);
        expect(pool).to.not.include(cards[4]);
      }
      const sec = (i: number): SeatSecrets => ({
        vuln: TABLE.vuln[cards[3 * i]],
        mission: TABLE.mission[cards[3 * i + 1]],
        intrigue: cards[3 * i + 2] === NONE ? 0 : TABLE.intrigue[cards[3 * i + 2]],
      });
      const model = scoreModel(W, [sec(0), sec(1)], { wins, lastKiller: last, reports });
      const out = await fhevm.publicDecryptEuint(FhevmType.euint8, (await c.getMatch(id)).outcomeHandle);
      expect(Number(out)).to.eq(model.outcome);
      expect(await dbg8(s[0].effHits)).to.eq(model.seats[0].effHits);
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
    const botVulnMask = TABLE.vuln[await dbg8(bot.vulnCard)] & 0xffff;
    const hitBit = botVulnMask & -botVulnMask;
    const missBit = 0xff & ~botVulnMask;
    const kills: Kill[] = [
      { facts: hitBit, killer: 0, victim: 1 },
      { facts: missBit & -missBit, killer: 0, victim: 1 },
      { facts: 1, killer: 1, victim: 0 },
      { facts: hitBit, killer: 0, victim: 0 },
    ];
    await (await c.connect(alice).report(id, 1, 0, kills.map(encodeKill), "0x", "0x")).wait();
    const h = await c.hintOf(id, 1, 0);
    expect(await user8(h, alice)).to.eq(0b0001);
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
    await expect(c.connect(alice).report(id, 1, 0, new Array(9).fill(0x10001), "0x", "0x")).to.be.revertedWithCustomError(
      c,
      "BadReport",
    );
    await expect(c.connect(alice).report(id, 1, 0, [1 << 18], "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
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

    // Curse ban: one per seat, value range, before fight 4.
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

    const words = [encodeKill({ facts: 0b00010001, killer: 0, victim: 1 })];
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
    await expect(c.connect(carol).abort(id)).to.emit(c, "MatchAborted");
    await expect(c.abort(id)).to.be.revertedWithCustomError(c, "BadPhase");
    await expect(c.report(id, 1, 0, [], "0x", "0x")).to.be.revertedWithCustomError(c, "BadPhase");

    const { id: botId } = await newBotMatch(carol, [1, 1, 1]);
    await expect(c.abort(botId)).to.be.revertedWithCustomError(c, "BadMode");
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
      const priv = seats.flatMap((st) => [st.vulnCard, st.missionCard, st.intrigueCard, st.vulnProps, st.missionProps, st.intrigueProps]);
      priv.push(m.secretSeed, m.privateDraws);
      for (const h of pub) expect(priv).to.not.include(h);
    }
    expect(counts.reduce((a, b) => a + b)).to.eq(N_CURSE);
    console.log(`      auto Curse slots over ${N_CURSE} matches: ${counts}`);
  });

  it("PvP: abort is closed once all six fights are reported", async function () {
    const { id, pa, pb } = await newPvP();
    for (let round = 1; round <= 6; round++) {
      const d = round === 1 ? 0 : round === 2 ? 1 : round === 6 ? 2 : -1;
      if (d >= 0) {
        await (await c.connect(alice).lockPick(id, round, maskPick(0, pa[d]))).wait();
        await (await c.connect(bob).lockPick(id, round, maskPick(1, pb[d]))).wait();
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
    await (await c.discloseBreakdown(id)).wait();
    const h = (await c.getMatch(id)).outcomeHandle;
    const pd = await fhevm.publicDecrypt([h]);
    const ps = await fhevm.publicDecrypt([(await c.getMatch(id)).publicSeed]);
    const seed = Number(ps.clearValues[(await c.getMatch(id)).publicSeed as `0x${string}`]);
    await (await c.publishPublicDeals(id, seed, ps.decryptionProof)).wait();
    await (await c.settle(id, Number(pd.clearValues[h as `0x${string}`]), pd.decryptionProof)).wait();
    await (await c.connect(bob).disclose(id)).wait();
    const sB = await c.getSeat(id, 1);
    const sA = await c.getSeat(id, 0);
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, sB.vulnCard)).to.be.within(0n, 7n);
    await expectRejected(fhevm.publicDecrypt([sB.pos]));
    await expectRejected(fhevm.publicDecrypt([sB.reward]));
    await expectRejected(fhevm.publicDecrypt([sA.vulnCard]));
    expect(await fhevm.publicDecryptEuint(FhevmType.euint16, sA.gainV)).to.eq(0n);
  });
});
