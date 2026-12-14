// Read-only Sepolia regression. Run `npx hardhat compile && npx ts-node -T scripts/league-replay.ts`.
// No signer or Hardhat network. Requires an archive RPC with eth_simulateV1 and debug_traceCall (callTracer).
import assert from "node:assert/strict";
import { Interface, id, toQuantity } from "ethers";
import game from "../artifacts/contracts/BlindFightV6.sol/BlindFightV6.json";
import league from "../artifacts/contracts/SecretLeague.sol/SecretLeague.json";

const txHash = "0xe21a482786442f78db080427057073a0167bd1d738bdc238b4e8ac0ca2704ef5";
const before = toQuantity(12334442);
const blockOverrides = { time: toQuantity(1797233028) };
const leagueAddr = "0x5b3d60abfc7378a4baa5fbd948af091d1c1a9d17";
const v6 = new Interface(game.abi);
const sl = new Interface(league.abi);
const allow = id("allow(bytes32,address)").slice(0, 10);

type Transaction = { from: string; to: string; input: string; gas: string };
type Frame = { to: string; input: string; gas: string; gasUsed: string; error?: string; calls?: Frame[] };
type Result = { status: string; gasUsed: string; logs: { address: string; topics: string[] }[]; returnData: string };

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(process.env.LEAGUE_ARCHIVE_RPC ?? "https://sepolia.drpc.org", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(45_000),
  });
  const { result, error } = await response.json();
  if (error || !result) throw new Error(`${method} failed: ${error?.code ?? response.status}`);
  return result;
}

async function replay({ from, to, input: data, gas }: Transaction, candidate: boolean) {
  // Only override V6 code. Its owner and EIP-712 immutables are not read by settle.
  const stateOverrides = candidate ? { [to]: { code: game.deployedBytecode } } : {};
  // Historical eth_estimateGas with the candidate code override on 1rpc.io/sepolia.
  const settle = { from, to, data, gas: candidate ? toQuantity(3_523_156) : gas };
  const rated = { from, to: leagueAddr, data: sl.encodeFunctionData("rated", [1]) };
  const block = { blockOverrides, stateOverrides, calls: [settle, rated] };
  const [simulation, trace] = await Promise.all([
    rpc<{ calls: Result[] }[]>("eth_simulateV1", [{ blockStateCalls: [block] }, before]),
    rpc<Frame>("debug_traceCall", [settle, before, { tracer: "callTracer", blockOverrides, stateOverrides }]),
  ]);
  const [rc, row] = simulation[0].calls;
  const hook = trace.calls?.find((c) => c.to === leagueAddr);
  assert(hook, "credit callback not reached");
  const grants = hook.calls?.filter((c) => c.input.startsWith(allow)) ?? [];
  const events = rc.logs.flatMap((l) => {
    const abi = l.address === to ? v6 : l.address === leagueAddr ? sl : undefined;
    return abi?.getEvent(l.topics[0])?.name ?? [];
  });
  assert.equal(rc.status, "0x1");
  assert.equal(row.status, "0x1");
  const { credited } = sl.decodeFunctionResult("rated", row.returnData);
  console.log(
    `${candidate ? "compiled" : "deployed"}: limit=${Number(settle.gas)} gas=${Number(rc.gasUsed)} ` +
    `hook=${Number(hook.gas)} grants=${grants.length} ${events.join(",")} credited=${credited}`,
  );
  assert(events.includes("MatchSettled"));
  if (!candidate) {
    const failure = grants.find((c) => c.error)?.calls?.find((c) => c.error);
    assert(failure, "expected the original ACL failure");
    console.log(`ACL.allow: ${failure.to} gas=${Number(failure.gas)} used=${Number(failure.gasUsed)} ${failure.error}`);
    assert.equal(failure.error, "out of gas");
    assert(events.includes("LeagueCreditFailed"));
  } else {
    assert(events.includes("Credited") && !events.includes("LeagueCreditFailed"));
    assert.equal(hook.error, undefined);
    const grantedTo = (recipient: string) => grants.filter((c) => !c.error && c.input.endsWith(recipient.slice(2)));
    assert.equal(grantedTo(from).length, 3, "one player grant per faction");
    assert.equal(grantedTo(leagueAddr).length, 6, "three player and three day totals for the league");
  }
  assert.equal(credited, candidate);
}

async function main() {
  const tx = await rpc<Transaction>("eth_getTransactionByHash", [txHash]);
  assert.equal(tx.to, "0x4fee5554e008746c9d39f75e1ba6cb498a0e531e");
  await replay(tx, false);
  await replay(tx, true);
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
