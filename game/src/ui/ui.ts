import qrcode from 'qrcode-generator';
import { Difficulty } from '../sim/bot';
import { Card } from '../sim/cards';
import './trackpad-assist.css';
import { beginPlay, playDifficulty, setPlayMode } from '../league/secret-league';

// DOM overlay: start screen, score pips, card pick, match over, and the round-flow presentation
// (kill dim, ROUNDS score circles, Stick Fight announcer words, FIGHT pop, map-swap fade-in). Plain DOM keeps text sharp.
// Evidence for the round flow: research/14c A10-A16 and B (S1, S2, R1-R3, R18), 14b section 7.

interface Handlers {
  onStart(): void;
  onPick?(card: Card): void;
  onRematch(): void;
  sound(name: string): void;
  /** PvP lobby (net/): create a lobby, join the lobby of the invite link, leave the lobby screen. */
  onFriend?(): void;
  onLobbyJoin?(code?: string): void;
  onLobbyReady?(): void;
  onLobbyCancel?(): void;
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Restart a CSS animation that is driven by a class. */
function restart(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** Stick Fight announcer words (research/14c S1). The kill of a player and the kill of the bot read differently. */
const WORDS_WIN = ['REAL NICE', 'SMASHED', 'WOW!', 'OWNAGE', 'SWEET DREAMS', 'GOOD JOB!', 'NICE SHOT!'];
const WORDS_LOSE = ['OUCH!', 'SMASHED', 'OWNED!', 'SWEET DREAMS'];

/** Round end timing in seconds after the kill (research/14c A10-A11: word +0.07, dim ~+0.1, circles +0.12 after the dim, text +0.3 after that). */
export const ROUND_END = { dimAt: 0, dimMs: 60 }; // Arena delays the call itself (END_DIM_AT)

export class Ui {
  private aimAssistInput!: HTMLInputElement;
  private queueTimer?: number;
  private bannerT = 0;
  private warning = 0;
  private worldLabel?: {n:number; name:string; color:string};
  private lastWord = '';
  private clearT = 0;
  private prevPips: string[][] = [[], []];

  constructor(private h: Handlers) {
    // The draft replaces its hint heading on each update. Keep its compact label in the name.
    const flow = document.querySelector('.bf-root');
    if (flow) new MutationObserver(records => {
      for (const { target } of records) {
        if (!(target instanceof HTMLElement) || !target.classList.contains('bf-ticker')) continue;
        target.querySelector('[data-short="INFO +"] .bf-read-toggle')?.setAttribute('aria-label', 'INFO, how private picks work');
      }
    }).observe(flow, { childList: true, subtree: true });
    const option = document.createElement('label');
    option.className = 'trackpad-assist';
    option.innerHTML = '<input id="trackpad-aim-assist" type="checkbox" data-bf-tip="Helps track nearby rivals when aiming with a mouse or trackpad."><span>Aim assist</span>';
    $('#screen-start .title-options').append(option);
    this.aimAssistInput = option.querySelector('input')!;
    $('#btn-play').addEventListener('click', () => {
      h.sound('ui_click');
      const start = () => { $('#screen-start').hidden = true; h.onStart(); };
      if (!$('#difficulty').hidden) { setPlayMode('practice'); start(); return; }
      if ($('#btn-play').dataset.legacyRecovery) {
        delete $('#btn-play').dataset.legacyRecovery;
        setPlayMode('unranked'); start(); return;
      }
      // PLAY = Secret League: today's faction first (if needed), then a rated Medium-bot match, or unranked with a note.
      void beginPlay(start);
    });
    // PLAY VS FRIENDS is matchmaking only. A custom server without matchmaking falls back to a room.
    $('#choose-mode').addEventListener('click', () => {
      if ($('#choose-mode').hasAttribute('aria-controls')) return; // ?rooms: the room sheet opens instead.
      if ($('#choose-ranked').hidden) $('#btn-friend').click();
      else $('#choose-ranked').click();
    });
    $('#choose-ranked').addEventListener('click', () => {
      h.sound('ui_click');
      this.showLobbyNote('MATCHMAKING', '', '', false);
      $('#lobby-ranked').hidden = false;
      $('#btn-ranked').focus();
    });
    $('#queue-room').addEventListener('click', () => {
      h.onLobbyCancel?.();
      $('#btn-friend').click();
    });
    $('#lobby-alternatives a').addEventListener('click', () => h.onLobbyCancel?.());
    $('#btn-friend').addEventListener('click', () => {
      h.sound('ui_click');
      $('#screen-start').hidden = true;
      h.onFriend?.();
    });
    $('#btn-lobby-join').addEventListener('click', () => {
      const typed = ($('#lobby-code-in') as HTMLInputElement).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!$('#lobby-code-row').hidden && typed.length !== 6) { this.showLobbyCode('Enter all 6 characters.'); return; }
      h.sound('ui_click');
      ($('#btn-lobby-join') as HTMLButtonElement).disabled = true;
      h.onLobbyJoin?.($('#lobby-code-row').hidden ? undefined : typed);
    });
    const code = $<HTMLInputElement>('#lobby-code-in');
    const cleanCode = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    code.addEventListener('input', () => {
      code.value = cleanCode(code.value);
      if (code.hasAttribute('aria-invalid')) { code.removeAttribute('aria-invalid'); this.lobbyStatus('', false); }
    });
    code.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text')?.trim();
      if (!text) return;
      const invitation = text.match(/[?&]lobby=([A-Z0-9]{6})(?:&|#|$)/i);
      if (invitation || cleanCode(text).length === 6) {
        event.preventDefault();
        code.value = cleanCode(invitation?.[1] ?? text);
        code.dispatchEvent(new Event('input'));
      }
    });
    code.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      $('#btn-lobby-join').click();
    });
    $('#screen-lobby').addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.repeat) $('#btn-lobby-cancel').click();
    });
    $('#btn-join-code').addEventListener('click', () => {
      h.sound('ui_click');
      h.onLobbyCancel?.(); // Leave any open host room before entering a code.
      this.showLobbyCode();
    });
    $('#btn-lobby-ready').addEventListener('click', () => {
      h.sound('ui_click');
      ($('#btn-lobby-ready') as HTMLButtonElement).disabled = true;
      h.onLobbyReady?.();
    });
    $('#btn-lobby-cancel').addEventListener('click', () => {
      h.sound('ui_click');
      $('#screen-lobby').hidden = true;
      h.onLobbyCancel?.();
      $('#choose-mode').focus();
    });
    $('#btn-lobby-copy').addEventListener('click', () => {
      const el = $('#lobby-link') as HTMLInputElement;
      if (!el.value) return;
      const copy = $('#btn-lobby-copy');
      const done = () => {
        copy.textContent = 'COPIED';
        setTimeout(() => { copy.textContent = 'COPY'; }, 1500);
      };
      const fallback = () => {
        el.select();
        try { if (document.execCommand('copy')) { done(); return; } } catch { /* Manual copy remains available. */ }
        this.lobbyStatus('Link selected. Copy to share.', false);
      };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(el.value).then(done, fallback);
      else fallback();
      h.sound('ui_click');
    });
    $('#btn-lobby-share').addEventListener('click', () => {
      const url = ($('#lobby-link') as HTMLInputElement).value;
      navigator.share?.({ title: 'Fight me', text: 'Fight me in BLIND FIGHT', url }).catch(() => {});
    });
    $('#btn-rematch').addEventListener('click', () => {
      h.sound('ui_click');
      $('#screen-over').hidden = true;
      h.onRematch();
    });
  }

  /** Practice uses its radio buttons. PLAY (rated or unranked) always faces the Medium bot (preset `normal`). */
  difficulty(): Difficulty {
    if ($('#difficulty').hidden) return playDifficulty();
    return $<HTMLInputElement>('#difficulty input:checked').value as Difficulty;
  }

  aimAssistEnabled(): boolean { return this.aimAssistInput.checked; }

  showStart(focusAimAssist = false): void {
    $('#screen-start').hidden = false;
    $('#hud').hidden = true;
    if (focusAimAssist) $('#open-options').focus({ preventScroll: true });
  }

  // ---------- PvP lobby ----------

  private stopSearch(): void {
    clearTimeout(this.queueTimer);
    this.queueTimer = undefined;
    $('#lobby-alternatives').hidden = true;
  }

  private lobbyReset(): void {
    this.stopSearch();
    $('#screen-start').hidden = true;
    $('#screen-over').hidden = true;
    $('#screen-lobby').hidden = false;
    $('#screen-lobby').classList.remove('paired');
    $('#btn-lobby-ready').textContent = 'READY';
    for (const id of ['#btn-join-code', '#lobby-ranked', '#lobby-mode', '#lobby-invite', '#lobby-link-row', '#lobby-code-row', '#lobby-seats', '#btn-lobby-join', '#btn-lobby-ready']) $(id).hidden = true;
  }

  chooseInvite(open: (sealed: boolean) => void): void {
    this.showLobbyNote('CREATE ROOM', '', '', false);
    $('#btn-join-code').hidden = false;
    $('#lobby-mode').hidden = false;
    $('#btn-invite-regular').onclick = () => open(false);
    $('#btn-invite-sealed').onclick = () => open(true);
    $('#btn-invite-regular').focus({ preventScroll: true });
  }

  /** Host view: link, short code and QR code to open on another device. `link` empty = still connecting. */
  showLobbyHost(link: string, status: string, code = ''): void {
    this.lobbyReset();
    $('#lobby-title').textContent = 'PLAY VS FRIEND';
    $('#lobby-sub').textContent = 'Share a link or room code.';
    $('#btn-join-code').hidden = false;
    $('#lobby-invite').hidden = false;
    $('#lobby-link-row').hidden = false;
    $('#lobby-code').textContent = code || '······';
    ($('#lobby-link') as HTMLInputElement).value = link;
    $<HTMLButtonElement>('#btn-lobby-copy').disabled = !link;
    $('#btn-lobby-share').hidden = !link || typeof navigator.share !== 'function';
    $('#lobby-qr').innerHTML = link ? qrSvg(link) : '<i class="lobby-qr-wait"></i>';
    this.lobbyStatus(status, true);
  }

  /** Join by typing the room code (the other device shows it). */
  showLobbyCode(error = ''): void {
    this.lobbyReset();
    $('#lobby-title').textContent = 'JOIN BY CODE';
    $('#lobby-sub').textContent = 'Type or paste your friend’s code.';
    $('#lobby-code-row').hidden = false;
    const b = $('#btn-lobby-join') as HTMLButtonElement;
    b.hidden = false;
    b.disabled = false;
    const input = $<HTMLInputElement>('#lobby-code-in');
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    this.lobbyStatus(error, false);
    input.focus();
    if (error && input.value.length === 6) input.select();
  }

  /** Both players are in the room: who is ready, and the READY button. */
  showLobbyPaired(names: [string, string], ready: [boolean, boolean], me: 0 | 1): void {
    this.lobbyReset();
    $('#screen-lobby').classList.add('paired');
    $('#lobby-title').textContent = 'OPPONENT CONNECTED';
    $('#lobby-sub').textContent = '';
    $('#lobby-seats').hidden = false;
    for (const i of [0, 1] as const) {
      const el = $(`#lobby-seat-${i}`);
      const seat = i === 0 ? me : ((1 - me) as 0 | 1);
      el.classList.toggle('ready', ready[seat]);
      const label = el.querySelector('span')!;
      label.textContent = i === 0 ? 'YOU' : names[seat] || 'OPPONENT';
      label.title = label.textContent;
      el.querySelector('em')!.textContent = ready[seat] ? 'ready ✓' : 'not ready';
    }
    const b = $('#btn-lobby-ready') as HTMLButtonElement;
    b.hidden = ready[me];
    b.disabled = false;
    this.lobbyStatus(ready[me] ? (ready[1 - me] ? 'Starting the match…' : 'Waiting for your rival…') : '', ready[me]);
  }

  searchForRival(): void {
    if (this.queueTimer !== undefined) return; // A lobby refresh is not a new search.
    this.showLobbyNote('FINDING A RIVAL', '', 'Searching…', true);
    $('#btn-lobby-cancel').focus();
    this.queueTimer = window.setTimeout(() => {
      this.lobbyStatus('Still searching', true);
      $('#lobby-alternatives').hidden = false;
    }, 20_000);
  }

  /** A full-screen waiting state on the lobby screen (rematch, opponent left), with motion. */
  showLobbyNote(title: string, sub: string, status: string, waiting: boolean): void {
    this.lobbyReset();
    $('#lobby-title').textContent = title;
    $('#lobby-sub').textContent = sub;
    this.lobbyStatus(status, waiting);
  }

  /** Guest view (opened an invite link): one button, so the tap also unlocks audio on phones. */
  showLobbyGuest(host: string): void {
    this.lobbyReset();
    $('#lobby-title').textContent = host ? `${host.toUpperCase()} WANTS TO FIGHT` : 'YOU ARE INVITED';
    $('#lobby-sub').textContent = '6 rounds · Highest score wins';
    const b = $('#btn-lobby-join') as HTMLButtonElement;
    b.hidden = false;
    b.disabled = false;
    this.lobbyStatus('', false);
  }

  lobbyStatus(text: string, waiting: boolean): void {
    $('#lobby-status').classList.toggle('waiting', waiting && !!text);
    const el = $('#lobby-status');
    el.innerHTML = '';
    if (waiting && text) { const d = document.createElement('span'); d.className = 'dot'; el.appendChild(d); }
    el.appendChild(document.createTextNode(text));
  }

  hideLobby(): void {
    this.stopSearch();
    $('#screen-lobby').hidden = true;
  }

  /** Small top line in a PvP match: ping, or a warning (opponent offline, reconnecting). */
  netStatus(text: string, warn = false): void {
    const el = $('#net-status');
    el.hidden = !text;
    el.classList.toggle('ping', /^\d+ ms$/.test(text));
    el.textContent = text;
    el.classList.toggle('warn', warn);
  }

  /** PvP match over: rematch waits for both players. */
  rematchState(text: string): void {
    const b = $('#btn-rematch') as HTMLButtonElement;
    b.textContent = text || 'REMATCH';
  }

  /** The left score and the adjacent build always belong to the local seat, including a guest. */
  setTeams(me: number, online: boolean, colors: readonly {css: string}[]): void {
    for (const p of [0, 1]) {
      const el = $(`#score-${p}`);
      el.dataset.player = p === me ? 'YOU' : online ? 'RIVAL' : 'BOT';
      el.style.order = p === me ? '0' : '1';
      el.style.setProperty('--pc', colors[p].css);
      el.dataset.side = p === me ? 'own' : 'rival';
      document.documentElement.style.setProperty(p === me ? '--hud-own' : '--hud-rival', colors[p].css);
    }
  }

  setScore(rounds: number[], battle: number[], rules: { battlesPerRound: number; roundsToWin: number }): void {
    for (const p of [0, 1]) {
      const el = $(`#score-${p}`);
      el.innerHTML = '';
      el.dataset.points = String(rounds[p]);
      el.setAttribute('aria-label', `${el.dataset.player} · ${rounds[p]} rounds · ${battle[p]} of ${rules.battlesPerRound} wins this round`);
      const states: string[] = [];
      for (let i = 0; i < rules.roundsToWin; i++) {
        const st = i < rounds[p] ? 'won' : i === rounds[p] && battle[p] > 0 ? 'half' : '';
        states.push(st);
        const dot = document.createElement('span');
        // a pip that just changed pops (scale overshoot + ring pulse)
        dot.className = 'dot' + (st ? ' ' + st : '') + (st && st !== this.prevPips[p][i] ? ' pop' : '');
        el.appendChild(dot);
      }
      this.prevPips[p] = states;
    }
    $('#hud').hidden = false;
  }

  /** World banner (research/13): world number, name and its one new mechanic, shown when a match enters a world. */
  showWorld(n: number, name: string, line: string, color: string): void {
    const el = $('#world-banner');
    $('#wb-tag').textContent = `WORLD ${n}`;
    $('#wb-name').textContent = name;
    $('#wb-line').textContent = line;
    el.style.setProperty('--wc', color);
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('show');
    clearTimeout(this.bannerT);
    this.bannerT = window.setTimeout(() => { el.hidden = true; }, 1550);
  }

  /** Small world label in the HUD (top centre). */
  setWorld(n: number, name: string, color: string): void {
    this.worldLabel = {n,name,color};
    this.warning = 0;
    const el = $('#world-chip');
    el.classList.remove('closing');
    const label = $('#world-name');
    label.setAttribute('role', 'status');
    label.setAttribute('aria-label', `World ${n} · ${name}`);
    const world = document.createElement('span');
    world.textContent = ' · ' + name;
    label.replaceChildren(String(n), world);
    el.style.setProperty('--wc', color);
  }

  /** Reuse the world label for the final seconds. The local clock also stops on pause. */
  closingSeconds(left: number): void {
    const seconds = left > 0 && left <= 10 ? Math.ceil(left) : 0;
    if (this.warning === seconds) return;
    this.warning = seconds;
    $('#world-chip').classList.toggle('closing', seconds > 0);
    if (!seconds && this.worldLabel) {
      const {n,name,color}=this.worldLabel;
      this.setWorld(n,name,color);
      return;
    }
    const label = $('#world-name');
    const rule = document.createElement('span');
    rule.textContent = ' · MOST HP';
    label.setAttribute('aria-label', `${seconds} seconds left. Most HP wins.`);
    label.replaceChildren(`${seconds}s`,rule);
    if (seconds > 0 && seconds <= 3) this.h.sound('card_tick');
  }

  /** ROUNDS picked-card chips: two-letter code per picked card, one row per player. */
  setChips(picked: Card[][]): void {
    for (const p of [0, 1]) {
      const el = $(`#chips-${p}`);
      el.innerHTML = picked[p].map((c) => `<span class="chip" title="${c.name}">${c.name.slice(0, 2)}</span>`).join('');
    }
  }

  // ---------- round flow ----------

  /**
   * Stick Fight announcer word at a kill: pops 0.5 -> 1 in 130 ms (70 ms after the kill), holds, shrinks out (CSS `annKill`).
   * `color` is the killer's team colour, `youWon` picks the word pool.
   */
  announce(color: string, youWon: boolean, selfOut = false): void {
    const pool = youWon ? WORDS_WIN : WORDS_LOSE;
    let w = pool[Math.floor(Math.random() * pool.length)];
    if (w === this.lastWord) w = pool[(pool.indexOf(w) + 1) % pool.length];
    if (selfOut) w = 'FELL';
    this.lastWord = w;
    const el = $('#announce-word');
    el.textContent = w;
    el.style.setProperty('--ac', color);
    restart(el, 'kill');
  }

  /**
   * ROUNDS round end: the map dims to ~22 % within 50 ms, two score circles pop in player colours (0.15 -> 1.2 -> 1.0), the
   * fills animate from `before` to `after` (0..1 of the round), thin text names the winner. All timing is CSS (style.css, `.show`).
   */
  roundEnd(o: { winner: 0 | 1; colors: [string, string]; event: string; rounds: string; before: [number, number]; after: [number, number]; label: string }): void {
    clearTimeout(this.clearT);
    const root = $('#roundend');
    root.style.setProperty('--wc', o.colors[o.winner]);
    const text = $('#re-text');
    text.textContent = o.label;
    if (o.rounds) {
      const score = document.createElement('small');
      score.textContent = o.rounds;
      text.append(score);
    }
    $('#fight-status').textContent = [o.event, o.label.replace(/\bR(\d+)/, 'Round $1'), o.rounds].filter(Boolean).join('. ');
    root.classList.remove('show');
    const fills: HTMLElement[] = [];
    for (const p of [0, 1]) {
      const c = $(`#re-c${p}`);
      c.style.setProperty('--pc', o.colors[p]);
      c.classList.toggle('win', o.after[p] > o.before[p]);
      const f = c.firstElementChild as HTMLElement;
      f.style.transition = 'none';
      f.style.width = `${Math.round(o.before[p] * 100)}%`;
      fills.push(f);
    }
    void root.offsetWidth;
    root.classList.add('show');
    for (const p of [0, 1]) {
      fills[p].style.transition = '';
      fills[p].style.width = `${Math.round(o.after[p] * 100)}%`;
    }
    const dim = $('#dim');
    dim.style.setProperty('--dim-delay', `${ROUND_END.dimAt}s`);
    dim.style.setProperty('--dim-ms', `${ROUND_END.dimMs}ms`);
    dim.classList.add('on');
  }

  /** A short FIGHT! pop at the end of the intro (Stick Fight countdown word, research/14c S2). */
  fight(): void {
    clearTimeout(this.bannerT);
    $('#world-banner').hidden = true;
    restart($('#fight-pop .ann-word'), 'go');
    $('#fight-status').textContent = 'Fight!';
  }

  /**
   * Hard cut to the next map (ROUNDS: dim and circles vanish in one frame, the new map fades in from dark in ~130 ms).
   * Also drops the kill word, which a cut ends as in Stick Fight.
   */
  cut(): void {
    this.clearEnd(0);
    restart($('#cut'), 'go');
  }

  /** Remove the round-end layers: circles and word at once, the dim after `fadeMs` (0 = same frame). */
  clearEnd(fadeMs = 0): void {
    clearTimeout(this.clearT);
    $('#roundend').classList.remove('show');
    $('#announce-word').classList.remove('kill');
    const dim = $('#dim');
    if (fadeMs <= 0) {
      dim.classList.add('instant');
      dim.classList.remove('on');
      void dim.offsetWidth;
      dim.classList.remove('instant');
    } else {
      dim.style.setProperty('--dim-delay', '0s');
      dim.style.setProperty('--dim-ms', `${fadeMs}ms`);
      dim.classList.remove('on');
    }
  }

  // ---------- card pick ----------

  /** Card slots on the 1280x720 stage (research/08 item 9): centre x, centre y, rotation in degrees. */
  private static SLOTS: [number, number, number][] = [[145, 448, -12], [378, 315, -6], [628, 258, 0], [880, 310, 6], [1112, 435, 10]];
  private static PICK: Record<number, number[]> = { 2: [1, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4] };

  private fitStage(): void {
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    $('#pick-row').style.setProperty('--s', String(s));
  }

  showPick(cards: Card[], color: string, title = 'PICK A CARD'): void {
    this.clearEnd(0); // hard cut to the card screen (ROUNDS)
    const root = $('#screen-pick');
    root.style.setProperty('--team', color);
    $('#pick-title').textContent = title;
    this.fitStage();
    const row = $('#pick-row');
    row.innerHTML = '';
    row.classList.remove('picked');
    const slots = cards.length === 1 ? [[640, 380, 0] as [number, number, number]] : (Ui.PICK[cards.length] ?? [0, 1, 2, 3, 4]).map((i) => Ui.SLOTS[i]);
    const els: HTMLElement[] = [];
    cards.forEach((card, i) => {
      const el = document.createElement('button');
      const [x, y, r] = slots[i];
      el.className = `card r-${card.rarity.toLowerCase()}` + (cards.length === 1 ? ' lit' : '');
      el.style.cssText = `--x:${x}px;--y:${y}px;--r:${r}deg;animation-delay:${i * 60}ms`;
      const line = (t: string) => {
        const sp = t.indexOf(' ');
        return sp > 0 ? `<b>${t.slice(0, sp)}</b>${t.slice(sp + 1)}` : `<b>${t}</b>`;
      };
      el.innerHTML = `
        <div class="card-in" style="animation-delay:${i * 60}ms">
          <div class="card-title">${card.name}</div>
          <div class="card-face">
            <div class="card-art"><img src="${card.icon}" alt="" /></div>
            <div class="card-text">
              <div class="card-desc">${card.description}</div>
              <ul class="card-lines">${card.lines.map((l) => `<li class="${l.good ? 'good' : 'bad'}">${line(l.text)}</li>`).join('')}</ul>
            </div>
            <div class="card-tri"></div>
          </div>
        </div>`;
      el.addEventListener('mouseenter', () => this.h.sound('card_hover'));
      // hover tilt: the card leans toward the pointer (perspective, +-8 deg)
      const inner = el.firstElementChild as HTMLElement;
      el.addEventListener('mousemove', (ev) => {
        const b = el.getBoundingClientRect();
        const px = ((ev.clientX - b.left) / Math.max(1, b.width)) * 2 - 1;
        const py = ((ev.clientY - b.top) / Math.max(1, b.height)) * 2 - 1;
        inner.style.setProperty('--rx', `${(-py * 8).toFixed(2)}deg`);
        inner.style.setProperty('--ry', `${(px * 10).toFixed(2)}deg`);
      });
      el.addEventListener('mouseleave', () => { inner.style.setProperty('--rx', '0deg'); inner.style.setProperty('--ry', '0deg'); });
      el.addEventListener('click', () => {
        if (row.classList.contains('picked')) return; // one pick only (the others are falling away)
        row.classList.add('picked');
        el.classList.add('chosen');
        els.forEach((o, j) => {
          if (o === el) return;
          o.classList.add('fall');
          o.style.setProperty('--fr', `${(j - i) * 7 + (j % 2 ? 6 : -6)}deg`);
          o.style.setProperty('--fd', `${Math.abs(j - i) * 25}ms`);
        });
        setTimeout(() => this.h.onPick?.(card), 300);
      });
      els.push(el);
      row.appendChild(el);
    });
    root.hidden = false;
  }

  showBotPicking(color: string): void {
    this.clearEnd(0);
    const root = $('#screen-pick');
    root.style.setProperty('--team', color);
    $('#pick-title').textContent = 'OPPONENT PICKS A CARD';
    this.fitStage();
    $('#pick-row').classList.remove('picked');
    $('#pick-row').innerHTML = '<div class="card card-back lit" style="--x:640px;--y:380px;--r:0deg"><div class="card-in"><div class="card-face"></div></div></div>';
    root.hidden = false;
  }

  hidePick(): void {
    $('#screen-pick').hidden = true;
  }

  /** Red edge vignette (subtle, one short pulse; style.css `#hurt`). */
  hurtFlash(): void {
    restart($('#hurt'), 'on');
  }

  showMatchOver(winner: number, name: string, color: string, picked: Card[][], me: 0 | 1 = 0, note = ''): void {
    this.clearEnd(220); // the dim eases out under the fading match-over screen
    const root = $('#screen-over');
    root.style.setProperty('--team', color);
    root.classList.toggle('lose', winner !== me);
    $('#over-title').textContent = winner === me ? 'YOU WIN' : `${name} WINS`;
    $('#over-cards').textContent = note || (picked[me].length ? `Your cards: ${picked[me].map((c) => c.name).join(', ')}` : '');
    this.rematchState('');
    root.querySelectorAll('.confetti').forEach((n) => n.remove());
    if (winner === me) this.confetti(root, color);
    for (const sel of ['#over-title', '#over-cards', '#btn-rematch']) restart($(sel), 'in');
    root.hidden = false;
  }

  /** ~40 DOM confetti pieces from the top; CSS-driven, removed after the fall. */
  private confetti(root: HTMLElement, color: string): void {
    const cols = [color, '#ffffff', '#ffd24a', color];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 40; i++) {
      const s = document.createElement('i');
      s.className = 'confetti';
      s.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};--dx:${(Math.random() * 2 - 1) * 14}vw;--dr:${(Math.random() * 2 - 1) * 720}deg;` +
        `animation-delay:${(Math.random() * 0.5).toFixed(2)}s;animation-duration:${(1.8 + Math.random() * 1.4).toFixed(2)}s;width:${6 + Math.random() * 6}px;height:${9 + Math.random() * 8}px`;
      frag.appendChild(s);
    }
    root.appendChild(frag);
    setTimeout(() => root.querySelectorAll('.confetti').forEach((n) => n.remove()), 4000);
  }
}

/** SVG QR code of `text` (error correction M), crisp at any size. */
function qrSvg(text: string): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
}
