// First-visit nickname (Alex 2026-12-15: «чтоб можно было вводить никнейм когда человек заходит первый раз»).
// The name lives in this browser and is copied to the league profile with the existing `rename` action, so
// matchmaking seats and the profile page show it. Friend rooms send it as the seat name.
// Nothing here touches Sepolia. Typing the name is a human input, so the visit prefund (chain/prefund.ts) starts
// while the player types.
import { leagueRequest, leagueUrl, serverUrl } from '../net/client';

const KEY = 'bf.nick.v1';
const SYNCED = 'bf.nick.synced.v1';
/** Same rule as the server's nameOf() in server/src/league.ts. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{2,15}$/u;
const SKIP_PARAMS = ['receipt', 'scanner', 'duel'];

export function cleanName(value: string): string {
  return value.normalize('NFKC').trim().replace(/ +/g, ' ');
}
export function nickname(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && NAME_RE.test(v) ? v : null;
  } catch { return null; }
}
function store(name: string, synced: boolean) {
  try {
    localStorage.setItem(KEY, name);
    if (synced) localStorage.setItem(SYNCED, name); else localStorage.removeItem(SYNCED);
  } catch { /* Private mode: this tab only. */ }
}
function synced(): boolean {
  try { return localStorage.getItem(SYNCED) === localStorage.getItem(KEY); } catch { return true; }
}

/** Copies the name to the league profile. Resolves to an error message, or null on success. */
async function pushName(name: string): Promise<string | null> {
  if (serverUrl() !== leagueUrl()) return null; // A custom ?mp server gets no profile.
  try {
    const board = await leagueRequest({ op: 'rename', name });
    if (board.me.name.toLowerCase() !== name.toLowerCase() && board.me.name !== name) return 'Try again';
    store(name, true);
    return null;
  } catch (err) {
    const text = err instanceof Error ? err.message : '';
    return /taken/i.test(text) ? 'Name taken' : /Use 3/.test(text) ? '3–16 letters or numbers' : 'offline';
  }
}

const ADJ = ['Swift', 'Silent', 'Iron', 'Lucky', 'Wild', 'Sly', 'Bold', 'Neon', 'Shadow', 'Frost', 'Blaze', 'Rapid'];
const NOUN = ['Fox', 'Wolf', 'Hawk', 'Viper', 'Tiger', 'Raven', 'Shark', 'Cobra', 'Lynx', 'Bear', 'Falcon', 'Mantis'];
function suggestion(): string {
  const r = crypto.getRandomValues(new Uint32Array(3));
  return `${ADJ[r[0] % ADJ.length]}${NOUN[r[1] % NOUN.length]}${10 + (r[2] % 90)}`;
}

/** Opens the name dialog. `first` = first visit (no saved name yet). */
export function askNickname(click: () => void = () => undefined): void {
  if (document.getElementById('bf-nick')) return;
  const current = nickname();
  const dialog = document.createElement('dialog');
  dialog.id = 'bf-nick';
  dialog.className = 'home-sheet bf-nick';
  dialog.setAttribute('aria-labelledby', 'bf-nick-title');
  dialog.innerHTML = `<form method="dialog" novalidate>
      <header><h2 id="bf-nick-title">YOUR NAME</h2>${current ? '<button type="button" data-close aria-label="Close">×</button>' : ''}</header>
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
  input.value = current ?? suggestion();
  const valid = () => NAME_RE.test(cleanName(input.value));
  const refresh = () => {
    ok.disabled = !valid();
    input.setAttribute('aria-invalid', String(!valid() && input.value.length > 0));
    msg.textContent = input.value.length && !valid() ? '3–16 letters or numbers' : '';
  };
  input.addEventListener('input', refresh);
  dialog.querySelector<HTMLButtonElement>('.bf-nick-dice')!.onclick = () => { click(); input.value = suggestion(); refresh(); input.focus(); };
  dialog.querySelector<HTMLButtonElement>('[data-close]')?.addEventListener('click', () => { click(); dialog.close(); });
  // First visit: Escape keeps the suggested name instead of leaving the player nameless.
  dialog.addEventListener('cancel', e => {
    if (current) return;
    e.preventDefault();
    if (valid()) void submit();
  });
  let busy = false;
  const submit = async () => {
    if (busy || !valid()) return;
    busy = true;
    const name = cleanName(input.value);
    ok.disabled = true;
    ok.textContent = '…';
    const err = name === current && synced() ? null : await pushName(name);
    busy = false;
    ok.textContent = 'OK';
    if (err && err !== 'offline') { msg.textContent = err; ok.disabled = false; input.focus(); input.select(); return; }
    // Offline: keep the name here and copy it to the league on the next visit.
    store(name, !err);
    window.dispatchEvent(new CustomEvent('bf:nickname', { detail: { name } }));
    dialog.close();
  };
  dialog.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); click(); void submit(); });
  dialog.addEventListener('close', () => dialog.remove());
  refresh();
  dialog.showModal();
  input.focus();
  input.select();
}

/** On the home screen: ask once on the first visit; later visits retry an unsynced league copy silently. */
export function initNickname(click: () => void): void {
  const params = new URLSearchParams(location.search);
  if (SKIP_PARAMS.some(p => params.has(p))) return;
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
  const saved = nickname();
  if (saved) {
    if (!synced()) void pushName(saved);
    return;
  }
  // Automated browser suites start fresh and would meet this modal on every run; `?nick` forces it for its own test.
  if (navigator.webdriver && !params.has('nick')) return;
  // Wait until the home screen is actually visible and no other dialog is open
  // (the boot loader, deep links and the faction pick can come first).
  const timer = window.setInterval(() => {
    if (nickname()) { window.clearInterval(timer); return; }
    if (home.hidden || !home.getClientRects().length || document.querySelector('dialog[open]')) return;
    window.clearInterval(timer);
    askNickname(click);
  }, 400);
}

/** The profile page renamed the fighter: keep this browser's copy in step, so the next visit does not undo it. */
export function rememberNickname(name: string): void {
  if (NAME_RE.test(name)) {
    store(name, true);
    window.dispatchEvent(new CustomEvent('bf:nickname', { detail: { name } }));
  }
}
