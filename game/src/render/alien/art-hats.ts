import { HatFn, Pt, WHITE, band, cone, crown, dm, wob } from './art-kit';

// More hats. Origin: top of the head, +x = facing side, +y = up. Soft parts follow f.sw (swing) and wobble on their own.

const star5 = (cx: number, cy: number, r: number): Pt[] => Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r * 0.45 : r; return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as Pt; });

export const HATS_MORE: Record<string, HatFn> = {
  mohawk: (p, f) => {
    for (let i = -3; i <= 3; i++) {
      const x = i * 2.7; const h = 6.8 + (3 - Math.abs(i)) * 1.9 + wob(f, i, 0.35);
      p.tri(i % 2 ? 0xc2306f : 0xff4f9a, x - 1.9, dm(x) - 0.4, x + 1.9, dm(x) - 0.4, x + f.sw * 1.6 - 0.4, h);
      p.tri(0xff9ac6, x - 1.9, dm(x) - 0.4, x - 0.2, dm(x) - 0.4, x + f.sw * 1.6 - 0.8, h - 0.4, 0.55);
    }
    p.chain(0xc2306f, [[-6.8, dm(-6.8), 0.9], [6.8, dm(6.8), 0.9]]);
  },
  afro: (p, f) => {
    const b = wob(f, 1, 0.25);
    for (const [x, y, r] of [[-7.6, 2.8, 4.8], [7.6, 2.8, 4.8], [-4.6, 7.4, 5.6], [4.6, 7.4, 5.6], [0, 9.4 + b, 6.6]] as [number, number, number][]) p.disc(0x3d2817, x, y, r);
    for (const [x, y, r] of [[-3.4, 11, 2.4], [3.6, 8.6, 2.1], [-7.4, 5.4, 1.6]] as [number, number, number][]) p.disc(0x6a4630, x, y + b, r, 0.8);
  },
  spiky: (p, f) => {
    const sp: [number, number, number, number][] = [[-8, 3, -13, 8], [-5, 5, -8, 13], [-1.6, 6.4, -1.4, 14.4], [2.2, 6.4, 4.8, 14], [5.6, 5, 10.4, 11], [8.2, 2.4, 14, 5.6]];
    p.poly(0xe5483f, [[-9.4, dm(-9.4) - 0.5], [9.4, dm(9.4) - 0.5], [8, 5], [0, 6.6], [-8, 5]]);
    sp.forEach(([x, y, tx, ty], i) => {
      p.tri(i % 2 ? 0xc2302a : 0xff6a58, x - 2.6, y - 2, x + 2.6, y - 1, tx + f.sw * (ty - y) * 0.2, ty + wob(f, i, 0.3));
    });
  },
  pigtails: (p, f) => {
    crown(p, 0x7a4a22, 10.6, 6, -0.7);
    p.ell(0xb07a3e, -3.4, 4.2, 3, 1.6, 0.5, 0.4);
    for (const s of [-1, 1]) {
      const sw = f.sw * (s > 0 ? 1.1 : 0.9);
      p.chain(0x7a4a22, [[s * 10.6, -1.4, 2], [s * 12.4 + sw * 1.4, -6.4, 2.4], [s * 12.6 + sw * 3.6, -12, 2.2], [s * 12 + sw * 6, -17, 1.2]]);
      p.chain(0xb07a3e, [[s * 11.2, -2, 0.7], [s * 12.8 + sw * 1.6, -7, 0.8]], 0.7);
      p.disc(0xff5fa2, s * 10.8, -1.6, 1.4);
    }
  },
  topknot: (p, f) => {
    crown(p, 0x3a2a40, 10.4, 6.2, -0.7);
    p.ell(0x5a4660, -3.4, 4.4, 3, 1.6, 0.5, 0.4);
    p.disc(0x3a2a40, f.sw * 0.8, 10, 3.8);
    p.disc(0x5a4660, -1 + f.sw * 0.8, 11, 1.4, 0.8);
    p.chain(0xff5fa2, [[-2.8, 6.4, 0.5], [2.8, 6.4, 0.5]]);
  },
  knight: (p, f) => {
    crown(p, 0xaeb6c6, 11.2, 9.4, -0.9);
    p.ell(0xd6dde8, -4.2, 5.6, 3, 2.2, 0.55, 0.5);
    p.poly(0x6d7688, [[-11, -0.8], [11, -0.8], [10.6, 1.6], [-10.6, 1.6]]);
    p.poly(0x30344d, [[0.8, 5], [10.2, 5], [10.4, 2.4], [0.6, 2.4]]);
    p.poly(0x30344d, [[3, 1.4], [8, 1.4], [8, 0], [3, 0]], 0);
    p.line(0x6d7688, 0.6, [[0, 9.2], [0, 0.4]], 0.8);
    p.chain(0xe5483f, [[-1, 9, 1.1], [-4 + f.sw * 3, 12.6, 2.2], [-8.6 + f.sw * 6.5, 12.4 + wob(f, 1, 0.5), 2.4], [-12 + f.sw * 8, 10.4, 1.6]]);
  },
  grad: (p, f) => {
    crown(p, 0x30344d, 8.6, 4.4, -0.7);
    p.poly(0x23263a, [[-13, 6.4], [0, 10.2], [13, 6.4], [0, 2.6]]);
    p.poly(0x3a3f5c, [[-13, 6.4], [0, 10.2], [0, 7.6]], 0.8);
    p.disc(0xffd24a, 0, 6.4, 1);
    const sx = 10 + f.sw * 1.2;
    p.line(0xffd24a, 0.55, [[0, 6.4], [9.4, 6.6], [sx, 6.2]]);
    p.chain(0xffc933, [[sx, 6.2, 0.5], [sx + f.sw * 1.8, 2.4, 0.6], [sx + f.sw * 2.6, 0.2, 1.1]]);
  },
  beret: (p, f) => {
    p.ell(0xd9423f, 1.4, 3.2, 10.8, 4.4, 1, 0.1);
    p.ell(0xff7a6e, -2.4, 4.6, 5, 1.8, 0.4, 0.1);
    p.ell(0xa92a2a, 3.8, 1.6, 6.4, 1.4, 0.3, 0.1);
    p.cap(0xa92a2a, 1.2, 7, 0.7, 1.2 + f.sw, 8.4, 0.6);
  },
  sombrero: (p, f) => {
    const brim: [number, number, number][] = [];
    for (let i = 0; i <= 12; i++) { const x = -19 + i * 3.17; brim.push([x, -2.2 + 0.0155 * x * x - 0.8 + wob(f, i, 0.12), 1.15]); }
    p.chain(0xc98f2e, brim);
    p.chain(0xf0c860, brim.map(([x, y]) => [x, y + 0.5, 0.45] as [number, number, number]), 0.9);
    p.poly(0xf0c860, [[-7, -1.6], [7, -1.6], [5, 8.8], [2, 10], [-2, 10], [-5, 8.8]]);
    p.poly(0xffe08a, [[-7, -1.6], [-4.6, -1.6], [-3.4, 9.2], [-5, 8.8]], 0.7);
    p.poly(0xe5483f, [[-6.9, -0.8], [6.9, -0.8], [6.5, 2.6], [-6.5, 2.6]]);
    for (const x of [-4.8, -1.6, 1.6, 4.8]) p.disc(0xffd24a, x, 0.9, 0.6);
  },
  witch: (p, f) => {
    p.chain(0x2a2438, [[-12.4, -0.6, 1.3], [12.4, -0.6, 1.3]]);
    cone(p, 0x3a3250, 8.6, -0.6, 0.6, 19, f.sw * 7 - 5);
    cone(p, 0x554a78, 8.6, -0.6, 0.6, 19, f.sw * 7 - 5, 0, 0.5, 5);
    p.poly(0x8a5ac2, [[-8.7, -0.6], [8.7, -0.6], [7.8, 2.8], [-7.8, 2.8]]);
    p.poly(0xffd24a, [[-2, 0.2], [2, 0.2], [2, 2.2], [-2, 2.2]]);
    p.poly(0x3a3250, [[-1, 0.8], [1, 0.8], [1, 1.6], [-1, 1.6]]);
  },
  antlers: (p, f) => {
    for (const s of [-1, 1]) {
      const w = wob(f, s, 0.2);
      p.chain(0xb38a5a, [[s * 4.6, -0.4, 1.4], [s * 6.2, 4.4, 1.2], [s * 9 + w, 9.4, 1], [s * 10.6 + w, 14, 0.7]]);
      p.chain(0xb38a5a, [[s * 6.4, 5, 0.9], [s * 3.4, 8.6, 0.7]]);
      p.chain(0xb38a5a, [[s * 8.8, 8.6, 0.8], [s * 13.4, 9.6, 0.6]]);
      p.chain(0xd8b88a, [[s * 4.8, 0.4, 0.5], [s * 6.4, 4.6, 0.4]], 0.8);
    }
  },
  unicorn: (p, f) => {
    for (const s of [-1, 1]) p.tri(0xf3effc, s * 8.4, 0, s * 4.6, 1.8, s * 8.4 + s * 0.6, 8);
    for (const s of [-1, 1]) p.tri(0xffa6c8, s * 7.4, 1.4, s * 5.4, 2.4, s * 7.6, 6);
    cone(p, 0xfff0b8, 2.8, -0.4, 1.4, 16.4, f.sw * 0.6);
    for (const [a, b] of [[0.12, 0.26], [0.38, 0.52], [0.64, 0.78]]) cone(p, 0xff8fc4, 2.8, -0.4, 1.4, 16.4, f.sw * 0.6, a, b, 3);
    p.poly(0xff8fc4, star5(-4.2, 4.6, 1.2));
    p.chain(0x8fd9ff, [[-4.8, 0.6, 1.2], [-8.4 + f.sw * 2, 3.6, 1.1], [-9.4 + f.sw * 3.6, 8.2, 0.9]]);
  },
  devil: (p) => {
    for (const s of [-1, 1]) {
      p.chain(0xd8352f, [[s * 5.4, 0.2, 1.9], [s * 6.6, 4, 1.5], [s * 6, 7.6, 0.7]]);
      p.chain(0xff7a6e, [[s * 4.8, 0.6, 0.6], [s * 6, 4, 0.5]], 0.7);
    }
  },
  flowers: (p, f) => {
    p.chain(0x3a8d3c, [[-9.4, dm(-9.4) + 0.6, 0.7], [-4.6, dm(-4.6) + 1.2, 0.7], [0, 1.4, 0.7], [4.6, dm(4.6) + 1.2, 0.7], [9.4, dm(9.4) + 0.6, 0.7]]);
    const cols = [0xff7fb0, 0xffffff, 0xffd24a, 0xff7fb0, 0x8ec6ff];
    [-8.8, -4.4, 0, 4.4, 8.8].forEach((x, i) => {
      const y = dm(x) + 1.7 + wob(f, i, 0.15); const r = i === 2 ? 1.5 : 1.2;
      for (let j = 0; j < 5; j++) { const a = (j / 5) * Math.PI * 2 + i; p.disc(cols[i], x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.82); }
      p.disc(i === 1 ? 0xffc933 : 0xffe066, x, y, r * 0.6);
    });
    p.tri(0x59c25a, -6.4, dm(-6.4) + 1, -8, dm(-8) + 3.4, -5.2, dm(-5.2) + 2.8);
  },
  phones: (p) => {
    const arc: Pt[] = [];
    for (let i = 0; i <= 12; i++) { const th = -1.3 + (2.6 * i) / 12; arc.push([Math.sin(th) * 13.4, -12.2 + Math.cos(th) * 13.4]); }
    p.line(0x30344d, 1.9, arc); p.line(0xe5483f, 0.9, arc);
    for (const s of [-1, 1]) { const x = s * 12.7; const y = -9.4; p.ell(0xe5483f, x, y, 3, 4.6); p.ell(0xff8a78, x - s * 0.5, y + 1, 1.5, 2.8, 0.55); p.ell(0x30344d, x + s * 0.8, y, 1.7, 3.4, 0.65); }
  },
  ribbon: (p, f) => {
    const sw = f.sw * 1.2;
    p.tri(0xff5fa2, -7, 5.2, -13 + sw, 9.4, -13 + sw, 1.2);
    p.tri(0xff5fa2, -7, 5.2, -1 - sw * 0.3, 9.4, -1 - sw * 0.3, 1.2);
    p.tri(0xc23a77, -7, 5.2, -13 + sw, 1.2, -9, 4, 0.7);
    p.tri(0xff9ac6, -7, 5.2, -1, 9.4, -3.4, 5.6, 0.7);
    p.disc(0xe83f8a, -7, 5.2, 1.7);
    p.chain(0xe83f8a, [[-7.4, 4, 0.8], [-8.4 + sw, 0.6, 0.8], [-9 + sw * 1.5, -2.6, 0.6]]);
  },
  tiara: (p) => {
    p.poly(0xffc933, [[-8.2, -1.2], [8.2, -1.2], [7.2, 2.4], [4.6, 5.4], [2.4, 2.8], [0, 7], [-2.4, 2.8], [-4.6, 5.4], [-7.2, 2.4]]);
    p.poly(0xffe58a, [[-8.2, -1.2], [-6, -1.2], [-5.2, 2.6], [-7.2, 2.4]], 0.7);
    p.disc(0xff5fa2, 0, 2.6, 1.2); p.disc(0x6fe3ff, -4.4, 1.4, 0.8); p.disc(0x6fe3ff, 4.4, 1.4, 0.8);
    p.disc(WHITE, 0, 7.1, 0.7); p.disc(WHITE, -4.6, 5.6, 0.55); p.disc(WHITE, 4.6, 5.6, 0.55);
  },
  sailor: (p, f) => {
    crown(p, 0xf2f5ff, 10.8, 7.2, -0.7);
    p.ell(0xdde3f2, 3.6, 4.2, 4, 1.6, 0.6, -0.3);
    band(p, 0x30447a, 10.8, -0.7, 2.6);
    p.line(WHITE, 0.45, [[-9, dm(-9) + 0.9], [-4.6, dm(-4.6) + 1.2], [0, 1.2], [4.6, dm(4.6) + 1.2], [9, dm(9) + 0.9]], 0.85);
    p.disc(0xe5483f, 0, 7.4, 1.6);
    p.chain(0x30447a, [[-10.4, 1, 0.8], [-13.4 + f.sw * 2, -2, 0.8], [-14.4 + f.sw * 4, -6, 0.7]]);
  },
  police: (p) => {
    crown(p, 0x2b3a67, 9.8, 7.4, -0.7);
    p.ell(0x4d5f98, -3.2, 4.6, 3, 1.8, 0.5, 0.5);
    p.chain(0x23263a, [[2.4, -0.4, 1.1], [13.2, -2, 1.3]]);
    p.poly(0x1c2a52, [[-9.8, -0.6], [9.8, -0.6], [9.4, 1.8], [-9.4, 1.8]]);
    p.disc(0xffd24a, 3.4, 4.6, 1.6); p.poly(0xe5a419, star5(3.4, 4.6, 1.3), 1);
  },
  straw: (p, f) => {
    const brim: [number, number, number][] = [];
    for (let i = 0; i <= 10; i++) { const x = -15 + i * 3; brim.push([x, -1.6 + 0.011 * x * x - 0.8 + wob(f, i, 0.1), 1.2]); }
    p.chain(0xe3b94a, brim);
    p.chain(0xf6dc86, brim.map(([x, y]) => [x, y + 0.45, 0.45] as [number, number, number]), 0.9);
    crown(p, 0xf0cf72, 8, 8.6, -1);
    p.ell(0xffe9a0, -3, 5.4, 2.8, 1.8, 0.5, 0.5);
    p.poly(0x2f8f5a, [[-8, -0.6], [8, -0.6], [7.8, 2.4], [-8, 2.4]]);
    p.line(0xd9a441, 0.4, [[-6, 6.2], [6, 6.2]], 0.7); p.line(0xd9a441, 0.4, [[-6.4, 4.4], [6.4, 4.4]], 0.7);
  },
  bucket: (p) => {
    p.poly(0x3f8fd0, [[-10.2, -0.6], [10.2, -0.6], [8.2, 8.2], [-8.2, 8.2]]);
    p.poly(0x6fb6ee, [[-10.2, -0.6], [-7.6, -0.6], [-5.8, 8.2], [-8.2, 8.2]], 0.6);
    p.poly(0x2c6aa0, [[-12.8, -1.8], [12.8, -1.8], [10.2, 0.8], [-10.2, 0.8]]);
    p.ell(0x2c6aa0, 0, 8.2, 8.2, 1.2);
    p.line(WHITE, 0.4, [[-6, 6], [6, 6]], 0.5);
  },
  ushanka: (p, f) => {
    crown(p, 0x6b5a4a, 11.2, 8, -0.9);
    for (const [x, y] of [[-6.4, 6.2], [-2, 8], [3, 7.4], [7, 5.4], [-8, 3], [8.6, 2.6]] as Pt[]) p.disc(0xa08c78, x, y, 2.1, 0.9);
    p.ell(0x8a7660, 0, 1.2, 10.6, 1.8);
    for (const s of [-1, 1]) {
      const sw = f.sw * s * 0.5;
      p.chain(0x6b5a4a, [[s * 10.8, -1, 2.6], [s * 11.6 + sw, -6.4 - wob(f, s, 0.3), 3.2]]);
      p.disc(0xa08c78, s * 11.2 + sw * 0.8, -7.4, 2.2, 0.8);
    }
    p.chain(0x2a2d3c, [[-1.4, 8.2, 0.5], [0, 10 + f.sw, 0.5]]);
  },
};
