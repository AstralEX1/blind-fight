// Unit tests of the client SDK (client/sdk.ts, queue.ts, events.ts, burner.ts) against a fake ChainPort.
// No chain, no FHE: every on-chain value is scripted in FakeChain.
import { expect } from "chai";
import type { Hex } from "viem";
import { BlindFightClient, MinedRevert } from "../client/sdk";
import type { ChainPort, ClientOptions, EventMap, EventName, TxReceipt } from "../client/sdk";
import { BURNER_STORAGE_KEY, MemoryStore, loadBurner } from "../client/burner";
import { assertD5Abi, assertD5Deployment, acquireSessionLock } from "../client/chain";
import { parseAbi } from "viem";
import { CARDS, FactName, Kill, PickPads, initialBotStyle, maskPick, publicDeals, scoreModel, secretPools, unmask } from "../client/blindfight";

const MATCH_ID = 7n;
const PADS: PickPads = [10, 20, 30, 40, 50];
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
  finalizedLog?: { id: bigint; outcomeHandle: Hex };
  outcomeDecrypts = 0;
  userDecryptCalls = 0;
  /** hint mask by round; undefined = zero handle (no hint). */
  hints = new Map<number, number>();
  balance_ = 10n ** 18n;
  private handles = new Map<string, Hex>();
  private values = new Map<string, bigint>();
  private block = 100;
  private txs = new Map<string, string>();
  /** Contract state the SDK postconditions read (getMatch / getSeat). Updated when a sent tx "mines". */
  st = { phase: 0, drafted: 0, reportsDone: 0, dealsPublished: false, scorePrepared: false, breakdownDisclosed: false, outcome: 0 };
  /** fn -> number of receipts to lose (waitReceipt throws although the tx mined). */
  loseReceipt = new Map<string, number>();
  gasPrice_ = 1n;
  /** fn -> number of sends that mine as gas-exhausted reverts (R2-2). */
  outOfGas = new Map<string, number>();
  /** gasMultiplier passed with each send, in send order. */
  gasMult: (number | undefined)[] = [];
  /** Encryptions that hang forever before one succeeds (R2-3). */
  hangEncrypt = 0;
  /** Reads keep showing dealsPublished = false after the publish tx mined (lagging node, R2-3). */
  staleDeals = false;
  staleSettlement = false;
  unpublishedReads = 0;
  failNextPublicationPoll = false;
  /** R2-4 nonce model: every send takes the next nonce unless it replaces one. */
  nonce = 0;
  nonceOf = new Map<Hex, number>();
  sendOpts: ({ gasMultiplier?: number; nonce?: number } | undefined)[] = [];
  /** fn -> number of sends the network drops (hash known locally, never mined, nonce stays free). */
  drop = new Map<string, number>();
  /** fn -> number of sends that mine but whose receipt the node does not show yet (nonce used). */
  hideReceipt = new Map<string, number>();
  private hidden = new Map<Hex, { fn: string; args: readonly unknown[]; left: number }>();
  /** A hidden tx shows up (and its state applies) after this many receipt lookups. */
  hideLookups = 3;
  private peek(hash: Hex): boolean {
    const hd = this.hidden.get(hash);
    if (!hd) return false;
    if (--hd.left > 0) return true;
    this.hidden.delete(hash);
    this.apply(hd.fn, hd.args);
    this.txs.set(hash, hd.fn);
    return false;
  }

  /** Stable handle for a name; `v` registers its clear value. */
  h(name: string, v?: number): Hex {
    if (!this.handles.has(name)) this.handles.set(name, ("0x" + (this.handles.size + 1).toString(16).padStart(64, "0")) as Hex);
    const hex = this.handles.get(name)!;
    if (v !== undefined) this.values.set(hex, BigInt(v));
    return hex;
  }

  constructor() {
    this.h("secretSeed", SECRET_SEED);
    this.h("publicSeed", PUBLIC_SEED);
    this.h("outcome", 1);
    this.h("bot.firstVuln", 1);
    this.h("bot.firstMission", 2);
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
  async gasPrice() {
    return this.gasPrice_;
  }
  async latestBlock() {
    return this.block;
  }
  async chainTime() {
    return 1_700_000_000 + this.block;
  }
  async txNonce(hash: Hex) {
    return this.nonceOf.get(hash) ?? null;
  }
  async accountNonce() {
    return this.nonce;
  }
  async receiptOf(hash: Hex): Promise<TxReceipt | MinedRevert | null> {
    if (this.peek(hash)) return null;
    const fn = this.txs.get(hash);
    if (fn?.startsWith("OOG:")) return new MinedRevert(hash, this.block, true);
    return fn ? this.rc(hash, fn) : null;
  }
  async matchesCreated() {
    return this.st.phase ? [{ id: MATCH_ID, block: 101, hash: ZERO32 }] : [];
  }
  async signReport(): Promise<Hex> {
    return "0x5151" as Hex;
  }
  private apply(fn: string, args: readonly unknown[]) {
    const st = this.st;
    if (fn === "createBotMatch") st.phase = 2;
    if (fn === "draft") {
      const round = Number(args[1]);
      const i = [1, 2, 4, 5, 6].indexOf(round);
      if (i < 0 || st.reportsDone !== round - 1) throw new Error("reverted: BadRound");
      const pools = secretPools(SECRET_SEED);
      const offers = [pools.vulnerability, pools.mission, pools.vuln2, pools.mission2, pools.intrigue];
      const slot = unmask(PADS[i], Number(args[2]));
      const fields = ["firstVuln", "firstMission", "vuln", "mission", "intrigue"];
      this.h(`my.${fields[i]}`, offers[i][slot === 3 && offers[i].length === 3 ? 0 : slot]);
      st.drafted |= 1 << round;
    }
    if (fn === "report") {
      const round = Number(args[1]);
      if (round !== st.reportsDone + 1 || (round !== 3 && !(st.drafted & (1 << round)))) throw new Error("reverted: BadRound");
      st.reportsDone = round;
    }
    if (fn === "publishPublicDeals" && !this.staleDeals) st.dealsPublished = true;
    if (fn === "prepareScore") st.scorePrepared = true;
    if (fn === "finalize") st.phase = 3;
    if (fn === "settle") {
      if (!st.dealsPublished) throw new Error("reverted: DealsNotPublished");
      st.phase = 4;
      st.outcome = Number(args[1]);
    }
    if (fn === "discloseBreakdown") {
      if (st.phase !== 4) throw new Error("reverted: BadPhase");
      st.breakdownDisclosed = true;
    }
    if (fn === "abort") st.phase = 5;
  }
  private rc(hash: Hex, fn: string): TxReceipt {
    if (fn === "finalize" && this.finalizedLog) {
      return { hash, blockNumber: this.block, events: [{ name: "MatchFinalized", args: this.finalizedLog }] };
    }
    const events = fn === "createBotMatch" ? [{ name: "MatchCreated", args: { id: MATCH_ID, mode: 1, seatA: this.address, seatB: ZERO32 } }] : [];
    return { hash, blockNumber: this.block, events };
  }
  async encrypt8(values: readonly number[]) {
    expect(values).to.deep.equal(PADS);
    if (this.hangEncrypt > 0) {
      this.hangEncrypt--;
      return new Promise<never>(() => undefined);
    }
    return { handles: values.map((_, i) => this.h(`pad${i}`)), proof: "0xabcd" as Hex };
  }
  async send(fn: string, args: readonly unknown[], o?: { gasMultiplier?: number; nonce?: number }): Promise<Hex> {
    const left = this.failSend.get(fn);
    if (left !== undefined && left > 0) {
      this.failSend.set(fn, left - 1);
      throw new Error(`rpc error on ${fn}`);
    }
    this.gasMult.push(o?.gasMultiplier);
    this.sendOpts.push(o);
    const n = o?.nonce ?? this.nonce;
    const dropped = this.drop.get(fn);
    if (dropped) {
      this.drop.set(fn, dropped - 1);
      this.sent.push({ fn: `DROPPED:${fn}`, args });
      const h = ("0x" + "d".repeat(8) + this.sent.length.toString(16).padStart(56, "0")) as Hex;
      this.nonceOf.set(h, n);
      return h; // never mined, nonce stays free
    }
    if (n === this.nonce) this.nonce++;
    const hide = this.hideReceipt.get(fn);
    if (hide) {
      this.hideReceipt.set(fn, hide - 1);
      this.sent.push({ fn, args });
      const h = ("0x" + "e".repeat(8) + this.sent.length.toString(16).padStart(56, "0")) as Hex;
      this.nonceOf.set(h, n);
      this.hidden.set(h, { fn, args, left: this.hideLookups });
      return h; // mined (nonce used) but this node shows neither the receipt nor the state yet
    }
    const oog = this.outOfGas.get(fn);
    if (oog) {
      this.outOfGas.set(fn, oog - 1);
      this.sent.push({ fn: `OOG:${fn}`, args });
      const h = ("0x" + this.sent.length.toString(16).padStart(64, "0")) as Hex;
      this.txs.set(h, `OOG:${fn}`);
      this.nonceOf.set(h, n);
      return h;
    }
    this.apply(fn, args);
    this.sent.push({ fn, args });
    const hash = ("0x" + this.sent.length.toString(16).padStart(64, "0")) as Hex;
    this.txs.set(hash, fn);
    return hash;
  }
  async waitReceipt(hash: Hex): Promise<TxReceipt> {
    this.block++;
    if (this.peek(hash)) throw new Error(`receipt timeout for ${hash}`);
    const fn = this.txs.get(hash);
    if (!fn) throw new Error(`receipt timeout for ${hash}`); // dropped
    if (fn.startsWith("OOG:")) throw new MinedRevert(hash, this.block, true);
    const lose = this.loseReceipt.get(fn);
    if (lose) {
      this.loseReceipt.set(fn, lose - 1);
      throw new Error(`receipt timeout for ${fn}`);
    }
    return this.rc(hash, fn);
  }
  async readAt<T>(_block: number, fn: string, args: readonly unknown[]): Promise<T> {
    const out = (() => {
      switch (fn) {
        case "getMatch":
          if (this.failNextPublicationPoll) {
            this.failNextPublicationPoll = false;
            this.st.dealsPublished = true;
            throw new Error("temporary publication read failure");
          }
          if (this.st.dealsPublished && this.unpublishedReads > 0) {
            this.unpublishedReads--;
            return { ...this.st, dealsPublished: false, publicSeedClear: 0 };
          }
          return {
            ...this.st,
            phase: this.staleSettlement && this.st.phase === 4 ? 3 : this.st.phase,
            publicSeedClear: this.st.dealsPublished ? PUBLIC_SEED : 0,
            secretSeed: this.h("secretSeed"),
            publicSeed: this.h("publicSeed"),
            outcomeHandle: this.h("outcome"),
          };
        case "getSeat": {
          const p = args[1] === 0 ? "my" : "bot";
          return {
            firstVulnCard: this.h(`${p}.firstVuln`),
            firstMissionCard: this.h(`${p}.firstMission`),
            vulnCard: this.h(`${p}.vuln`),
            missionCard: this.h(`${p}.mission`),
            intrigueCard: this.h(`${p}.intrigue`),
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
          return args[1] === 3 ? publicDeals(PUBLIC_SEED).upgrade3 : publicDeals(PUBLIC_SEED).upgrade5;
        case "cursePool":
          return publicDeals(PUBLIC_SEED).curse;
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
    if (handles[0] === this.h("outcome")) this.outcomeDecrypts++;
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
  client.submitReport(3, 0, []);
  client.submitPick(4, 3); // Vulnerability slot 3 normalizes to slot 0.
  client.submitReport(4, 1, [K(1, "CLOSE")]);
  client.submitPick(5, 2);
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
    s.chain.hints.set(1, 0b001).set(3, 0b000).set(5, 0); // the contract writes a hint for every round with own kills
    await playMatch(s);
    await s.client.whenIdle();

    expect(s.chain.sent.map((x) => x.fn)).to.deep.equal([
      "createBotMatch",
      "publishPublicDeals",
      "draft", // r1
      "report",
      "draft", // r2
      "report",
      "report", // r3
      "draft", // r4
      "report",
      "draft", // r5
      "report",
      "draft", // r6
      "prepareScore",
      "report",
      "finalize",
      "settle",
      "discloseBreakdown", // S11: only after Settled
    ]);
    // Arguments: pad-masked picks, kill words, match id on every call.
    const drafts = s.chain.sent.filter((x) => x.fn === "draft");
    expect(drafts.map((d) => d.args[2])).to.deep.equal([2, 1, 0, 2, 3].map((slot, i) => maskPick(slot, PADS[i])));
    expect(drafts.map((d) => d.args[1])).to.deep.equal([1, 2, 4, 5, 6]);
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
      ["botStyle.ready", "pick.mined"],
      ["final.sent", "final.mined"],
      ["final.mined", "outcome.ready"],
      ["outcome.ready", "settled"],
      ["deals.publicVerified", "settled"],
      ["settled", "breakdown.ready"],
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
    expect(sec.vuln2.map((c) => c.index)).to.deep.equal(pools.vuln2);
    expect(sec.mission2.map((c) => c.index)).to.deep.equal(pools.mission2);
    expect(new Set([...sec.vuln, ...sec.vuln2].map((c) => c.index)).size).to.equal(6);
    expect(new Set([...sec.mission, ...sec.mission2].map((c) => c.index)).size).to.equal(8);
    expect(sec.intrigue).to.have.length(4);
    expect(sec.vuln[0].id).to.equal(CARDS.ids.vulnerability[pools.vulnerability[0]]);
    const pub = s.of("deals.publicReady")[0];
    expect(pub.upgrade3.map((c) => c.index)).to.deep.equal(publicDeals(PUBLIC_SEED).upgrade3);
    expect(pub.curse).to.have.length(3);

    expect(s.of("card.ready")).to.have.deep.members([
      { round: 1, category: "vulnerability", card: sec.vuln[2] },
      { round: 2, category: "mission", card: sec.mission[1] },
      { round: 4, category: "vulnerability", card: sec.vuln2[0] },
      { round: 5, category: "mission", card: sec.mission2[2] },
      { round: 6, category: "intrigue", card: sec.intrigue[3] },
    ]);
    const index = initialBotStyle(PUBLIC_SEED);
    expect(s.of("botStyle.ready")).to.deep.equal([{ style: CARDS.styles[index], index }]);

    // Hints: own kills only, in kill order. Round 1 mask 0b001 -> kill 0 hit, kill 2 did not. Round 2: zero handle.
    const hints = s.of("hint.ready");
    expect(hints).to.have.length(6);
    expect(hints.find((h) => h.round === 1)!.bits).to.deep.equal([true, false]);
    expect(hints.find((h) => h.round === 2)!.bits).to.deep.equal([]); // no own kills
    expect(hints.find((h) => h.round === 5)!.bits).to.deep.equal([false]);

    expect(n.some((event) => /^(curse|burn)\./.test(event))).to.equal(false);

    expect(s.of("outcome.ready")[0]).to.deep.equal({ outcome: 1, winner: "me", signatures: 3, verified: false });
    const bd = s.of("breakdown.ready")[0];
    expect(bd.mine).to.deep.equal({ total: 10, vulnPts: 11, missionPts: 12, bonus: 13, paidHitsOn: 14 });
    expect(bd.bot!.total).to.equal(20);
    expect(bd.bot!.cards.vulnerability.index).to.equal(4);
    expect(bd.bot!.cards.intrigue!.index).to.equal(6);
    expect(s.of("settled")[0].outcome).to.equal(1);
    expect(s.client.jobs().every((j) => j.status === "done")).to.equal(true);
  });

  it("resumes after both replacements and reads the original handles for rounds 1 and 2", async () => {
    const store = new MemoryStore();
    const a = setup(new FakeChain(), { ...FAST, store });
    await playMatch(a);
    await a.client.whenIdle();
    const sent = a.chain.sent.length;
    const b = setup(a.chain, { ...FAST, store });
    b.client.resume();
    await b.client.whenIdle();
    expect(b.of("card.ready")).to.have.deep.members(a.of("card.ready"));
    expect(b.of("card.ready")).to.have.length(5);
    expect(a.chain.sent).to.have.length(sent);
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
      ["finalize", []],
      ["submitPick", [3, 0]], // no secret draft in round 3
      ["submitPick", [1, 9]],
      ["submitPick", [1, "x"]],
      ["submitReport", [9, 0, []]],
      ["submitReport", [1, 7, []]],
      ["submitReport", [1, 0, Array(9).fill(0)]],
      ["submitReport", [1, 0, [{ killer: 0, facts: 0x4000 }]]], // undefined fact bit
      ["createPvpMatch", []],
      ["joinPvpMatch", ["x"]],
      ["retry", [undefined]],
      ["inspectAcl", [undefined]],
    ];
    for (const [fn, args] of calls) expect(() => c[fn](...args), fn).to.not.throw();
    const fails = s.of("tx.failed");
    expect(fails.length).to.be.at.least(12);
    expect(fails.every((f) => f.jobId === null || typeof f.jobId === "string")).to.equal(true);
    expect(fails.map((f) => f.error)).to.include.members(["seatB must be an address", "matchId must be a decimal id"]);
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

  it("tracks setup receipt recovery and never publishes private pick inputs", async () => {
    const s = setup();
    s.chain.loseReceipt.set("createBotMatch", 1);
    await playMatch(s);
    await s.client.whenIdle();
    const events = s.of("tx.progress");
    const creation = events.filter(e => e.operation === "createBotMatch");
    expect(creation.map(e => e.status)).to.deep.equal(["submitted", "unknown", "confirmed"]);
    expect(creation[2].hash).to.equal(creation[0].hash);
    expect(creation[2].block).to.be.greaterThan(0);
    expect(events.filter(e => e.operation === "draft" && e.status === "confirmed").map(e => e.round)).to.deep.equal([1, 2, 4, 5, 6]);
    for (const e of events) {
      expect(Object.keys(e).filter(k => !["hash", "operation", "round", "block", "status"].includes(k))).to.deep.equal([]);
    }
  });

  it("does not confirm setup from a creation log if no receipt was observed", async () => {
    const s = setup();
    s.chain.loseReceipt.set("createBotMatch", 1);
    s.chain.receiptOf = async () => null;
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.of("match.created")).to.have.length(1);
    expect(s.of("tx.progress").filter(e => e.operation === "createBotMatch").map(e => e.status)).to.deep.equal(["submitted", "unknown"]);
  });

  it("pending setup waits for a late receipt without starting a second match", async () => {
    const s = setup();
    s.chain.hideReceipt.set("createBotMatch", 1);
    s.chain.hideLookups = 4; // wait, peek, wait again, then the next peek sees it
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.of("match.setupSent")).to.have.length(1);
    expect(s.of("match.created")).to.have.length(1);
    expect(s.of("match.created")[0].hash).to.equal(s.of("match.setupSent")[0].hash);
  });

  it("pending setup without a known nonce stays retryable without another send", async () => {
    const s = setup();
    s.chain.drop.set("createBotMatch", 1);
    s.chain.txNonce = async () => null;
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.chain.sent).to.have.length(1);
    expect(s.of("match.created")).to.have.length(0);
    expect(s.of("tx.failed")[0].jobId).to.be.a("string");
  });

  it("pending setup replaces a dropped transaction only at its saved nonce after reload", async () => {
    const chain = new FakeChain();
    const opts = { ...FAST, store: new MemoryStore(), storeKey: "pending-setup" };
    const a = setup(chain, { ...opts, policies: { ...FAST.policies, tx: { maxAttempts: 1 } } });
    chain.drop.set("createBotMatch", 1);
    a.client.createMatch();
    await a.client.whenIdle();
    chain.nonceOf.clear();
    const b = setup(chain, opts);
    b.client.createMatch();
    await b.client.whenIdle();
    expect(chain.sendOpts[1]).to.deep.include({ nonce: 0 });
    expect(b.of("match.created")).to.have.length(1);
  });

  it("pending setup can send again after a confirmed revert consumed its nonce", async () => {
    const s = setup();
    s.chain.outOfGas.set("createBotMatch", 1);
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.of("match.setupSent")).to.have.length(2);
    expect(s.chain.sendOpts[1]?.nonce).to.equal(undefined);
    expect(s.of("match.created")).to.have.length(1);
  });

  it("pending setup can recover a lost broadcast hash from creation logs", async () => {
    const s = setup();
    const send = s.chain.send.bind(s.chain);
    s.chain.send = async (fn, args, opts) => {
      const hash = await send(fn, args, opts);
      if (fn === "createBotMatch") throw new Error("RPC interrupted after broadcast");
      return hash;
    };
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.chain.sent.filter(t => t.fn === "createBotMatch")).to.have.length(1);
    expect(s.of("match.created")).to.have.length(1);
  });

  it("never attributes a different hash or an RPC error message to a mined receipt", async () => {
    const s = setup();
    const wait = s.chain.waitReceipt.bind(s.chain);
    const other = ("0x" + "f".repeat(64)) as Hex;
    s.chain.waitReceipt = async (hash) => {
      const receipt = await wait(hash);
      const call = s.chain.sent[Number(BigInt(hash)) - 1];
      if (call.fn === "draft" && call.args[1] === 1) return { ...receipt, hash: other };
      if (call.fn === "draft" && call.args[1] === 2) throw new Error("tx reverted: out of gas (RPC estimate only)");
      return receipt;
    };
    await playMatch(s);
    await s.client.whenIdle();
    const picks = s.of("tx.progress").filter(e => e.operation === "draft" && Number(e.round) <= 2);
    expect(picks.map(e => e.status)).to.deep.equal(["submitted", "unknown", "submitted", "unknown"]);
    expect(picks.some(e => e.hash === other || e.block !== undefined)).to.equal(false);
    expect(s.of("settled")).to.have.length(1);
  });

  it("S1: a lost receipt is reconciled from contract state, never re-sent", async () => {
    const s = setup();
    s.chain.loseReceipt.set("draft", 1).set("report", 2);
    await playMatch(s);
    await s.client.whenIdle();
    const fns = s.chain.sent.map((x) => x.fn);
    expect(fns.filter((f) => f === "draft")).to.have.length(5);
    expect(fns.filter((f) => f === "report")).to.have.length(6);
    const first = s.of("tx.progress").filter(e => e.operation === "draft" && e.round === 1);
    expect(first.map(e => e.status)).to.deep.equal(["submitted", "unknown"]);
    expect(first.some(e => e.block !== undefined)).to.equal(false);
    expect(s.of("pick.resolved").map((p) => p.round)).to.deep.equal([1, 2, 4, 5, 6]);
    expect(s.of("settled")).to.have.length(1);
    expect(s.names()).to.not.include("tx.failed");
  });

  it("S1: settle is sent only after publishPublicDeals is confirmed (slow public decrypt)", async () => {
    const s = setup();
    s.chain.failPublicDecrypt = 4; // the public seed decrypt lags behind the whole match
    await playMatch(s);
    await s.client.whenIdle();
    const fns = s.chain.sent.map((x) => x.fn);
    expect(fns.indexOf("publishPublicDeals")).to.be.lessThan(fns.indexOf("settle"));
    expect(fns.indexOf("settle")).to.be.lessThan(fns.indexOf("discloseBreakdown"));
    expect(s.of("settled")[0]).to.deep.include({ outcome: 1, verified: true });
    expect(s.names()).to.not.include("tx.failed");
  });

  it("S2: setup waits for a usable balance; a funder tops the burner up", async () => {
    const poor = new FakeChain();
    poor.balance_ = 10n; // > 0 but below gas price x match gas
    const p = setup(poor);
    p.client.createMatch();
    await p.client.whenIdle();
    expect(p.of("session.ready")[0]).to.deep.include({ funded: false, needWei: "90000000" });
    expect(p.of("funding.needed")).to.have.length(1);
    expect(p.of("tx.failed").map((f) => f.label)).to.deep.equal(["createBotMatch"]);
    expect(poor.sent).to.have.length(0);

    const chain = new FakeChain();
    chain.balance_ = 0n;
    const asked: bigint[] = [];
    const f = setup(chain, { ...FAST, funder: async (_a, need) => void (asked.push(need), (chain.balance_ += need)) });
    await playMatch(f);
    await f.client.whenIdle();
    expect(asked).to.deep.equal([90_000_000n]);
    expect(f.of("funding.requested")).to.have.length(1);
    expect(f.of("settled")).to.have.length(1);
  });

  it("S8: a reload resumes the persisted match without re-sending mined steps", async () => {
    const store = new MemoryStore();
    const chain = new FakeChain();
    const a = setup(chain, { ...FAST, store, storeKey: "0xc0" });
    a.client.createMatch();
    await a.waitFor("deals.publicReady");
    a.client.submitPick(1, 2);
    a.client.submitReport(1, 0, [K(0, "CLOSE")]);
    await a.client.whenIdle();
    const sentBefore = chain.sent.length;

    // New page: same burner, same store. The game asks to resume and then plays on.
    const b = setup(chain, { ...FAST, store, storeKey: "0xc0" });
    b.client.resume();
    await b.waitFor("deals.publicReady");
    await b.client.whenIdle();
    expect(b.of("match.resumed")[0]).to.deep.include({ matchId: "7", mode: "bot", reportsDone: 1 });
    expect(chain.sent.length).to.equal(sentBefore); // nothing re-sent
    expect(b.of("card.ready").map((c) => c.category)).to.include("vulnerability");
    b.client.submitPick(2, 1);
    b.client.submitPick(4, 0);
    b.client.submitPick(5, 1);
    for (const r of [2, 3, 4, 5]) b.client.submitReport(r, 0, []);
    b.client.submitPick(6, 0);
    b.client.submitReport(6, 0, []);
    b.client.finalize();
    await b.client.whenIdle();
    expect(chain.sent.filter((x) => x.fn === "createBotMatch")).to.have.length(1);
    expect(chain.sent.filter((x) => x.fn === "report").map((x) => x.args[1])).to.deep.equal([1, 2, 3, 4, 5, 6]);
    expect(b.of("settled")).to.have.length(1);
  });

  it("S8: abort closes a stuck bot match and forgets it", async () => {
    const store = new MemoryStore();
    const s = setup(new FakeChain(), { ...FAST, store, storeKey: "0xc1" });
    s.client.createMatch();
    await s.client.whenIdle();
    s.client.abort();
    await s.client.whenIdle();
    expect(s.of("match.aborted")).to.have.length(1);
    expect(s.client.matchId).to.equal(undefined);
  });

  it("holds the round-4 report until its direct pick is submitted", async () => {
    const s = setup();
    await toRound3(s);
    s.client.submitReport(4, 0, []);
    await s.client.whenIdle();
    expect(s.chain.st.reportsDone).to.equal(3);
    s.client.submitPick(4, 0);
    await s.client.whenIdle();
    expect(s.chain.sent.slice(-2).map(({ fn, args }) => [fn, args[1]])).to.deep.equal([["draft", 4], ["report", 4]]);
  });

  // ------------------------------------------------------------------ review round 2

  const toRound3 = async (s: ReturnType<typeof setup>) => {
    s.client.createMatch();
    await s.waitFor("deals.publicReady");
    s.client.submitPick(1, 0);
    s.client.submitReport(1, 0, []);
    s.client.submitPick(2, 0);
    s.client.submitReport(2, 0, []);
    s.client.submitReport(3, 0, []);
  };

  it("R2-2: a gas-exhausted report is resent with more gas in either epoch", async () => {
    const s = setup();
    s.chain.outOfGas.set("report", 1);
    await toRound3(s);
    await s.client.whenIdle();
    s.chain.outOfGas.set("report", 2);
    s.client.submitPick(4, 1);
    s.client.submitReport(4, 0, [K(0, "CLOSE")]);
    await s.client.whenIdle();
    expect(s.of("tx.failed")).to.have.length(0);
    expect(s.of("tx.gasBump").map((b) => b.attempt)).to.deep.equal([1, 1, 2]);
    const attempts = s.of("tx.progress").filter(e => e.operation === "report" && e.round === 4);
    expect(attempts.map(e => e.status)).to.deep.equal(["submitted", "failed", "submitted", "failed", "submitted", "confirmed"]);
    expect(new Set(attempts.map(e => e.hash)).size).to.equal(3);
    for (const e of attempts.filter(e => e.status === "failed")) expect(e.block).to.be.greaterThan(0);
    expect(s.chain.st.reportsDone).to.equal(4);
    const multipliers = s.chain.gasMult.filter((m) => m !== undefined);
    expect(multipliers).to.deep.equal([1.5, 1.5, 2]);
  });

  it("R2-2: the gas bump is bounded; a third gas-exhausted receipt fails the job", async () => {
    const s = setup();
    s.chain.outOfGas.set("report", 3);
    await toRound3(s);
    await s.client.whenIdle();
    expect(s.of("tx.failed").map((f) => f.error).join()).to.contain("out of gas after 2 gas bumps");
  });

  it("R2-3: settle waits on chain state, reports pending, and settles after another account published the deals", async () => {
    const s = setup(new FakeChain(), { ...FAST, pollMs: 1, timeouts: { settleWaitMs: 30 } });
    s.chain.staleDeals = true;
    await playMatch(s);
    await s.client.whenIdle();
    await new Promise((r) => setTimeout(r, 80));
    expect(s.of("settle.pending")).to.have.length(1);
    expect(s.chain.sent.map((x) => x.fn)).to.not.include("settle");
    s.chain.st.dealsPublished = true; // the node caught up
    s.client.retrySettlement();
    await s.waitFor("settled");
    await s.client.whenIdle();
    expect(s.of("settled")[0].verified).to.equal(true);
    expect(s.chain.outcomeDecrypts).to.equal(1);
    expect(s.of("outcome.ready")).to.have.length(1);
  });

  it("R2-3: another account published the deals first: no publish tx, settle proceeds", async () => {
    const s = setup();
    s.chain.st.dealsPublished = true;
    await playMatch(s);
    await s.waitFor("settled");
    await s.client.whenIdle();
    expect(s.chain.sent.map((x) => x.fn)).to.not.include("publishPublicDeals");
  });

  it("rechecks a stale public seed before comparing the published pools", async () => {
    const s = setup();
    s.chain.unpublishedReads = 1;
    s.client.createMatch();
    await s.client.whenIdle();
    expect(s.of("tx.failed")).to.deep.equal([]);
    expect(s.of("deals.publicVerified")).to.have.length(1);
    expect(s.chain.sent.filter(x => x.fn === "publishPublicDeals")).to.have.length(1);
  });

  it("retries interrupted publication polling without losing the settlement", async () => {
    const s = setup();
    s.client.on("outcome.ready", () => {
      if (!s.chain.st.dealsPublished) s.chain.failNextPublicationPoll = true;
    });
    s.client.on("final.mined", () => { s.chain.st.dealsPublished = false; });
    await playMatch(s);
    await s.client.whenIdle();
    expect(s.of("tx.failed")).to.deep.equal([]);
    expect(s.of("settled")).to.have.length(1);
    expect(s.of("outcome.ready")).to.have.length(1);
    expect(s.of("tx.retry").map((e) => e.label)).to.include("wait for public deals");
    expect(s.chain.sent.filter(x => x.fn === "settle")).to.have.length(1);
  });

  it("R2-3: a hung encryption times out and a retry encrypts again", async () => {
    const chain = new FakeChain();
    chain.hangEncrypt = 1;
    const s = setup(chain, { ...FAST, timeouts: { relayMs: 20 } });
    s.client.createMatch();
    await s.waitFor("match.created");
    expect(s.of("match.created")).to.have.length(1);
  });

  it("R2-4: a zero hint handle with own credited kills is not a negative hint", async () => {
    const s = setup();
    s.client.createMatch();
    await s.waitFor("deals.publicReady");
    s.client.submitPick(1, 0);
    s.client.submitReport(1, 0, [K(0, "CLOSE")]); // no hint registered -> zero handle
    await s.client.whenIdle();
    expect(s.of("hint.ready").filter((h) => h.round === 1)).to.have.length(0);
    expect(s.of("hint.unavailable")).to.deep.equal([{ round: 1 }]);
  });

  it("resumes a saved round-4 pick before its queued report", async () => {
    const store = new MemoryStore();
    const chain = new FakeChain();
    const a = setup(chain, { ...FAST, store, storeKey: "0xc2" });
    await toRound3(a);
    await a.client.whenIdle();
    chain.failSend.set("draft", Infinity);
    a.client.submitPick(4, 2);
    a.client.submitReport(4, 0, []);
    await a.client.whenIdle();
    expect(chain.st.reportsDone).to.equal(3);
    chain.failSend.delete("draft");
    const b = setup(chain, { ...FAST, store, storeKey: "0xc2" });
    b.client.resume();
    await b.client.whenIdle();
    expect(chain.sent.slice(-2).map(({ fn, args }) => [fn, args[1]])).to.deep.equal([["draft", 4], ["report", 4]]);
    expect(chain.st.reportsDone).to.equal(4);
  });

  it("R2-4: a reload with a dropped pending tx replaces it with the same nonce", async () => {
    const store = new MemoryStore();
    const chain = new FakeChain();
    const a = setup(chain, { ...FAST, store, storeKey: "0xc4", policies: { ...FAST.policies, tx: { maxAttempts: 1, deadlineMs: Infinity, delayMs: () => 1 } } });
    await toRound3(a);
    await a.client.whenIdle();
    chain.drop.set("report", 1);
    a.client.submitPick(4, 0);
    a.client.submitReport(4, 0, []);
    await a.client.whenIdle(); // the receipt never comes: the job fails, the hash and its nonce are saved
    expect(chain.st.reportsDone).to.equal(3);
    const droppedNonce = chain.nonce;
    const b = setup(chain, { ...FAST, store, storeKey: "0xc4" });
    b.client.resume();
    await b.waitFor("deals.publicReady");
    await b.client.whenIdle();
    expect(chain.st.reportsDone).to.equal(4);
    expect(chain.sendOpts[chain.sendOpts.length - 1]).to.deep.include({ nonce: droppedNonce });
    expect(chain.nonce).to.equal(droppedNonce + 1);
    const before = a.of("tx.progress").filter(e => e.operation === "report" && e.round === 4);
    const after = b.of("tx.progress").filter(e => e.operation === "report" && e.round === 4);
    expect(before.map(e => e.status)).to.deep.equal(["submitted", "unknown"]);
    expect(after.filter(e => e.status === "confirmed")).to.have.length(1);
    expect(after.find(e => e.status === "confirmed")!.hash).not.to.equal(before[0].hash);
    expect(after.some(e => e.status === "failed")).to.equal(false);
  });

  it("pending report with an unknown nonce never sends a second transaction", async () => {
    const s = setup();
    await toRound3(s);
    await s.client.whenIdle();
    s.chain.drop.set("report", 1);
    s.chain.txNonce = async () => null;
    const waits: number[] = [];
    const wait = s.chain.waitReceipt.bind(s.chain);
    s.chain.waitReceipt = async (hash, timeoutMs?: number) => {
      if (timeoutMs !== undefined) waits.push(timeoutMs);
      return wait(hash);
    };
    s.client.submitPick(4, 0);
    s.client.submitReport(4, 0, []);
    await s.client.whenIdle();
    expect(s.chain.st.reportsDone).to.equal(3);
    expect(s.of("tx.failed")).to.have.length(1);
    expect(waits.slice(-2)).to.deep.equal([12_000, 12_000]);
  });

  it("R2-4: a mined tx that a lagging node does not show yet is not sent again", async () => {
    const s = setup();
    await toRound3(s);
    await s.client.whenIdle();
    s.chain.hideReceipt.set("report", 1);
    s.chain.hideLookups = 3;
    s.client.submitPick(4, 0);
    s.client.submitReport(4, 0, []);
    await s.client.whenIdle();
    expect(s.chain.sent.filter((x) => x.fn === "report")).to.have.length(4); // no duplicate report 4
    expect(s.chain.st.reportsDone).to.equal(4);
    expect(s.of("tx.failed")).to.have.length(0);
  });

  it("overlaps result decryption with the pinned finalization read and checks both before displaying it", async () => {
    const s = setup();
    const { chain } = s;
    chain.finalizedLog = { id: MATCH_ID, outcomeHandle: chain.h("outcome") };
    const read = chain.readAt.bind(chain);
    let firstFinalized = true;
    let decryptedDuringRead = false, publishedDuringRead = false;
    let finalReadBlock = 0;
    chain.readAt = async <T>(block: number, fn: string, args: readonly unknown[]) => {
      if (fn === "getMatch" && firstFinalized && chain.st.phase === 3) {
        firstFinalized = false;
        finalReadBlock = block;
        await new Promise<void>((resolve) => setImmediate(resolve));
        decryptedDuringRead = chain.outcomeDecrypts === 1;
        publishedDuringRead = s.of("outcome.ready").length > 0;
      }
      return read<T>(block, fn, args);
    };
    await playMatch(s);
    await s.client.whenIdle();
    expect(finalReadBlock).to.equal(s.of("final.mined")[0].block);
    expect(decryptedDuringRead).to.equal(true);
    expect(publishedDuringRead).to.equal(false);
    expect(s.of("outcome.ready")[0]).to.deep.include({ outcome: 1, verified: false });
    expect(s.of("settled")[0]).to.deep.include({ outcome: 1, verified: true });
  });

  it("ignores a mismatched finalized handle and uses the current match view on retry", async () => {
    const s = setup();
    s.chain.finalizedLog = { id: MATCH_ID, outcomeHandle: s.chain.h("different outcome", 2) };
    await playMatch(s);
    await s.client.whenIdle();
    expect(s.of("outcome.ready").map((e) => e.outcome)).to.deep.equal([1]);
    expect(s.of("settled")[0].outcome).to.equal(1);
    expect(s.chain.sent.filter((e) => e.fn === "settle")).to.have.length(1);
  });

  it("reads both score sheets in parallel at the disclosure block", async () => {
    const s = setup();
    const read = s.chain.readAt.bind(s.chain);
    const rows: number[] = [];
    let paired = false;
    s.chain.readAt = async <T>(block: number, fn: string, args: readonly unknown[]) => {
      if (s.chain.st.breakdownDisclosed && fn === "getSeat") {
        rows.push(block);
        if (args[1] === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          paired = rows.length === 2;
        }
      }
      return read<T>(block, fn, args);
    };
    await playMatch(s);
    await s.client.whenIdle();
    const confirmed = s.of("tx.progress").find((e) => e.operation === "discloseBreakdown" && e.status === "confirmed");
    expect(paired).to.equal(true);
    expect(rows).to.deep.equal([confirmed?.block, confirmed?.block]);
    expect(s.of("breakdown.ready")).to.have.length(1);
  });

  it("R2-4: verified only from a read that shows Settled", async () => {
    const s = setup();
    await playMatch(s);
    await s.client.whenIdle();
    for (const e of s.of("outcome.ready")) expect(e.verified).to.equal(false);
    expect(s.of("settled")[0]).to.deep.include({ outcome: 1, verified: true });
  });

  it("retains the mined receipt when settlement reads lag, and retries the read without sending again", async () => {
    const s = setup();
    s.chain.staleSettlement = true;
    await playMatch(s);
    await s.client.whenIdle();
    expect(s.chain.st.phase).to.equal(4);
    expect(s.of("settled")).to.have.length(0);
    expect(s.of("breakdown.ready")).to.have.length(0);
    const failures = s.of("tx.failed");
    expect(failures).to.have.length(1);
    expect(failures[0].jobId).not.to.equal(null);
    expect(failures[0].error).to.contain("Settled");
    s.chain.staleSettlement = false;
    expect(s.client.retry(failures[0].jobId!)).to.equal(true);
    await s.client.whenIdle();
    const sent = s.chain.sent.filter((x) => x.fn === "settle");
    expect(sent).to.have.length(1);
    expect(s.of("settled")).to.have.length(1);
    expect(s.of("settled")[0]).to.deep.include({ outcome: 1, verified: true });
    expect(await s.chain.receiptOf(s.of("settled")[0].hash)).not.to.equal(null);
    expect(s.of("breakdown.ready")).to.have.length(1);
    s.client.retrySettlement();
    await s.client.whenIdle();
    expect(s.of("settled")).to.have.length(1);
    expect(s.of("outcome.ready")).to.have.length(1);
    expect(s.chain.sent.filter((x) => x.fn === "settle")).to.have.length(1);
  });

  it("R2-8: the Web Locks session lock gives one owner tab; a second tab is read-only", async () => {
    // Fake lock manager: the first request for a name holds it, later ifAvailable requests get null.
    const held = new Set<string>();
    const locks = {
      request: async (name: string, _o: object, cb: (lock: unknown) => Promise<void>) => {
        if (held.has(name)) return cb(null);
        held.add(name);
        return cb({ name });
      },
    };
    expect(await acquireSessionLock("0xAB", locks)).to.equal(true);
    expect(await acquireSessionLock("0xab", locks)).to.equal(false);

    const store = new MemoryStore();
    const chain = new FakeChain();
    const second = Object.assign(Object.create(Object.getPrototypeOf(chain)), chain, { sessionOwner: () => Promise.resolve(false) });
    const s = setup(second as FakeChain, { ...FAST, store, storeKey: "0xc3" });
    await new Promise((r) => setTimeout(r, 5));
    expect(s.of("session.locked")).to.have.length(1);
    s.client.createMatch();
    await s.client.whenIdle();
    expect(chain.sent).to.have.length(0);
    expect(s.of("tx.failed")[0].error).to.contain("read-only");
    expect(store.getItem(`blindfight.match.v5:0xc3:${chain.address.toLowerCase()}`)).to.equal(null);
  });

  it("inspectAcl emits aclStatus", async () => {
    const s = setup();
    const h = s.chain.h("x", 1);
    s.client.inspectAcl(h);
    await s.client.whenIdle();
    expect(s.of("aclStatus")[0]).to.deep.equal({ handle: h, publicDecryptable: true, allowed: { [s.chain.address]: true } });
  });
});

describe("D5 score model", () => {
  it("keeps earlier facts under their original pattern, applies one Mission cap, and uses M2 for All In", () => {
    const a = { vuln: 0, vuln2: 1, mission: 0, mission2: 1, intrigue: 2, jackpotCoin: 0 } as const;
    const b = { ...a, intrigue: 7 } as const;
    const kills = (facts: number): Kill[] => [{ killer: 0, facts }];
    const run = (lastFacts: number) => scoreModel([a, b], {
      wins: [3, 3], lastKiller: 0, round6Winner: 0,
      reports: [
        { round: 2, kills: kills(32) },
        { round: 3, kills: kills(32) },
        { round: 4, kills: kills(32 | 8) },
        { round: 5, kills: kills(64) },
        { round: 6, kills: kills(lastFacts) },
      ],
    });
    const passed = run(64).seats;
    expect(passed[1].hitsOn).to.equal(3);
    expect(passed[0].missionKills).to.equal(5);
    expect(passed[0].missionPts).to.equal(CARDS.scoring.missionCap * CARDS.scoring.missionKill * 2);
    const missed = run(32).seats;
    expect(missed[0].missionKills).to.equal(4);
    expect(missed[0].missionPts).to.equal(CARDS.scoring.missionCap * CARDS.scoring.missionKill);
    expect(missed[1].bonus).to.equal(CARDS.scoring.allInFail);
  });
});

describe("D5 deployment gate", () => {
  const make = (chainId: number, version: number) => {
    let reads = 0;
    const pc = {
      getChainId: async () => chainId,
      readContract: async () => { reads++; return version; },
    } as unknown as Parameters<typeof assertD5Deployment>[0];
    return { pc, reads: () => reads };
  };
  it("rejects a three-pad ABI and accepts the five-pad epoch schema", () => {
    const old = parseAbi(["function createBotMatch(bytes32[3] pads, bytes proof) returns (uint256)"]);
    const d5 = parseAbi([
      "struct SeatView { bytes32 firstVulnCard; bytes32 firstMissionCard; bytes32 vulnCard; bytes32 missionCard; bytes32 intrigueCard; }",
      "function getSeat(uint256 id, uint8 seat) view returns (SeatView)",
      "function createBotMatch(bytes32[5] pads, bytes proof) returns (uint256)",
      "function createPvP(address seatB, bytes32[5] pads, bytes proof) returns (uint256)",
      "function joinPvP(uint256 id, bytes32[5] pads, bytes proof)",
    ]);
    expect(() => assertD5Abi(old)).to.throw("regenerated BlindFight D5 ABI");
    expect(() => assertD5Abi(d5)).not.to.throw();
  });
  it("fails before funding or setup on a wrong chain or legacy contract", async () => {
    let funded = 0;
    for (const [chainId, version, expected] of [[1, 5, "Sepolia"], [11155111, 4, "ruleset 5"]] as const) {
      const gate = make(chainId, version);
      const chain = Object.assign(new FakeChain(), { assertCompatible: () => assertD5Deployment(gate.pc, ZERO32) });
      chain.balance_ = 0n;
      const s = setup(chain, { ...FAST, funder: async () => { funded++; } });
      s.client.prewarm();
      await s.client.whenIdle();
      expect(chain.sent).to.have.length(0);
      expect(s.of("funding.requested")).to.have.length(0);
      s.client.createMatch();
      await s.client.whenIdle();
      expect(s.of("tx.failed")[0].error).to.contain(expected);
      expect(s.of("funding.requested")).to.have.length(0);
      expect(chain.sent).to.have.length(0);
      expect(gate.reads()).to.equal(chainId === 11155111 ? 1 : 0);
    }
    expect(funded).to.equal(0);
  });
  it("accepts ruleset 5 on Sepolia", async () => {
    const gate = make(11155111, 5);
    await assertD5Deployment(gate.pc, ZERO32);
    expect(gate.reads()).to.equal(1);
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
