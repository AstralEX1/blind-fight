// Browser harness: plays one full bot match on Sepolia through the real client SDK (viem + @zama-fhe/sdk in the page).
// It is a scripted match, not the game. Only prewarm runs at page load; Play starts the match.
// scripts/browser-match.ts drives it headless and records the metrics; open it by hand with `npm run web:dev`.
// The page never holds a funded key: `window.fundBurner` (exposed by the runner, or a sponsor endpoint) tops the burner up.
import type { Abi, Hex } from "viem";
import { abi } from "../artifacts/contracts/BlindFight.sol/BlindFight.json";
import { isAddress, zeroAddress } from "viem";
import { createBlindFightClient } from "../client/chain";
import type { EventMap, EventName } from "../client/sdk";
import { CARDS, RULESET_VERSION } from "../client/blindfight";
import { makeSponsorFunder, sponsorConfig } from "./sponsor";
import type { FactName, Kill } from "../client/blindfight";

type Entry = { t: number; name: string; payload: unknown };
declare global {
  interface Window {
    __bf: { log: Entry[]; marks: Record<string, number>; done: boolean; error?: string; address?: string; contract?: Hex; rulesetVersion: number; matchId?: string };
    fundBurner?: (address: string, needWei: string) => Promise<string>;
  }
}

const t0 = performance.now();
const now = () => Math.round(performance.now() - t0);
const state: Window["__bf"] = { log: [], marks: { scriptStart: Math.round(t0) }, done: false, rulesetVersion: RULESET_VERSION };
window.__bf = state;
const out = document.getElementById("log")!;
const line = (s: string) => {
  out.textContent += `[${(now() / 1000).toFixed(1)}s] ${s}\n`;
};
const K = (killer: 0 | 1, ...names: FactName[]): Kill => ({ killer, facts: names.reduce((a, n) => a | (1 << CARDS.factBits[n]), 0) });

// Funding (R2-1): the Playwright runner's operator top-up, else the public sponsor service (VITE_SPONSOR_URL, ?invite=),
// else none: the page shows the burner address to fund by hand.
const sponsor = sponsorConfig();
const sponsorFunder = makeSponsorFunder(sponsor.url, sponsor.invite);
const funder = window.fundBurner
  ? async (address: string, need: bigint) => {
      const hash = await window.fundBurner!(address, need.toString());
      line(`operator top-up tx ${hash}`);
    }
  : sponsorFunder;
const notice = document.getElementById("notice")!;
const contractAddress: unknown = import.meta.env.VITE_D5_CONTRACT_ADDRESS;
if (typeof contractAddress !== "string" || !isAddress(contractAddress) || contractAddress.toLowerCase() === zeroAddress) {
  state.error = "Set VITE_D5_CONTRACT_ADDRESS to the Sepolia D5 deployment";
  state.done = true;
  notice.textContent = state.error;
  throw new Error(state.error);
}
const client = createBlindFightClient(
  { contract: contractAddress, abi: abi as Abi, offloadWorker: "/encrypt.worker.js" },
  { funder, fundingWaitMs: 180_000 },
);
client.on("funding.needed", (f) => {
  if (funder) return;
  const eth = (Number(f.needWei) / 1e18).toFixed(5);
  notice.textContent = `No sponsor configured. Send about ${eth} Sepolia ETH to ${f.address}; the match starts when it arrives.`;
});
state.contract = contractAddress;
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
  // The Play click starts the match; prewarm never funds or submits.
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
  client.submitReport(3, 0, [K(0, "BLAST", "VICTIM_AIR"), K(0, "REBOUND", "LONG")]);
  // Public debuff is local only. R4 and R5 have new private picks.
  client.submitPick(4, 1);
  client.submitReport(4, 1, [K(1, "CLOSE"), K(0, "WORLD", "VICTIM_AIR"), K(1, "MELEE", "CLOSE")]);
  client.submitPick(5, 2);
  client.submitReport(5, 0, [K(0, "KILLER_AIR", "VICTIM_AIR"), K(0, "FLAWLESS")]);
  client.submitPick(6, 3);
  client.submitReport(6, 1, [K(1, "VICTIM_AIR"), K(0, "CLOSE", "BLOCK"), K(1, "WORLD", "BLAST")]);
  client.finalize();
  await waitFor("settled");
  await waitFor("breakdown.ready");
  await client.whenIdle();
  line("DONE");
}

const go = document.getElementById("go") as HTMLButtonElement;
client.prewarm();
go.addEventListener("click", () => {
  go.disabled = true;
  void play().catch((e) => {
    state.error = String(e);
    notice.textContent = state.error;
    line(`ERROR ${state.error}`);
  }).finally(() => (state.done = true));
}, { once: true });
// A failed job is terminal for the harness (the game would show a retry button).
client.on("tx.failed", (f) => {
  if (f.jobId !== null) {
    state.error = `${f.label}: ${f.error}`;
  }
});
