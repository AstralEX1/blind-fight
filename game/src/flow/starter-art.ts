import type { StarterId } from '../sim/starters';

const names = { fists: 'Fists', sword: 'Blade', pistol: 'Pistol', sniper: 'Sniper' } as const;

// Single-colour emblems for the draft, collection and tiny battle sockets.
const shapes: Record<StarterId, string> = {
  fists: `<path d="M8 19a5 5 0 0 1 10 0v10H8zm12-6a5 5 0 0 1 10 0v16H20zm12 0a5 5 0 0 1 10 0v16H32zm12 5a5 5 0 0 1 10 0v11H44zM8 32h22l-5 6-2 8 4 1 3-8 7-7h17v6l-7 8v3H17v-3l-9-8zM16 52h32v8H16z"/>`,
  sword: `<path d="M56 5 41 9 17 36l5 5 25-24-22 26 4 4 26-25 4-15zM7 29l-4 5 10 10-7 8-3 1v6l6 2 4-3v-3l7-6 10 10 5-4zM8 5l2 7 7 2-7 2-2 7-2-7-6-2 6-2zM50 38l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>`,
  pistol: `<g transform="rotate(-18 32 32)"><path d="M8 11h48l4 3v11H5V15zM5 28h49l-4 6H39l-4 10H22l-3 11H4l6-20zm20 6-2 7h9l3-7h-5l-1 4-2-1v-3z" fill-rule="evenodd"/><path d="M3 57h17v3H3z"/><path d="M14 15l-2 6m7-6-2 6m7-6-2 6" fill="none" stroke="var(--kit-shadow,#24213d)" stroke-width="2.5"/></g>`,
  sniper: `<g transform="rotate(-31 32 32)"><path d="M2 24h34l4 4h19v-2h5v9h-5v-2H41v4H31l4 9h-7l-4-9h-5l-2 7h-6v-9l-9 6H0V24zM12 13h5v2h13v-2h6v9h-6v-2H17v2h-5zM38 38h4l5 9h-4z"/></g><path d="M8 6l2 6 6 2-6 2-2 6-2-6-5-2 5-2zM52 34l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>`,
};
export const starterName = (id: StarterId): string => names[id];
export const starterIcon = (id: StarterId): string =>
  `<svg class="kit-art" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">${shapes[id]}</svg>`;
