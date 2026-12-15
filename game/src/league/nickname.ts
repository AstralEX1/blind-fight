// First-visit nickname (Alex 2026-12-15: «чтоб можно было вводить никнейм когда человек заходит первый раз»).
// The name lives in this browser and is copied to the league profile with the existing `rename` action, so
// matchmaking seats and the profile page show it. Friend rooms send it as the seat name.
// Nothing here touches Sepolia. Typing the name is a human input, so the visit prefund (chain/prefund.ts) starts
// while the player types.
//
// Two keys: KEY = the name this browser wants; SYNCED = the last name the league server confirmed for this profile.
// KEY !== SYNCED means a copy is pending. A pending copy is sent only if the server still holds SYNCED (or the
// untouched default 'Rook XXXXXXXX'); otherwise another tab or the profile page renamed it later and that wins.
import { leagueRequest, leagueUrl, serverUrl } from '../net/client';

const KEY = 'bf.nick.v1';
const SYNCED = 'bf.nick.synced.v1';
/** Same rule as the server's nameOf() in server/src/league.ts. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{2,15}$/u;
const DEFAULT_RE = /^Rook [0-9A-F]{8}$/; // server/src/league.ts identify()
const SKIP_PARAMS = ['receipt', 'scanner', 'duel'];

const params = () => new URLSearchParams(location.search);
/** Practice is local-only, and a custom ?mp server has no league profile: no league traffic from either. */
const leagueReachable = () => !params().has('practice') && serverUrl() === leagueUrl();

export function cleanName(value: string): string {
  return value.normalize('NFKC').trim().replace(/ +/g, ' ');
}
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
export function nickname(): string | null {
  const v = read(KEY);
  return v && NAME_RE.test(v) ? v : null;
}
function store(name: string, confirmed: boolean) {
  try {
    localStorage.setItem(KEY, name);
    if (confirmed) localStorage.setItem(SYNCED, name);
  } catch { /* Private mode: this tab only. */ }
  window.dispatchEvent(new CustomEvent('bf:nickname', { detail: { name } }));
}
const pending = () => { const k = nickname(); return !!k && read(SYNCED) !== k; };

type PushResult = null | 'taken' | 'invalid' | 'offline' | 'skipped';
/** Renames the league profile. null = the server confirmed `name`. */
async function pushName(name: string): Promise<PushResult> {
  if (!leagueReachable()) return 'skipped';
  try {
    const board = await leagueRequest({ op: 'rename', name });
    if (board.me.name !== name) return 'offline';
    store(name, true);
    return null;
  } catch (err) {
    const text = err instanceof Error ? err.message : '';
    return /taken/i.test(text) ? 'taken' : /Use 3/.test(text) ? 'invalid' : 'offline';
  }
}

/** Later visit with a pending copy: send it only if nobody renamed the profile since our last confirmed copy. */
async function retryPending(click: () => void): Promise<void> {
  if (!leagueReachable() || !pending()) return;
  let server: string;
  try { server = (await leagueRequest({ op: 'view' })).me.name; } catch { return; }
  const want = nickname()!, last = read(SYNCED);
  if (server === want) { store(want, true); return; }
  if (last ? server !== last : !DEFAULT_RE.test(server)) { store(server, true); return; } // A newer rename elsewhere wins.
  const result = await pushName(want);
  if (result === 'taken' || result === 'invalid') askNickname(click, MESSAGES[result]);
}

const ADJ = ['Swift', 'Silent', 'Iron', 'Lucky', 'Wild', 'Sly', 'Bold', 'Neon', 'Shadow', 'Frost', 'Blaze', 'Rapid'];
const NOUN = ['Fox', 'Wolf', 'Hawk', 'Viper', 'Tiger', 'Raven', 'Shark', 'Cobra', 'Lynx', 'Bear', 'Falcon', 'Mantis'];
function suggestion(): string {
  const r = crypto.getRandomValues(new Uint32Array(3));
  return `${ADJ[r[0] % ADJ.length]}${NOUN[r[1] % NOUN.length]}${10 + (r[2] % 90)}`;
}

const MESSAGES: Record<'taken' | 'invalid', string> = { taken: 'Name taken', invalid: '3–16 letters or numbers' };

/** Opens the name dialog. Without a usable saved name (first visit, or a pending name was taken) Escape keeps the suggestion. */
export function askNickname(click: () => void = () => undefined, error = ''): void {
  if (document.getElementById('bf-nick')) return;
  const current = nickname();
  const first = !current || !!error;
  const dialog = document.createElement('dialog');
  dialog.id = 'bf-nick';
  dialog.className = 'home-sheet bf-nick';
  dialog.setAttribute('aria-labelledby', 'bf-nick-title');
  dialog.innerHTML = `<form method="dialog" novalidate>
      <header><h2 id="bf-nick-title">YOUR NAME</h2>${first ? '' : '<button type="button" data-close aria-label="Close">×</button>'}</header>
      <div class="bf-nick-row">
        <input id="bf-nick-input" name="nick" maxlength="16" autocomplete="nickname" autocapitalize="off" spellcheck="false"
          aria-describedby="bf-nick-msg" aria-label="Your name" required>
        <button type="button" class="bf-nick-dice" aria-label="Random name" data-bf-tip="Random name">🎲</button>
      </div>
      <p id="bf-nick-msg" class="bf-nick-msg" role="status" aria-live="polite"></p>
      <button type="submit" class="bf-nick-ok">OK</button>
    </form>`;
  document.querySelector('#screen-start')?.append(dialog);
  const input = dialog.querySelector<HTMLInputElement>('input')!;
  const msg = dialog.querySelector<HTMLElement>('.bf-nick-msg')!;
  const ok = dialog.querySelector<HTMLButtonElement>('.bf-nick-ok')!;
  const dice = dialog.querySelector<HTMLButtonElement>('.bf-nick-dice')!;
  let suggested = suggestion();
  input.value = error || !current ? suggested : current;
  let busy = false;
  const valid = () => NAME_RE.test(cleanName(input.value));
  const refresh = () => {
    ok.disabled = busy || !valid();
    input.setAttribute('aria-invalid', String(!valid() && input.value.length > 0));
    msg.textContent = input.value.length && !valid() ? MESSAGES.invalid : '';
  };
  const lock = (on: boolean) => {
    busy = on;
    input.readOnly = on;
    dice.disabled = on;
    ok.textContent = on ? '…' : 'OK';
    dialog.toggleAttribute('aria-busy', on);
    refresh();
  };
  input.addEventListener('input', refresh);
  dice.onclick = () => { if (busy) return; click(); input.value = suggested = suggestion(); refresh(); input.focus(); };
  dialog.querySelector<HTMLButtonElement>('[data-close]')?.addEventListener('click', () => { if (!busy) { click(); dialog.close(); } });
  const submit = async (name: string) => {
    if (busy || !NAME_RE.test(name)) return;
    if (name === current && !pending() && !error) { dialog.close(); return; }
    lock(true);
    const result = await pushName(name);
    lock(false);
    if (result === 'taken' || result === 'invalid') {
      msg.textContent = MESSAGES[result];
      input.focus();
      input.select();
      return;
    }
    // Offline, Practice or a custom server: keep the name here; the next league visit copies it (retryPending).
    store(name, result === null);
    dialog.close();
  };
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (busy) return;
    if (first) void submit(suggested); // Escape keeps the shown suggestion and never leaves the player nameless.
    else dialog.close();
  });
  dialog.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); click(); void submit(cleanName(input.value)); });
  dialog.addEventListener('close', () => dialog.remove());
  refresh();
  if (error) msg.textContent = error;
  dialog.showModal();
  input.focus();
  input.select();
}

/** On the home screen: ask once on the first visit; later visits retry a pending league copy. */
export function initNickname(click: () => void): void {
  const p = params();
  if (SKIP_PARAMS.some(name => p.has(name))) return;
  const home = document.querySelector<HTMLElement>('#screen-start');
  if (!home) return;
  // Menu entry to change the name later.
  const guide = home.querySelector('#bf-guide');
  if (guide && !home.querySelector('#bf-name-edit')) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.id = 'bf-name-edit';
    edit.setAttribute('aria-haspopup', 'dialog');
    const label = () => { edit.textContent = nickname() ?? 'Your name'; };
    label();
    edit.dataset.bfTip = 'Change your name';
    edit.onclick = () => { click(); edit.closest('dialog')?.close(); askNickname(click); };
    window.addEventListener('bf:nickname', label);
    guide.before(edit);
  }
  if (nickname()) { void retryPending(click); return; }
  // Automated browser suites start fresh and would meet this modal on every run; `?nick` forces it for its own test.
  if (navigator.webdriver && !p.has('nick')) return;
  // Wait until home is visible and idle. A player who already pressed PLAY is not interrupted; ask on the next visit.
  let started = false;
  const play = home.querySelector<HTMLElement>('#btn-play');
  const onPlay = () => { started = true; };
  play?.addEventListener('pointerdown', onPlay, { capture: true });
  play?.addEventListener('click', onPlay, { capture: true });
  const timer = window.setInterval(() => {
    if (nickname() || started) { window.clearInterval(timer); return; }
    if (home.hidden || !home.getClientRects().length || document.querySelector('dialog[open], [aria-busy="true"]')) return;
    window.clearInterval(timer);
    askNickname(click);
  }, 400);
}

/** The profile page renamed the fighter: keep this browser's copy in step, so the next visit does not undo it. */
export function rememberNickname(name: string): void {
  if (NAME_RE.test(name)) store(name, true);
}
