// npm test: every multiplayer check in sequence; exits non-zero if any fails.
//  1. determinism.ts  — the shared sim is deterministic and snapshot-complete on every map
//  2. unit.ts         — EIP-712 vector, signatures, snapshot deltas, report replay, match flow
//  3. harness.ts      — real Room + real NetSession over simulated TCP links (0/50/100/200 ms x 0/2/5% loss) + gates
//  4. e2e-ws.ts       — real server process + two socket clients: lobby create/join, errors, resume, fights
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScenario, type ScenarioResult } from './harness';

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const run = (file: string, ...args: string[]) => {
  console.log(`\n=== ${file} ${args.join(' ')}`);
  const r = spawnSync(process.execPath, ['--import', 'tsx', path.join(here, file), ...args], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`=== ${file}: FAILED (exit ${r.status})`); }
};

console.log(`node ${process.version}, ${new Date().toISOString()}`);
run('determinism.ts', '--ticks=600');
run('unit.ts');
run('league.ts');
run('league-socket.ts');
run('secret-league.ts');
run('verdict.ts');
run('sealed-room.ts');
run('sealed-match.ts');
run('duel-verifier.ts');
run('duel-credits.ts');
run('duel-seat.ts');
run('economy.ts');
run('arena-confirmation.ts');
run('rematch-look.ts');

console.log('\n=== harness.ts (matrix, 60 s per scenario, TCP fast-retransmit model; last row = 200 ms min-RTO worst case)');
const rows: ScenarioResult[] = [];
for (const rtt of [0, 50, 100, 200]) for (const loss of [0, 0.02, 0.05]) {
  rows.push(await runScenario(rtt, rtt / 10, loss, 60));
}
process.argv.push('--rto');
rows.push(await runScenario(100, 10, 0.02, 60));
const head = 'RTT ms | loss | fights | verified/bad | local resp frames pvp [0,1,2+] | bot [0,1,2+] | opp view ms p50/p95/max | local corr px zero%/p95/p99 | remote corr p95 | down/up KB/s | server ms per room-s';
console.log(head);
let gates = 0;
for (const r of rows) {
  console.log(`${String(r.rtt).padStart(3)}±${r.jitter} | ${(r.loss * 100).toFixed(0)}% | ${r.fights} | ${r.verified}/${r.verifyFail} | ${r.localResponseFrames.pvp} | ${r.localResponseFrames.bot} | ${r.opponentViewMs.p50}/${r.opponentViewMs.p95}/${r.opponentViewMs.max} | ${r.corrLocalPx.zeroPct}/${r.corrLocalPx.p95}/${r.corrLocalPx.p99} | ${r.corrRemotePx.p95} | ${r.downKBs}/${r.upKBs} | ${r.serverMsPerRoomSec}`);
  // Gates: local response within one frame of bot mode; every fight report verifies; opponent view <= RTT + 100 ms at p95 without loss.
  const pvp = r.localResponseFrames.pvp, total = pvp.reduce((a, b) => a + b, 0);
  if (pvp[2] > 0 || total === 0) { gates++; console.log(`  GATE FAIL: local response > 1 frame (${pvp})`); }
  if (r.verifyFail > 0 || r.verified < 2 * r.fights - 2) { gates++; console.log(`  GATE FAIL: report verification ${r.verified}/${r.verifyFail} for ${r.fights} fights`); }
  if (r.loss === 0 && r.opponentViewMs.p95 > r.rtt + 100) { gates++; console.log(`  GATE FAIL: opponent view p95 ${r.opponentViewMs.p95} > RTT + 100`); }
}
if (gates) failed++;
console.log(`harness gates: ${gates ? gates + ' FAILED' : 'all passed'}`);
console.log('JSON ' + JSON.stringify(rows));

// Negative check: a server that forges one input of seat 0 per fight must be refused by seat 0 every time.
process.argv.splice(process.argv.indexOf('--rto'), 1);
const t = await runScenario(0, 0, 0, 30, 42, { snapEvery: 1, inputBatch: 1, tamper: true });
const tamperOk = t.fights > 0 && t.failBySeat[0] === t.fights && t.failBySeat[1] === 0;
console.log(`${tamperOk ? 'ok  ' : 'FAIL'} forged-input server: seat 0 refused ${t.failBySeat[0]}/${t.fights} fights, seat 1 refused ${t.failBySeat[1]}`);
if (!tamperOk) failed++;

run('e2e-ws.ts', '--fights=3');
console.log(`\nRESULT: ${failed ? failed + ' suite(s) FAILED' : 'all multiplayer suites passed'}`);
process.exit(failed ? 1 : 0);
