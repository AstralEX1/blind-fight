// Unit tests of the client SDK (client/sdk.ts, queue.ts, events.ts, burner.ts) against a fake ChainPort.
// No chain, no FHE: every on-chain value is scripted in FakeChain.
import { expect } from "chai";
import type { Hex } from "viem";
import { BlindFightClient } from "../client/sdk";
import type { ChainPort, ClientOptions, EventMap, EventName, TxReceipt } from "../client/sdk";
import { BURNER_STORAGE_KEY, MemoryStore, loadBurner } from "../client/burner";
import { CARDS, FactName, Kill, maskPick, publicDeals, secretPools } from "../client/blindfight";

const MATCH_ID = 7n;
const PADS: [number, number, number] = [10, 20, 30];
const SECRET_SEED = 0x00a1b2c3;
const PUBLIC_SEED = 123456;
const ZERO32 = ("0x" + "0".repeat(64)) as Hex;

const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << CARDS.factBits[n]), 0) });

class FakeChain implements ChainPort {
  readonly address = "0x00000000000000000000000000000000000000b1" as Hex;
  sent: { fn: string; args: readonly unknown[] }[] = [];
  /** fn -> remaining failures of send(); Infinity = always fails. */
  failSend = new Map<string, number>();
  failUserDecrypt = 0;
  failPublicDecrypt = 0;
  userDecryptCalls = 0;
  /** hint mask by round; undefined = zero handle (no hint). */
  hints = new Map<number, number>();
  balance_ = 5n;
  private handles = new Map<string, Hex>();
  private values = new Map<string, bigint>();
  private block = 100;
  private txs = new Map<string, string>();

  /** Stable handle for a name; `v` registers its clear value. */
  h(name: string, v?: number): Hex {
    if (!this.handles.has(name)) this.handles.set(name, ("0x" + (this.handles.size + 1).toString(16).padStart(64, "0")) as Hex);
    const hex = this.handles.get(name)!;
    if (v !== undefined) this.values.set(hex, BigInt(v));
    return hex;
  }

  constructor(private burnedMission = 255) {
    this.h("secretSeed", SECRET_SEED);
    this.h("publicSeed", PUBLIC_SEED);
    this.h("burnedMission", burnedMission);
    this.h("botStyle", 2);
    this.h("burnedIntrigue", 255);
    this.h("outcome", 1);
    this.h("my.vuln", 3);
    this.h("my.mission", 1);
    this.h("my.intrigue", 255);
    this.h("bot.curse", 2);
    this.h("my.curse", 0);
    for (const [i, n] of ["total", "vulnPts", "missionPts", "bonus", "paidHitsOn"].entries()) {
      this.h(`my.${n}`, 10 + i);
      this.h(`bot.${n}`, 20 + i);
    }
    this.h("bot.vuln", 4);
    this.h("bot.mission", 5);
    this.h("bot.intrigue", 6);
  }

  async balance() {
    return this.balance_;
  }
  async encrypt8(values: readonly number[]) {
    expect(values).to.deep.equal(PADS);
    return { handles: values.map((_, i) => this.h(`pad${i}`)), proof: "0xabcd" as Hex };
  }
  async send(fn: string, args: readonly unknown[]): Promise<Hex> {
    const left = this.failSend.get(fn);
    if (left !== undefined && left > 0) {
      this.failSend.set(fn, left - 1);
      throw new Error(`rpc error on ${fn}`);
    }
    this.sent.push({ fn, args });
    const hash = ("0x" + this.sent.length.toString(16).padStart(64, "0")) as Hex;
    this.txs.set(hash, fn);
    return hash;
  }
  async waitReceipt(hash: Hex): Promise<TxReceipt> {
    this.block++;
    const fn = this.txs.get(hash);
    const events = fn === "createBotMatch" ? [{ name: "MatchCreated", args: { id: MATCH_ID, mode: 1, seatA: this.address, seatB: ZERO32 } }] : [];
    return { hash, blockNumber: this.block, events };
  }
  async readAt<T>(_block: number, fn: string, args: readonly unknown[]): Promise<T> {
    const out = (() => {
      switch (fn) {
        case "getMatch":
          return {
            secretSeed: this.h("secretSeed"),
            publicSeed: this.h("publicSeed"),
            burnedMission: this.h("burnedMission"),
            burnedIntrigue: this.h("burnedIntrigue"),
            botStyle: this.h("botStyle"),
            outcomeHandle: this.h("outcome"),
          };
        case "getSeat": {
          const p = args[1] === 0 ? "my" : "bot";
          return {
            vulnCard: this.h(`${p}.vuln`),
            missionCard: this.h(`${p}.mission`),
            intrigueCard: this.h(`${p}.intrigue`),
            curseSlot: this.h(`${p}.curse`),
            vulnPts: this.h(`${p}.vulnPts`),
            missionPts: this.h(`${p}.missionPts`),
            bonus: this.h(`${p}.bonus`),
            total: this.h(`${p}.total`),
            paidHitsOn: this.h(`${p}.paidHitsOn`),
          };
        }
        case "hintOf": {
          const round = Number(args[1]);
          return this.hints.has(round) ? this.h(`hint${round}`, this.hints.get(round)) : ZERO32;
        }
        case "upgradePool":
          return publicDeals(PUBLIC_SEED).upgrade3;
        default:
          throw new Error(`unexpected read ${fn}`);
      }
    })();
    return out as T;
  }
  async userDecrypt(handles: readonly Hex[]) {
    this.userDecryptCalls++;
    if (this.failUserDecrypt > 0) {
      this.failUserDecrypt--;
      throw new Error("coprocessor lag");
    }
    return Object.fromEntries(handles.map((x) => [x, this.values.get(x)!]));
  }
  async publicDecrypt(handles: readonly Hex[]) {
    if (this.failPublicDecrypt > 0) {
      this.failPublicDecrypt--;
      throw new Error("relayer down");
    }
    return { clearValues: Object.fromEntries(handles.map((x) => [x, this.values.get(x)!])), proof: "0x03deadbeef" as Hex };
  }
  async aclStatus(handle: Hex, addresses: readonly Hex[]) {
    return { publicDecryptable: true, allowed: Object.fromEntries(addresses.map((a) => [a, true])) };
  }
}

const FAST: ClientOptions = {
  pads: () => [...PADS],
  sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 2))),
  policies: {
    tx: { maxAttempts: 3, delayMs: () => 1 },
    decrypt: { deadlineMs: 5_000, delayMs: () => 1 },
  },
};

type Logged = { name: EventName; payload: unknown };
function setup(chain = new FakeChain(), opts: ClientOptions = FAST) {
  const client = new BlindFightClient(chain, opts);
  const log: Logged[] = [];
  client.onAny((name, payload) => log.push({ name, payload }));
  const names = () => log.map((l) => l.name);
  const of = <K extends EventName>(n: K) => log.filter((l) => l.name === n).map((l) => l.payload as EventMap[K]);
  const waitFor = (n: EventName) =>
    new Promise<void>((res) => {
      if (log.some((l) => l.name === n)) return res();
      client.once(n, () => res());
    });
  return { chain, client, log, names, of, waitFor };
}

/** Plays a full bot match the way the game does. */
async function playMatch(s: ReturnType<typeof setup>) {
  const { client } = s;
  client.prewarm();
  client.createMatch();
  await s.waitFor("deals.secretReady");
  await s.waitFor("deals.publicReady");
  client.submitPick(1, 2);
  client.submitReport(1, 0, [K(0, "CLOSE", "VICTIM_AIR"), K(1, "WORLD"), K(0, "MELEE", "CLOSE")]);
  client.submitPick(2, 1);
  client.submitReport(2, 1, [K(1, "LONG"), K(1, "BLOCK")]);
  client.lockCurseBan(1);
  client.submitReport(3, 0, []);
  client.submitReport(4, 1, [K(1, "CLOSE")]);
  client.submitReport(5, 0, [K(0, "FLAWLESS")]);
  client.submitPick(6, 3);
  client.submitReport(6, 1, [K(1, "WORLD")]);
  client.finalize();
}

const before = (names: EventName[], a: string, b: string) => {
  const i = names.indexOf(a as EventName);
  const j = names.indexOf(b as EventName);
  expect(i, `${a} missing`).to.be.greaterThan(-1);
  expect(j, `${b} missing`).to.be.greaterThan(-1);
  expect(i, `${a} before ${b}`).to.be.lessThan(j);
};

describe("BlindFightClient (fake ChainPort)", function () {
  it("bot match happy path: tx order, event order, payloads", async () => {
    const s = setup();
    s.chain.hints.set(1, 0b001).set(3, 0b000);
    await playMatch(s);
    await s.client.whenIdle();

    expect(s.chain.sent.map((x) => x.fn)).to.deep.equal([
      "createBotMatch",
      "publishPublicDeals",
      "draft", // r1
      "report",
      "draft", // r2
      "report",
      "lockCurseBan",
      "report",
      "report",
      "report",
      "draft", // r6
      "prepareScore",
      "report",
      "finalize",
      "discloseBreakdown",
      "settle",
    ]);
    // Arguments: pad-masked picks, kill words, match id on every call.
    const drafts = s.chain.sent.filter((x) => x.fn === "draft");
    expect(drafts.map((d) => d.args[2])).to.deep.equal([maskPick(2, PADS[0]), maskPick(1, PADS[1]), maskPick(3, PADS[2])]);
    expect(drafts.map((d) => d.args[1])).to.deep.equal([1, 2, 6]);
    const reports = s.chain.sent.filter((x) => x.fn === "report");
    expect(reports.map((r) => r.args[1])).to.deep.equal([1, 2, 3, 4, 5, 6]);
    expect((reports[0].args[3] as number[]).length).to.equal(3);
    for (const t of s.chain.sent.filter((x) => x.fn !== "createBotMatch")) expect(t.args[0]).to.equal(MATCH_ID);

    const n = s.names();
    for (const [a, b] of [
      ["session.ready", "match.created"],
      ["match.setupSent", "match.created"],
      ["match.created", "deals.secretReady"],
      ["match.created", "deals.publicReady"],
      ["deals.publicReady", "deals.publicVerified"],
      ["pick.queued", "pick.sent"],
      ["pick.sent", "pick.mined"],
      ["pick.mined", "card.ready"],
      ["report.sent", "report.mined"],
      ["report.mined", "hint.ready"],
      ["burn.revealed", "botStyle.ready"],
      ["final.sent", "final.mined"],
      ["final.mined", "outcome.ready"],
      ["outcome.ready", "settled"],
    ] as const)
      before(n, a, b);
    expect(n).to.not.include("tx.failed");
    expect(n).to.not.include("tx.retry");
    expect(n).to.not.include("decrypt.retry");

    expect(s.of("session.ready")[0]).to.deep.include({ address: s.chain.address, funded: true });
    expect(s.of("match.created")[0].matchId).to.equal("7");
    const pools = secretPools(SECRET_SEED);
    const sec = s.of("deals.secretReady")[0];
    expect(sec.vuln.map((c) => c.index)).to.deep.equal(pools.vulnerability);
    expect(sec.mission).to.have.length(4);
    expect(sec.intrigue).to.have.length(4);
    expect(sec.vuln[0].id).to.equal(CARDS.ids.vulnerability[pools.vulnerability[0]]);
    const pub = s.of("deals.publicReady")[0];
    expect(pub.upgrade3.map((c) => c.index)).to.deep.equal(publicDeals(PUBLIC_SEED).upgrade3);
    expect(pub.curse).to.have.length(3);

    // Cards
    const cards = s.of("card.ready");
    expect(cards.map((c) => c.category)).to.have.members(["vulnerability", "mission", "intrigue"]);
    expect(cards.find((c) => c.category === "mission")).to.deep.include({ replacement: false });
    expect(cards.find((c) => c.category === "intrigue")!.card).to.equal(null); // 255 = burned
    expect(s.of("burn.revealed").map((b) => [b.round, b.category, b.card])).to.deep.include.members([
      [2, "mission", null],
      [6, "intrigue", null],
    ]);
    expect(s.of("botStyle.ready")[0]).to.deep.equal({ style: CARDS.styles[2], index: 2 });

    // Hints: own kills only, in kill order. Round 1 mask 0b001 -> kill 0 hit, kill 2 did not. Round 2: zero handle.
    const hints = s.of("hint.ready");
    expect(hints).to.have.length(6);
    expect(hints.find((h) => h.round === 1)!.bits).to.deep.equal([true, false]);
    expect(hints.find((h) => h.round === 2)!.bits).to.deep.equal([]); // no own kills
    expect(hints.find((h) => h.round === 5)!.bits).to.deep.equal([false]);

    // Curse: both seats, public deal card
    const curses = s.of("curse.ready");
    expect(curses.map((c) => [c.seat, c.slot])).to.deep.equal([[0, 0], [1, 2]]);
    expect(curses[1].card.index).to.equal(publicDeals(PUBLIC_SEED).curse[2]);

    expect(s.of("outcome.ready")[0]).to.deep.equal({ outcome: 1, winner: "me", signatures: 3 });
    const bd = s.of("breakdown.ready")[0];
    expect(bd.mine).to.deep.equal({ total: 10, vulnPts: 11, missionPts: 12, bonus: 13, paidHitsOn: 14 });
    expect(bd.bot.total).to.equal(20);
    expect(bd.bot.cards.vulnerability.index).to.equal(4);
    expect(bd.bot.cards.intrigue!.index).to.equal(6);
    expect(s.of("settled")[0].outcome).to.equal(1);
    expect(s.client.jobs().every((j) => j.status === "done")).to.equal(true);
  });

  it("replacement flag is set when a Mission was burned", async () => {
    const s = setup(new FakeChain(1));
    await playMatch(s);
    await s.client.whenIdle();
    const m = s.of("card.ready").find((c) => c.category === "mission")!;
    expect(m.replacement).to.equal(true);
    expect(s.of("burn.revealed").find((b) => b.round === 2)!.card).to.deep.include({ index: 1 });
  });

  it("holds out-of-order commands and releases them in contract order", async () => {
    const s = setup();
    s.client.createMatch();
    // The game submits the report before the pick: the SDK must still send draft(1) first.
    s.client.submitReport(1, 0, []);
    s.client.submitPick(1, 0);
    await s.client.whenIdle();
    const fns = s.chain.sent.map((x) => x.fn);
    expect(fns.indexOf("draft")).to.be.greaterThan(-1);
    expect(fns.indexOf("draft")).to.be.lessThan(fns.indexOf("report"));
  });

  it("a tx that fails once emits tx.retry, then mines", async () => {
    const s = setup();
    s.chain.failSend.set("draft", 1);
    s.client.createMatch();
    s.client.submitPick(1, 1);
    await s.client.whenIdle();
    const retries = s.of("tx.retry");
    expect(retries).to.have.length(1);
    expect(retries[0]).to.deep.include({ label: "draft r1", attempt: 1, maxAttempts: 3 });
    expect(retries[0].reason).to.contain("rpc error on draft");
    before(s.names(), "tx.retry", "pick.mined");
    expect(s.names()).to.not.include("tx.failed");
    expect(s.of("pick.mined")).to.have.length(1);
    expect(s.client.jobs().find((j) => j.label === "draft r1")).to.deep.include({ status: "done", attempts: 2 });
  });

  it("a tx that fails for good emits tx.failed, stalls later jobs, and retry(jobId) recovers", async () => {
    const s = setup();
    s.client.createMatch();
    await s.waitFor("deals.publicReady");
    s.chain.failSend.set("report", Infinity);
    s.client.submitPick(1, 1);
    s.client.submitReport(1, 0, [K(0, "CLOSE")]);
    s.client.submitPick(2, 2);
    s.client.submitReport(2, 0, []);
    await s.client.whenIdle();

    const failed = s.of("tx.failed");
    expect(failed).to.have.length(1);
    expect(failed[0]).to.deep.include({ label: "report r1", kind: "tx" });
    expect(failed[0].jobId).to.be.a("string");
    expect(s.of("tx.retry")).to.have.length(2); // attempts 1 and 2 retried, 3rd failed for good
    expect(s.chain.sent.some((x) => x.fn === "report")).to.equal(false);
    // Later jobs (draft r2, report r2) must not overtake the failed report.
    expect(s.chain.sent.filter((x) => x.fn === "draft")).to.have.length(1);
    expect(s.client.jobs().find((j) => j.id === failed[0].jobId)!.status).to.equal("failed");

    s.chain.failSend.delete("report");
    expect(s.client.retry(failed[0].jobId!)).to.equal(true);
    expect(s.client.retry("nope")).to.equal(false);
    await s.client.whenIdle();
    expect(s.of("report.mined").map((r) => r.round)).to.deep.equal([1, 2]);
    expect(s.chain.sent.map((x) => x.fn).slice(-3)).to.deep.equal(["report", "draft", "report"]);
    expect(s.client.retry(failed[0].jobId!)).to.equal(false); // already done
  });

  it("a decrypt that fails N times emits decrypt.retry, then hint.ready", async () => {
    const s = setup();
    s.chain.hints.set(1, 0b11);
    s.client.createMatch();
    await s.client.whenIdle();
    s.client.submitPick(1, 0);
    await s.waitFor("card.ready"); // card decrypt done: the next 3 user decrypts are the hint's
    s.chain.failUserDecrypt = 3;
    s.client.submitReport(1, 0, [K(0, "CLOSE"), K(0, "LONG")]);
    await s.client.whenIdle();
    const retries = s.of("decrypt.retry");
    expect(retries).to.have.length(3);
    expect(retries.every((r) => r.label === "hint")).to.equal(true);
    expect(retries[0].reason).to.contain("coprocessor lag");
    expect(retries.map((r) => r.attempt).slice(0, 3)).to.deep.equal([1, 2, 3]);
    expect(s.of("hint.ready")).to.deep.equal([{ round: 1, bits: [true, true], mask: 3 }]);
    expect(s.names()).to.not.include("tx.failed");
    // The tx queue was not blocked: the report was mined while decrypts were retrying.
    expect(s.of("report.mined")).to.have.length(1);
  });

  it("a decrypt that exhausts its budget reports tx.failed (kind decrypt) and can be retried", async () => {
    const s = setup(new FakeChain(), { ...FAST, policies: { ...FAST.policies, decrypt: { deadlineMs: 40, delayMs: () => 10 } } });
    s.chain.failPublicDecrypt = 1e9;
    s.client.createMatch();
    await s.client.whenIdle();
    const f = s.of("tx.failed").filter((x) => x.kind === "decrypt");
    expect(f.map((x) => x.label)).to.include("public deals");
    expect(s.of("chain.status").some((c) => c.relayer === "down")).to.equal(true);
    s.chain.failPublicDecrypt = 0;
    s.client.retry(f.find((x) => x.label === "public deals")!.jobId!);
    await s.client.whenIdle();
    expect(s.of("deals.publicReady")).to.have.length(1);
    expect(s.of("deals.publicVerified")).to.have.length(1);
    expect(s.of("chain.status").at(-1)).to.deep.equal({ relayer: "up", rpc: "up" });
  });

  it("commands never throw: bad input, wrong order, hostile listeners, throwing port", async () => {
    const s = setup();
    s.client.on("tx.failed", () => {
      throw new Error("listener bug");
    });
    s.client.onAny(() => {
      throw new Error("any-listener bug");
    });
    const c = s.client as unknown as Record<string, (...a: unknown[]) => unknown>;
    const calls: [string, unknown[]][] = [
      ["submitPick", [1, 0]], // before createMatch
      ["submitReport", [1, 0, []]],
      ["lockCurseBan", [1]],
      ["finalize", []],
      ["submitPick", [3, 0]], // no secret draft in round 3
      ["submitPick", [1, 9]],
      ["submitPick", [1, "x"]],
      ["submitReport", [9, 0, []]],
      ["submitReport", [1, 7, []]],
      ["submitReport", [1, 0, Array(9).fill(0)]],
      ["submitReport", [1, 0, [{ killer: 0, facts: 0x4000 }]]], // undefined fact bit
      ["lockCurseBan", [5]],
      ["createPvpMatch", []],
      ["joinPvpMatch", ["1"]],
      ["retry", [undefined]],
      ["inspectAcl", [undefined]],
    ];
    for (const [fn, args] of calls) expect(() => c[fn](...args), fn).to.not.throw();
    const fails = s.of("tx.failed");
    expect(fails.length).to.be.at.least(12);
    expect(fails.every((f) => f.jobId === null || typeof f.jobId === "string")).to.equal(true);
    expect(fails.map((f) => f.error)).to.include("not implemented");
    expect(s.chain.sent).to.have.length(0);

    // A port that throws synchronously in send() still only produces events.
    const bad = new FakeChain();
    bad.send = () => {
      throw new Error("sync boom");
    };
    const t = setup(bad);
    expect(() => t.client.createMatch()).to.not.throw();
    expect(() => t.client.createMatch()).to.not.throw(); // idempotent
    await t.client.whenIdle();
    expect(t.of("tx.failed").map((f) => f.label)).to.deep.equal(["createBotMatch"]);
    expect(t.of("tx.retry")).to.have.length(2);
  });

  it("curse ban after report 4 is rejected locally and the curse is revealed from report 4", async () => {
    const s = setup();
    s.client.createMatch();
    await s.waitFor("deals.publicReady");
    s.client.submitPick(1, 0);
    s.client.submitReport(1, 0, []);
    s.client.submitPick(2, 0);
    s.client.submitReport(2, 0, []);
    s.client.submitReport(3, 0, []);
    s.client.submitReport(4, 0, []);
    s.client.lockCurseBan(0);
    await s.client.whenIdle();
    expect(s.of("tx.failed")[0].error).to.contain("auto-locked at report 4");
    expect(s.of("curse.ready")).to.have.length(2);
    before(s.names(), "report.mined", "curse.ready");
  });

  it("inspectAcl emits aclStatus", async () => {
    const s = setup();
    const h = s.chain.h("x", 1);
    s.client.inspectAcl(h);
    await s.client.whenIdle();
    expect(s.of("aclStatus")[0]).to.deep.equal({ handle: h, publicDecryptable: true, allowed: { [s.chain.address]: true } });
  });
});

describe("burner session key", () => {
  it("is created once, persisted under the versioned key, and reloaded", () => {
    const store = new MemoryStore();
    const a = loadBurner(store);
    expect(a.created).to.equal(true);
    expect(store.getItem(BURNER_STORAGE_KEY)).to.match(/^0x[0-9a-f]{64}$/);
    const b = loadBurner(store);
    expect(b.created).to.equal(false);
    expect(b.account.address).to.equal(a.account.address);
  });
  it("replaces a malformed stored value", () => {
    const store = new MemoryStore();
    store.setItem(BURNER_STORAGE_KEY, "garbage");
    expect(loadBurner(store).created).to.equal(true);
    expect(store.getItem(BURNER_STORAGE_KEY)).to.match(/^0x[0-9a-f]{64}$/);
  });
});
