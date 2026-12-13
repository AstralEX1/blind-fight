// R2-7: the retry budget of a job is an absolute deadline; each attempt is cut at the time that is left;
// delays get jitter; an ACL denial is lag inside the grace window and final after it.
import { expect } from "chai";
import { DENIAL, JobQueue } from "../client/queue";
import type { JobInfo, RetryPolicy } from "../client/queue";

type Log = { retries: { attempt: number; next: number; reason: string }[]; failed: { job: JobInfo; error: string }[] };
function make(decrypt: RetryPolicy, opts: { now?: () => number; random?: () => number } = {}) {
  const log: Log = { retries: [], failed: [] };
  const q = new JobQueue(
    {
      retry: (_j, attempt, _m, reason, next) => log.retries.push({ attempt, next, reason }),
      failed: (job, error) => log.failed.push({ job, error }),
    },
    { tx: { maxAttempts: 3, deadlineMs: Infinity, delayMs: () => 1 }, decrypt },
    (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    opts.now ?? Date.now,
    opts.random ?? Math.random,
  );
  return { q, log };
}

describe("JobQueue retry budget (R2-7)", function () {
  it("cuts a hung attempt at the absolute deadline", async () => {
    const { q, log } = make({ maxAttempts: Infinity, deadlineMs: 40, delayMs: () => 1 });
    const t0 = Date.now();
    q.detach({ label: "hung decrypt", kind: "decrypt", run: () => new Promise<never>(() => undefined) });
    await q.idle();
    expect(Date.now() - t0).to.be.lessThan(500);
    expect(log.failed[0].error).to.contain("deadline");
  });

  it("does not start a retry that would end after the deadline", async () => {
    let calls = 0;
    const { q, log } = make({ maxAttempts: Infinity, deadlineMs: 50, delayMs: () => 1_000 });
    q.detach({
      label: "slow",
      kind: "decrypt",
      run: async () => {
        calls++;
        throw new Error("relayer down");
      },
    });
    await q.idle();
    expect(calls).to.equal(1);
    expect(log.failed).to.have.length(1);
  });

  it("adds +-25% jitter to the delay", async () => {
    const { q, log } = make({ maxAttempts: 2, deadlineMs: 10_000, delayMs: () => 100 }, { random: () => 0 });
    q.detach({ label: "x", kind: "decrypt", run: () => Promise.reject(new Error("lag")) });
    await q.idle();
    expect(log.retries[0].next).to.equal(75);
  });

  it("treats an ACL denial as lag inside the grace window and as final after it", async () => {
    let clock = 0;
    const policy: RetryPolicy = {
      maxAttempts: Infinity,
      deadlineMs: 1e9,
      delayMs: () => 1,
      fatal: (reason, elapsed) => DENIAL.test(reason) && elapsed > 45_000,
    };
    const { q, log } = make(policy, { now: () => clock });
    let calls = 0;
    q.detach({
      label: "user decrypt",
      kind: "decrypt",
      run: async () => {
        calls++;
        clock += 20_000; // each attempt takes 20 s of fake time
        throw new Error("User 0xabc is not allowed to decrypt handle");
      },
    });
    await q.idle();
    expect(calls).to.equal(3); // 20 s and 40 s: lag; 60 s: denial
    expect(log.retries).to.have.length(2);
    expect(log.failed[0].error).to.contain("not allowed");
  });
});
