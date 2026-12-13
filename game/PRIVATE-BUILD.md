# BLIND FIGHT private build

## What the player chooses

The player chooses a mission first. The build grows over four rounds. Each private card shows a condition, its value and a suggested tactic. The rail lets the owner inspect their choices, including retired cards. Both fighters start empty-handed. Two battle wins take a round for four points.

| Before round | Solo practice | Standard rooms and D5 | What changes |
| --- | --- | --- | --- |
| 1 | Mission | Mission, weakness | Practice scores the mission immediately. D5 activates the weakness first. |
| 2 | Weakness, twist | Twist | Both modes score both card types. The twist resolves at the end. |
| 3 | Weakness II | Weakness II | Plan the next risk. The first weakness still applies this round. |
| 4 | Mission II, power | Mission II, power | Weakness II takes over. The first public power starts now. |
| 5 | Debuff | Curse | Mission II takes over. Each player gives the other a penalty. |
| 6 | Power II | Power II | Both powers stack. The twist can change the final score. |

Both missions share a limit of three matching KOs. Public picks stay on screen for two seconds with both players marked. Practice deals four powers across different families. Standard play keeps the four original offers and adds a fifth from Double Shot, Drill and Grow. A shared public seed gives both players the same fifth option and avoids repeating it between rounds.

During an encrypted warm-up the arena stays playable. The short instruction reads “Win rounds, pick powers and complete missions while Zama scores your encrypted build.” Practice and ordinary rooms identify simulated scoring separately.

## What a KO shows

The owner sees a rotating card at the top centre for 2.46 seconds. A short local sound distinguishes a gain, loss or save. A green check shows +2 for a matching mission and the shared count. A red exclamation mark shows −2 for the owner's triggered weakness. Insurance absorbs the first penalty and shows zero. A self-out cannot trigger either card. A double KO can show both. Reduced motion keeps the signed values without a spin.

The values are base points. Sabotage and All In can change the final mission payout. The event comes from the local battle in solo play and the room's confirmed result in PvP. Replays, warm-up and missed conditions produce no cue. There is no extra network message. The next public draft can link a KO to the active mission if its trigger also fits every rival weakness still consistent with the player's private hints.

## What D5 verifies

Private selections stay in memory until D5 accepts them. The weakness locks in round 1, the mission in round 2, their replacements in rounds 4 and 5, and the twist in round 6. The room only synchronizes readiness in round 3. A confirmed replacement supersedes the plan. In standard room play the server receives commitments and can verify them after the match.

D5 encodes unsigned awards. Its wire totals credit the player who hit a weakness. To present the same margin as signed losses, subtract both base credits from both totals. Each player's weakness row becomes −2 times their own paid hits, after Insurance. A Bounty premium of +1 per paid hit remains in the attacker's twist row. In a sealed duel the owner's private row provides the number of paid hits against them. Their own attack credit divided by 2, or by 3 with Bounty, supplies the other count. The rival's total stays sealed. Ties, the winner and on-chain receipts are unchanged.

Solo practice already computes signed losses directly, including any Bounty premium. Neither mode deducts a weakness twice. The game tests this calculation against the FHEVM mock in `contracts/test/GameBridge.ts`.

## Candidate for a later ruleset

**Read the Rival** could use the existing twist slot. Before play, predict the rival's last credited KO category in round 6. Choose close range, ranged or arena. A correct prediction earns +2 at settlement. No eligible KO means no bonus. Use one mutually exclusive category for each KO and compare it with the encrypted prediction only after the last round. This needs a new ruleset and balance tests. The current build keeps the deployed D5 rules.
