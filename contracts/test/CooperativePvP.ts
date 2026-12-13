// Two independent SDKs against a fresh D5 on the in-process FHEVM mock. No public RPC.
import { expect } from "chai";
import { ethers, fhevm, network } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { createPublicClient, custom, type Abi, type Hex } from "viem";
import { isSecretRound, type Kill } from "../client/blindfight";
import { pvpWriteReader } from "../client/chain";
import { BlindFightClient, type ChainPort, type ClientOptions } from "../client/sdk";
import type { BlindFight, BlindFight__factory } from "../types";
import { HardhatPort, watch } from "./helpers/hardhatPort";

const opts: ClientOptions = {
  cooperativePvp: true, cooperativeGraceMs: 3_000, pollMs: 20,
  policies: { tx: { maxAttempts: 2, delayMs: () => 5 }, decrypt: { deadlineMs: 30_000, delayMs: () => 10 } },
};
const kills: Kill[] = [
  { killer: 1, facts: 0 }, { killer: 0, facts: 1023 }, { killer: 0, facts: 0, selfOut: true }, { killer: 1, facts: 1023 },
];
const sent = (w: ReturnType<typeof watch>) => w.of("tx.progress").filter(t => t.status === "submitted").map(t => t.operation);
async function advance(seconds: number) {
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
}

class DelayedPort extends HardhatPort {
  hidden?: Hex;
  async receiptOf(hash: Hex) {
    return hash === this.hidden ? null : super.receiptOf(hash);
  }
}

describe("D5 opt-in cooperative PvP", function () {
  this.timeout(120_000);
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner;
  let seats: readonly [Hex, Hex];
  let game: BlindFight;
  before(async function () {
    if (!fhevm.isMock) this.skip();
    [, alice, bob] = await ethers.getSigners();
    seats = [alice.address as Hex, bob.address as Hex];
  });
  beforeEach(async () => {
    const factory = await ethers.getContractFactory("BlindFight") as BlindFight__factory;
    game = await factory.deploy() as BlindFight;
  });

  async function pair(grace = opts.cooperativeGraceMs) {
    const port = new DelayedPort(bob, game);
    const a = new BlindFightClient(new HardhatPort(alice, game), opts);
    const b = new BlindFightClient(port, { ...opts, cooperativeGraceMs: grace });
    const wa = watch(a), wb = watch(b);
    a.createPvpMatch(seats[1]);
    const { matchId: id } = await wa.waitFor("match.created");
    expect(await b.verifyPvpMatch(id, seats, "waiting")).to.equal(true);
    expect(await b.verifyPvpMatch(id, [seats[1], seats[0]], "waiting")).to.equal(false);
    expect(await b.verifyPvpMatch(id, seats, "active")).to.equal(false);
    b.joinPvpMatch(id);
    await Promise.all([wa, wb].flatMap(w => [w.waitFor("deals.secretReady"), w.waitFor("deals.publicReady")]));
    for (const client of [a, b]) expect(await client.verifyPvpMatch(id, seats, "active")).to.equal(true);
    return { id, a, b, wa, wb, port };
  }

  async function sign(a: BlindFightClient, b: BlindFightClient, round: number) {
    return { a: await a.signReport(round, 1, kills), b: await b.signReport(round, 1, kills) };
  }

  async function firstDraft(grace?: number) {
    const match = await pair(grace);
    for (const c of [match.a, match.b]) c.submitPick(1, 1);
    await Promise.all([match.wa.waitFor("pick.resolved"), match.wb.waitFor("pick.resolved")]);
    return match;
  }

  it("requires 65 seconds for the opening draft and keeps pre-pair cancellation final", async () => {
    const { a, b, id, port } = await pair();
    await Promise.all([a.whenIdle(), b.whenIdle()]);
    const opened = Number((await game.getMatch(id)).openedAt);
    port.chainTime = async () => opened + 55;
    expect(await b.verifyPvpMatch(id, seats, "active")).to.equal(true);
    port.chainTime = async () => opened + 56;
    expect(await b.verifyPvpMatch(id, seats, "active")).to.equal(false);
    port.chainTime = async () => opened;
    b.cancelPending();
    expect(await b.verifyPvpMatch(id, seats, "active")).to.equal(false);
    const fresh = new BlindFightClient(new HardhatPort(alice, game), opts);
    fresh.cancelPending();
    fresh.cancelPending();
    expect(fresh.createPvpMatch(seats[1]).jobId).to.equal(null);
    expect(fresh.jobs()).to.have.length(0);
  });

  it("stops sponsorship after a listener cancels and stops a write after a sponsor has started", async () => {
    for (const cancelBefore of [true, false]) {
      const port: ChainPort = new HardhatPort(alice, game);
      let calls = 0, attempts = 0;
      port.balance = async () => 0n;
      port.gasPrice = async () => 1n;
      port.send = async () => { attempts++; throw new Error("unexpected send"); };
      const client = new BlindFightClient(port, {
        ...opts, funder: async () => { calls++; client.cancelPending(); },
      });
      if (cancelBefore) client.once("funding.requested", () => client.cancelPending());
      client.createPvpMatch(seats[1]);
      await client.whenIdle();
      expect(calls).to.equal(cancelBefore ? 0 : 1);
      expect(attempts).to.equal(0);
    }
  });

  it("checks consent again after a port estimate, before wallet handoff", async () => {
    const port: ChainPort = new HardhatPort(alice, game);
    const client = new BlindFightClient(port, opts);
    let estimates = 0, writes = 0;
    port.send = async (_fn, _args, o) => {
      estimates++;
      await Promise.resolve();
      client.cancelPending();
      o?.beforeSend?.();
      writes++;
      throw new Error("unexpected wallet write");
    };
    client.createPvpMatch(seats[1]);
    await client.whenIdle();
    expect([estimates, writes]).to.deep.equal([1, 0]);
  });

  it("recovers a submitted creation after cancellation without new funding or a new send", async () => {
    const port = new HardhatPort(alice, game);
    let sponsors = 0;
    const client = new BlindFightClient(port, { ...opts, funder: async () => { sponsors++; } });
    const w = watch(client);
    port.waitReceipt = async () => {
      client.cancelPending();
      port.balance = async () => 0n;
      throw new Error("receipt briefly unavailable");
    };
    client.createPvpMatch(seats[1]);
    await client.whenIdle();
    expect(sponsors).to.equal(0);
    expect(sent(w)).to.deep.equal(["createPvP"]);
    expect(w.of("match.created")).to.have.length(1);
    expect(w.of("tx.progress").map(e => e.status)).to.deep.equal(["submitted", "unknown", "confirmed"]);
  });

  it("never forces another player's pick after cancellation during the deadline read", async () => {
    const { a, b, wb, port, id } = await pair();
    await Promise.all([a.whenIdle(), b.whenIdle()]);
    const opened = Number((await game.getMatch(id)).openedAt);
    let forces = 0;
    const send = port.send.bind(port);
    port.send = async (fn, args, o) => { if (fn === "forceLock") forces++; return send(fn, args, o); };
    port.chainTime = async () => { b.cancelPending(); return opened + 121; };
    b.submitPick(1, 1);
    await b.whenIdle();
    expect(wb.of("pick.mined")).to.have.length(1);
    expect(wb.of("pick.resolved")).to.have.length(0);
    expect(forces).to.equal(0);
  });

  it("cancels B's takeover and A's queued pick but observes A's already submitted report", async () => {
    const { a, b, wa, wb, port, id } = await firstDraft(60_000);
    const sigs = await sign(a, b, 1);
    const opened = Number((await game.getMatch(id)).openedAt);
    port.chainTime = async () => { b.cancelPending(); return opened + 590; };
    b.submitReport(1, 1, kills, sigs);
    await b.whenIdle();
    expect(sent(wb)).not.to.include("report");
    expect(wb.of("report.mined")).to.have.length(0);
    a.on("tx.progress", p => {
      if (p.operation === "report" && p.status === "submitted") a.cancelPending();
    });
    a.submitReport(1, 1, kills, sigs);
    a.submitPick(2, 1);
    await a.whenIdle();
    expect(wa.of("report.mined").map(e => e.round)).to.deep.equal([1]);
    expect(wa.of("pick.sent").map(e => e.round)).to.deep.equal([1]);
    expect(wa.of("tx.progress").filter(e => e.operation === "report").map(e => e.status))
      .to.deep.equal(["submitted", "confirmed"]);
    expect((await game.getMatch(id)).reportsDone).to.equal(1n);
  });

  it("checks identity, exact match, D5, phase and chain deadlines before joining or playing", async () => {
    const port = new HardhatPort(alice, game);
    const enc = await port.encrypt8([1, 2, 3, 4, 5]);
    await port.waitReceipt(await port.send("createPvP", [seats[1], enc.handles, enc.proof]));
    const guest = new BlindFightClient(new HardhatPort(bob, game), opts);
    const id = String(await game.matchCount());
    expect(await guest.verifyPvpMatch(id, seats, "waiting")).to.equal(true);
    for (const invalid of ["0", "01", "-1", "1.2", "0x1", "999", (1n << 256n).toString()]) {
      expect(await guest.verifyPvpMatch(invalid, seats, "waiting")).to.equal(false);
    }
    for (const rival of [seats[1], ethers.ZeroAddress as Hex, "0x01" as Hex, (await ethers.getSigners())[3].address as Hex]) {
      expect(await guest.verifyPvpMatch(id, [rival, seats[1]], "waiting")).to.equal(false);
    }
    const stale = new HardhatPort(bob, game);
    const read = stale.readAt.bind(stale);
    stale.readAt = async <T>(block: number, fn: string, args: readonly unknown[]) =>
      fn === "RULESET_VERSION" ? 4 as T : read<T>(block, fn, args);
    expect(await new BlindFightClient(stale, opts).verifyPvpMatch(id, seats, "waiting")).to.equal(false);
    await advance(601);
    expect(await guest.verifyPvpMatch(id, seats, "waiting")).to.equal(false);
    const m = await pair();
    expect(await m.b.verifyPvpMatch(id, seats, "waiting")).to.equal(false);
    expect(await m.b.verifyPvpMatch(m.id, seats, "waiting")).to.equal(false);
    await Promise.all([m.a.whenIdle(), m.b.whenIdle()]);
    await advance(121);
    expect(await m.a.verifyPvpMatch(m.id, seats, "active")).to.equal(false);
  });

  it("settles once with ten individual locks, one copy of each shared write, and real receipts on both seats", async () => {
    const { a, b, wa, wb, id } = await pair();
    for (let r = 1; r <= 6; r++) {
      if (isSecretRound(r)) { a.submitPick(r, 0); b.submitPick(r, 1); }
      const sigs = await sign(a, b, r);
      // Queue B first so an ordinary race to submit would be visible in the count.
      b.submitReport(r, 1, kills, sigs);
      a.submitReport(r, 1, kills, sigs);
    }
    b.finalize();
    a.finalize();
    await Promise.all([wa, wb].map(w => w.waitFor("breakdown.ready")));
    await Promise.all([a.whenIdle(), b.whenIdle()]);
    expect(await b.verifyPvpMatch(id, seats, "active")).to.equal(false);
    expect(sent(wb)).to.deep.equal(["joinPvP", ...Array(5).fill("lockPick")]);
    expect(sent(wa)).to.have.length(17);
    for (const step of ["publishPublicDeals", "prepareScore", "finalize", "settle", "discloseBreakdown"]) {
      expect(sent(wa).filter(name => name === step)).to.have.length(1);
    }
    for (const event of ["deals.publicVerified", "report.mined", "final.mined", "settled"] as const) {
      const onA = wa.of(event).map(e => e.hash);
      expect(onA).to.have.length(event === "report.mined" ? 6 : 1);
      expect(onA.every(h => h !== ethers.ZeroHash)).to.equal(true);
      expect(wb.of(event).map(e => e.hash)).to.deep.equal(onA);
    }
    for (const w of [wa, wb]) {
      expect(w.of("tx.failed")).to.have.length(0);
      expect(w.of("pick.resolved").map(p => p.round)).to.deep.equal([1, 2, 4, 5, 6]);
      expect(w.of("report.mined").map(p => p.round)).to.deep.equal([1, 2, 3, 4, 5, 6]);
      const hints = w.of("hint.ready");
      expect(hints).to.have.length(6);
      for (const h of hints) expect(h.bits).to.deep.equal(w === wa ? [true] : [false, true]);
      expect(w.of("breakdown.ready")[0].bot).to.equal(null);
      expect(w.of("settled")[0].verified).to.equal(true);
      expect(w.of("settled")[0].outcome).to.equal(Number((await game.getMatch(id)).outcome));
    }
    // Exercise the shipped viem event filter on the in-process provider as well as the ethers adapter.
    const transport = custom(network.provider);
    const client = createPublicClient({ transport });
    const contract = await game.getAddress() as Hex;
    const abi = JSON.parse(game.interface.formatJson()) as Abi;
    const read = pvpWriteReader(client, { contract, abi });
    const head = await ethers.provider.getBlockNumber();
    const first = wa.of("report.mined")[0];
    expect(await read(BigInt(id), "ReportAccepted", head, 1)).to.deep.equal({ hash: first.hash, block: first.block });
    expect(await read(BigInt(id), "ReportAccepted", first.block - 1, 1)).to.equal(null);
    expect(await read(BigInt(id), "ReportAccepted", head, 7)).to.equal(null);
    expect(await read(BigInt(id) + 1n, "ReportAccepted", head, 1)).to.equal(null);
    const other = pvpWriteReader(client, { contract: seats[0], abi });
    expect(await other(BigInt(id), "ReportAccepted", head, 1)).to.equal(null);
  });

  it("takes over after bounded grace when A stops after signing", async () => {
    const { a, b, wa, wb, id } = await firstDraft(400);
    expect(await a.verifyPvpMatch(id, seats, "active")).to.equal(false);
    const sigs = await sign(a, b, 1);
    const start = Date.now();
    b.submitReport(1, 1, kills, sigs);
    const confirmed = await wb.waitFor("report.mined");
    expect(Date.now() - start).to.be.greaterThanOrEqual(400);
    a.submitReport(1, 1, kills, sigs);
    expect((await wa.waitFor("report.mined")).hash).to.equal(confirmed.hash);
    expect(sent(wa)).not.to.include("report");
    expect(sent(wb).filter(name => name === "report")).to.have.length(1);
    await Promise.all([a.whenIdle(), b.whenIdle()]);
  });

  it("does not spend the grace period when the report deadline is close", async () => {
    const { a, b, wb } = await firstDraft(30_000);
    const sigs = await sign(a, b, 1);
    await advance(580);
    const start = Date.now();
    b.submitReport(1, 1, kills, sigs);
    await wb.waitFor("report.mined");
    expect(Date.now() - start).to.be.lessThan(15_000);
    await Promise.all([a.whenIdle(), b.whenIdle()]);
  });

  it("a changed report cannot reuse an observed round or produce a private answer", async () => {
    const { a, b, wa, wb } = await firstDraft();
    const sigs = await sign(a, b, 1);
    a.submitReport(1, 1, kills, sigs);
    await wa.waitFor("report.mined");
    b.submitReport(1, 1, [...kills].reverse(), sigs);
    await wb.waitFor("tx.failed", f => f.label === "report r1");
    expect(wb.of("report.mined")).to.have.length(0);
    expect(wb.of("hint.ready")).to.have.length(0);
    expect(sent(wb)).not.to.include("report");
    await Promise.all([a.whenIdle(), b.whenIdle()]);
  });

  it("retries a missing event receipt without inventing a hash, resending, or exposing an early hint", async () => {
    const { a, b, wa, wb, port } = await firstDraft();
    const sigs = await sign(a, b, 1);
    a.submitReport(1, 1, kills, sigs);
    const mined = await wa.waitFor("report.mined");
    port.hidden = mined.hash;
    b.submitReport(1, 1, kills, sigs);
    const failure = await wb.waitFor("tx.failed", f => f.label === "report r1");
    expect(wb.of("report.mined")).to.have.length(0);
    expect(wb.of("hint.ready")).to.have.length(0);
    port.hidden = undefined;
    // Resume immediately in the event turn, before the serial pump can mark itself stalled.
    expect(b.retry(failure.jobId!)).to.equal(true);
    expect((await wb.waitFor("report.mined")).hash).to.equal(mined.hash);
    await wb.waitFor("hint.ready");
    expect(sent(wb)).not.to.include("report");
    await Promise.all([a.whenIdle(), b.whenIdle()]);
  });
});
