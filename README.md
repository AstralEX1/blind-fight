# Blind Fight

**You can win more rounds and still lose the match.** In this six-round arena duel, secret cards change what a knockout is worth. Zama FHE lets the contract score those cards on Sepolia without showing them to your rival.

**[Play Blind Fight](https://blindfight.xyz/play/)** · [Trailer · 0:56](https://blindfight.xyz/landing/trailer.mp4) · [Verify a result](https://blindfight.xyz/docs/receipts) · [Scanner: earlier matches](https://blindfight.xyz/play/?scanner) · [Smart contracts](contracts/README.md) · [Guide](https://blindfight.xyz/docs) · [@AstralEX163 on X](https://x.com/AstralEX163)

[![Watch the 56-second Blind Fight trailer](.github/assets/trailer.png)](https://blindfight.xyz/landing/trailer.mp4)

Try **Practice** without a transaction. **Play vs Friends** is unranked. During Season 1, **Play** starts a rated bot match on Sepolia. Each rated match uses one of your ten starts, even if you leave early.

**Lead the underdog.** Score as many points as you can for a faction you think will finish with the fewest points.

## Strategy

### Why switch sides?

In Secret League you pick Ember, Tide or Volt in secret each day. You can switch tomorrow, but yesterday’s points stay put. Even a loss can add points.

Watch what happens when players chase last place. Volt starts with just 120 points. You switch to Volt for the biggest prize. So do other players. By the next reveal, Volt leads and **Tide** has the fewest points.

[![Sample week showing the lowest total changing from Volt to Tide to Ember.](.github/assets/league.gif)](https://blindfight.xyz/docs/league)

*In the [sample week](https://blindfight.xyz/docs/league), Ember finishes with 770 points and earns the 600-Gem prize. Tide has 990 points for 300 Gems. Volt has 1,220 points for 100 Gems.*

### How to win a share of 1,250 Gems

Every point helps you climb your faction’s leaderboard. It also brings your faction closer to losing the biggest prize. Add up seven days of points, skip factions with zero and rank the rest from lowest to highest. The number of players never decides the prize.

[![Secret League jackpot: 1,250 Gems. Faction leaders share 1,000 and the overall leader earns 250.](.github/assets/jackpot.jpg)](https://blindfight.xyz/season-1)

| Season 1 prize | Who earns it |
| --- | --- |
| 600 / 300 / 100 Gems | The top eligible scorer in the faction with the lowest positive total earns 600. The next two faction leaders earn 300 and 100 in that order. |
| 250 extra Gems | The highest individual score across all factions. The same player can win both prizes. |

You compete where you personally scored most. Tied leaders split the prize. Factions tied on points pool their prizes and divide them equally. For example, two factions tied for the lowest positive total get 450 Gems each. Splits round down.

### SecretLeague on Sepolia

[Contract on Blockscout](https://eth-sepolia.blockscout.com/address/0xD2cFBFE24eE441175DC212c0325e77B250C231C9) · [Solidity](contracts/contracts/SecretLeague.sol) · [League rules](contracts/docs/LEAGUE.md) · [Tests](contracts/test/SecretLeague.ts)

Zama’s fully homomorphic encryption (FHE) lets the contract add points without revealing your faction. You can study yesterday’s totals, but you can’t copy today’s leader just before the deadline.

![An encrypted daily pick and a fresh match ID let SecretLeague credit the player’s encrypted score. After the day closes, it publishes faction totals and pick counts.](.github/assets/league-flow.png)

`startRated` registers a fresh bot match before the first report. At settlement, `BlindFightV6` grants the league access to your encrypted score for one transaction. `credit` adds your points to the chosen faction and zero to the others.

After the day ends and a 30-minute grace period passes, `publishDay` verifies a proof of the totals and pick counts. At season close, `publishPlayers` reveals each player’s totals by faction. These can give away some picks. The [game server](server/src/gems.ts) calculates prizes.

## Tactics

### One knockout can be worth a whole round

Win two fights to take a round worth four points. Now watch a rival who keeps avoiding the high platforms. They might be hiding **Clipped Wings**.

[![Skeet rewards a midair knockout. Clipped Wings rewards the opponent for the same knockout. All In puts your mission points at risk in round six.](.github/assets/cards.png)](https://blindfight.xyz/docs/cards)

Pick your mission and weakness before round one. From round two, **Skeet** earns 2 mission points for a midair knockout. If your rival has **Clipped Wings**, you earn another 2. That’s **4 points from one knockout**, before twists. Your weakness changes in round four and your mission in round five.

You [choose a secret Twist](game/src/sim/match.ts#L16-L26) before round two. It resolves after round six. With **All In**, land a mission knockout in round six to double your counted mission points. Miss and your rival gets 2 points. **Final Blow** pays 3 for the last knockout. There’s no separate *Final Gambit* guessing step in Season 1.

### BlindFightV6 on Sepolia

[Contract on Blockscout](https://eth-sepolia.blockscout.com/address/0x2d76f2535b0C7FF381617ffbA8C91F7A2f1ee416) · [Solidity](contracts/contracts/BlindFightV6.sol) · [Scoring](https://blindfight.xyz/docs/scoring) · [Tests](contracts/test/BlindFightV6.ts)

[`_deal`](contracts/contracts/BlindFightV6.sol#L242-L260) draws random values on-chain with `FHE.randEuint32`. The browser sends masked picks and public [round reports](contracts/docs/WIRE.md). `_scoreKill` compares knockout facts with the encrypted cards. `finalize` applies the twists. Zama’s key management service decrypts the verdict off-chain, and `settle` checks the signed proof.

![BlindFightV6 verifies the public deal and scores six rounds using encrypted cards and browser reports. Settlement requires both the published deal and a verdict signed by Zama KMS. The result is public. In bot matches, SecretLeague receives the encrypted score.](.github/assets/match-flow.png)

**What a receipt proves.** Open **Receipt** after a rated match, or compare matches 7 and 5 in the [receipt guide](https://blindfight.xyz/docs/receipts). Both settled, but only match 7 counted toward the league. You can check the verdict without a wallet.

**What it can’t prove.** In a bot match, [the player’s browser reports the fight](contracts/contracts/BlindFightV6.sol#L407-L432). A modified client can report events that never happened. FHE protects the cards, not the accuracy of those reports. In an [FHE duel](contracts/docs/COOPERATIVE.md), both players sign each report.

[Contract diagram](.github/assets/contracts.png) · [Protocol guide](https://blindfight.xyz/docs/contracts) · [Client and tests](game/README.md#tests) · [Contract checks](contracts/README.md#local-checks)

## Skill

### Read the arena

[![Three Blind Fight arenas with different platforms and hazards](.github/assets/arenas.png)](https://blindfight.xyz/docs/arenas)

Across [49 maps in 10 worlds](https://blindfight.xyz/docs/arenas), the same jump can land you on a spring, a patch of ice or a collapsing floor. **Double Jump** gives you a second chance in midair. **Lead Boots** cuts your rival’s jump height by 25%. Both players can see powers and curses, unlike the secret cards in the [51-card deck](https://blindfight.xyz/docs/cards).

### Gear, skins and chests

[![All 22 arena pickups in different finishes, plus a crown, a wizard hat, a unicorn outfit and a reward chest](.github/assets/gear.png)](https://blindfight.xyz/collection)

Both fighters start empty-handed. Your weapon skin follows you when you change gear. The [collection](https://blindfight.xyz/docs/collection) includes 12 weapon skins and 110 clothing items across six slots. They change how you look, never your stats.

Finish a match for a chest. Round wins can bring the total to five. In Sepolia bot matches, the browser uses your [private deal](game/src/loot/fhe.ts) to choose Aurora or Solstice for the first legendary chest. A private weakness hit can unlock the fifth slot. Duplicates become shards. Your [chest drops](https://blindfight.xyz/docs/chests) stay in this browser.

## Seasons

**[Season 1 · Sepolia testnet](https://blindfight.xyz/season-1) · 14–21 December 2026.** Play for in-game Gems. Every participant qualifies for an exclusive NFT skin and a Season 1 player role. These rewards are separate from the cosmetics stored in your browser.

**[Season 2 · Mainnet](https://blindfight.xyz/season-2) · Planned.** We’re exploring matches where both players put up ETH, a new league with hidden choices powered by Zama FHE, and ways to use Season 1 Gems and NFT skins. These features aren’t live.

This project is not audited, endorsed or operated by Zama. Use at your own risk.

<p align="center">
  <a href="https://blindfight.xyz/play/"><img src=".github/assets/play.png" width="260" alt="Play Game"></a>
</p>
