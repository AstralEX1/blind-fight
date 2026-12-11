# BLIND FIGHT contracts: design

Status: reviewed (round 1: CHANGES, full text in `docs/review-r1.md`); built as `contracts/BlindFight.sol`. Section 0 lists where the build differs from sections 1-12; section 0 wins. Scope: the Zama FHEVM contract `BlindFight` on Sepolia and its client SDK.

## 0. As built (review rounds 1 and 2 applied)

Section 0 wins over sections 1-12. Round 2 (independent review of `7ebff83`, findings S1-S12) changed the rows marked R2.

| Topic | As built |
|---|---|
| Mode labels (R2 S3, S5) | **Bot mode is practice.** The browser reports the fights (no signatures), so a player can report any kill facts and round winners. What the chain guarantees in bot mode: the deals and the bot's picks are drawn on chain with `FHE.rand`, the scoring runs on encrypted values, no account has ACL access to the bot's secrets before settlement, and the outcome is KMS-verified. UI and README label: "Bot practice · browser-reported fights · on-chain encrypted scoring". **PvP** reports carry the EIP-712 signatures of both seats. |
| Hints (R2 S3) | Each hint bit is a predicate on the foe's Vulnerability. With 3 candidate cards, one or two hits can identify the card. This is inference by design (the hint mechanic), not a decryption. Claim wording: "ACL-sealed, inferable from hints by design". In bot mode a player can also probe with invented kill facts (practice). |
| Public bot style (R2 S4) | Public style = Mission style bit XOR a contract-only flip. The flip is set when both `privateDraws` bits 18 and 19 are set (probability 1/4). `test/BotStyle.ts` enumerates all 4096 (pool, human pick, burn, reserve) cases: for every public observation at least 2 Missions stay possible. Without the flip, 1408 observations identified the Mission exactly. |
| Curse roll (R1) | Curse coins are in the contract-only `privateDraws` (bits 12-13). `lockCurseBan(id, ban)` takes the public ban and makes only the result slot public. Bot ban: `randEuint16() % 3`. Allowed until the report of fight 3; a skipped ban is drawn sealed at report 4. |
| Late Curse policy (R2 S7) | The Curse result arrives 10-20 s after the ban tx. Policy: the game sends the ban on the round-3 screen; at the start of fight 4 it waits up to 20 s on `curse.ready` with a visible "rolling the Curse" state. If the result is still missing, fight 4 runs without the Curse, the UI says "Curse applies from fight 5", and the Curse applies from fight 5. The contract does not change: it scores no Curse effect (Curses are fight modifiers in the browser). The SDK rejects a ban after report 3 (the contract reverts). A fixed ban on the round-3 screen (D-A1-1, Option A) is pending Alex. |
| Ban sampling (R2 S9) | Every 3-way ban is a modulo of a wider draw: bot Vulnerability ban = 12-bit draw at `privateDraws` bit 20 `% 3` (counts 1366/1365/1365 of 4096); forced PvP bans and sealed Curse bans = `randEuint16() % 3` (21846/21845/21845 of 65536). `test/Draws.ts` enumerates both. The 3 -> 0 mapping is gone. |
| Kill words (R2 S6) | `uint16`: facts bits 0-9, reserved 10-13 (must be 0), self-out bit 14, killer seat bit 15. A credited kill with zero facts is valid and sets `lastKiller`; a self-out scores nothing and does not change `lastKiller` (Final Blow). Full spec: `docs/WIRE.md`. |
| Kill cap (R2 S5) | `cards.json` `killFactEncoding.maxKillsPerReport` = 4 drives `CardTable.MAX_KILLS`, the contract bound, the client `MAX_KILLS` and the tests. |
| Report window (R2 S5) | PvP: a report after `openedAt + REPORT_WINDOW` reverts `DeadlinePassed`; after the window only `abort` is valid, so a late report never races an abort. A seat that refuses to sign can stall the match until the window ends (no stakes). |
| Pads (R2 S10) | `_importPads` rejects an empty proof and a zero handle before `fromExternal`; `usedPad` blocks handle replay. |
| Breakdown (R2 S11) | `discloseBreakdown(id)` only after `Settled`. Each human seat gets its own score rows. Bot mode: the bot's cards become public; the bot's score rows are granted to the human seat only (not public). `disclose(id)` (PvP opt-in) requires the breakdown first. |
| Abort (R2 S8) | Bot mode: seat A may `abort` an `Active` match (no outcome, no stakes). PvP: anyone, after the join window or the report window. |
| Split final report (R1) | `report(6)` + background `prepareScore` (after the Intrigue draft) + short `finalize`. `report` is always its own tx. |
| `secretSeed` exposes the Mission reserve cards (R1) | Accepted; see §10. The reserve *index* stays contract-only. |
| Deals (R1) | Secret pools: affine deal (§3.2). Public deals: keccak sort `shuffle(seed, domain, n)` (Solidity view = `client/blindfight.ts`). Upgrade domain 1 (round 3 = order[0..3], round 5 = order[4..7]); Curse domain 2 (order[0..2]). Deals are fixed per match but a creator can abandon a match after seeing the pools ("no-stakes practice: a new match is a new deal"). |
| Type widths (R1) | Rewards, bonus, gains, score are euint16. Generator bounds-checks. |
| PvP report authority (R1) | `recover(sigA)==seatA`, `recover(sigB)==seatB` (OZ ECDSA, high-s rejected); `killsHash = keccak256(abi.encodePacked(uint16[]))` on chain (elements padded to 32 bytes); `lockPick` reverts after the lock window; `openedAt` resets after every draft and report. |
| Handle determinism (R1) | Granted handles are distinct op outputs; a test asserts no granted handle equals a bot / contract-only handle. |

Limits. Measured on the mock (`docs/gas-hcu-mock.json`) and on Sepolia (`docs/PROOF.md`): max global HCU per tx about 3.9 M, max HCU depth about 1.09 M, max gas per tx about 5.0 M. The 20 M HCU / 5 M depth per-tx limits are **taken from the Zama docs (devnet values), not read from the Sepolia contracts**. Deployed runtime size: see `docs/PROOF.md` (EIP-170 limit 24,576 bytes; we plan with that limit).

Frozen inputs: `context/concepts/blind-fight-architecture.md` (rev 2 + "all deals pre-generated with FHE"), `context/10-build/research/21-sol-blind-fight-review.md` (Mission Hunt parts ignored), `context/10-build/research/20-official-resources.md` (platform facts).
Toolchain: Hardhat 2.28 + `@fhevm/solidity` 0.14.9 + `@fhevm/hardhat-plugin` 0.13.0-1 (proven in the spike). Base contract `ZamaEthereumConfig`. No proxy, no owner, no admin function. The deployer has no decrypt path.

## 1. What the contract does

The contract keeps the **Secret Build** of each seat (Vulnerability, Mission, Intrigue) encrypted, evaluates it against the public kill facts of each fight, keeps an encrypted score, and makes only the match outcome public. It also pre-generates every card deal of the match with `FHE.rand` in one setup transaction. The Combat Build (Upgrade, Curse) and all physics stay off chain; the contract only publishes their random seed.

Two modes:
- **Bot mode** (solo, judge path, practice). Seat A is the human burner key. Seat B is the bot. The contract draws every bot secret. No account (player, server, deployer) has ACL access to a bot secret before settlement; hints let a player infer the bot's Vulnerability by design (§0). The browser reports the fights, so the result is a practice result.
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
| end | — | contract | `report(6)`, background `prepareScore`, `finalize` (encrypted scoring + outcome handle), then `settle` |

Pool sizes, catalog sizes and point values are provisional and come from the card table (§4).

## 3. Randomness and deals

### 3.1 One setup transaction draws everything
At match start (`createBotMatch`, or `joinPvP` when seat B binds) the contract makes three random draws:

| Handle | Draw | Content (bit fields) | ACL |
|---|---|---|---|
| `publicSeed` | `FHE.randEuint32()` | One 32-bit seed for the public keccak shuffle (Upgrade and Curse pools, §0 Deals). No Curse coins, no bot style. | `allowThis` + `makePubliclyDecryptable` |
| `secretSeed` | `FHE.randEuint32()` | Vulnerability deal (r 3, s 2, x 3), Mission deal (r 3, s 2, x 3), Intrigue deal (r 3, s 2, x 3) | `allowThis` + `allow(each human seat)` |
| `privateDraws` | `FHE.randEuint32()` | bits 0-1 Vulnerability coins A, B; 2-5 Mission replacement index A, B (2 bits each); 8-9 bot Mission pick; 10-11 bot Intrigue pick; 12-13 Curse coins A, B; 16-17 Jackpot coins A, B; 18-19 style flip (flip when both set); 20-31 bot Vulnerability ban (`% 3`) | `allowThis` only (contract only) |

All three are full-width draws from `FHE.randEuint32()`, so every bit is an independent fair bit. The only `%` on a ciphertext is the 3-way ban sampler (§0 Ban sampling); its bias is enumerated in `test/Draws.ts`. The bot picks are fixed before any human pick exists, so the bot cannot react to a human pick.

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
| `botStyle` | euint8 | draft round 2 | this + public | public hint: Mission style XOR a 1/4 flip; never identifies the Mission (§0) |
| `vulnHits[seat]` | euint8 | each report | this | never; feeds the score |
| `missionProgress[seat]` | euint8 | each report from fight 2 | this | never |
| `hunterCount[seat]` | euint8 | report of fight 6 | this | never |
| `hint[seat][round]` | euint8 (bit k = kill k of this seat hit the opponent's Vulnerability) | each report | this + that human seat | that human only |
| `outcome` | euint8 (0 draw, 1 A, 2 B) | final report | this + public | public; verified by `settle` |
| breakdown (per human seat: own positive points, own penalty, gain from the opponent's Vulnerability, own Mission reward, own Intrigue bonus, effective hits on own Vulnerability) | euint16 / euint8, fresh handles | final report | this + owner | owner only |
| bot disclosure (bot mode: bot Vulnerability/Mission/Intrigue card; bot score rows) | fresh handles | `discloseBreakdown`, after `Settled` | cards: this + public; score rows: this + human seat | cards public after settlement; bot score rows to the human only. PvP: a human may call `disclose` after the breakdown for an opt-in disclosure of own values |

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
- **Vulnerability (round 1).** `ban ∈ {0,1,2}` (masked pick `& 3`, then `3` maps to `0`; the human chooses, so this mapping is not a random bias). Coin `c` (fair bit from `privateDraws`). `k = ban + 1 + c`; `slot = select(k ≥ 3, k − 3, k)` — exact "one of the two not banned, fair coin". `card = cardAt(seed, slot)`. Bot ban = 12-bit draw `% 3` (§0). Both seats may get the same card; no burn.
- **Mission (round 2).** `same = eq(slotA, slotB)`. For each seat `idx = select(same, 4 + rep, slot)` where `rep ∈ [0,4)` is the seat's replacement index from `privateDraws`; `card = cardAt(seed, idx)`. `burned = select(same, cardAt(seed, slotA), 255)` → `makePubliclyDecryptable`. Bot pick = 2 bits from `privateDraws`.
- **Intrigue (round 6).** `same = eq(slotA, slotB)`; `card = select(same, 255, cardAt(seed, slot))`; `burned` as for Mission.
- Card properties: `props = select(card == 255, 0, lookup8(card & 7))`, where `lookup8` is a 3-level `select` tree over the 8 packed constants (7 selects + 3 bit tests). `255` never goes through a shift or truncation.
- Grants: `allowThis` on card and props; `allow(owner)` on the card of a human seat. Round 2 also writes `botStyle` = Mission style bit XOR flip (fresh handle, public; §0).
FHE ops per seat: ~2 (pick) + ~8 (fields) + ~4 (cardAt) + ~10 (lookup) ≈ 25 ops. Estimate ≤ 2.5 M HCU per draft tx incl. a folded report; measured in `PROOF.md`.

Timeouts (PvP): when a secret draft opens, `lockDeadline = now + LOCK_WINDOW` (120 s). After it, anyone can call `forceLock(id, round)`: a missing pick becomes a fresh sealed draw at that moment (`randEuint16() % 3` for the ban of round 1, `randEuint8(4)` otherwise; the late seat cannot choose it). Bot mode has no deadlines. The client SDK of the waiting seat sends `forceLock` itself once chain time passes the window.

### 6.4 Fight report: `report(id, Report r, bytes sigA, bytes sigB)`
`report(id, round, winner (0 A, 1 B, 2 draw), uint16[] kills, sigA, sigB)`; kill words as in `docs/WIRE.md` (facts bits 0-9, self-out bit 14, killer seat bit 15; the victim is the other seat). Bounds: `kills.length ≤ MAX_KILLS` (4), `round == reportsDone + 1`, the round's secret draft (if any) is resolved, phase `Active`. A self-out (bit 14) scores nothing and does not change `lastKiller`. Authority: bot mode → `msg.sender == seatA` and no signatures; PvP → both seats sign the EIP-712 digest `FightReport(uint256 matchId,uint8 round,uint8 winner,bytes32 killsHash)` (domain: name "BlindFight", version "1", chainId, this contract); the caller can be anyone. A report is consumed once (`reportsDone` increments). Report deadline in PvP: `REPORT_WINDOW` (600 s) after the round opens; after it a report reverts and anyone can call `abort(id)` → phase `Aborted`, no outcome.

Per credited kill (self-out bit clear, public branch):
- `hitV = ne(and(vulnProps[victim], facts), 0)`; `vulnHits[victim] += asEuint8(hitV)`; if the killer is human: `hint[killer] |= asEuint8(hitV) << k`.
- from fight 2: `hitM = ne(and(missionProps[killer], facts), 0)`; `missionProgress[killer] += asEuint8(hitM)`.
- fight 6: `hunterCount[killer] += asEuint8(ne(and(intrigueProps[killer], facts), 0))` (the mask is 0 for every kind except HUNTER).
- `lastKiller = killer` (public).
Public: `roundWins[winner]++`. Each human seat gets a fresh `hint` handle per report (`allowThis` + `allow(owner)`), also when it made no kill (constant shape per public kill list).
Victim hints ("your Vulnerability was hit") and Mission progress hints are derived by the owner's client from its own card and the public facts: the plaintext is the same, so no extra handle is needed.
Estimate: ~8 ops per kill ≈ 0.5 M HCU per kill; 8 kills ≈ 4 M HCU, depth ≈ 1.5 M (chained counters).

### 6.5 Scoring: `prepareScore(id)` + `finalize(id)` (design name `finalReport`; split as built, §0)
Runs after the fight 6 report (§6.4) and computes the score.
For seat `s` with opponent `o` (all values encrypted unless marked public):
- `shield_s = select(kind_s == INSURANCE, param_s, 0)`; `effHits_s = select(vulnHits_s ≥ shield_s, vulnHits_s − shield_s, 0)`.
- `gainV_o = effHits_s × vulnPoints_s` (points the opponent earns from `s`'s Vulnerability).
- `met_s = missionProgress_s ≥ target_s`; `reward_s = select(met_s, missionReward_s, 0)`; `reward_s = select(kind_s == ALL_IN, reward_s << 1, reward_s)`; `cut = select(kind_o == SABOTAGE, param_o, 0)`; `reward_s = select(reward_s ≥ cut, reward_s − cut, 0)`.
- `penalty_s = select(kind_s == ALL_IN AND NOT met_s, param_s, 0)`.
- `bonus_s = select(kind_s == COMEBACK, param_s, 0)` only if `roundWins_s < roundWins_o` (public branch) + `select(kind_s == FINAL_BLOW, param_s, 0)` only if `lastKiller == s` (public branch) + `hunterCount_s × param_s`.
- `pos_s = ROUND_WIN_POINTS·roundWins_s + gainV_s + reward_s + bonus_s` (euint16; bounded, see §8).
- Compare without subtraction: `A* = pos_A + penalty_B`, `B* = pos_B + penalty_A`. `outcome = select(A* > B*, 1, select(B* > A*, 2, tieBreak))`, `tieBreak` = public round-win leader (or 0 when equal). So a score tie does not show in the outcome.
- `outcome`: `allowThis` + `makePubliclyDecryptable`. Breakdown handles: `allow(owner)` (§5). Bot mode: bot disclosure handles made public.
Phase → `Finalized`. As built: `report(6)`, then `prepareScore` and `finalize` as separate txs (measured gas and HCU per tx in `docs/PROOF.md`).

### 6.6 Settlement: `settle(id, uint8 outcome, bytes proof)`
Anyone may call. Requires phase `Finalized` and the public deal published. `FHE.checkSignatures([stored outcome handle], abi.encode(outcome), proof)`; `outcome ≤ 2`; store, phase `Settled` (set before any external interaction; there is none), emit `MatchSettled(id, outcome, winnerAddress)`. A second call reverts (`BadPhase`). Handles come only from storage; a proof for another match's handle fails the KMS check because the handle differs.

### 6.7 `publishPublicDeals(id, uint32 seed, bytes proof)`
Once per match, any phase after setup. `checkSignatures([publicSeed], abi.encode(seed), proof)`. Replay of the same call reverts (`AlreadyPublished`).

### 6.8 `disclose(id)` (PvP, opt-in)
After `Settled`, a human seat can make fresh copies of its own cards and score parts public.

## 7. Guards

- Phase machine per match: `None → (WaitingForB) → Active → Finalized → Settled`, or `→ Aborted` (PvP timeouts; bot mode: seat A while `Active`). Every external function checks the phase first.
- Round order: `draftsDone` / `reportsDone`; a draft for round `r` requires `reportsDone == r − 1`; a report for round `r` requires `reportsDone == r − 1` and the secret draft of round `r` (if any) resolved. No round is scored twice; no out-of-order report.
- Seat binding: `draft`/`lockPick` only by the seat address; pads bound by the input proof to that address.
- `settle` and `publishPublicDeals` once each; `abort` and `settle` are exclusive by phase.
- Kill list bounded (≤ `MAX_KILLS` = 4), reserved kill bits 10-13 zero, winner ≤ 2.

## 8. Limits and budgets

Engineering gates per tx (Sol P1-7): ≤ 10 M global HCU, ≤ 2.5 M HCU depth, ≤ 6 M gas. The documented limits are 20 M / 5 M (Zama docs, devnet); the Sepolia values were not read on chain. Sepolia block gas limit is ~200 M (read from a block, 2026-12-11).
Score bound: euint16. With placeholder numbers (round win 3 × 6, ≤ 48 kills × 15 points, mission 15 × 2, bonuses ≤ 255 + 8 × 15) the maximum positive score is < 2^14; the generator checks the bound from cards.json and fails if `maxPos ≥ 2^15`.

## 9. Latency (what the player waits for)

| Tx | When it is sent | What needs it | Visible wait |
|---|---|---|---|
| setup | page load / "Play" | round 1 draft (pads), pools (user decrypt of `secretSeed`) | covered by the how-to-play card |
| `publishPublicDeals` | in the background after setup | nothing in play (Upgrade pools are derived from the public decrypt itself, round 3) | none |
| `draft` 1, 2, 6 | the pick click | own result banner mid-fight; `burned` public decrypt mid-fight | none |
| `report` 2, 3, 4 | end of the fight, during the next off-chain draft | hints on the next draft screen | none |
| `finalize` + `settle` | end of fight 6 | the outcome ("pending verification" until `settle` mines) | ~30-40 s under the ledger animation |

## 10. Leak analysis (what an observer learns)

- Calldata: masked bytes (uniform), public kill facts, round winners, signatures. No secret.
- Trace: the op sequence, ACL calls, storage writes and events depend only on the round, the mode and the public kill list. Collision vs no collision runs the same ops.
- Intended disclosures: the public burn (burned card or "no burn"), the public bot style (a hint that leaves at least 2 Missions possible, §0), each killer's own hint bits, each seat's own cards, the Mission reserve cards of the deal (in `secretSeed`), the outcome, the bot's cards after settlement.
- Accepted inference by design: a player whose Mission pick burns learns that the opponent picked the same card (the burn is public anyway); a hint `●` tells the killer that the facts of that kill intersect the opponent's Vulnerability mask, and with 3 candidates the hints can identify the card before the match ends.
- Not protected: an operator of the Zama network or a compromised KMS; a browser in bot mode can submit any kill facts and round winners (practice label); a PvP seat can stall a match by not signing (no stakes; `abort` after the window).

## 11. Open issues for the orchestrator / owner

1. **[Resolved in R1, see §0] Public Curse roll is known before the Curse ban.** The design pre-generates the Curse roll and decrypts it in the background before the Curse draft. A player who reads the roll (devtools) can choose the ban that leaves the curse they prefer. Fix options (owner decision, flow change): (a) take the Curse ban earlier (with the round-3 Upgrade screen) and let the fight-2/3 report tx carry it, then the contract reveals the assigned curse; (b) accept it in bot mode (practice) and enforce in PvP by having the server keep the roll hidden (weak: the roll is public on chain); (c) make the Curse roll encrypted and revealed by the report tx that follows the ban, with the curse active from the next fight (lag-one). The contract implements the frozen design (public roll in `publicSeed`) until the owner decides.
2. **[P2] Bot Upgrade/Curse choices are local and deterministic from public data**, so a human can predict them and avoid an Upgrade burn. Bot practice only.
3. **[P2] Affine deals are uniform per position but not uniform over all subsets** (§3.2). Measured distribution in `PROOF.md`.

## 12. Client SDK (as built; code in `client/`)

- Burner session key in `localStorage` (a low-value testnet session key, plaintext; not a wallet). One writer per burner: the Web Locks API gives one tab the lock; a second tab cannot send.
- Funding (R2 S2): setup waits for a **usable** balance = max fee per gas x match gas (45 M) x 2, not `balance > 0`. Below it the SDK calls the `funder` callback (a sponsor endpoint in production; `scripts/funder.ts` is the operator-side top-up used by the browser run: it sends max(3 x need, 0.001 ETH), capped at 0.01 ETH, only when the burner is below need). Rate limits and abuse checks of a public sponsor are not built.
- Pre-encryption at load: the three pads in one input proof; then every pick is a plain byte.
- Writes (R2 S1): one serial lane per burner. Every write has a postcondition on contract state (for example `reportsDone >= r`). Before a send and after a lost or failed receipt, the SDK reads the state; a step already on chain (sent earlier, or done by the other seat) counts as done. A sent hash is persisted and its receipt is checked before any re-send. Every RPC and relayer call has a timeout. `settle` is queued only after `publishPublicDeals` is confirmed and its three pools match the local shuffle; `discloseBreakdown` only after `Settled`.
- Persistence (R2 S8): match id, pads, sent hashes, picks and reports are persisted per contract and burner; `resume()` rebuilds from contract views, re-runs the reveals and re-queues steps that are not on chain. `abort()` closes a stuck match.
- Results: `outcome.ready` carries `verified: false` (show "pending verification"); only `settled` (`verified: true`) is the final result.
- Events and commands: `client/sdk.ts` (header and method docs), `client/events.ts`. Tests: `test/ClientSdk.ts` (fake chain: retries, lost receipts, funding, resume), `test/ClientOnMock.ts` (SDK against the real contract on the FHEVM mock: bot match, two-client PvP match, forced PvP draft).
