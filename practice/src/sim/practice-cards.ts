// This deck belongs to the offline bot only. Never add its IDs to the contract catalogue.
import { CARD_BY_ID, DRAFT, FACT_BIT, dealTable, patternMask, type CardCategory, type CardRow, type FactId } from './carddata';
import { seededRng, shuffled, type Pools } from './pools';

export const OFFLINE_VERSION = -1;
export const FINALE_POINTS = 3;
const extras: CardRow[] = [];
function add(category: 'vulnerability' | 'mission' | 'intrigue', id: string, name: string, text: string, ...anyOf: FactId[]) {
  const dealIndex = dealTable(category).length + extras.filter(row => row.category === category).length;
  extras.push({ id, name, category, text, visibility: 'secret', dealIndex, ...(anyOf.length ? { pattern: { anyOf } } : {}) });
}
add('mission', 'mis_bouncer', 'Bouncer', 'Score a KO with a long shot, ricochet or hazard.', 'LONG', 'REBOUND', 'WORLD');
add('mission', 'mis_extremes', 'Extremes', 'Score a KO up close or with a long shot.', 'CLOSE', 'LONG');
add('mission', 'mis_reversal', 'Reversal', 'Score a hazard KO or a KO within 3s of your block.', 'WORLD', 'BLOCK');
add('mission', 'mis_clean_cut', 'Clean Cut', 'Score a KO by ricochet or while missing ≤35 HP.', 'REBOUND', 'FLAWLESS');
add('vulnerability', 'vul_wrong_foot', 'Wrong Foot', 'You get KO’d up close or by a ricochet.', 'CLOSE', 'REBOUND');
add('vulnerability', 'vul_crossfire', 'Crossfire', 'You get KO’d by a long shot or melee.', 'LONG', 'MELEE');
add('vulnerability', 'vul_ledge', 'Exposed', 'A hazard or a rival missing ≤35 HP KOs you.', 'WORLD', 'FLAWLESS');
add('vulnerability', 'vul_counter', 'Backflip', 'They KO you from midair or with a ricochet.', 'KILLER_AIR', 'REBOUND');
add('intrigue', 'int_double_match', 'Double Match', 'One final-round KO fits your mission and their weakness.');
add('intrigue', 'int_shutout', 'Shutout', 'In the final round, score a KO and allow none.');

export const PRACTICE_CARDS: readonly CardRow[] = extras;
// Rendering and local scoring can look up both sets. Chain validation still uses CARD_BY_ID alone.
export const DISPLAY_CARDS: Record<string, CardRow> = { ...CARD_BY_ID, ...Object.fromEntries(extras.map(c => [c.id, c])) };
const tables = new Map<CardCategory, CardRow[]>();
export function tableFor(p: Pools, cat: CardCategory): CardRow[] {
  if (p.version !== OFFLINE_VERSION) return dealTable(cat);
  if (!tables.has(cat)) tables.set(cat, [...dealTable(cat), ...extras.filter(c => c.category === cat)]);
  return tables.get(cat)!;
}

// Any kit can jump, catch an airborne rival, block or win with little HP lost.
// Require two distinct routes even on a map with no useful hazard or pickups.
const universal = (1 << FACT_BIT.KILLER_AIR) | (1 << FACT_BIT.VICTIM_AIR)
  | (1 << FACT_BIT.BLOCK) | (1 << FACT_BIT.FLAWLESS);
// Every weakness hand includes an option you can manage by keeping distance
// or damaging the rival first, even if the rival blocks every time you shoot.
const directCounter = (1 << FACT_BIT.CLOSE) | (1 << FACT_BIT.FLAWLESS);

// Search a finite list of combinations, never re-roll. Each hand gets new options,
// but never a choice where one card matches everything another does and more.
function pair(p: Pools, cat: 'mission' | 'vulnerability', domain: number): [number[], number[]] {
  const random = seededRng(p.seed, domain);
  const rows = tableFor(p, cat), masks = rows.map(patternMask);
  const order = shuffled(rows.length, random), width = DRAFT[cat].shown;
  const compatible = (a: number, b: number) => {
    const common = masks[a] & masks[b];
    // Let both melee specialists appear in a match, never in the same hand.
    if (cat === 'mission' && (common & (1 << FACT_BIT.MELEE))) return false;
    return common !== masks[a] && common !== masks[b];
  };
  const hands: number[][] = [];
  function collect(start: number, hand: number[]) {
    if (hand.length === width) {
      const count = hand.filter(i => !CARD_BY_ID[rows[i].id]).length;
      if (!count || count > width / 2) return;
      if (cat === 'vulnerability' && !hand.some(i => masks[i] & directCounter)) return;
      if (cat === 'mission' && hand.filter(i => masks[i] & (1 << FACT_BIT.LONG)).length > width / 2) return;
      const routes = hand.map(i => masks[i] & universal).filter(Boolean);
      if (new Set(routes).size >= 2) hands.push(hand);
      return;
    }
    for (let n = start; n <= order.length - width + hand.length; n++) {
      const i = order[n];
      if (hand.every(j => compatible(i, j))) collect(n + 1, [...hand, i]);
    }
  }
  collect(0, []);
  for (const first of hands) {
    const second = hands.find(h => h.every(i => !first.includes(i)));
    if (second) return [first, second];
  }
  throw new Error(`No two compatible practice hands for ${cat}`);
}

export function practicePools(base: Pools): Pools {
  const p = { ...base, version: OFFLINE_VERSION };
  const [vulnerability, vulnerability2] = pair(p, 'vulnerability', 71);
  const [shown, mission2] = pair(p, 'mission', 72);
  const intrigue = [...base.intrigue];
  const rnd = seededRng(p.seed, 73);
  const bonus = extras.filter(c => c.category === 'intrigue');
  const slot = Math.floor(rnd() * intrigue.length);
  const finale = bonus[Math.floor(rnd() * bonus.length)];
  // A shutout always includes the last credited KO. Never offer the easier +3 beside it.
  const last = intrigue.indexOf(CARD_BY_ID.int_final_blow.dealIndex!);
  intrigue[finale.id === 'int_shutout' && last >= 0 ? last : slot] = finale.dealIndex!;
  return { ...p, vulnerability, vulnerability2, mission: {shown}, mission2, intrigue };
}
