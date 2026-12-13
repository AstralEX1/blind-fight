import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import type { ContractTransactionResponse } from "ethers";
import { artifacts, ethers, fhevm, network } from "hardhat";
import fs from "node:fs";
import path from "node:path";
import {
  CARDS,
  KIND,
  SECRET_ROUNDS,
  dealKey,
  encodeKill,
  killsHash,
  maskPick,
  secretPools,
  type Kill,
} from "../client/blindfight";
import { dealTable, packTable, renderSol, renderTs, type CardsJson } from "../scripts/gen-cards";
import { HardhatPort } from "./helpers/hardhatPort";

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const table = () => JSON.parse(read("cards/cards.json")) as CardsJson;
const slots = [0, 3, 2, 1, 3];
const fixture = [17, 202, 99, 128, 77];
const kills: Kill[] = [
  { killer: 0, facts: 9 },
  { killer: 1, facts: 0, selfOut: true },
  { killer: 0, facts: 0 },
  { killer: 1, facts: 32 },
];
const words = kills.map(encodeKill);
const hash = killsHash(words);

async function pads(port: HardhatPort) {
  const e = await port.encrypt8(fixture);
  return [e.handles as [string, string, string, string, string], e.proof] as const;
}

describe("D5 encrypted execution", function () {
  this.timeout(90_000);

  it("pins the eight playable intrigue kinds and both generated tables", () => {
    const cards = table();
    expect(dealTable(cards, "intrigue").map((card) => card.id)).to.deep.equal([
      "int_comeback",
      "int_insurance",
      "int_all_in",
      "int_sabotage",
      "int_final_blow",
      "int_bounty",
      "int_clean_sheet",
      "int_jackpot",
    ]);
    expect(packTable(cards).intrigue).to.deep.equal([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(renderSol(cards)).to.equal(read("contracts/CardTable.sol"));
    expect(renderTs(cards)).to.equal(read("client/cards.gen.ts"));
  });

  it("refuses every pairwise Intrigue reorder and bench substitution", () => {
    for (let i = 0; i < 8; i++) {
      const cards = table();
      const dealt = dealTable(cards, "intrigue");
      for (let j = i + 1; j < 8; j++) {
        [dealt[i].dealIndex, dealt[j].dealIndex] = [j, i];
        expect(() => packTable(cards)).to.throw("Intrigue kinds 1..8");
        [dealt[i].dealIndex, dealt[j].dealIndex] = [i, j];
      }
      dealt[i].id = "int_safety_net";
      expect(() => renderSol(cards)).to.throw("Intrigue kinds 1..8");
      expect(() => renderTs(cards)).to.throw("Intrigue kinds 1..8");
    }
  });

  it("matches the client deal key for every possible category byte", () => {
    for (const category of [0, 1, 2] as const) {
      const shift = 8 * category;
      for (let key = 0; key < 256; key++) {
        const seed = ((0xffffffff & ~(255 << shift)) | (key << shift)) >>> 0;
        expect({ r: key & 7, step: ((key >>> 2) & 6) | 1, x: key >>> 5 }).to.deep.equal(dealKey(seed, category));
      }
    }
  });

  it("gives a tied PvP score to A when A wins round six", async function () {
    if (network.name !== "hardhat" || !fhevm.isMock) this.skip();
    const [alice, bob] = await ethers.getSigners();
    const game = await ethers.deployContract("BlindFight");
    await game.waitForDeployment();
    const a = new HardhatPort(alice, game);
    const b = new HardhatPort(bob, game);
    const id = 1n;
    await (await game.createPvP(bob.address, ...(await pads(a)))).wait();
    await (await game.connect(bob).joinPvP(id, ...(await pads(b)))).wait();
    const initial = await game.getMatch(id);
    const seed = await fhevm.debugger.decryptEuint(FhevmType.euint32, initial.secretSeed);
    // Matching non-random Intrigue and no kills guarantee identical totals, independent of the deal.
    const index = secretPools(Number(seed)).intrigue.findIndex((card) => CARDS.intrigueKind[card] !== KIND.JACKPOT);
    for (let round = 1; round <= 6; round++) {
      const draft = SECRET_ROUNDS.findIndex((r) => r === round);
      if (draft !== -1) {
        const pick = maskPick(round === 6 ? index : 0, fixture[draft]);
        await (await game.lockPick(id, round, pick)).wait();
        await (await game.connect(bob).lockPick(id, round, pick)).wait();
      }
      const winner = round % 2;
      const sigA = await a.signReport(id, round, winner, killsHash([]));
      const sigB = await b.signReport(id, round, winner, killsHash([]));
      await (await game.report(id, round, winner, [], sigA, sigB)).wait();
    }
    await (await game.prepareScore(id)).wait();
    await (await game.finalize(id)).wait();
    const outcome = (await game.getMatch(id)).outcomeHandle as `0x${string}`;
    expect((await fhevm.publicDecrypt([outcome])).clearValues[outcome]).to.equal(1n);
  });

  // Identical public workload on every run. The D5 shuffle and FHE inputs remain fresh.
  for (const pvp of [false, true]) {
    const mode = pvp ? "PvP" : "Bot";
    it(`measures all six ${mode} rounds and preserves private intrigue properties and hints`, async function () {
      if (network.name !== "hardhat" || !fhevm.isMock) this.skip();
      const [alice, bob] = await ethers.getSigners();
      const game = await ethers.deployContract("BlindFight");
      await game.waitForDeployment();
      const a = new HardhatPort(alice, game);
      const b = new HardhatPort(bob, game);
      const id = 1n;
      const { ACLAddress } = await fhevm.getCoprocessorConfig(await game.getAddress());
      const acl = new ethers.Contract(
        ACLAddress,
        [
          "function isAllowed(bytes32,address) view returns (bool)",
          "function isAllowedForDecryption(bytes32) view returns (bool)",
        ],
        alice,
      );
      const rows: { step: string; gas: number; events: number; hcu: number; depth: number }[] = [];
      async function measure(step: string, pending: Promise<ContractTransactionResponse>) {
        const receipt = (await (await pending).wait())!;
        expect(receipt.status).to.equal(1);
        const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
        const events = fhevm.parseCoprocessorEvents([...receipt.logs]).length;
        rows.push({ step, gas: Number(receipt.gasUsed), events, hcu: globalHCU, depth: maxHCUDepth });
      }
      if (pvp) {
        await measure("create", game.createPvP(bob.address, ...(await pads(a))));
        await measure("join", game.connect(bob).joinPvP(id, ...(await pads(b))));
      } else await measure("create", game.createBotMatch(...(await pads(a))));
      const pub = (await game.getMatch(id)).publicSeed as `0x${string}`;
      const deals = await fhevm.publicDecrypt([pub]);
      await measure("publish", game.publishPublicDeals(id, Number(deals.clearValues[pub]), deals.decryptionProof));
      for (let round = 1; round <= 6; round++) {
        const index = SECRET_ROUNDS.findIndex((r) => r === round);
        if (index !== -1) {
          const pick = maskPick(slots[index], fixture[index]);
          if (pvp) {
            await measure("lock" + round, game.lockPick(id, round, pick));
            await measure("draft" + round, game.connect(bob).lockPick(id, round, pick));
          } else await measure("draft" + round, game.draft(id, round, pick));
        }
        if (round === 6) await measure("prepare", game.prepareScore(id));
        const winner = (round - 1) % 2;
        const sigA = pvp ? await a.signReport(id, round, winner, hash) : "0x";
        const sigB = pvp ? await b.signReport(id, round, winner, hash) : "0x";
        await measure("report" + round, game.report(id, round, winner, words, sigA, sigB));
      }
      await measure("finalize", game.finalize(id));
      const result = (await game.getMatch(id)).outcomeHandle as `0x${string}`;
      const proof = await fhevm.publicDecrypt([result]);
      await measure("settle", game.settle(id, Number(proof.clearValues[result]), proof.decryptionProof));
      await measure("breakdown", game.discloseBreakdown(id));
      for (const seat of [0, 1]) {
        const row = await game.getSeat(id, seat);
        const card = Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, row.intrigueCard));
        expect(await fhevm.debugger.decryptEuint(FhevmType.euint32, row.intrigueProps)).to.equal(
          CARDS.intrigueKind[card],
        );
        expect(await acl.isAllowedForDecryption(row.intrigueProps)).to.equal(false);
        for (const player of [alice, bob])
          expect(await acl.isAllowed(row.intrigueProps, player.address)).to.equal(false);
        const hint = await game.hintOf(id, 1, seat);
        if (pvp || seat === 0) {
          expect(await acl.isAllowed(hint, seat ? bob.address : alice.address)).to.equal(true);
          expect(await acl.isAllowed(hint, seat ? alice.address : bob.address)).to.equal(false);
          expect(await acl.isAllowedForDecryption(hint)).to.equal(false);
        } else expect(hint).to.equal(ethers.ZeroHash);
      }
      expect(rows.length).to.equal(pvp ? 23 : 17);
      const totals = {
        gas: rows.reduce((n, r) => n + r.gas, 0),
        events: rows.reduce((n, r) => n + r.events, 0),
        hcu: rows.reduce((n, r) => n + r.hcu, 0),
        depth: Math.max(...rows.map((r) => r.depth)),
        bytes: ethers.getBytes((await artifacts.readArtifact("BlindFight")).deployedBytecode).length,
      };
      expect(totals.bytes).to.be.at.most(24576);
      if (process.env.BLIND_BENCH === "1") console.log(JSON.stringify({ mode, totals, rows }));
      expect(rows.find((row) => row.step === "draft6")!.events).to.be.at.most(25);
      expect(totals.events).to.be.at.most(pvp ? 480 : 470);
      expect(totals.hcu).to.be.at.most(22_000_000);
    });
  }
});
