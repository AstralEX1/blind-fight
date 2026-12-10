# Kill facts (secret per-round objectives)

Every death pushes one public record to `world.killFacts` (see `killfacts.ts`):

```ts
KillFact { round, tick, killer, victim, mask }   // mask: 8 bits, bit i = objective i satisfied
```

`round` = `world.round` (the match layer sets it; default 0). `tick` = integer step index (`time / DT`) at the kill. Pure and deterministic: world state only, no RNG, no clock.

## Objective table

| id | name | satisfied when |
|---|---|---|
| 0 | Zone NW | victim position in top-left quarter of the 1280x720 screen |
| 1 | Zone NE | top-right quarter |
| 2 | Zone SW | bottom-left quarter |
| 3 | Zone SE | bottom-right quarter |
| 4 | Airborne | killer is not grounded at the kill |
| 5 | Close range | killer-victim centre distance <= 240 px (6 tiles) |
| 6 | Bounced bullet | the killing bullet had bounced off a wall (a block reflect resets it) |
| 7 | After block | killer's block is active or ended <= 1.0 s before the kill |

Exactly one zone bit (0-3) is set per bullet kill. Edge deaths (screen-edge damage, no bullet) and suicides (own bounced bullet) give `mask = 0`; the fact is still recorded (killer = opponent for an edge death), so the contract scores the base point only. The contract should ignore facts with `killer == victim`.

The sim has no melee, so "close range" replaces "melee". Threshold chosen from measured bot kill distances (min 181 px, p10 224, median 382). Humans can get closer, so the objective is easier for them.

## Hit rates (bot vs bot, normal skill, 400 fights x 11 maps, `scripts/killfacts-check.ts`)

Base build, 391 kills (163 of them mask 0, i.e. edge deaths):

| id | objective | hits | rate |
|---|---|---|---|
| 0 | Zone NW | 32 | 8.2% |
| 1 | Zone NE | 42 | 10.7% |
| 2 | Zone SW | 67 | 17.1% |
| 3 | Zone SE | 87 | 22.3% |
| 4 | Airborne | 143 | 36.6% |
| 5 | Close range | 75 | 19.2% |
| 6 | Bounced bullet | 0 | 0% (no bounce card) |
| 7 | After block | 114 | 29.2% |

With one Bouncy card each (393 kills): bounced bullet 48 (12.2%); others within +-3 points of the table above.

Balance notes: all objectives are reachable; none is trivial (<40%). Zones are map-dependent (bots favour the lower half). Objective 6 needs a bounce card, so the contract should not deal it to a player who has none (or accept it as a long shot). Bots over-use block, so After block may be easier for bots than for humans. Values are for tuning, not final.

## How the contract consumes the mask

Per kill, the round summary carries `mask` (uint8, co-signed by both clients in PvP). With the player's sealed one-hot objective `oneHot = 1 << kept` (euint8):

```
hit   = FHE.ne(FHE.and(oneHot, mask), 0)
score = FHE.add(score, FHE.select(hit, 3, 1))
```

Facts with `killer == victim` are skipped before scoring. Fulfilled objectives get re-rolled with `randEuint8(8)`.

## Check

`cd game && npx tsx scripts/killfacts-check.ts` (predicate tests, end-to-end kill through `step()`, determinism, histogram, achievability asserts).
