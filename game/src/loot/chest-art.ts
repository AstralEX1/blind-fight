// The same eye as the deck seal. Use literal fills and no SVG ids so any number
// of these illustrations can share a page, including the tiny odds-table icons.
const palettes = {
  common:    ['#edffff', '#a9edff', '#67bdf5', '#3975bd', '#23437f', '#7bfaff'],
  rare:      ['#fffcc6', '#ffe46a', '#ffb326', '#ef7522', '#a63d21', '#ffec6b'],
  epic:      ['#ffe7ff', '#e6afff', '#b660ff', '#7536d4', '#452082', '#ff88f1'],
  legendary: ['#fffcc6', '#ffda51', '#ff8334', '#f52d4f', '#9b1948', '#fff67c'],
} as const;

type Tier = keyof typeof palettes;
const ink = '#100e2c';

function glint(x: number, y: number, size: number, colour: string): string {
  return `<path transform="translate(${x} ${y}) scale(${size})" fill="${colour}" d="M0-14 3-3 11 0 3 3 0 14-3 3-11 0-3-3Z"/>`;
}

function ornament(tier: Tier): string {
  if (tier === 'common') return '';
  const [shine, light, mid, dark] = palettes[tier];
  if (tier === 'rare') return `
    <path fill="${mid}" stroke="${ink}" stroke-width="7" d="M89 67 92 43Q93 35 102 35H174Q183 35 184 44L187 67H164L162 54H113L112 67Z"/>
    <path fill="${shine}" d="M96 51 97 44Q98 39 103 39H157L144 45H102Z"/>`;
  if (tier === 'epic') return `
    <g stroke="${ink}" stroke-width="7" fill="${mid}">
      <path d="M106 69 82 33 133 53 181 33 170 69Z"/>
      <path d="M110 55 141 15 161 55 132 77Z"/>
    </g>
    <path fill="${light}" d="M115 55 139 24 135 55Z"/>
    <path fill="${shine}" d="M116 55 138 26 126 53Z"/>
    <path fill="${dark}" d="M135 55H156L132 72Z"/>`;
  return `
    <path fill="${light}" stroke="${ink}" stroke-width="8" d="M83 68 65 17 108 37 141 8 168 38 213 16 192 71Z"/>
    <path fill="${mid}" d="M74 26 108 46 140 17 166 47 203 25 186 60H87Z"/>
    <path fill="${shine}" d="M73 27 89 54 81 31ZM110 45 140 17 123 49ZM184 43 201 28 193 47Z"/>
    <path fill="${dark}" stroke="${ink}" stroke-width="4" d="M124 45 139 32 151 46 137 61Z"/>
    <path fill="#ffecac" d="M128 45 138 36 136 43Z"/>`;
}

function closedLid(tier: Tier): string {
  const [shine, light, mid, dark, shade] = palettes[tier];
  return `
    <path fill="${mid}" stroke="${ink}" stroke-width="9" d="M33 129Q26 59 69 55H246Q283 56 281 99L218 134Z"/>
    <path fill="${light}" d="M37 100Q42 60 70 59H237Q220 66 216 96Z"/>
    <path fill="${shine}" d="M44 82Q52 60 71 59H193L183 64H74Q58 66 44 82Z"/>
    <path fill="${dark}" d="M36 111 216 101V129H37Z"/>
    <path fill="${shade}" stroke="${ink}" stroke-width="6" d="M218 132Q211 60 248 56Q282 58 281 99Z"/>
    <path fill="${dark}" d="M229 112Q227 66 248 65Q265 65 270 88L261 80Q241 71 229 112Z"/>
    <path fill="${light}" d="M223 100Q224 59 249 60Q260 60 267 69Q234 55 223 100Z"/>
    <path fill="${light}" stroke="${ink}" stroke-width="5" d="M33 130Q26 59 69 55H94Q56 60 62 130ZM180 130Q176 62 214 55H246Q211 61 218 131Z"/>
    <path fill="${shine}" d="M36 107Q36 58 73 58Q44 71 42 103ZM184 107Q184 58 223 58Q194 69 190 100Z"/>
    <path fill="${mid}" d="M36 111 59 102V127H36ZM183 113 214 102V127H183Z"/>
    <path fill="${shine}" d="M97 70H149L124 89H78ZM158 70H171L152 89H141Z" opacity=".55"/>
    ${ornament(tier)}`;
}

function openLid(tier: Tier): string {
  const [shine, light, mid, dark, shade, glow] = palettes[tier];
  return `
    <path fill="${mid}" stroke="${ink}" stroke-width="9" d="M84 111 56 49Q49 20 77 19H245Q261 19 268 37L284 101Z"/>
    <path fill="${light}" d="M60 46Q55 23 78 23H244Q259 23 264 38L269 56 248 37H76L69 62Z"/>
    <path fill="${shine}" d="M62 45Q59 24 80 24H184L169 30H78Q67 30 62 45Z"/>
    <path fill="${shade}" stroke="${ink}" stroke-width="5" d="M96 102 76 46Q74 36 85 36H238Q246 36 249 46L266 101Z"/>
    <path fill="${dark}" d="M98 99 83 51 105 73 248 56 261 99Z"/>
    <path fill="${glow}" d="M91 72 130 92 155 48 166 62 171 47 199 94 252 65 264 103H103Z"/>
    <path fill="${light}" stroke="${ink}" stroke-width="7" d="M34 128 85 97H282L218 134Z"/>
    <path fill="${shine}" d="M60 126 94 104H253L211 128Z"/>`;
}

function wings(tier: Tier): string {
  if (tier === 'common' || tier === 'rare') return '';
  const [shine, light, mid, dark] = palettes[tier];
  const left = tier === 'epic'
    ? `<path fill="${mid}" stroke="${ink}" stroke-width="7" d="M58 100 10 73 21 122 10 117 19 155 54 176Z"/>
       <path fill="${light}" d="M16 81 51 108 47 143 24 118Z"/>
       <path fill="${shine}" d="M16 81 34 98 24 118Z"/>
       <path fill="${dark}" d="M18 126 44 143 48 165 25 151Z"/>`
    : `<path fill="${light}" stroke="${ink}" stroke-width="7" d="M48 102 7 65Q8 100 25 116L8 110Q14 140 30 149L19 148Q28 172 55 177Z"/>
       <path fill="${shine}" d="M12 76V88L43 119 42 105ZM16 119 25 132 45 140 44 132Z"/>
       <path fill="${mid}" d="M15 94 45 119 48 130 28 115ZM18 128 47 147 47 155 32 147ZM29 155 48 163 50 171Z"/>`;
  return `${left}<g transform="translate(320 -31) scale(-1 1)">${left}</g>`;
}

function box(tier: Tier): string {
  const [shine, light, mid, dark, shade] = palettes[tier];
  const brace = tier === 'legendary' ? '#ffb027' : mid;
  return `
    <path fill="${dark}" stroke="${ink}" stroke-width="9" d="M35 132H218L279 103 265 196 210 226H48Z"/>
    <path fill="${shade}" d="M48 206 219 175 213 222H49Z"/>
    <path fill="${mid}" d="M51 148H202L191 160 54 180Z"/>
    <path fill="${shade}" stroke="${ink}" stroke-width="6" d="M218 134 279 103 265 196 210 226Z"/>
    <path fill="${dark}" d="M221 150 273 122 270 142 218 181Z"/>
    <path fill="${brace}" stroke="${ink}" stroke-width="5" d="M36 137H63L73 220H47ZM188 137H219L211 221H178ZM261 112 279 103 265 196 247 206Z"/>
    <path fill="${light}" d="M40 148H60L62 165 48 197ZM189 146H215L213 161 183 192Z"/>
    <path fill="${shine}" d="M40 151H47L50 182 45 189ZM189 151H196L192 175 185 184Z"/>
    <path fill="${brace}" stroke="${ink}" stroke-width="6" d="M44 208H211L268 179 265 196 210 226H48Z"/>
    <path fill="${light}" d="M49 211H207L200 217H51Z"/>
    <path fill="${dark}" d="M214 211 264 184 262 194 213 221Z"/>
    <path fill="${light}" stroke="${ink}" stroke-width="7" d="M30 125H218L285 94 283 116 217 148H34Z"/>
    <path fill="${shine}" d="M35 129H195L184 135H36Z"/>
    <path fill="${mid}" d="M37 140 213 136V144H37Z"/>
    <path fill="${brace}" stroke="${ink}" stroke-width="5" d="M218 125 285 94 283 116 217 148Z"/>
    <path fill="${light}" d="M221 127 281 99 280 106 221 133Z"/>
    <path fill="${ink}" d="M232 159 246 151 243 170 229 178Z"/>
    <path fill="${mid}" d="M234 161 243 156 238 168 232 172Z"/>
    <g fill="${ink}">
      <circle cx="49" cy="136" r="4"/><circle cx="198" cy="136" r="4"/>
      <circle cx="57" cy="191" r="4"/><circle cx="195" cy="191" r="4"/>
    </g>`;
}

function seal(tier: Tier, open: boolean): string {
  const [shine, light, mid, , , glow] = palettes[tier];
  const count = Object.keys(palettes).indexOf(tier) + 1;
  return `
    <g transform="translate(125 ${open ? 137 : 130}) scale(${open ? '.78' : '.90'})">
      <path fill="${mid}" stroke="${ink}" stroke-width="8" d="M0-51 51 0 0 51-51 0Z"/>
      <path fill="${light}" d="M0-45 45 0H-45Z"/>
      <path fill="${shine}" d="M0-45-45 0-31-4Z"/>
      <path fill="${ink}" d="M0-33 35 0 0 34-35 0Z"/>
      <path fill="${open ? glow : '#fff9e9'}" d="M-26 0Q0-32 26 0Q0 32-26 0"/>
      <circle r="10" fill="${ink}"/><path fill="#fff" d="M2-8 8-5 4 1-1-3Z"/>
    </g>
    ${Array.from({ length: count }, (_, i) =>
      `<path transform="translate(${125 + 22 * (i - (count - 1) / 2)} 193)" stroke="${ink}" stroke-width="3.5" fill="${glow}" d="M0-8 8 0 0 8-8 0Z"/>`
    ).join('')}`;
}

export function chestArt(tier: Tier, open = false): string {
  const [shine, light, , , , glow] = palettes[tier];
  return `<svg xmlns="http://www.w3.org/2000/svg" class="loot-chest-art" viewBox="0 0 320 260" fill="none" aria-hidden="true" stroke-linejoin="round">
    <ellipse cx="154" cy="225" rx="125" ry="19" fill="#090820" opacity=".42"/>
    <g transform="matrix(1 .08 0 1 0 -7)">
      ${wings(tier)}
      <g class="loot-lid">${open ? openLid(tier) : closedLid(tier)}</g>
      ${open ? `<g class="loot-glow">
        <path fill="${glow}" opacity=".68" d="M66 125 22 56 110 104 103 22 157 86 204 3 193 98 304 28 223 124Z"/>
        <path fill="${shine}" d="M64 127 43 92 111 114 100 62 145 104 170 34 180 102 237 59 211 107 270 80 216 129Z"/>
        <path fill="#fff" d="M81 126 61 105 116 118 102 93 144 113 165 77 181 116 218 96 207 127Z"/>
      </g>` : ''}
      <g class="loot-box">${box(tier)}${seal(tier, open)}</g>
    </g>
    <g class="loot-sparks">
      ${glint(52, 60, 1.3, shine)}${glint(273, 193, .95, light)}
      ${tier !== 'common' ? glint(245, 37, 1.07, glow) + glint(32, 182, .68, shine) : ''}
      ${open ? glint(90, 31, 1.05, '#fff') + glint(213, 70, 1.4, '#fff') + glint(141, 53, .66, '#fff') : ''}
    </g>
  </svg>`;
}
