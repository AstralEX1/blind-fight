// BlindFightV6 on the Hardhat FHEVM mock (ARCH §8.1): size gate, the D5 suites re-run against v6 through a
// contract-name switch, setLeague, and the settle hook (no league, reverting league, EOA league, PvP never calls).
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { artifacts, ethers, fhevm } from "hardhat";
import { maskPick, reportDomain, reportTypes } from "../client/blindfight";

/* eslint-disable @typescript-eslint/no-explicit-any */
const EIP170 = 24_576;

async function createBot(c: any, who: HardhatEthersSigner, values = [17, 200, 99, 133, 77]) {
  const input = fhevm.createEncryptedInput(await c.getAddress(), who.address);
  values.forEach((v) => input.add8(v));
  const enc = await input.encrypt();
  await (await c.connect(who).createBotMatch(enc.handles, enc.inputProof)).wait();
  return { id: (await c.matchCount()) as bigint, pads: values };
}

async function finishAndProve(c: any, id: bigint) {
  await (await c.finalize(id)).wait();
  const m = await c.getMatch(id);
  const seed = await fhevm.publicDecrypt([m.publicSeed]);
  await (await c.publishPublicDeals(id, Number(seed.clearValues[m.publicSeed]), seed.decryptionProof)).wait();
  const out = await fhevm.publicDecrypt([m.outcomeHandle]);
  return { outcome: Number(out.clearValues[m.outcomeHandle]), proof: out.decryptionProof as string };
}

async function playBot(c: any, who: HardhatEthersSigner) {
  const { id, pads } = await createBot(c, who);
  const pi: Record<number, number> = { 1: 0, 2: 1, 4: 2, 5: 3, 6: 4 };
  for (let r = 1; r <= 6; r++) {
    if (r !== 3) await (await c.connect(who).draft(id, r, maskPick(1, pads[pi[r]]))).wait();
    if (r === 6) await (await c.prepareScore(id)).wait();
    await (await c.connect(who).report(id, r, r % 2, [], "0x", "0x")).wait();
  }
  return { id, ...(await finishAndProve(c, id)) };
}

async function playPvP(c: any, a: HardhatEthersSigner, b: HardhatEthersSigner) {
  const addr = await c.getAddress();
  const padsA = [17, 202, 99, 128, 77], padsB = [254, 9, 32, 143, 50];
  const enc = async (who: HardhatEthersSigner, v: number[]) => {
    const i = fhevm.createEncryptedInput(addr, who.address);
    v.forEach((x) => i.add8(x));
    return i.encrypt();
  };
  const ea = await enc(a, padsA);
  await (await c.connect(a).createPvP(b.address, ea.handles, ea.inputProof)).wait();
  const id = (await c.matchCount()) as bigint;
  const eb = await enc(b, padsB);
  await (await c.connect(b).joinPvP(id, eb.handles, eb.inputProof)).wait();
  const domain = reportDomain(Number((await ethers.provider.getNetwork()).chainId), addr as `0x${string}`);
  const types = { FightReport: [...reportTypes.FightReport] };
  const pi: Record<number, number> = { 1: 0, 2: 1, 4: 2, 5: 3, 6: 4 };
  for (let r = 1; r <= 6; r++) {
    if (r !== 3) {
      await (await c.connect(a).lockPick(id, r, maskPick(1, padsA[pi[r]]))).wait();
      await (await c.connect(b).lockPick(id, r, maskPick(2, padsB[pi[r]]))).wait();
    }
    if (r === 6) await (await c.prepareScore(id)).wait();
    const msg = { matchId: id, round: r, winner: r % 2, killsHash: ethers.keccak256("0x") };
    const sa = await a.signTypedData(domain, types, msg);
    const sb = await b.signTypedData(domain, types, msg);
    await (await c.report(id, r, r % 2, [], sa, sb)).wait();
  }
  return { id, ...(await finishAndProve(c, id)) };
}

const parsed = (rc: any, c: any, name: string) =>
  rc.logs.map((l: any) => { try { return c.interface.parseLog(l); } catch { return null; } }).filter((e: any) => e?.name === name);

describe("BlindFightV6 (mock)", function () {
  this.timeout(600_000);
  let owner: HardhatEthersSigner, alice: HardhatEthersSigner, bob: HardhatEthersSigner;
  let c: any;

  before(async function () {
    if (!fhevm.isMock) this.skip();
    [owner, alice, bob] = await ethers.getSigners();
  });
  beforeEach(async () => {
    c = await (await ethers.getContractFactory("BlindFightV6")).connect(owner).deploy();
    await fhevm.assertCoprocessorInitialized(c, "BlindFightV6");
  });

  it(`runtime code size is below EIP-170 (${EIP170} bytes)`, async () => {
    const art = await artifacts.readArtifact("BlindFightV6");
    const size = (art.deployedBytecode.length - 2) / 2;
    const onChain = ((await ethers.provider.getCode(await c.getAddress())).length - 2) / 2;
    console.log(`    BlindFightV6 runtime: ${size} bytes (margin ${EIP170 - size})`);
    expect(onChain).to.eq(size);
    expect(size).to.be.lessThan(EIP170);
    expect(await c.RULESET_VERSION()).to.eq(5n);
    expect(await c.LEAGUE_HOOK_VERSION()).to.eq(1n);
  });

  it("setLeague is owner-only and emits LeagueSet", async () => {
    expect(await c.owner()).to.eq(owner.address);
    expect(await c.league()).to.eq(ethers.ZeroAddress);
    await expect(c.connect(alice).setLeague(alice.address)).to.be.revertedWithCustomError(c, "NotOwner");
    await expect(c.connect(owner).setLeague(bob.address)).to.emit(c, "LeagueSet").withArgs(bob.address);
    expect(await c.league()).to.eq(bob.address);
  });

  it("settle with no league works and calls nothing", async () => {
    const m = await playBot(c, alice);
    const rc = await (await c.connect(alice).settle(m.id, m.outcome, m.proof)).wait();
    expect(parsed(rc, c, "MatchSettled")).to.have.length(1);
    expect(parsed(rc, c, "LeagueCreditFailed")).to.have.length(0);
    const self = (await c.getAddress()).toLowerCase();
    expect(parsed(rc, c, "MatchSettled")[0].args.id).to.eq(m.id);
    expect(rc.logs.filter((l: any) => l.address.toLowerCase() === self).length).to.be.greaterThan(0);
    console.log(`    settle (bot, no league) gas: ${rc.gasUsed}`);
  });

  it("settle with a reverting league still settles and emits LeagueCreditFailed; an EOA league is ignored", async () => {
    // A second v6 instance has code but no credit() and no fallback: the hook call reverts inside try.
    const other = await (await ethers.getContractFactory("BlindFightV6")).deploy();
    await (await c.connect(owner).setLeague(await other.getAddress())).wait();
    const m = await playBot(c, alice);
    const rc = await (await c.connect(alice).settle(m.id, m.outcome, m.proof)).wait();
    expect(Number((await c.getMatch(m.id)).phase)).to.eq(4);
    expect(parsed(rc, c, "LeagueCreditFailed").map((e: any) => e.args.id)).to.deep.eq([m.id]);
    await (await c.connect(owner).setLeague(bob.address)).wait(); // EOA
    const m2 = await playBot(c, alice);
    const rc2 = await (await c.connect(alice).settle(m2.id, m2.outcome, m2.proof)).wait();
    expect(Number((await c.getMatch(m2.id)).phase)).to.eq(4);
    expect(parsed(rc2, c, "LeagueCreditFailed")).to.have.length(0);
  });

  it("PvP settle never calls the league", async () => {
    const other = await (await ethers.getContractFactory("BlindFightV6")).deploy(); // would revert -> LeagueCreditFailed
    await (await c.connect(owner).setLeague(await other.getAddress())).wait();
    const m = await playPvP(c, alice, bob);
    const rc = await (await c.settle(m.id, m.outcome, m.proof)).wait();
    expect(Number((await c.getMatch(m.id)).phase)).to.eq(4);
    expect(parsed(rc, c, "LeagueCreditFailed")).to.have.length(0);
    console.log(`    settle (PvP, league set) gas: ${rc.gasUsed}`);
  });
});

// Contract-name switch: re-run the unchanged D5 suites with "BlindFight" resolved to "BlindFightV6".
describe("D5 suites against BlindFightV6 (name switch)", function () {
  const e = ethers as any;
  const f = fhevm as any;
  const orig = { gcf: e.getContractFactory, dc: e.deployContract, aci: f.assertCoprocessorInitialized };
  let switched = 0;
  const map = (n: unknown) => (n === "BlindFight" ? (switched++, "BlindFightV6") : n);
  after(() => expect(switched, "D5 suites must deploy through the switch").to.be.greaterThan(10));
  before(() => {
    e.getContractFactory = (n: unknown, ...rest: unknown[]) => orig.gcf.call(e, map(n), ...rest);
    e.deployContract = (n: unknown, ...rest: unknown[]) => orig.dc.call(e, map(n), ...rest);
    f.assertCoprocessorInitialized = (c: unknown, n: unknown, ...rest: unknown[]) => orig.aci.call(f, c, map(n), ...rest);
  });
  after(() => {
    e.getContractFactory = orig.gcf;
    e.deployContract = orig.dc;
    f.assertCoprocessorInitialized = orig.aci;
  });
  for (const file of ["./BlindFight", "./D5Coverage"]) {
    delete require.cache[require.resolve(file)];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(file);
    delete require.cache[require.resolve(file)]; // let mocha load the original D5 registration as well
  }
});
