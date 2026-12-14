// Real D5 events and ABI in the local FHEVM mock. Run with the sibling server dependencies installed.
import { expect } from "chai";
import { ethers, fhevm, network } from "hardhat";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, custom, type Abi, type Hex } from "viem";
import { isSecretRound, killsHash } from "../client/blindfight";
import { pvpWriteReader } from "../client/chain";
import { BlindFightClient, type ClientOptions } from "../client/sdk";
import { HardhatPort, watch } from "./helpers/hardhatPort";

const manifest = resolve(__dirname, "../../server/package.json");
const endpoint = "http://duel.invalid";
const options: ClientOptions = { cooperativePvp: true, pollMs: 20, cooperativeGraceMs: 3000 };
type Award = { season: string; result: string; delta: number; clanDelta: number; cups: number };

// Hardhat signs on its own chain ID. Adapt only the chain identity read for the Sepolia-only verifier.
// Every block, log, receipt and contract view comes unmodified from the in-process provider.
async function localReads<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (url !== endpoint || typeof init?.body !== "string") throw new Error("Only local D5 reads are allowed");
    const { id, method, params } = JSON.parse(init.body);
    if (!["eth_chainId", "eth_blockNumber", "eth_call", "eth_getLogs", "eth_getBlockByNumber", "eth_getTransactionReceipt"].includes(method))
      throw new Error("Unexpected method");
    const result = method === "eth_chainId" ? "0xaa36a7" : await network.provider.send(method, params);
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

describe("D5 match to league credit", function () {
  this.timeout(120_000);
  it("credits both absolute winner seats once from the contract's real six-round event history", async function () {
    if (!fhevm.isMock || network.name !== "hardhat" || !existsSync(manifest)) this.skip();
    const load = createRequire(manifest)("tsx/cjs/api").require;
    const { duelVerifier } = load("./src/duel-verifier.ts", manifest);
    const { DuelCredits } = load("./src/duel-credits.ts", manifest);
    const { League } = load("./src/league.ts", manifest);
    const [, alice, bob] = await ethers.getSigners();
    const game = await ethers.deployContract("BlindFight");
    await game.waitForDeployment();
    const contract = (await game.getAddress()) as Hex;
    const verifier = duelVerifier(endpoint, contract);
    const read = pvpWriteReader(createPublicClient({ transport: custom(network.provider) }), {
      contract, abi: JSON.parse(game.interface.formatJson()) as Abi,
    });
    const now = () => Date.UTC(2026, 11, 7);
    let credits: InstanceType<typeof DuelCredits>;
    const league = new League(":memory:", now, (db: unknown) => {
      credits = new DuelCredits(db, contract, verifier, now);
      return {};
    }, { legacyRanking: true }); // S6: pins the retired Cup ladder for historical D5 duel parity
    try {
      const players = [league.identify("local-a"), league.identify("local-b")];
      league.request(players[0], { op: "create", name: "North" });
      league.request(players[1], { op: "create", name: "South" });
      for (const winner of [1, 0] as const) {
        const fromBlock = await localReads(() => verifier.checkpoint());
        const pair = league.start(players).pair;
        const a = new BlindFightClient(new HardhatPort(alice, game), options);
        const b = new BlindFightClient(new HardhatPort(bob, game), options);
        const wa = watch(a), wb = watch(b);
        a.createPvpMatch(bob.address as Hex);
        const { matchId: id } = await wa.waitFor("match.created");
        b.joinPvpMatch(id);
        const { seed } = await wa.waitFor("deals.publicReady");
        await wb.waitFor("deals.publicReady");
        const reports = [];
        for (let round = 1; round <= 6; round++) {
          if (isSecretRound(round)) {
            a.submitPick(round, 0);
            b.submitPick(round, 1);
          }
          const words = [(winner << 15) | (1 << round), winner << 15];
          reports.push({ round, winner, killsHash: killsHash(words) });
          const sigs = { a: await a.signReport(round, winner, words), b: await b.signReport(round, winner, words) };
          a.submitReport(round, winner, words, sigs);
          b.submitReport(round, winner, words, sigs);
        }
        a.finalize();
        b.finalize();
        await Promise.all([wa, wb].map(w => w.waitFor("breakdown.ready")));
        await Promise.all([a.whenIdle(), b.whenIdle()]);
        const settled = wa.of("settled")[0];
        expect(settled.outcome).to.equal(winner + 1);
        const head = await ethers.provider.getBlockNumber();
        const receipt = await read(BigInt(id), "MatchSettled", head);
        expect(receipt?.hash === settled.hash).to.equal(true);
        for (const r of reports) {
          const accepted = await read(BigInt(id), "ReportAccepted", head, r.round);
          expect(accepted?.hash === wa.of("report.mined")[r.round - 1].hash).to.equal(true);
        }
        const evidence = { id, players: [alice.address, bob.address], seed, reports, fromBlock };
        expect(await localReads(() => verifier.verify(evidence))).to.equal(winner);
        const received: Award[][] = [];
        const notify = (_key: string, result: Award[]) => received.push(result);
        expect(credits.enqueue(pair, evidence, notify)).to.equal(true);
        await localReads(() => credits.poll(league));
        expect(credits.enqueue(pair, evidence, notify)).to.equal(false);
        expect(received).to.have.length(1);
        const [won, lost] = [received[0][winner], received[0][1 - winner]];
        expect(won).to.include({ season: "2026-12", result: "win", delta: 10, clanDelta: 10 });
        expect(lost).to.include({ result: "loss", delta: winner === 1 ? 0 : -6, clanDelta: winner === 1 ? 0 : -6 });
      }
      expect(players.map(p => league.profile(p).cups)).to.deep.equal([10, 4]);
    } finally {
      league.close();
    }
  });
});
