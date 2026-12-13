// Sky paintings in 1280 × 720 arena coordinates. Baked behind the parallax ridges, so the
// scenery cannot intercept input or introduce a second set of high-contrast play surfaces.
import type { ThemeId } from '../sim/worlds';

type Ctx = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
const TAU = Math.PI * 2;

function fill(c: Ctx, paint: Paint, d: string): void {
  c.fillStyle = paint;
  c.fill(new Path2D(d));
}

function stroke(c: Ctx, paint: Paint, width: number, d: string): void {
  c.strokeStyle = paint;
  c.lineWidth = width;
  c.stroke(new Path2D(d));
}

function disc(c: Ctx, paint: Paint, x: number, y: number, r: number): void {
  c.fillStyle = paint;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

function glow(c: Ctx, x: number, y: number, r: number, tint: string): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, tint);
  g.addColorStop(1, tint.slice(0, 7) + '00');
  disc(c, g, x, y, r);
}

function birds(c: Ctx, x: number, y: number, paint: string): void {
  c.save();
  c.translate(x, y);
  for (const [dx, dy, size] of [[0, 0, 1], [-40, 14, 0.7], [56, -12, 0.8], [116, -7, 0.5], [37, 20, 0.5]]) {
    c.save();
    c.translate(dx, dy);
    c.scale(size, size);
    fill(c, paint, 'M-17 -4 Q-7 -5 0 1 Q5 -7 15 -9 Q4 -3 1 6 Q-7 -2 -17 -4');
    c.restore();
  }
  c.restore();
}

// The same anchor drives a painted mill and its slowly turning sails.
export const MILLS = [
  { x: 212, y: 211, size: 0.92, angle: 0.35 },
  { x: 931, y: 279, size: 0.57, angle: 0.98 },
];

export const SAIL_SIZE = 200;
export function paintSails(c: Ctx): void {
  c.translate(SAIL_SIZE / 2, SAIL_SIZE / 2);
  for (let i = 0; i < 4; i++) {
    fill(c, '#0f3440', 'M-2 2 L-3 -95 L14 -95 L10 -32 L3 -26 L2 2 Z');
    fill(c, '#286069', 'M-2 -95 H14 V-91 H-2 Z M-2 -92 H1 V-28 H-2 Z');
    c.rotate(Math.PI / 2);
  }
  disc(c, '#102f3d', 0, 0, 8);
  disc(c, '#668477', 0, 0, 3);
}

function grass(c: Ctx): void {
  glow(c, 240, 254, 280, '#41b4a13d');
  glow(c, 975, 288, 380, '#e5af613b');
  fill(c, '#98ceba1c', 'M-80 115 Q12 106 73 116 Q101 99 162 113 Q222 106 336 120 Q85 122 -80 115 M687 177 Q788 164 868 173 Q937 161 1029 175 Q1132 150 1360 167 L1360 184 Q1035 175 687 177');
  fill(c, '#e9e6ac33', 'M823 187 Q908 175 1005 184 Q1081 171 1217 184 Q1031 183 823 187 M939 201 Q1004 193 1085 199 Z');
  birds(c, 774, 157, '#112a38cc');

  // Distant tree line and the low hill beneath the windmills.
  fill(c, '#295861', 'M-80 351 Q78 334 179 382 Q374 321 530 378 Q800 309 967 357 T1360 306 V760 H-80 Z');
  const pine = new Path2D('M0 -49 L-10 -28 L-6 -29 L-15 -13 L-9 -14 L-18 -2 L-2 -3 V4 H2 V-3 L18 -2 L9 -14 L15 -13 L6 -29 L10 -28 Z');
  const ridge = new Path2D('M-80 760');
  for (let i = 0; i < 68; i++) {
    const x = i * 22 - 80;
    const y = 377 + 27 * Math.sin(0.017 * x + 2.1) + 13 * Math.sin(0.041 * x);
    ridge.lineTo(x, y);
    const scale = 0.35 + Math.sin(i * 5.5) ** 2 * 0.7;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.fillStyle = '#28525a';
    c.fill(pine);
    c.restore();
  }
  ridge.lineTo(1360, 760);
  c.fillStyle = '#28525a';
  c.fill(ridge);
  for (const mill of MILLS) {
    c.save();
    c.translate(mill.x, mill.y);
    c.scale(mill.size, mill.size);
    fill(c, '#123945', 'M-36 193 L-19 0 H19 L36 193 Z M-27 5 Q-24 -14 0 -23 Q25 -14 27 5 Z');
    fill(c, '#1f4b50', 'M9 5 L19 5 L35 188 H17 Z M0 -23 Q25 -14 27 5 H15 Q15 -13 0 -23');
    fill(c, '#113440', 'M-37 59 H37 V65 H-37 Z M-67 133 L-40 112 L-10 133 L-17 133 V185 H-56 V133 Z');
    fill(c, '#cdaf6fb3', 'M-5 32 Q0 25 5 32 V43 H-5 Z M-4 89 H4 V100 H-4 Z M-45 140 H-37 V149 H-45 Z');
    c.restore();
  }
  fill(c, '#133c48', 'M-80 370 C93 397 173 363 254 365 S460 455 604 439 C804 408 822 351 928 383 Q1045 441 1360 373 V760 H-80 Z');
}

// Open the canopy in the middle. The silhouette of each tree is kept on its own
// parallax layer rather than casting another shadow over the playable ledges.
export function palm(c: Ctx, x: number, y: number, size: number, paint: string, bend: number): void {
  c.save();
  c.translate(x, y);
  c.scale(size * bend, size);
  fill(c, paint, 'M-7 -6 Q-79 277 14 740 H85 Q-55 283 8 -6 Z');
  const leaf = new Path2D('M-4 6 Q61 -64 163 44 Q133 23 112 24 L96 6 L101 22 Q72 12 68 15 L53 1 L58 12 Q24 3 -4 6');
  c.fillStyle = paint;
  for (const sign of [1, -1]) {
    c.save();
    c.scale(sign, 1);
    c.rotate(sign === 1 ? -1.02 : -0.73);
    for (let i = 0; i < 4; i++) {
      c.fill(leaf);
      c.rotate(0.52);
      c.scale(0.93, 0.93);
    }
    c.restore();
  }
  stroke(c, paint, 4, 'M-60 42 Q-58 104 -75 154 T-66 241 M52 24 C51 102 67 110 55 161');
  fill(c, paint, 'M-70 161 Q-26 121 -12 135 Q-41 160 -70 161 M-65 90 Q-93 67 -92 49 Q-67 59 -65 90 M55 129 Q37 114 34 96 Q54 102 55 129');
  for (const [ax, ay] of [[-68, 236], [55, 159]]) {
    glow(c, ax, ay, 30, '#cf82f53b');
    disc(c, '#de97d9a8', ax, ay, 4);
  }
  c.restore();
}

function jungle(c: Ctx): void {
  // Distant waterfalls stop behind the lower ridge.
  glow(c, 356, 272, 400, '#bd759f40');
  fill(c, '#483573', 'M-80 216 L67 155 L184 288 L302 244 L381 297 L592 224 L656 298 L877 235 L1076 289 L1202 189 L1360 237 V760 H-80 Z');
  const stream = c.createLinearGradient(0, 239, 0, 639);
  stream.addColorStop(0, '#9acced54');
  stream.addColorStop(1, '#71b7e500');
  fill(c, stream, 'M491 259 L532 245 Q512 376 540 658 L467 658 Q511 451 491 259 M546 240 L563 234 Q547 370 571 663 L536 663 Q554 418 546 240 M910 244 L937 251 Q931 443 968 653 L903 653 Q920 411 910 244');
  birds(c, 431, 162, '#241844');
}

// Paint the cable with the same quadratic curve that positions the cabins.
const ROPE = { start: -80, end: 1360, leftY: -8, midY: 278, rightY: -45 };
export function cabinX(t: number): number { return ROPE.start + (ROPE.end - ROPE.start) * t; }
export function cabinY(t: number): number {
  return (1 - t) ** 2 * ROPE.leftY + 2 * (1 - t) * t * ROPE.midY + t * t * ROPE.rightY;
}
export const CABIN_SIZE = 72;
export function paintCabin(c: Ctx): void {
  c.translate(CABIN_SIZE / 2, 0);
  fill(c, '#112a47', 'M-3 0 H3 V16 H20 L24 23 L26 47 Q25 58 16 58 H-16 Q-25 58 -26 47 L-24 23 L-20 16 H-3 Z');
  fill(c, '#d9b471', 'M-19 24 H-3 V40 H-21 Z M3 24 H18 L20 40 H3 Z');
  fill(c, '#7094a8', 'M-21 18 H21 L23 21 H-23 Z');
  fill(c, '#8aa5bc4d', 'M-23 45 H23 L18 51 H-18 Z');
}

function frost(c: Ctx): void {
  glow(c, 339, 240, 327, '#2bbca343');
  fill(c, '#32818d47', 'M-80 299 L61 193 L117 235 L269 211 L451 349 L584 242 L691 307 L831 194 L933 301 L1146 173 L1360 321 V760 H-80 Z');
  c.beginPath();
  c.moveTo(ROPE.start, ROPE.leftY);
  c.quadraticCurveTo((ROPE.start + ROPE.end) / 2, ROPE.midY, ROPE.end, ROPE.rightY);
  c.lineWidth = 3;
  c.strokeStyle = '#102643';
  c.stroke();
}

function canyon(c: Ctx): void {
  glow(c, 655, 226, 537, '#df655541');
  fill(c, '#cd765c42', 'M-80 194 Q85 158 162 179 Q254 159 511 179 Z M640 228 Q782 207 882 224 Q1029 207 1360 224 V233 Z M791 256 Q926 247 1066 255 Z');
  birds(c, 705, 139, '#201725');
  // A natural arch with a broken lit face and exposed strata.
  fill(c, '#43283a', 'M-80 342 L14 298 L64 187 L121 174 L132 144 L232 129 L287 135 L294 157 L348 169 L359 200 L394 206 L461 346 L523 387 V650 H313 V340 L302 272 L271 236 L244 223 L206 224 L173 245 L155 296 L139 338 L131 650 H-80 Z');
  fill(c, '#a4544a70', 'M130 145 L232 129 L287 135 L294 157 L348 169 L359 200 L394 206 L461 346 L509 377 L424 357 L378 227 L334 218 L316 188 L264 169 L260 149 Z M206 224 L173 245 L155 296 L139 338 L119 357 L142 270 L168 234 Z');
  stroke(c, '#2f1c318c', 6, 'M81 182 L204 167 L257 173 M52 222 L139 213 M305 252 L359 266 M311 270 L372 283');
  fill(c, '#321f30', 'M52 369 L51 303 Q29 303 29 284 V264 Q35 256 41 264 V281 Q40 288 52 288 V242 Q61 232 70 242 V312 Q81 312 81 302 V280 Q88 272 95 280 V301 Q95 326 70 326 V369 Z');
}

function volcano(c: Ctx): void {
  glow(c, 913, 192, 350, '#ff5b2682');
  const smoke = c.createLinearGradient(875, 0, 920, 200);
  smoke.addColorStop(0, '#44131e4d');
  smoke.addColorStop(1, '#9b3327e8');
  fill(c, smoke, 'M877 220 Q873 149 819 145 Q750 159 711 116 Q633 126 581 84 Q480 108 385 42 L314 -40 H1040 C995 76 886 64 939 137 Q960 173 947 217 Z');
  fill(c, '#35202a', 'M243 589 L620 389 L785 284 L855 201 L888 190 L978 194 L1032 258 L1172 354 L1360 412 V760 H243 Z');
  fill(c, '#652728', 'M562 440 L778 285 L854 202 L889 196 L771 334 L795 320 L728 365 Z M945 202 L971 199 L1057 301 L1016 275 L1033 320 Z');
  fill(c, '#ba4624', 'M847 214 L877 192 L968 191 L1006 236 L973 217 L957 209 L945 211 L934 246 L899 281 L905 310 L837 402 L882 313 L882 274 L924 222 L911 205 L876 210 L826 281 L804 283 L727 361 L797 265 L816 261 Z');
  glow(c, 910, 193, 85, '#ff722da8');
  fill(c, '#ffc282', 'M860 204 Q912 176 974 199 Q917 193 860 204');
  stroke(c, '#ed763b80', 3, 'M908 193 Q851 120 800 164 M944 194 Q1005 103 1050 153 M924 189 Q926 129 881 109');
  for (let i = 1; i < 26; i++) {
    const x = 907 + 158 * Math.sin(i * 13) * Math.cos(i);
    const y = 185 - (i * 61 % 124);
    disc(c, '#fb9a50a1', x, y, i % 4 === 0 ? 3 : 1.5);
  }
}

function castle(c: Ctx): void {
  glow(c, 798, 245, 506, '#7d91eb52');
  fill(c, '#d6d8ff1f', 'M560 180 Q744 154 900 177 Q1036 141 1360 167 L1360 177 Q1083 173 560 180 M-80 129 Q-24 117 142 124 L315 132 Z');
  fill(c, '#333865', 'M-80 365 L72 273 L188 321 L238 272 L310 312 L536 203 L692 271 L747 244 L875 333 L964 283 L1041 330 L1173 235 L1360 334 V760 H-80 Z');
  birds(c, 865, 148, '#17162f');
}

/** End a skyline tower with battlements or a weather vane above a slate roof. */
export function turret(c: Ctx, x: number, y: number, w: number, paint: string, roof: boolean): void {
  c.save();
  c.translate(x + w / 2, y);
  c.scale(w / 50, Math.min(w / 50, (y - 36) / 124));
  if (roof) {
    fill(c, paint, 'M-36 1 L-20 -19 L0 -90 L20 -19 L36 1 Z M-1 -82 V-120 H1 V-82 Z');
    fill(c, '#10163377', 'M0 -90 L20 -19 L36 1 H10 Z');
    fill(c, '#ad5279', 'M1 -119 Q11 -124 23 -119 T52 -117 L37 -112 L48 -105 Q32 -102 19 -106 Q9 -109 1 -104 Z');
  } else {
    fill(c, paint, 'M-31 0 V-16 H-18 V-7 H-7 V-16 H7 V-7 H18 V-16 H31 V0 Z');
  }
  fill(c, '#0f142b99', 'M-19 38 V21 Q-15 15 -11 21 V38 Z M11 38 V21 Q15 15 19 21 V38 Z');
  fill(c, '#f3ad6766', 'M-18 75 V63 Q-15 57 -12 63 V75 Z M12 75 V63 Q15 57 18 63 V75 Z');
  c.restore();
}

function switchworks(c: Ctx): void {
  glow(c, 332, 164, 373, '#47b8bd59');
  glow(c, 990, 145, 303, '#4491e24a');
  const iron = '#142836';
  stroke(c, '#15283bdd', 3, 'M-80 78 Q58 124 177 99 Q573 277 991 110 Q1179 169 1360 67 M-80 147 Q50 194 162 151 Q580 334 977 152 Q1165 226 1360 108');
  for (const [x, y, s] of [[226, 50, 1], [1032, 70, 0.83]]) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    stroke(c, iron, 9, 'M-48 390 L-11 66 L0 0 L11 66 L48 390 M-49 49 H49 M-65 101 H65');
    stroke(c, iron, 5, 'M-49 49 L0 28 L49 49 M-65 101 L0 71 L65 101 M-16 101 L23 171 L-33 243 L40 316 M16 101 L-23 171 L33 243 L-40 316');
    fill(c, iron, 'M-48 45 H-40 V66 H-48 Z M-64 98 H-56 V118 H-64 Z M40 45 H48 V66 H40 Z M56 98 H64 V118 H56 Z');
    glow(c, 0, 0, 35, '#69fbdb88');
    disc(c, '#9ceccf', 0, 0, 4);
    c.restore();
  }
  fill(c, '#293d4a', 'M-80 316 H59 V225 H94 V193 H136 V242 H189 V335 H320 V255 H425 V314 H506 V271 H569 V310 H722 V335 H795 V268 H877 V237 H932 V213 H946 V310 H1119 V245 H1210 V309 H1360 V760 H-80 Z');
}

function factory(c: Ctx): void {
  glow(c, 405, 238, 440, '#ff9f395b');
  glow(c, 984, 232, 388, '#ff733440');
  const iron = '#342327';
  const steam = new Path2D('M-12 10 C-45 -8 -39 -28 -67 -26 Q-96 -31 -106 -48 Q-171 -49 -189 -86 Q-229 -76 -257 -102 Q-325 -165 -246 -145 Q-111 -149 -76 -81 Q-6 -86 15 4 Z');
  const vapor = c.createLinearGradient(-270, 0, 0, 0);
  vapor.addColorStop(0, '#bb806300');
  vapor.addColorStop(1, '#bb80634d');
  for (const [x, y, s] of [[807, 169, 0.73], [965, 107, 1], [1126, 213, 0.76]]) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    c.fillStyle = vapor;
    c.fill(steam);
    fill(c, iron, 'M-40 345 L-19 10 H-25 V-5 H25 V10 H19 L40 345 Z');
    fill(c, '#96504599', 'M-21 36 H21 L23 64 H-23 Z M-25 94 H25 L27 122 H-27 Z');
    fill(c, '#1a152466', 'M5 11 H19 L40 345 H13 Z');
    glow(c, -18, -4, 26, '#ed733f88');
    disc(c, '#ffb276', -18, -4, 4);
    c.restore();
  }
  // Riveted crane with a hanging pulley. It is painted behind every playable beam.
  stroke(c, iron, 8, 'M244 395 V122 L260 60 L276 122 V395 M72 122 H550 L520 104 H72 Z');
  stroke(c, iron, 4, 'M95 104 L260 60 L456 104 M245 122 L275 161 L245 199 L275 237 L245 275 L275 313 M460 122 V215 H477 V122');
  for (let x = 90; x < 500; x += 44) stroke(c, iron, 4, `M${x} 122 l22 -18 22 18`);
  fill(c, iron, 'M75 116 H149 V151 H75 Z M239 124 H314 V164 H239 Z M453 204 H484 L476 226 H461 Z');
  fill(c, '#cb8847', 'M280 133 H305 V145 H280 Z');
  fill(c, '#442c2a', 'M-80 360 L80 285 V331 L200 280 V344 L330 276 V324 L455 267 V329 L573 273 V394 H716 L898 256 V319 L1060 254 V329 L1200 279 V320 L1360 275 V760 H-80 Z');
}

function sky(c: Ctx): void {
  // Warm anvil clouds, with low-contrast undersides kept below the flight line.
  const cloud = new Path2D('M-180 0 Q-158 -16 -123 -11 Q-105 -47 -57 -36 C-32 -120 74 -105 95 -38 Q135 -39 145 -21 Q187 -19 212 0 Q83 8 -180 0');
  for (const [x, y, size] of [[60, 231, 1], [405, 211, 0.55], [1060, 300, 0.84], [1340, 264, 1.6], [560, 415, 1.42], [55, 476, 1.2], [1040, 515, 1.4]]) {
    c.save();
    c.translate(x, y);
    c.scale(size, size * 0.67);
    c.fillStyle = '#ffd0a530';
    c.fill(cloud);
    c.translate(-25, 9);
    c.fillStyle = '#65477566';
    c.fill(cloud);
    c.restore();
  }
  fill(c, '#ffdeab55', 'M-80 392 Q115 376 232 389 Q315 377 473 393 Q315 390 -80 397 M250 425 Q363 415 566 424 Q437 422 250 425 M738 337 Q946 316 1210 337 Z');
  birds(c, 578, 231, '#533858aa');
}

export const BALLOONS = [
  { x: 936, y: 178, size: 1 }, { x: 289, y: 222, size: 0.52 }, { x: 1084, y: 300, size: 0.34 },
];
export const BALLOON_W = 136, BALLOON_H = 192, BALLOON_PIVOT = 76;
export function paintBalloon(c: Ctx): void {
  c.translate(BALLOON_W / 2, BALLOON_PIVOT);
  fill(c, '#563962', 'M-15 79 C-18 53 -64 37 -64 -13 C-64 -93 64 -93 64 -13 C64 37 18 53 15 79 Z M-13 96 H13 L10 112 H-10 Z');
  fill(c, '#b06577', 'M-15 71 C-47 6 -50 -59 -4 -72 C-22 -31 -19 27 -7 71 Z M7 71 C15 12 18 -33 4 -72 C48 -52 39 24 14 71 Z');
  fill(c, '#eb9379', 'M-31 35 Q-66 0 -45 -47 Q-72 -10 -31 35 M-24 -39 Q-35 -11 -16 46 Q-45 -13 -24 -39');
  stroke(c, '#563962', 3, 'M-12 78 L-9 96 M12 78 L9 96');
  glow(c, 0, 88, 19, '#ff963d66');
  disc(c, '#ffca8a', 0, 89, 3);
}

function orbit(c: Ctx): void {
  c.save();
  c.translate(1008, 200);
  c.rotate(-0.32);
  glow(c, -40, -46, 230, '#98a4ff6b');
  const ring = (r: number, line: number, tint: string, front: boolean) => {
    c.beginPath();
    c.ellipse(0, 0, r, r * 0.223, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
    c.strokeStyle = tint;
    c.lineWidth = line;
    c.stroke();
  };
  for (const front of [false, true]) {
    if (front) {
      const surface = c.createRadialGradient(-65, -80, 10, -66, -80, 207);
      surface.addColorStop(0, '#989bec');
      surface.addColorStop(0.35, '#695abe');
      surface.addColorStop(0.7, '#322575');
      surface.addColorStop(1, '#20194d');
      disc(c, surface, 0, 0, 112);
      c.save();
      c.clip();
      stroke(c, '#cbcaed29', 14, 'M-119 -63 Q-9 -39 120 -65 M-127 -20 Q12 5 120 -20 M-98 77 Q6 87 105 76');
      stroke(c, '#211c6440', 6, 'M-119 -48 Q-9 -24 120 -50 M-127 -2 Q12 18 120 -2');
      disc(c, '#1a155e70', 42, 47, 115);
      c.restore();
    }
    ring(170, 16, '#a699ee66', front);
    ring(187, 5, '#f7c7df96', front);
    ring(202, 2, '#d3ccff80', front);
  }
  c.restore();
  disc(c, '#7665bb', 738, 178, 23);
  disc(c, '#413588', 744, 181, 21);
  stroke(c, '#d2c4f228', 2, 'M-40 257 Q392 327 834 36 M-18 275 Q377 335 812 62');
}

export function paintLandmark(c: Ctx, id: ThemeId): void {
  c.save();
  switch (id) {
    case 'grass': grass(c); break;
    case 'jungle': jungle(c); break;
    case 'frost': frost(c); break;
    case 'canyon': canyon(c); break;
    case 'lava': volcano(c); break;
    case 'factory': factory(c); break;
    case 'steel': switchworks(c); break;
    case 'castle': castle(c); break;
    case 'sky': sky(c); break;
    case 'space': orbit(c); break;
  }
  c.restore();
}
