// Secret League SDK (ARCH §5). Framework-agnostic: viem + ./fhe only.
// Source of truth: contracts/client/league.ts. Mirror byte-for-byte to game/src/chain/sdk/league.ts.
// Reads use the public client; writes use the burner wallet with nonce "pending" and one retry on a nonce clash,
// because the match ledger sends from the same burner.
import type { Hex, PublicClient, WalletClient } from "viem";
import { encryptBuild, userDecrypt } from "./fhe";
import type { FhevmClient } from "./fhe";
import { GAME_VIEW_ABI, SECRET_LEAGUE_ABI } from "./league-abi";

export const FACTION_COUNT = 3;
export const LEAGUE_DAYS = 7;
export const MAX_STARTS = 10;
export type FactionId = 0 | 1 | 2;

export interface LeagueConfig {
  league: Hex;
  game: Hex;
  rpcUrl?: string;
}

export interface SeasonState {
  started: boolean;
  /** Unix seconds; 0 before startSeason. */
  seasonStart: number;
  /** 0..6 */
  day: number;
  active: boolean;
  dayLen: number;
  grace: number;
  /** Unix seconds of the next day boundary while active; 0 otherwise. */
  nextDayAt: number;
  ended: boolean;
}

export interface MyLeague {
  startsUsed: number;
  pickedToday: boolean;
  /** Decrypted today's faction; null if no pick today or decrypt was not requested. */
  todayFaction: FactionId | null;
  /** Own encrypted faction points (decrypted); zeros when decrypt is false. */
  pts: [number, number, number];
  overall: number;
}

export interface DayResult {
  day: number;
  published: boolean;
  pts: [number, number, number];
  counts: [number, number, number];
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_HANDLE = ("0x" + "0".repeat(64)) as Hex;
const PHASE_SETTLED = 4; // BlindFight.Phase.Settled
const PHASE_ABORTED = 5; // BlindFight.Phase.Aborted
const SKIP_ERRORS = ["NotStarted", "SeasonOver", "NoPick", "NoStartsLeft", "AlreadyRated", "NotFreshBotMatch"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string; cause?: unknown };
  return [x?.shortMessage, x?.message, (x?.cause as { message?: string } | undefined)?.message].filter(Boolean).join(" | ");
};
const tuple3 = (a: readonly (number | bigint)[]): [number, number, number] => [Number(a[0]), Number(a[1]), Number(a[2])];

/** League config from build env. Null = no league deployed: the UI runs in demo mode. */
export function leagueConfig(env: Record<string, string | undefined>): LeagueConfig | null {
  const league = (env.VITE_SECRET_LEAGUE_ADDRESS ?? "").trim();
  const game = (env.VITE_BLINDFIGHT_ADDRESS ?? "").trim();
  if (!ADDRESS_RE.test(league) || !ADDRESS_RE.test(game)) return null;
  const rpcUrl = (env.VITE_SEPOLIA_RPC ?? "").trim() || undefined;
  return { league: league as Hex, game: game as Hex, rpcUrl };
}

export class LeagueClient {
  /** Poll interval and attempts for a fresh match id that a lagging RPC does not show yet. */
  matchVisibleRetries = 4;
  retryMs = 2_000;

  constructor(
    readonly cfg: LeagueConfig,
    private wallet: WalletClient,
    private rpc: PublicClient,
    private fhe: () => Promise<FhevmClient>,
  ) {}

  get address(): Hex {
    const a = this.wallet.account?.address;
    if (!a) throw new Error("LeagueClient: wallet has no account");
    return a as Hex;
  }

  private read<T>(functionName: string, args: readonly unknown[] = [], blockNumber?: bigint): Promise<T> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (this.rpc as any).readContract({ address: this.cfg.league, abi: SECRET_LEAGUE_ABI, functionName, args, blockNumber });
  }

  async season(): Promise<SeasonState> {
    const [start, dayLen, grace, block] = await Promise.all([
      this.read<bigint>("seasonStart"),
      this.read<bigint>("DAY"),
      this.read<bigint>("GRACE"),
      this.rpc.getBlock(),
    ]);
    const now = Number(block.timestamp);
    const s = Number(start), len = Number(dayLen);
    const started = s > 0;
    const elapsed = started ? Math.floor((now - s) / len) : 0;
    const ended = started && elapsed >= LEAGUE_DAYS;
    const active = started && !ended;
    const day = !started ? 0 : Math.min(elapsed, LEAGUE_DAYS - 1);
    return { started, seasonStart: s, day, active, dayLen: len, grace: Number(grace), nextDayAt: active ? s + (day + 1) * len : 0, ended };
  }

  async days(): Promise<DayResult[]> {
    const rows = await Promise.all(
      Array.from({ length: LEAGUE_DAYS }, (_, d) =>
        this.read<readonly [boolean, readonly number[], readonly number[]]>("dayResult", [d]),
      ),
    );
    return rows.map(([published, pts, counts], day) => ({ day, published, pts: tuple3(pts), counts: tuple3(counts) }));
  }

  async mine(decrypt = true): Promise<MyLeague> {
    const [s, mh] = await Promise.all([
      this.season(),
      this.read<readonly [readonly Hex[], Hex, number, number]>("myHandles", [this.address]),
    ]);
    const [ptsH, todayH, startsUsed, picked] = mh;
    const pickedToday = s.active && (Number(picked) & (1 << s.day)) !== 0;
    const out: MyLeague = { startsUsed: Number(startsUsed), pickedToday, todayFaction: null, pts: [0, 0, 0], overall: 0 };
    if (!decrypt) return out;
    const wanted = [...ptsH, ...(pickedToday ? [todayH] : [])].filter((h) => h !== ZERO_HANDLE);
    if (wanted.length === 0) return out;
    const { values } = await userDecrypt(await this.fhe(), this.cfg.league, wanted);
    out.pts = tuple3(ptsH.map((h) => (h === ZERO_HANDLE ? 0n : values[h] ?? 0n)));
    out.overall = out.pts[0] + out.pts[1] + out.pts[2];
    if (pickedToday && todayH !== ZERO_HANDLE) out.todayFaction = Number(values[todayH]) as FactionId;
    return out;
  }

  /** Encrypt and lock today's faction. Resolves after the receipt; throws on revert (e.g. AlreadyPicked). */
  async pickFaction(f: FactionId): Promise<Hex> {
    if (!Number.isInteger(f) || f < 0 || f >= FACTION_COUNT) throw new Error(`invalid faction ${f}`);
    const enc = await encryptBuild(await this.fhe(), this.cfg.league, this.address, [f]);
    return this.write("pickFaction", [enc.handles[0], enc.inputProof]);
  }

  /** Register a fresh Bot match as rated. 'skipped' when the season, the pick, the cap or the match does not allow it. */
  async startRated(matchId: string): Promise<Hex | "skipped"> {
    const id = BigInt(matchId);
    for (let attempt = 0; ; attempt++) {
      try {
        await this.simulate("startRated", [id]);
        break;
      } catch (e) {
        const name = SKIP_ERRORS.find((n) => errText(e).includes(n));
        // A load-balanced RPC may not show the new match or the just-mined pick yet: NotFreshBotMatch and NoPick are
        // retried a few times before they count as a skip.
        if ((name === "NotFreshBotMatch" || name === "NoPick") && attempt < this.matchVisibleRetries) {
          await sleep(this.retryMs);
          continue;
        }
        if (name) return "skipped";
        throw e;
      }
    }
    return this.write("startRated", [id]);
  }

  /**
   * League credit state of a match, read at one block: 'credited' only from the league's own flag. A settled or
   * aborted match without that flag is 'skipped' (unrated, late, or the callback reverted: LeagueCreditFailed).
   */
  async creditOf(matchId: string): Promise<"credited" | "skipped" | "pending"> {
    const id = BigInt(matchId);
    const blockNumber = await this.rpc.getBlockNumber({ cacheTime: 0 }); // viem caches the block number by default
    const [r, m] = await Promise.all([
      this.read<readonly [Hex, number, boolean]>("rated", [id], blockNumber),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (this.rpc as any).readContract({ address: this.cfg.game, abi: GAME_VIEW_ABI, functionName: "getMatch", args: [id], blockNumber }) as Promise<{ phase: number }>,
    ]);
    if (r[2]) return "credited";
    const phase = Number(m.phase);
    if (phase === PHASE_SETTLED || phase === PHASE_ABORTED) return "skipped";
    return "pending";
  }

  private async simulate(functionName: string, args: readonly unknown[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (this.rpc as any).simulateContract({ address: this.cfg.league, abi: SECRET_LEAGUE_ABI, functionName, args, account: this.wallet.account });
  }

  private async write(functionName: string, args: readonly unknown[]): Promise<Hex> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpc = this.rpc as any;
    const account = this.wallet.account!;
    // The estimate can reach a node that lags behind the simulation that just passed: retry the same lag errors.
    let gas: bigint;
    for (let attempt = 0; ; attempt++) {
      try {
        gas = (await rpc.estimateContractGas({ address: this.cfg.league, abi: SECRET_LEAGUE_ABI, functionName, args, account })) as bigint;
        break;
      } catch (e) {
        if (attempt < this.matchVisibleRetries && /NoPick|NotFreshBotMatch/.test(errText(e))) { await sleep(this.retryMs); continue; }
        throw e;
      }
    }
    for (let attempt = 0; ; attempt++) {
      const nonce = await this.rpc.getTransactionCount({ address: account.address, blockTag: "pending" });
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const hash = (await (this.wallet as any).writeContract({
          address: this.cfg.league, abi: SECRET_LEAGUE_ABI, functionName, args, account,
          chain: this.wallet.chain ?? null, nonce, gas: (gas * 12n) / 10n,
        })) as Hex;
        const rc = await this.rpc.waitForTransactionReceipt({ hash });
        if (rc.status !== "success") throw new Error(`${functionName} reverted: ${hash}`);
        return hash;
      } catch (e) {
        if (attempt < 3 && /nonce too low|replacement (transaction )?underpriced/i.test(errText(e))) {
          await sleep(this.retryMs);
          continue;
        }
        throw e;
      }
    }
  }
}
