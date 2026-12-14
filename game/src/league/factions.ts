// Secret League factions. Combat-neutral. Labels live ONLY in this file (ARCH §5); every screen reads them from here.
// Names are proposals for Alex (three dragon clans): rename `label` / `title` here and every screen follows.
export type FactionId = 0 | 1 | 2;
export interface Faction {
  id: FactionId;
  /** Short name on cards, board rows and toasts. */
  label: string;
  /** Longer name, used in tooltips. */
  title: string;
  color: string;
  /** Dark text colour on `color`. */
  ink: string;
  /** Deep shade for wings, card bottoms and sealed tints. */
  deep: string;
  /** Element glyph drawn on the crest (viewBox 0 0 96 84). */
  glyph: string;
}

export const FACTIONS: readonly Faction[] = [
  { id: 0, label: 'Ember', title: 'Ember Dragons', color: '#ff5d6c', ink: '#3a0d16', deep: '#b3243f',
    glyph: 'M48 25c-9 9-14 17-13 26 1 9 7 14 13 14s13-5 13-14c0-5-3-9-6-12 0 4-2 7-4 8 1-8-1-15-3-22Z' },
  { id: 1, label: 'Tide', title: 'Tide Dragons', color: '#53a8ff', ink: '#0b2340', deep: '#1f5fb8',
    glyph: 'M32 34q4-5 8 0t8 0 8 0 8 0v8q-4 5-8 0t-8 0-8 0-8 0Z M32 50q4-5 8 0t8 0 8 0 8 0v8q-4 5-8 0t-8 0-8 0-8 0Z' },
  { id: 2, label: 'Volt', title: 'Volt Dragons', color: '#ffd84a', ink: '#3a2a05', deep: '#c98a12',
    glyph: 'M53 23 36 49h11l-5 18 18-27H49l4-17Z' },
] as const;

export const factionOf = (id: number): Faction => FACTIONS[id] ?? FACTIONS[0];

/** Dragon crest: winged shield with horns and the faction glyph. Original drawing, ink outline like the home art. */
export function crest(f: Faction, cls = 'sl-crest'): string {
  const wing = 'M30 30 8 16l5 14-9 3 10 8-7 8 12 1-3 9 16-8';
  return `<svg class="${cls}" viewBox="0 0 96 84" aria-hidden="true" stroke="#15132e" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round">
    <path fill="${f.deep}" d="${wing}"/><path fill="${f.deep}" transform="matrix(-1 0 0 1 96 0)" d="${wing}"/>
    <path fill="#fff9e9" d="M35 21 29 6l13 10M61 21l6-15-13 10"/>
    <path fill="${f.color}" d="M48 12 68 19v22q0 22-20 32-20-10-20-32V19Z"/>
    <path fill="#fff" opacity=".35" stroke="none" d="M48 15 31 21v7l17-6 17 6v-7Z"/>
    <path fill="#15132e" opacity=".18" stroke="none" d="M48 14v56q17-9 17-29V21Z"/>
    <path fill="#fff9e9" d="${f.glyph}"/>
  </svg>`;
}
