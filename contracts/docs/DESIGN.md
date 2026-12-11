# BLIND FIGHT contracts: design

Status: reviewed (round 1: CHANGES, full text in `docs/review-r1.md`); built as `contracts/BlindFight.sol`. Section 0 lists where the build differs from sections 1-12; section 0 wins. Scope: the Zama FHEVM contract `BlindFight` on Sepolia and its client SDK.

## 0. As built (review round 1 applied)

| Review finding | As built |
|---|---|
| P0 public Curse roll lets a player choose the Curse | Curse coins moved to the contract-only `privateDraws` (bits 12-13). `lockCurseBan(id, ban)` takes the public ban, computes the result slot with the same ban circuit as Vulnerability, and makes only the result public. Bot ban = contract-only draw (bits 14-15), never chosen by the human. Allowed until the report of fight 3. **Flow change, needs Alex (D-log proposal D-A1-1):** the client sends the ban before fight 4 and reads the result ~10-20 s later, so the ban screen must move one round earlier (round-3 screen) or the Curse applies one fight later. `publicSeed` no longer carries Curse coins. |
| P1 split `finalReport` | `report(6)` + background `prepareScore` (static decode, after the Intrigue draft) + short `finalize`. `report` is always its own tx; `draft` never folds a report. |
| P1 bot-mode hint oracle | Not fixed in the contract (bot mode: the browser attests facts, so it can probe the bot Vulnerability mask with fake kills). Claim wording: "no account has ACL access to the bot's secrets", not "nobody can learn them". Open risk R-A1-2. |
| P2 `secretSeed` exposes the 4 Mission reserve cards | Accepted; listed in §10 intended disclosures. The reserve *index* stays contract-only. |
| P2 bot style narrows the Mission | Style is 2 bits (4 styles × exactly 2 Missions, enforced by `scripts/gen-cards.ts`). |
| P2 affine deals only 64 permutations | Secret pools keep the affine deal (per-position uniform, distinct). Public deals use a keccak sort: `shuffle(seed, domain, n)` (Solidity view = `client/blindfight.ts`). Upgrade domain 1 (round 3 = order[0..3], round 5 = order[4..7]); Curse domain 2 (order[0..2]). |
| P2 type widths | Rewards, bonus, gains, score are euint16; `reward << 1` and `mul` on euint16. Generator bounds-checks; `target ≥ 1`. |
| P2 PvP report authority | `recover(sigA)==seatA`, `recover(sigB)==seatB` (OZ ECDSA, high-s rejected); `killsHash = keccak256(abi.encodePacked(uint32[]))` computed on chain (elements padded to 32 bytes); kill words with bits ≥ 18 revert; `lockPick` reverts after the lock window; `openedAt` resets after every draft and report. A loser can refuse to sign and force `abort` (no stakes). |
| P3 pad replay | `usedPad[handle]` mapping; reuse reverts `PadReused`. |
| P3 handle determinism | Granted handles are distinct op outputs; test asserts no granted handle equals a bot / contract-only handle. |

Measured (mock, `docs/gas-hcu-mock.json`, 8 kills per fight): max global HCU 3.81 M (`report` fight 6), max depth 1.09 M (`draft` round 1), max gas 5.61 M (`draft` round 2). All under the gates (10 M / 2.5 M / 6 M). Live Sepolia HCU limits read by the reviewer: 20 M per tx, 5 M depth. Sepolia numbers: `docs/sepolia-smoke.json`.

Breakdown and disclosure: `discloseBreakdown(id)` after `finalize` grants each human seat its own breakdown and makes the bot's cards and breakdown public (bot mode). `disclose(id)` = PvP opt-in after settlement.
Frozen inputs: `context/concepts/blind-fight-architecture.md` (rev 2 + "all deals pre-generated with FHE"), `context/10-build/research/21-sol-blind-fight-review.md` (Mission Hunt parts ignored), `context/10-build/research/20-official-resources.md` (platform facts).
Toolchain: Hardhat 2.28 + `@fhevm/solidity` 0.14.9 + `@fhevm/hardhat-plugin` 0.13.0-1 (proven in the spike). Base contract `ZamaEthereumConfig`. No proxy, no owner, no admin function. The deployer has no decrypt path.

## 1. What the contract does

The contract keeps the **Secret Build** of each seat (Vulnerability, Mission, Intrigue) encrypted, evaluates it against the public kill facts of each fight, keeps an encrypted score, and makes only the match outcome public. It also pre-generates every card deal of the match with `FHE.rand` in one setup transaction. The Combat Build (Upgrade, Curse) and all physics stay off chain; the contract only publishes their random seed.

Two modes:
- **Bot mode** (solo, judge path). Seat A is the human burner key. Seat B is the bot. The contract draws every bot secret. No account (player, server, deployer) can decrypt a bot secret before settlement. The human submits the kill facts ("practice": the browser attests them).
- **PvP mode.** Seats A and B are two human burner keys. Each seat locks its own picks. Both seats sign each fight report (EIP-712). Deadlines and an abort path stop a stalled match.

## 2. Match schedule (fixed per contract version)

| Round | Draft | Where the draft runs | On-chain tx for the draft |
|---|---|---|---|
| 1 | Vulnerability (pool 3: ban 1, random of 2) | contract, encrypted | `draft` round 1 |
| 2 | Mission (pool 4: pick, burn → hidden reserve replacement) | contract, encrypted | `draft` round 2 (+ report of fight 1) |
| 3 | Upgrade (pool 4: pick, burn → nobody) | off chain, public seed | none (report of fight 2 = own background tx) |
| 4 | Curse (pool 3: ban 1, random of 2) | off chain, public seed + public roll | none (report of fight 3) |
| 5 | Upgrade (pool 4) | off chain, public seed | none (report of fight 4) |
| 6 | Intrigue (pool 4: pick, burn → nobody) | contract, encrypted | `draft` round 6 (+ report of fight 5) |
| end | — | contract | `finalReport` (report of fight 6 + encrypted scoring + outcome handle), then `settle` |

Pool sizes, catalog sizes and point values are provisional and come from the card table (§4).

## 3. Randomness and deals

### 3.1 One setup transaction draws everything
At match start (`createBotMatch`, or `joinPvP` when seat B binds) the contract makes three random draws:

| Handle | Draw | Content (bit fields) | ACL |
|---|---|---|---|
| `publicSeed` | `FHE.randEuint32()` | Upgrade deal (r 4 bits, s 3 bits, x 4 bits), Curse deal (r 3, s 2, x 3), Curse roll coin A (1), coin B (1), initial bot style (1) | `allowThis` + `makePubliclyDecryptable` |
| `secretSeed` | `FHE.randEuint32()` | Vulnerability deal (r 3, s 2, x 3), Mission deal (r 3, s 2, x 3), Intrigue deal (r 3, s 2, x 3) | `allowThis` + `allow(each human seat)` |
| `privateDraws` | `FHE.randEuint32()` | Vulnerability coin A (1), coin B (1), Mission replacement index A (2), B (2), bot Vulnerability ban (2), bot Mission pick (2), bot Intrigue pick (2) | `allowThis` only (contract only) |

All three are full-width draws from `FHE.randEuint32()`, so every bit is an independent fair bit. No bounded draw with a non-power-of-two bound, no `%` on a ciphertext, no clamping. The bot picks are fixed before any human pick exists, so the bot cannot react to a human pick.

### 3.2 Affine deal (distinct cards, no modulo bias)
Each catalog has `C = 2^k` cards (Vulnerability 8, Mission 8, Intrigue 8, Upgrade 16, Curse 8). A deal is three random fields `r ∈ [0,C)`, `s ∈ [0,C/2)`, `x ∈ [0,C)`. Card at position `i` is

`card(i) = ((r + (2s+1)·i) mod C) XOR x`

The step `2s+1` is odd, so `i ↦ r + (2s+1)·i mod 2^k` is a permutation of `[0, C)`; `XOR x` is also a permutation. So positions `0..C-1` give `C` distinct cards. For each fixed position `i`, `card(i)` is uniform over the catalog (because `r` is uniform). Not every ordered subset is equally likely (there are `C · C/2 · C` deals, not `C!`); the test suite enumerates and reports the subset distribution (`PROOF.md`). Positions:
- Vulnerability pool = positions 0..2.
- Mission pool = positions 0..3; Mission reserve = positions 4..7 (disjoint from the pool, so a replacement is never the burned card).
- Intrigue pool = positions 0..3.
- Upgrade pool of round 3 = positions 0..3, round 5 = positions 4..7 (no repeats across the two drafts).
- Curse pool = positions 0..2.

`mod C` is a scalar `FHE.and(v, C-1)` on ciphertext and plain `& (C-1)` in the view/client code. The same function exists in Solidity (`DealLib.cardAt`) and TypeScript (`client/deals.ts`); a test checks they agree for all seeds of a small sample.

### 3.3 Public deals
The client public-decrypts `publicSeed` in the background right after setup (it is needed first in round 3). Anyone can then call `publishPublicDeals(matchId, seed, proof)`: the contract runs `FHE.checkSignatures([stored publicSeed handle], abi.encode(uint32 seed), proof)` and stores the clear seed once. Views `upgradePool(matchId, round)`, `cursePool(matchId)`, `curseRoll(matchId, seat)` then give the canonical public deal for `/verify`. `settle` requires the public deal to be published, so every settled match has its public deals verified on chain.

### 3.4 Secret pools
Each human seat user-decrypts `secretSeed` once at load and derives the three secret pools locally (same function). The pools are shared information of the two players (both see the same pool), so a human seat gets the seed, not the reserve draws. The reserve *index* and the coins live in `privateDraws` (contract only).

## 4. Card table (data, not code)

`contracts/cards/cards.json` is the single input. `npm run gen:cards` writes `contracts/contracts/CardTable.sol` (a library of `uint32` constants). Until A2's `context/10-build/cards/cards.json` exists the file holds placeholder IDs; swapping it is a data change plus a re-run of the generator and tests.

Packed `uint32` card properties:

| Category | bits 0-15 | bits 16-23 | bits 24-27 | bit 28 |
|---|---|---|---|---|
| Vulnerability | kill-fact mask (match if any bit of the kill's fact mask is set) | points the killer earns per hit | — | — |
| Mission | kill-fact mask | reward on completion | target count (matching kills) | bot style bit |
| Intrigue | kill-fact mask (only for kind HUNTER) | param | kind | — |

Intrigue kinds (contract opcodes; cards.json maps each card to one): 0 NONE, 1 COMEBACK (+param if the holder has fewer public round wins than the opponent at the end), 2 INSURANCE (the first `param` hits on the holder's Vulnerability give the opponent 0 points; applies to the whole match), 3 ALL_IN (holder's Mission reward ×2 if completed; −param if not completed), 4 SABOTAGE (opponent's Mission reward −param, floor 0), 5 FINAL_BLOW (+param if the holder made the last kill of the match), 6 HUNTER (+param per holder kill in fight 6 whose facts match the card mask).

Kill-fact vocabulary: up to 16 public bits per kill, defined by A2 and the sim. A card matches a kill when `(cardMask & killFacts) != 0`. A card that needs a conjunction (for example "airborne AND close range") must use a composite fact bit that the sim sets. Vulnerability masks are read against the **victim's** card; Mission and HUNTER masks against the **killer's** card. Constraint for A2: catalogs must have power-of-two sizes (8 / 8 / 8 / 16 / 8) and pool sizes as in §2; facts ≤ 16 bits.

Base score: `ROUND_WIN_POINTS` (public constant, placeholder 3) per public round win.

## 5. Encrypted state per match and its ACL

| Value | Type | Written in | ACL | Decrypt policy |
|---|---|---|---|---|
| `publicSeed` | euint32 | setup | this + public | public from setup |
| `secretSeed` | euint32 | setup | this + human seats | humans user-decrypt; never public |
| `privateDraws` | euint32 | setup | this | never |
| `pad[seat][d]` (d = Vulnerability, Mission, Intrigue) | euint8 | setup / join (`fromExternal`) | this + owner | owner only (reload recovery) |
| `vulnCard[seat]`, `missionCard[seat]`, `intrigueCard[seat]` | euint8 | draft tx of the round | this + owner (human seats only) | owner user-decrypts own card; bot cards: nobody until the bot disclosure at final report |
| `vulnProps`, `missionProps`, `intrigueProps` | euint32 | draft tx | this | never directly |
| `burned[round]` (Mission, Intrigue) | euint8 (card ID or 255 = no burn) | draft tx | this + public | public at once (public burn rule) |
| `botStyle` | euint8 | draft round 2 | this + public | public (coarse; 2 Missions per style) |
| `vulnHits[seat]` | euint8 | each report | this | never; feeds the score |
| `missionProgress[seat]` | euint8 | each report from fight 2 | this | never |
| `hunterCount[seat]` | euint8 | report of fight 6 | this | never |
| `hint[seat][round]` | euint8 (bit k = kill k of this seat hit the opponent's Vulnerability) | each report | this + that human seat | that human only |
| `outcome` | euint8 (0 draw, 1 A, 2 B) | final report | this + public | public; verified by `settle` |
| breakdown (per human seat: own positive points, own penalty, gain from the opponent's Vulnerability, own Mission reward, own Intrigue bonus, effective hits on own Vulnerability) | euint16 / euint8, fresh handles | final report | this + owner | owner only |
| bot disclosure (bot mode: bot Vulnerability/Mission/Intrigue card, bot Mission completed, bot gain from the human's Vulnerability, bot Mission reward, bot Intrigue bonus, bot penalty) | fresh handles | final report | this + public | public after the last fight (receipt / ledger). PvP: a human may call `disclose` after settlement for an opt-in full disclosure of own values |

Rules applied everywhere: every grant to a user or to the public is on a handle created for that purpose; no input or intermediate handle gets a user grant; no ciphertext value drives a Solidity branch, loop bound, revert, event field or storage layout; every encrypted function parameter comes through `FHE.fromExternal` (no raw `euint` parameters, so no `isSenderAllowed` oracle).

## 6. Transactions

HCU numbers are design estimates from the HCU table (`20-official-resources.md` §5); `PROOF.md` has the measured values.

### 6.1 `createBotMatch(externalEuint8[3] pads, bytes proof)` — setup, bot mode
1. `fromExternal` ×3 pads (proof bound to `msg.sender` + contract) → `allowThis` + `allow(sender)`.
2. Three `randEuint32` (§3.1), ACL as in §5, `makePubliclyDecryptable(publicSeed)`.
3. Store, emit `MatchCreated(id, mode, seatA, seatB=BOT)`.
FHE ops: 3 rand (~72k HCU). Gas estimate: ~1.5 M.

### 6.2 `createPvP(address seatB, pads, proof)` / `joinPvP(id, pads, proof)` — setup, PvP
`createPvP` stores seat A pads. `joinPvP` (only by `seatB`) stores seat B pads, then runs step 2 of 6.1 (seats are bound before any random draw). Phase `Active`.

### 6.3 Secret draft: `draft(id, round, uint8 masked, Report prev)` (bot mode) / `lockPick(id, round, uint8 masked)` (PvP)
Pick encoding (pad trick, no encryption at pick time): at load the client draws a uniform pad `p ∈ [0,256)` per secret draft and imports it in the setup tx. At pick time it sends the public byte `masked = (slot − p) mod 256`. The contract computes `slot = (pad + masked) & 3`. `masked` is uniform and independent of `slot`, so calldata leaks nothing. Each pad is consumed once (one draft per round, enforced by phase).

Bot mode: the human's `draft` first consumes the previous fight report (round > 1, §6.4), then resolves. PvP: each seat calls `lockPick`; the second lock resolves in the same tx. The report of the previous fight is a separate `report` tx in PvP.

Resolution by category (both seats; the same ops run whatever the values):
- **Vulnerability (round 1).** `ban ∈ {0,1,2}` (`3` is normalized to `0` by `select`). Coin `c` (fair bit from `privateDraws`). `k = ban + 1 + c`; `slot = select(k ≥ 3, k − 3, k)` — exact "one of the two not banned, fair coin". `card = cardAt(seed, slot)`. Bot ban = 2 bits from `privateDraws` with `3 → 0` (bot policy; it does not affect fairness of the human's roll). Both seats may get the same card; no burn.
- **Mission (round 2).** `same = eq(slotA, slotB)`. For each seat `idx = select(same, 4 + rep, slot)` where `rep ∈ [0,4)` is the seat's replacement index from `privateDraws`; `card = cardAt(seed, idx)`. `burned = select(same, cardAt(seed, slotA), 255)` → `makePubliclyDecryptable`. Bot pick = 2 bits from `privateDraws`.
- **Intrigue (round 6).** `same = eq(slotA, slotB)`; `card = select(same, 255, cardAt(seed, slot))`; `burned` as for Mission.
- Card properties: `props = select(card == 255, 0, lookup8(card & 7))`, where `lookup8` is a 3-level `select` tree over the 8 packed constants (7 selects + 3 bit tests). `255` never goes through a shift or truncation.
- Grants: `allowThis` on card and props; `allow(owner)` on the card of a human seat. Round 2 also writes `botStyle = (missionProps[bot] >> 28) & 1` (fresh handle, public).
FHE ops per seat: ~2 (pick) + ~8 (fields) + ~4 (cardAt) + ~10 (lookup) ≈ 25 ops. Estimate ≤ 2.5 M HCU per draft tx incl. a folded report; measured in `PROOF.md`.

Timeouts (PvP): when a secret draft opens, `lockDeadline = now + LOCK_WINDOW` (120 s). After it, anyone can call `forceLock(id, round, seat)`: the missing pick becomes a fresh `FHE.randEuint8(4)` drawn at that moment (sealed auto-pick; the late seat cannot choose it). Bot mode has no deadlines.

### 6.4 Fight report: `report(id, Report r, bytes sigA, bytes sigB)`
`Report = { round, winner (0 A, 1 B, 2 draw), kills: uint32[] }`, each kill = `facts (bits 0-15) | killerSeat << 16 | victimSeat << 17`. Bounds: `kills.length ≤ 8`, `round == reportsDone + 1`, the round's secret draft (if any) is resolved, phase `Active`. Kills with `killer == victim` (self-kill, edge death without a credited killer) score nothing. Authority: bot mode → `msg.sender == seatA` and no signatures; PvP → both seats sign the EIP-712 digest `FightReport(uint256 matchId,uint8 round,uint8 winner,bytes32 killsHash)` (domain: name "BlindFight", version "1", chainId, this contract); the caller can be anyone. A report is consumed once (`reportsDone` increments). Report deadline in PvP: `REPORT_WINDOW` (600 s) after the round opens; after it anyone can call `abort(id)` → phase `Aborted`, no outcome.

Per counted kill (`killer != victim`, public branch):
- `hitV = ne(and(vulnProps[victim], facts), 0)`; `vulnHits[victim] += asEuint8(hitV)`; if the killer is human: `hint[killer] |= asEuint8(hitV) << k`.
- from fight 2: `hitM = ne(and(missionProps[killer], facts), 0)`; `missionProgress[killer] += asEuint8(hitM)`.
- fight 6: `hunterCount[killer] += asEuint8(ne(and(intrigueProps[killer], facts), 0))` (the mask is 0 for every kind except HUNTER).
- `lastKiller = killer` (public).
Public: `roundWins[winner]++`. Each human seat gets a fresh `hint` handle per report (`allowThis` + `allow(owner)`), also when it made no kill (constant shape per public kill list).
Victim hints ("your Vulnerability was hit") and Mission progress hints are derived by the owner's client from its own card and the public facts: the plaintext is the same, so no extra handle is needed.
Estimate: ~8 ops per kill ≈ 0.5 M HCU per kill; 8 kills ≈ 4 M HCU, depth ≈ 1.5 M (chained counters).

### 6.5 Final report: `finalReport(id, Report r6, sigs)`
Consumes the fight 6 report (§6.4) and then computes the score.
For seat `s` with opponent `o` (all values encrypted unless marked public):
- `shield_s = select(kind_s == INSURANCE, param_s, 0)`; `effHits_s = select(vulnHits_s ≥ shield_s, vulnHits_s − shield_s, 0)`.
- `gainV_o = effHits_s × vulnPoints_s` (points the opponent earns from `s`'s Vulnerability).
- `met_s = missionProgress_s ≥ target_s`; `reward_s = select(met_s, missionReward_s, 0)`; `reward_s = select(kind_s == ALL_IN, reward_s << 1, reward_s)`; `cut = select(kind_o == SABOTAGE, param_o, 0)`; `reward_s = select(reward_s ≥ cut, reward_s − cut, 0)`.
- `penalty_s = select(kind_s == ALL_IN AND NOT met_s, param_s, 0)`.
- `bonus_s = select(kind_s == COMEBACK, param_s, 0)` only if `roundWins_s < roundWins_o` (public branch) + `select(kind_s == FINAL_BLOW, param_s, 0)` only if `lastKiller == s` (public branch) + `hunterCount_s × param_s`.
- `pos_s = ROUND_WIN_POINTS·roundWins_s + gainV_s + reward_s + bonus_s` (euint16; bounded, see §8).
- Compare without subtraction: `A* = pos_A + penalty_B`, `B* = pos_B + penalty_A`. `outcome = select(A* > B*, 1, select(B* > A*, 2, tieBreak))`, `tieBreak` = public round-win leader (or 0 when equal). So a score tie does not show in the outcome.
- `outcome`: `allowThis` + `makePubliclyDecryptable`. Breakdown handles: `allow(owner)` (§5). Bot mode: bot disclosure handles made public.
Phase → `Finalized`. Estimate: ~45 ops ≈ 3 M HCU on top of the fight-6 report. If the measured total passes the gates in §8, `finalReport` is split into `report(6)` + `finalize(id)`.

### 6.6 Settlement: `settle(id, uint8 outcome, bytes proof)`
Anyone may call. Requires phase `Finalized` and the public deal published. `FHE.checkSignatures([stored outcome handle], abi.encode(outcome), proof)`; `outcome ≤ 2`; store, phase `Settled` (set before any external interaction; there is none), emit `MatchSettled(id, outcome, winnerAddress)`. A second call reverts (`BadPhase`). Handles come only from storage; a proof for another match's handle fails the KMS check because the handle differs.

### 6.7 `publishPublicDeals(id, uint32 seed, bytes proof)`
Once per match, any phase after setup. `checkSignatures([publicSeed], abi.encode(seed), proof)`. Replay of the same call reverts (`AlreadyPublished`).

### 6.8 `disclose(id)` (PvP, opt-in)
After `Settled`, a human seat can make fresh copies of its own cards and score parts public.

## 7. Guards

- Phase machine per match: `None → (WaitingForB) → Active → Finalized → Settled`, or `Active → Aborted` (PvP timeouts). Every external function checks the phase first.
- Round order: `draftsDone` / `reportsDone`; a draft for round `r` requires `reportsDone == r − 1`; a report for round `r` requires `reportsDone == r − 1` and the secret draft of round `r` (if any) resolved. No round is scored twice; no out-of-order report.
- Seat binding: `draft`/`lockPick` only by the seat address; pads bound by the input proof to that address.
- `settle` and `publishPublicDeals` once each; `abort` and `settle` are exclusive by phase.
- Kill list bounded (≤ 8), seats in range, winner ≤ 2.

## 8. Limits and budgets

Engineering gates per tx (Sol P1-7): ≤ 10 M global HCU, ≤ 2.5 M HCU depth, ≤ 6 M gas. Published devnet limits are 20 M / 5 M; Sepolia values unverified. Sepolia block gas limit is ~200 M (measured 2026-12-11).
Score bound: euint16. With placeholder numbers (round win 3 × 6, ≤ 48 kills × 15 points, mission 15 × 2, bonuses ≤ 255 + 8 × 15) the maximum positive score is < 2^14; the generator checks the bound from cards.json and fails if `maxPos ≥ 2^15`.

## 9. Latency (what the player waits for)

| Tx | When it is sent | What needs it | Visible wait |
|---|---|---|---|
| setup | page load / "Play" | round 1 draft (pads), pools (user decrypt of `secretSeed`) | covered by the how-to-play card |
| `publishPublicDeals` | in the background after setup | nothing in play (Upgrade pools are derived from the public decrypt itself, round 3) | none |
| `draft` 1, 2, 6 | the pick click | own result banner mid-fight; `burned` public decrypt mid-fight | none |
| `report` 2, 3, 4 | end of the fight, during the next off-chain draft | hints on the next draft screen | none |
| `finalReport` + `settle` | end of fight 6 | the outcome | ~30-40 s under the ledger animation |

## 10. Leak analysis (what an observer learns)

- Calldata: masked bytes (uniform), public kill facts, round winners, signatures. No secret.
- Trace: the op sequence, ACL calls, storage writes and events depend only on the round, the mode and the public kill list. Collision vs no collision runs the same ops.
- Intended disclosures: the public burn (burned card or "no burn"), the bot style bit (narrows the bot Mission to the 2 Missions of that style), each killer's own hint bits, each seat's own cards, the outcome, the bot disclosure after the last fight.
- Accepted inference by design: a player whose Mission pick burns learns that the opponent picked the same card (the burn is public anyway); a hint `●` tells the killer that the facts of that kill intersect the opponent's Vulnerability mask.
- Not protected: an operator of the Zama network or a compromised KMS; a browser in bot mode can submit false kill facts (practice mode label).

## 11. Open issues for the orchestrator / owner

1. **[P1] Public Curse roll is known before the Curse ban.** The design pre-generates the Curse roll and decrypts it in the background before the Curse draft. A player who reads the roll (devtools) can choose the ban that leaves the curse they prefer. Fix options (owner decision, flow change): (a) take the Curse ban earlier (with the round-3 Upgrade screen) and let the fight-2/3 report tx carry it, then the contract reveals the assigned curse; (b) accept it in bot mode (practice) and enforce in PvP by having the server keep the roll hidden (weak: the roll is public on chain); (c) make the Curse roll encrypted and revealed by the report tx that follows the ban, with the curse active from the next fight (lag-one). The contract implements the frozen design (public roll in `publicSeed`) until the owner decides.
2. **[P2] Bot Upgrade/Curse choices are local and deterministic from public data**, so a human can predict them and avoid an Upgrade burn. Bot practice only.
3. **[P2] Affine deals are uniform per position but not uniform over all subsets** (§3.2). Measured distribution in `PROOF.md`.

## 12. Client SDK (summary; details in `client/README.md`)

- Burner session key in `localStorage`; funded by a small funder endpoint (`scripts/funder.ts`: sends a fixed small amount to a new burner, one-time per address, per-IP rate limit, refuses when the burner already has gas). No wallet pop-up; user-decrypt permits are signed silently by the burner.
- Pre-encryption at load: the three pads in one input proof; then every pick is a plain byte.
- Background queue: one tx at a time per burner (nonce order), fixed gas limits from `PROOF.md` measurements, receipt polling at 500 ms, retry on drop or "replacement underpriced", reads pinned to the receipt block.
- Events: `hintReady(round, bits)`, `cardReady(category, card)`, `burnRevealed(round, card|null)`, `publicDealsReady(deals)`, `settled(outcome)`; `aclStatus(handle, addresses)` for the inspector.
