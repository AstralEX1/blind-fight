import { BackFn, HandFn, Pt, WHITE, DARK, rot, tail, wob } from './art-kit';

// More back items. Origin: the middle of the torso; -x = behind the alien, +y = up the body.

export const BACK_MORE: Record<string, BackFn> = {
  sword: (p) => {
    // sheath slung across the back; the hilt sticks out over the far shoulder
    p.chain(0x4a3220, [[-19, -14, 2], [-1.6, 12, 1.8]]);
    p.chain(0x6e4624, [[-19, -14, 1.1], [-1.6, 12, 0.9]], 0.8);
    p.disc(0xffc933, -19, -14, 1.9);
    p.cap(0xffc933, -4.8, 12, 0.9, 2.4, 10.2, 0.9);
    p.cap(0x23263a, -1.6, 12.6, 1.1, 0.4, 18.4, 1);
    p.disc(0xe5483f, 0.6, 19.2, 1.4);
  },
  cattail: (p, f) => tail(p, f, 0xe58a3a, -7.6, -5.4, 20, 2.1, 1.5, 1.7, 9, 0xf7d9b0),
  devtail: (p, f) => {
    tail(p, f, 0xd8352f, -7.6, -5.4, 19, 1, 0.6, 1.3, 9);
    // spade tip follows the last segment: approximate from the same curve
    let x = -7.6; let y = -5.4; let ang = 0;
    for (let i = 1; i <= 9; i++) { const t = i / 9; ang = 1.3 * t + wob(f, i, 0.12 * t) - f.sw * 0.5 * t - f.tr * 0.35 * t; x -= Math.cos(ang) * (19 / 9); y += Math.sin(ang) * (19 / 9); }
    const ux = -Math.cos(ang); const uy = Math.sin(ang);
    p.poly(0xd8352f, [[x - uy * 2.2, y + ux * 2.2], [x + ux * 3.4, y + uy * 3.4], [x + uy * 2.2, y - ux * 2.2], [x - ux * 0.6, y - uy * 0.6]]);
    p.poly(0xff7a6e, [[x - uy * 1.2, y + ux * 1.2], [x + ux * 2.4, y + uy * 2.4], [x - ux * 0.2, y - uy * 0.2]], 0.7);
  },
  fox: (p, f) => {
    const s = 0; const w = f.sw * 0.8 + wob(f, 0, 0.2);
    p.ell(0xe5762a, -13.6 + w, -1.4 + wob(f, 1, 0.3), 8.6, 4.4, 1, -0.6 + f.sw * 0.1 - f.tr * 0.1);
    p.ell(0xff9a4a, -12.4 + w, -0.4, 5.2, 2, 0.6, -0.6);
    p.ell(WHITE, -19.4 + w * 1.5, 3.6 + wob(f, 2, 0.3), 3.6, 2.8, 1, -0.7);
    void s;
  },
  quiver: (p) => {
    const a = (pts: Pt[]) => rot(pts, -8, 0, 0.32);
    p.poly(0x6e4624, a([[-10.8, -8], [-5.2, -8], [-5.6, 9], [-10.4, 9]]));
    p.poly(0x8a5a30, a([[-10.8, -8], [-8.6, -8], [-8.8, 9], [-10.4, 9]]), 0.7);
    p.poly(0xffc933, a([[-10.6, 5.4], [-5.4, 5.4], [-5.5, 7], [-10.5, 7]]));
    for (const [x, c] of [[-9.4, 0xe5483f], [-7.8, WHITE], [-6.4, 0xe5483f]] as [number, number][]) {
      const t = rot([[x, 9], [x, 15]], -8, 0, 0.32 + (x + 8) * 0.04);
      p.line(0xdfe3ee, 0.5, [t[0], t[1]]);
      p.tri(c, t[1][0] - 1, t[1][1] + 1, t[1][0] + 1, t[1][1] + 1, t[1][0], t[1][1] + 4.4);
    }
  },
  guitar: (p) => {
    p.chain(0x6e4624, [[-9, 2, 0.9], [-1, 14.4, 0.8]]);
    p.poly(0x30344d, [[-1.6, 13.4], [-0.2, 14.4], [0.8, 16], [-0.6, 16.2], [-1.8, 14.6]]);
    p.ell(0xd9852f, -11.4, -5.4, 5.6, 7.2, 1, 0.5);
    p.ell(0xf0a84a, -12.2, -4.4, 3.6, 4.6, 0.55, 0.5);
    p.ell(0xf0a84a, -9.4, 0.4, 4, 4.4);
    p.disc(0x23263a, -10.4, -2.4, 1.7); p.ring(0xb86a1f, -10.4, -2.4, 2.1, 0.5);
    p.poly(0x23263a, [[-13.4, -8.6], [-9.2, -7.2], [-9, -6.4], [-13.6, -7.6]], 0.9);
  },
  balloon: (p, f) => {
    const cols: [number, number][] = [[0xe5483f, 0], [0xffc933, 1], [0x3f7de8, 2]];
    cols.forEach(([c, i]) => {
      const sx = -8 + (i - 1) * 1.6;
      const bx = -9 + (i - 1) * 6 + f.sw * 4 + wob(f, i, 1.1, 2.2); const by = 22 + i * 2.4 + Math.abs(f.lift) * 2 - f.tr * 2;
      p.line(0xdfe3ee, 0.3, [[sx, 2], [(sx + bx) / 2 + 1, (2 + by) / 2], [bx, by - 3.6]], 0.8);
      p.ell(c, bx, by, 4.2, 5);
      p.ell(WHITE, bx - 1.4, by + 1.6, 1.2, 1.8, 0.45, 0.4);
      p.tri(c, bx - 0.8, by - 4.7, bx + 0.8, by - 4.7, bx, by - 5.8);
    });
  },
  fairy: (p, f) => {
    const fl = Math.sin(f.flap) * (f.air ? 0.4 : 0.07) + f.tr * 0.25;
    for (const [len, base, col] of [[15, 0.7, 0xcdb8ff], [11, 0.15, 0x9ee6ff]] as [number, number, number][]) {
      const pts = rot([[-6.4, 4.4], [-6.4 - len * 0.5, 4.4 + len * 0.95], [-6.4 - len * 0.9, 4.4 + len * 0.55], [-6.4 - len * 0.7, 4.4 - len * 0.2]], -6.4, 4.4, fl * 1.2 - base * 0.3);
      p.poly(col, pts, 0.7);
      p.poly(WHITE, [pts[0], pts[1], [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2]], 0.3);
    }
    for (const [len, col] of [[10, 0xffc7e6], [7, 0xcdb8ff]] as [number, number][]) {
      const pts = rot([[-6.4, 3], [-6.4 - len * 0.6, 3 - len * 0.2], [-6.4 - len * 0.9, 3 - len * 0.9], [-6.4 - len * 0.2, 3 - len * 0.7]], -6.4, 3, -fl);
      p.poly(col, pts, 0.7);
    }
  },
  dragon: (p, f) => {
    const a = Math.sin(f.flap) * (f.air ? 0.35 : 0.05) + f.tr * 0.22;
    const pts = rot([[-6.4, 3.6], [-9.6, 17.4], [-14, 12.6], [-20.4, 15], [-17.4, 7.4], [-23, 2.8], [-16.4, 2.2], [-17.8, -4.6], [-10.6, -1.4]], -6.4, 3.6, a);
    p.poly(0x3a8d3c, pts);
    p.poly(0x59c25a, [pts[0], pts[1], pts[2], pts[8]], 0.75);
    p.poly(0xe5483f, [pts[2], pts[3], pts[4]], 0.0);
    for (const i of [2, 4, 6, 8]) p.line(0x2a6b2c, 0.55, [pts[0], pts[i]], 0.9);
    p.chain(0x2a6b2c, [[pts[0][0], pts[0][1], 1.4], [pts[1][0], pts[1][1], 0.8]]);
  },
  flag: (p, f) => {
    p.cap(0x8a5a30, -12, -9, 0.7, -12, 23, 0.6);
    p.disc(0xffc933, -12, 23.4, 1);
    const n = 6; const top: Pt[] = []; const bot: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n; const w = Math.sin(f.t * 7 - t * 4 + f.sw) * 1.1 * t;
      top.push([-12.4 - t * 12 - f.tr * 3 * t, 21.6 + w + t * 0.8]); bot.push([-12.4 - t * 11 - f.tr * 3 * t, 14.8 + w + t * 0.5]);
    }
    p.poly(0xe5483f, [...top, ...bot.reverse()]);
    p.poly(0xff7a6e, [top[0], top[2], bot[2], bot[0]], 0.55);
    p.disc(WHITE, -16.6 - f.tr * 1.2, 18.4, 1.6, 0.9);
  },
  umbrella: (p, f) => {
    const c = { x: -15.4, y: 17.6 };
    p.line(0x6e4624, 0.8, [[-10, -9], [c.x, c.y - 1.4]]);
    const col = [0xe5483f, WHITE, 0xe5483f, WHITE, 0xe5483f];
    for (let i = 0; i < 5; i++) {
      const a0 = 0.15 + (i * 2.84) / 5 - 1.42 + 1.57; const a1 = 0.15 + ((i + 1) * 2.84) / 5 - 1.42 + 1.57;
      const r = 11; const pts: Pt[] = [[c.x, c.y - 1.4]];
      for (let j = 0; j <= 3; j++) { const a = a0 + ((a1 - a0) * j) / 3; pts.push([c.x + Math.cos(a) * r * 1.05, c.y - 1.4 + Math.sin(a) * r * 0.62]); }
      p.poly(col[i], pts);
    }
    p.disc(0xffc933, c.x, c.y + 5.6, 0.8);
    void f;
  },
  plates: (p, f) => {
    [[-8.6, 7.6, 3.4], [-9.6, 3.2, 4], [-10, -1.4, 4.2], [-9.6, -5.8, 3.6], [-8.6, -9.6, 2.8]].forEach(([x, y, h], i) => {
      p.tri(i % 2 ? 0xff6a28 : 0xff8a2a, x + 1.6, y + 2.4, x + 1.6, y - 2.4, x - h + wob(f, i, 0.2), y);
      p.tri(0xffc36a, x + 1.6, y + 2.4, x - h * 0.3, y + 0.3, x - h + wob(f, i, 0.2), y, 0.0);
    });
  },
};

// ---- outfit (slot BODY) ----------------------------------------------------------------------------
// Origin: the chest (top of the torso), +y up the body, the neck is around y = 1..3. Half width of the torso: about 8.

export const BODY_ART: Record<string, BackFn> = {
  scarf: (p, f) => {
    p.ell(0xe5483f, 0, 0.4, 8.6, 2.4);
    p.ell(0xff8a78, -1, 1.2, 6.2, 0.8, 0.5);
    for (const x of [-5, -1.6, 1.8, 5.2]) p.line(0xb02a2a, 0.4, [[x, 2], [x + 0.3, -1.4]], 0.5);
    // two short tails flow back (speed) and sway
    const t = f.tr; const sw = f.sw;
    const e1: [number, number] = [-9.6 - t * 6 + sw * 2, -6 + wob(f, 3, 0.5) + f.lift * 2];
    p.chain(0xe5483f, [[-6.6, 0, 1.4], [-8.4 - t * 2, -2 + wob(f, 1, 0.3), 1.3], [(-8.4 + e1[0]) / 2 - 0.4, (-2 + e1[1]) / 2, 1.25], [e1[0], e1[1], 1.1]]);
    p.chain(0xb02a2a, [[-7.2, -0.6, 1.1], [-9.6 - t * 3, -3.4 + wob(f, 2, 0.3), 1]]);
    p.cap(0xffc933, e1[0] - 0.9, e1[1] - 0.2, 0.35, e1[0] + 0.9, e1[1] - 0.2, 0.35, 0.9);
  },
  tie: (p, f) => {
    const w = f.sw * 1.2;
    p.poly(0xe5483f, [[0, 1.6], [2.6, 1.6], [2, 0.4], [-0.4, 0.4]]);
    p.poly(0xe5483f, [[-0.2, 0.6], [2.2, 0.6], [3 + w, -7.4], [1 + w * 0.6, -9.2], [-0.8 + w * 0.3, -7.4]]);
    p.poly(0xb02a2a, [[-0.2, 0.6], [0.8, 0.6], [0.4 + w * 0.3, -8], [-0.8 + w * 0.3, -7.4]], 0.7);
    p.line(0xffc933, 0.6, [[0, -2.8], [2.6 + w * 0.3, -2.8]], 0.9); p.line(0xffc933, 0.6, [[-0.2, -5.2], [2.8 + w * 0.5, -5.2]], 0.9);
  },
  bowtie: (p, f) => {
    const y = 1.4; const w = wob(f, 1, 0.12);
    p.tri(0xff5fa2, 1.2, y, 6.6, y + 3 + w, 6.6, y - 3 - w);
    p.tri(0xff5fa2, 1.2, y, -4.2, y + 3 - w, -4.2, y - 3 + w);
    p.tri(0xc23a77, 1.2, y, 6.6, y - 3, 6.6, y - 1.6, 0.7);
    p.disc(0xe83f8a, 1.2, y, 1.4);
  },
  belt: (p) => {
    p.poly(0x3a2a22, [[-10.2, -5], [10.2, -5], [10.2, -8.2], [-10.2, -8.2]]);
    p.poly(0x5a4034, [[-10.2, -5], [10.2, -5], [10.2, -5.9], [-10.2, -5.9]], 0.8);
    p.poly(0xffc933, [[0, -4.4], [4.4, -4.4], [4.4, -8.8], [0, -8.8]]);
    p.poly(0x3a2a22, [[1, -5.4], [3.4, -5.4], [3.4, -7.8], [1, -7.8]]);
    p.poly(0xffe58a, [[0, -4.4], [1, -4.4], [1, -8.8], [0, -8.8]], 0.7);
  },
  armor: (p) => {
    p.poly(0x8791a3, [[-9.6, 2], [9.6, 2], [9, -5.4], [4, -9.4], [-4, -9.4], [-9, -5.4]]);
    p.poly(0xaab3c2, [[-9.6, 2], [9.6, 2], [9.2, 0], [-9.2, 0]]);
    p.poly(0xd6dde8, [[-8.8, 0.6], [-5, 0.6], [-4.6, -7.4], [-8.4, -5.2]], 0.7);
    p.line(0x6d7688, 0.6, [[0, 1.4], [0, -9]], 0.8);
    for (const [x, y] of [[-6.6, -1.2], [6.6, -1.2], [-4.2, -6.2], [4.2, -6.2]] as Pt[]) p.disc(0xdfe3ee, x, y, 0.7);
    p.poly(0xffc933, [[-1.6, -2.6], [1.6, -2.6], [1.6, -5], [0, -6.2], [-1.6, -5]]);
  },
  shirt: (p) => {
    for (const [y, c] of [[-1, 0xe5483f], [-4.4, 0xe5483f], [-7.8, 0xe5483f]] as [number, number][]) p.cap(c, -7.4, y, 0.95, 7.4, y, 0.95, 0.88);
    p.cap(0xff8a78, -7.4, -0.5, 0.35, 7.4, -0.5, 0.35, 0.5);
  },
  apron: (p, f) => {
    p.poly(0xf2f5ff, [[-6.4, 1.6], [6.4, 1.6], [8.4, -9.6], [-8.4, -9.6]]);
    p.poly(0xdde3f2, [[-6.4, 1.6], [-4.4, 1.6], [-5.6, -9.6], [-8.4, -9.6]], 0.7);
    p.poly(0xdde3f2, [[-3.8, -4.4], [3.8, -4.4], [3.8, -8], [-3.8, -8]]);
    p.line(0xaab3c2, 0.4, [[0, -4.4], [0, -8]], 0.8);
    p.line(0xdde3f2, 0.9, [[-5.4, 1.6], [-3, 4.6]]); p.line(0xdde3f2, 0.9, [[5.4, 1.6], [3, 4.6]]);
    p.chain(0xdde3f2, [[7.2, -2.4, 0.7], [10.2 + f.sw, -3.4, 0.7], [11.6 + f.sw * 2, -6.4, 0.6]]);
  },
  medal: (p, f) => {
    p.poly(0xe5483f, [[-3.4, 3], [-1.2, 3], [2, -1.6], [0, -1.6]]);
    p.poly(0x3f7de8, [[3.4, 3], [1.2, 3], [-2, -1.6], [0, -1.6]]);
    p.disc(0xffc933, 0, -3.4 + wob(f, 0, 0.12), 2.5); p.disc(0xffe58a, -0.5, -2.8, 1.3, 0.85); p.disc(0xe9a419, 0.1, -3.2, 0.7);
  },
  pearls: (p) => {
    for (let i = 0; i <= 8; i++) { const t = (i / 8) * 2 - 1; p.disc(i % 2 ? 0xfff3f6 : WHITE, t * 8, 1.4 + (t * t) * -1.8 + 0.2, 1.1); }
    p.disc(0xff7fb0, 0, -1, 1.5);
  },
  sash: (p) => {
    p.poly(0xe5483f, [[-9.2, 3], [-6, 4], [9.4, -6.8], [7.2, -9.6]]);
    p.poly(0xffc933, [[-8.2, 1.8], [-8.2, 3], [8.8, -8.4], [9.4, -6.8]], 0.0);
    p.line(0xffc933, 0.7, [[-7.2, 2.4], [8.4, -8]], 0.95);
    p.disc(0xffc933, 1, -3, 1.3);
  },
  bandolier: (p) => {
    p.poly(0x6e4624, [[-9, 3], [-6.2, 4], [9.4, -6.8], [7.4, -9.6]]);
    for (let i = 0; i < 5; i++) { const t = (i + 0.5) / 5; p.cap(0xffc933, -7.4 + t * 15.6 - 0.5, 3.4 - t * 11.2 + 0.2, 0.7, -7.4 + t * 15.6 - 0.1, 3.4 - t * 11.2 + 1.2, 0.6); p.disc(0xb86a1f, -7.4 + t * 15.6 - 0.5, 3.4 - t * 11.2 + 0.2, 0.7); }
  },
  overalls: (p) => {
    p.poly(0x3f7de8, [[-5.6, 1], [5.6, 1], [8.6, -9.6], [-8.6, -9.6]]);
    p.poly(0x6aa0f0, [[-5.6, 1], [-3.4, 1], [-5.2, -9.6], [-8.6, -9.6]], 0.6);
    p.poly(0x2c5aa8, [[-3.4, -4.8], [3.4, -4.8], [3.4, -8], [-3.4, -8]]);
    p.line(0x3f7de8, 1.6, [[-4.6, 1], [-3.2, 4.8]]); p.line(0x3f7de8, 1.6, [[4.6, 1], [3.2, 4.8]]);
    p.disc(0xffc933, -4.6, 0.4, 0.9); p.disc(0xffc933, 4.6, 0.4, 0.9);
  },
};

// ---- hands (slot HANDS) ----------------------------------------------------------------------------
// Origin: the hand, +y = along the forearm toward the fingers, +x = to the facing side. The hand disc is about 2.5 units.

export const HAND_ART: Record<string, HandFn> = {
  boxing: (p, _f, back) => {
    const c = back ? 0xb02a2a : 0xe5483f;
    p.disc(c, 0, 0.6, 4.8); p.disc(c, 3, 3.2, 2.1);
    p.ell(0xff8a78, -1.4, 2, 1.6, 2.6, 0.55, 0.4);
    p.poly(0xf2f5ff, [[-3.8, -2.4], [3.8, -2.4], [4.2, -5.2], [-4.2, -5.2]]);
    p.line(0xb02a2a, 0.4, [[-3.6, -3.8], [3.6, -3.8]], 0.7);
  },
  gloves: (p, _f, back) => {
    p.disc(back ? 0xdde3f2 : WHITE, 0, 0.4, 3.5);
    for (const x of [-1.6, 0, 1.6]) p.line(0xaab3c2, 0.35, [[x, 1.6], [x, 3.4]], 0.7);
    p.poly(0xdde3f2, [[-3.3, -1.8], [3.3, -1.8], [4, -4.8], [-4, -4.8]]);
    p.poly(0xaab3c2, [[-4, -3.8], [4, -3.8], [4, -4.8], [-4, -4.8]], 0.8);
  },
  mitts: (p, _f, back) => {
    const c = back ? 0xe5762a : 0xff8a2a;
    p.disc(c, 0, 0.4, 4.2); p.disc(c, 3.2, 1.4, 1.8);
    p.poly(0xffb36a, [[-4.2, -2], [4.2, -2], [4.6, -5.2], [-4.6, -5.2]]);
    for (const y of [-3, -4.4]) p.line(0xe5762a, 0.4, [[-4, y], [4, y]], 0.8);
    p.disc(0xffc933, -1.4, 1.4, 0.7);
  },
  bands: (p) => {
    p.poly(0xe5483f, [[-3.4, -1.6], [3.4, -1.6], [3.4, -3], [-3.4, -3]]);
    p.poly(WHITE, [[-3.5, -3], [3.5, -3], [3.5, -4.2], [-3.5, -4.2]]);
    p.poly(0xe5483f, [[-3.6, -4.2], [3.6, -4.2], [3.6, -5.6], [-3.6, -5.6]]);
  },
  bracelet: (p) => {
    for (const y of [-2.4, -4]) { p.poly(0xffc933, [[-3.2, y], [3.2, y], [3.2, y - 1], [-3.2, y - 1]]); p.line(0xffe58a, 0.4, [[-3, y - 0.2], [3, y - 0.2]], 0.8); }
    p.disc(0x3fcf6b, 1, -2.9, 0.9); p.disc(0xff5fa2, -1.4, -4.5, 0.7);
  },
  claws: (p) => {
    for (const x of [-1.8, 0, 1.8]) { p.tri(0xdfe3ee, x - 0.9, 1.6, x + 0.9, 1.6, x + x * 0.35, 6.4); p.tri(WHITE, x - 0.9, 1.6, x, 1.6, x + x * 0.35, 6.2, 0.6); }
  },
  gauntlet: (p) => {
    p.disc(0x8791a3, 0, 0.4, 3.6);
    p.poly(0xaab3c2, [[-3.6, -1.6], [3.6, -1.6], [4.4, -5.8], [-4.4, -5.8]]);
    p.poly(0xd6dde8, [[-3.6, -1.6], [-1.4, -1.6], [-2, -5.8], [-4.4, -5.8]], 0.7);
    for (const x of [-1.6, 0, 1.6]) p.line(0x6d7688, 0.4, [[x, 1.2], [x, 3.4]], 0.8);
    p.disc(0xffc933, 0, -3.6, 0.8);
  },
  paws: (p, _f, back) => {
    p.disc(back ? 0xe6e0f4 : 0xf3effc, 0, 0.6, 4.2);
    p.disc(0xff9ec1, 0, 0.2, 1.7);
    for (const [x, y] of [[-2.2, 2.8], [0, 3.6], [2.2, 2.8]] as Pt[]) p.disc(0xff9ec1, x, y, 0.85);
  },
};
void DARK;
