import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { CARDS, cardAt, encodeKill, maskPick } from "../client/blindfight";

const MAX_KILLS = 4;

describe("BlindFight D5 (mock)", function () {
  let alice: Awaited<ReturnType<typeof ethers.getSigners>>[number];
  let c: any;
  let addr: string;

  before(async function () { [alice] = await ethers.getSigners(); });
  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    c = await (await ethers.getContractFactory("BlindFight")).deploy();
    addr = await c.getAddress();
    await fhevm.assertCoprocessorInitialized(c, "BlindFight");
  });

  async function pads(values = [17, 200, 99, 133, 77]) {
    const input = fhevm.createEncryptedInput(addr, alice.address);
    values.forEach((v) => input.add8(v));
    return input.encrypt();
  }
  async function createBot(values = [17, 200, 99, 133, 77]) {
    const enc = await pads(values);
    await (await c.connect(alice).createBotMatch(enc.handles, enc.inputProof)).wait();
    return { id: await c.matchCount(), padValues: values };
  }
  const dbg8 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, h));
  const dbg32 = async (h: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint32, h));
  const user8 = async (h: string) => Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, alice));

  it("imports five pads and retains original and replacement-era picks across all five draft rounds", async function () {
    const { id, padValues } = await createBot();
    expect(await c.RULESET_VERSION()).to.eq(5n);
    const initial = await c.getSeat(id, 0);
    expect(initial.pad).to.have.length(5);
    expect(await user8(initial.pad[4])).to.eq(padValues[4]);
    const seed = await dbg32((await c.getMatch(id)).secretSeed);
    const picks: Record<number, number> = { 1: 2, 2: 1, 4: 0, 5: 3, 6: 2 };
    for (let r = 1; r <= 6; r++) {
      if ([1, 2, 4, 5, 6].includes(r)) {
        const pi = r === 1 ? 0 : r === 2 ? 1 : r === 4 ? 2 : r === 5 ? 3 : 4;
        await (await c.connect(alice).draft(id, r, maskPick(picks[r], padValues[pi]))).wait();
        if (r === 6) await (await c.prepareScore(id)).wait();
      }
      await (await c.connect(alice).report(id, r, 2, [], "0x", "0x")).wait();
    }
    const s = await c.getSeat(id, 0);
    expect(await user8(s.firstVulnCard)).to.eq(cardAt(seed, 0, picks[1]));
    expect(await user8(s.vulnCard)).to.eq(cardAt(seed, 0, 3 + picks[4]));
    expect(await user8(s.firstMissionCard)).to.eq(cardAt(seed, 1, picks[2]));
    expect(await user8(s.missionCard)).to.eq(cardAt(seed, 1, 4 + picks[5]));
    expect(await user8(s.intrigueCard)).to.eq(cardAt(seed, 2, picks[6]));
  });

  it("retains equal private Mission choices and does not expose the bot card to the human", async function () {
    const { id, padValues } = await createBot();
    const seed = await dbg32((await c.getMatch(id)).secretSeed);
    const draws = await dbg32((await c.getMatch(id)).privateDraws);
    const botSlot = (draws >>> 24) & 3;
    await (await c.connect(alice).draft(id, 1, maskPick(0, padValues[0]))).wait();
    await (await c.connect(alice).report(id, 1, 0, [], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 2, maskPick(botSlot, padValues[1]))).wait();
    const a = await c.getSeat(id, 0);
    const b = await c.getSeat(id, 1);
    expect(await user8(a.missionCard)).to.eq(cardAt(seed, 1, botSlot));
    expect(await dbg8(b.missionCard)).to.eq(cardAt(seed, 1, botSlot));
    expect(a.missionCard).to.not.eq(b.missionCard);
    let denied = false;
    try { await fhevm.userDecryptEuint(FhevmType.euint8, b.missionCard, addr, alice); } catch { denied = true; }
    expect(denied).to.eq(true);
    const m = await c.getMatch(id);
    expect("burnedMission" in m).to.eq(false);
    expect("botStyle" in m).to.eq(false);
    expect(c.interface.getFunction("lockCurseBan")).to.equal(null);
  });

  it("accumulates encrypted scoring across both card epochs", async function () {
    const { id, padValues } = await createBot();
    const seed = await dbg32((await c.getMatch(id)).secretSeed);
    const v1 = cardAt(seed, 0, 0), v2 = cardAt(seed, 0, 3);
    const m1 = cardAt(seed, 1, 0), m2 = cardAt(seed, 1, 4);
    const bit = (mask: number) => mask & -mask;
    await (await c.connect(alice).draft(id, 1, maskPick(0, padValues[0]))).wait();
    await (await c.connect(alice).report(id, 1, 0, [encodeKill({ facts: bit(CARDS.vulnMask[v1]), killer: 1 })], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 2, maskPick(0, padValues[1]))).wait();
    await (await c.connect(alice).report(id, 2, 0, [encodeKill({ facts: bit(CARDS.missionWord[m1]), killer: 0 })], "0x", "0x")).wait();
    await (await c.connect(alice).report(id, 3, 0, [], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 4, maskPick(0, padValues[2]))).wait();
    await (await c.connect(alice).report(id, 4, 0, [encodeKill({ facts: bit(CARDS.vulnMask[v2]), killer: 1 })], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 5, maskPick(0, padValues[3]))).wait();
    await (await c.connect(alice).report(id, 5, 0, [encodeKill({ facts: bit(CARDS.missionWord[m2]), killer: 0 })], "0x", "0x")).wait();
    await (await c.connect(alice).draft(id, 6, maskPick(0, padValues[4]))).wait();
    await (await c.prepareScore(id)).wait();
    await (await c.connect(alice).report(id, 6, 0, [], "0x", "0x")).wait();
    expect(await dbg8((await c.getSeat(id, 0)).hitsOn)).to.eq(2);
    expect(await dbg8((await c.getSeat(id, 0)).missionKills)).to.eq(2);
  });

  it("keeps R3 public and preserves kill-report limits", async function () {
    const { id, padValues } = await createBot();
    await expect(c.connect(alice).draft(id, 3, 0)).to.be.revertedWithCustomError(c, "BadRound");
    await expect(c.connect(alice).draft(id, 7, 0)).to.be.revertedWithCustomError(c, "BadRound");
    await (await c.connect(alice).draft(id, 1, maskPick(3, padValues[0]))).wait();
    await expect(c.connect(alice).report(id, 1, 0, new Array(MAX_KILLS + 1).fill(1), "0x", "0x")).to.be.revertedWithCustomError(c, "BadReport");
    expect(await c.MAX_KILLS()).to.eq(4n);
  });
});