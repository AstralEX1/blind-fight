import { expect } from "chai";
import { cardAt } from "../client/blindfight";

describe("D5 bot secrecy model", function () {
  it("publishes no style derived from the bot's private Mission", async function () {
    const { ethers, fhevm } = await import("hardhat");
    if (!fhevm.isMock) this.skip();
    const signers = await ethers.getSigners();
    const c: any = await (await ethers.getContractFactory("BlindFight")).deploy();
    const address = await c.getAddress();
    await fhevm.assertCoprocessorInitialized(c, "BlindFight");
    const input = fhevm.createEncryptedInput(address, signers[1].address);
    [11, 22, 33, 44, 55].forEach((pad) => input.add8(pad));
    const encrypted = await input.encrypt();
    await (await c.connect(signers[1]).createBotMatch(encrypted.handles as [string, string, string, string, string], encrypted.inputProof)).wait();
    expect(await c.RULESET_VERSION()).to.eq(5n);
    expect(c.interface.getFunction("lockCurseBan")).to.equal(null);
    const match = await c.getMatch(1);
    expect("botStyle" in match).to.eq(false);
    expect("burnedMission" in match).to.eq(false);
    expect("burnedIntrigue" in match).to.eq(false);
    expect(cardAt(0x1234, 1, 0)).to.be.within(0, 7);
  });
});
