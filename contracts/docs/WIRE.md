# Kill record wire format (uint16)

One fight report carries one `uint16` word per death, in the order the deaths happened. The contract (`BlindFight.report`), the TypeScript mirror (`client/blindfight.ts` `encodeKill` / `decodeKill`) and the game sim (`game/src/sim/killfacts.ts` `packRecord`) use the same layout.

| Bits | Field | Meaning |
|---|---|---|
| 0-9 | facts | Kill-fact mask (`cards.json` `killFacts`, bit per fact). 0 is valid. |
| 10-13 | reserved | Must be 0. The contract reverts `BadReport` otherwise. |
| 14 | selfOut | 1 = self-kill or self-out (arena death with no foe hit in the last 3.0 s). |
| 15 | killer | Seat credited with the death: 0 = seat A, 1 = seat B. The victim is the other seat. |

## Rules

1. A credited kill has bit 14 = 0. Its facts may be 0 (a plain gunshot with no fact). The contract sets `lastKiller` to its killer seat. Facts that are 0 match no Vulnerability and no Mission.
2. A self-out has bit 14 = 1 and facts = 0. The game decides that a death is a self-out (no foe hit in the last 3.0 s); the contract only checks the encoding, it cannot see the fight. Bit 15 names the seat that gets the round point (the foe of the seat that died). The contract ignores the record: no card counter, no hint bit, and `lastKiller` does not change. A self-out with facts other than 0 reverts `BadReport`.
3. Final Blow pays the seat in `lastKiller` after report 6: the seat that made the last credited kill of the match.
4. At most `CardTable.MAX_KILLS` records per report (from `cards.json` `killFactEncoding`, "Max N kill records per round report").

## Change from cards-v2 text (S6)

Before this change a record with facts = 0 meant "self-out" and did not move `lastKiller`. A plain gunshot with no fact bit (about 2% of kills in the CARDS.md sample) therefore lost Final Blow to an earlier killer. The game sim must set bit 14 for a self-kill or self-out instead of sending a mask-0 record of the foe.

Examples:

- `0x0009` seat A kills with facts MELEE + CLOSE.
- `0x8000` seat B kills with a plain gunshot. `lastKiller` = 1.
- `0x4000` seat B fell on its own; seat A gets the round point. `lastKiller` does not change.
