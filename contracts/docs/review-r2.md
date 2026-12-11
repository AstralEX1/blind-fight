# BLIND FIGHT contract: review round 2 (as-built code, placeholder cards)

Reviewer route: `codex-review`; the run fell back to Claude Sonnet 5.5 at medium effort (rate limit). It was NOT a Sol xhigh run. Triage: `docs/adr/0001-review-triage.md`.

**Verdict: APPROVE.** I found no P0 or P1 issues. There are four P2 items and a few P3 items. The two P2s about disclosure and the Curse should be fixed before the submission freeze, because both bear on the judging criteria.

## Verified (I read the code, ran the tests, or read the library source)
- **Tests:** `npx hardhat test test/BlindFight.ts` gives 8 passing, including the randomized contract-vs-model score test with collisions.
- **Bit layout, no overlap or reuse:**
  - `privateDraws` uses bits 0–1 (Vulnerability coins), 2–5 (Mission replacement), 6–7, 8–9 and 10–11 (bot picks), 12–13 (Curse coins) and 14–15 (bot Curse ban). Bits 16–31 are unused.
  - `secretSeed` uses 3 bytes, one per category: r at bits 0–2, step at 3–4, x at 5–7 within each byte. Bits 24–31 are unused.
  - `publicSeed` is only fed to the keccak shuffle, so it carries no coins.
  - Each draw is a separate `randEuint32`, so each field is a fair independent bit.
- **Draw fairness:**
  - The ban/coin circuit `k = ban + 1 + coin` followed by `k >= 3 ? k - 3 : k` is exact for ban 0, 1 and 2.
  - The affine deal is distinct per position and uniform per position, because the step is odd.
  - Bot picks come from `privateDraws` at setup, so they cannot react to the human's pick.
  - The pad trick is sound, because only the low 2 bits of the pad matter and they are uniform.
- **Uninitialized handles:**
  - `FHE.sol:118-124` (`_getValidatedFheValue`) turns any zero handle into a trivial encrypted 0 in `ge`, `sub`, `add`, `mul(euint8, euint16)`, `allow` and `makePubliclyDecryptable`. Nothing reverts.
  - So `vulnHits`, `missionProgress` and `hunterCount` being zero is safe in `finalize` (565–573).
  - `allow` or `makePubliclyDecryptable` on a zero handle would act on a fresh constant handle, not on the stored slot. It never happens here, because `_makeSeatPublic` (637–648) only touches handles set in the drafts or in `finalize`. `disclose` also needs `breakdownDisclosed`, and `discloseBreakdown` needs phase Finalized.
- **ACL aliasing:** I found no grant on a handle that is also another seat's value or a contract-only value.
  - Every granted handle is the output of an op over match-unique inputs: card, hint, pad, sec, slot, burned, style and the breakdown values.
  - `burned` (`select(same, X, NONE)`) and a seat's Intrigue card (`select(same, NONE, raw)`) have swapped operands, so their handles differ. That is correct but fragile (P3-2).
  - Constants never get a grant.
- **Public branches:** the branches in `_scoreKill`, `finalize` and `_resolve` use only `wins`, `lastKiller`, `mode`, round, kill facts and `forced`. No secret drives a branch, revert, loop bound or event field. The public/secret line matches `blind-fight-architecture.md` §3.
- **Integrity:**
  - The phase machine and round order hold. Shifts are guarded, with `round` validated before `1 << round`.
  - `settle` and `publishPublicDeals` call `checkSignatures` on stored handles, once each.
  - Abort and settle are exclusive by phase. `usedPad` cannot be griefed, because the input proof is bound to the sender and a revert rolls the write back.
  - The EIP-712 digest covers id, round, winner and `killsHash`. The domain has chainId and contract, and OZ ECDSA rejects high-s signatures.
- **Model match (`client/blindfight.ts`):** the contract matches the model for `scoreModel` (shield, ALL_IN×2 then sabotage cut, penalty, hunter, comeback, final blow, tie-break), `cardAt`, `shuffle` (same keccak preimage) and `killsHash` (uint32 elements padded to 32 bytes). `CardTable` masks are nonzero only for HUNTER Intrigue cards.
- **Gas/HCU (mock, 8-kill bot reports):** max global HCU 3.81M (`report` r6), max depth 1.09M (`draft` r1), max gas 5.6M (`draft` r2). That fits the Sepolia 20M / 5M HCU limits and the ~16.7M per-tx gas cap.

## Answers to your specific questions
- **ACL grant on a shared or contract-only handle:** none found (see the aliasing point above).
- **Uninitialized handles:** safe, as shown above.
- **Public branch depending on a secret:** no.
- **`discloseBreakdown` before `settle`:** not a problem.
  - The outcome handle is already publicly decryptable at `finalize`.
  - It grants each human seat only its own breakdown, and in bot mode makes the bot's values public. No fight can follow, because `finalize` needs report 6.
  - Calling it before `publishPublicDeals` has no effect on anything.
- **Curse timing:** safe. The ban is public calldata. The coin sits in contract-only bits 12–13, separate from the Vulnerability coins and independent per seat. Only the result slot is made public, and only after the ban is locked. No preview or re-roll is possible. The caveat is P2-2.
- **Bot-mode attested kill facts:** worse than the Vulnerability-mask oracle, but only for score integrity, not confidentiality. See P2-1.

## Findings

**[P2-1] Bot-mode outcome is fully steerable by the human** — `BlindFight.sol:444-446, 453, 494-516`
- With no signatures, the human can report `winner` freely and kills with `facts=0xFFFF`, killer=0, victim=1. That makes every Vulnerability, Mission and Hunter mask hit.
- The human can also report zero bot kills. The bot then misses its Mission, and an All-In bot takes its penalty.
- So `settle` in bot mode proves only that the FHE pipeline ran. It does not prove a fair fight.
- This makes the oracle (the hint bits that reveal whether a kill's facts hit the bot's Vulnerability mask) moot. The oracle is the only extra confidentiality leak, and only on the bot's Vulnerability mask. Bot Mission and Intrigue stay hidden until the end.
- Fix: label bot mode "practice, browser-attested" on screen, in the README and in the video, and keep the "players can verify the outcome" claim to PvP. Do not feed any leaderboard or prize from bot-mode `settle`. If a trusted referee is acceptable, require a server-signed report in bot mode.

**[P2-2] Curse ban can be skipped, and so can the Curse** — `BlindFight.sol:399-423, 430-457`
- `report(4)` and later do not require `curseLocked`.
- A PvP seat that never calls `lockCurseBan` avoids its own Curse, unless the off-chain server enforces it. That is a fairness gap in the auto-pick/ban area you asked about.
- Fix: in `report` for round 4, for any seat not yet locked, run `_curse(m, id, s, NONE, select(eq(r,3), 0, r))` with `r = FHE.randEuint8(4)`. This mirrors `forceLock` and costs roughly 0.5M HCU. In bot mode, auto-lock both seats the same way. Do not require both locks, because that lets a seat block the report and force an abort.

**[P2-3] PvP `disclose` publishes an opponent-derived value without consent** — `BlindFight.sol:637-648` (`st.gainV` at 643, `st.pos` at 641)
- `st.gainV` is the caller's gain from the opponent's Vulnerability, which is effHits×points of the opponent (Vulnerability points × effective hits).
- Public `pos`, `reward` and `bonus` also let anyone derive it.
- DESIGN §5 promises "own values".
- Fix: for a PvP seat, publish `ss[1-seat].gainV` (the caller's own product) and omit `st.gainV`. Make `pos` public only if you accept that leak, and document it. The bot-mode ledger is already declared in §5.

**[P2-4] Abort can destroy a finished PvP match** — `BlindFight.sol:681-693`
- `abort` is allowed in phase Active 600 s after the last report, including after report 6, until `finalize`.
- A suspected loser can wait out the window if nobody calls `prepareScore` and `finalize` in time.
- Fix: disable abort once `reportsDone == ROUNDS`. The client or any keeper then calls `finalize`.

**[P3-1] The forced pick biases the ban toward 0** — `BlindFight.sol:272, 316`
- A uniform value 0–3 maps 3→0, so ban 0 has probability 1/2.
- The coin keeps the card choice fair, and a missing pick is self-harm only. This is acceptable, but note it.

**[P3-2] The aliasing safety is fragile** — `BlindFight.sol:375, 382`
- Reordering the `select` operands for `burned` and the Intrigue card would make a seat's private handle equal a public one.
- Add a test that asserts no public handle equals any seat or bot handle.

**[P3-3] `MatchSettled` is ambiguous in bot mode** — `BlindFight.sol:676`
- A bot win (outcome 2) reports winner `address(0)`, the same as a draw.
- Clients should read `outcome`.

**[P3-4] Players can re-roll pools** — `BlindFight.sol:159-225`
- Pools are visible at deal time, so a player can abandon and re-create a match until the deal looks good.
- There are no stakes, so this is fine. State it in the fairness note.

**[P3-5] Late join and idle abort** — `BlindFight.sol:183-190, 681-693`
- `joinPvP` has no deadline.
- A single fight longer than 600 s lets anyone call `abort`. Check this against the real fight length.

**[P3-6] No statistical or ACL test of the Curse circuit** — `test/BlindFight.ts`
- `lockCurseBan` is exercised functionally in the phase test, but nothing checks the distribution of the circuit.
- Add a small test over many matches.

## Estimates (not measured)
- A PvP `report` with 8 kills adds hint ops for both killers. I estimate about 4.5M HCU against the measured 3.81M bot case, which is still far under 20M.
- A P2-2 auto-lock inside `report(4)` adds about 0.5M HCU and about 0.3M gas, which fits.
- I did not verify any per-block HCU cap on Sepolia, so that number is open.
- I did not run anything against Sepolia and did not touch `.env`.

No files were edited.
