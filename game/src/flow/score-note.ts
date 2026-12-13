import { patternMask, SCORING } from '../sim/carddata';
import type { ResultLines } from '../sim/ledger';
import type { BreakdownRows } from '../chain/sdk/events';
import type { KillRecord } from '../sim/killfacts';
import { DISPLAY_CARDS } from '../sim/practice-cards';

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
  return hits && Math.abs(points) === hits * SCORING.vulnHit ? `${label} × ${SCORING.vulnHit}` : label;
}

/** One concrete takeaway for a solo match where the round leader held on to win. */
export function practiceHighlight(score: ResultLines, winner: 0 | 1): string {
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
  if (best.row===score.vuln && score.vuln.every(n=>n<=0))
    return `${who} lost ${lead(best.row)} fewer points to weaknesses.`;
  const amount = best.row[winner];
  return `${who} earned ${amount} point${amount === 1 ? '' : 's'} ${best.phrase}.`;
}


/** D5's unsigned wire total includes credit for exposing the rival. Remove the base
 * credit and charge the owner's paid hits. Both totals shift by the same amount.
 * Keep Bounty in the twist row. Neither player needs the other seat's decryption. */
export function ownerScore(row: BreakdownRows, twist?: string): BreakdownRows | null {
  if (!twist && row.vulnPts) return null;
  const perHit = SCORING.vulnHit + (twist === 'int_bounty' ? SCORING.bountyBonus : 0);
  const credit = row.vulnPts / perHit * SCORING.vulnHit;
  if (!Number.isInteger(row.vulnPts / perHit)) return null;
  const loss = row.paidHitsOn * SCORING.vulnHit;
  return { ...row, vulnPts: 0 - loss, total: row.total - credit - loss, bonus: row.bonus + row.vulnPts - credit };
}

/** Bot and classic rows have both paid hit counts, so no private card is needed. */
export function netScore(rows: ResultLines): ResultLines {
  const paid = rows.paidHitsOn ?? rows.hitsOn;
  const debit = (p: number) => paid[p] * SCORING.vulnHit;
  const offset = debit(0) + debit(1);
  return { ...rows, total: [rows.total[0] - offset, rows.total[1] - offset],
    vuln: [0 - debit(0), 0 - debit(1)],
    bonus: [rows.bonus[0] + rows.vuln[0] - debit(1), rows.bonus[1] + rows.vuln[1] - debit(0)] };
}

export interface CardCue { id: string; points: number; count: number }
type RecordAtRound = { round: number; r: KillRecord };

/** Owner-only base points. Secret modifiers (including Sabotage) settle at the end. */
export function cardCues(cards: ReadonlyMap<number,string>, prior: readonly RecordAtRound[],
  round: number, records: readonly KillRecord[], practice = false): CardCue[] {
  const cues: CardCue[] = [];
  let missions = 0, losses = 0;
  function count(r: KillRecord, at: number, live: boolean) {
    if (r.selfOut || r.killer === r.victim || !r.mask) return;
    const mission = r.killer === 0;
    if (at < 2 && (practice ? !mission : mission)) return;
    const id = cards.get(mission ? (at < 5 ? 2 : 5) : (at < 4 ? 1 : 4));
    if (!id || !(patternMask(DISPLAY_CARDS[id]) & r.mask)) return;
    if (mission) {
      if (++missions <= SCORING.missionCap && live) cues.push({ id, points: SCORING.missionKill, count: missions });
    } else {
      const saved = ++losses === 1 && cards.get(6) === 'int_insurance';
      if (live) cues.push({ id, points: saved ? 0 : -SCORING.vulnHit, count: losses });
    }
  }
  for (const prev of prior) count(prev.r,prev.round,false);
  for (const record of records) count(record,round,true);
  return cues;
}
