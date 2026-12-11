# BLIND FIGHT contracts: design

Status: built as `contracts/BlindFight.sol` and deployed on Sepolia at `0x20Ca0AF3E7D5D79755D638d613e2eF23511F19B0` (address and ABI in `deployments/sepolia/BlindFight.json`). Review round 1 (full text in `docs/review-r1.md`) and review round 2 (`docs/review-r2.md`) are applied. Section 0 lists where the build differs from the original design; this file now describes the build in every section. Scope: the Zama FHEVM contract `BlindFight` on Sepolia and its client SDK (`client/`).

Terms used in this file:
- **Handle**: the 32-byte identifier of an encrypted value. Handles are public; the ACL decides who may decrypt the value.
- **ACL grant**: `FHE.allow(handle, account)` (one account may user-decrypt) or `FHE.makePubliclyDecryptable(handle)` (anyone may public-decrypt).
- **Secret Build**: the Vulnerability, Mission and Intrigue card of a seat. These cards are encrypted on chain.
- **Combat Build**: the Upgrade and Curse cards of a seat. Their effects run in the browser game, not in the contract.
- **Confirmed** means: the code does this and a test or an on-chain run shows it. **Assumption** and **target** mark statements that the code does not prove.

## 0. As built (review rounds 1 and 2 applied)

| Topic | As built |
|---|---|
| Mode labels | **Bot mode is practice.** The browser reports the fights. Bot reports carry no signatures, so a player can report any kill facts and round winners. The chain verifies these parts: the deals and the bot's picks are drawn on chain with `FHE.rand`; the scoring runs on encrypted values; no account has ACL access to the bot's secrets before settlement; `settle` checks the KMS signatures on the outcome. The outcome is computed from the browser-reported inputs, so "verified" means "the KMS-checked result of the encrypted computation on the reported fights", not "the fights happened as reported". UI and README label: "Bot practice · browser-reported fights · on-chain encrypted scoring". **PvP**: both seats sign each report (EIP-712). Two cooperating signers can still sign a false report. |
| What the chain does not check | The contract does not derive deaths, the 3 s self-out window or the round winner. It checks the encoding of each kill word (`docs/WIRE.md`) and scores the `winner` field as reported. A self-out is whatever the reporter marks with bit 14. |
| Combat Build (limit, out of scope) | The contract does not commit to the Combat Build (Upgrade picks, Curse effects) or to the physics. In PvP the two signatures bind the report only. A seat that refuses to sign blocks a result. The honest seat can only `abort` after the report window: no win, no outcome, no gas refund. |
| Hints | Each hint bit is a predicate on the foe's Vulnerability. With 3 candidate cards, one or two hits can identify the card. This is inference by design (the hint mechanic), not a decryption. Claim wording: "ACL-sealed, inferable from hints by design". In bot mode a player can also probe with invented kill facts (practice). |
| Hint handle | The contract writes a hint handle for a seat and a fight only when that seat is human and made at least one credited kill with facts other than 0 in that report (`_scoreKill`). Otherwise `hintOf` returns the zero handle. Hint bit `k` is the index of the kill in the **full** kill list of the report, not in a list of own kills. |
| Public bot style | Public style = Mission style bit XOR a contract-only flip. The flip is set when `privateDraws` bits 18 and 19 are both set (probability 1/4 under the RNG assumption of §3.1). An observation tuple is (Mission deal key, human pick, burn state, public style): 256 × 4 × 2 × 2 = 4,096 tuples. `test/BotStyle.ts` asserts that every tuple leaves at least 2 possible bot Missions and no posterior of 1. The same enumeration gives more detail (computed from `client/blindfight.ts`, not asserted by the test): every tuple leaves 3 Missions (no burn) or 4 (burn); the largest single-card posterior is 60% (no burn) and 50% (burn); the best average guess rises from 31.25% without the style badge to 45.31% with it. Without the flip, 1,408 observations identified the Mission exactly. |
| Curse ban (owner decision D-A1-1) | `lockCurseBan(id, ban)` is accepted only while `reportsDone == 3`, i.e. on the round-4 screen (after report 3, before report 4). It reverts `BadRound` at any other time. Option A (a fixed ban on the round-3 screen) was rejected. The ban (0..2) is public. The Curse coins are contract-only bits of `privateDraws` (bits 12-13). The result slot is a fresh handle made publicly decryptable in the same tx. Bot mode: the human's `lockCurseBan` also resolves the bot's Curse with a sealed ban `randEuint16() % 3`. A seat that skipped the ban gets a sealed ban `randEuint16() % 3` in the report-4 tx (`_autoCurse`). |
| Late Curse policy | The game sends the ban on the round-4 screen and calls `awaitCurse(20000)` (SDK). It shows the roll and starts fight 4 on time. If `curse.ready` does not arrive within 20 s, the SDK emits `curse.late`; the Curse applies from fight 5, never mid-fight. The contract scores no Curse effect. The 20 s wait is a product target. How long the result takes is not measured as a bound; it depends on the ban tx and the public decrypt. |
| Curse confidentiality | A seat's Curse coin is sealed until that seat locks. After the lock, the public ban and the public result slot together identify the coin. A PvP seat can wait for the other seat's resolved Curse before it sends its own ban. It cannot preview or reroll its own coin. |
| Ban sampling | Every 3-way sealed ban is a modulo of a wider draw: bot Vulnerability ban = 12-bit draw at `privateDraws` bit 20 `% 3` (counts 1366/1365/1365 of 4096); forced PvP round-1 bans, bot Curse bans and skipped Curse bans = `randEuint16() % 3` (21846/21845/21845 of 65536). `test/Draws.ts` enumerates both. A human Vulnerability ban is the masked pick `& 3`; the value 3 maps to ban 0 (the human chooses it, so this is not random bias). |
| Kill words | `uint16`: facts bits 0-9, reserved 10-13 (must be 0), self-out bit 14, killer seat bit 15. A credited kill with zero facts is valid and sets `lastKiller`; a self-out scores nothing and does not change `lastKiller` (Final Blow). Full spec: `docs/WIRE.md`. |
| Kill cap | `cards.json` `killFactEncoding` ("Max 4 kill records per round report") drives `CardTable.MAX_KILLS` = 4, the contract bound, the client `MAX_KILLS` and the tests. |
| Report and lock windows (PvP) | `lockPick` reverts `DeadlinePassed` after `openedAt + LOCK_WINDOW` (120 s). `forceLock` is valid only after `openedAt + LOCK_WINDOW` and reverts `DeadlinePassed` after `openedAt + REPORT_WINDOW` (600 s); after the report window only `abort` is valid, so a forced draft cannot revive a stalled match. A report after `openedAt + REPORT_WINDOW` reverts `DeadlinePassed`. `openedAt` resets after every resolved draft and every report. |
| Pads | `_importPads` rejects an empty proof and a zero handle before `fromExternal`; `usedPad` blocks handle replay (`PadReused`). |
| Breakdown | `discloseBreakdown(id)` runs only after `Settled`. Each human seat gets its own score rows. Bot mode: the bot's three cards become publicly decryptable; the bot's score rows are granted to the human seat only (not public). `disclose(id)` (PvP opt-in) requires the breakdown first. |
| Abort | Bot mode: seat A may `abort` an `Active` match at any time (no outcome, no stakes). PvP: anyone, after the join window (`WaitingForB`) or after the report window (`Active`); closed once all 6 reports are in (`BadPhase`), because then anyone can `finalize`. After an abort, `publishPublicDeals` and `settle` revert `BadPhase`: nothing is published. |
| Split final report | `report(6)` + background `prepareScore` (after the Intrigue draft) + short `finalize`. `report` is always its own tx; `draft` does not carry a report. |
| `secretSeed` exposes the Mission reserve cards | Accepted; see §10. The reserve *index* stays contract-only. |
| Deals | Secret pools (Vulnerability, Mission, Intrigue): affine deal from `secretSeed` (§3.2). Public pools (Upgrade, Curse): keccak sort `shuffle(seed, domain, n)` from the public seed (§3.3). |
| Fairness boundary | A creator can abandon a match after seeing the pools and start a new deal ("no-stakes practice: a new match is a new deal"). The affine deal has 64 distinct orders, 32 distinct three-card sets (of 56) and 16 distinct four-card sets (of 70) per catalog (enumeration of `cardAt`). The modulo bans remove the large skew of a 2-bit draw, not all bias. |
| Type widths | Score rows, bonus and totals are `euint16`. The card generator checks the score bound (§8). |
| PvP report authority | `recover(sigA) == seatA`, `recover(sigB) == seatB` (OZ ECDSA, high-s rejected); `killsHash = keccak256(abi.encodePacked(uint16[]))` on chain (elements padded to 32 bytes). |
| Handle determinism | Granted handles are distinct op outputs; a test asserts no granted handle equals a bot or contract-only handle. |
| Outcome visibility | `finalize` makes the outcome handle publicly decryptable. Anyone can decrypt the outcome after `finalize`, before `settle`. `settle` calldata carries the plaintext outcome. "Verified at settlement" is true; "secret until settlement" is not. |

Limits. Gas and HCU per tx for every step are in `docs/PROOF.md` (Sepolia runs) and `docs/gas-hcu-mock.json` (mock). These are observed samples from a few runs, not upper bounds; the HCU depth of a report depends on the kill list. The per-tx HCU limits (20 M global, 5 M depth) are **taken from the Zama docs (devnet values), not read from the Sepolia contracts**. Deployed runtime size: 24,365 bytes (EIP-170 limit 24,576 bytes).

Frozen inputs: `context/concepts/blind-fight-architecture.md` (rev 2 + "all deals pre-generated with FHE"), `context/10-build/research/21-sol-blind-fight-review.md` (Mission Hunt parts ignored), `context/10-build/research/20-official-resources.md` (platform facts).
Toolchain: Hardhat 2.28 + `@fhevm/solidity` 0.14.9 + `@fhevm/hardhat-plugin` 0.13.0-1 (proven in the spike), solc 0.8.27. Base contract `ZamaEthereumConfig`. No proxy, no owner, no admin function. The deployer has no decrypt path.

## 1. What the contract does

The contract keeps the **Secret Build** of each seat encrypted. It evaluates the Secret Build against the public kill facts of each fight and keeps an encrypted score. It computes an encrypted outcome and makes it publicly decryptable at `finalize`; `settle` checks the KMS signatures on the decrypted outcome.

Values the contract makes public by design: the public seed, the burned Mission and Intrigue cards, the bot style (bot mode), each Curse ban and Curse result slot, the outcome (from `finalize`), the bot's cards (after settlement), and in PvP the opt-in disclosure of a seat (§6.8). §5 lists every grant.

Random draws. The setup tx (`createBotMatch`, or `joinPvP` when seat B binds) draws three 32-bit values (§3.1). Later txs draw more values: `forceLock` draws a sealed pick for a missing PvP pick, and `lockCurseBan` (bot Curse) and the report-4 tx (skipped bans) draw sealed Curse bans.

Off chain: the Upgrade drafts (picks and burns), the Curse effects and all physics run in the browser. The contract publishes the seed of the public Upgrade and Curse pools and resolves the Curse roll; it does not record Upgrade picks.

Two modes:
- **Bot mode** (solo, judge path, practice). Seat A is the human burner key. Seat B is the bot. The contract draws every bot secret. No account (player, server, deployer) has ACL access to a bot secret before settlement; hints let a player infer the bot's Vulnerability by design (§0). The browser reports the fights, so the result is a practice result.
- **PvP mode.** Seats A and B are two human burner keys. Each seat locks its own picks. Both seats sign each fight report (EIP-712). Deadlines and an abort path close a stalled match.

## 2. Match schedule (fixed per contract version)

| Round | Draft | Where the draft runs | On-chain tx for the draft |
|---|---|---|---|
| 1 | Vulnerability (pool 3: ban 1, random of 2) | contract, encrypted | `draft` (bot) or `lockPick` (PvP), round 1 |
| 2 | Mission (pool 4: pick, burn → hidden reserve replacement) | contract, encrypted | `draft` / `lockPick`, round 2 |
| 3 | Upgrade (pool 4: pick, burn → nobody) | browser, public pool | none |
| 4 | Curse (pool 3: ban 1, random of 2) | contract: public ban, contract-only coin, public result | `lockCurseBan` after report 3 (else a sealed ban in the report-4 tx) |
| 5 | Upgrade (pool 4) | browser, public pool | none |
| 6 | Intrigue (pool 4: pick, burn → nobody) | contract, encrypted | `draft` / `lockPick`, round 6, then `prepareScore` |
| end | — | contract | `report(6)`, `finalize` (encrypted scoring + public outcome handle), `publishPublicDeals` (if not done), `settle`, `discloseBreakdown` |

Every fight `r` ends with its own `report(r)` tx. Catalog sizes, pool sizes and point values come from the card table (§4).

## 3. Randomness and deals

### 3.1 Setup draws
At match start the contract makes three random draws:

| Handle | Draw | Content (bit fields) | ACL |
|---|---|---|---|
| `publicSeed` | `FHE.randEuint32()` | Seed of the public keccak shuffle (Upgrade and Curse pools, §3.3). No Curse coins, no bot style. | `allowThis` + `makePubliclyDecryptable` |
| `secretSeed` | `FHE.randEuint32()` | Deal keys: Vulnerability bits 0-7, Mission bits 8-15, Intrigue bits 16-23 (each r 3 bits, s 2 bits, x 3 bits) | `allowThis` + `allow(each human seat)` |
| `privateDraws` | `FHE.randEuint32()` | bits 0-1 Vulnerability coins A, B; 2-5 Mission replacement index A, B (2 bits each); 8-9 bot Mission pick; 10-11 bot Intrigue pick; 12-13 Curse coins A, B; 16-17 Jackpot coins A, B; 18-19 style flip (flip when both set); 20-31 bot Vulnerability ban (`% 3`) | `allowThis` only (contract only) |

Assumption: `FHE.randEuint32()` returns uniform 32-bit values, independent across calls. Under this assumption every bit field is a fair, independent draw. We do not test the Zama RNG. The only `%` on a ciphertext is the 3-way ban sampler (§0 Ban sampling); its bias is enumerated in `test/Draws.ts`. The bot picks are fixed at setup, before any human pick exists, so the bot cannot react to a human pick.

### 3.2 Affine secret deal (distinct cards, no modulo bias)
Each secret catalog has `C = 8` cards (Vulnerability, Mission, Intrigue). A deal key is three fields `r ∈ [0,8)`, `s ∈ [0,4)`, `x ∈ [0,8)` from `secretSeed`. Card at position `i` is

`card(i) = ((r + (2s+1)·i) mod 8) XOR x`

The step `2s+1` is odd, so `i ↦ r + (2s+1)·i mod 8` is a permutation of `[0, 8)`; `XOR x` is also a permutation. So positions `0..7` give 8 distinct cards. For each fixed position `i`, `card(i)` is uniform over the catalog (`test/BlindFight.ts` counts 32 of 256 keys per card). Not every subset is equally likely: there are 256 keys, which give 64 distinct orders, 32 distinct three-card sets and 16 distinct four-card sets. Positions:
- Vulnerability pool = positions 0..2.
- Mission pool = positions 0..3; Mission reserve = positions 4..7 (disjoint from the pool, so a replacement is never the burned card).
- Intrigue pool = positions 0..3.

`mod 8` is `FHE.and(v, 7)` on ciphertext. The Solidity function is the internal `_cardAt` (with `_dealKey`); the TypeScript mirror is `cardAt` / `dealKey` / `secretPools` in `client/blindfight.ts`. `test/BlindFight.ts` checks the TypeScript deal properties and checks full matches against the plaintext score model, which covers the agreement indirectly.

### 3.3 Public deals
Upgrade and Curse pools use a keccak sort, not the affine deal: `shuffle(seed, domain, n)` sorts catalog ids by `keccak256(abi.encodePacked(uint32 seed, uint8 domain, uint8 id))`. Domain 1 = Upgrade (16 cards; round 3 = order[0..3], round 5 = order[4..7]); domain 2 = Curse (8 cards; pool = order[0..2]). The TypeScript mirror is `shuffle` / `publicDeals` in `client/blindfight.ts`; `test/BlindFight.ts` compares it with the contract's public `shuffle`.

The client public-decrypts `publicSeed` in the background right after setup. Anyone can then call `publishPublicDeals(matchId, seed, proof)`: the contract runs `FHE.checkSignatures([stored publicSeed handle], abi.encode(seed), proof)` and stores the clear seed once. Views `upgradePool(matchId, round)` and `cursePool(matchId)` then give the canonical public pools; a seat's Curse result is `cursePool[slot]` with `slot` from `getSeat(id, seat).curseSlot` (public decrypt). `settle` requires the public deals to be published, so every settled match has its public seed verified on chain.

### 3.4 Secret pools
Each human seat user-decrypts `secretSeed` once and derives the three secret pools locally (`secretPools`). Both seats see the same pools, so a human seat gets the seed, not the reserve draws. The reserve *index* and the coins live in `privateDraws` (contract only).

## 4. Card table (data, not code)

`contracts/cards/cards.json` (version `cards-v2.1`, marked provisional in the file) is the single input. `npm run gen:cards` writes `contracts/contracts/CardTable.sol` (a library of constants) and `client/cards.gen.ts`.

Packed `uint32` card words:

| Category | Word |
|---|---|
| Vulnerability | kill-fact mask (bits 0-9). A kill matches if any fact bit of the kill is set in the mask. |
| Mission | kill-fact mask (bits 0-9) \| bot style bit << 16 (styles: aggressive, careful) |
| Intrigue | rule kind (1..9) |

Point values are not per card; they are constants in `CardTable` from `cards.json` `scoring`: `ROUND_WIN` 4, `VULN_HIT` 2, `BOUNTY_BONUS` 1, `MISSION_KILL` 2, `MISSION_CAP` 3, `MISSION_CAP_SABOTAGED` 1, `ALL_IN_FAIL` 2, `COMEBACK` 4, `FINAL_BLOW` 3, `CLEAN_SHEET` 5 (at most `CLEAN_SHEET_MAX_HITS` 1 hit), `JACKPOT` 4, `SAFETY_NET` 3, `ALL_IN_ROUND6_ONLY` true.

Intrigue kinds (contract constants `K_*`, client `KIND`): 1 COMEBACK, 2 INSURANCE, 3 ALL_IN, 4 SABOTAGE, 5 FINAL_BLOW, 6 BOUNTY, 7 CLEAN_SHEET, 8 JACKPOT, 9 SAFETY_NET. In `cards-v2.1` the 8 Intrigue cards map to kinds 1..8; no card has kind 9, so the Safety Net branch is unreachable with this table. §6.5 gives the rules.

Kill facts: 10 bits (`FACT_MASK` = 0x03ff). Vulnerability masks are read against the **victim's** card; Mission masks against the **killer's** card. A card that needs a conjunction (for example "airborne AND close range") must use a composite fact bit that the game sets. Secret catalogs must have 8 cards (the affine deal and `_lookup8` assume 8).

## 5. Encrypted state per match and its ACL

| Value | Type | Written in | ACL | Who can decrypt, and when |
|---|---|---|---|---|
| `publicSeed` | euint32 | setup | this + public | anyone, from setup |
| `secretSeed` | euint32 | setup | this + human seats | each human seat; never public |
| `privateDraws` | euint32 | setup | this | nobody |
| `pad[seat][d]` (d = Vulnerability, Mission, Intrigue) | euint8 | setup / join (`fromExternal`) | this + owner | owner only (reload recovery) |
| `vulnCard`, `missionCard`, `intrigueCard` | euint8 | draft tx of the round | this + owner (human seats only) | owner user-decrypts own card from the draft. Bot cards: nobody until `discloseBreakdown` (after `Settled`), then public. PvP cards: public after the seat's opt-in `disclose` |
| `vulnProps`, `missionProps`, `intrigueProps` | euint32 | draft tx | this | nobody |
| `burnedMission`, `burnedIntrigue` | euint8 (card ID or 255 = no burn) | draft tx | this + public | anyone, at once (public burn rule) |
| `botStyle` | euint8 | draft round 2 (bot mode) | this + public | anyone; Mission style XOR a 1/4 flip (§0) |
| `curseSlot[seat]` | euint8 | `lockCurseBan` or report 4 | this + public | anyone, from the lock |
| `hitsOn[seat]` | euint8 | each report with a credited foe kill with facts ≠ 0 | this | nobody; public after that seat's PvP `disclose` |
| `missionKills[seat]`, `missionKillsBeforeR6[seat]` | euint8 | reports from fight 2 | this | nobody; `missionKills` public after that seat's PvP `disclose` |
| `hint[round][seat]` | euint8 (bit k = kill k of the report, a kill of this seat, hit the foe's Vulnerability) | a report in which this human seat made ≥ 1 credited kill with facts ≠ 0 | this + that seat | that seat only. Otherwise no handle exists (zero handle) |
| prepared rule inputs (`insurance`, `allIn`, `sabotage`, `perHit`, `comebackAmt`, `finalBlowAmt`, `cleanSheetAmt`, `safetyNetAmt`, `jackpotAmt`) | ebool / euint16 | `prepareScore` | this | nobody |
| `outcome` | euint8 (0 draw, 1 A, 2 B) | `finalize` | this + public | anyone, from `finalize` (before `settle`); checked on chain by `settle` |
| score rows (`paidHitsOn`, `vulnPts`, `missionPts`, `bonus`, `total`) | euint8 / euint16 | `finalize` | this; owner after `discloseBreakdown` | each human seat its own rows, after `Settled`. Bot mode: the bot's rows to the human seat only |

Disclosure notes:
- A public burn discloses a collision: both seats picked the same card.
- PvP score rows can imply the opponent's cards. Example: `vulnPts` counts the paid hits on the opponent's Vulnerability, and with the public kill facts this narrows the opponent's Vulnerability; `missionPts` shows the Sabotage cap.
- PvP `disclose` makes the caller's stored cards and the raw counters `hitsOn` and `missionKills` public.

Rules applied everywhere: every grant to a user or to the public is on a handle created for that purpose; no input or intermediate handle gets a user grant; no ciphertext value drives a Solidity branch, loop bound, revert, event field or storage layout; every encrypted function parameter comes through `FHE.fromExternal` (no raw `euint` parameters, so no `isSenderAllowed` oracle).

## 6. Transactions

Measured gas and HCU per tx are in `docs/PROOF.md` and `docs/gas-hcu-mock.json`. This section gives no estimates.

### 6.1 `createBotMatch(externalEuint8[3] pads, bytes proof)` — setup, bot mode
1. `fromExternal` ×3 pads (proof bound to `msg.sender` + contract) → `allowThis` + `allow(sender)`.
2. Three `randEuint32` (§3.1), ACL as in §5, `makePubliclyDecryptable(publicSeed)`. Counters `hitsOn` and `missionKills` start as encrypted zeros.
3. Emit `MatchCreated(id, mode, seatA, seatB = address(0))`.

### 6.2 `createPvP(address seatB, pads, proof)` / `joinPvP(id, pads, proof)` — setup, PvP
`createPvP` stores seat A pads; phase `WaitingForB`. `joinPvP` (only by `seatB`, within `JOIN_WINDOW` = 600 s) stores seat B pads, then runs step 2 of 6.1 (seats are bound before any random draw). Phase `Active`.

### 6.3 Secret draft: `draft(id, round, uint8 masked)` (bot mode) / `lockPick(id, round, uint8 masked)` (PvP)
Pick encoding (pad trick, no encryption at pick time): at load the client draws a uniform pad `p ∈ [0,256)` per secret draft and imports it in the setup tx. At pick time it sends the public byte `masked = (slot − p) mod 256`. The contract computes `slot = (pad + masked) & 3`. `masked` is uniform and independent of `slot`, so calldata leaks nothing. Each pad is used for one draft.

Bot mode: `draft` resolves the human pick against the bot pick from `privateDraws`. PvP: each seat calls `lockPick`; the second lock resolves the draft in the same tx. A draft for round `r` requires `reportsDone == r − 1`.

Resolution by category (both seats; the same ops run whatever the values):
- **Vulnerability (round 1).** `ban = select(slot == 3, 0, slot)`. Coin `c` from `privateDraws`. `k = ban + 1 + c`; `slot = select(k ≥ 3, k − 3, k)`: one of the two cards not banned, chosen by the coin. `card = _cardAt(key, slot)`. Bot ban = 12-bit draw `% 3` (§0). Both seats may get the same card; no burn.
- **Mission (round 2).** `same = eq(slotA, slotB)`. For each seat `idx = select(same, 4 + rep, slot)` where `rep ∈ [0,4)` is the seat's replacement index from `privateDraws`; `card = _cardAt(key, idx)`. `burned = select(same, _cardAt(key, slotA), 255)` → `makePubliclyDecryptable`. Bot pick = 2 bits from `privateDraws`. Bot mode: `botStyle` = Mission style bit XOR flip (fresh handle, public; §0).
- **Intrigue (round 6).** `same = eq(slotA, slotB)`; `card = select(same, 255, _cardAt(key, slot))`; `props = select(same, 0, _lookup8(raw card))`; `burned` as for Mission.
- Card words: `_lookup8(card)` is a 3-level `select` tree over the 8 packed constants. `255` never goes through a shift or truncation.
- Grants: `allowThis` on card and props; `allow(owner)` on the card of a human seat.

Timeouts (PvP): `lockPick` is valid until `openedAt + LOCK_WINDOW` (120 s). Between `openedAt + LOCK_WINDOW` and `openedAt + REPORT_WINDOW` (600 s), anyone can call `forceLock(id, round)`: a missing pick becomes a sealed draw at that moment (`randEuint16() % 3` for round 1, `randEuint8(4)` otherwise; the late seat cannot choose it). After the report window `forceLock` reverts `DeadlinePassed`. Bot mode has no deadlines. The SDK of the waiting seat sends `forceLock` itself once chain time passes the lock window.

### 6.4 Fight report: `report(id, round, winner, uint16[] kills, bytes sigA, bytes sigB)`
`winner`: 0 A, 1 B, 2 draw. Kill words as in `docs/WIRE.md`. Checks: phase `Active`; `round == reportsDone + 1`; the round's secret draft (if any) is resolved; `winner ≤ 2`; `kills.length ≤ MAX_KILLS` (4); reserved bits zero; a self-out has facts 0. Authority: bot mode → `msg.sender == seatA`, no signatures; PvP → both seats sign the EIP-712 digest `FightReport(uint256 matchId,uint8 round,uint8 winner,bytes32 killsHash)` (domain: name "BlindFight", version "1", chainId, this contract); the caller can be anyone; a report after `openedAt + REPORT_WINDOW` reverts `DeadlinePassed`. A report is consumed once (`reportsDone` increments; a duplicate reverts `BadRound`). The report-4 tx also resolves a skipped Curse ban (§0). The report-6 tx stores `round6Winner` and snapshots `missionKillsBeforeR6`.

Per kill word `w` at index `k` (public branches):
- Self-out (bit 14): skipped. No counter, no hint bit, `lastKiller` unchanged.
- Credited kill: `lastKiller = killer`. If facts = 0, nothing else.
- Credited kill with facts ≠ 0: `hitV = ne(and(vulnProps[victim], facts), 0)`; `hitsOn[victim] += hitV`. If the killer is human: `hint[killer] |= hitV << k`. From fight 2: `missionKills[killer] += ne(and(missionProps[killer], facts), 0)`.

Public: `wins[winner]++` when `winner < 2`. A human seat gets a fresh hint handle only for a report in which it made a credited kill with facts ≠ 0 (§0 Hint handle). Victim hints ("your Vulnerability was hit") and Mission progress hints are derived by the owner's client from its own card and the public facts (`localHints`), so no extra handle is needed.

### 6.5 Scoring: `prepareScore(id)` + `finalize(id)`
`prepareScore` runs after the round-6 draft. It decodes the Intrigue kind of each seat into the prepared rule inputs (§5). Jackpot: the kind is JACKPOT and the seat's Jackpot coin from `privateDraws` is 1.

`finalize` runs after report 6 and `prepareScore`. For seat `s` with opponent `o` (all encrypted except where marked public):
- Insurance: `paidHitsOn_s = hitsOn_s − 1` if `s` holds INSURANCE and `hitsOn_s > 0`, else `hitsOn_s` (the first hit on `s`'s Vulnerability pays nothing).
- All In succeeds for `s` if `s` holds ALL_IN and `s` made a Mission kill in fight 6 (`missionKills > missionKillsBeforeR6`, because `ALL_IN_ROUND6_ONLY` is true).
- `vulnPts_s = paidHitsOn_o × perHit_s`, where `perHit_s = VULN_HIT + BOUNTY_BONUS` if `s` holds BOUNTY, else `VULN_HIT`.
- `missionPts_s = min(missionKills_s, cap) × perKill`, where `cap = MISSION_CAP_SABOTAGED` if `o` holds SABOTAGE, else `MISSION_CAP`; `perKill = 2 × MISSION_KILL` if All In succeeded for `s`, else `MISSION_KILL`.
- `bonus_s` = Jackpot amount + `CLEAN_SHEET` if `s` holds CLEAN_SHEET and `hitsOn_s ≤ CLEAN_SHEET_MAX_HITS` + `SAFETY_NET` if `s` holds SAFETY_NET and `missionKills_s == 0` + `ALL_IN_FAIL` if `o` holds ALL_IN and it failed + `COMEBACK` if `s` holds COMEBACK and `wins_s < wins_o` (public branch) + `FINAL_BLOW` if `s` holds FINAL_BLOW and `lastKiller == s` (public branch).
- `total_s = vulnPts_s + missionPts_s + bonus_s + ROUND_WIN × wins_s`.
- `outcome = select(total_A > total_B, 1, select(total_B > total_A, 2, tie))`. `tie` is public: the seat with more round wins, else the winner of fight 6, else 0 (draw).
- `outcome`: `allowThis` + `makePubliclyDecryptable`. Phase → `Finalized`.

The plaintext mirror is `scoreModel` in `client/blindfight.ts`; `test/BlindFight.ts` checks the contract against it over random matches and over every Intrigue rule.

### 6.6 Settlement: `settle(id, uint8 outcome, bytes proof)`
Anyone may call. Requires phase `Finalized`, the public deals published, and `outcome ≤ 2`. `FHE.checkSignatures([stored outcome handle], abi.encode(outcome), proof)` calls the external KMS verifier contract of the FHEVM config and reverts if the signatures do not verify. Then the contract stores the outcome, sets phase `Settled` and emits `MatchSettled(id, outcome, winnerAddress)`. A second call reverts `BadPhase`. Handles come only from storage; a proof for another match's handle fails the KMS check because the handle differs. The outcome is already public before this call (§0 Outcome visibility); `settle` adds the on-chain check.

### 6.7 `publishPublicDeals(id, uint32 seed, bytes proof)`
Once per match, in phase `Active`, `Finalized` or `Settled` (reverts `BadPhase` in `WaitingForB` and `Aborted`). `checkSignatures([publicSeed], abi.encode(seed), proof)`. A second call reverts `AlreadyDone`.

### 6.8 `disclose(id)` (PvP, opt-in)
After `Settled` and after `discloseBreakdown`, a human seat can make its own stored cards (`vulnCard`, `missionCard`, `intrigueCard`) and its raw counters (`hitsOn`, `missionKills`) publicly decryptable. Once per seat.

## 7. Guards

- Phase machine per match: `None → (WaitingForB) → Active → Finalized → Settled`, or `→ Aborted` (PvP timeouts; bot mode: seat A while `Active`). Every state-changing function checks the phase.
- Round order: a draft for round `r` requires `reportsDone == r − 1`; a report for round `r` requires `reportsDone == r − 1` and the secret draft of round `r` (if any) resolved. No round is scored twice; no out-of-order report.
- Seat binding: `draft` only by seat A; `lockPick` and `lockCurseBan` only by a seat address; pads bound by the input proof to that address.
- `settle` and `publishPublicDeals` once each; `abort` and `settle` are exclusive by phase.
- Kill list bounded (≤ `MAX_KILLS` = 4), reserved kill bits 10-13 zero, winner ≤ 2.

## 8. Limits and budgets

Engineering targets per tx (from the Sol design review, P1-7): ≤ 10 M global HCU, ≤ 2.5 M HCU depth, ≤ 6 M gas. These are our targets, not limits the chain enforces. The documented limits are 20 M / 5 M HCU (Zama docs, devnet); the Sepolia values were not read on chain. Observed values per step are in `docs/PROOF.md`; they are samples from a few runs, not bounds. Sepolia block gas limit is ~200 M (read from a block, 2026-12-11).

Gas limit of a client write: the estimate × 1.25 + 50,000, capped at 10,000,000 (`client/gas.ts`). Reason: before this rule, two report txs of the browser run reverted out of gas with limit = used = 641,162.

Score bound: `euint16`. `scripts/gen-cards.ts` computes an upper bound of any total from `cards.json` and fails if it is ≥ 2^15. With `cards-v2.1`: 4 × 6 (round wins) + 24 kills × (2 + 1) + 3 × 2 × 2 (Mission) + 4 + 3 + 5 + 4 + 3 + 2 (bonuses) = 129.

## 9. Latency (what the player waits for)

The "visible wait" column is a design target, not a measurement. Measured times of the harness runs are in `docs/PROOF.md`.

| Tx | When it is sent | What needs it | Target visible wait |
|---|---|---|---|
| setup | page load / "Play" | round 1 draft (pads), pools (user decrypt of `secretSeed`) | covered by the how-to-play card |
| `publishPublicDeals` | in the background after setup | `settle` (the Upgrade pools come from the public decrypt itself) | none |
| `draft` / `lockPick` 1, 2, 6 | the pick click | own card banner; `burned` public decrypt | none |
| `report` 1-6 | end of each fight | hints on a later screen | none |
| `lockCurseBan` | round-4 screen, after report 3 | Curse roll; `awaitCurse` waits up to 20 s, else the Curse applies from fight 5 | ≤ 20 s (target) |
| `finalize` + `settle` | end of fight 6 | the outcome ("pending verification" until `settled`) | under the ledger animation (target) |

## 10. Leak analysis (what an observer learns)

- Calldata: masked bytes (uniform), public kill facts, round winners, signatures, Curse bans, the clear public seed (`publishPublicDeals`) and the plaintext outcome (`settle`).
- Trace: the op sequence, ACL calls, storage writes and events depend only on public data: the round, the mode, the public kill list, which PvP seats locked, and which Curse bans were sent. Collision vs no collision runs the same ops.
- Intended disclosures: the public burn (burned card or "no burn"; a burn shows a collision), the public bot style (§0), each Curse ban and result, each killer's own hint bits, each seat's own cards, the Mission reserve cards of the deal (in `secretSeed`), the outcome (public from `finalize`), the bot's cards after settlement, PvP opt-in disclosures (§6.8).
- Accepted inference by design: a player whose Mission pick burns learns that the opponent picked the same card; a hint tells the killer that the facts of that kill intersect the opponent's Vulnerability mask, and with 3 candidates the hints can identify the card before the match ends; PvP score rows after settlement can imply the opponent's cards (§5).
- Not protected: an operator of the Zama network or a compromised KMS; a browser in bot mode can submit any kill facts and round winners (practice label); two cooperating PvP signers can sign any report; a PvP seat can block a result by not signing (no stakes; `abort` after the window, no gas refund).

## 11. Open issues for the orchestrator / owner

1. **[Resolved] Curse roll preview.** The original design put the Curse coins in the public seed, so a player could read the roll before the ban. As built, the coins are contract-only (`privateDraws` bits 12-13), the ban is accepted only on the round-4 screen (`reportsDone == 3`, owner decision D-A1-1), and the result is published by the ban tx (§0).
2. **[P2] Bot Upgrade choices are local and deterministic from public data**, so a human can predict them and avoid an Upgrade burn. Bot practice only. (The bot's Curse ban is a sealed on-chain draw.)
3. **[P2] Affine deals are uniform per position but not uniform over subsets** (§3.2: 64 orders, 32 three-card sets, 16 four-card sets).
4. **[Limit] No Combat Build commitment or forfeit** (§0). Out of scope for this version.

## 12. Client SDK (as built; code in `client/`)

- Burner session key in `localStorage` (a low-value testnet session key, plaintext; not a wallet).
- Tab ownership: one tab owns the burner session through the Web Locks API (`acquireSessionLock` in `client/chain.ts`). The owner tab sends txs, runs the decrypt loops and writes the saved state. A second tab gets the event `session.locked` and is read-only. Without the Web Locks API the lock is assumed.
- Funding: setup waits for a **usable** balance = max fee per gas × match gas (default 45 M) × 2, not `balance > 0`. Below it the SDK calls the `funder` callback with the shortfall. `sponsor/` is a small HTTP service for that callback (`POST /fund {address, invite}`, `GET /health`; separate low-balance key, server-computed target, address and invite quotas, IP rate limit, global cap; `sponsor/DEPLOY.md`). It is **not deployed**. `web/` uses it through `VITE_SPONSOR_URL` and `?invite=`; without it the page shows the burner address to fund by hand. `scripts/funder.ts` is the operator top-up used by the headless browser run.
- Pre-encryption at load: the three pads in one input proof; then every pick is a plain byte. A hung encryption times out and is dropped, so a retry encrypts again.
- Writes: one serial lane per burner. Every write has a postcondition on contract state (for example `reportsDone >= r`). Before a send and after a lost or failed receipt, the SDK reads the state; a step already on chain (sent earlier, or done by the other seat) counts as done. Two seats that send the same shared step at the same time can both send; the second tx reverts and the SDK then counts the step as done from state.
- Gas: every write estimates gas and adds headroom (§8). A gas-exhausted receipt (gasUsed == gas limit) triggers a resend with 1.5× and then 2× the limit (`MAX_GAS_BUMPS` = 2), event `tx.gasBump`; a third gas-exhausted receipt fails the job.
- Nonces: the nonce of each write is persisted. On reload a pending tx that is not mined is replaced with the same nonce. A nonce that the account already used is never sent again; the SDK waits for the reads to catch up.
- Reads: views are pinned at a block ≥ the last receipt block this client saw (`readAt`).
- Retry: each job has one absolute deadline (decrypt jobs 90 s); each attempt is cut at the time left; delays get ±25% jitter. An ACL-denial error counts as coprocessor lag for 45 s and is final after that. Tx jobs get 3 attempts.
- Round-4 Curse: `lockCurseBan(ban)` after `submitReport(3)`; `awaitCurse(timeoutMs = 20000)` resolves `"ready"` (event `curse.ready`) or `"late"` (event `curse.late`, `appliesFromFight: 5`).
- Settlement: `settle` waits on chain state (`dealsPublished`, done by any account), bounded by `settleWaitMs` (default 300 s); after that the SDK emits `settle.pending` and the game can call `retrySettlement()`. `discloseBreakdown` runs only after `Settled`.
- Results: `outcome.ready` carries `verified: false` (show "pending verification"). `settled` carries `verified: true` and is emitted only after a read shows phase `Settled`.
- Hints: a zero hint handle when this seat made credited kills with facts ≠ 0 is reported as `hint.unavailable`, never as a negative hint.
- Persistence: match id, pads, sent hashes, nonces, gas bumps, picks, reports and the Curse ban are persisted per contract and burner. `resume()` rebuilds from contract views and re-queues steps that are not on chain, in this order: reports 1-3, the saved ban, reports 4-6. Limits: blocked or private storage cannot resume; `resume()` stops while a PvP match is still `WaitingForB`. `abort()` closes a stuck match.
- Events and commands: `client/sdk.ts` (header and method docs), `client/events.ts`, `docs/SDK.md`. Tests: `test/ClientSdk.ts` (fake chain: retries, lost receipts, funding, resume, gas bumps, nonces, settle wait, Curse timing, tab lock), `test/ClientOnMock.ts` (SDK against the real contract on the FHEVM mock: bot match, two-client PvP match, forced PvP draft).
