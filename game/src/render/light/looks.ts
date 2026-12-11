import type { ThemeId } from '../../sim/worlds';

// Per-world light look. Not in sources: chosen, checked on screenshots against research/14a (SF vignette navy,
// backdrop spot) and 14b (ROUNDS shafts, shadow = ~0.3-0.6 x lit, teal / navy hue families).
// Darkness budget (lead decision): ambient luminance >= 0.7, corner/centre luminance >= 0.45, shaft alpha <= 0.1.

export interface Look {
  /** Multiply colour at the screen centre (all world art except the fighters). */
  ambient: number;
  /** Multiply colour at the corners, relative to the centre (navy tint = SF vignette). */
  corner: number;
  /** Backdrop-only dim (normal blend rect under the tiles): colour, alpha. Keeps tiles saturated, backdrop quiet. */
  dim: [number, number];
  /** SF radial backdrop spot (ADD): colour, alpha, centre x/y as a fraction of the world. */
  spot: [number, number, number, number];
  /** ROUNDS shafts (ADD, static): colour pair, alpha (<= 0.1), count. */
  shaft: [number, number, number, number];
  /** Darkest colour of a cast shadow (multiplied over the backdrop). */
  shadow: number;
  /** Colour grade (camera filter): saturation boost, rgb gain. */
  grade: { sat: number; gain: [number, number, number] };
  /** Light colour for gems. */
  gem: number;
}

export const LOOKS: Record<ThemeId, Look> = {
  grass: {
    ambient: 0xe4eaf2, corner: 0x7388b4, dim: [0x0a1030, 0.21], spot: [0xffe9b8, 0.2, 0.5, 0.4],
    shaft: [0xffe6a8, 0xbfe0ff, 0.085, 5], shadow: 0x464f71, grade: { sat: 0.1, gain: [1.02, 1.0, 1.02] }, gem: 0x7dff9a,
  },
  jungle: {
    ambient: 0xdce2f0, corner: 0x6a7ab0, dim: [0x120a30, 0.19], spot: [0xb8f0d8, 0.2, 0.55, 0.4],
    shaft: [0x66ffd0, 0xb89cff, 0.09, 6], shadow: 0x3b466a, grade: { sat: 0.1, gain: [0.99, 1.02, 1.03] }, gem: 0xffd84a,
  },
  frost: {
    ambient: 0xe2ecf8, corner: 0x6c88c0, dim: [0x08183c, 0.16], spot: [0xc8e4ff, 0.22, 0.5, 0.38],
    shaft: [0xbfe0ff, 0xffffff, 0.08, 5], shadow: 0x44557c, grade: { sat: 0.06, gain: [0.99, 1.01, 1.04] }, gem: 0x6ab4ff,
  },
  canyon: {
    ambient: 0xeee4dc, corner: 0x806c94, dim: [0x200c18, 0.12], spot: [0xffc888, 0.22, 0.45, 0.4],
    shaft: [0xffd08a, 0xff9a60, 0.085, 5], shadow: 0x4c3e57, grade: { sat: 0.1, gain: [1.04, 1.0, 0.97] }, gem: 0xff6a6a,
  },
  steel: {
    ambient: 0xdee4ee, corner: 0x6478a4, dim: [0x081028, 0.19], spot: [0xa8d4ff, 0.2, 0.5, 0.4],
    shaft: [0x9cc8ff, 0x7ee08a, 0.08, 5], shadow: 0x394663, grade: { sat: 0.08, gain: [0.99, 1.01, 1.03] }, gem: 0x7ee08a,
  },
  lava: {
    ambient: 0xeadcd6, corner: 0x8a6a92, dim: [0x200400, 0.11], spot: [0xff8a50, 0.24, 0.5, 0.62],
    shaft: [0xff9a50, 0xffc080, 0.085, 5], shadow: 0x472d3f, grade: { sat: 0.1, gain: [1.04, 0.99, 0.96] }, gem: 0xff6a6a,
  },
  space: {
    ambient: 0xe0e0f4, corner: 0x7672b8, dim: [0x04041a, 0.09], spot: [0x9c8cff, 0.2, 0.55, 0.38],
    shaft: [0x9c8cff, 0x6ac8ff, 0.075, 5], shadow: 0x363560, grade: { sat: 0.08, gain: [1.0, 0.99, 1.05] }, gem: 0x6ab4ff,
  },
  factory: {
    ambient: 0xece2d6, corner: 0x7a6a8a, dim: [0x140a04, 0.14], spot: [0xffc070, 0.22, 0.5, 0.35],
    shaft: [0xffc070, 0xffe0a0, 0.09, 6], shadow: 0x44384a, grade: { sat: 0.1, gain: [1.04, 1.0, 0.96] }, gem: 0xffb838,
  },
  castle: {
    ambient: 0xdee2f2, corner: 0x6670ac, dim: [0x060a24, 0.18], spot: [0xc8d4ff, 0.2, 0.5, 0.36],
    shaft: [0xc8d4ff, 0xffc070, 0.08, 5], shadow: 0x383f66, grade: { sat: 0.06, gain: [0.98, 1.0, 1.05] }, gem: 0xa8c4ff,
  },
  sky: {
    ambient: 0xf2e8e4, corner: 0x9a7ca8, dim: [0x2a1030, 0.08], spot: [0xffd8a8, 0.24, 0.35, 0.55],
    shaft: [0xffd8a8, 0xffffff, 0.09, 6], shadow: 0x5a4462, grade: { sat: 0.12, gain: [1.04, 1.0, 0.98] }, gem: 0xffd84a,
  },
};

export const lum = (c: number): number => (0.299 * ((c >> 16) & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;

/** Dev check of the darkness budget: returns the violated rules (empty = ok). */
export function budgetErrors(): string[] {
  const out: string[] = [];
  for (const [id, l] of Object.entries(LOOKS)) {
    if (lum(l.ambient) < 0.7) out.push(`${id}: ambient lum ${lum(l.ambient).toFixed(2)} < 0.7`);
    if (lum(l.corner) < 0.45) out.push(`${id}: corner/centre lum ${lum(l.corner).toFixed(2)} < 0.45`);
    if (l.shaft[2] > 0.1) out.push(`${id}: shaft alpha ${l.shaft[2]} > 0.1`);
  }
  return out;
}
