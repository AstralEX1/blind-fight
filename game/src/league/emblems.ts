export const cup = `<svg class="lg-cup" viewBox="0 0 48 48" aria-hidden="true">
  <g stroke="#372353" stroke-width="3.4" stroke-linejoin="round">
    <path d="M11 9H4v5q0 11 14 11M37 9h7v5q0 11-14 11" fill="none" stroke="#ffb62f" stroke-width="5"/>
    <path fill="#ffac2e" d="M21 24h6v10l7 3v5H14v-5l7-3z"/>
    <path fill="#ffdf50" d="M10 5h28l-2 12q-2 12-12 13-10-1-12-13z"/>
  </g><path fill="#ff9d25" d="M33 8h3l-2 9q-2 10-10 11-6-1-8-6 15 2 17-14"/>
  <path fill="#fff7ae" d="M14 8h13l-10 3 1 7z"/><path fill="#aa502a" d="m24 10 2 4 5 1-4 3 1 5-4-3-4 3 1-5-4-3 5-1z"/>
</svg>`;
export const banner = (rank: number) => `<svg class="lg-banner" viewBox="0 0 48 54" aria-hidden="true">
  <path fill="#352461" stroke="#15102d" stroke-width="3" d="M6 6h36v44L24 41 6 50z"/>
  <path fill="${['','#ffcd32','#cbe5ff','#f6985d'][rank]}" d="M9 8h30v36l-15-8-15 8z"/>
  <path opacity=".18" d="M24 9h15v35l-15-8Z"/>
  <path fill="#36245e" d="m24 12 4 8 8 1-6 6 1 8-7-4-7 4 1-8-6-6 8-1z"/>
  <path stroke="#17112b" stroke-width="9" stroke-linecap="round" d="M5 6h38"/>
  <path stroke="#ffe388" stroke-width="4" stroke-linecap="round" d="M5 6h38"/>
</svg>`;
const paths = {
  close: 'M6 6l12 12M6 18 18 6',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  edit: 'M4 16 16 4l4 4L8 20l-5 1zM13 7l4 4',
  search: 'M16.7 16.7 21 21M18 11a7 7 0 1 0-14 0 7 7 0 1 0 14 0',
  plus: 'M4 12h16M12 4v16',
  refresh: 'M20 10a8.2 8.2 0 0 0-14-4L3 9m0-5v5h5M4 14a8.2 8.2 0 0 0 14 4l3-3m0 5v-5h-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v6l4 2',
  people: 'M10 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6M3 19q0-5 7-5t7 5M16 5q5 2 1 6m1 3q4 1 4 5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 16v-4M12 8v.25',
  done: 'M4 12l5 5L20 6',
};
export type Icon = keyof typeof paths;
export function icon(id: Icon) {
  return `<svg class="lg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[id]}"/></svg>`;
}

// Generated portraits are a public league badge, independent of a player's local loadout.
const colors = ['#ff587f','#42caff','#bc85fd','#44deb4','#ff9557','#f272d5','#a2dc52','#8294ff'];
const marks = [
  'M24 10l4 10h10l-8 7 3 10-9-6-9 6 3-10-8-7h10z',
  'M11 16l8 5 5-9 5 9 8-5-4 16H15z',
  'M28 8 13 26h9l-4 13 17-21h-9z',
  'M11 19l13 5 13-5-4 9-9 6-9-6zM24 10l6 7-6 4-6-4z',
  'M24 11 11 23l13 13 13-13zM24 19l4 4-4 5-4-5z',
];

export function shield(id: number) {
  return `<svg class="lg-shield" viewBox="0 0 48 52" aria-hidden="true">
    <path d="M3 10 24 3l21 7v16Q45 41 24 49 3 41 3 26Z" fill="${colors[(id*3+1)%8]}" stroke="#15132e" stroke-width="4"/>
    <path d="M24 5 5 12v5l19-7 19 7v-5z" fill="white" opacity=".55"/>
    <path d="M24 6v41q19-8 19-20V12Z" fill="#1d1048" opacity=".23"/>
    <path d="${marks[id%marks.length]}" fill-rule="evenodd" fill="#191538"/>
  </svg>`;
}

export function avatar(id: number, crown = false) {
  const hue = colors[id%8], accent = colors[(id*5+1)%8];
  const tilt = (id%5-2)*3;
  return `<svg class="lg-avatar" viewBox="0 0 86 86" aria-hidden="true" stroke-linejoin="round">
    <rect x="3" y="3" width="80" height="80" rx="22" fill="#151134" stroke="${hue}" stroke-width="3"/>
    <path d="M8 60 61 6q18 1 19 18v8L30 80q-20 1-22-20" fill="${hue}" opacity=".18"/>
    <g transform="rotate(${tilt} 43 43)" stroke="#100e29" stroke-width="3">
      <path d="M24 61Q6 54 6 42q8 3 20 2l9 13-25 8z" fill="${accent}"/>
      <path d="M22 75q19-27 43 0" fill="${hue}"/>
      <path d="M24 60q17 5 37-3l-4 11q-19 8-33-1z" fill="${accent}"/>
      <circle cx="44" cy="39" r="26" fill="${hue}"/>
      <path stroke="none" fill="#221045" opacity=".27" d="M20 45q23 19 48-15 6 21-13 31-23 10-35-16"/>
      <path stroke="none" fill="none" d="M25 32h38"/>
      <path d="M28 24q9-9 21-7" fill="none" stroke="#fff" stroke-linecap="round" stroke-width="4" opacity=".48"/>
      <path fill="#171432" d="M23 31q20 9 45-2l1 14q-14 17-36 5z"/>
      <path fill="#fff9e7" stroke="none" d="m33 37 13 5q-10 9-13-5m20 4 12-7q-3 15-12 7"/>
      ${crown ? '<path d="m23 19-3-15 13 7 8-10 6 12 15-6-7 16z" fill="#ffcd37"/><path fill="#ff6080" stroke-width="2" d="m40 9 4 6-5 5-4-6z"/>' : ''}
    </g>
  </svg>`;
}
