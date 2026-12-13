// Typed loader for cards-data.json (copy of context/10-build/cards/cards.json). Card numbers live in the JSON only.
import raw from './cards-data.json';

export type FactId = 'MELEE' | 'BLAST' | 'WORLD' | 'CLOSE' | 'LONG' | 'VICTIM_AIR' | 'KILLER_AIR' | 'REBOUND' | 'BLOCK' | 'FLAWLESS';
export type CardCategory = 'vulnerability' | 'mission' | 'upgrade' | 'curse' | 'intrigue';
export type Param = number | string | boolean;

export interface CardRow {
  id: string;
  category: CardCategory;
  visibility: 'secret' | 'public';
  dealIndex: number | null;
  inDealTable?: boolean;
  name: string;
  text: string;
  tag?: 'active' | 'passive';
  params?: Record<string, Param>;
  pattern?: { anyOf: FactId[] };
  botStyle?: 'aggressive' | 'careful';
}

export interface FactRow { id: FactId; bit: number; rule: string; detail: string; estimatedPerKillRate: number }

export interface DraftRow { round: number; catalogue: number; shown: number; reserve?: number }

export interface ScoringRow {
  rounds: number; roundWin: number; vulnHit: number; missionKill: number; missionCap: number; missionCapSabotaged: number;
  bountyBonus: number; allInFail: number; comeback: number; finalBlow: number; cleanSheet: number; cleanSheetMaxHits: number; jackpot: number; safetyNet: number; copycat: number;
}

interface CardsJson {
  version: string;
  killFacts: FactRow[];
  scoring: ScoringRow;
  draft: {
    vulnerability: DraftRow; mission: DraftRow; upgrade: DraftRow & { rounds: number[] }; curse: DraftRow; intrigue: DraftRow;
  };
  cards: CardRow[];
}

export const CARD_DATA = raw as unknown as CardsJson;
export const FACTS: readonly FactRow[] = CARD_DATA.killFacts;
export const SCORING: ScoringRow = CARD_DATA.scoring;
export const DRAFT = CARD_DATA.draft;
export const ALL_CARDS: readonly CardRow[] = CARD_DATA.cards;

export const FACT_BIT: Record<FactId, number> = Object.fromEntries(FACTS.map((f) => [f.id, f.bit])) as Record<FactId, number>;

/** Card ids by category, indexed by dealIndex (the draw index the contract uses). Bench cards (dealIndex null) are excluded. */
export function dealTable(cat: CardCategory): CardRow[] {
  const rows = ALL_CARDS.filter((c) => c.category === cat && c.dealIndex !== null);
  rows.sort((a, b) => (a.dealIndex as number) - (b.dealIndex as number));
  return rows;
}

// Public combat-only slot, outside the fixed set of 16 contract IDs.
export const BONUS_POWERS = ['upg_double_shot', 'upg_grow', 'upg_drill'] as const;

export const CARD_BY_ID: Record<string, CardRow> = Object.fromEntries(ALL_CARDS.map((c) => [c.id, c]));

/** The mask a pattern ("A | B") matches: the OR of its fact bits. */
export function patternMask(card: CardRow): number {
  let m = 0;
  for (const f of card.pattern?.anyOf ?? []) m |= 1 << FACT_BIT[f];
  return m;
}
