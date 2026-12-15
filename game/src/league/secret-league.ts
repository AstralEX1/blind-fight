// Secret League client screens (ARCH §5): faction pick sheet, 7-day board, Jackpot sheet, the PLAY flow and the toast.
// Pure HTML builders are exported for scripts/secret-league-test.ts. DOM work happens only inside functions.
import { FACTIONS, crest, factionOf, type FactionId } from './factions';
import { linkGems, loadLeague, leagueConfigured, localPoints, rememberPick, pendingPick, recheckLocal } from './rated';
export type { FactionId } from './factions';

// ---- §5 SDK shapes (stub until game/src/chain/sdk/league.ts lands; same names and fields) ----
export const FACTION_COUNT = 3;
export const MAX_STARTS = 10;
export const DAYS = 7;
export interface SeasonState { started: boolean; seasonStart: number; day: number; active: boolean; dayLen: number;
  grace: number; nextDayAt: number; ended: boolean }
export interface MyLeague { startsUsed: number; pickedToday: boolean; todayFaction: FactionId | null;
  pts: [number, number, number]; overall: number }
export interface DayResult { day: number; published: boolean; pts: [number, number, number]; counts: [number, number, number] }
export interface JackpotResult { awards: { address: string; reason: 'faction' | 'overall'; faction: FactionId | null; amount: number }[] }
/** The LeagueClient surface the UI uses, plus the source kind. */
export interface LeagueSource {
  live: boolean;
  season(): Promise<SeasonState>;
  days(): Promise<DayResult[]>;
  mine(decrypt?: boolean): Promise<MyLeague>;
  pickFaction(f: FactionId): Promise<string>;
  startRated(matchId: string): Promise<string | 'skipped'>;
  creditOf(matchId: string): Promise<'credited' | 'skipped' | 'pending'>;
  jackpot(): Promise<JackpotResult | null>;
  address(): string | null;
}

// ---- play mode (read by Ui.difficulty and rated.ts) ----
export type PlayMode = 'rated' | 'unranked' | 'practice';
let mode: PlayMode = 'unranked';
export const playMode = (): PlayMode => mode;
export function setPlayMode(next: PlayMode): void { mode = next; }
/** PLAY always faces the Medium bot (preset `normal`); Practice uses its own radio buttons. */
export const playDifficulty = (): 'normal' => 'normal';

// ---- demo source: clearly fake sample data, no network ----
const SAMPLE_DAYS: DayResult[] = Array.from({ length: DAYS }, (_, day) => day < 2
  ? { day, published: true, pts: day ? [61, 88, 47] : [72, 54, 93], counts: day ? [5, 7, 4] : [6, 4, 8] }
  : { day, published: false, pts: [0, 0, 0], counts: [0, 0, 0] });
export function demoSource(): LeagueSource {
  return {
    live: false,
    season: async () => ({ started: false, seasonStart: 0, day: 2, active: false, dayLen: 86400, grace: 1800, nextDayAt: 0, ended: false }),
    days: async () => SAMPLE_DAYS,
    mine: async () => ({ startsUsed: 3, pickedToday: false, todayFaction: null, pts: [14, 0, 9], overall: 23 }),
    pickFaction: async () => { throw new Error('Season not started'); },
    startRated: async () => 'skipped',
    creditOf: async () => 'skipped',
    jackpot: async () => null,
    address: () => null,
  };
}

/** One rated match's own points as this browser saw them (rated.ts). `state` is the league credit, read later. */
export interface LocalPoints { match: string; season: number; day: number; faction: FactionId; pts: number;
  state: 'sealed' | 'credited' | 'skipped' }
export interface LeagueView { live: boolean; season: SeasonState; days: DayResult[]; me: MyLeague; decrypted: boolean;
  jackpot: JackpotResult | null; address: string | null; local?: LocalPoints[] }

// ---- wording shared by tooltips (owner rule 2026-12-14) ----
export const SEALED_NOTE = 'Sealed: counts in the public daily total after the day is revealed.';
const COUNT_NOTE = 'players who picked this side that day';
const PRIVACY_NOTE = 'Daily totals and pick counts open after each day. A day with a single player reveals that player\'s side. At season close player points become public, daily picks do not.';

// ---- pure builders ----
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const num = (n: number) => n.toLocaleString('en-US');
const LOCK = '<svg class="sl-lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="4.5" y="11" width="15" height="10" rx="2.5"/></svg>';
const CROWN = '<svg class="sl-crown" viewBox="0 0 24 18" aria-hidden="true"><path d="m2 5 5 4 5-7 5 7 5-4-2 11H4Z"/></svg>';
const CLOCK = '<svg class="sl-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const GEM = '<svg class="sl-gem" viewBox="0 0 36 32" aria-hidden="true"><path fill="#47bdeb" d="M2 11 9 3h18l7 8-16 19Z"/><path fill="#99faff" d="M2 11 9 3h18l7 8Z"/><path fill="#dcffff" d="m11 11 7-8 7 8-7 19Z"/></svg>';
const MEDAL = '<svg class="sl-medal" viewBox="0 0 48 56" aria-hidden="true" stroke="#15132e" stroke-width="3" stroke-linejoin="round"><path fill="#7a6cf0" d="M13 2h9l6 16h-9zM35 2h-9l-6 16h9z"/><circle cx="24" cy="35" r="18" fill="#ffd84a" stroke-width="3.2"/><circle cx="24" cy="35" r="12" fill="#ffb62f" stroke="none"/><path fill="#fff6ce" stroke="none" d="m24 25 3 6.5 7 .7-5.3 4.7 1.6 7-6.3-3.7-6.3 3.7 1.6-7-5.3-4.7 7-.7Z"/></svg>';
const swatch = (f: FactionId) => `<i class="sl-dot" style="--fc:${factionOf(f).color}" aria-hidden="true"></i>`;
const fvars = (f: FactionId) => { const x = factionOf(f); return `--fc:${x.color};--fi:${x.ink};--fd:${x.deep}`; };
const info = (tip: string, label: string) => `<button type="button" class="sl-info" data-bf-tip="${esc(tip)}" aria-label="${esc(label)}">i</button>`;
const close = (label: string) => `<button type="button" data-dismiss aria-label="${label}">×</button>`;
const preview = (v: LeagueView) => v.live ? '' : `<p class="sl-preview" data-bf-tip="Sample numbers. Nothing here is real until the season starts." tabindex="0"><span>PREVIEW · sample data</span></p>`;
export const dayLabel = (s: SeasonState) => `Day ${Math.min(DAYS, s.day + 1)}/${DAYS}`;

export function seasonLine(s: SeasonState, live: boolean): string {
  if (!live) return 'Season 1';
  if (!s.started) return 'Season not started';
  if (s.ended) return 'Season over';
  return dayLabel(s);
}

/** Season state as a badge: "not started" reads as a countdown stamp, not as a warning. */
function badge(s: SeasonState, live: boolean): string {
  const text = seasonLine(s, live);
  const kind = text === 'Season not started' ? 'soon' : !live || s.ended ? 'over' : 'live';
  const mark = kind === 'soon' ? CLOCK : kind === 'live' ? '<i class="sl-pulse" aria-hidden="true"></i>' : '';
  return `<span class="sl-chip sl-chip-${kind}">${mark}${text}</span>`;
}

/** 10 start marks; used ones are filled. */
export function marksHtml(used: number): string {
  const u = Math.max(0, Math.min(MAX_STARTS, used));
  return `<span class="sl-marks" role="img" aria-label="${u} of ${MAX_STARTS} rated starts used">${
    Array.from({ length: MAX_STARTS }, (_, i) => `<i class="${i < u ? 'used' : ''}"></i>`).join('')}</span>`;
}

/**
 * The day's underdog: the faction with the lowest positive total wears the crown (ask 59). This matches the jackpot,
 * where the fewest season points pays most. Zero totals sit out; a tie for lowest has no crown.
 */
function winnerOf(d: DayResult): number {
  const live = d.pts.filter(p => p > 0);
  if (!live.length) return -1;
  const low = Math.min(...live);
  return live.filter(p => p === low).length === 1 ? d.pts.indexOf(low) : -1;
}

function cell(v: LeagueView, d: DayResult | undefined, day: number, f: FactionId): string {
  const today = v.season.day === day && v.season.active;
  const t = today ? ' sl-col-today' : '';
  if (d?.published) {
    const win = winnerOf(d) === f;
    return `<td class="sl-open${win ? ' sl-win' : ''}${t}" data-bf-tip="${factionOf(f).label} · Day ${day + 1} · ${num(d.pts[f])} points · ${num(d.counts[f])} ${COUNT_NOTE}${win ? ' · day winner: fewest points' : ''}" tabindex="0">${win ? CROWN : ''}<b>${num(d.pts[f])}</b></td>`;
  }
  const past = v.live ? v.season.started && (day < v.season.day || v.season.ended) : day <= v.season.day;
  if (past || today) return `<td class="sl-sealed${t}" data-bf-tip="Sealed. Points and pick counts open after the day ends." tabindex="0">${LOCK}<span class="sl-sr">sealed</span></td>`;
  return `<td class="sl-future${t}" aria-label="Not yet"><i></i></td>`;
}

let flipOnce = false;
export function boardHtml(v: LeagueView): string {
  const rows = FACTIONS.map(f => `<tr style="${fvars(f.id)}"><th scope="row" data-bf-tip="${f.title}" tabindex="0"><div class="sl-fname">${crest(f, 'sl-crest sl-crest-sm')}<span>${f.label}</span></div></th>${
    Array.from({ length: DAYS }, (_, day) => cell(v, v.days.find(d => d.day === day), day, f.id)).join('')}</tr>`).join('');
  const head = Array.from({ length: DAYS }, (_, d) => v.season.day === d && v.season.active
    ? `<th scope="col" class="sl-today" aria-current="date"><small>TODAY</small><span>D${d + 1}</span></th>` : `<th scope="col"><span>D${d + 1}</span></th>`).join('');
  const open = v.decrypted;
  const local = v.local ?? [];
  const counted = (f: number) => local.filter(e => e.faction === f && e.state !== 'skipped').reduce((n, e) => n + e.pts, 0);
  const waiting = (f: number | null) => local.filter(e => (f === null || e.faction === f) && e.state === 'sealed').reduce((n, e) => n + e.pts, 0);
  const skipped = (f: number | null) => local.filter(e => (f === null || e.faction === f) && e.state === 'skipped');
  // Not decrypted: the points this browser tracked (pending cue). Decrypted: the chain value from the SDK.
  const tracked = !open && local.some(e => e.state !== 'skipped');
  const chip = (f: number | null, value: number, tip: string, style: string, extra = '') => {
    const shown = open || (tracked && value > 0);
    const skip = skipped(f);
    const warn = skip.length ? ` Not counted: ${skip.map(e => `match #${e.match} (+${e.pts})`).join(', ')}. The league skipped ${skip.length > 1 ? 'these matches' : 'this match'}.` : '';
    const pend = !open && shown ? ` Tracked in this browser. ${SEALED_NOTE}` : open && waiting(f) ? ` +${num(waiting(f))} still waiting for the league credit.` : '';
    const cls = `sl-chipcard${shown ? ' is-open' : ''}${!open && shown ? ' is-local' : ''}${skip.length ? ' is-warn' : ''}${open && flipOnce ? ' sl-flip' : ''}${extra}`;
    return `<li class="${cls}" style="${style}" data-bf-tip="${esc(tip + pend + warn)}" tabindex="0"><span class="sl-face sl-back">${LOCK}</span><span class="sl-face sl-front"><b>${shown ? num(value) : '?'}</b>${!open && shown ? LOCK : ''}</span>${skip.length ? '<i class="sl-warn" aria-hidden="true">!</i>' : ''}</li>`;
  };
  const val = (f: FactionId) => open ? v.me.pts[f] : counted(f);
  const mine = FACTIONS.map(f => chip(f.id, val(f.id), `Your ${f.label} points. Only you can decrypt them until season close.`, fvars(f.id))).join('')
    + chip(null, open ? v.me.overall : counted(0) + counted(1) + counted(2), 'Overall = your points in all factions.', '--fc:#ffda49;--fi:#3a2a05;--fd:#c98a12', ' sl-total');
  return `<header><h2 id="board-heading">SECRET LEAGUE</h2>${badge(v.season, v.live)}
      ${info('Pick a side each day. Rated matches add sealed points to it. The lowest positive season total earns the biggest prize. ' + PRIVACY_NOTE, 'About Secret League')}
      ${close('Close league')}</header>
    ${preview(v)}
    <table class="sl-board"><thead><tr><td></td>${head}</tr></thead><tbody>${rows}</tbody></table>
    <section class="sl-me" aria-label="Your season">
      <div class="sl-starts" data-bf-tip="Rated starts this season: ${v.me.startsUsed} of ${MAX_STARTS} used. A started match uses one, even if aborted." tabindex="0">
        <small>Starts</small>${marksHtml(v.me.startsUsed)}<span>${v.me.startsUsed}/${MAX_STARTS}</span></div>
      <div class="sl-own"><small>Yours ${tracked ? `<span class="sl-pending" data-bf-tip="${esc('Points from your rated matches, tracked in this browser. ' + SEALED_NOTE + ' Reveal mine reads the chain value.')}" tabindex="0">${LOCK}pending</span>` : LOCK}</small><ul>${mine}</ul>
        ${open ? '' : '<button type="button" id="sl-decrypt" data-bf-tip="Decrypt your points in this browser. Nobody else can.">Reveal mine</button>'}
      </div>
    </section>`;
}

export function factionHtml(v: LeagueView, chosen: FactionId | null): string {
  const open = v.live && v.season.active;
  const y = v.days.find(d => d.day === v.season.day - 1);
  const yWin = y?.published ? winnerOf(y) : -1;
  const yesterday = (f: FactionId) => y?.published
    ? `<span class="sl-yday" data-bf-tip="Yesterday: ${num(y.pts[f])} points · ${num(y.counts[f])} ${COUNT_NOTE}${f === yWin ? ' · day winner: fewest points' : ''}">${f === yWin ? CROWN : ''}<b>${num(y.pts[f])}</b><small>yesterday</small></span>`
    : v.season.day > 0 ? `<span class="sl-yday sl-ysealed" data-bf-tip="Yesterday is sealed until its totals open.">${LOCK}<small>sealed</small></span>` : '';
  const choices = FACTIONS.map(f => `<button type="button" class="sl-faction" data-faction="${f.id}" aria-pressed="${chosen === f.id}" style="${fvars(f.id)}"${open ? '' : ' disabled'}>
      <span class="sl-art">${crest(f)}</span><span class="sl-name">${f.label}</span>${yesterday(f.id)}<i class="sl-check" aria-hidden="true"></i></button>`).join('');
  return `<header><h2 id="faction-heading">${v.live && v.season.started ? dayLabel(v.season) : 'PICK A SIDE'}</h2>
      ${open ? '' : badge(v.season, v.live)}
      ${info('Score high for a low-scoring faction. Its top eligible player can win 600 Gems. Your pick and your points stay encrypted. ' + PRIVACY_NOTE, 'About factions')}
      ${close('Close faction pick')}</header>
    ${preview(v)}
    <div class="sl-factions" role="group" aria-label="Faction for today">${choices}</div>
    <button type="button" id="sl-lock" class="sl-cta" ${open && chosen !== null ? '' : 'disabled'}>${LOCK}<span>LOCK &amp; PLAY</span></button>
    <p class="sl-note" data-bf-tip="Your pick is encrypted on Sepolia when the match starts. It stays locked until the day ends." tabindex="0">${LOCK} Locked for today · encrypted</p>`;
}

const left = (s: number) => s <= 0 ? '0m' : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : `${Math.ceil(s / 60)}m`;
export function jackpotHtml(v: LeagueView, now = Date.now() / 1000): string {
  const s = v.season;
  const end = s.seasonStart + DAYS * s.dayLen;
  const clock = !v.live ? 'Season 1' : !s.started ? 'Season not started' : s.ended || now >= end ? 'Season over' : `Ends in ${left(end - now)}`;
  const me = v.address?.toLowerCase();
  const awards = v.jackpot?.awards ?? [];
  const mine = awards.filter(a => a.address.toLowerCase() === me).reduce((n, a) => n + a.amount, 0);
  const winners = awards.length ? `<ol class="sl-winners" aria-label="Winners">${awards.slice(0, 8).map(a => `<li${a.address.toLowerCase() === me ? ' class="me"' : ''}>${a.faction === null ? '<span class="sl-star" aria-hidden="true">★</span>' : swatch(a.faction)}<code>${esc(a.address.slice(0, 6) + '…' + a.address.slice(-4))}</code><b>${num(a.amount)}</b>${GEM}</li>`).join('')}</ol>${mine ? `<p class="sl-won">You won ${num(mine)} Gems</p>` : ''}` : '';
  const step = (place: number, amount: number, tip: string) => `<li class="sl-step sl-p${place}" data-bf-tip="${tip}" tabindex="0"><b>${num(amount)}</b><span>${place}</span></li>`;
  return `<header><h2 id="jackpot-heading">JACKPOT</h2>${close('Close jackpot')}</header>
    ${preview(v)}
    <div class="sl-prize" data-bf-tip="In-game Gems. Not money and not a token." tabindex="0">
      <i class="sl-rays" aria-hidden="true"></i>${GEM}<b>1,250</b><span>GEMS</span></div>
    <div class="sl-pools">
      <section class="sl-pool" aria-label="Faction pool: 1,000 Gems, split 600 · 300 · 100 from fewest to most positive season points">
        <h3><span>Faction pool</span>${info('Factions rank by season points from low to high. Zero totals are skipped. Ties split. You count for the faction where you scored most. Player counts are info only.', 'How the faction pool works')}<b>1,000</b></h3>
        <ol class="sl-podium">${step(2, 300, 'Second-lowest positive total. Top eligible player wins 300.')}${step(1, 600, 'Lowest positive season total. Top eligible player wins 600.')}${step(3, 100, 'Third-lowest positive total. Top eligible player wins 100.')}</ol>
        <p class="sl-by">lowest points first</p>
      </section>
      <section class="sl-pool sl-top" data-bf-tip="Highest Overall points across all factions. Ties split." tabindex="0" aria-label="Top Overall: 250 Gems">
        <h3><span>Top Overall</span></h3>${MEDAL}<b>250</b>
      </section>
    </div>
    <p class="sl-clock${clock.startsWith('Ends') ? ' sl-chip-live' : ''}" role="timer">${CLOCK}${clock}</p>
    ${winners}`;
}

/** Results screen line after a rated match: own points at once, credit state in the tooltip (rated.ts paints it). */
export function earnedHtml(e: LocalPoints): string {
  const f = factionOf(e.faction);
  const skip = e.state === 'skipped';
  const tip = skip
    ? `Match #${e.match}: the league skipped this credit. These points do not count.`
    : `Your points from this match, added to ${f.label} today. ${SEALED_NOTE}${e.state === 'credited' ? ' League credit confirmed.' : ''}`;
  return `<p id="sl-earned" class="sl-earned${skip ? ' is-warn' : ''}" style="${fvars(e.faction)}" data-bf-tip="${esc(tip)}" tabindex="0" role="status">`
    + `${swatch(e.faction)}<b>+${num(e.pts)}</b><span>to ${f.label}</span>${skip ? '<i class="sl-warn" aria-hidden="true">!</i><small>not counted</small>' : `${LOCK}<small>sealed</small>`}</p>`;
}

// ---- DOM controller ----
let view: LeagueView | null = null;
let source: LeagueSource | null = null;
let chosen: FactionId | null = null;
let onLocked: (() => void) | null = null;
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);

function sheet(id: string, label: string): HTMLDialogElement {
  let d = document.getElementById(id) as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement('dialog');
    d.id = id;
    $('#screen-start')!.append(d);
  }
  d.className = 'home-sheet sl-sheet';
  d.setAttribute('aria-labelledby', label);
  return d;
}

/** Creates the league dialogs before home wiring runs, then loads data in the background. */
export function mountSecretLeague(): void {
  sheet('home-board', 'board-heading');
  sheet('home-faction', 'faction-heading');
  sheet('home-jackpot', 'jackpot-heading');
  view = { live: false, season: { started: false, seasonStart: 0, day: 0, active: false, dayLen: 86400, grace: 1800, nextDayAt: 0, ended: false },
    days: [], me: { startsUsed: 0, pickedToday: false, todayFaction: null, pts: [0, 0, 0], overall: 0 }, decrypted: false, jackpot: null, address: null };
  paint();
  const faction = $<HTMLDialogElement>('#home-faction')!;
  faction.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.faction) { chosen = Number(b.dataset.faction) as FactionId; paint(); faction.querySelector<HTMLElement>(`[data-faction="${chosen}"]`)?.focus(); }
    if (b.id === 'sl-lock' && chosen !== null) {
      rememberPick(view!.season.day, chosen);
      faction.close();
      const go = onLocked; onLocked = null;
      setPlayMode('rated');
      go?.();
    }
  });
  faction.addEventListener('close', () => { onLocked = null; });
  $('#home-board')!.addEventListener('click', e => {
    if ((e.target as Element).closest('#sl-decrypt')) void reveal();
  });
  $('#btn-jackpot')?.addEventListener('click', () => { if (leagueConfigured()) void linkGems(); });
  document.addEventListener('visibilitychange', refreshVisible);
  window.addEventListener('online', refreshVisible);
  refreshVisible();
}

async function reveal(): Promise<void> {
  const b = $<HTMLButtonElement>('#sl-decrypt');
  if (b) { b.disabled = true; b.textContent = 'Decrypting…'; }
  try {
    view!.me = await source!.mine(true);
    view!.decrypted = true;
    flipOnce = true;
  } catch { toast('Decrypt failed. Try again.'); }
  paint();
  flipOnce = false;
  if (view!.decrypted) $('#home-board .sl-chipcard')?.focus({ preventScroll: true });
}

let refreshing: Promise<LeagueView> | undefined;
let timer: number | undefined;
let retryMs = 1000;

function refreshVisible(): void {
  if (!document.hidden) void refresh().catch(() => { /* Keep the previous view until the scheduled retry. */ });
}

// One request at a time. An inactive contract has no scheduled start; poll until it opens.
export function refresh(): Promise<LeagueView> {
  if (refreshing) return refreshing;
  window.clearTimeout(timer);
  refreshing = readView().then(next => {
    retryMs = 1000;
    if (next.live && !next.season.ended) {
      const delay = next.season.active ? Math.max(10_000, next.season.nextDayAt * 1000 - Date.now()) : 30_000;
      timer = window.setTimeout(refreshVisible, delay);
    }
    return next;
  }, error => {
    timer = window.setTimeout(refreshVisible, retryMs);
    retryMs = Math.min(retryMs * 2, 60_000);
    throw error;
  }).finally(() => { refreshing = undefined; });
  return refreshing;
}

async function readView(): Promise<LeagueView> {
  const src = source ??= await loadLeague();
  const [season, days, me, jackpot] = await Promise.all([src.season(), src.days(), src.mine(false), src.jackpot().catch(() => null)]);
  view = { live: src.live, season, days, me: view?.decrypted ? { ...me, pts: view.me.pts, overall: view.me.overall } : me,
    decrypted: !!view?.decrypted, jackpot, address: src.address(), local: localPoints(season.seasonStart) };
  paint();
  // Matches whose league credit is not confirmed yet: ask the chain again; repaint on a change (warning on skipped).
  if (await recheckLocal(src, season.seasonStart).catch(() => false)) { view.local = localPoints(season.seasonStart); paint(); }
  return view;
}

function paint(): void {
  if (!view) return;
  const set = (id: string, html: string) => { const d = document.getElementById(id); if (d) d.innerHTML = html; };
  const focused = document.activeElement?.id;
  set('home-board', boardHtml(view));
  set('home-faction', factionHtml(view, chosen ?? pendingPick(view.season.day)));
  set('home-jackpot', jackpotHtml(view));
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  paintHome();
}

function paintHome(): void {
  const v = view!;
  const board = $('#btn-board');
  if (board) {
    const f = v.me.todayFaction ?? pendingPick(v.season.day);
    board.querySelector('small')!.textContent = v.live && v.season.started ? dayLabel(v.season) : v.live ? 'Soon' : 'Preview';
    // No pick yet: the dot shows all three faction colours (title.css default).
    if (f === null) board.style.removeProperty('--fc'); else board.style.setProperty('--fc', factionOf(f).color);
    board.dataset.bfTip = v.live && !v.season.started ? 'Season not started · preview of the board' : 'Faction board and your sealed points';
  }
  const practice = new URLSearchParams(location.search).has('practice');
  const starts = $('#rated-starts');
  const terms = $('#solo-terms');
  const rated = v.live && v.season.active && !practice;
  if (starts) {
    starts.hidden = !rated;
    starts.querySelector('div')!.innerHTML = marksHtml(v.me.startsUsed);
    starts.querySelector('span')!.textContent = `${v.me.startsUsed}/${MAX_STARTS}`;
    starts.dataset.bfTip = 'Rated starts this season';
  }
  if (terms && !practice) {
    terms.hidden = rated;
    terms.textContent = 'Medium bot · ' + (!v.live ? 'Season 1' : v.season.started ? v.season.ended ? 'Season over' : 'Unranked' : 'Season not started');
    terms.dataset.bfTip = 'This match does not count for the Secret League.';
  }
}

/** Check an inactive title again on PLAY: the season can open between two polls. Never wait indefinitely for RPC. */
let checkingPlay = false;
export async function beginPlay(start: () => void): Promise<void> {
  if (checkingPlay) return;
  if (leagueConfigured() && !view?.season.started && !document.querySelector('dialog[open]')) {
    checkingPlay = true;
    const play = $('#btn-play');
    play?.setAttribute('aria-busy', 'true');
    const fresh = await Promise.race([refresh().catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 2500))]);
    play?.removeAttribute('aria-busy');
    checkingPlay = false;
    if (document.hidden || $('#screen-start')?.hidden || document.querySelector('dialog[open]')) return;
    if (!fresh) { setPlayMode('unranked'); toast('League unavailable · unranked match'); start(); return; }
  }
  const v = view;
  if (!leagueConfigured() || !v || !v.live || !v.season.active) {
    setPlayMode('unranked');
    toast(!v?.live ? 'League offline · unranked match' : v.season.ended ? 'Season over · unranked match' : 'Season not started · unranked match');
    start();
    return;
  }
  if (v.me.startsUsed >= MAX_STARTS) { setPlayMode('unranked'); toast('No rated starts left · unranked match'); start(); return; }
  if (v.me.pickedToday || pendingPick(v.season.day) !== null) { setPlayMode('rated'); start(); return; }
  chosen = null;
  onLocked = start;
  paint();
  openSheet('home-faction');
}

export function openSheet(id: 'home-faction' | 'home-board' | 'home-jackpot'): void {
  const d = document.getElementById(id) as HTMLDialogElement | null;
  if (!d || d.open) return;
  d.showModal();
  d.scrollTop = 0;
  // Start on the cards, not on the info button (its tooltip would cover the cards).
  if (id === 'home-faction') d.querySelector<HTMLElement>('.sl-faction:enabled')?.focus();
}

/** Short status line; also used by rated.ts ("+N sealed to <faction>"). */
export function toast(text: string): void {
  let t = document.getElementById('sl-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'sl-toast';
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(Number(t.dataset.timer));
  t.dataset.timer = String(window.setTimeout(() => t!.classList.remove('show'), 4200));
}

export const currentView = () => view;
export const currentSource = () => source;
