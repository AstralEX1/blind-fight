// First-visit nickname (Alex 2026-12-15: «чтоб можно было вводить никнейм когда человек заходит первый раз»).
// The name lives in this browser and is copied to the league profile with the existing `rename` action, so
// matchmaking seats and the profile page show it. Friend rooms send it as the seat name.
// Nothing here touches Sepolia. Typing the name is a human input, so the visit prefund (chain/prefund.ts) starts
// while the player types.
//
// Two keys: KEY = the name this browser wants; SYNCED = the last name the league server confirmed for this profile.
// KEY !== SYNCED means the name was saved in Practice, on a custom server or offline. There is no silent background
// rename (it could race a newer rename from another tab): on the next idle league visit the dialog opens again,
// prefilled with the pending name, and the player confirms it.
import { leagueRequest, leagueUrl, serverUrl } from '../net/client';

const KEY = 'bf.nick.v1';
const SYNCED = 'bf.nick.synced.v1';
/** Same rule as the server's nameOf() in server/src/league.ts. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{2,15}$/u;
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



const ADJ = ['Swift', 'Silent', 'Iron', 'Lucky', 'Wild', 'Sly', 'Bold', 'Neon', 'Shadow', 'Frost', 'Blaze', 'Rapid'];
const NOUN = ['Fox', 'Wolf', 'Hawk', 'Viper', 'Tiger', 'Raven', 'Shark', 'Cobra', 'Lynx', 'Bear', 'Falcon', 'Mantis'];
function suggestion(): string {
  const r = crypto.getRandomValues(new Uint32Array(3));
  return `${ADJ[r[0] % ADJ.length]}${NOUN[r[1] % NOUN.length]}${10 + (r[2] % 90)}`;
}

const MESSAGES: Record<'taken' | 'invalid', string> = { taken: 'Name taken', invalid: '3–16 letters or numbers' };

/** Set when any name dialog opened during this page visit: the automatic prompt then waits for the next visit. */
let askedThisVisit = false;

/** Opens the name dialog. `mandatory` (first visit, or a pending name to confirm): no close button, Escape keeps the shown suggestion. */
export function askNickname(click: () => void = () => undefined, mandatory = !nickname()): void {
  if (document.getElementById('bf-nick')) return;
  askedThisVisit = true;
  const current = nickname();
  const first = mandatory;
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
  // A pending name (saved in Practice or offline) is the suggestion to confirm.
  let suggested = current ?? suggestion();
  input.value = suggested;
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
    if (name === current && !pending()) { dialog.close(); return; }
    lock(true);
    const result = await pushName(name);
    lock(false);
    if (!dialog.open) return;
    if (result === 'taken' || result === 'invalid') {
      // Show a fresh free-looking suggestion, so Escape or OK never resubmits the name that just failed.
      suggested = suggestion();
      input.value = suggested;
      refresh();
      msg.textContent = result === 'taken' ? `${name} is taken` : MESSAGES.invalid;
      input.focus();
      input.select();
      return;
    }
    // pushName already stored a confirmed name. Offline, Practice or a custom server: keep it here as pending.
    if (result !== null) store(name, false);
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
  dialog.showModal();
  input.focus();
  input.select();
}

/** On the home screen: ask on the first visit, or to confirm a pending name; Menu reopens it any time. */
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
  // Ask on the first visit, or to confirm a name saved earlier in Practice/offline once the league is reachable.
  const needed = () => !nickname() || (pending() && leagueReachable());
  if (!needed()) return;
  // Automated browser suites start fresh and would meet this modal on every run; `?nick` forces it for its own test.
  if (navigator.webdriver && !p.has('nick')) return;
  // Wait until home is visible and idle. A player who already pressed PLAY is not interrupted; ask on the next visit.
  let started = false;
  const play = home.querySelector<HTMLElement>('#btn-play');
  const onPlay = () => { started = true; };
  play?.addEventListener('pointerdown', onPlay, { capture: true });
  play?.addEventListener('click', onPlay, { capture: true });
  const timer = window.setInterval(() => {
    if (!needed() || started || askedThisVisit) { window.clearInterval(timer); return; }
    if (home.hidden || !home.getClientRects().length || document.querySelector('dialog[open], [aria-busy="true"]')) return;
    window.clearInterval(timer);
    askNickname(click, true);
  }, 400);
}

/** The profile page renamed the fighter: keep this browser's copy in step, so the next visit does not undo it. */
export function rememberNickname(name: string): void {
  if (NAME_RE.test(name)) store(name, true);
}
