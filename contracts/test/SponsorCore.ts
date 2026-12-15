import { once } from "node:events";
import { expect } from "chai";
import { Chain, MATCH_GAS, Sponsor, SponsorOptions, SponsorState, TRANSFER_GAS, sponsorFees, transferLimit } from "../sponsor/core";
import { createSponsorServer } from "../sponsor/http";

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const wallet = address(99);
const a = address(10);
const b = address(11);
const c = address(12);
const day = 86_400_000;

class MockChain implements Chain {
  balances = new Map<string, bigint>([[wallet, 10_000_000_000n]]);
  fee = 1n;
  sends: Array<{ to: string; wei: bigint }> = [];
  concurrent = 0;
  maxConcurrent = 0;
  receiptUnavailable = false;
  async getBalance(to: string) { return this.balances.get(to) ?? 0n; }
  async getFees() { return { match: this.fee, transfer: { maxFeePerGas: this.fee, maxPriorityFeePerGas: this.fee } }; }
  lastTransfer?: ReturnType<typeof sponsorFees>["transfer"];
  async sendValue(to: string, wei: bigint, quote: ReturnType<typeof sponsorFees>["transfer"]) {
    this.lastTransfer = quote;
    this.concurrent++;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.concurrent);
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.sends.push({ to, wei });
    this.concurrent--;
    return `0x${this.sends.length.toString(16).padStart(64, "0")}` as const;
  }
  async waitReceipt(hash: string) {
    if (this.receiptUnavailable) throw new Error("receipt timeout");
    const { to, wei } = this.sends[Number(BigInt(hash)) - 1];
    this.balances.set(to, (await this.getBalance(to)) + wei);
    this.balances.set(wallet, (await this.getBalance(wallet)) - wei - TRANSFER_GAS * this.fee);
    return "success" as const;
  }
}

function setup(overrides: Partial<SponsorOptions> = {}) {
  const chain = new MockChain();
  const limits: SponsorOptions = {
    wallet, invites: new Set(["red", "blue"]), open: false, floorWei: 100_000_000n,
    lowWei: 1_000_000n, capWei: 1_000_000_000n, maxGrantWei: 200_000_000n,
    addressGrants: 2, addressWei: 300_000_000n, inviteGrants: 3, ipRequests: 20, ...overrides,
  };
  let now = 0;
  const sponsor = new Sponsor(chain, limits, () => now);
  const fund = (to = a, invite = "red", ip = "127.0.0.1") => sponsor.fund(to, invite, ip);
  return { sponsor, chain, fund, limits, advance: (ms: number) => { now += ms; } };
}

const denied = (reason: string) => ({ status: "denied", reason });
const already = { status: "already-funded" };

describe("SponsorCore", () => {
  it("validates invites and addresses before sending", async () => {
    const { fund, chain } = setup();
    expect(await fund(a, "wrong")).to.deep.equal(denied("invalid-invite"));
    expect(await fund(address(0))).to.deep.equal(denied("invalid-address"));
    expect(await fund(wallet)).to.deep.equal(denied("invalid-address"));
    expect(chain.sends).to.be.empty;
  });

  it("can explicitly open funding without invite codes", async () => {
    const { fund } = setup({ open: true, inviteGrants: 1 });
    expect((await fund(a, "")).status).to.equal("funded");
    expect((await fund(b, "")).status).to.equal("funded");
  });

  it("computes the fee-based target and sends only the shortfall", async () => {
    const { chain, fund } = setup({ maxGrantWei: 300_000_000n });
    chain.fee = 3n;
    chain.balances.set(a, 10_000_000n);
    const needed = MATCH_GAS * 2n * chain.fee - 10_000_000n;
    expect(await fund()).to.include({ status: "funded", amountWei: needed.toString() });
    expect(chain.sends).to.deep.equal([{ to: a, wei: needed }]);
  });

  it("returns already-funded at the floor, without sending", async () => {
    const { chain, fund } = setup();
    chain.balances.set(a, 100_000_000n);
    expect(await fund()).to.deep.equal(already);
    expect(chain.sends).to.be.empty;
  });

  it("enforces an address grant count, reset on the next UTC day", async () => {
    const { chain, fund, advance } = setup({ addressGrants: 1 });
    expect((await fund()).status).to.equal("funded");
    chain.balances.set(a, 0n);
    expect(await fund(a, "blue")).to.deep.equal(denied("address-quota"));
    advance(day);
    expect((await fund()).status).to.equal("funded");
  });

  it("enforces the address's daily cumulative wei quota", async () => {
    const { chain, fund } = setup({ addressWei: 150_000_000n });
    await fund();
    chain.balances.set(a, 0n);
    const mixedCaseA = `0x${a.slice(2).toUpperCase()}` as const;
    expect(await fund(mixedCaseA)).to.deep.equal(denied("address-quota"));
  });

  it("enforces the invite quota across addresses", async () => {
    const { fund } = setup({ inviteGrants: 1 });
    expect((await fund()).status).to.equal("funded");
    expect(await fund(b)).to.deep.equal(denied("invite-quota"));
    expect((await fund(b, "blue")).status).to.equal("funded");
  });

  it("rate-limits each IP, including failed invite attempts", async () => {
    const { fund, advance } = setup({ ipRequests: 1 });
    expect(await fund(a, "bad")).to.deep.equal(denied("invalid-invite"));
    expect(await fund(a)).to.deep.equal(denied("rate-limit"));
    expect((await fund(a, "red", "127.0.0.2")).status).to.equal("funded");
    advance(60_000);
    expect((await fund(b)).status).to.equal("funded");
  });

  it("refuses spending above the cap, including after a restart", async () => {
    let snapshot: SponsorState | undefined;
    const { chain, limits } = setup({ capWei: 150_000_000n });
    const service = new Sponsor(chain, limits, () => 0, undefined, (state) => {
      snapshot = JSON.parse(JSON.stringify(state)) as SponsorState;
    });
    expect((await service.fund(a, "red", "ip")).status).to.equal("funded");
    const restarted = new Sponsor(chain, limits, () => day, snapshot);
    expect(await restarted.fund(b, "blue", "ip")).to.deep.equal(denied("spend-cap"));
    expect(await restarted.health()).to.include({ spentWei: "100000000", capWei: "150000000" });
  });

  it("refuses a depleted sponsor even when it can cover value but not gas", async () => {
    const { chain, fund, sponsor } = setup({ lowWei: 200_000_000n });
    chain.balances.set(wallet, 100_000_000n + TRANSFER_GAS - 1n);
    expect(await fund()).to.deep.equal(denied("sponsor-empty"));
    expect(await sponsor.health()).to.include({ ok: true, lowBalance: true, spentWei: "0" });
    expect(chain.sends).to.be.empty;
  });

  it("denies a fee spike if the target is over the limit, even for a small shortfall", async () => {
    const { chain, fund } = setup();
    chain.fee = 3n;
    chain.balances.set(a, MATCH_GAS * 2n * chain.fee - 1n);
    expect(await fund()).to.deep.equal(denied("fee-spike"));
    expect(chain.sends).to.be.empty;
  });

  it("funds simultaneous requests for the same burner with one tx", async () => {
    const { chain, fund } = setup();
    const results = await Promise.all([fund(), fund()]);
    expect(results.map((result) => result.status)).to.deep.equal(["funded", "already-funded"]);
    expect(chain.sends).to.have.length(1);
  });

  it("serializes sends across different burners", async () => {
    const { chain, fund } = setup();
    const results = await Promise.all([fund(a), fund(b), fund(c)]);
    expect(results.every((result) => result.status === "funded")).to.equal(true);
    expect(chain.sends).to.have.length(3);
    expect(chain.maxConcurrent).to.equal(1);
  });

  it("does not send a second tx while an earlier receipt is unknown, even after restart", async () => {
    let snapshot: SponsorState | undefined;
    const { chain, limits } = setup();
    chain.receiptUnavailable = true;
    const service = new Sponsor(chain, limits, () => 0, undefined, (state) => {
      snapshot = JSON.parse(JSON.stringify(state)) as SponsorState;
    });
    expect((await service.fund(a, "red", "ip")).status).to.equal("funded");
    const restarted = new Sponsor(chain, limits, () => 0, snapshot);
    expect(await restarted.fund(a, "red", "ip")).to.deep.equal(denied("pending"));
    chain.receiptUnavailable = false;
    expect(await restarted.fund(a, "red", "ip")).to.deep.equal(already);
    expect(chain.sends).to.have.length(1);
  });

  it("serves health, CORS preflight and funding over HTTP without accepting a client amount", async () => {
    const { sponsor, chain } = setup();
    const origin = "https://game.example";
    const server = createSponsorServer(sponsor, origin, false);
    const listening = once(server, "listening");
    server.listen(0, "127.0.0.1");
    await listening;
    try {
      const bound = server.address();
      if (!bound || typeof bound === "string") throw new Error("Expected local TCP listener");
      const base = `http://127.0.0.1:${bound.port}`;
      const preflight = await fetch(`${base}/fund`, { method: "OPTIONS", headers: { Origin: origin } });
      expect(preflight.status).to.equal(204);
      expect(preflight.headers.get("access-control-allow-origin")).to.equal(origin);
      const post = (data: unknown) => fetch(`${base}/fund`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      const malformed = await post({ invite: "red" });
      expect(malformed.status).to.equal(400);
      expect(await malformed.json()).to.deep.equal(denied("invalid-request"));
      const funded = await post({ address: a, invite: "red", amountWei: "999999999999999999" });
      expect(await funded.json()).to.include({ status: "funded", amountWei: "100000000" });
      const health = await fetch(`${base}/health`);
      expect(await health.json()).to.include({ ok: true, spentWei: "100000000", lowBalance: false });
      expect(chain.sends).to.have.length(1);
    } finally {
      const closed = once(server, "close");
      server.close();
      await closed;
    }
  });
});

describe("Sepolia transfer bounds", function () {
  it("boosts only the grant transfer, leaving match pricing at the viem quote", () => {
    expect(sponsorFees(100n, 3n)).to.deep.equal({ match: 123n,
      transfer: { maxPriorityFeePerGas: 2_000_000_000n, maxFeePerGas: 2_000_000_200n } });
    expect(sponsorFees(5_000_000_000n, 4_000_000_000n).transfer).to.deep.equal({
      maxPriorityFeePerGas: 6_000_000_000n, maxFeePerGas: 16_000_000_000n });
  });

  it("caps both transfer fees and refuses an unmineable base fee", () => {
    expect(sponsorFees(25_000_000_000n, 1n).transfer.maxFeePerGas).to.equal(50_000_000_000n);
    expect(sponsorFees(1n, 4_000_000_000n, 3_000_000_000n).transfer).to.deep.equal({
      maxPriorityFeePerGas: 3_000_000_000n, maxFeePerGas: 3_000_000_000n });
    expect(() => sponsorFees(100n, 1n, 99n)).to.throw();
  });

  it("reserves the boosted transfer fee before counting or sending the original grant", async () => {
    const { chain, fund, sponsor } = setup();
    chain.getFees = async () => sponsorFees(0n, 1n);
    chain.balances.set(wallet, 100_000_000n + TRANSFER_GAS * 2_000_000_000n - 1n);
    expect(await fund()).to.deep.equal(denied("sponsor-empty"));
    expect(chain.sends).to.be.empty;
    expect((await sponsor.health()).spentWei).to.equal("0");
    chain.balances.set(wallet, 100_000_000n + TRANSFER_GAS * 2_000_000_000n);
    expect(await fund()).to.include({ status: "funded", amountWei: "100000000" });
    expect(chain.lastTransfer).to.deep.equal({ maxPriorityFeePerGas: 2_000_000_000n, maxFeePerGas: 2_000_000_000n });
  });

  it("covers new accounts and limits the fee reservation", function () {
    expect(transferLimit(21_000n)).to.equal(25_200n);
    expect(transferLimit(207_391n)).to.equal(248_870n);
    expect(transferLimit(300_000n)).to.equal(TRANSFER_GAS);
    expect(() => transferLimit(300_001n)).to.throw();
    expect(() => transferLimit(0n)).to.throw();
  });
});
