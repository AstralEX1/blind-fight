// The client SDK against the real BlindFight contract on the Hardhat FHEVM mock.
// HardhatPort implements ChainPort with ethers + the mock relayer; nothing in the SDK path is scripted.
// Covers: a full bot match, a full PvP match between two SDK clients (both seats submit every shared step, so the
// "another account already did it" reconciliation path runs), and a PvP draft that the SDK forces after the lock window.
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm, network } from "hardhat";
import { expect } from "chai";
import type { Hex } from "viem";
import { BlindFight, BlindFight__factory } from "../types";
import { BlindFightClient } from "../client/sdk";
import type { ChainPort, ClientOptions, EventMap, EventName, TxReceipt } from "../client/sdk";
import { CARDS, FactName, Kill, reportDomain, reportTypes } from "../client/blindfight";

const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << CARDS.factBits[n]), 0) });

/** FHE type is byte 30 of a handle; the mock user decrypt needs it. */
const typeOf = (h: string) => parseInt(h.slice(2 + 60, 2 + 62), 16);

class HardhatPort implements ChainPort {
  readonly address: Hex;
  private c: BlindFight;
  constructor(private signer: HardhatEthersSigner, contract: BlindFight) {
    this.address = signer.address as Hex;
    this.c = contract.connect(signer);
  }
  balance() {
    return ethers.provider.getBalance(this.address);
  }
  async gasPrice() {
    return (await ethers.provider.getFeeData()).maxFeePerGas ?? 1n;
  }
  latestBlock() {
    return ethers.provider.getBlockNumber();
  }
  async chainTime() {
    return (await ethers.provider.getBlock("latest"))!.timestamp;
  }
  async encrypt8(values: readonly number[]) {
    const inp = fhevm.createEncryptedInput(await this.c.getAddress(), this.address);
    for (const v of values) inp.add8(v);
    const e = await inp.encrypt();
    return { handles: e.handles.map((h) => ethers.hexlify(h) as Hex), proof: ethers.hexlify(e.inputProof) as Hex };
  }
  async send(fn: string, args: readonly unknown[]): Promise<Hex> {
    const f = (this.c as unknown as Record<string, (...a: unknown[]) => Promise<{ hash: string }>>)[fn];
    const tx = await f(...args);
    return tx.hash as Hex;
  }
  private parse(rc: { hash: string; blockNumber: number; logs: readonly { topics: readonly string[]; data: string }[] }): TxReceipt {
    const events = rc.logs.flatMap((l) => {
      try {
        const p = this.c.interface.parseLog({ topics: [...l.topics], data: l.data });
        if (!p) return [];
        const args: Record<string, unknown> = {};
        p.fragment.inputs.forEach((inp, i) => (args[inp.name] = p.args[i]));
        return [{ name: p.name, args }];
      } catch {
        return [];
      }
    });
    return { hash: rc.hash as Hex, blockNumber: rc.blockNumber, events };
  }
  async waitReceipt(hash: Hex): Promise<TxReceipt> {
    const rc = await ethers.provider.waitForTransaction(hash);
    if (!rc || rc.status !== 1) throw new Error(`tx reverted: ${hash}`);
    return this.parse(rc);
  }
  async receiptOf(hash: Hex) {
    const rc = await ethers.provider.getTransactionReceipt(hash);
    if (!rc) return null;
    return rc.status === 1 ? this.parse(rc) : ("reverted" as const);
  }
  async readAt<T>(block: number, fn: string, args: readonly unknown[]): Promise<T> {
    const f = (this.c as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[fn];
    return (await f(...args, { blockTag: block })) as T;
  }
  async matchesCreated(fromBlock: number) {
    const logs = await this.c.queryFilter(this.c.filters.MatchCreated(undefined, undefined, this.address), fromBlock);
    return logs.map((l) => ({ id: l.args[0] as bigint, block: l.blockNumber, hash: l.transactionHash as Hex }));
  }
  async signReport(matchId: bigint, round: number, winner: number, kh: Hex): Promise<Hex> {
    const { chainId } = await ethers.provider.getNetwork();
    const domain = reportDomain(Number(chainId), (await this.c.getAddress()) as Hex);
    return (await this.signer.signTypedData(domain, { FightReport: [...reportTypes.FightReport] }, { matchId, round, winner, killsHash: kh })) as Hex;
  }
  async userDecrypt(handles: readonly Hex[]) {
    const addr = await this.c.getAddress();
    const out: Record<string, bigint> = {};
    for (const h of handles) out[h] = BigInt(await fhevm.userDecryptEuint(typeOf(h) as never, h, addr, this.signer));
    return out;
  }
  async publicDecrypt(handles: readonly Hex[]) {
    const r = await fhevm.publicDecrypt([...handles]);
    const clearValues: Record<string, bigint> = {};
    for (const h of handles) clearValues[h] = BigInt(r.clearValues[h as `0x${string}`] as bigint | number | boolean);
    return { clearValues, proof: r.decryptionProof as Hex };
  }
  async aclStatus() {
    return { publicDecryptable: false, allowed: {} };
  }
}

const OPTS: ClientOptions = {
  pollMs: 5,
  sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
  policies: { tx: { maxAttempts: 3, delayMs: () => 1 }, decrypt: { deadlineMs: 30_000, delayMs: () => 5 } },
};

function watch(client: BlindFightClient) {
  const log: { name: EventName; payload: unknown }[] = [];
  client.onAny((name, payload) => log.push({ name, payload }));
  const of = <N extends EventName>(n: N) => log.filter((l) => l.name === n).map((l) => l.payload as EventMap[N]);
  const waitFor = <N extends EventName>(n: N, pred: (p: EventMap[N]) => boolean = () => true) =>
    new Promise<EventMap[N]>((res, rej) => {
      const hit = of(n).find(pred);
      if (hit) return res(hit);
      const t = setTimeout(() => rej(new Error(`timeout waiting for ${n}; failures: ${JSON.stringify(of("tx.failed"))}`)), 60_000);
      const un = client.on(n, (p) => {
        if (!pred(p)) return;
        clearTimeout(t);
        un();
        res(p);
      });
    });
  return { log, of, waitFor };
}

describe("BlindFightClient on the FHEVM mock (real contract)", function () {
  this.timeout(180_000);
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let c: BlindFight;

  before(async function () {
    if (!fhevm.isMock) this.skip();
    [, alice, bob] = await ethers.getSigners();
  });
  beforeEach(async () => {
    const f = (await ethers.getContractFactory("BlindFight")) as BlindFight__factory;
    c = (await f.deploy()) as BlindFight;
  });

  it("bot match end to end through the SDK reaches Settled with a verified outcome", async () => {
    const client = new BlindFightClient(new HardhatPort(alice, c), OPTS);
    const w = watch(client);
    client.createMatch();
    await w.waitFor("deals.secretReady");
    await w.waitFor("deals.publicReady");
    client.submitPick(1, 2);
    client.submitReport(1, 0, [K(0, "CLOSE", "VICTIM_AIR"), K(1, "WORLD"), K(0, "MELEE")]);
    client.submitPick(2, 1);
    client.submitReport(2, 1, [K(1, "LONG"), { killer: 0, facts: 0, selfOut: true }, K(1, "BLOCK")]);
    client.lockCurseBan(1);
    client.submitReport(3, 0, [K(0, "BLAST"), K(0, "REBOUND")]);
    client.submitReport(4, 1, [K(1, "CLOSE"), K(1, "WORLD")]);
    client.submitReport(5, 0, [K(0, "FLAWLESS"), K(0, "LONG")]);
    client.submitPick(6, 3);
    client.submitReport(6, 0, [K(0, "KILLER_AIR"), K(0, "CLOSE")]);
    client.finalize();
    const settled = await w.waitFor("settled");
    const bd = await w.waitFor("breakdown.ready");
    await client.whenIdle();

    expect(w.of("tx.failed"), JSON.stringify(w.of("tx.failed"))).to.have.length(0);
    const m = await c.getMatch(BigInt(client.matchId!));
    expect(Number(m.phase)).to.equal(4);
    expect(settled.verified).to.equal(true);
    expect(settled.outcome).to.equal(Number(m.outcome));
    expect(w.of("outcome.ready")[0]).to.deep.include({ outcome: settled.outcome, verified: false });
    expect(bd.bot).to.not.equal(null);
    // Seat A won fights 1, 3, 5, 6 (4 wins); total = rows + roundWin x wins.
    expect(bd.mine.total).to.equal(bd.mine.vulnPts + bd.mine.missionPts + bd.mine.bonus + CARDS.scoring.roundWin * 4);
    expect(w.of("card.ready").map((x) => x.category)).to.have.members(["vulnerability", "mission", "intrigue"]);
    expect(w.of("hint.ready")).to.have.length(6);
    expect(w.of("hint.ready").find((h) => h.round === 2)!.bits).to.deep.equal([]); // self-out is not a credited kill
    expect(w.of("curse.ready").map((x) => x.seat).sort()).to.deep.equal([0, 1]);
  });

  async function pvpPair() {
    const a = new BlindFightClient(new HardhatPort(alice, c), OPTS);
    const b = new BlindFightClient(new HardhatPort(bob, c), OPTS);
    const wa = watch(a);
    const wb = watch(b);
    a.createPvpMatch(bob.address as Hex);
    const created = await wa.waitFor("match.created");
    b.joinPvpMatch(created.matchId);
    await Promise.all([wa.waitFor("deals.publicReady"), wb.waitFor("deals.publicReady"), wa.waitFor("deals.secretReady"), wb.waitFor("deals.secretReady")]);
    return { a, b, wa, wb, id: BigInt(created.matchId) };
  }

  async function report(a: BlindFightClient, b: BlindFightClient, round: number, winner: 0 | 1 | 2, kills: Kill[]) {
    const sa = await a.signReport(round, winner, kills);
    const sb = await b.signReport(round, winner, kills);
    // Both seats submit the same signed report; the second is reconciled from contract state, not re-sent blindly.
    a.submitReport(round, winner, kills, { a: sa, b: sb });
    b.submitReport(round, winner, kills, { a: sa, b: sb });
  }

  it("PvP match between two SDK clients settles; each seat sees only its own rows", async () => {
    const { a, b, wa, wb, id } = await pvpPair();
    a.submitPick(1, 0);
    b.submitPick(1, 3);
    await report(a, b, 1, 0, [K(0, "CLOSE"), K(1, "WORLD"), K(0, "MELEE")]);
    a.submitPick(2, 1);
    b.submitPick(2, 2);
    await report(a, b, 2, 1, [K(1, "LONG"), K(1, "BLOCK")]);
    a.lockCurseBan(0);
    b.lockCurseBan(2);
    await Promise.all([wa.waitFor("curse.ready", (x) => x.seat === 1), wb.waitFor("curse.ready", (x) => x.seat === 0)]);
    await report(a, b, 3, 0, [K(0, "BLAST")]);
    await report(a, b, 4, 2, []);
    await report(a, b, 5, 1, [K(1, "FLAWLESS")]);
    a.submitPick(6, 3);
    b.submitPick(6, 0);
    await report(a, b, 6, 0, [K(0, "KILLER_AIR"), K(0, "CLOSE")]);
    a.finalize();
    b.finalize();
    const [sa, sb] = await Promise.all([wa.waitFor("settled"), wb.waitFor("settled")]);
    const [ba, bb] = await Promise.all([wa.waitFor("breakdown.ready"), wb.waitFor("breakdown.ready")]);
    await Promise.all([a.whenIdle(), b.whenIdle()]);

    expect(wa.of("tx.failed"), JSON.stringify(wa.of("tx.failed"))).to.have.length(0);
    expect(wb.of("tx.failed"), JSON.stringify(wb.of("tx.failed"))).to.have.length(0);
    const m = await c.getMatch(id);
    expect(Number(m.phase)).to.equal(4);
    expect(Number(m.reportsDone)).to.equal(6);
    expect(sa.outcome).to.equal(sb.outcome);
    expect(ba.bot).to.equal(null);
    expect(bb.bot).to.equal(null);
    // Seat A won fights 1, 3, 6; seat B won 2, 5; fight 4 was a draw.
    expect(ba.mine.total).to.equal(ba.mine.vulnPts + ba.mine.missionPts + ba.mine.bonus + CARDS.scoring.roundWin * 3);
    expect(bb.mine.total).to.equal(bb.mine.vulnPts + bb.mine.missionPts + bb.mine.bonus + CARDS.scoring.roundWin * 2);
    // Every pick and the final outcome mapped to the seat: A's "me" is B's "foe".
    const label = (o: number, seat: number) => (o === 0 ? "draw" : o === seat + 1 ? "me" : "foe");
    expect(wa.of("outcome.ready")[0].winner).to.equal(label(sa.outcome, 0));
    expect(wb.of("outcome.ready")[0].winner).to.equal(label(sb.outcome, 1));
    for (const w of [wa, wb]) expect(w.of("pick.resolved").map((p) => p.round)).to.deep.equal([1, 2, 6]);
    expect(wa.of("card.ready")).to.have.length(3);
    expect(wb.of("card.ready")).to.have.length(3);
  });

  it("PvP: a seat that does not pick is forced after the lock window by the waiting SDK", async () => {
    const { a, b, wa, id } = await pvpPair();
    a.submitPick(1, 1); // seat B never picks round 1
    await new Promise((r) => setTimeout(r, 300));
    expect(Number((await c.getMatch(id)).drafted) & 2).to.equal(0);
    await network.provider.send("evm_increaseTime", [125]);
    await network.provider.send("evm_mine");
    await wa.waitFor("pick.resolved", (p) => p.round === 1);
    await a.whenIdle();
    expect(Number((await c.getMatch(id)).drafted) & 2).to.equal(2);
    expect(wa.of("tx.failed")).to.have.length(0);
    void b;
  });
});
