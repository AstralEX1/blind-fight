// Fighter skins in the style of Kenney "Platformer Art Extended Enemies" aliens (CC0, kenney.nl,
// research/11-kenney-aliens.md). The first five copy Kenney's aliens (colours are the exact SVG
// fills: body, dark features, light spots). The rest are new characters drawn in the same style:
// flat 3-tone colour, one bean body, glass helmet with a white ring, dark-shade face.

export type Eyes = 'two' | 'cyclops' | 'visor' | 'three' | 'sleepy' | 'angry' | 'led' | 'frog' | 'four' | 'tall';
export type Mouth = 'smile' | 'flat' | 'fangs' | 'w' | 'grille' | 'tentacles' | 'o' | 'grin';
export type Extra = 'spots' | 'horns' | 'ears' | 'antenna' | 'whiskers' | 'cheeks' | 'bolts' | 'stripes' | 'freckles' | 'belly';

export interface Skin {
  id: string;
  name: string;
  body: number; // main fill
  dark: number; // face features, shading
  light: number; // spots, belly
  accent: number; // team colour for UI, bullets, paint (saturated)
  css: string;
  eyes: Eyes;
  mouth: Mouth;
  extra: Extra[];
  /** Colour of glowing parts (robot LEDs, antenna tip). */
  glow?: number;
  /** Origin of the design. */
  src: 'kenney' | 'new';
}

export const SKINS: Skin[] = [
  // ---- Kenney originals (Alien sprites: alienGreen, alienPink, alienBeige, alienBlue, alienYellow) ----
  { id: 'green', name: 'Gloop', body: 0x6fc4a9, dark: 0x347e67, light: 0x8bcfba, accent: 0x2fd49a, css: '#2fd49a', eyes: 'two', mouth: 'smile', extra: ['spots'], src: 'kenney' },
  { id: 'pink', name: 'Ogle', body: 0xf19cb7, dark: 0xa55b72, light: 0xf3afc5, accent: 0xff5c9a, css: '#ff5c9a', eyes: 'cyclops', mouth: 'smile', extra: ['spots'], src: 'kenney' },
  { id: 'beige', name: 'Shade', body: 0xe0d1af, dark: 0xaf9f7a, light: 0xece2cd, accent: 0xe8c77c, css: '#e8c77c', eyes: 'visor', mouth: 'smile', extra: ['spots'], src: 'kenney' },
  { id: 'blue', name: 'Trio', body: 0x8db5e7, dark: 0x4f719d, light: 0xa3c3eb, accent: 0x33a8ff, css: '#33a8ff', eyes: 'three', mouth: 'flat', extra: ['spots'], src: 'kenney' },
  { id: 'yellow', name: 'Doze', body: 0xffcc00, dark: 0xad8a00, light: 0xffdb4d, accent: 0xffc400, css: '#ffc400', eyes: 'sleepy', mouth: 'smile', extra: ['spots'], src: 'kenney' },
  // ---- New characters in the same style ----
  { id: 'blaze', name: 'Blaze', body: 0xff9a4a, dark: 0xa4501c, light: 0xffb978, accent: 0xff8b2c, css: '#ff8b2c', eyes: 'angry', mouth: 'fangs', extra: ['horns', 'belly'], src: 'new' },
  { id: 'bolt', name: 'Bolt', body: 0xb7c1cc, dark: 0x56616d, light: 0xd4dbe2, accent: 0x5cf2ff, css: '#5cf2ff', eyes: 'led', mouth: 'grille', extra: ['antenna', 'bolts'], glow: 0x5cf2ff, src: 'new' },
  { id: 'mewz', name: 'Mewz', body: 0xc4a5ea, dark: 0x6f509b, light: 0xd8c3f2, accent: 0xb07cff, css: '#b07cff', eyes: 'two', mouth: 'w', extra: ['ears', 'whiskers', 'cheeks'], src: 'new' },
  { id: 'peep', name: 'Peep', body: 0xb4e25a, dark: 0x5c8a1c, light: 0xcbee88, accent: 0x9be22a, css: '#9be22a', eyes: 'frog', mouth: 'grin', extra: ['spots'], src: 'new' },
  { id: 'squib', name: 'Squib', body: 0xff8a8a, dark: 0x8e2537, light: 0xffacac, accent: 0xff4f5e, css: '#ff4f5e', eyes: 'two', mouth: 'tentacles', extra: ['freckles'], src: 'new' },
  { id: 'quad', name: 'Quad', body: 0x5cc2cb, dark: 0x276a72, light: 0x8ad6dc, accent: 0x20c4d4, css: '#20c4d4', eyes: 'four', mouth: 'flat', extra: ['stripes'], src: 'new' },
  { id: 'boo', name: 'Boo', body: 0xeef0f6, dark: 0x7d8297, light: 0xffffff, accent: 0xdfe4ff, css: '#dfe4ff', eyes: 'tall', mouth: 'o', extra: ['cheeks'], src: 'new' },
];

export function skinById(id: string | null | undefined): Skin | undefined {
  return SKINS.find((s) => s.id === id);
}

/** Default arena pair: colours match the Stick Fight player palette (red / blue). */
export const DEFAULT_PAIR: [string, string] = ['squib', 'blue'];

/**
 * Fighter looks from the URL: `?skins=blaze,bolt` (ids from SKINS), `stick` = the stickman.
 * Returns the skins and whether the URL chose them (then the caller may recolour the player palette).
 */
export function skinsFromUrl(search = typeof location === 'undefined' ? '' : location.search): { pair: [Skin | null, Skin | null]; custom: boolean } {
  const raw = new URLSearchParams(search).get('skins');
  const ids = raw ? raw.split(',').map((x) => x.trim().toLowerCase()) : DEFAULT_PAIR;
  const pick = (id: string | undefined, def: string): Skin | null => (id === 'stick' ? null : skinById(id) ?? skinById(def) ?? null);
  return { pair: [pick(ids[0], DEFAULT_PAIR[0]), pick(ids[1] ?? ids[0], DEFAULT_PAIR[1])], custom: !!raw };
}

/** Linear mix of two 0xRRGGBB colours (t = 0 -> a, 1 -> b). */
export function mix(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}