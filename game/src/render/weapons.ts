import type Phaser from 'phaser';
import { S6, TURRET, WEAPONS, type WeaponId } from '../sim/constants';
import { solidAt, type MapData } from '../sim/map';
import type { Bullet, Player } from '../sim/world';
import { CanvasGfx, type Gfx } from './alien/gfx';
import { finishById } from '../loot/finishes';
import { drawDecal } from './finish-art';

type Graphics = Phaser.GameObjects.Graphics;
// Art dimensions and tints: not in sources: chosen.
/** Art of a weapon id; an id this build does not know draws as a pistol instead of crashing the frame. */
export function artOf(kind: WeaponId): { color: number; tip: number; center: number } {
  return WEAPON_ART[kind] ?? WEAPON_ART.pistol;
}

export const WEAPON_ART: Record<WeaponId, { color: number; tip: number; center: number }> = {
  pistol:  { color: 0xffcc68, tip: 16, center: 5 },
  shotgun: { color: 0xff9877, tip: 27, center: 9 },
  sniper:  { color: 0x7deaff, tip: 44, center: 12 },
  uzi:     { color: 0xb2ff97, tip: 16, center: 4 },
  minigun: { color: 0xffd572, tip: 35, center: 9 },
  rocket:  { color: 0xffa75d, tip: 33, center: 8 },
  grenade: { color: 0xb9eb68, tip: 7, center: 1 },
  sword:   { color: 0xbfc4ff, tip: 44, center: 18 },
  spear:   { color: 0x75f3e8, tip: 68, center: 25 },
  chainsaw: { color: 0xff8c38, tip: 48, center: 18 },
  hammer: { color: 0xffc053, tip: 48, center: 22 },
  swordShield: { color: 0x67ccff, tip: 42, center: 15 },
  // S6 weapons (approved concept sheet). color = accent and pop-up text; tip = far end; center = middle of the art.
  club: { color: 0xd9a066, tip: 66, center: 28 },
  charm: { color: 0x75ec9e, tip: 36, center: 16 },
  phalanx: { color: 0xffcf6e, tip: 74, center: 30 },
  venom: { color: 0x8fdc4a, tip: 18, center: 8 },
  axe: { color: 0xff7a5c, tip: 63, center: 24 },
  flail: { color: 0xc9cde0, tip: 16, center: 6 },
  storm: { color: 0x7deaff, tip: 72, center: 29 },
  summoner: { color: 0xb9a6ff, tip: 66, center: 26 },
  halberd: { color: 0x67ccff, tip: 100, center: 42 },
  crossbow: { color: 0xff9877, tip: 38, center: 14 },
  // Pair guns, rifle and turret (not on the approved concept sheet yet: first-pass art).
  akimbo: { color: 0xffcc68, tip: 16, center: 5 },
  akimboUzi: { color: 0xb2ff97, tip: 16, center: 4 },
  m4: { color: 0x9fd0ff, tip: 46, center: 12 },
  turret: { color: 0xff7aa8, tip: 26, center: 8 },
};

/** Half width (px) of the dark outline under the S6 weapon parts (concept sheet: 4.6 px stroke painted under the fill). */
const OUTLINE = 2.3;
const shapes = new Map<string, { pts: number[]; corners: number[] }>();
/** A small SVG path subset (M L H V Q Z, absolute and relative) flattened to a polygon. `corners` = indices of sharp vertices. */
export function svgShape(d: string): { pts: number[]; corners: number[] } {
  const hit = shapes.get(d);
  if (hit) return hit;
  const tok = d.match(/[MLHVQZmlhvqz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const pts: number[] = [], corners: number[] = [];
  let i = 0, cmd = 'M', x = 0, y = 0;
  const num = () => Number(tok[i++]);
  const corner = (px: number, py: number) => { corners.push(pts.length); pts.push(px, py); };
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': case 'L': x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); corner(x, y); cmd = rel ? 'l' : 'L'; break;
      case 'H': x = (rel ? x : 0) + num(); corner(x, y); break;
      case 'V': y = (rel ? y : 0) + num(); corner(x, y); break;
      case 'Q': {
        const cx = (rel ? x : 0) + num(), cy = (rel ? y : 0) + num();
        const ex = (rel ? x : 0) + num(), ey = (rel ? y : 0) + num();
        for (let k = 1; k <= 6; k++) {
          const t = k / 6, m = 1 - t;
          const px = m * m * x + 2 * m * t * cx + t * t * ex, py = m * m * y + 2 * m * t * cy + t * t * ey;
          if (k === 6) corner(px, py); else pts.push(px, py);
        }
        x = ex; y = ey; break;
      }
      case 'Z': if (i < tok.length && !/[A-Za-z]/.test(tok[i])) i++; break;
      default: i++;
    }
  }
  const out = { pts, corners };
  shapes.set(d, out);
  return out;
}

/** The Phalanx round bronze shield with an eye boss, centred on (x, y). */
export function drawPhalanxShield(g: Gfx, x: number, y: number, scale = 1, white = false, flip = 1): void {
  const c = (v: number) => white ? 0xffffff : v, edge = white ? 0xffffff : 0x100f20;
  const disc = (r: number, color: number, dx = 0, dy = 0) => { g.fillStyle(color, 1); g.fillCircle(x + dx * scale, y + dy * flip * scale, r * scale); };
  disc(13.5 + OUTLINE, edge); disc(13.5, c(0xc97a2e)); disc(10.5, c(0xe8a948)); disc(8.2, c(0xffcf6e));
  const eye = svgShape('M-6.5,0 Q0,-6.5 6.5,0 Q0,6.5 -6.5,0Z').pts;
  const trace = () => {
    g.beginPath(); g.moveTo(x + eye[0] * scale, y + eye[1] * flip * scale);
    for (let i = 2; i < eye.length; i += 2) g.lineTo(x + eye[i] * scale, y + eye[i + 1] * flip * scale);
    g.closePath();
  };
  g.lineStyle(OUTLINE * 2 * scale, edge, 1); trace(); g.strokePath();
  g.fillStyle(c(0xfff8e5), 1); trace(); g.fillPath();
  disc(2.9, edge); disc(1, c(0xffffff), -0.8, -0.8);
}

/** The flail's spiked steel ball (8 spikes), centred on (x, y), turned by `rot`. */
export function drawFlailBall(g: Gfx, x: number, y: number, rot: number, scale = 1, white = false, flip = 1): void {
  const edge = white ? 0xffffff : 0x100f20, c = (v: number) => white ? 0xffffff : v;
  const spike = (color: number, grow: number) => {
    g.fillStyle(color, 1);
    for (let i = 0; i < 8; i++) {
      const a = rot + i * Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
      g.fillTriangle(x + (ca * 7 - sa * (3 + grow)) * scale, y + (sa * 7 + ca * (3 + grow)) * scale,
        x + ca * (15 + grow * 1.6) * scale, y + sa * (15 + grow * 1.6) * scale,
        x + (ca * 7 + sa * (3 + grow)) * scale, y + (sa * 7 - ca * (3 + grow)) * scale);
    }
  };
  spike(edge, OUTLINE); spike(c(0xc9cde0), 0);
  g.fillStyle(edge, 1); g.fillCircle(x, y, (9 + OUTLINE) * scale);
  g.fillStyle(c(0x41455d), 1); g.fillCircle(x, y, 9 * scale);
  g.fillStyle(c(0x7d83a6), 1); g.fillCircle(x - 2.5 * scale, y - 2.5 * flip * scale, 3 * scale);
  g.fillStyle(c(0xffffff), 1); g.fillCircle(x - 3.2 * scale, y - 3.4 * flip * scale, 1.3 * scale);
}

/** Same vector silhouettes on a grip, a pickup, and a discarded spinning weapon.
 * `motion`: chainsaw chain phase; crossbow 1 = unloaded; flail 1 = the ball is out whirling.
 * `held`: drawn in a fighter's hand (the Phalanx shield then goes to the off hand). */
export function drawWeapon(g: Gfx, kind: WeaponId, x: number, y: number, a: number, scale = 1, flip = 1, white = false, finishId?: string, motion = 0, held = false): void {
  const c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  const finish = white ? undefined : finishById(finishId);
  const accent = white ? 0xffffff : finish?.trim ?? artOf(kind).color;
  const edge = white ? 0xffffff : 0x100f20;
  const metal = white ? 0xffffff : finish?.base ?? 0x41455d;
  const shade = white ? 0xffffff : finish?.shadow ?? 0x292a3d;
  const enamel = finish?.base ?? accent;
  const point = (u: number, v: number) => ({ x: x + c * u - s * v * flip, y: y + s * u + c * v * flip });
  const poly = (color: number, coords: number[]) => {
    g.fillStyle(color, 1);
    const first = point(coords[0], coords[1]);
    g.beginPath(); g.moveTo(first.x, first.y);
    for (let i = 2; i < coords.length; i += 2) {
      const q = point(coords[i], coords[i + 1]); g.lineTo(q.x, q.y);
    }
    g.closePath(); g.fillPath();
  };
  const box = (color: number, x0: number, y0: number, w: number, h: number) => poly(color, [x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h]);
  const circle = (color: number, u: number, v: number, r: number) => {
    const q = point(u, v); g.fillStyle(color, 1); g.fillCircle(q.x, q.y, r * scale);
  };
  const decal = (u: number, v: number, w: number, h: number) => {
    if (finish) drawDecal(finish, u, v, w, h, poly, circle);
  };
  const panel = (u: number, v: number, w: number, h: number) => {
    box(metal, u, v, w, h);
    decal(u, v, w, h);
  };
  switch (kind) {
    case 'chainsaw': {
      const steel = white ? edge : 0xe2eafa;
      // The chain advances only while the holder attacks.
      box(edge,10,-8,31,16); circle(edge,40,0,8);
      box(steel,11,-5.5,29,11); circle(steel,40,0,5.5);
      box(shade,18,-2,21,4); circle(shade,40,0,2);
      for (let n=0; n<5; n++) {
        const u = 15+n*5+(motion*42%5);
        poly(edge,[u,-7,u+2,-10,u+4,-7]);
        poly(edge,[55-u,7,57-u,10,59-u,7]);
      }
      box(edge,-13,-6,14,13); box(metal,-10,-3,7,7);
      poly(edge,[-5,10,-5,-10,2,-13,16,-13,20,-6,20,10]);
      box(enamel,-3,-9,20,16); decal(-3,-9,20,16);
      box(edge,2,-17,12,4); box(edge,0,-15,4,7); box(edge,12,-15,4,7);
      for(let u=0;u<10;u+=4) box(shade,u,-5,2,8);
      circle(steel,14,3,2);
      break;
    }
    case 'hammer':
      box(edge,-9,-4,45,8); box(accent,-6,-1.7,40,3.4);
      box(edge,-9,-6,5,12);
      poly(edge,[21,-17,26,-21,44,-21,49,-16,49,16,44,21,26,21,21,17]);
      panel(24,-15,22,30);
      box(accent,25,-18,20,6); box(accent,25,12,20,6);
      poly(white?edge:0xfff2bc,[37,-10,28,1,34,1,32,10,42,-2,36,-2]);
      break;
    case 'pistol':
      poly(edge, [-7,-6,16,-6,16,3,4,3,2,13,-6,13,-4,3,-7,3]);
      panel(-5,-4,19,5); box(accent,8,-4,6,2);
      break;
    case 'shotgun':
      poly(edge, [-13,-6,27,-6,27,5,5,5,2,11,-6,11,-5,5,-13,9]);
      panel(-11,-4,36,5); box(accent,8,1,14,5);
      box(shade,11,2,2,3); box(shade,16,2,2,3); box(shade,21,2,1.5,3);
      break;
    case 'sniper':
      poly(edge, [-20,-4,7,-4,7,-2,39,-2,39,-4,44,-4,44,3,10,3,5,6,1,12,-5,12,-4,5,-19,8]);
      panel(-16,-2,55,3); box(edge,-4,-12,20,6);
      box(metal,-3,-11,18,3); box(accent,12,-12,4,5); box(accent,40,-3,3,3);
      break;
    case 'uzi':
      poly(edge, [-10,-8,13,-8,13,-3,16,-3,16,2,9,2,9,15,1,15,1,5,-8,5]);
      panel(-8,-6,19,7); box(accent,2,-5,8,3); box(shade,3,4,4,9);
      break;
    case 'akimbo':
    case 'akimboUzi': {
      // Loose pair (pickup and icons): the back gun is offset up and behind; held pairs draw two single guns.
      const one = kind === 'akimbo' ? 'pistol' : 'uzi';
      const back = point(-5, -9);
      drawWeapon(g, one, back.x, back.y, a, scale, flip, white, finishId, motion, held);
      drawWeapon(g, one, x, y, a, scale, flip, white, finishId, motion, held);
      break;
    }
    case 'm4':
      // Stock, receiver with a carry rail, magazine, handguard and a thin barrel.
      poly(edge, [-22,-6,-8,-6,-6,-9,24,-9,24,-4,40,-4,40,1,24,1,22,4,10,4,10,14,3,14,3,4,-3,4,-3,12,-10,12,-9,4,-22,6]);
      panel(-19,-4,12,6); panel(-5,-7,27,6);
      box(shade,4,3,5,10); box(accent,8,-7,14,2.5); box(metal,24,-2.5,15,2);
      box(edge,-1,-13,14,4); box(accent,0,-12,12,2);
      break;
    case 'turret':
      // Folded turret: tripod legs, a box body with a status light and a short barrel.
      poly(edge,[-12,16,-3,0,3,0,12,16,8,17,0,5,-8,17]);
      box(edge,-10,-12,22,14); panel(-8,-10,18,10);
      box(edge,10,-8,16,6); box(metal,11,-6.5,14,3);
      circle(white ? edge : accent,-2,-5,2.6);
      break;
    case 'minigun':
      circle(edge,2,8,12); circle(metal,2,8,9); circle(accent,2,8,5); circle(shade,2,8,2);
      box(edge,-14,-10,29,15); panel(-11,-8,24,6); box(accent,-10,-7,3,10);
      box(edge,12,-8,23,12); box(metal,13,-6,21,2); box(metal,13,-1,21,2);
      box(accent,28,-9,4,14);
      break;
    case 'rocket':
      poly(edge, [-18,-10,-10,-7,19,-7,24,-11,33,-11,33,10,23,10,18,6,4,6,1,13,-6,13,-4,6,-11,6,-18,10]);
      panel(-13,-5,38,8); box(accent,5,-6,5,11); box(accent,24,-8,6,13); box(shade,29,-7,3,12);
      break;
    case 'grenade':
      circle(edge,1,1,8.5); circle(accent,1,1,6.5); circle(shade,1,2,4.7);
      box(edge,-4,-12,10,6); box(metal,-3,-11,8,3); circle(accent,7,-8,2.5);
      break;
    case 'swordShield':
    case 'sword':
      poly(edge, [-9,-3,4,-3,4,-9,9,-9,9,-5,36,-5,44,0,36,5,9,5,9,9,4,9,4,3,-9,3]);
      poly(enamel, [9,-3,35,-3,42,0,35,3,9,3]);
      if (finish) decal(9,-3,26,6);
      else poly(0xffffff, [10,-2,35,-2,40,0,10,0]);
      box(finish?.trim ?? 0xffcb6b,5,-7,3,14); box(metal,-8,-2,11,4);
      if (kind === 'swordShield') {
        // A rim, inset blue face and raised boss keep the shield readable at pickup size.
        poly(edge,[-15,-5,-3,-10,10,-5,9,9,5,15,-3,21,-11,15,-15,8]);
        poly(accent,[-12,-3,-3,-7,7,-3,6,8,3,13,-3,17,-9,12,-12,7]);
        poly(metal,[-9,-1,-3,-4,4,-1,3,8,-3,13,-8,8]);
        poly(white?edge:0xffe197,[-3,-2,2,4,-3,10,-8,4]);
      }
      break;
    default: {
      // S6 weapons: ported from the approved concept sheet (context/10-build/league/weapon-concepts).
      // The same local space as the hammer: grip at (0,0), the weapon points along +u, 2.3 px dark outline under every part.
      const col = (c: number) => white ? 0xffffff : c;
      const trace = (pts: readonly number[]) => {
        const f = point(pts[0], pts[1]);
        g.beginPath(); g.moveTo(f.x, f.y);
        for (let i = 2; i < pts.length; i += 2) { const q = point(pts[i], pts[i + 1]); g.lineTo(q.x, q.y); }
        g.closePath();
      };
      /** Outlined shape (SVG paint-order stroke): a round-joined dark stroke, then the fill. */
      const O = (d: string | number[], fill: number) => {
        const sh = typeof d === 'string' ? svgShape(d) : { pts: d, corners: d.map((_, i) => i).filter(i => i % 2 === 0) };
        g.lineStyle(OUTLINE * 2 * scale, edge, 1); trace(sh.pts); g.strokePath();
        g.fillStyle(edge, 1);
        for (const i of sh.corners) { const q = point(sh.pts[i], sh.pts[i + 1]); g.fillCircle(q.x, q.y, OUTLINE * scale); }
        poly(col(fill), sh.pts);
      };
      const F = (d: string | number[], fill: number) => poly(col(fill), typeof d === 'string' ? svgShape(d).pts : d);
      const R = (u: number, v: number, w: number, h: number) => [u, v, u + w, v, u + w, v + h, u, v + h];
      const OC = (u: number, v: number, r: number, fill: number) => { circle(edge, u, v, r + OUTLINE); circle(col(fill), u, v, r); };
      const C = (u: number, v: number, r: number, fill: number) => circle(col(fill), u, v, r);
      const line = (w: number, color: number, u0: number, v0: number, u1: number, v1: number) => {
        const p0 = point(u0, v0), p1 = point(u1, v1); g.lineStyle(w * scale, col(color), 1); g.lineBetween(p0.x, p0.y, p1.x, p1.y);
      };
      const wood = col(finish?.base ?? 0x8a5a33), woodL = col(0xb47b4a), woodD = col(0x5e3a1f);
      const steel = 0xe2eafa, metalC = metal;
      switch (kind) {
        case 'club':
          // Brute Club: a knotted log with steel studs and a gold collar.
          O(R(-10,-3,26,6), 0x5e3a1f); F(R(-6,-3.4,3,6.8), 0xffcb6b); F(R(2,-3.4,3,6.8), 0xffcb6b);
          O('M14,-5 L48,-12 Q66,-14 66,0 Q66,14 48,12 L14,5Z', wood);
          F('M18,-3 L48,-9 Q60,-10 62,-3 Q52,-6 20,0Z', woodL);
          F('M26,3 Q31,6.5 36,3 L36,5 Q31,8.5 26,5Z', woodD);
          for (const [u, v] of [[40,-9],[54,-9],[60,3],[46,7],[33,-6]]) OC(u, v, 2.6, 0xc9cde0);
          O(R(12,-7,4,14), accent === WEAPON_ART.club.color ? 0xffcb6b : accent);
          decal(-8,-2,22,4);
          break;
        case 'charm':
          // Mender's Charm: a gold-rimmed green medallion with a white cross and two leaves.
          // A finish recolours the cord, the rim and the leaves (and adds its motif on the cord).
          O(R(-3,-2.2,13,4.4), finish?.base ?? 0xffcb6b); decal(-2,-1.4,11,2.8);
          O('M27,-8 q8,-6 9,2 q-6,2 -9,-2Z', accent); O('M27,8 q8,6 9,-2 q-6,-2 -9,2Z', accent);
          OC(19,0,10.5, finish?.trim ?? 0xffd657); C(19,0,7.4, 0x2f9b62); C(19,0,6, 0x75ec9e);
          F('M17,-5h4v3.2h3.2v3.6h-3.2v3.2h-4v-3.2h-3.2v-3.6h3.2Z', 0xf5fff8);
          break;
        case 'phalanx':
          // Phalanx Spear. A held spear leaves the round shield to the off hand (fighter.ts draws it there).
          if (!held) drawPhalanxShield(g, point(6, 10).x, point(6, 10).y, scale, white, flip);
          O(R(-14,-2.4,70,4.8), wood); F(R(-12,-0.8,66,1.6), woodL);
          O(R(-13,-4,5,8), 0xe8a948); O(R(44,-4,6,8), 0xe8a948);
          O('M48,-8 Q60,-6 74,0 Q60,6 48,8 Q51,0 48,-8Z', accent === WEAPON_ART.phalanx.color ? 0xffcf6e : accent);
          F('M51,-5 Q61,-4 70,0 L51,0Z', 0xfff4cf);
          decal(-8,-2,30,4);
          break;
        case 'storm':
          // Storm Staff: dark rod, gold prongs holding a cyan crystal that crackles.
          O(R(-14,-2.3,62,4.6), finish?.base ?? 0x3c3470); F(R(-12,-0.8,58,1.6), 0x6b5fb8);
          O(R(-13,-3.8,5,7.6), 0xffd657); O(R(40,-4,6,8), 0xffd657);
          O('M46,-3 Q50,-12 60,-12 Q53,-8 54,-3Z', 0xffd657); O('M46,3 Q50,12 60,12 Q53,8 54,3Z', 0xffd657);
          O('M52,0 L60,-7 L72,0 L60,7Z', accent); F('M55,0 L60,-4.5 L67,0Z', 0xe9fdff);
          line(1.6, 0xe9fdff, 74,-5, 77,-7); line(1.6, 0xe9fdff, 75,4, 78,6); line(1.6, 0xe9fdff, 77,0, 80,0);
          decal(-8,-1.5,40,3);
          break;
        case 'summoner':
          // Summoner Staff: plum rod, gold crook and a violet eye orb.
          O(R(-14,-2.3,60,4.6), finish?.base ?? 0x4a2a3a); F(R(-12,-0.8,56,1.6), 0x7a4a5e);
          O(R(-13,-3.8,5,7.6), 0xb9a6ff); O(R(38,-4,5,8), 0xb9a6ff);
          O('M43,-4 Q48,-16 62,-14 Q70,-11 68,-2 Q64,-9 58,-9 Q50,-8 49,-3Z', 0xffd657);
          OC(58,3,7.5, 0x8f6bff); C(58,3,5.6, accent);
          F('M53.5,3 Q58,-1 62.5,3 Q58,7 53.5,3Z', 0xffffff); C(58,3,1.6, 0x100f20);
          decal(-8,-1.5,40,3);
          break;
        case 'venom':
          // Venom Powder: a tied leather pouch with green powder puffing out.
          O('M2,-3 Q-4,4 -2,12 Q6,22 16,16 Q22,8 15,-3Z', wood); F('M4,1 Q0,7 1,12 Q5,16 9,15 Q3,9 6,1Z', woodL);
          O('M1,-6 L16,-6 L15,-2 L2,-2Z', 0xffd657); O('M5,-6 Q3,-12 8,-14 Q13,-12 11,-6Z', accent === WEAPON_ART.venom.color ? 0x8fdc4a : accent);
          C(7,-15,1.6, 0xd6ffb8); C(12,-17,1.2, 0xd6ffb8); C(3,-18,1, 0xd6ffb8);
          O('M9,4 Q12,7 9,11 Q6,7 9,4Z', 0xb2ff97);
          break;
        case 'axe':
          // Battle Axe: a straight haft and a classic bearded crescent head; the edge leads the chop (+v).
          O(R(-14,-2.6,68,5.2), wood); F(R(-12,-1,64,1.6), woodL);
          O(R(-14,-3.8,5,7.6), accent); O(R(-1,-3.4,4,6.8), accent);
          O('M44,-5 L48,-13 L52,-5Z', metalC);
          O('M42,3 Q40,13 31,22 Q44,33 63,23 Q55,15 54,3Z', steel);
          F('M35,21.5 Q45,29 59,22.5 Q57,20.5 55,19 Q45,25 37,19Z', 0xffffff);
          F('M44,5 L52,5 Q52,11 55,16 Q47,19 41,16 Q43,11 44,5Z', 0xbfc8dc);
          O(R(41,-5.5,13,11), metalC); C(47.5,0,1.8, 0xc9cde0);
          decal(-8,-1.5,30,3);
          break;
        case 'halberd':
          // Halberd: the longest pole, an axe blade (+v), a spike tip and a back hook (-v) that pulls rivals in.
          O(R(-16,-2.3,90,4.6), wood); F(R(-14,-0.8,86,1.6), woodL);
          O(R(-16,-3.6,5,7.2), accent); O(R(50,-3.6,4,7.2), accent);
          O('M70,-4.5 L100,0 L70,4.5 Q73,0 70,-4.5Z', steel); F('M74,-2.5 L95,0 L74,0Z', 0xffffff);
          // Back hook: a thin curved fluke on the opposite side, its point bending back toward the grip.
          O('M64,-2 L70,-2 Q70,-11 59,-17 L55,-18 Q65,-10 64,-2Z', metalC);
          // Axe blade: a broad crescent below the pole, wider at the cutting edge.
          O('M58,2 L74,2 Q83,11 81,27 Q66,31 51,24 Q58,13 58,2Z', steel);
          F('M54,23 Q66,28.5 79,24.5 Q78.5,22 78,20.5 Q66,24.5 55.5,20.5Z', 0xffffff);
          O(R(56,-3.8,18,7.6), metalC); C(61,0,1.5, 0xc9cde0); C(69,0,1.5, 0xc9cde0);
          decal(-10,-1.5,40,3);
          break;
        case 'crossbow': {
          // Crossbow: wooden stock, steel prod, gold bolt on the rail. Unloaded (motion = 1): slack string, no bolt.
          const loaded = motion < 0.5;
          O('M-10,-3 L30,-3 L30,3 L8,3 L4,10 L-3,10 L-1,3 L-10,4Z', wood); F(R(-6,-1.5,34,1.6), woodL);
          if (loaded) { line(1.3, 0x100f20, 26,-20, 14,-1); line(1.3, 0x100f20, 26,20, 14,1); }
          else { line(1.3, 0x100f20, 26,-20, 24,0); line(1.3, 0x100f20, 26,20, 24,0); }
          O('M24,-2 Q30,-12 26,-22 L29,-22 Q35,-10 28,-2Z', metalC); O('M24,2 Q30,12 26,22 L29,22 Q35,10 28,2Z', metalC);
          if (loaded) { O(R(6,-5.5,26,2.4), 0xffd657); O('M32,-6.5 L38,-4.3 L32,-2.1Z', steel); F('M6,-7 L10,-4.3 L6,-2.6Z', 0xff9877); }
          O(R(20,-3.5,5,7), accent);
          decal(-6,-2,14,4);
          break;
        }
        case 'flail': {
          // Spinning Flail: steel handle, chain hanging down (world space) and a spiked ball. While it whirls only the handle stays.
          O(R(-8,-3,22,6), metalC); F(R(-6,-1.2,18,2.4), 0x6c7190); OC(-9,0,3.8, 0xffd657); O(R(12,-4.5,4,9), 0xffd657);
          if (motion >= 0.5) break;
          // In a hand the chain hangs world-down; as an item it hangs along local +v (mirrors with the art).
          const du = held ? Math.sin(a) : 0, dv = held ? Math.cos(a) * flip : 1;
          for (let n = 1; n <= 5; n++) { const k = n * 4; OC(16 + du * k, dv * k, 1.9, 0xc9cde0); C(16 + du * k, dv * k, 0.8, 0x41455d); }
          const ball = point(16 + du * 31, dv * 31);
          // Held: the highlight stays top-left in world space; as an item it mirrors with the art.
          drawFlailBall(g, ball.x, ball.y, a, scale, white, held ? 1 : flip);
          break;
        }
      }
      break;
    }
    case 'spear':
      box(edge,-12,-3,65,6); box(metal,-10,-1,61,2);
      box(accent,-11,-4,5,8); box(accent,36,-4,7,8);
      poly(edge,[41,-10,68,0,41,10,45,0]);
      poly(enamel,[46,-6,62,0,46,6,48,0]); poly(0xffffff,[46,-6,62,0,48,0]);
      if (finish) decal(9,-1,24,2);
      break;
  }
}

/** The same held-item art as the builder, including the original "none" finish. */
export function drawFinishThumb(canvas: HTMLCanvasElement, id: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const scale = Math.min(width / 63, height / 49);
  const angle = -Math.PI / 6;
  ctx.clearRect(0, 0, width, height);
  drawWeapon(new CanvasGfx(ctx), 'rocket', width / 2 - 7.5 * Math.cos(angle) * scale,
    height / 2 - 7.5 * Math.sin(angle) * scale, angle, scale, 1, false, id);
}

export function drawSight(g: Graphics, map: MapData, x: number, y: number, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  let d = 0;
  for (; d < 1600; d += 4) if (solidAt(map, x + c * d, y + s * d)) break;
  const ex = x + c * d, ey = y + s * d;
  g.lineStyle(2.5, 0xa90051, 0.86); g.lineBetween(x, y, ex, ey);
  g.lineStyle(1, 0xff427f, 0.87); g.lineBetween(x, y, ex, ey);
  if (d < 1600) { g.fillStyle(0xff8aa7, 1); g.fillCircle(ex, ey, 2.4); }
}

/** A crossbow bolt (concept sheet) with its tip at (x, y), pointing along unit (dx, dy). */
export function drawBolt(g: Gfx, x: number, y: number, dx: number, dy: number, scale = 1): void {
  const nx = -dy, ny = dx;
  const P = (u: number, v: number): [number, number] => [x + (dx * u + nx * v) * scale, y + (dy * u + ny * v) * scale];
  const tri = (a: [number, number], b: [number, number], c: [number, number]) => g.fillTriangle(a[0], a[1], b[0], b[1], c[0], c[1]);
  const shaft = (w: number, color: number) => { g.lineStyle(w * scale, color, 1); const a = P(-34, 0), b = P(-6, 0); g.lineBetween(a[0], a[1], b[0], b[1]); };
  shaft(2.4 + 2 * OUTLINE, 0x100f20); shaft(2.4, 0xffd657);
  g.fillStyle(0x100f20, 1); tri(P(-9, -4.8), P(2.5, 0), P(-9, 4.8));
  g.fillStyle(0xe2eafa, 1); tri(P(-7.5, -2.6), P(-0.5, 0), P(-7.5, 2.6));
  g.fillStyle(0x100f20, 1); tri(P(-36, -5.5), P(-28, 0), P(-36, 5.5));
  g.fillStyle(0xff9877, 1); tri(P(-35, -3.6), P(-30, 0), P(-35, 3.6));
}

export function drawSpecialProjectiles(g: Graphics, bullets: readonly Bullet[], owners?: readonly Player[], ownerColors: readonly [number, number] = [0xea726d, 0x6cb1d4]): void {
  for (const b of bullets) {
    if (b.kind === 'thrown') drawWeapon(g, b.weapon, b.x, b.y, b.life * 18 + b.id, 0.72);
    if (b.kind === 'grenade') {
      const a = b.life * 11;
      drawWeapon(g, 'grenade', b.x, b.y, a, 0.78);
      const warn = b.life <= 0.6;
      if (warn) {
        g.lineStyle(1.5, 0xff9468, 0.16 + 0.14 * (1 - Math.max(0, b.life) / 0.6)); // not in sources: chosen
        g.strokeCircle(b.x, b.y, WEAPONS.grenade.blast!);
      }
      const lit = Math.cos(b.life * (warn ? 27 : 11)) > -0.1;
      if (lit) {
        g.fillStyle(warn ? 0xff784f : 0xffde9a, 0.28); g.fillCircle(b.x, b.y, 11);
        g.fillStyle(warn ? 0xff9a6a : 0xffeed0, 1); g.fillCircle(b.x, b.y, 3);
      }
    }
    if (b.kind === 'pouch') {
      // Spin the pouch about its own middle (the art hangs below the grip point).
      const a = b.age * 9, s = 0.8, ox = 8, oy = 4;
      drawWeapon(g, 'venom', b.x - (Math.cos(a) * ox - Math.sin(a) * oy) * s, b.y - (Math.sin(a) * ox + Math.cos(a) * oy) * s, a, s);
    }
    if (b.kind === 'cloud') {
      // Lingering poison (concept: a lumpy two-tone green cloud with bubbles) that thins out near the end.
      const fade = Math.min(1, b.life / 0.5, b.age / 0.15), grow = Math.min(1, 0.55 + b.age * 3);
      const blobs = [[-0.38, 0.1, 0.3], [0, 0, 0.34], [0.36, 0.12, 0.27], [-0.18, -0.3, 0.24], [0.2, -0.32, 0.22], [-0.5, 0.36, 0.2], [0.5, 0.4, 0.18], [0.04, 0.36, 0.3]];
      const R = b.r * grow;
      for (const [tone, alpha, sh] of [[0x5aa82a, 0.36, 0], [0x8fdc4a, 0.34, -0.06]] as const) {
        g.fillStyle(tone, alpha * fade);
        blobs.forEach(([u, v, r], k) => {
          const wob = Math.sin(b.age * 3 + k * 1.7) * 0.04;
          g.fillCircle(b.x + (u + wob) * R, b.y + (v + sh) * R, r * R * (sh ? 0.72 : 1));
        });
      }
      for (let k = 0; k < 5; k++) {
        const t = (b.age * 0.8 + k * 0.21) % 1;
        g.lineStyle(1, 0xd6ffb8, 0.8 * fade * (1 - t));
        g.strokeCircle(b.x + Math.sin(k * 2.3) * R * 0.5, b.y - R * 0.2 - t * R * 0.6, 1.2 + (k % 3) * 0.5);
      }
    }
    if (b.kind === 'storm') {
      const top = b.y - S6.stormH, hw = S6.stormHalfW;
      const floorRing = (rx: number, ry: number, color: number, alpha: number) => {
        g.fillStyle(color, alpha); g.beginPath();
        for (let k = 0; k <= 16; k++) { const t = k / 16 * Math.PI * 2; const px = b.x + Math.cos(t) * rx, py = b.y + Math.sin(t) * ry; if (k) g.lineTo(px, py); else g.moveTo(px, py); }
        g.closePath(); g.fillPath();
      };
      if (b.age < S6.stormWarn) {
        // Warning: a thin flickering line, a floor mark and rising sparks.
        const k = b.age / S6.stormWarn;
        g.lineStyle(2, 0x7deaff, 0.25 + 0.5 * k); g.lineBetween(b.x, b.y, b.x, top);
        floorRing(hw * 1.6, 3.4, 0x7deaff, 0.3 + 0.4 * k);
        g.fillStyle(0xe9fdff, 0.9);
        for (let n = 0; n < 3; n++) g.fillCircle(b.x + (n - 1) * hw * 0.8, b.y - ((b.age * 260 + n * 37) % 60), 1.6);
      } else {
        // Active: a soft column, three jagged bolts (cyan glow, cyan, white core) and a bright floor splash.
        const flick = 0.8 + 0.2 * Math.sin(b.age * 60), seed = Math.floor(b.age * 30);
        g.fillStyle(0x7deaff, 0.14 * flick); g.fillRect(b.x - hw * 1.55, top, hw * 3.1, S6.stormH);
        for (let n = 0; n < 3; n++) {
          const x0 = b.x + (n - 1) * hw * 0.85;
          const path: number[] = [];
          let r = (seed * 31 + n * 17 + b.id) % 233280;
          for (let k = 0; k <= 7; k++) {
            r = (r * 9301 + 49297) % 233280;
            path.push(k === 0 || k === 7 ? x0 : x0 + (r / 233280 - 0.5) * hw * 1.1, top + S6.stormH * k / 7);
          }
          for (const [w, c, al] of [[5, 0x3aa6d8, 0.5], [2.6, 0x7deaff, 1], [1, 0xffffff, 1]] as const) {
            g.lineStyle(w, c, al * flick); g.beginPath(); g.moveTo(path[0], path[1]);
            for (let i = 2; i < path.length; i += 2) g.lineTo(path[i], path[i + 1]);
            g.strokePath();
          }
        }
        floorRing(hw * 2.2, 4.5, 0x7deaff, 0.7 * flick);
        floorRing(hw * 1.2, 2.4, 0xffffff, 0.95);
      }
    }
    if (b.kind === 'flail') {
      // Whirling ball: a ring chain from the wielder's hand height, then the concept's spiked ball.
      const p = owners?.[b.owner];
      if (p) {
        const hx = p.x + Math.sign(b.x - p.x) * 10, hy = p.y - 20 * p.hh / 34;
        g.lineStyle(1.2, 0xc9cde0, 0.35);
        g.strokeCircle(p.x, p.y - 20 * p.hh / 34, S6.flailR);
        for (let k = 1; k <= 6; k++) {
          const t = k / 7, lx = hx + (b.x - hx) * t, ly = hy + (b.y - hy) * t;
          g.fillStyle(0x100f20, 1); g.fillCircle(lx, ly, 2.9);
          g.fillStyle(0xc9cde0, 1); g.fillCircle(lx, ly, 1.7);
        }
      }
      drawFlailBall(g, b.x, b.y, b.age * 8, 0.95);
    }
    if (b.kind === 'turret') {
      // Deployed turret: owner-coloured base on a tripod, a barrel that tracks the rival, a fading life bar.
      const fade = Math.min(1, b.life / 0.3), col = ownerColors[b.owner];
      const hw = TURRET.halfW, hh = TURRET.halfH, hx = b.x, hy = b.y + TURRET.headY, a = b.a0 ?? 0;
      g.lineStyle(3, 0x100f20, fade);
      g.lineBetween(hx, hy, b.x - hw, b.y + hh); g.lineBetween(hx, hy, b.x + hw, b.y + hh); g.lineBetween(hx, hy, b.x, b.y + hh);
      g.lineStyle(1.6, 0x8d93ad, fade);
      g.lineBetween(hx, hy, b.x - hw, b.y + hh); g.lineBetween(hx, hy, b.x + hw, b.y + hh);
      const c = Math.cos(a), s = Math.sin(a);
      g.lineStyle(7, 0x100f20, fade); g.lineBetween(hx, hy, hx + c * 20, hy + s * 20);
      g.lineStyle(3.5, 0x9aa1bd, fade); g.lineBetween(hx, hy, hx + c * 19, hy + s * 19);
      g.fillStyle(0x100f20, fade); g.fillCircle(hx, hy, 9.5);
      g.fillStyle(col, fade); g.fillCircle(hx, hy, 7.2);
      const warm = (b.hitT ?? 0) - b.age;
      g.fillStyle(0xffffff, !b.landed || warm > 0 ? 0.4 * fade : 0.95 * fade); g.fillCircle(hx + c * 3, hy + s * 3, 2.4); // hitT Infinity is null after a snapshot
      const left = Math.max(0, b.life / WEAPONS.turret.life), hp = (b.hp ?? TURRET.hp) / TURRET.hp;
      g.fillStyle(0x100f20, 0.6 * fade); g.fillRect(b.x - 12, b.y - hh - 12, 24, 3);
      g.fillStyle(col, 0.85 * fade); g.fillRect(b.x - 12, b.y - hh - 12, 24 * left, 3);
      for (let k = 0; k < TURRET.hp; k++) {
        g.fillStyle(k < Math.round(hp * TURRET.hp) ? 0xffffff : 0x3a3d52, fade);
        g.fillRect(b.x - 7 + k * 5.5, b.y - hh - 18, 3.5, 3.5);
      }
    }
    if (b.kind === 'minion') {
      // Knee-high violet stick imp (concept: a 0.62-scale fighter with a soft glow and a dark visor).
      const step = Math.sin(b.age * 22) * (b.vx ? 5 : 0), hh = S6.minionHalfH, face = Math.sign(b.vx || 1);
      const fade = Math.min(1, b.life / 0.3);
      g.fillStyle(0x8f6bff, 0.22 * fade); g.fillCircle(b.x, b.y, hh + 3);
      g.lineStyle(2.6, 0xb9a6ff, fade);
      g.lineBetween(b.x, b.y - hh + 9, b.x, b.y + 2);
      g.lineBetween(b.x, b.y + 2, b.x - 4 + step, b.y + hh); g.lineBetween(b.x, b.y + 2, b.x + 4 - step, b.y + hh);
      const punch = (b.hitT ?? 0) > b.age ? 4 : 0;
      g.lineBetween(b.x, b.y - 3, b.x + face * (7 + punch), b.y - 5 - step * 0.4);
      g.lineBetween(b.x, b.y - 3, b.x - face * 5, b.y + 2);
      g.fillStyle(0xb9a6ff, fade); g.fillCircle(b.x, b.y - hh + 4.5, 4.6);
      g.fillStyle(0x100f20, 0.85 * fade); g.fillRect(b.x - 3.4 + face, b.y - hh + 3.2, 6.8, 2.3);
      g.fillStyle(0xffffff, fade); g.fillCircle(b.x + face * 2.2, b.y - hh + 4.3, 0.75);
    }
    if (b.kind === 'bolt') {
      // Crossbow bolt (concept): gold shaft, steel head, red fletching, a faint trail.
      const n = Math.hypot(b.vx, b.vy) || 1, dx = b.vx / n, dy = b.vy / n;
      drawBolt(g, b.x, b.y, dx, dy);
      g.lineStyle(1.6, 0xffcc68, 0.45); g.lineBetween(b.x - dx * 60, b.y - dy * 60, b.x - dx * 16, b.y - dy * 16);
    }
    if (b.kind === 'rocket') {
      const n = Math.hypot(b.vx, b.vy) || 1, dx = b.vx / n, dy = b.vy / n;
      g.lineStyle(10, 0x282333, 1); g.lineBetween(b.x - dx * 13, b.y - dy * 13, b.x, b.y);
      g.lineStyle(6, 0xff9958, 1); g.lineBetween(b.x - dx * 8, b.y - dy * 8, b.x + dx * 4, b.y + dy * 4);
      g.fillStyle(0xffe0a5, 1); g.fillCircle(b.x, b.y, 3.6);
    }
  }
  // A rival pinned by a crossbow bolt: the bolt stays stuck in the chest, plus a gold ring that shrinks as the pin ends.
  for (const p of owners ?? []) {
    if (!p.alive || p.slowT <= 0 || p.slowMul !== S6.boltPinSlow) continue;
    const k = Math.min(1, p.slowT / S6.boltPin), side = Math.cos(p.aim) >= 0 ? 1 : -1;
    const cy = p.y - p.hh * 0.25;
    drawBolt(g, p.x + side * 4, cy, -side, 0, 0.8);
    g.lineStyle(2, 0xffd657, 0.8 * k); g.strokeCircle(p.x, cy, 14 + 10 * k);
  }
}

export function drawWeaponPop(g: Graphics, p: Player, kind: WeaponId, left: number, text: Phaser.GameObjects.Text | null): Phaser.GameObjects.Text | null {
  if (left <= 0 || !p.alive) { text?.setVisible(false); return text; }
  if (!text) {
    text = g.scene.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '15px', fontStyle: 'bold', stroke: '#141319', strokeThickness: 4 }).setOrigin(0.5).setDepth(23);
    if (g.parentContainer) g.parentContainer.add(text);
  }
  const name = WEAPONS[kind]?.name ?? '?';
  if (text.text !== name) text.setText(name).setColor(`#${artOf(kind).color.toString(16).padStart(6, '0')}`);
  return text.setPosition(g.x + p.x, g.y + p.y - p.hh - 41 - (1 - left / 0.8) * 12)
    .setVisible(true).setAlpha(Math.min(1, left * 7)).setScale(1 + Math.sin(Math.max(0, left - 0.63) * 18) * 0.3);
}
