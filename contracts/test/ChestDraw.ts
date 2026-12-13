import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm, network } from "hardhat";
import type { Hex } from "viem";
import { secretPools } from "../client/blindfight";
import { MemoryStore } from "../client/burner";
import { BlindFightClient, type ClientOptions } from "../client/sdk";
import type { BlindFight } from "../types";
import { HardhatPort } from "./helpers/hardhatPort";

// Count operations, never their inputs, results or transaction arguments.
class CountedPort extends HardhatPort {
  writes: string[] = [];
  decryptSizes: number[] = [];
  override async send(...args: Parameters<HardhatPort["send"]>) {
    this.writes.push(args[0]);
    return super.send(...args);
  }
  override async userDecrypt(handles: readonly Hex[]) {
    this.decryptSizes.push(handles.length);
    return super.userDecrypt(handles);
  }
}

const options: ClientOptions = {
  pollMs: 5,
  policies: { tx: { maxAttempts: 2, delayMs: () => 1 }, decrypt: { deadlineMs: 10_000, delayMs: () => 5 } },
};

describe("Private chest selection on the D5 FHEVM mock", function () {
  this.timeout(60_000);
  let owner: HardhatEthersSigner;
  let other: HardhatEthersSigner;
  let game: BlindFight;

  before(async function () {
    if (network.name !== "hardhat" || !fhevm.isMock) this.skip();
    [, owner, other] = await ethers.getSigners();
    game = await ethers.deployContract("BlindFight");
    await game.waitForDeployment();
  });

  it("uses only the existing owner decrypt and never persists or emits the selection", async () => {
    const port = new CountedPort(owner, game);
    const store = new MemoryStore();
    const client = new BlindFightClient(port, { ...options, store });
    let leaked = false;
    const containsDraw = (obj: unknown): boolean =>
      obj !== null && typeof obj === "object" &&
      Object.entries(obj).some(([key, value]) => /^(chestDraw|secretSeed|legendary|bonus)$/.test(key) || containsDraw(value));
    const save = store.setItem.bind(store);
    store.setItem = (key, value) => {
      leaked ||= containsDraw(JSON.parse(value));
      save(key, value);
    };
    client.onAny((name, payload) => {
      leaked ||= /chest/i.test(name) || containsDraw(payload);
    });
    let beforeDeal = false;
    let atDeal = false;
    client.once("match.created", () => { beforeDeal = client.chestDraw === undefined; });
    client.once("deals.secretReady", () => { atDeal = client.chestDraw !== undefined; });
    expect(client.chestDraw).to.equal(undefined);
    client.createMatch();
    await client.whenIdle();
    expect(beforeDeal && atDeal).to.equal(true);
    expect(leaked).to.equal(false);
    expect(port.writes).to.deep.equal(["createBotMatch", "publishPublicDeals"]);
    expect(port.decryptSizes).to.deep.equal([1]);

    const match = await game.getMatch(BigInt(client.matchId!));
    const address = await game.getAddress();
    const { ACLAddress } = await fhevm.getCoprocessorConfig(address);
    const acl = new ethers.Contract(ACLAddress, [
      "function isAllowed(bytes32,address) view returns(bool)",
      "function isAllowedForDecryption(bytes32) view returns(bool)",
    ], owner);
    expect(await acl.isAllowed(match.secretSeed, owner.address)).to.equal(true);
    expect(await acl.isAllowed(match.secretSeed, other.address)).to.equal(false);
    expect(await acl.isAllowedForDecryption(match.secretSeed)).to.equal(false);
    // Independent mock-only oracle. Do not put a decrypted word in assertion output.
    const word = await fhevm.userDecryptEuint(FhevmType.euint32, match.secretSeed, address, owner);
    const draw = client.chestDraw!;
    expect(Object.keys(draw).sort()).to.deep.equal(["bonus", "legendary"]);
    expect(Object.isFrozen(draw)).to.equal(true);
    expect(draw.legendary === Number((word >> 28n) & 1n) && draw.bonus === Number(word >> 29n)).to.equal(true);

    const reloadPort = new CountedPort(owner, game);
    const resumed = new BlindFightClient(reloadPort, { ...options, store });
    expect(resumed.chestDraw).to.equal(undefined);
    resumed.resume();
    await resumed.whenIdle();
    expect(resumed.chestDraw).to.deep.equal(draw);
    expect(reloadPort.decryptSizes).to.deep.equal([1]);
    expect(reloadPort.writes).to.deep.equal([]);
    resumed.forget();
    expect(resumed.chestDraw).to.equal(undefined);
  });

  it("decodes every selection pair independently of all lower bits on resume", async () => {
    const store = new MemoryStore();
    const initial = new BlindFightClient(new HardhatPort(owner, game), { ...options, store });
    initial.createMatch();
    await initial.whenIdle();
    // Feed synthetic boundary vectors to the same SDK path. The live mock decrypt is covered above.
    for (let nibble = 0; nibble < 16; nibble++) {
      for (const low of [0, 2 ** 28 - 1]) {
        const port = new CountedPort(owner, game);
        port.userDecrypt = async ([handle]) => ({ [handle]: BigInt(nibble * 2 ** 28 + low) });
        const replay = new BlindFightClient(port, { ...options, store });
        replay.resume();
        await replay.whenIdle();
        expect(replay.chestDraw).to.deep.equal({ legendary: nibble % 2, bonus: Math.floor(nibble / 2) });
        expect(port.writes).to.deep.equal([]);
      }
    }
  });

  it("does not revive a forgotten match when its private result arrives late", async () => {
    const port = new CountedPort(owner, game);
    const client = new BlindFightClient(port, options);
    const published = new Promise<void>(resolve => client.once("deals.publicVerified", () => resolve()));
    const decrypt = port.userDecrypt.bind(port);
    port.userDecrypt = async handles => {
      const values = await decrypt(handles);
      await published;
      client.forget();
      return values;
    };
    client.createMatch();
    await client.whenIdle();
    expect(port.decryptSizes).to.deep.equal([1]);
    expect(client.matchId).to.equal(undefined);
    expect(client.chestDraw).to.equal(undefined);
  });

  it("does not grant a private draw to either holder of the shared PvP deal", async () => {
    const a = new BlindFightClient(new HardhatPort(owner, game), options);
    const b = new BlindFightClient(new HardhatPort(other, game), options);
    let deals = 0;
    for (const seat of [a, b]) seat.once("deals.secretReady", () => { deals++; });
    a.once("match.created", ({ matchId }) => b.joinPvpMatch(matchId));
    a.createPvpMatch(other.address as Hex);
    await a.whenIdle();
    await b.whenIdle();
    expect(deals).to.equal(2);
    expect(a.chestDraw).to.equal(undefined);
    expect(b.chestDraw).to.equal(undefined);
  });

  it("preserves every card offer for all 256 high-byte values", () => {
    for (const low of [0, 0x123456, 0xffffff]) {
      const cards = secretPools(low);
      for (let byte = 0; byte < 256; byte++) {
        expect(secretPools(low + byte * 2 ** 24)).to.deep.equal(cards);
      }
    }
  });
});
