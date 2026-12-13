// D5 source: contracts/client/queue.ts. Sync changes from the contract workspace.
// Job queue with retry. Two lanes:
//  - serial lane (`enqueue`): one job at a time in enqueue order (nonce order). A job that fails for good
//    stalls the lane (later jobs depend on it) until `retry(id)` succeeds.
//  - detached lane (`detach`): runs at once, never blocks the serial lane (decrypts).
// Nothing here throws into the caller: failures go to hooks.
import type { JobKind } from "./events";

export type JobStatus = "queued" | "running" | "retrying" | "done" | "failed";

export interface JobInfo {
  id: string;
  label: string;
  kind: JobKind;
  round?: number;
  status: JobStatus;
  attempts: number;
  error?: string;
}

export interface RetryPolicy {
  maxAttempts: number;
  /** Total time budget in ms, measured from the first attempt. */
  deadlineMs: number;
  /** Delay before the attempt after the failed attempt number `attempt` (1-based). The queue adds +-25% jitter. */
  delayMs: (attempt: number) => number;
  /**
   * R2-7: an error that is final once the job ran `elapsedMs` (for example an ACL denial that is still there after
   * the coprocessor lag window). Before that it is treated as lag and retried.
   */
  fatal?: (reason: string, elapsedMs: number) => boolean;
}

/** Relayer/ACL answers that mean "not allowed". Shortly after a tx they are usually lag; later they are a real denial. */
export const DENIAL = /not (allowed|authori[sz]ed|entitled|permitted)|acl|denied|unauthori[sz]ed/i;
export const DENIAL_GRACE_MS = 45_000;

export interface JobSpec<R = void> {
  label: string;
  kind: JobKind;
  round?: number;
  run: () => Promise<R>;
  /** Called synchronously after success; use it to spawn follow-up jobs. Errors are swallowed. */
  after?: (result: R) => void;
}

export interface QueueHooks {
  retry(job: JobInfo, attempt: number, maxAttempts: number, reason: string, nextInMs: number): void;
  failed(job: JobInfo, error: string): void;
}

/** Throw this from a job to fail at once without retries (bad input, impossible state). */
export class NonRetryable extends Error {}

export const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export const DEFAULT_POLICIES: Record<JobKind, RetryPolicy> = {
  tx: { maxAttempts: 3, deadlineMs: Infinity, delayMs: (a) => 1500 * a },
  // Coprocessor lag is 0-18 s after a tx; allow ~60 s before giving up.
  decrypt: {
    maxAttempts: Infinity,
    deadlineMs: 90_000,
    delayMs: (a) => Math.min(1500 + 500 * a, 5000),
    fatal: (reason, elapsed) => DENIAL.test(reason) && elapsed > DENIAL_GRACE_MS,
  },
};

interface Rec {
  info: JobInfo;
  spec: JobSpec<unknown>;
  serial: boolean;
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class JobQueue {
  private recs = new Map<string, Rec>();
  private order: string[] = [];
  private pending: Rec[] = [];
  private running = false;
  private stalled = false;
  private detached = 0;
  private seq = 0;

  constructor(
    private hooks: QueueHooks,
    private policies: Record<JobKind, RetryPolicy> = DEFAULT_POLICIES,
    private sleep: (ms: number) => Promise<void> = sleepMs,
    private now: () => number = Date.now,
    private random: () => number = Math.random,
  ) {}

  enqueue<R>(spec: JobSpec<R>): string {
    const rec = this.make(spec as JobSpec<unknown>, true);
    this.pending.push(rec);
    void this.pump();
    return rec.info.id;
  }

  detach<R>(spec: JobSpec<R>): string {
    const rec = this.make(spec as JobSpec<unknown>, false);
    void this.runDetached(rec);
    return rec.info.id;
  }

  /** Re-run a failed job. Returns false when the id is unknown or the job did not fail. */
  retry(id: string): boolean {
    const rec = this.recs.get(id);
    if (!rec || rec.info.status !== "failed") return false;
    rec.info.status = "queued";
    rec.info.attempts = 0;
    rec.info.error = undefined;
    if (rec.serial) {
      this.stalled = false;
      void this.pump();
    } else {
      void this.runDetached(rec);
    }
    return true;
  }

  list(): JobInfo[] {
    return this.order.map((id) => ({ ...this.recs.get(id)!.info }));
  }

  get(id: string): JobInfo | undefined {
    const r = this.recs.get(id);
    return r ? { ...r.info } : undefined;
  }

  /** True when nothing is running and the serial lane is empty or stalled. */
  isIdle(): boolean {
    return !this.running && this.detached === 0 && (this.pending.length === 0 || this.stalled);
  }

  async idle(): Promise<void> {
    while (!this.isIdle()) await this.sleep(2);
  }

  private make(spec: JobSpec<unknown>, serial: boolean): Rec {
    const id = `${spec.kind}-${++this.seq}`;
    const rec: Rec = { serial, spec, info: { id, label: spec.label, kind: spec.kind, round: spec.round, status: "queued", attempts: 0 } };
    this.recs.set(id, rec);
    this.order.push(id);
    return rec;
  }

  private async pump(): Promise<void> {
    if (this.running || this.stalled) return;
    this.running = true;
    try {
      while (this.pending.length > 0 && !this.stalled) {
        const rec = this.pending[0];
        const res = await this.execute(rec);
        if (res.ok) {
          this.pending.shift();
          this.after(rec, res.value);
        } else {
          // A tx.failed listener may already have queued a retry while this pump was running.
          this.stalled = rec.info.status !== "queued";
        }
      }
    } finally {
      this.running = false;
    }
  }

  private bounded<T>(p: Promise<T>, deadline: number): Promise<T> {
    if (!Number.isFinite(deadline)) return p;
    const left = deadline - this.now();
    if (left <= 0) return Promise.reject(new Error("job deadline passed"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error("job deadline passed")), left)));
    return Promise.race([p, cut]).finally(() => clearTimeout(timer));
  }

  private async runDetached(rec: Rec): Promise<void> {
    this.detached++;
    try {
      const res = await this.execute(rec);
      if (res.ok) this.after(rec, res.value);
    } finally {
      this.detached--;
    }
  }

  private after(rec: Rec, value: unknown) {
    try {
      rec.spec.after?.(value);
    } catch {
      // Follow-up wiring must not break the lane.
    }
  }

  private async execute(rec: Rec): Promise<{ ok: true; value: unknown } | { ok: false }> {
    const pol = this.policies[rec.spec.kind];
    const start = this.now();
    // R2-7: one absolute deadline for the whole job; each attempt is cut at the time that is left.
    const deadline = start + pol.deadlineMs;
    for (;;) {
      rec.info.attempts++;
      rec.info.status = "running";
      try {
        const value = await this.bounded(rec.spec.run(), deadline);
        rec.info.status = "done";
        return { ok: true, value };
      } catch (e) {
        const reason = errMessage(e);
        const attempt = rec.info.attempts;
        const base = pol.delayMs(attempt);
        const delay = Math.max(0, Math.round(base * (0.75 + 0.5 * this.random())));
        const exhausted =
          e instanceof NonRetryable ||
          attempt >= pol.maxAttempts ||
          this.now() + delay >= deadline ||
          (pol.fatal?.(reason, this.now() - start) ?? false);
        if (exhausted) {
          rec.info.status = "failed";
          rec.info.error = reason;
          try {
            this.hooks.failed({ ...rec.info }, reason);
          } catch {
            // hooks are best effort
          }
          return { ok: false };
        }
        rec.info.status = "retrying";
        try {
          this.hooks.retry({ ...rec.info }, attempt, pol.maxAttempts, reason, delay);
        } catch {
          // hooks are best effort
        }
        await this.sleep(delay);
      }
    }
  }
}
