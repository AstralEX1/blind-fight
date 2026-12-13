import type { Finish } from '../loot/finishes';

/** Decals use the same local coordinate transform as the original vector art.
 * Scale the print to its panel, but keep round details round even on long panels. */
export function drawDecal(
  finish: Finish, x: number, y: number, w: number, h: number,
  poly: (color: number, coords: number[]) => void,
  circle: (color: number, u: number, v: number, r: number) => void,
): void {
  const { trim, shadow } = finish;
  const white = 0xffffff;
  const shape = (color: number, points: number[]) => {
    for (let i = 0; i < points.length; i += 2) {
      points[i] = x + points[i] * w;
      points[i + 1] = y + points[i + 1] * h;
    }
    poly(color, points);
  };
  const star = (u: number, v: number, r: number, color: number) => {
    const cx = x + u * w, cy = y + v * h, size = h * r;
    poly(color, [cx, cy-size, cx+size*.25, cy-size*.23, cx+size, cy, cx+size*.25, cy+size*.23,
      cx, cy+size, cx-size*.25, cy+size*.23, cx-size, cy, cx-size*.25, cy-size*.23]);
  };
  switch (finish.motif) {
    case 'stripe':
      shape(shadow, [0,.72, 1,.72, 1,1, 0,1]);
      shape(trim, [.12,0, .26,0, .15,1, .01,1]);
      shape(trim, [.31,0, .36,0, .25,1, .20,1]);
      break;
    case 'check':
      for (let i = 0; i < 7; i++) {
        const u = .05 + i * .12, v = (i % 2) * .5;
        shape(shadow, [u,v, u+.12,v, u+.12,v+.5, u,v+.5]);
      }
      break;
    case 'wave':
      shape(shadow, [0,.47, .15,.65, .32,.33, .50,.6, .79,.2, 1,.6, 1,1, 0,1]);
      shape(trim, [0,.12, .15,.45, .32,.1, .5,.4, .8,0, 1,.26, 1,.52, .8,.23, .5,.73, .32,.36, .15,.82, 0,.41]);
      break;
    case 'bolt':
      shape(shadow, [0,.5, .4,.68, .45,.5, 1,.2, 1,1, 0,1]);
      shape(trim, [0,.85, .24,.08, .26,.42, .52,0, .44,.48, .88,.05, .57,.8, .6,.55, .14,1, .15,.58]);
      break;
    case 'blossom':
      shape(shadow, [0,.78, .13,.56, .28,.6, .49,.25, .26,.73, .16,.68, 0,1]);
      for (const u of [.23, .76]) {
        const cx = x + u * w, cy = y + h * .49;
        for (let i = 0; i < 5; i++) {
          const angle = (i * 2 - .5) * Math.PI / 5;
          circle(trim, cx + Math.cos(angle)*h*.23, cy + Math.sin(angle)*h*.23, h*.2);
        }
        circle(white, cx, cy, h*.13);
      }
      break;
    case 'stars':
      shape(shadow, [0,.66, .38,.39, .62,.61, 1,.08, 1,.58, .65,.94, .38,.64, 0,1]);
      star(.22, .51, .49, trim);
      star(.38, .26, .22, white);
      star(.74, .58, .36, trim);
      break;
    case 'prism':
      shape(shadow, [0,0, .24,1, 0,1]);
      shape(trim, [.13,0, .43,0, .24,1]);
      shape(shadow, [.24,1, .43,0, .61,1]);
      shape(trim, [.61,1, .82,0, 1,1]);
      shape(white, [.5,0, .81,0, .68,.39]);
      break;
    case 'sun':
      shape(shadow, [0,1, 0,.71, .17,.46, 0,.23, 0,0, .23,.31, .15,0, .29,0, .28,.35,
        .45,0, .85,0, .34,.49, 1,.86, 1,1, .57,1, .3,.66, .37,1, .2,1, .23,.69]);
      circle(trim, x+w*.25, y+h*.5, h*.42);
      star(.25,.5,.32, shadow);
      star(.72,.48,.42, white);
      break;
    case 'aurora':
      shape(shadow, [0,.3, .24,.6, .4,.4, .58,.7, .73,.23, 1,.03, 1,.72, .74,.45, .64,1, .32,.76, 0,1]);
      shape(trim, [0,.08, .19,.4, .33,.07, .49,.34, .72,0, 1,.35, 1,.56, .72,.21, .53,.83, .37,.44, .18,.94, 0,.67]);
      star(.25,.48,.46, white);
      star(.8,.66,.28, white);
      break;
  }
}
