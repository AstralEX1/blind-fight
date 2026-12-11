# BLIND FIGHT contract design: review round 1

Reviewer route: `codex-review` (the run fell back to Claude Sonnet, medium effort, after a rate limit; it was NOT a Sol xhigh run). Artifact: `docs/DESIGN.md` at commit f3f4339. Triage: `docs/DESIGN.md` section 0.

## 1. Verdict: CHANGES

The core circuits are sound. One fairness hole (the Curse roll) changes the state layout, so it has to be settled before any code is written. HCU is not the limit in this design; gas probably is. I changed no files.

## 2. Findings

**[P0] Public Curse roll lets a player choose their Curse (§3.1, §3.3, §11.1).**
- For a known coin `c`, the map `ban → curse` is a bijection. I enumerated it: each of the 3 bans yields a different curse, for both coin values.
- "Ban 1, random of the other 2" therefore becomes "pick any 1 of 3". The Curse is public and mandatory, so this is a player-previewable draw that matters.
- **Fix, cleanest with no visible wait:**
  - Remove the coins from `publicSeed`. Put the two Curse coins in `privateDraws`, which has 20 spare bits (12 are used).
  - Each human seat commits its Curse ban as a pad-masked byte, using a 4th pad per seat. Send it in a background tx before fight 3 starts, so the ban moves to the round-3 screen.
  - The contract computes each seat's final curse slot encrypted. It writes a fresh handle, publicly decryptable, that holds the result and not the coins. The client public-decrypts it during fight 3 and applies it in fight 4.
  - Bot mode: the bot ban comes from `privateDraws`.
- **Alternative:** your lag-one option (c), where the ban stays in round 4 and the curse starts in fight 5.
- Both options move a decision point in the frozen §5 order. That needs Alex's approval. Neither adds a visible wait.

**[P1] Gas is probably the binding limit, not HCU; split `finalReport` up front (§6.4, §6.5, §8).**
- **HCU, my estimate from source prices:**
  - An 8-kill report costs about 2.1M HCU for fight 1, 3.8M for fights 2–5, and 5.4M for fight 6.
  - A literal §6.5 scoring pass costs about 5.3M. Together with the fight-6 report that is about 10.7M, at or over your 10M gate.
  - The design's "~3M" for scoring looks low.
- **Gas, estimate:**
  - The spike shows one op plus its ACL grant and store costs about 215k gas on Sepolia.
  - `finalReport` has about 110 ops and 25+ grants. That is likely well above 6M gas, and possibly above 16.7M.
  - The 16.7M figure is the EIP-7825 per-tx gas cap. I did not verify that it applies on Sepolia.
- **Fix:**
  - Make the fight-6 `report` a separate tx from scoring.
  - Add a background `prepareScore` tx during fight 6. It decodes `kind`, `param`, `shield`, `vulnPoints`, the reward-if-met value and the penalty template. All of these are known once round 6 resolves.
  - After the fight-6 report, a short `finalize` does only the dynamic part: the counters, `met`, `effHits`, one `mul`, the adds and the compare.
  - Depth resets per tx, because handle depth is read from transient storage (`tload`). Splitting therefore helps both gates.
  - Call `allowThis` only on the final handle of each state variable per tx. Use transient grants for values consumed in the same tx.
- **Draft and report:** Mission and Intrigue drafts are already about 3.5M and 3.1M HCU for both seats, by my estimate. Folding a mission-bearing report into them reaches about 5.6M and 6.9M HCU, with gas worse. Make `report` always its own background tx.
  - The ordering guards can stay as written.
  - Relax them only if the hint-ticker lag from the second nonce slot hurts.

**[P1] Bot-mode hint oracle breaks "nobody can read the bot's Vulnerability" (§6.4, §10).**
- In bot mode the browser attests the kill facts, and the killer hint is `(vulnProps & facts) != 0`.
- A devtools user can submit fake kills with single-bit facts and read the bot's whole Vulnerability mask from the hint bits in about 16–20 probes. That fits inside the 48-kill budget.
- §10 mentions false facts only as a "practice label". It does not say this defeats bot-secret confidentiality, and the frozen architecture claims no browser can read it.
- **Fix:**
  - The ACL claim stays literally true. The inspector and video must say "no account has ACL access", not "unreadable".
  - Hardening that fits inside the frozen design: in bot mode, reject facts with fewer than 2 bits set, or facts outside a contract-enforced whitelist of composite vocabularies.
  - In PvP both seats sign, so there is no oracle.

**[P2] `secretSeed` grant exposes the Mission reserve set (§3.1, §3.4).**
- Giving seats `secretSeed` is fine for pools. Pools are shared by design, and the reserve index and coins stay contract-only.
- It does reveal the identity of all 4 reserve cards. After a public burn, the opponent knows the replacement is one of 4 known cards. The frozen architecture §4.2 says the opponent knows only "not the burned card".
- **Fix:** either accept this and add it to §10, or draw the Mission reserve order from a contract-only field. The reserve must stay disjoint from the pool.

**[P2] Bot style bit narrows the bot Mission more than claimed (§5, §6.3).**
- With 8 Missions and a 1-bit style, each style covers 4 Missions, not "2 per style".
- Without a burn, the human knows the bot's Mission is in the pool minus their own pick. That is 3 candidates, and the style bit often cuts it to 1–2.
- **Fix:** enumerate the worst case over all pools and picks in the generator. Use 2 style bits or accept it explicitly.

**[P2] Affine deals are far weaker than "C·C/2·C deals" (§3.2, §11.3).**
- I enumerated them. For C=8, the 256 `(r,s,x)` triples give only 64 distinct permutations. For C=16, 2048 triples give 512.
- Per-position uniformity and distinctness hold, so the criterion is met.
- Public Upgrade and Curse deals are computed in plaintext after the public decrypt, so any stronger shuffle costs no HCU. For example, sort by `keccak(seed, i)`.
- **Fix:** use a stronger shuffle for the public deals. Say "per-position uniform, distinct" on `/verify`, not "random shuffle".

**[P2] Type widths in scoring (§4, §6.5).**
- `reward << 1` on an euint8 wraps at 128 or above.
- `effHits × vulnPoints` overflows an euint8.
- **Fix:** cast both to euint16 before `mul` and `shl`. Have the generator bound-check each intermediate type. Assert `target ≥ 1` for every Mission.

**[P2] PvP report authority spec gaps (§6.4, §7).**
- Require `recover(sigA) == seatA` and `recover(sigB) == seatB`. The same digest signed by both seats does not otherwise pin seats to signatures.
- Compute `killsHash` on chain from calldata.
- Reject non-canonical kill words (stray high bits). Local hint derivation must match the contract exactly.
- Use OZ ECDSA. I verified it rejects high-s signatures.
- Define when a round "opens" for `REPORT_WINDOW`.
- Define whether `lockPick` is still accepted between the deadline and `forceLock`. I recommend revert after the deadline.
- A loser can refuse the final signature and force `Aborted`. Document this, since there are no stakes.

**[P3] Pad handle replay (§3, §6.1).**
- The InputVerifier keeps only a transient proof cache. Nothing stops the same user reusing a proof and its pad handles in a second match. That leaks `slot1 − slot2 mod 4` to observers.
- **Fix:** add `mapping(bytes32 => bool) usedPad`. The client must resend identical bytes on a retry.

**[P3] Fresh copies and handle determinism (§5, §6.8).**
- In the mock host, handles are `keccak(op, inputs, ACL, chainid, blockhash(n-1), timestamp)`. The same op on the same inputs in one block gives the same handle.
- Fresh copies must pass through a real op, such as `add(x, 0)`, and be tested as different from the source handle.
- Tests must assert that no handle with a user or public grant is also used as a bot or other-seat value.
- Define a BOT sentinel address and never call `allow` for it.

**[P3] Minor.**
- Lowering `props` to euint16 for the mask test saves about 30k HCU per kill.
- "No raw euint parameters" is correct.
- Counters stay in range (≤48 kills).
- Zama's randomness is unverified live (see section 4).

## 3. Answers to the specific questions

- **Seat access to `secretSeed`:** acceptable for pools. The cost is the P2 reserve exposure above.
- **One `randEuint32` for several purposes:** sound if the bit fields are disjoint. Each bit is an independent fair bit under the CSPRNG assumption. Add a test that the field masks in Solidity and TS do not overlap, and that the unused 8 bits of `secretSeed` and the spare bits of `publicSeed` are never exposed.
- **Public Curse roll:** exploitable, per the P0 above.
- **`props = select(card==255, 0, lookup8(card & 7))`:** correct. 255 is never shifted, and NONE yields mask 0, kind 0, no hit.
  - The 3-level tree costs about 0.6M HCU per seat by my estimate. Consider computing it in a background tx.
- **User-decrypt of the stored card handle:** acceptable. ACL is per handle and permanent. Conditions: the grant is on the final `select` output, that handle is never used as a bot or public value, and the tests in the P3 handle finding pass.
- **Killer-only hint bit plus local victim and mission hints:** OK.
  - The client rule must equal the contract's predicate, using the raw hit before INSURANCE and skipping kills where `killer == victim`.
  - The only issue is the bot-mode oracle.
- **Bot mode (human attests facts) and PvP (both sign):** adequate for the stated labels, apart from the oracle. The PvP timeouts are mostly sound; fix the gaps in the P2 report finding above.
- **Split `finalReport`:** yes, up front, as in the P1 gas finding.

## 4. Verified vs estimated

**Verified: source read and live read**
- **FHE.sol:**
  - `randEuint32()` exists, and bounded rand needs a power of two (the host reverts `NotPowerOfTwo`).
  - `fromExternal` with a proof calls `Impl.verify`.
  - `ACL.allow` and `allowForDecryption` require the caller to be allowed. I found no revoke path.
- **KMS:** the public-decrypt digest binds the ordered handles, the ABI-encoded cleartext and the extra data (`_hashDecryptionResult`).
- **Per-op HCU (`HCULimit.sol`):**
  - `select` costs 55k.
  - `and` on euint32 costs 32k, and scalar `ne` on euint32 costs 83k.
  - Scalar `shl`/`shr` cost 32k.
  - euint8 `add` costs 84k scalar and 88k non-scalar. euint8 `mul` costs 122k and 150k. euint16 `mul` costs 193k and 222k.
- **Handle depth** lives in transient storage, so it resets per tx.
- **Live Sepolia limits:** I read the host `HCULimit` at block 12313441 over RPC.
  - Per-tx limit: 20,000,000.
  - Depth limit: 5,000,000.
  - Per-block cap: 2^48−1, effectively none.
  - This resolves the "unverified" note in §8.
- **Exhaustive scripts:**
  - The pad trick holds for all 1,024 cases, with the masked byte uniform given the slot.
  - The Vulnerability circuit gives each of the 2 non-banned slots with a fair coin.
  - Affine deals are distinct and per-position uniform.
  - Mission/Intrigue collision resolution never gives a replacement that matches a pool card or the burned card.
  - The comparator `A*>B*` is equivalent to the subtraction form over [0,18)^4.
  - The Curse ban→result map is a bijection for each coin value.
- **OZ ECDSA** rejects high-s signatures.
- **InputVerifier** has no persistent proof consumption.

**Estimates and unverified**
- All HCU totals for reports, drafts and scoring (my source-priced model).
- All gas figures. The 6M gas gate is probably exceeded by `finalReport`.
- Whether the EIP-7825 gas cap applies on Sepolia.
- The live PRNG: whether its output is not a public function of the seed is unverified. This is the same R9 trust assumption as the platform note.
- Exact mock host event names for the trace-equivalence tests.

## 5. Proposed implementation sequence

1. `CardTable` generator, with checks on bounds, euint16 widths, `target ≥ 1`, and the per-pool style-narrowing worst case.
2. `DealLib` in Solidity and TS, plus a plaintext hash-sort deal for public pools. Add exhaustive agreement tests.
3. Setup tx (`createBotMatch`, `createPvP`, `joinPvP`):
   - Layout with `publicSeed`, `secretSeed`, `privateDraws` and the Curse coins.
   - 4 pads per seat and the `usedPad` mapping.
   - ACL matrix tests.
4. Pad/pick/lock/forceLock plus the phase machine, in isolation. Add the Curse ban commit and its public result handle.
5. Vulnerability draft, then Mission and Intrigue drafts with `props` and the burn handles.
   - Trace-equivalence tests: collision vs no collision, same op sequence and same ACL calls.
   - ACL negatives for every non-owner and the deployer.
6. `report`: a bot-mode path with facts hardening, and a PvP EIP-712 path with replay, wrong-signer and malleability tests. Measure HCU and gas.
7. `prepareScore`, `finalize`, `settle`, `publishPublicDeals`, `abort`, `disclose`.
   - Test the wrong-order and replayed proofs, and exclusivity of abort and settle.
   - Run a scoring oracle in TS over random inputs.
8. Mock HCU and gas report per tx. Then a Sepolia run of the heaviest txs, with `eth_estimateGas` against the gas cap.
9. A hint-derivation equivalence test between the TS client and the contract, then the two-seat PvP flow with a stalled seat.
