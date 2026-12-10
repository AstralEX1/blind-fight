import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { SpikeHidden, SpikeHidden__factory } from "../types";

async function expectRejected(p: Promise<unknown>) {
  let threw = false;
  try {
    await p;
  } catch {
    threw = true;
  }
  expect(threw, "expected the promise to reject").to.eq(true);
}

describe("SpikeHidden (mock)", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let c: SpikeHidden;
  let addr: string;

  before(async function () {
    const s = await ethers.getSigners();
    [, alice, bob, carol] = s;
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      this.skip();
    }
    const f = (await ethers.getContractFactory("SpikeHidden")) as SpikeHidden__factory;
    c = (await f.deploy()) as SpikeHidden;
    addr = await c.getAddress();
    await fhevm.assertCoprocessorInitialized(c, "SpikeHidden");
    await (await c.createSession()).wait();
  });

  async function submit(who: HardhatEthersSigner, v: number, id = 1n) {
    const enc = await fhevm.createEncryptedInput(addr, who.address).add8(v).encrypt();
    await (await c.connect(who).submit(id, enc.handles[0], enc.inputProof)).wait();
  }

  async function playBoth(a: number, b: number) {
    await submit(alice, a);
    await submit(bob, b);
    await (await c.connect(carol).resolve(1n)).wait();
    return c.handles(1n);
  }

  it("each player can user-decrypt only their own input", async function () {
    await submit(alice, 42);
    await submit(bob, 7);
    const h = await c.handles(1n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint8, h.valueA, addr, alice)).to.eq(42n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint8, h.valueB, addr, bob)).to.eq(7n);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.valueA, addr, bob));
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.valueB, addr, carol));
  });

  it("rejects a third player and a double submit", async function () {
    await submit(alice, 1);
    await expect(submit(alice, 2)).to.be.revertedWithCustomError(c, "AlreadySubmitted");
    await submit(bob, 3);
    await expect(submit(carol, 4)).to.be.revertedWithCustomError(c, "SessionFull");
  });

  it("rejects an input proof made for another user", async function () {
    const enc = await fhevm.createEncryptedInput(addr, alice.address).add8(9).encrypt();
    await expect(c.connect(bob).submit(1n, enc.handles[0], enc.inputProof)).to.be.reverted;
  });

  it("FHE.gt + FHE.select: compare stays private, both players can read the flag", async function () {
    const h = await playBoth(200, 13);
    expect(await fhevm.userDecryptEbool(h.aGreater, addr, alice)).to.eq(true);
    expect(await fhevm.userDecryptEbool(h.aGreater, addr, bob)).to.eq(true);
    await expectRejected(fhevm.userDecryptEbool(h.aGreater, addr, carol));
    // max is private to the contract until revealMax: no player can decrypt it
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.maxValue, addr, alice));
    expect(await fhevm.debugger.decryptEuint(FhevmType.euint8, h.maxValue)).to.eq(200n);
  });

  it("FHE.select picks B when B is greater, and ties go to B", async function () {
    let h = await playBoth(5, 250);
    expect(await fhevm.userDecryptEbool(h.aGreater, addr, alice)).to.eq(false);
    expect(await fhevm.debugger.decryptEuint(FhevmType.euint8, h.maxValue)).to.eq(250n);
    // tie on a new session
    await (await c.createSession()).wait();
    await submit(alice, 77, 2n);
    await submit(bob, 77, 2n);
    await (await c.resolve(2n)).wait();
    h = await c.handles(2n);
    expect(await fhevm.userDecryptEbool(h.aGreater, addr, bob)).to.eq(false);
    expect(await fhevm.debugger.decryptEuint(FhevmType.euint8, h.maxValue)).to.eq(77n);
  });

  it("FHE.randEuint8: per-player private draws, bounded draw < 16", async function () {
    const h = await playBoth(1, 2);
    const ra = await fhevm.userDecryptEuint(FhevmType.euint8, h.randA, addr, alice);
    const rb = await fhevm.userDecryptEuint(FhevmType.euint8, h.randB, addr, bob);
    expect(ra).to.be.gte(0n).and.lte(255n);
    expect(rb).to.be.gte(0n).and.lt(16n);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.randA, addr, bob));
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.randB, addr, alice));
  });

  it("resolve guards: not ready, double resolve", async function () {
    await submit(alice, 1);
    await expect(c.resolve(1n)).to.be.revertedWithCustomError(c, "NotReady");
    await submit(bob, 2);
    await (await c.resolve(1n)).wait();
    await expect(c.resolve(1n)).to.be.revertedWithCustomError(c, "AlreadyResolved");
  });

  it("public decrypt: makePubliclyDecryptable -> relayer proof -> FHE.checkSignatures", async function () {
    const h = await playBoth(99, 120);
    await expect(c.finalizeMax(1n, 120, "0x")).to.be.revertedWithCustomError(c, "RevealNotRequested");
    await (await c.revealMax(1n)).wait();

    const res = await fhevm.publicDecrypt([h.maxValue]);
    const clear = res.clearValues[h.maxValue];
    expect(clear).to.eq(120n);

    // a wrong clear value with a valid proof must fail the signature check
    await expect(c.finalizeMax(1n, 121, res.decryptionProof)).to.be.reverted;

    await (await c.finalizeMax(1n, Number(clear), res.decryptionProof)).wait();
    const st = await c.status(1n);
    expect(st.finalized).to.eq(true);
    expect(st.publicMax).to.eq(120n);
    // anyone can now decrypt the public value; replay is blocked
    expect(await fhevm.publicDecryptEuint(FhevmType.euint8, h.maxValue)).to.eq(120n);
    await expect(c.finalizeMax(1n, 120, res.decryptionProof)).to.be.revertedWithCustomError(c, "AlreadyFinalized");
  });

  it("public decrypt is refused for a value that was not made public", async function () {
    const h = await playBoth(3, 4);
    await expectRejected(fhevm.publicDecrypt([h.randA]));
  });

  it("reports HCU per transaction (mock)", async function () {
    await submit(alice, 10);
    await submit(bob, 20);
    const rc = await (await c.resolve(1n)).wait();
    const hcu = fhevm.computeTransactionHCU(rc!);
    console.log("      resolve() HCU:", JSON.stringify(hcu, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    console.log("      resolve() gas (mock):", rc!.gasUsed.toString());
    for (const fn of ["benchGt", "benchSelect", "benchAdd"] as const) {
      const r = await (await c[fn](1n)).wait();
      console.log(`      ${fn} gas (mock): ${r!.gasUsed} HCU: ${JSON.stringify(fhevm.computeTransactionHCU(r!))}`);
    }
    const r = await (await c.benchRand()).wait();
    console.log(`      benchRand gas (mock): ${r!.gasUsed} HCU: ${JSON.stringify(fhevm.computeTransactionHCU(r!))}`);
  });
});
