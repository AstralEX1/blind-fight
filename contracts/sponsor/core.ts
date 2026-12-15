import { createHash } from "node:crypto";

export type Hex = `0x${string}`;
export const MATCH_GAS = 45_000_000n;
// Upper bound for the balance reserve. Creating a fresh account can cost more than a transfer to an existing one.
export const TRANSFER_GAS = 360_000n;
export function transferLimit(estimate: bigint): bigint {
  const limit = (estimate * 12n + 9n) / 10n;
  if (estimate <= 0n || limit > TRANSFER_GAS) throw new Error("Transfer estimate outside sponsor budget");
  return limit;
}
const DAY_MS = 86_400_000;
const IP_WINDOW_MS = 60_000;
const MAX_QUEUED = 16;

export const DEFAULT_TRANSFER_FEE_CAP = 50_000_000_000n;
export function sponsorFees(base: bigint, priority: bigint, cap = DEFAULT_TRANSFER_FEE_CAP) {
  if (base < 0n || priority < 0n || cap <= base) throw new Error("Transfer fee outside sponsor budget");
  // Only the sponsor transfer gets the boost. Pricing 90M match gas at this tip would trip the grant cap.
  const match = base * 12n / 10n + priority; // viem's default EIP-1559 quote
  const boosted = priority * 3n / 2n;
  const tip = boosted < 2_000_000_000n ? 2_000_000_000n : boosted;
  const max = base * 2n + tip;
  return { match, transfer: { maxPriorityFeePerGas: tip > cap ? cap : tip, maxFeePerGas: max > cap ? cap : max } };
}

type Fees = ReturnType<typeof sponsorFees>;
export interface Chain {
  getBalance(address: Hex): Promise<bigint>;
  getFees(): Promise<Fees>;
  sendValue(to: Hex, wei: bigint, quote: Fees["transfer"]): Promise<Hex>;
  waitReceipt(hash: Hex): Promise<"success" | "reverted">;
}

export interface SponsorOptions {
  wallet: Hex;
  invites: ReadonlySet<string>;
  open: boolean;
  floorWei: bigint;
  lowWei: bigint;
  capWei: bigint;
  maxGrantWei: bigint;
  addressGrants: number;
  addressWei: bigint;
  inviteGrants: number;
  ipRequests: number;
}

export interface SponsorState {
  spentWei: string;
  day: number;
  addresses: Record<string, { grants: number; wei: string }>;
  invites: Record<string, number>;
  pending: Record<string, { txHash?: Hex }>;
}

type Result =
  | { status: "funded"; txHash: Hex; amountWei: string }
  | { status: "already-funded" }
  | { status: "denied"; reason: string };
const deny = (reason: string): Result => ({ status: "denied", reason });

export class Sponsor {
  private tail = Promise.resolve();
  private queued = 0;
  private readonly active = new Map<Hex, Promise<Result>>();
  private readonly ips = new Map<string, number>();
  private ipWindow = -1;
  private lowPreviously = false;
  private state: SponsorState;

  constructor(
    private readonly chain: Chain,
    private readonly options: SponsorOptions,
    private readonly now = Date.now,
    state?: SponsorState,
    private readonly save: (state: SponsorState) => void = () => {},
    private readonly warn: (message: string) => void = () => {},
  ) {
    this.state = state ?? { spentWei: "0", day: -1, addresses: {}, invites: {}, pending: {} };
  }

  private update(edit: (next: SponsorState) => void) {
    const next = structuredClone(this.state);
    edit(next);
    this.save(next);
    this.state = next;
  }

  private async walletBalance() {
    const balance = await this.chain.getBalance(this.options.wallet);
    const low = balance < this.options.lowWei;
    if (low && !this.lowPreviously) this.warn("Sponsor wallet balance is below SPONSOR_LOW_WEI");
    this.lowPreviously = low;
    return balance;
  }

  async health() {
    try {
      const balance = await this.walletBalance();
      return {
        ok: true, sponsorBalanceWei: balance.toString(), lowBalance: balance < this.options.lowWei,
        spentWei: this.state.spentWei, capWei: this.options.capWei.toString(),
      };
    } catch {
      return {
        ok: false, sponsorBalanceWei: null, lowBalance: null,
        spentWei: this.state.spentWei, capWei: this.options.capWei.toString(),
      };
    }
  }

  fund(rawAddress: string, invite: string, ip: string): Promise<Result> {
    const window = Math.floor(this.now() / IP_WINDOW_MS);
    if (window !== this.ipWindow) {
      this.ipWindow = window;
      this.ips.clear();
    }
    const count = this.ips.get(ip) ?? 0;
    if (count >= this.options.ipRequests || (count === 0 && this.ips.size >= 10_000)) {
      return Promise.resolve(deny("rate-limit"));
    }
    this.ips.set(ip, count + 1);
    if (!this.options.open && !this.options.invites.has(invite)) return Promise.resolve(deny("invalid-invite"));
    const to = rawAddress.toLowerCase() as Hex;
    if (!/^0x[0-9a-f]{40}$/.test(to) || /^0x0{40}$/.test(to) || to === this.options.wallet.toLowerCase()) {
      return Promise.resolve(deny("invalid-address"));
    }
    const active = this.active.get(to);
    if (active) {
      return active.then((result) => result.status === "funded" && !this.state.pending[to]
        ? { status: "already-funded" } : result);
    }
    if (this.queued >= MAX_QUEUED) return Promise.resolve(deny("busy"));
    const inviteId = this.options.open ? undefined : createHash("sha256").update(invite).digest("hex");
    this.queued++;
    const job = this.tail.then(() => this.topUp(to, inviteId)).catch(() => {
      // RPC errors can contain credentials or full signed transactions. Do not log them.
      this.warn("Sponsor funding operation failed; check RPC and state storage");
      return deny("unavailable");
    }).finally(() => {
      this.queued--;
      this.active.delete(to);
    });
    this.active.set(to, job);
    this.tail = job.then(() => {});
    return job;
  }

  private async receipt(to: Hex, hash: Hex) {
    let status: "success" | "reverted";
    try {
      status = await this.chain.waitReceipt(hash);
    } catch {
      return undefined;
    }
    this.update((state) => { delete state.pending[to]; });
    return status;
  }

  private async topUp(to: Hex, inviteId: string | undefined): Promise<Result> {
    const readTarget = async () => {
      const [balance, fees] = await Promise.all([this.chain.getBalance(to), this.chain.getFees()]);
      const matchFee = fees.match * MATCH_GAS * 2n;
      const target = matchFee > this.options.floorWei ? matchFee : this.options.floorWei;
      return { balance, transfer: fees.transfer, target };
    };
    let { balance, transfer, target } = await readTarget();
    if (balance >= target) return { status: "already-funded" };

    const pending = this.state.pending[to];
    if (pending) {
      if (!pending.txHash || !await this.receipt(to, pending.txHash)) return deny("pending");
      ({ balance, transfer, target } = await readTarget());
      if (balance >= target) return { status: "already-funded" };
    }
    if (target > this.options.maxGrantWei) return deny("fee-spike");
    const amount = target - balance;

    const day = Math.floor(this.now() / DAY_MS);
    const sameDay = day <= this.state.day;
    const previous = sameDay ? this.state.addresses[to] : undefined;
    const grants = previous?.grants ?? 0;
    const addressWei = BigInt(previous?.wei ?? "0") + amount;
    if (grants >= this.options.addressGrants || addressWei > this.options.addressWei) return deny("address-quota");
    const inviteGrants = (sameDay && inviteId ? this.state.invites[inviteId] : undefined) ?? 0;
    if (inviteId && inviteGrants >= this.options.inviteGrants) return deny("invite-quota");
    const spent = BigInt(this.state.spentWei) + amount;
    if (spent > this.options.capWei) return deny("spend-cap");
    if (await this.walletBalance() < amount + TRANSFER_GAS * transfer.maxFeePerGas) return deny("sponsor-empty");

    // Reserve before broadcasting: a crash or ambiguous RPC error must not reset these limits.
    this.update((state) => {
      if (!sameDay) {
        state.day = day;
        state.addresses = {};
        state.invites = {};
      }
      state.spentWei = spent.toString();
      state.addresses[to] = { grants: grants + 1, wei: addressWei.toString() };
      if (inviteId) state.invites[inviteId] = inviteGrants + 1;
      state.pending[to] = {};
    });
    const txHash = await this.chain.sendValue(to, amount, transfer);
    this.update((state) => { state.pending[to] = { txHash }; });
    if (await this.receipt(to, txHash) === "reverted") return deny("tx-reverted");
    return { status: "funded", txHash, amountWei: amount.toString() };
  }
}
