// LeagueClient (client/league.ts) against SecretLeague + BlindFightV6 on the Hardhat FHEVM mock (ARCH §8.2).
// viem talks to the in-process node through a custom transport; the FHE client is a thin mock adapter that
// implements the two SDK calls league.ts uses (encrypt, decryption.decryptValues) with the hardhat plugin.
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import fs from "fs";
import path from "path";
import { ethers, fhevm, network } from "hardhat";
import { createPublicClient, createWalletClient, custom } from "viem";
import type { Hex, PublicClient, WalletClient } from "viem";
import { hardhat } from "viem/chains";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { maskPick } from "../client/blindfight";
import type { FhevmClient } from "../client/fhe";
import { LeagueClient, leagueConfig } from "../client/league";

/* eslint-disable @typescript-eslint/no-explicit-any */
const DAY = 900;
const GRACE = 300;
const typeOf = (h: string) => parseInt(h.slice(2 + 60, 2 + 62), 16);

function mockFhe(signer: HardhatEthersSigner): FhevmClient {
  const sdk = {
    encrypt: async ({ values, contractAddress, userAddress }: any) => {
      const input = fhevm.createEncryptedInput(contractAddress, userAddress);
      for (const v of values) input.add8(Number(v.value));
      const e = await input.encrypt();
      return { encryptedValues: e.handles.map((h) => ethers.hexlify(h)), inputProof: ethers.hexlify(e.inputProof) };
    },
    decryption: {
      decryptValues: async (items: { encryptedValue: Hex; contractAddress: Hex }[]) => {
        const out: Record<string, bigint> = {};
        for (const it of items) out[it.encryptedValue] = BigInt(await fhevm.userDecryptEuint(typeOf(it.encryptedValue) as never, it.encryptedValue, it.contractAddress, signer));
        return out;
      },
    },
  };
  return { sdk: sdk as any, publicClient: undefined as any };
}

describe("LeagueClient on the FHEVM mock", function () {
  this.timeout(300_000);
  let owner: HardhatEthersSigner, alice: HardhatEthersSigner;
  let game: any, league: any;
  let client: LeagueClient;

  before(async function () {
    if (!fhevm.isMock) this.skip();
    [owner, alice] = await ethers.getSigners();
    game = await (await ethers.getContractFactory("BlindFightV6")).connect(owner).deploy();
    league = await (await ethers.getContractFactory("SecretLeague")).connect(owner).deploy(await game.getAddress(), DAY, GRACE);
    await fhevm.assertCoprocessorInitialized(league, "SecretLeague");
    await (await game.connect(owner).setLeague(await league.getAddress())).wait();
    const transport = custom(network.provider);
    const rpc = createPublicClient({ chain: hardhat, transport }) as PublicClient;
    const wallet = createWalletClient({ account: alice.address as Hex, chain: hardhat, transport }) as WalletClient;
    const cfg = leagueConfig({ VITE_SECRET_LEAGUE_ADDRESS: await league.getAddress(), VITE_BLINDFIGHT_ADDRESS: await game.getAddress() })!;
    client = new LeagueClient(cfg, wallet, rpc, async () => mockFhe(alice));
    client.retryMs = 1;
    client.matchVisibleRetries = 1;
  });

  async function botMatch() {
    const input = fhevm.createEncryptedInput(await game.getAddress(), alice.address);
    const pads = [17, 200, 99, 133, 77];
    pads.forEach((v) => input.add8(v));
    const enc = await input.encrypt();
    await (await game.connect(alice).createBotMatch(enc.handles, enc.inputProof)).wait();
    return { id: (await game.matchCount()) as bigint, pads };
  }
  async function settle(id: bigint, pads: number[]) {
    const pi: Record<number, number> = { 1: 0, 2: 1, 4: 2, 5: 3, 6: 4 };
    for (let r = 1; r <= 6; r++) {
      if (r !== 3) await (await game.connect(alice).draft(id, r, maskPick(1, pads[pi[r]]))).wait();
      if (r === 6) await (await game.prepareScore(id)).wait();
      await (await game.connect(alice).report(id, r, 0, [], "0x", "0x")).wait();
    }
    await (await game.finalize(id)).wait();
    const m = await game.getMatch(id);
    const seed = await fhevm.publicDecrypt([m.publicSeed]);
    await (await game.publishPublicDeals(id, Number(seed.clearValues[m.publicSeed]), seed.decryptionProof)).wait();
    const out = await fhevm.publicDecrypt([m.outcomeHandle]);
    await (await game.connect(alice).settle(id, Number(out.clearValues[m.outcomeHandle]), out.decryptionProof)).wait();
    return Number(await fhevm.debugger.decryptEuint(FhevmType.euint16, (await game.getSeat(id, 0)).total));
  }

  it("leagueConfig: null without both addresses (demo mode)", () => {
    expect(leagueConfig({})).to.eq(null);
    expect(leagueConfig({ VITE_SECRET_LEAGUE_ADDRESS: "0x" + "1".repeat(40) })).to.eq(null);
    const c = leagueConfig({ VITE_SECRET_LEAGUE_ADDRESS: "0x" + "1".repeat(40), VITE_BLINDFIGHT_ADDRESS: "0x" + "2".repeat(40), VITE_SEPOLIA_RPC: " https://x " });
    expect(c).to.deep.eq({ league: "0x" + "1".repeat(40), game: "0x" + "2".repeat(40), rpcUrl: "https://x" });
  });

  it("season not started: read-only state, startRated skips", async () => {
    const s = await client.season();
    expect(s).to.deep.include({ started: false, active: false, ended: false, seasonStart: 0, dayLen: DAY, grace: GRACE, nextDayAt: 0 });
    const { id } = await botMatch();
    expect(await client.startRated(id.toString())).to.eq("skipped");
    const me = await client.mine();
    expect(me).to.deep.eq({ startsUsed: 0, pickedToday: false, todayFaction: null, pts: [0, 0, 0], overall: 0 });
  });

  it("pick -> rated match -> settle credit -> decrypted points, creditOf states, days()", async () => {
    await (await league.connect(owner).startSeason()).wait();
    const s = await client.season();
    expect(s.started && s.active && s.day === 0).to.eq(true);
    expect(s.nextDayAt).to.eq(s.seasonStart + DAY);
    const hash = await client.pickFaction(1);
    expect(hash).to.match(/^0x[0-9a-f]{64}$/);
    let me = await client.mine();
    expect(me).to.deep.include({ pickedToday: true, todayFaction: 1, overall: 0 });
    await client.pickFaction(1).then(() => expect.fail("second pick must revert"), () => undefined);

    const m = await botMatch();
    expect(await client.creditOf(m.id.toString())).to.eq("pending");
    const sr = await client.startRated(m.id.toString());
    expect(sr).to.match(/^0x/);
    expect(await client.startRated(m.id.toString())).to.eq("skipped"); // duplicate
    const total = await settle(m.id, m.pads);
    expect(await client.creditOf(m.id.toString())).to.eq("credited");
    me = await client.mine();
    expect(me).to.deep.eq({ startsUsed: 1, pickedToday: true, todayFaction: 1, pts: [0, total, 0], overall: total });

    const u = await botMatch(); // unrated
    await settle(u.id, u.pads);
    expect(await client.creditOf(u.id.toString())).to.eq("skipped");

    await time.increase(DAY + GRACE + 1);
    const rc = await (await league.revealDay(0)).wait();
    const ev = rc.logs.map((l: any) => league.interface.parseLog(l)).find((e: any) => e?.name === "DayRevealed");
    const hs = [...ev.args.ptsHandles, ...ev.args.countHandles];
    const dec = await fhevm.publicDecrypt(hs);
    const v = hs.map((h: string) => Number(dec.clearValues[h as Hex]));
    await (await league.publishDay(0, v.slice(0, 3), v.slice(3), dec.decryptionProof)).wait();
    const days = await client.days();
    expect(days).to.have.length(7);
    expect(days[0]).to.deep.eq({ day: 0, published: true, pts: [0, total, 0], counts: [0, 1, 0] });
    expect(days[1].published).to.eq(false);
    me = await client.mine();
    expect(me.pickedToday).to.eq(false); // day 1, no pick yet
    expect(me.pts).to.deep.eq([0, total, 0]);
  });

  it("league.ts and league-abi.ts are mirrored byte-for-byte into the game", () => {
    for (const f of ["league.ts", "league-abi.ts"]) {
      const a = fs.readFileSync(path.join(__dirname, "../client", f));
      const b = fs.readFileSync(path.join(__dirname, "../../game/src/chain/sdk", f));
      expect(a.equals(b), `${f} mirror differs`).to.eq(true);
    }
  });
});
