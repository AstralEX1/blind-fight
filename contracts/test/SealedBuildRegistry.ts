import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { SealedBuildRegistry, SealedBuildRegistry__factory } from "../types";

// The template's chai setup has no `.rejected`, so use an explicit helper.
async function expectRejected(p: Promise<unknown>) {
  let threw = false;
  try {
    await p;
  } catch {
    threw = true;
  }
  expect(threw, "expected the promise to reject").to.eq(true);
}

describe("SealedBuildRegistry (mock)", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let c: SealedBuildRegistry;
  let addr: string;

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const f = (await ethers.getContractFactory("SealedBuildRegistry")) as SealedBuildRegistry__factory;
    c = (await f.deploy()) as SealedBuildRegistry;
    addr = await c.getAddress();
    await fhevm.assertCoprocessorInitialized(c, "SealedBuildRegistry");
    await (await c.createMatch()).wait();
  });

  async function encryptBuild(forUser: string, cards: number[]) {
    const input = fhevm.createEncryptedInput(addr, forUser);
    for (const v of cards) input.add8(v);
    return input.encrypt();
  }

  async function submit(who: HardhatEthersSigner, cards: number[], id = 1n) {
    const enc = await encryptBuild(who.address, cards);
    const handles = enc.handles.slice(0, 5) as unknown as [string, string, string, string, string];
    await (await c.connect(who).submitBuild(id, handles, enc.inputProof)).wait();
  }

  const A_CARDS = [1, 2, 3, 4, 5];
  const B_CARDS = [10, 20, 30, 40, 50];

  it("submits two builds and exposes players, handles and events", async function () {
    const encA = await encryptBuild(alice.address, A_CARDS);
    const handlesA = encA.handles.slice(0, 5) as unknown as [string, string, string, string, string];
    await expect(c.connect(alice).submitBuild(1n, handlesA, encA.inputProof))
      .to.emit(c, "BuildSubmitted")
      .withArgs(1n, alice.address, true);
    await submit(bob, B_CARDS);
    const [a, b] = await c.players(1n);
    expect(a).to.eq(alice.address);
    expect(b).to.eq(bob.address);
    const hA = await c.buildHandles(1n, alice.address);
    const hB = await c.buildHandles(1n, bob.address);
    expect(hA.length).to.eq(5);
    expect(hB.length).to.eq(5);
    expect(hA[0]).to.not.eq(ethers.ZeroHash);
    expect(hA[0]).to.not.eq(hB[0]);
    expect(await c.connect(bob).myBuild(1n)).to.deep.eq(hB);
  });

  it("each player can user-decrypt their own build (all 5 slots)", async function () {
    await submit(alice, A_CARDS);
    await submit(bob, B_CARDS);
    const hA = await c.buildHandles(1n, alice.address);
    const hB = await c.buildHandles(1n, bob.address);
    for (let i = 0; i < 5; i++) {
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, hA[i], addr, alice)).to.eq(BigInt(A_CARDS[i]));
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, hB[i], addr, bob)).to.eq(BigInt(B_CARDS[i]));
    }
  });

  it("ACL: a player cannot decrypt the other player's build, nor can a stranger", async function () {
    await submit(alice, A_CARDS);
    await submit(bob, B_CARDS);
    const hA = await c.buildHandles(1n, alice.address);
    const hB = await c.buildHandles(1n, bob.address);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, hA[0], addr, bob));
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, hB[0], addr, alice));
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, hA[4], addr, carol));
  });

  it("ACL: owner slot decrypts, other player is refused on the same slot", async function () {
    await submit(alice, A_CARDS);
    await submit(bob, B_CARDS);
    const hA = await c.buildHandles(1n, alice.address);
    // Positive/negative checks via the mock decrypt path (it enforces the ACL):
    expect(await fhevm.userDecryptEuint(FhevmType.euint8, hA[2], addr, alice)).to.eq(3n);
    await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, hA[2], addr, bob));
  });

  it("rejects an input proof made for another user", async function () {
    const enc = await encryptBuild(alice.address, A_CARDS);
    const handles = enc.handles.slice(0, 5) as unknown as [string, string, string, string, string];
    await expectRejected(c.connect(bob).submitBuild(1n, handles, enc.inputProof));
    // and a proof bound to a different contract address is not accepted either
    const other = fhevm.createEncryptedInput(carol.address, alice.address);
    for (const v of A_CARDS) other.add8(v);
    const enc2 = await other.encrypt();
    const h2 = enc2.handles.slice(0, 5) as unknown as [string, string, string, string, string];
    await expectRejected(c.connect(alice).submitBuild(1n, h2, enc2.inputProof));
  });

  it("rejects a double submit, a third player and an unknown match", async function () {
    await submit(alice, A_CARDS);
    await expect(submit(alice, A_CARDS)).to.be.revertedWithCustomError(c, "AlreadySubmitted");
    await submit(bob, B_CARDS);
    await expect(submit(bob, B_CARDS)).to.be.revertedWithCustomError(c, "AlreadySubmitted");
    await expect(submit(carol, A_CARDS)).to.be.revertedWithCustomError(c, "MatchFull");
    await expect(submit(alice, A_CARDS, 99n)).to.be.revertedWithCustomError(c, "UnknownMatch");
  });

  it("buildHandles reverts for a non-player", async function () {
    await submit(alice, A_CARDS);
    await expect(c.buildHandles(1n, carol.address)).to.be.revertedWithCustomError(c, "NotAPlayer");
    await expect(c.buildHandles(1n, ethers.ZeroAddress)).to.be.revertedWithCustomError(c, "NotAPlayer");
  });
});
