import { SCORING } from '../sim/carddata';
import type { SettleLines } from '../sim/ledger';

/** Describe settled numbers only. Never inspect either player's concealed intrigue. */
export function missionNote(matches: number, points: number, paid?:number): string {
  if (paid!==undefined && paid<matches) return `${paid} of ${matches} KOs`;
  const normal = Math.min(matches, SCORING.missionCap);
  const reduced = Math.min(matches, SCORING.missionCapSabotaged);
  // All In can double a counted KO. A total alone need not identify the cap.
  const fits = (n: number) => points === n * SCORING.missionKill || points === n * SCORING.missionKill * 2;
  const counted = fits(normal) !== fits(reduced) ? (fits(normal) ? normal : reduced) : null;
  if (counted !== null && counted < matches) return `${counted} of ${matches} KOs`;
  return `${matches} KO${matches === 1 ? '' : 's'}`;
}

export function weakSpotNote(hits: number, points: number, charged?:number): string {
  if (charged!==undefined && charged<hits) return `${charged} of ${hits} hit${hits===1?'':'s'}`;
  const label = `${hits} hit${hits === 1 ? '' : 's'}`;
  // Insurance and Bounty can change the payout. Only print an equation if it balances.
  return hits && points === hits * SCORING.vulnHit ? `${label} × ${SCORING.vulnHit}` : label;
}

/** One concrete takeaway for a solo match where the round leader held on to win. */
export function practiceHighlight(score: SettleLines, winner: 0 | 1): string {
  const other = 1 - winner;
  const who = winner === 0 ? 'You' : 'The bot';
  const rival = winner === 0 ? 'the bot’s' : 'your';
  const gap = Math.abs(score.total[0] - score.total[1]);
  if (gap === 1) return 'One point decided the match.';
  const strengths = [
    { row: score.vuln, phrase: `by hitting ${rival} weakness` },
    { row: score.mission, phrase: 'from missions' },
    { row: score.bonus, phrase: score.counted ? 'from the final twist' : 'from intrigue' },
  ];
  const lead = (row: number[]) => row[winner] - row[other];
  const best = strengths.sort((a,b) => lead(b.row) - lead(a.row))[0];
  if (lead(best.row) <= 0) return `${who} earned ${score.roundPts[winner]} points from round wins.`;
  if (score.counted && best.row===score.vuln)
    return `${who} lost ${lead(best.row)} fewer points to weaknesses.`;
  const amount = best.row[winner];
  return `${who} earned ${amount} point${amount === 1 ? '' : 's'} ${best.phrase}.`;
}
