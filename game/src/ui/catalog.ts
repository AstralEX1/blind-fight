import { dealTable, SCORING, type CardCategory, type CardRow } from '../sim/carddata';
import { DISPLAY_CARDS, PRACTICE_CARDS } from '../sim/practice-cards';
import { DEBUFF, POWER, STARTERS } from '../sim/builds';
import type { StarterId } from '../sim/starters';
import { starterName } from '../flow/starter-art';

export interface Catalog { offline: boolean; kind: 'simulated' | 'chain' }
export type Entry = CardRow | { category: 'starter'; id: StarterId; name: string };
export type Page = [Entry['category'], string, string, string, Entry[]];

export function pagesFor(offline: boolean): Page[] {
  const rows = (category: CardCategory) => {
    if (!offline) return dealTable(category);
    if (category === 'upgrade' || category === 'curse') {
      return Object.keys(category === 'upgrade' ? POWER : DEBUFF).map(id => DISPLAY_CARDS[id]);
    }
    return dealTable(category).concat(PRACTICE_CARDS.filter(c => c.category === category));
  };
  const weakness = offline ? `A matching KO costs you ${SCORING.vulnHit} points.`
    : `Rival +${SCORING.vulnHit} per matching KO.`;
  const pages: Page[] = [
    ['vulnerability', 'Weakness', 'Rounds 1 & 4', weakness, rows('vulnerability')],
    ['mission', 'Mission', 'Rounds 2 & 5', `+${SCORING.missionKill} per matching KO · ${SCORING.missionCap} total across both missions.`, rows('mission')],
    ['upgrade', 'Power', 'Rounds 3 & 5', offline ? 'Mix two powers from any family.' : 'Stack two powers. Block to trigger skills.', rows('upgrade')],
    ['curse', offline ? 'Debuff' : 'Curse', 'Round 4', 'Swap penalties with your rival.', rows('curse')],
    ['intrigue', 'Twist', 'Round 6', 'A secret rule for the final score.', rows('intrigue')],
  ];
  if (offline) pages.unshift(['starter', 'Starter', 'Before round 1', 'Keep your starter all match. A bolt boosts it for one fight.',
    STARTERS.map(id => ({category:'starter',id,name:starterName(id)}))]);
  return pages;
}
