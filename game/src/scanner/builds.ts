import type { MatchEvent } from '../sim/match';
import { CARD_BY_ID } from '../sim/carddata';

export type Build = (string | null)[];
const key = 'blindfight.combat.v5';
interface Entry {
  contract: string;
  id: string;
  player: string;
  sides: Build[];
}

function history(): Entry[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

// Only the public cards held after rounds 4, 5 and 6. Never persist draft offers,
// hints, private picks, SDK state or the full event stream.
export function rememberBuild(
  match: { contract: string; id: string; burner: string },
  events: readonly MatchEvent[],
) {
  const contract = match.contract.toLowerCase(),
    player = match.burner.toLowerCase();
  if (![contract, player].every((a) => /^0x[\da-f]{40}$/.test(a))) return;
  const sides: Build[] = [
    [null, null, null],
    [null, null, null],
  ];
  for (const e of events) {
    if (
      (e.t === 'upgrade' || e.t === 'curse') &&
      (e.t === 'curse' ? e.round === 5 : e.round === 4 || e.round === 6) &&
      CARD_BY_ID[e.card]?.visibility === 'public' &&
      CARD_BY_ID[e.card].category === e.t
    )
      sides[e.seat][e.round - 4] = e.card;
  }
  if (!sides[0][1] || !sides[1][1]) return;
  const entry: Entry = { contract, id: match.id, player, sides };
  const others = history().filter((r) => r.contract !== contract || r.id !== match.id);
  try {
    localStorage.setItem(key, JSON.stringify([entry, ...others.slice(0, 99)]));
  } catch {
    /* Optional history. */
  }
}

export function savedBuild(contract: string, id: string, seats: string[], pools: string[][]) {
  const row = history().find((r) => r.contract === contract.toLowerCase() && r.id === id);
  if (
    !row ||
    !Array.isArray(row.sides) ||
    row.sides.length !== 2 ||
    !row.sides.every(
      (side) =>
        Array.isArray(side) &&
        side.length === 3 &&
        side.every((card, i) => (card === null ? i !== 1 : pools[i]?.includes(card))),
    )
  )
    return;
  const index = seats.findIndex((s) => s.toLowerCase() === row.player);
  if (index >= 0) return index ? [row.sides[1], row.sides[0]] : row.sides;
}
