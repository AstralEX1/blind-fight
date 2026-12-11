# ADR 0001: review triage (rounds 1-3) and the Curse roll

Status: accepted for the contract code; the Curse timing (section 2) waits for the owner (D-log proposal D-A1-1).

## Review provenance

All three reviews ran through `delegate_task` route `codex-review`. Each run fell back to Claude Sonnet 5.5 at medium effort because of a rate limit. No review was a Sol xhigh run. The orchestrator should run one Sol xhigh pass on HEAD before the submission freeze.

| Round | Artifact | Verdict | Text |
|---|---|---|---|
| 1 | `docs/DESIGN.md` at `f3f4339` | CHANGES (1 P0, 2 P1) | `docs/review-r1.md` |
| 2 | code at `5ec36b4`, placeholder cards | APPROVE (4 P2, P3s) | `docs/review-r2.md` |
| 3 | diff `5ec36b4..312e193`, cards-v2 | CHANGES (1 P1, 1 P2, P3s) | summary below |

## 1. Triage

| Finding | Decision | Where / evidence |
|---|---|---|
| r1 P0 Curse result was a public function of the ban (steerable) | Fixed. Curse coins live in contract-only `privateDraws` bits 12-13; only the result slot is made public. | `BlindFight.sol` `_curse`; test "Curse result" |
| r1 P1 gas split | Fixed. Every tx is below 5.1M gas and 4M HCU on Sepolia. | `docs/sepolia-match.json` |
| r1 P1 bot-mode hint oracle | Accepted risk, documented. Bot mode is unsigned practice ("browser-attested"); a player who crafts kill masks can probe the bot's Vulnerability. Bot results carry no prize and no fairness claim. PvP needs both EIP-712 signatures. | r3 P3 repeats it |
| r2 P2-2 a seat can skip the Curse by never calling `lockCurseBan` | Fixed. `report(4)` auto-locks every unlocked seat with a hidden random ban (bot: its setup draw). | `_autoCurse`; test "auto-locked" (N_CURSE trials) |
| r2 P2-1 bot-mode outcome is steerable by the human (unsigned kill facts) | Accepted, same as r1 P1: bot mode is practice. | |
| r2 P2-3 PvP `disclose` published an opponent-derived value | Fixed: `disclose` publishes only the caller's cards, `hitsOn` and `missionKills` (own cards + public kill facts). | `disclose` |
| r2 P2-4 abort could destroy a finished PvP match | Fixed: `abort` is closed once all six fights are reported. | test "abort is closed" |
| r2 P3-2 swapped `select` operands are fragile | Accepted; comments mark both sites; tests cover burn collisions. | |
| r2 P3-3 draw has winner `address(0)` | Clients read `outcome` (0/1/2); the SDK emits `outcome.ready.winner`. | `client/sdk.ts` |
| r2 P3-4 pools re-rolled by abandon + recreate | Accepted: no stakes. Fairness note: the deal is fixed at match creation and cannot be changed in a live match. | |
| r2 P3-5 late join / idle abort | `joinPvP` has a `JOIN_WINDOW` deadline; `abort` is closed after report 6 (test). | tests "abort" |
| r2 P3-6 no statistical test of the Curse circuit | Added: `N_CURSE` trials with slot histogram (`CURSE_DEBUG=1`). | `test/BlindFight.ts` |
| r3 P1 contract copy of `cards.json` drifted from A2 (allInFail 4 vs 2, jackpot 5 vs 4) | Fixed: copied verbatim, regenerated, redeployed, Sepolia match re-run. | commit `c13d868` |
| r3 P2 generator ignores `scoreFormula`; soft defaults | Fixed: `allInWindow`, `cleanSheetMaxHits`, `safetyNet` are required; `cards/formulas.lock.json` pins a hash of each Intrigue formula, and a changed or new formula stops generation until a person checks the contract rule (`--accept-formulas`); test checks the kill bound against the contract. | `scripts/gen-cards.ts` |
| r3 P3 bot breakdown lets anyone infer the human's Insurance/Sabotage/All In after finalize | Accepted: after the match only, bot mode only. | |
| r3 P3 `killFactEncoding` text says max 4, contract accepts 8 | No change in A2's file (owner: A2). Contract bound 8 is the safe bound; the game sends at most 4. | |

r3 confirmed by reading: the scoring matches CARDS.md 5.2 step by step; no new leak (jackpot coin bits 16-17 contract-only, round-6 snapshot contract-only, branches only on public data); all 16 pattern masks in `CardTable.sol` match CARDS.md section 3. The All In window uses a snapshot (`missionKills > missionKillsBeforeR6`); A2's formula text uses a round-6 counter. Both give the same result because the counter only grows.

## 2. The Curse roll (inbox item 2)

Problem: the frozen flow shows the Curse ban in the round-4 pause. A hidden coin needs one tx and one public decrypt after the ban, so the result cannot be shown at once.

| Option | Tx | Wait the player sees | HCU (Sepolia) | Integrity |
|---|---|---|---|---|
| A. Ban on the round-3 screen (`lockCurseBan`), hidden coin, result public; auto-lock at report 4 (as built) | 1 (1.35M gas) | none: tx 5-13 s + decrypt 3-6 s run during fight 3 | 1.03M | not steerable: the ban is public calldata, the coin stays hidden |
| B. Ban in the round-4 pause, hidden coin (frozen screen order) | 1 | 10-25 s in the pause (violates architecture section 8) | 1.03M | not steerable |
| C. Ban in the round-4 pause, Curse applies from fight 5 | 1 | none | 1.03M | not steerable; Curse lasts 2 fights, not 3 |
| D. Public coin from `publicSeed` | 0 | none | 0 | steerable: the player sees the coin and picks the ban that forces a result (r1 P0) |

Recommendation: A. It keeps the hidden coin and adds no visible wait. The cost is a UI change: the Curse ban moves to the round-3 screen, next to the Upgrade pick. It needs D-log line D-A1-1 in `context/10-build/PLAN.md` and Alex's approval. The contract supports A, B and C without change; only the client timing differs.

## 3. A4 ask A1-1 (fight-1 report as its own tx)

Done. The contract already requires it: `draft(2)` reverts with `NotReady` until `report(1)` is mined, and the SDK queue sends `report r1` as its own job. On Sepolia the round-1 hint was ready 4 s after the report (`docs/sepolia-match.json`).
