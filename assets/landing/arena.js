/* Secret League season illustration • all coordinates are in the scene's 1200 × 495 viewBox. */
const seasonData = [
  { points: [320, 240, 120], gems: [100, 300, 600] },
  { points: [410, 340, 550], gems: [300, 600, 100] },
  { points: [770, 990, 1220], gems: [600, 300, 100] },
];
function leagueArt(day, prefix = 'arena') {
  const d = [0, 1, 2].includes(+day) ? +day : 0,
    last = d === 2;
  const key = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '') + '-';
  const colors = [
    ['#ff5268', '#d32748', '#9f2146', '#ff96a0', '#ff384e'],
    ['#43a5ff', '#2676e8', '#244799', '#84e4ff', '#238fff'],
    ['#ffcf30', '#f69f13', '#c36a15', '#fff391', '#ffcd1d'],
  ];
  const names = ['EMBER', 'TIDE', 'VOLT'],
    ink = '#100d2b',
    warm = '#fff9e9',
    gold = '#ffdd37';
  const { points, gems } = seasonData[d];
  const ids = [
    [
      [1, 2, 3, 0, 4, 5, 6, 7],
      [8, 9, 10, 11, 12, 13],
      [14, 15, 16],
    ],
    [
      [2, 3, 4],
      [8, 9, 10, 12],
      [1, 5, 6, 0, 7, 11, 13, 14, 15, 16],
    ],
    [
      [1, 2, 3, 0, 4, 5, 6, 7],
      [8, 9, 12],
      [10, 11, 16, 13, 14, 15],
    ],
  ][d];
  const leaders = [0, 9, 16],
    sunX = d === 1 ? 800 : 400;
  const sky = [
    ['#272455', '#785799', '#ff9587', '#ffc992'],
    ['#101533', '#243f79', '#635fa6', '#bc9ede'],
    ['#241e53', '#6d4997', '#e07691', '#ffca86'],
  ][d];
  let seed = 34871;
  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const paint = (id) => 'url(#' + key + id + ')';
  const symbol = (id, x, y, s = 1, rotate = 0) =>
    '<use href="#' +
    key +
    id +
    '" transform="translate(' +
    x +
    ' ' +
    y +
    ') rotate(' +
    rotate +
    ') scale(' +
    s +
    ')"/>';
  const grad = (id, col, op = []) =>
    `<linearGradient id="${key + id}" x2="0" y2="1">${col.map((c, i) => `<stop offset="${i / (col.length - 1)}" stop-color="${c}" stop-opacity="${op[i] ?? 1}"/>`).join('')}</linearGradient>`;
  const shade = (id, col, op) =>
    `<radialGradient id="${key + id}"><stop stop-color="${col}" stop-opacity="${op}"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>`;
  const text = (x, y, copy, size, len, sw = 7, fill = warm, depth = 5) =>
    `<g transform="translate(${x} ${y})" text-anchor="middle" stroke="${ink}" stroke-width="${sw}" stroke-linejoin="round" paint-order="stroke fill" style="font-family:Titan,sans-serif;font-size:${size}px;font-weight:400;letter-spacing:0">${depth ? `<text y="${depth}" fill="${ink}" textLength="${len}" lengthAdjust="spacingAndGlyphs">${copy}</text>` : ''}<text fill="${fill}" textLength="${len}" lengthAdjust="spacingAndGlyphs">${copy}</text></g>`;
  const rail = `<g id="${key}pole" stroke="${ink}" stroke-width="4"><rect x="-166" y="-8" width="332" height="16" rx="7" fill="${paint('brass')}"/>${[-1, 1].map((s) => `<g transform="translate(${s * 164} 0)"><circle r="11" fill="#ffcf43"/><circle cx="-2" cy="-2" r="5" fill="#fffae5" stroke="none"/></g>`).join('')}</g>`;
  const defs = `<defs>
    ${grad('sky', sky)}${shade('aura', '#fff0a2', 0.69)}${shade('champ', '#ffce36', 0.82)}
    ${grad('brass', ['#fff1ad', '#ffc650', '#ef8e23'])}${grad('stage', ['#7160b5', '#403275', '#312658'])}
    ${grad('prize', ['#211744', '#161333'])}${grad('mist', ['#fff8f7', '#ffdfd0'], [0, 0.45])}
    ${colors.map(([a, b, c, e], j) => grad('flag' + j, [a, a, b]) + grad('beam' + j, [a, c], [0.22, 0]) + grad('visor' + j, [e, a, b])).join('')}
    <pattern id="${key}dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle r="2.2" cx="3" cy="3" fill="${ink}" opacity=".22"/></pattern>
    <pattern id="${key}grain" width="14" height="14" patternUnits="userSpaceOnUse"><circle r="2.9" cx="3" cy="3" fill="#ad91ea" opacity=".16"/><circle r="2.6" cx="10" cy="10" fill="#ad91ea" opacity=".1"/></pattern>
    <path id="${key}star" d="M0-12 2-2 9 0 2 2 0 12-2 2-9 0-2-2Z"/>
    <path id="${key}pine" d="M0 0 -14 57 -9 55 -19 84 -13 82 -24 112H24L13 82 19 84 9 55 14 57Z"/>
    ${rail}
    <g id="${key}gem" stroke-linejoin="round">
      <path d="M-38-8-23-27H22L38-8 0 34Z" fill="#ffaf1c" stroke="${ink}" stroke-width="5"/>
      <path d="M-38-8-23-27H22L38-8Z" fill="#ffda29"/><path d="M-38-8H-17L0 34Z" fill="#f78c1d"/>
      <path d="M38-8H17L0 34Z" fill="#f66c15"/><path d="M-17-8 0-27 17-8 0 34Z" fill="#fff248"/>
      <path d="M-17-8H17L0 34Z" fill="#ffdb1e"/><path d="M-23-27 0-27-17-8Z M22-27 38-8H17Z" fill="#fffac5"/>
      <path d="M-38-8-23-27H22L25-23H-22L-33-8Z M-38-9H38L35-6H-36Z" fill="#fffaad"/>
      <path d="M-22-33-20-23-10-21-20-19-22-9-24-19-34-21-24-23Z" fill="white"/>
    </g>
    <g id="${key}crown" stroke="${ink}" stroke-width="3.4" stroke-linejoin="round">
      <path d="M-19-3-24-24-9-15 0-29 9-15 24-24 19-3Z" fill="#ffda27"/><path d="M-19-4-21-12H21L19-4Z" fill="#ff951a" stroke="none"/>
      <rect x="-21" y="-6" width="42" height="8" rx="3" fill="#ffc422"/><path d="M-17-3H15" stroke="#fff6ad" stroke-width="2"/>
      <path d="M0-19 5-13 0-7-5-13Z" fill="#ff5268" stroke-width="2"/>${[-24, 0, 24].map((x) => `<circle cx="${x}" cy="${x ? -24 : -29}" r="3.7" fill="#fff58c" stroke-width="2.7"/>`).join('')}
    </g>
  </defs>`;
  function woods(y, scale, clr) {
    return `<g fill="${clr}">${many(118, (i) => symbol('pine', i * 10.5 - 12, Math.floor(y + 48 * rnd()), (scale + 0.26 * rnd()).toFixed(2)))}</g>`;
  }
  const bg = `<rect width="1200" height="352" fill="${paint('sky')}"/>
    <g fill="white">${many(130, (i) => `<circle cx="${Math.round(1200 * rnd())}" cy="${Math.round(180 * rnd())}" r="${i % 9 ? 1 : 1.8}" opacity="${(0.12 + rnd() * 0.64).toFixed(2)}"/>`)}
    ${many(16, () => symbol('star', Math.floor(1200 * rnd()), Math.floor(145 * rnd()), (0.18 + rnd() * 0.34).toFixed(2)))}</g>
    <circle cx="${sunX}" cy="134" r="138" fill="${paint('aura')}" opacity=".48"/>
    <circle cx="${sunX}" cy="134" r="39" fill="${d === 1 ? '#fffcec' : '#fff09a'}"/>
    ${d === 1 ? '<g fill="#d0cee8" opacity=".66"><circle cx="790" cy="140" r="9"/><circle cx="807" cy="111" r="6"/><circle cx="813" cy="153" r="5"/></g>' : ''}
    <g fill="#ffaab7" opacity=".15"><path d="M0 124H168L218 144 383 153H0ZM780 167H1050L1110 151H1200V192H760L802 182 674 179Z"/><path d="M0 72H86L130 83H341L415 91H0ZM713 95H958L1084 67H1200V82L1102 85 1085 93Z"/></g>
    <path fill="${d === 1 ? '#46448a' : '#91538f'}" d="M0 242 104 146 242 232 300 205 336 214 456 145 516 178 555 160 604 186 704 114 793 218 846 175 910 226 948 202 1034 244 1145 146 1200 190V350H0Z"/>
    <path fill="#241a63" opacity=".19" d="M104 146 102 204 119 199 115 252 242 232ZM456 145 451 190 472 183 455 215 516 178ZM704 114 682 191 704 173 666 244 793 218ZM846 175 842 238 866 207 910 226ZM1145 146 1138 195 1156 188 1134 245 1200 190Z"/>
    <path fill="${d === 1 ? '#33336b' : '#623e7e'}" d="M0 246 32 217 74 248 98 224 204 276 335 246 412 277 486 205 554 258 581 234 643 273 794 238 880 256 936 221 997 270 1081 237 1136 246 1200 194V347H0Z"/>
    ${woods(222, 0.89, d === 1 ? '#26275f' : '#3e2d69')}${woods(247, 0.82, d === 1 ? '#1a183c' : '#231d4c')}
    <rect y="320" width="1200" height="31" fill="${d === 1 ? '#1a183c' : '#231d4c'}"/>`;
  function banner(j) {
    const [a, b, c, e] = colors[j],
      lit = gems[j] === 600,
      num = points[j].toLocaleString('en-US'),
      long = points[j] > 999;
    return `<g transform="translate(${200 + j * 400} 26)">
    ${lit ? `<ellipse cy="100" rx="205" ry="128" fill="${paint('champ')}" opacity=".31"/>` : ''}
    <path d="M-159 0H159L148 123 0 172-148 123Z" fill="${lit ? '#ffda32' : e}" stroke="${ink}" stroke-width="7" stroke-linejoin="round"/>
    <path d="M-152 4H152L141 119 0 164-141 119Z" fill="${b}" stroke="${c}" stroke-width="2"/>
    <path d="M-132 0H132L124 114 0 150-124 114Z" fill="${paint('flag' + j)}"/>
    <path d="M-133 0H133L129 53-114 116-125 113Z" fill="white" opacity=".065"/>
    <path d="M-136 7H-35L-133 70ZM136 7H35L133 70Z" fill="${paint('dots')}" opacity=".7"/>
    <path d="M-150 12-139 117 0 161 139 117 150 12" fill="none" stroke="${e}" stroke-width="2" opacity=".66"/>
    <path d="M0 148 9 157 0 166-9 157Z" fill="${lit ? gold : e}" stroke="${c}" stroke-width="2"/>
    ${symbol('pole', 0, 0)}${[-130, 130].map((x) => `<g transform="translate(${x} 1)"><rect x="-10" y="-13" width="20" height="26" rx="5" fill="${b}" stroke="${ink}" stroke-width="3"/><rect x="-8" y="-11" width="16" height="15" rx="3" fill="${a}"/><rect x="-7" y="-10" width="14" height="4" rx="2" fill="${e}"/></g>`).join('')}
    ${text(0, 49, names[j], 36, [128, 97, 97][j], 7, warm, 4)}
    ${text(-37, 112, num, long ? 59 : 65, long ? 169 : 131, 9)}${text(long ? 85 : 77, 108, 'PTS', 31, 59, 7, warm, 4)}
    ${lit ? `<g fill="#fff38d">${symbol('star', -154, 95, 0.78)}${symbol('star', -128, 130, 0.52)}${symbol('star', 150, 77, 0.58)}</g>` : ''}</g>`;
  }
  const floor = `<rect y="345" width="1200" height="150" fill="${paint('prize')}"/>
    <path fill="${paint('grain')}" d="M0 375H124L62 495H0ZM1200 375H1076L1146 495H1200Z"/>
    <rect y="345" width="1200" height="35" fill="${paint('stage')}" stroke="${ink}" stroke-width="5"/>
    <rect y="346" width="1200" height="6" fill="#d4c9ff"/>
    <rect y="378" width="1200" height="7" fill="${ink}"/>
    ${many(11, (i) => `<g transform="translate(${i * 120} 358)"><path d="M0-3-7 19" stroke="#241a53" stroke-width="5"/><circle cx="12" cy="6" r="4" fill="${ink}"/><circle cx="12" cy="4" r="3" fill="#978cd6"/></g>`)}
    ${colors.map(([a], j) => `<g transform="translate(${200 + 400 * j} 359) skewX(-14)">${[-1, 0, 1].map((m) => `<rect x="${m * 78 - 36}" width="72" height="10" fill="${a}"/>`).join('')}</g>`).join('')}`;
  function fighter(j, id, i, n) {
    const [a, b, , e] = colors[j],
      champ = last && leaders[j] === id;
    const offset = last
      ? [
          [-155, -112, -68, 0, 53, 90, 125, 161],
          [-66, 0, 66],
          [-155, -95, 0, 69, 112, 158],
        ][j][i]
      : (i - (n - 1) / 2) * Math.min(62, 319 / (n - 1));
    const x = Math.round(200 + j * 400 + offset),
      left = offset > 0,
      s = champ ? 1.11 : id === 0 ? 1.03 : (n > 8 ? 0.84 : 0.91) + 0.056 * Math.sin(14 * id);
    const h = champ ? 0 : (id % 4) * 1.2,
      v = last && j === 0 && !champ && id % 2 ? -7 : 0;
    const stick = (path, color, width = 8) =>
      `<path d="${path}" stroke="${ink}" stroke-width="${width + 4.5}"/><path d="${path}" stroke="${color}" stroke-width="${width}"/>`;
    const leg1 = id % 2 ? 'M0-31-10-18-8-5-11-5' : 'M0-31-1-17-12-5-14-5';
    const leg2 = id % 3 ? 'M0-31 8-19 9-5 12-5' : 'M0-31 7-18 14-5 16-5';
    const arm1 = champ ? 'M0-51-15-59-23-74' : last && j === 0 ? 'M0-50-12-51-17-60' : 'M0-49-10-41-9-36';
    const arm2 = champ
      ? 'M0-51 15-60 23-74'
      : last && j === 0
        ? 'M1-49 10-49 18-60'
        : id % 2
          ? 'M1-51 12-44 19-53'
          : 'M1-50 13-47 18-54';
    return `<g data-player="${id}" data-pos="${x}" transform="translate(${x} 345)">
      <g data-motion="">
      ${id === 0 && !last ? '<g transform="translate(0 -133)"><path d="M-40 0H40V28H8L0 38-8 28H-40Z" fill="#fff9e7" stroke="#110e2a" stroke-width="3" stroke-linejoin="round"/><text y="22" text-anchor="middle" style="font:400 23px Titan" fill="#191239">YOU</text></g>' : ''}
      <ellipse rx="19" ry="4.5" fill="#080721" opacity=".45"/>
      ${champ ? `<ellipse cy="-42" rx="88" ry="86" fill="${paint('champ')}"/>` : ''}
      <g transform="translate(0 ${v}) scale(${left ? -s : s} ${s})" stroke-linejoin="round" stroke-linecap="round">
      <g fill="none"><g data-leg="1">${stick(leg1, b)}</g><g data-leg="-1">${stick(leg2, a)}</g>
      ${stick(arm1, b, 7)}${stick('M0-31 1-49', a, 10)}${stick(arm2, a, 7)}</g>
      <g transform="translate(2 ${-64 + h}) rotate(${left ? 5 : -5})">
      <circle r="14" fill="${paint('visor' + j)}" stroke="${ink}" stroke-width="2.8"/>
      <path d="M-11-5Q-8-13 1-11L-1-9Q-6-9-11-5" fill="${e}"/>
      <rect x="-7" y="-2.7" width="21.9" height="6.4" rx="3.2" fill="${ink}"/>
      <path d="M4-.1h3.5M10-.1H12" fill="none" stroke="white" stroke-width="1.6"/>
      ${id === 0 ? `<g fill="white" stroke="${ink}" stroke-width="2.1"><path d="M-12-8-33-15Q-36-14-34-10L-14-4-29-4Q-33-2-30 1L-12-2Z"/><path d="M-14-10Q-2-8 15-10L15-5Q-1-3-14-5Z"/></g>` : ''}
      ${champ ? symbol('crown', 0, -10, 0.95, id === 16 ? 10 : 0) : ''}</g></g></g></g>`;
  }
  const confetti = last
    ? many(86, (i) => {
        const x = Math.round(rnd() * 1200),
          y = 175 + Math.round(rnd() * 121);
        if (y > 265 || (y < 211 && Math.abs((x % 400) - 200) < 71)) return '';
        return `<rect x="${x}" y="${y}" width="${i % 3 ? 3 : 5}" height="${i % 3 ? 10 : 5}" transform="rotate(${Math.round(160 * rnd())} ${x} ${y})" fill="${[gold, '#43bdff', '#ff547e', '#b990ff', warm][i % 5]}"/>`;
      })
    : '';
  function award(j) {
    const big = gems[j] === 600,
      medium = gems[j] === 300;
    return `<g transform="translate(${200 + 400 * j} 439)"><path d="M-146-54H146L103 56H-103Z" fill="${paint('beam' + j)}"/>
    ${big ? `<ellipse rx="175" ry="66" fill="${paint('champ')}" opacity=".45"/>` : ''}
    <g data-prize="${j}">${symbol('gem', big ? -97 : medium ? -83 : -76, -2, big ? 1 : 0.72)}
    ${text(big ? 37 : 31, big ? 24 : 20, String(gems[j]), big ? 78 : 61, big ? 173 : medium ? 132 : 116, 9, big ? gold : warm, 6)}
    ${big ? `<g fill="#fff294">${symbol('star', -125, -33, 0.82)}${symbol('star', -98, 35, 0.44)}${symbol('star', 105, -34, 0.66)}</g>` : ''}</g></g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 495" width="100%" style="display:block;height:auto;overflow:hidden" role="img" data-league-day="${d}" aria-label="${last ? 'Season results' : 'Day ' + (d + 1) + ', projected prizes'}. ${names.map((name, j) => name + ' ' + points[j] + ' points, ' + gems[j] + ' Gems for the leader').join('. ')}.">
    ${defs}${bg}${floor}${many(3, banner)}${confetti}${ids.map((team, j) => team.map((id, i) => fighter(j, id, i, team.length)).join('')).join('')}${many(3, award)}</svg>`;
}
function changeLeagueArt(container, day, prefix = 'arena') {
  const old = Array.from(container.querySelectorAll('[data-player]'));
  const from = new Map(old.map((el) => [el.dataset.player, Number(el.dataset.pos)]));
  container.innerHTML = leagueArt(day, prefix);
  if (
    !old.length ||
    !Element.prototype.animate ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return;
  for (const player of container.querySelectorAll('[data-player]')) {
    const id = Number(player.dataset.player),
      delta = from.get(player.dataset.player) - Number(player.dataset.pos);
    if (!delta) continue;
    const delay = (id * 19) % 105,
      duration = 310 + Math.min(Math.abs(delta) * 0.59, 510);
    const rise = Math.abs(delta) > 170 ? (id === 0 ? 52 : 18 + (id % 4) * 6) : 6;
    const move = player.querySelector('[data-motion]');
    const shift = (x, y) => 'translate(' + x + 'px,' + y + 'px)';
    move.animate(
      [
        { transform: shift(delta, 0) },
        { transform: shift(0.5 * delta, -rise), offset: 0.5 },
        { transform: shift(0, 0) },
      ],
      { delay, duration, fill: 'backwards', easing: 'cubic-bezier(.38,.03,.2,1)' },
    );
    if (Math.abs(delta) > 35)
      for (const leg of player.querySelectorAll('[data-leg]')) {
        leg.style.transformOrigin = '0px -31px';
        const angle = Number(leg.dataset.leg) * 23;
        leg.animate(
          [0, angle, 0, -angle, 0].map((n) => ({ transform: 'rotate(' + n + 'deg)' })),
          { duration: duration / 3, delay, iterations: 3 },
        );
      }
  }
  for (const prize of container.querySelectorAll('[data-prize]')) {
    prize.animate(
      [
        { transform: 'scale(.95)', opacity: 0.65 },
        { transform: 'scale(1.04)', opacity: 1 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { delay: 250, duration: 330, fill: 'backwards', easing: 'ease-out' },
    );
  }
}
