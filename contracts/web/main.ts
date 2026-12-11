// Browser harness: plays one full bot match on Sepolia through the real client SDK (viem + @zama-fhe/sdk in the page).
// It is the game's call pattern without the game: commands on page load, picks and reports when the game would send them.
// scripts/browser-match.ts drives it headless and records the metrics; open it by hand with `npm run web:dev`.
// The page never holds a funded key: `window.fundBurner` (exposed by the runner, or a sponsor endpoint) tops the burner up.
import type { Abi, Hex } from "viem";
import { abi } from "../artifacts/contracts/BlindFight.sol/BlindFight.json";
import { address as contractAddress } from "../deployments/sepolia/BlindFight.json";
import { createBlindFightClient } from "../client/chain";
import type { EventMap, EventName } from "../client/sdk";
import { CARDS } from "../client/blindfight";
import type { FactName, Kill } from "../client/blindfight";

type Entry = { t: number; name: string; payload: unknown };
declare global {
  interface Window {
    __bf: { log: Entry[]; marks: Record<string, number>; done: boolean; error?: string; address?: string; matchId?: string };
    fundBurner?: (address: string, needWei: string) => Promise<string>;
  }
}

const t0 = performance.now();
const now = () => Math.round(performance.now() - t0);
const state: Window["__bf"] = { log: [], marks: { scriptStart: Math.round(t0) }, done: false };
window.__bf = state;
const out = document.getElementById("log")!;
const line = (s: string) => {
  out.textContent += `[${(now() / 1000).toFixed(1)}s] ${s}\n`;
};
const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << CARDS.factBits[n]), 0) });

const client = createBlindFightClient(
  { contract: contractAddress as Hex, abi: abi as Abi, offloadWorker: "/encrypt.worker.js" },
  {
    funder: async (address, need) => {
      if (!window.fundBurner) throw new Error("no sponsor available");
      const hash = await window.fundBurner(address, need.toString());
      line(`sponsor tx ${hash}`);
    },
    fundingWaitMs: 180_000,
  },
);
state.address = client.address;
line(`burner ${client.address}`);

client.onAny((name, payload) => {
  state.log.push({ t: now(), name, payload: JSON.parse(JSON.stringify(payload, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) });
  if (!(name in state.marks)) state.marks[name] = now();
  line(`${name} ${JSON.stringify(payload, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 160)}`);
});
const waitFor = <N extends EventName>(n: N, pred: (p: EventMap[N]) => boolean = () => true) =>
  new Promise<EventMap[N]>((res) => {
    const hit = state.log.find((e) => e.name === n && pred(e.payload as EventMap[N]));
    if (hit) return res(hit.payload as EventMap[N]);
    const un = client.on(n, (p) => {
      if (pred(p)) {
        un();
        res(p);
      }
    });
  });

async function play() {
  // Page load: everything that does not need a click starts now.
  client.prewarm();
  client.createMatch();
  const created = await waitFor("match.created");
  state.matchId = created.matchId;
  await Promise.all([waitFor("deals.secretReady"), waitFor("deals.publicReady")]);
  state.marks.poolsReady = now();
  line("POOLS READY");
  // The fights are played in the browser; the reports are what the game would send.
  client.submitPick(1, 2);
  client.submitReport(1, 0, [K(0, "CLOSE", "VICTIM_AIR"), K(1, "WORLD"), K(0, "MELEE", "CLOSE")]);
  client.submitPick(2, 1);
  client.submitReport(2, 1, [K(1, "LONG"), { killer: 0, facts: 0, selfOut: true }, K(1, "BLOCK")]);
  client.lockCurseBan(1);
  client.submitReport(3, 0, [K(0, "BLAST", "VICTIM_AIR"), K(0, "REBOUND", "LONG")]);
  client.submitReport(4, 1, [K(1, "CLOSE"), K(0, "WORLD", "VICTIM_AIR"), K(1, "MELEE", "CLOSE")]);
  client.submitReport(5, 0, [K(0, "KILLER_AIR", "VICTIM_AIR"), K(0, "FLAWLESS")]);
  client.submitPick(6, 3);
  client.submitReport(6, 1, [K(1, "VICTIM_AIR"), K(0, "CLOSE", "BLOCK"), K(1, "WORLD", "BLAST")]);
  client.finalize();
  await waitFor("settled");
  await waitFor("breakdown.ready");
  await client.whenIdle();
  line("DONE");
}

const params = new URLSearchParams(location.search);
if (params.has("auto")) {
  play()
    .catch((e) => {
      state.error = String(e);
      line(`ERROR ${String(e)}`);
    })
    .finally(() => (state.done = true));
} else {
  document.getElementById("go")!.addEventListener("click", () => void play().finally(() => (state.done = true)));
}
// A failed job is terminal for the harness (the game would show a retry button).
client.on("tx.failed", (f) => {
  if (f.jobId !== null) {
    state.error = `${f.label}: ${f.error}`;
  }
});
