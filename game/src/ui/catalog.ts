import { BONUS_POWERS, CARD_BY_ID, dealTable, SCORING, type CardCategory, type CardRow } from '../sim/carddata';
import { DISPLAY_CARDS, PRACTICE_CARDS } from '../sim/practice-cards';
import { DEBUFF, POWER } from '../sim/builds';
import type { StarterId } from '../sim/starters';

export interface Catalog { offline: boolean; kind: 'simulated' | 'chain' }
export type Entry = CardRow | { category: 'starter'; id: StarterId; name: string };
export type Page = [Entry['category'], string, string, string, Entry[]];

export function pagesFor(offline: boolean): Page[] {
  const rows = (category: CardCategory) => {
    if (!offline) return category === 'upgrade'
      ? [...dealTable(category), ...BONUS_POWERS.map(id => CARD_BY_ID[id])]
      : dealTable(category);
    if (category === 'upgrade' || category === 'curse') {
      return Object.keys(category === 'upgrade' ? POWER : DEBUFF).map(id => DISPLAY_CARDS[id]);
    }
    return dealTable(category).concat(PRACTICE_CARDS.filter(c => c.category === category));
  };
  const pages: Page[] = [
    ['mission', 'Mission', offline ? 'Rounds 1–4 & 5–6' : 'Rounds 2–4 & 5–6', `+${SCORING.missionKill} each for the first ${SCORING.missionCap} matching KOs across both missions.`, rows('mission')],
    ['vulnerability', 'Weakness', offline ? 'Rounds 2–3 & 4–6' : 'Rounds 1–3 & 4–6', `A matching KO costs you ${SCORING.vulnHit} points.`, rows('vulnerability')],
    ['upgrade', 'Power', 'Rounds 4 & 6', offline ? 'Mix two powers from any family.' : 'Stack two powers. Block to trigger skills.', rows('upgrade')],
    ['curse', offline ? 'Debuff' : 'Curse', 'Round 5', 'Swap penalties with your rival.', rows('curse')],
    ['intrigue', 'Twist', 'Pick R2 · Score R6', 'A secret rule for the final score.', rows('intrigue')],
  ];
  return pages;
}
