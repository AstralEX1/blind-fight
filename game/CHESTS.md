# Battle chests

### A first match

Finish all six rounds. From the result screen, open the first legendary chest and choose **Equip all**. The outfit and skin appear in the next match. **Collection → Chests** includes unopened rewards from earlier matches.

Initial clothing is a cap and a scarf. Body colors and the original weapon appearance stay free. The collection adds 110 items of clothing in six slots and 12 weapon skins. A skin follows the player's weapon changes. A locked tile previews an item. Randomize only uses owned clothing. The season overlay stays separate. Equipping a cosmetic has no scoring or combat effect.

### Rules

The client awards chests when the completed six-round match enters settlement, not after the first fight or on confirmation of the on-chain result. Each player earns one chest for finishing and one per round won, capped at five. A private D5 bot deal reserves one of those slots for a verified weakness hit. The client keeps the hint until the match ends. A late valid hint can still fill the reserved slot. Warm-up, replay, automated play and incomplete matches give nothing.

The result button counts only the chests awarded to that match, even if a different tab earns one or an earlier private hint arrives. **Open all** on the result screen uses that same selection. The collection keeps the full inventory.

Every chest contains one clothing item and at most one additional weapon skin. The first chest is legendary and always includes a skin. A private D5 draw fixes the skin and its rarity.

| Chest | Reference weight | Standard drop | Clothes | Extra weapon skin | Duplicate shards | Unlock cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Common | 31.44% | 9.88% | 1 | 25% | 5 | 50 |
| Rare | 45.71% | 49.64% | 1 | 50% | 10 | 120 |
| Epic | 18.53% | 32.03% | 1 | 75% | 25 | 300 |
| Legendary | 4.32% | 8.45% | 1 | 100% | 75 | 900 |

Only the reference column comes from the one-star start in [Supercell's Standard Lucky Chest table](https://support.supercell.com/supercell-store/en/articles/info-cr-store.html). BLIND FIGHT maps the four outcomes to its own tiers. For the hackathon it keeps the higher of two independent rolls. The chance of a specific tier is the square of the cumulative weight through that tier minus the square through the previous tier.

The clothing item and any bonus skin match the chest tier. Standard chests average 1.598 items before duplicate refunds.

No identical item twice in one chest. For the first 18 openings the game prioritizes unowned items within the rolled category, rarity and eligible slots. A depleted pool or fixed private draw can still duplicate. The refund depends on the **item** rarity. Spend shards on a specific locked item in Customize. Shards are local cosmetics only and have no link to credits, bets, cash or a wallet.

### What Zama contributes

D5 already generates an encrypted 32-bit value in BlindFight._deal with FHE.randEuint32. In a bot match the contract and the human seat have access. The owner already decrypts it through the SDK to see their private options. D5 uses only bits 0–23 for card deals. The SDK takes disjoint bits from that same owner-only result for a pair of cosmetic choices.

* Bit 28 selects Solstice or Aurora with equal probability. It fixes the legendary weapon skin for the first chest awarded at the end of the match.
* Bits 29–31 select one of eight bonus skins, each with 12.5% probability. A positive private hint from D5's homomorphic comparison with the opponent's hidden weakness unlocks the bonus chest once per match. It contains the fixed skin and the standard clothes for its tier. Three choices are rare, three epic, two legendary. A missing hint or miss never awards it. A late decrypt can finish after Play Again in the same tab.

The two selections add no contract call, public decryption, gas fee or wallet prompt. The existing D5 contract is unchanged. This is an owner-side mapping of FHE randomness and a private score condition. The owner could inspect the selected skin after the deal, before opening. There is no contract-enforced inventory or delayed reveal. The cosmetic record stores the chosen skin ID and source, never the raw deal, cards or hint bits. The worn appearance is visible to the rival. Local practice and room PvP use local randomness. Shared PvP deals do not produce private rewards.

The browser keeps unopened chests, unlocks and shards under `bf.wardrobe.v1`. Clearing site storage resets them. The UI warns if only in-memory storage is available. On supported origins Web Locks serialize changes across tabs. Opening removes the requested IDs and writes items and refunds together. The local wardrobe is editable by its owner and is unsuitable for transferable rewards.

### Local checks

Run from the repository root with project dependencies installed. The FHE integration tests require compiled Hardhat artifacts. They use the local mock network.

```sh
(cd game && ./node_modules/.bin/tsc --noEmit)
(cd game && node --import tsx --test scripts/loot-test.ts)
(cd game && node --import tsx scripts/loot-balance.ts)
(cd game && node --import tsx scripts/finishes-test.ts)
(cd game && node --import tsx scripts/loot-browser.ts)
(cd server && node --import tsx --test test/rematch-look.ts)
(cd contracts && ./node_modules/.bin/hardhat test --network hardhat --no-compile test/ChestDraw.ts test/ChestBridge.ts)
```

The browser journey uses regular practice controls and controlled knockout fixtures without external requests. After a full match it adds local UI fixtures for the private labels and shard purchase. ChestBridge exercises the SDK, game ledger and mock contract independently. Browser images go under game/test-artifacts/loot.
