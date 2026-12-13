import type { ArtFx, Pen, Pt } from '../alien/art-kit';

// One silhouette for the League prize tile, the fighter and the detached crown.
// Hat coordinates use the existing head frame (+y up). The HUD reserves 13 world px.
const INK = 0x241737, GOLD = 0xffcf37, AMBER = 0xeb8119, LIGHT = 0xfff4a5;
const facets: [number, Pt[]][] = [
  [INK, [[-12,-5],[-17,13],[-7,7],[0,20],[7,7],[17,13],[12,-5],[0,-7]]],
  [GOLD, [[-10,-3],[-14,9],[-6,4],[0,16],[6,4],[14,9],[10,-3],[0,-5]]],
  [AMBER, [[-10,-3],[-14,9],[-7,0],[0,-2],[7,0],[14,9],[10,-3],[0,-5]]],
  [LIGHT, [[-6,4],[0,16],[0,6],[-7,0],[-14,9]]],
  [AMBER, [[0,16],[6,4],[8,0],[0,6]]],
  [LIGHT, [[-11,-1],[0,1],[11,-1],[10,-3],[0,-2],[-10,-3]]],
  [INK, [[-5,2],[0,8],[5,2],[0,-4]]],
  [0xc693ff, [[-3,2],[0,6],[3,2],[0,-2]]],
  [0x7231de, [[-3,2],[0,3],[3,2],[0,-2]]],
  [0xffffff, [[-2,2],[0,5],[0,3]]],
];

export function drawSolarCrown(p: Pen): void {
  for (const [color, points] of facets) p.poly(color, points);
}

export const solarCrownPreview = `<svg class="solar-crown" aria-hidden="true" width="64" height="64" viewBox="-22 -22 44 44" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(0 6) scale(1 -1)">${facets.map(([c, points]) =>
    `<polygon fill="#${c.toString(16).padStart(6, '0')}" points="${points.join(' ')}"/>`).join('')}</g>
  <path fill="#fff4a5" d="M-13 -17l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM14 9l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM10 -15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>
</svg>`;

// The pointed hem follows the same cosmetic springs as the normal cape. Keep
// the front of the body and both arms in the player's identifying colour.
export function drawSolarMantle(p: Pen, fx: ArtFx): void {
  const trail = Math.max(-0.35, Math.min(1.2, fx.tr));
  const x = -20 - 16 * trail;
  const y = -24 + 9 * fx.lift + 7 * trail;
  const shoulder: Pt = [-3, 19];
  const tip: Pt = [x - 4, y + 5];
  const fold: Pt = [x + 5, y + 10];
  const tail: Pt = [x + 11, y - 2];
  const edge: Pt = [-9 + x * 0.35, 4 + 5 * trail];
  p.poly(INK, [shoulder, edge, tip, fold, tail, [2, 14]]);
  p.poly(0x6d35b8, [shoulder, edge, tip, fold]);
  p.poly(0x472379, [shoulder, fold, tail]);
  p.line(GOLD, 2.1, [shoulder, edge, tip, fold, tail]);
  p.line(LIGHT, 1.2, [edge, tip]);
  p.disc(AMBER, -4, 16, 4);
  p.disc(GOLD, -4, 17, 3.2);
  p.disc(LIGHT, -5, 18, 1.5);
}
