import { FaceFn, Pt, WHITE, DARK, wob } from './art-kit';

// More eye-wear and face paint (slot FACE) and lower-face items (slot MOUTH).
// Origin: the head centre. e = the eye positions of the skin. The mouth sits near (2.2, -4.4).

export const FACE_MORE: Record<string, FaceFn> = {
  goggles: (p, e) => {
    const y = 6.2;
    p.poly(0x6e4624, [[-11.4, y - 1.4], [11.4, y - 1.6], [11.4, y + 1.2], [-11.4, y + 1.4]]);
    p.poly(0x8a5a30, [[-11.4, y + 0.4], [11.4, y + 0.2], [11.4, y + 1.2], [-11.4, y + 1.4]], 0.8);
    for (const x of [e.l + 0.4, e.r - 0.4]) { p.disc(0xc9962e, x, y, 3.6); p.disc(0x35c7e8, x, y, 2.6); p.disc(0xbff3ff, x - 0.9, y + 0.9, 1, 0.8); p.ring(0x8a6420, x, y, 3.6, 0.5, 0.6); }
  },
  scouter: (p, e, f) => {
    p.poly(0xff8a2a, [[e.r - 1, e.y + 3], [e.r + 1, e.y + 2], [-3, e.y + 3.6], [-9.4, e.y + 2.4], [-9.4, e.y + 0.8], [-3, e.y + 1.6]]);
    p.ell(0xff8a2a, -8.6, e.y + 1.6, 2.4, 3.8);
    p.ell(0x23263a, -8.8, e.y + 1.6, 1.2, 2.4);
    p.ell(0x35e07a, e.r + 0.6, e.y, 4.4, 3.6, 0.5);
    p.ell(0x9affc4, e.r + 1.4, e.y + 0.8, 2.2, 1.4, 0.55, 0.4);
    p.line(0x1f9e55, 0.5, [[e.r - 2, e.y + 1.6], [e.r + 2.6, e.y - 1.8]], 0.7);
    p.cap(0xaab3c2, e.r + 3, e.y + 3.4, 0.5, e.r + 4.6 + f.sw * 0.8, e.y + 6.8, 0.5);
    p.disc(0xe5483f, e.r + 4.6 + f.sw * 0.8, e.y + 7, 0.9);
  },
  round: (p, e) => {
    for (const x of [e.l, e.r]) { p.disc(0xfff3b0, x, e.y, 3.4, 0.3); p.ring(0xe0a21c, x, e.y, 3.4, 0.8); p.disc(WHITE, x - 1.2, e.y + 1.2, 0.6, 0.7); }
    p.line(0xe0a21c, 0.6, [[e.l + 3.4, e.y + 0.5], [(e.l + e.r) / 2, e.y + 1.5], [e.r - 3.4, e.y + 0.5]]);
    p.line(0xe0a21c, 0.6, [[e.l - 3.3, e.y + 0.7], [e.l - 7.4, e.y + 1.1]]);
  },
  nerd: (p, e) => {
    for (const x of [e.l, e.r]) { p.poly(0x23263a, [[x - 3.8, e.y + 3], [x + 3.8, e.y + 3], [x + 3.8, e.y - 3], [x - 3.8, e.y - 3]]); p.poly(0xdfeaff, [[x - 2.7, e.y + 2], [x + 2.7, e.y + 2], [x + 2.7, e.y - 2], [x - 2.7, e.y - 2]], 0.9); p.tri(WHITE, x - 2.2, e.y + 1.8, x - 0.6, e.y + 1.8, x - 2.2, e.y - 0.2, 0.6); }
    p.poly(0x23263a, [[e.l + 3.8, e.y + 1.4], [e.r - 3.8, e.y + 1.4], [e.r - 3.8, e.y + 0.2], [e.l + 3.8, e.y + 0.2]]);
    p.poly(0xf0e7d2, [[(e.l + e.r) / 2 - 1, e.y + 2], [(e.l + e.r) / 2 + 1, e.y + 2], [(e.l + e.r) / 2 + 1, e.y - 0.4], [(e.l + e.r) / 2 - 1, e.y - 0.4]]);
    p.line(0x23263a, 0.9, [[e.l - 3.8, e.y + 1.4], [e.l - 8, e.y + 1.8]]);
  },
  facepaint: (p, e) => {
    for (const x of [e.l, e.r]) for (const d of [-1, 0, 1]) p.poly(0x23263a, [[x - 1.9 + d * 1.5, e.y - 2.8], [x - 0.7 + d * 1.5, e.y - 2.8], [x + 0.5 + d * 1.5, e.y - 5.4], [x - 0.7 + d * 1.5, e.y - 5.4]], 0.92);
  },
  warpaint: (p, e) => {
    for (const s of [0, 1]) {
      const x = s ? e.r + 2.2 : e.l - 2.2; const sd = s ? 1 : -1;
      for (const d of [-1.6, 0, 1.6]) p.poly(0xe5483f, [[x + d - 0.6, e.y - 1.2 - 0.8], [x + d + 0.7, e.y - 1.2 - 0.8], [x + d + 2.2 * sd + 0.7, e.y - 6.4], [x + d + 2.2 * sd - 0.6, e.y - 6.4]]);
      p.disc(WHITE, x + sd * 2.6, e.y - 7.4, 0.55); p.disc(WHITE, x + sd * 0.4, e.y - 8, 0.55);
    }
  },
  blush: (p, e) => {
    for (const x of [e.l - 0.6, e.r + 0.6]) { p.ell(0xff6f8f, x, e.y - 3.4, 2.4, 1.4, 0.55); p.ell(0xffb3c6, x - 0.4, e.y - 3.1, 1.2, 0.5, 0.5); }
  },
  scar: (p, e) => {
    const x = e.r + 0.4;
    p.poly(0xd9606c, [[x - 0.5, e.y + 5], [x + 0.7, e.y + 4.8], [x + 2.4, e.y - 4.6], [x + 1.2, e.y - 4.8]]);
    p.poly(0xffb3b3, [[x - 0.1, e.y + 4.6], [x + 0.3, e.y + 4.5], [x + 1.7, e.y - 4.2], [x + 1.4, e.y - 4.3]], 0.8);
    for (const y of [3, 0.2, -2.6]) p.poly(0xd9606c, [[x - 1.5 + (3 - y) * -0.1, e.y + y + 0.4], [x + 3 + (3 - y) * -0.1, e.y + y], [x + 3, e.y + y - 0.6], [x - 1.5, e.y + y - 0.2]], 0.9);
  },
  bandage: (p, e) => {
    const x = e.r + 0.8; const y = e.y - 4.2;
    for (const a of [0.6, -0.6]) p.ell(0xf0c89a, x, y, 4.6, 1.5, 1, a, 10);
    for (const a of [0.6, -0.6]) p.ell(0xffe0bd, x, y + 0.3, 3.4, 0.5, 0.7, a, 10);
    p.disc(0xd9a874, x, y, 1.2);
  },
};

const MX = 2.2; const MY = -4.8;

export const MOUTH_ART: Record<string, FaceFn> = {
  handlebar: (p, _e, f) => {
    for (const s of [-1, 1]) {
      const w = wob(f, s, 0.2);
      p.chain(0x23263a, [[MX, MY + 1.1, 1], [MX + s * 3, MY + 0.3, 1.1], [MX + s * 6, MY + 0.9, 0.9], [MX + s * 7.6, MY + 2.6 + w, 0.7], [MX + s * 6.8, MY + 4.2 + w, 0.45]]);
    }
    p.disc(0x4a4f66, MX - 1, MY + 1.3, 0.5, 0.7);
  },
  beard: (p, _e, f) => {
    const sw = f.sw * 1.2 + wob(f, 1, 0.25);
    p.poly(0x6e4a2a, [[-10.4, -2.6], [-9.6, -8], [-6, -12.2], [-1, -14.4 - Math.abs(sw) * 0.4], [4 + sw, -15.6], [8.4, -12], [10.6, -7.4], [10.6, -2.4], [7, -3.8], [MX + 3.4, -3.4], [MX - 3.4, -3.4], [-7, -3.6]]);
    p.poly(0x93663a, [[-10.4, -2.6], [-9.6, -8], [-7.2, -10.6], [-7.2, -5], [-7, -3.6]], 0.7);
    p.line(0x23263a, 0.9, [[MX - 1.8, MY - 0.4], [MX, MY - 1.1], [MX + 1.8, MY - 0.4]]);
  },
  goatee: (p, _e, f) => {
    const s = f.sw * 1.2 + wob(f, 2, 0.2);
    p.poly(0x3d2817, [[MX - 2.4, -6.4], [MX + 2.4, -6.4], [MX + 1.6 + s, -11.8], [MX + s * 0.6, -12.6], [MX - 1.6 + s, -11.8]]);
    p.poly(0x6a4630, [[MX - 2.4, -6.4], [MX - 0.8, -6.4], [MX - 0.8 + s * 0.4, -11], [MX - 1.6 + s, -11.4]], 0.7);
    p.cap(0x3d2817, MX - 1.8, MY + 1.7, 0.45, MX + 1.8, MY + 1.7, 0.45);
  },
  bandana: (p, _e, f) => {
    p.poly(0xe5483f, [[-10.8, -2.6], [10.8, -2.6], [9.8, -8.4], [4, -12.8], [0, -13.4], [-4, -12.8], [-9.8, -8.4]]);
    p.poly(0xb02a2a, [[-10.8, -2.6], [10.8, -2.6], [10.6, -3.8], [-10.6, -3.8]], 0.7);
    for (const [x, y] of [[-6, -6], [-1.6, -8.4], [3.4, -6.2], [7.2, -9], [0.6, -11.6], [-5.8, -10.4]] as Pt[]) p.disc(WHITE, x, y, 0.75, 0.9);
    p.chain(0xe5483f, [[-10.4, -3.4, 1.2], [-13.6 + f.sw * 2, -4.8, 1.4], [-16 + f.sw * 4, -8.4 + wob(f, 1, 0.4), 1.2]]);
    p.chain(0xb02a2a, [[-10.6, -4.4, 1], [-13.4 + f.sw * 2, -7.4, 1.2], [-14.8 + f.sw * 4, -11.2 + wob(f, 2, 0.4), 1]]);
  },
  ninja: (p, _e, f) => {
    p.poly(0x23263a, [[-11, -0.6], [11, -0.6], [10.2, -8], [4, -12.8], [-4, -12.8], [-10.2, -8]]);
    p.poly(0x3a3f5c, [[-11, -0.6], [-8, -0.6], [-7.6, -9.6], [-10.2, -8]], 0.7);
    p.line(0x4a4f66, 0.5, [[-10.6, -2.2], [10.6, -2.2]], 0.6);
    p.chain(0x23263a, [[-10.4, -1.6, 1.2], [-13.6 + f.sw * 2, -2.6, 1.3], [-17 + f.sw * 4.6, -5.6 + wob(f, 1, 0.4), 1.1]]);
  },
  surgical: (p) => {
    p.poly(0x9ad7f0, [[-9.4, -2.4], [10, -2.4], [8.6, -9.8], [3.4, -12], [-3.2, -12], [-8, -9.8]]);
    p.poly(0xc9ecfa, [[-9.4, -2.4], [-6, -2.4], [-4.8, -11.4], [-8, -9.8]], 0.7);
    for (const y of [-5, -7.4, -9.8]) p.line(0x6bb4d6, 0.45, [[-8.2 + (y + 5) * 0.2, y], [8.2 - (y + 5) * -0.1, y]], 0.8);
    p.line(0xdfeaff, 0.5, [[-9.4, -2.8], [-12.4, -0.2]], 0.9);
  },
  tongue: (p, _e, f) => {
    const w = wob(f, 3, 0.25);
    p.cap(0xff6f8f, MX, MY - 0.4, 1.7, MX + 0.4 + w, MY - 3.8, 1.8);
    p.line(0xd8456a, 0.4, [[MX, MY - 0.8], [MX + 0.4 + w, MY - 4]], 0.8);
    p.cap(0x8a2a46, MX - 1.6, MY + 0.2, 0.4, MX + 1.6, MY + 0.2, 0.4, 0.9);
  },
  cigar: (p, _e, f) => {
    p.cap(0x8a5a30, MX + 1, MY + 0.2, 0.9, MX + 8.8, MY + 1.6, 0.9);
    p.cap(0xb5804a, MX + 1, MY + 0.8, 0.3, MX + 8.4, MY + 2, 0.3, 0.7);
    p.disc(0xff8a2a, MX + 9.4, MY + 1.7, 0.85); p.disc(0xffe066, MX + 9.6, MY + 1.8, 0.4);
    for (let i = 0; i < 3; i++) { const t = (f.t * 0.8 + i / 3) % 1; p.disc(0xdfe3ee, MX + 9.6 + Math.sin(t * 5 + i) * 1.4 + f.sw, MY + 2.4 + t * 8, 0.6 + t * 1.2, 0.45 * (1 - t)); }
  },
  lips: (p) => {
    p.ell(0xe5283a, MX, MY, 2.5, 0.9);
    p.ell(0xc41c2e, MX, MY - 0.7, 2.3, 0.7);
    p.disc(WHITE, MX - 1, MY + 0.2, 0.3, 0.75);
  },
  vamp: (p) => {
    for (const s of [-1, 1]) p.tri(WHITE, MX + s * 1.9, MY + 0.4, MX + s * 0.7, MY + 0.4, MX + s * 1.3, MY - 1.8);
    p.line(DARK, 0.5, [[MX - 2.5, MY + 0.5], [MX + 2.5, MY + 0.5]], 0.7);
  },
};
