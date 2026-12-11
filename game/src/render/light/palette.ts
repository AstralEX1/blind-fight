import { worldOfMap, type ThemeId } from '../../sim/worlds';
import type { Look } from './looks';
import { hash01 } from './shadows';

// Per-map light colours. ROUNDS gives one layout several palettes (research/18b section 1: 17 palette families,
// the same layout seen in 4 palettes); Stick Fight keeps one accent family per level pack (18a rule 5).
// So the world keeps its backdrop, tiles, spot and grade, and each map in the world picks its light pair (rays,
// static shafts, rim light) from a small set of the same family, by a hash of the map name.
// Pairs: [main, second]. Colours are chosen, not measured; sources of the families are in 18a section 5 and 18b section 4.

const SETS: Record<string, [number, number][]> = {
  grass: [
    [0x30e0b0, 0x9cf0ff], // ROUNDS teal family A (18b)
    [0xd8ff7a, 0xfff0b0], // lime + warm sun
  ],
  jungle: [
    [0x40e0c0, 0xb89cff], // ROUNDS purple-shadow family D (18b)
    [0xff7ac8, 0xb89cff], // magenta foliage accent (18a jungle row)
    [0xd8ff7a, 0x7affd0],
  ],
  frost: [
    [0xc8f0ff, 0x5ad0ff], // ROUNDS deep navy + ice family B (18b)
    [0x9cffe8, 0xb9a6ff], // aurora
  ],
  canyon: [
    [0xffb060, 0x40c8d0], // ROUNDS family E: warm key + cool fill (18b)
    [0xff8a5a, 0xffd08a], // low sun
  ],
  steel: [
    [0x7ab8d0, 0x7ee08a], // ROUNDS slate + rust family C (18b)
    [0xffb84a, 0x7ab8d0], // sodium lamps (SF laser pack G, 18a)
  ],
  lava: [
    [0xff6a40, 0xff2056], // ROUNDS crimson family (18b)
    [0xffa040, 0xffd84a], // SF lava fall core (18a)
  ],
  space: [
    [0x6a8cff, 0xe193af], // ROUNDS royal blue + pastel family F (18b)
    [0x6dffd6, 0xb9a6ff],
    [0xff9ad8, 0x6ac8ff],
  ],
  factory: [
    [0xffb060, 0xff7a3a],
    [0x7ab8d0, 0xffc070],
  ],
  castle: [
    [0xffb060, 0xff7a3a], // torches
    [0x9cffe8, 0xc8d4ff],
  ],
  sky: [
    [0xffb8d0, 0xffd8a8], // dusk
    [0x9cf0ff, 0xffffff],
  ],
};

/**
 * The light colour pair for a map: the world's own shaft pair or one of its variants. Maps of one world take the
 * pairs in turn (map index in the world list), so the next map in the same world always gets a new colour.
 */
export function lightPair(theme: ThemeId, look: Look, mapName: string): [number, number] {
  const all = lightPairs(theme, look);
  const w = worldOfMap(mapName);
  const i = w ? w.maps.findIndex((m) => m.name === mapName) : -1;
  return all[(i >= 0 ? i : Math.floor(hash01(mapName + '#pal') * all.length)) % all.length];
}

/** Every pair a world can use (tests, debug). */
export function lightPairs(theme: ThemeId, look: Look): [number, number][] {
  return [[look.shaft[0], look.shaft[1]], ...(SETS[theme] ?? [])];
}

export function mixColor(a: number, b: number, t: number): number {
  const ch = (s: number): number => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
