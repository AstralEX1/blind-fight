// FlowView: every DOM screen of the between-fight flow (FLOW.md section 4): title steps, draft, countdown, HUD slots,
// chain chip, banners, hint ticker, settlement. It only reads FlowModel state and never waits on the ledger.
// Every element that waits for the chain carries [data-waiting] and a running CSS animation (the journey test checks it).
import { BOT_PRACTICE_LABEL, PVP_LABEL } from '../match-config';
import { CARD_BY_ID, FACT_BIT, DRAFT, SCORING, type CardCategory } from '../sim/carddata';
import type { SecretKind } from '../sim/sim-chain-ledger';
import { CardView, isSecretCategory } from './cardview';
import type { Banner, FlowModel, ModelEvent } from './model';
import './flow.css';
import './v4/flow.skin.css';

export interface ViewHost { sound(name: string): void; autoplay: boolean }

const NAMES: Record<CardCategory, string> = { vulnerability: 'VULNERABILITY', mission: 'MISSION', upgrade: 'UPGRADE', curse: 'CURSE', intrigue: 'INTRIGUE' };
const RULES: Record<CardCategory, string> = {
  vulnerability: 'Ban 1 of 3. The contract then flips a fair coin between the other two and seals the result. Only you will ever see it.',
  mission: 'Pick 1 of 4 in secret. If the bot picks the same card, it burns in public and each of you gets a new hidden Mission.',
  upgrade: 'Pick 1 of 4. Both picks are public. If the bot picks the same card, it burns and nobody gets it.',
  curse: 'Ban 1 of 3. A random one of the other two becomes your Curse. Curses are public.',
  intrigue: 'Pick 1 of 4 in secret. If the bot picks the same card, it burns and nobody gets an Intrigue.',
};
const TIPS = [
  'Nobody, not even the developers, can read these rows until the contract opens them.',
  'The contract scores both sides on encrypted data. Only the winner is made public.',
  'Your hidden cards were picked and rolled by the contract, not by this page.',
  'The bot cannot see your Vulnerability. You cannot see its Mission.',
];
const PRACTICE_TIPS = ['The local ledger counts your secret cards in this browser.', 'The bot does not use your hidden cards.', 'Self-outs award a fight point, but never match a secret card.'];
const LOCAL_STAGE: Record<string, string> = { sent: 'queued', mined: 'received', scoring: 'scoring locally', decrypting: 'preparing reveal', done: 'done' };
const SECRET_HELP = 'Secrets only count kills your foe caused.';
const FACT_LABELS: Record<keyof typeof FACT_BIT, string> = { MELEE: 'melee', BLAST: 'blast', WORLD: 'the arena', CLOSE: 'point-blank', LONG: 'from range', VICTIM_AIR: 'in the air', KILLER_AIR: 'in mid-air', REBOUND: 'ricochet', BLOCK: 'after you block', FLAWLESS: 'barely hurt' };
const STAGE_TXT: Record<string, string> = { sent: 'sent', mined: 'mined', scoring: 'scoring on encrypted data', decrypting: 'decrypting', done: 'done' };
const JOB_TXT: Record<string, string> = { hints: 'fight report', setup: 'match setup', final: 'final score', vulnerability: 'Vulnerability', mission: 'Mission', intrigue: 'Intrigue' };

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
const nowS = (): number => performance.now() / 1000;
const spin = (): string => '<i class="bf-spin" aria-hidden="true"></i>';

export interface DraftChoice { slot: number; auto: boolean }

export class FlowView {
  private model!: FlowModel;
  private root = h('div', 'bf-root');
  private hud = h('div', 'bf-hud');
  private chip = h('div', 'bf-chip');
  private bannerBox = h('div', 'bf-banners');
  private screen: HTMLElement | null = null;
  private ticks = new Set<() => void>();
  private offModel: (() => void) | null = null;
  private queue: Banner[] = [];
  private bannerBusy = false;
  private holdExt = false;
  private holdCount = false;
  private cards: CardView[] = [];
  private status!: HTMLElement;
  private tickerEl: HTMLElement | null = null;
  private tickerRound = 0;
  private title!: HTMLElement | null;
  private popover: HTMLElement | null = null;

  constructor(private host: ViewHost) {
    document.body.append(this.root);
    this.root.append(this.hud, this.chip, this.bannerBox);
    this.hud.hidden = true;
    this.chip.setAttribute('role', 'status');
    this.title = document.getElementById('bf-setup');
    window.setInterval(() => { for (const f of this.ticks) f(); }, 100);
    document.addEventListener('click', (ev) => {
      if (this.popover && !(ev.target as HTMLElement).closest('.bf-slot, .bf-pop')) this.closePop();
    });
    this.paintChip();
    this.ticks.add(() => this.paintChip());
    // PvP: the same screens name a person, not the bot. One rewrite pass over new text keeps the bot copy in one place.
    new MutationObserver(() => { if (this.model?.pvp) pvpWords(this.root); }).observe(this.root, { childList: true, subtree: true, characterData: true });
  }

  /** PvP: the opponent line of the draft footer ("Opponent: choosing / locked"). */
  setOpp(html: string): void {
    const el = this.root.querySelector('#bf-opp');
    if (el) el.innerHTML = html;
  }
  /** PvP: a waiting line under the cards (motion: spinner + elapsed seconds), until the next screen replaces it. */
  waitLine(text: string | null): void {
    if (!this.status) return;
    if (!text) { this.status.removeAttribute('data-waiting'); return; }
    this.status.setAttribute('data-waiting', '');
    this.status.innerHTML = `${spin()}<span>${esc(text)}</span>`;
  }

  attach(model: FlowModel): void {
    this.offModel?.();
    this.model = model;
    this.queue = [];
    this.bannerBox.innerHTML = '';
    this.bannerBusy = false;
    this.offModel = model.on((e) => this.onModel(e));
    this.paintTitle();
    this.paintHud();
  }

  setHold(h2: boolean): void { this.holdExt = h2; if (!h2) this.pump(); }
  showHud(on: boolean): void { this.hud.hidden = !on; this.chip.classList.toggle('hidden', !on && false); }

  // ---------- model events ----------

  private onModel(e: ModelEvent): void {
    switch (e.t) {
      case 'setup': this.paintTitle(); break;
      case 'slot': this.paintHud(); break;
      case 'combat': this.paintHud(); break;
      case 'bot': this.paintHud(); break;
      case 'banner': this.queue.push(e.banner); this.pump(); break;
      case 'hint': this.paintTicker(); break;
      case 'chain': this.paintChip(); break;
    }
  }

  // ---------- title ----------

  private get simulated(): boolean { return this.model.ledger.kind === 'simulated'; }

  private paintTitle(): void {
    const box = this.title;
    if (!box || !this.model) return;
    const s = this.model.setup;
    document.getElementById('bf-title-ledger')!.textContent = this.simulated ? 'secret builds' : 'secrets on chain';
    document.getElementById('bf-practice')!.textContent = (this.model.pvp ? PVP_LABEL : BOT_PRACTICE_LABEL)[this.model.ledger.kind];
    const step = (done: boolean, run: boolean, txt: string) =>
      `<li class="${done ? 'ok' : run ? 'run' : ''}"${run && !done ? ' data-waiting' : ''}>${done ? '<b>✓</b>' : run ? spin() : '<b>·</b>'}<span>${txt}</span></li>`;
    box.innerHTML = [
      step(true, false, 'Session ready'),
      step(s.ready || s.created, !s.created && !s.ready, s.retry ? `Retrying match setup… attempt ${s.retry + 1}` : this.simulated ? 'Dealing your cards in the local ledger' : 'Dealing your cards on chain (FHE random)'),
      step(s.ready, s.created && !s.ready, 'Your secret pools are ready'),
    ].join('');
  }

  // ---------- chain chip ----------

  private paintChip(): void {
    if (!this.model) { this.chip.textContent = ''; return; }
    const jobs = this.model.ledger.jobs();
    const err = this.model.chainErr;
    const c = this.chip;
    let cls = 'bf-chip';
    let html: string;
    if (err && jobs.length) { cls += ' err'; html = `${spin()}<span>${esc(err)}</span>`; }
    else if (jobs.length) {
      const j = jobs.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b));
      const label = JOB_TXT[j.label] ?? j.label;
      const extra = jobs.length > 1 ? ` (+${jobs.length - 1})` : '';
      cls += ' busy';
      html = `${spin()}<span>${label}: ${(this.simulated ? LOCAL_STAGE : STAGE_TXT)[j.stage]} · ${(nowS() - j.startedAt).toFixed(1)} s${extra}</span>`;
    } else html = '<b>✓</b><span>' + (this.simulated ? (this.model.pvp ? 'simulated ledger (PvP practice)' : 'local practice ledger') : 'chain: all sealed') + '</span>';
    if (this.simulated && jobs.length) html = html.replace('<span>', '<span>Local ledger · ');
    if (c.dataset.k !== html || c.className !== cls) { c.className = cls; c.innerHTML = html; c.dataset.k = html; }
    if (jobs.length) c.setAttribute('data-waiting', ''); else c.removeAttribute('data-waiting');
  }

  // ---------- HUD (Secret Build slots, Combat Build) ----------

  private paintHud(): void {
    const m = this.model;
    if (!m) return;
    const kinds: SecretKind[] = ['vulnerability', 'mission', 'intrigue'];
    const lab: Record<SecretKind, string> = { vulnerability: 'Vuln', mission: 'Mission', intrigue: 'Intrigue' };
    const mine = kinds.map((k) => {
      const s = m.slots[k];
      let txt = '—';
      let st = s.state as string;
      if (s.state === 'sealed') { const sec = Math.max(0, Math.floor(nowS() - s.since)); txt = `sealed ${spin()} <small>${s.note}${sec >= 2 ? ` · ${sec}s` : ''}</small>`; }
      else if (s.state === 'burned') txt = `burned ${spin()} <small>new one dealing</small>`;
      else if (s.state === 'known') txt = esc(CARD_BY_ID[s.card as string].name);
      else if (s.state === 'none') txt = '— (burned)';
      return `<button class="bf-slot ${st}" data-kind="${k}" ${s.state === 'sealed' || s.state === 'burned' ? 'data-waiting' : ''} ${s.state === 'known' ? '' : 'tabindex="-1"'}><em>${lab[k]}</em><span>${txt}</span></button>`;
    }).join('');
    const combat = (seat: 0 | 1) => m.combat(seat).map((c) => `<span class="bf-pill ${c.bad ? 'bad' : 'good'}" title="${esc(CARD_BY_ID[c.id].text)}">${esc(CARD_BY_ID[c.id].name)}</span>`).join('') || '<span class="bf-none">none yet</span>';
    // The bot's secret slots always read the same sealed text, whatever it holds.
    const botSlots = kinds.map((k) => `<span class="bf-slot sealed bot"><em>${lab[k]}</em><span>sealed</span></span>`).join('');
    this.hud.innerHTML = `
      <div class="bf-hud-me">
        <div class="bf-hud-h">SECRET BUILD <i>🔒 only you</i></div>
        <div class="bf-slots">${mine}</div>
        <div class="bf-hud-h">COMBAT BUILD <i>public</i></div>
        <div class="bf-pills">${combat(0)}</div>
      </div>
      <div class="bf-hud-bot">
        <div class="bf-hud-h">BOT ${m.botStyle ? `<i>style: ${m.botStyle}</i>` : ''}</div>
        <div class="bf-slots">${botSlots}</div>
        <div class="bf-pills">${combat(1)}</div>
      </div>`;
    this.hud.querySelectorAll<HTMLButtonElement>('.bf-slot.known').forEach((b) => b.addEventListener('click', () => this.openPop(b)));
    this.ticks.delete(this.slotTick);
    if (kinds.some((k) => m.slots[k].state === 'sealed')) this.ticks.add(this.slotTick);
  }
  private slotTick = (): void => {
    if (Math.floor(nowS() * 2) % 10 === 0) this.paintHud();
  };

  private openPop(btn: HTMLElement): void {
    this.closePop();
    const k = btn.dataset.kind as SecretKind;
    const id = this.model.slots[k].card;
    if (!id) return;
    const pop = h('div', 'bf-pop');
    const cv = new CardView({ id, category: k, ledgerKind: this.model.ledger.kind });
    cv.el.disabled = true;
    pop.append(cv.el, h('div', 'bf-pop-note', '🔒 ONLY YOU'));
    this.hud.append(pop);
    this.popover = pop;
  }
  private closePop(): void { this.popover?.remove(); this.popover = null; }

  // ---------- banners ----------

  private pump(): void {
    if (this.bannerBusy || this.holdExt || this.holdCount) return;
    const b = this.queue.shift();
    if (!b) return;
    this.bannerBusy = true;
    const el = h('div', `bf-banner ${b.tone}${b.small ? ' small' : ''}`);
    el.innerHTML = `<b>${esc(b.title)}</b><span>${esc(b.text)}</span>`;
    el.setAttribute('role', 'status');
    this.bannerBox.append(el);
    this.host.sound(b.tone === 'public' ? 'round_win' : 'card_hover');
    requestAnimationFrame(() => el.classList.add('in'));
    const hold = b.small ? 2500 : 3500;
    window.setTimeout(() => {
      el.classList.remove('in');
      window.setTimeout(() => { el.remove(); window.setTimeout(() => { this.bannerBusy = false; this.pump(); }, 250); }, 300);
    }, 300 + hold);
  }

  // ---------- draft ----------

  private mount(cls: string): HTMLElement {
    this.closeScreen();
    const s = h('section', `bf-screen ${cls}`);
    this.root.append(s);
    this.screen = s;
    return s;
  }
  closeScreen(): void { this.screen?.remove(); this.screen = null; this.tickerEl = null; this.tickerRound = 0; this.ticks.delete(this.tickerTick); this.ticks.delete(this.dealTick); }

  /** DEALING: card backs shimmer while the setup is not ready; the timer is hidden (FLOW.md 4.2). */
  async dealing(cat: CardCategory, round: number, ready: Promise<unknown>, worldName: string): Promise<void> {
    const n = DRAFT[cat].shown;
    const s = this.mount('bf-draft dealing');
    s.innerHTML = `<header class="bf-head"><div class="bf-tag ${isSecretCategory(cat) ? 'sec' : 'pub'}">${isSecretCategory(cat) ? 'SECRET BUILD' : 'COMBAT BUILD'} · ${round}/${SCORING.rounds}</div><h2>${NAMES[cat]}</h2><p class="bf-next">NEXT: ${esc(worldName)}</p></header>
      <div class="bf-cards"></div>
      <p class="bf-deal" data-waiting>${spin()}<span>${this.simulated ? 'Dealing locally…' : 'Dealing from the on-chain shuffle…'} <b id="bf-deal-t">0.0</b> s · the timer starts when the cards land</span></p>
      <p class="bf-deal-slow" hidden>${this.simulated ? 'The local ledger is taking longer than usual.' : 'The chain is slow right now. Cards land as soon as the deal opens.'}</p>`;
    const row = s.querySelector('.bf-cards') as HTMLElement;
    for (let i = 0; i < n; i++) { const c = new CardView({ id: null, category: cat, sealed: true }); c.el.disabled = true; c.el.classList.add('shimmer'); row.append(c.el); }
    const t0 = nowS();
    this.dealTick = () => {
      const t = nowS() - t0;
      const el = s.querySelector('#bf-deal-t');
      if (el) el.textContent = t.toFixed(1);
      if (t > 45) { (s.querySelector('.bf-deal-slow') as HTMLElement).hidden = false; this.chip.classList.add('err'); }
    };
    this.ticks.add(this.dealTick);
    await ready;
    this.ticks.delete(this.dealTick);
  }
  private dealTick: () => void = () => undefined;

  /** CHOOSING + lock. Resolves at lock or time-out; the cards stay on screen for the resolve beat. */
  choose(o: { cat: CardCategory; round: number; ids: string[]; secs: number; worldName: string; onboard: string[] }): Promise<DraftChoice> {
    const { cat, round } = o;
    const secret = isSecretCategory(cat);
    const ban = cat === 'vulnerability' || cat === 'curse';
    const s = this.mount(`bf-draft ${secret ? 'secret' : 'combat'}${ban ? ' bf-ban' : ''}`);
    this.closePop();
    s.innerHTML = `
      <header class="bf-head">
        <div class="bf-tag ${secret ? 'sec' : 'pub'}">${secret ? 'SECRET BUILD' : 'COMBAT BUILD'} · ${round}/${SCORING.rounds}</div>
        <h2>${NAMES[cat]}</h2>
        <p class="bf-rule">${this.simulated && cat === 'vulnerability' ? 'Ban 1 of 3. The local ledger randomly gives you one of the other two.' : RULES[cat]}</p>
        <p class="bf-next">NEXT: ${esc(o.worldName)}</p>
        ${o.onboard.map((l) => { const m = /^(New layer — [^:]+:)\s*(.*)$/.exec(l); return `<p class="bf-onboard">${m ? `<span class="bf-ob-pre">${esc(m[1])} </span>${esc(m[2])}` : esc(l)}</p>`; }).join('')}
      </header>
      <div class="bf-body"><aside class="bf-ticker" aria-label="Hints from the last fight"></aside><div class="bf-cards" role="group" aria-label="Choose a card"></div></div>
      <footer class="bf-foot">
        <div class="bf-opp" id="bf-opp"></div>
        <div class="bf-timer" role="timer"><i></i><b>--</b></div>
        <div class="bf-act"><button class="btn bf-lock" type="button">${ban ? 'BAN' : 'LOCK IN'}</button></div>
      </footer>
      <p class="bf-status" role="status" aria-live="polite"></p>`;
    this.status = s.querySelector('.bf-status') as HTMLElement;
    this.tickerEl = s.querySelector('.bf-ticker') as HTMLElement;
    // Narrow portrait CSS shows the hints as one line; a tap (or Enter) opens the full panel.
    const tk = this.tickerEl;
    tk.tabIndex = 0;
    tk.setAttribute('aria-expanded', 'false');
    const toggleHints = () => { const open = tk.classList.toggle('open'); tk.setAttribute('aria-expanded', String(open)); };
    tk.addEventListener('click', toggleHints);
    tk.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleHints(); } });
    this.tickerRound = round - 1;
    const row = s.querySelector('.bf-cards') as HTMLElement;
    const opp = s.querySelector('#bf-opp') as HTMLElement;
    const btn = s.querySelector('.bf-lock') as HTMLButtonElement;
    const bar = s.querySelector('.bf-timer i') as HTMLElement;
    const num = s.querySelector('.bf-timer b') as HTMLElement;
    opp.innerHTML = this.model.pvp ? `Opponent: choosing<span class="bf-dots"></span>` : secret ? (this.simulated ? 'Bot: sealed in the local ledger 🔒' : 'Bot: sealed on chain at match start 🔒') : `Bot: choosing<span class="bf-dots"></span>`;
    this.cards = o.ids.map((id, i) => new CardView({ id, category: cat, hotkey: i + 1, ledgerKind: this.model.ledger.kind }));
    this.cards.forEach((c, i) => {
      c.el.style.setProperty('--d', `${i * 70}ms`);
      c.el.classList.add('deal');
      row.append(c.el);
    });
    this.host.sound('card_hover');
    this.paintTicker();
    this.ticks.add(this.tickerTick);
    if (this.model.visibleHints) this.model.visibleHints.add(round - 1);

    return new Promise<DraftChoice>((resolve) => {
      let sel = -1;
      let done = false;
      const t0 = nowS();
      const select = (i: number) => {
        if (done) return;
        sel = i;
        this.cards.forEach((c, j) => c.setState(j === i ? 'picked' : 'idle'));
        this.host.sound('card_hover');
        btn.classList.add('ready');
        this.status.textContent = ban ? `Ban ${CARD_BY_ID[o.ids[i]].name}? Press BAN, Enter or double-click.` : `${CARD_BY_ID[o.ids[i]].name} selected. Press LOCK IN, Enter or double-click.`;
      };
      const finish = (auto: boolean) => {
        if (done) return;
        done = true;
        window.removeEventListener('keydown', onKey);
        this.ticks.delete(timer);
        this.cards.forEach((c) => { c.el.disabled = true; });
        btn.disabled = true;
        if (auto) this.status.textContent = 'auto-picked at time-out';
        if (!secret) opp.innerHTML = 'Bot: locked 🔒';
        this.host.sound('card_pick');
        resolve({ slot: sel, auto });
      };
      const lock = () => {
        if (done) return;
        if (sel < 0) {
          this.status.textContent = 'Select a card first (tap it, or press 1–' + o.ids.length + ').';
          row.classList.remove('nudge'); void row.offsetWidth; row.classList.add('nudge');
          return;
        }
        finish(false);
      };
      const onKey = (ev: KeyboardEvent) => {
        if (ev.repeat && ev.key === 'Enter') return;
        const n = Number(ev.key);
        if (n >= 1 && n <= o.ids.length) { select(n - 1); ev.preventDefault(); }
        else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') { select(sel < 0 ? 0 : (sel + 1) % o.ids.length); ev.preventDefault(); }
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') { select(sel < 0 ? o.ids.length - 1 : (sel + o.ids.length - 1) % o.ids.length); ev.preventDefault(); }
        else if (ev.key === 'Enter' && !(ev.target instanceof HTMLButtonElement && ev.target !== btn && !ev.target.classList.contains('cv'))) { lock(); ev.preventDefault(); }
      };
      window.addEventListener('keydown', onKey);
      this.cards.forEach((c, i) => {
        c.el.addEventListener('click', () => select(i));
        c.el.addEventListener('dblclick', () => { select(i); lock(); });
      });
      btn.addEventListener('click', lock);
      let started = false;
      let hurried = false;
      let lastTick = -1;
      const dealMs = 70 * o.ids.length + 450;
      const timer = () => {
        if (!started) { if ((nowS() - t0) * 1000 < dealMs) return; started = true; }
        const t = nowS() - t0 - dealMs / 1000;
        const left = Math.max(0, o.secs - t);
        bar.style.width = `${(left / o.secs) * 100}%`;
        num.textContent = String(Math.ceil(left));
        if (left <= 4 && !hurried) { hurried = true; s.classList.add('hurry'); }
        if (left <= 3 && Math.ceil(left) !== lastTick) { lastTick = Math.ceil(left); this.host.sound('ui_click'); }
        if (left <= 0) {
          if (sel < 0) { select(Math.floor(Math.random() * o.ids.length)); }
          finish(true);
        }
      };
      this.ticks.add(timer);
      timer();
      if (this.host.autoplay) {
        window.setTimeout(() => { select(Math.floor(Math.random() * o.ids.length)); window.setTimeout(lock, 250); }, dealMs + 300);
      }
    });
  }

  // ---------- hint ticker ----------

  private tickerTick = (): void => {
    const r = this.model?.hints.get(this.tickerRound);
    if (r?.state === 'pending') {
      const el = this.tickerEl?.querySelector('[data-elapsed]');
      if (el) el.textContent = `${(nowS() - r.since).toFixed(1)} s`;
    }
  };

  private paintTicker(): void {
    const el = this.tickerEl;
    const m = this.model;
    if (!el || !m) return;
    const r = this.tickerRound;
    if (r < 1) {
      el.innerHTML = '<h3>HINTS</h3><p class="bf-tk-note">No fight yet. After each fight, your private hints show here.</p><p class="bf-tk-legend">' + SECRET_HELP + '</p>';
      return;
    }
    const row = m.hints.get(r);
    const loc = m.localRows(r);
    const lines: string[] = [];
    if (!row || row.state === 'none') lines.push(`<p class="bf-tk-row">No kills by you in fight ${r}: no Vulnerability hints.</p>`);
    else if (row.state === 'pending') {
      lines.push(`<p class="bf-tk-row" data-waiting>Your kills on the bot's Vulnerability: ${Array.from({ length: row.kills }, () => '<i class="bf-dot wait"></i>').join('')} <span class="bf-wait">${this.simulated ? 'opening hints…' : 'decrypting…'} <span data-elapsed>${(nowS() - row.since).toFixed(1)} s</span></span> ${spin()}</p>`);
    } else {
      const credited = row.recs.filter((rec) => !rec.selfOut && rec.killer === 0);
      const facts = (i: number) => Object.entries(FACT_BIT).filter(([, bit]) => ((credited[i]?.mask ?? 0) & (1 << bit)) !== 0).map(([id]) => FACT_LABELS[id as keyof typeof FACT_BIT]).join(', ');
      lines.push(`<p class="bf-tk-row flash">Your kills on the bot's Vulnerability: ${row.bits.map((b, i) => `<i title="${esc(facts(i))}" class="bf-dot ${b ? 'hit' : 'miss'}" aria-label="${b ? 'hit' : 'miss'}">${b ? '●' : '○'}</i>`).join('')}</p>`);
    }
    const sealed = (txt: string) => `<p class="bf-tk-row dim">${txt}: still sealed, shows once it opens</p>`;
    lines.push(loc.vuln === null ? sealed('Bot hits on your Vulnerability') : `<p class="bf-tk-row">Bot hit your Vulnerability ×${loc.vuln}</p>`);
    if (r >= 2) lines.push(loc.mission === null ? sealed('Your Mission') : `<p class="bf-tk-row">Mission +${loc.mission} (${loc.missionTotal}/${loc.cap})</p>`);
    const t = m.totalHits();
    lines.push(`<p class="bf-tk-foot">So far: ${t.dots} ● of ${t.kills} kills</p>`);
    if (m.onboarding && r === 1) lines.push('<p class="bf-tk-legend">● = this kill hit their Vulnerability. ○ = it did not. Only you see this.</p>');
    el.innerHTML = `<h3>HINTS · FIGHT ${r}</h3>${lines.join('')}`;
  }

  // ---------- resolve beats ----------

  say(t: string): void { if (this.status) this.status.textContent = t; }

  async beatBan(opts: { slot: number; secret: boolean; curse?: [string, string]; ids: string[] }): Promise<void> {
    const { slot } = opts;
    const c = this.cards;
    c[slot].setState('banned');
    const bannedName = CARD_BY_ID[opts.ids[slot]].name;
    this.say(opts.secret ? `Banned: ${bannedName} (only you saw it)` : `Banned: ${bannedName}`);
    this.host.sound('hit_wall');
    await sleep(700);
    const left = c.filter((_, i) => i !== slot);
    if (opts.secret) {
      left.forEach((x) => x.setSealed(true));
      this.screen?.classList.add('shuffle');
      this.say(this.simulated ? 'The local ledger flips a coin between the other two…' : 'The contract flips a fair coin between the other two…');
      await sleep(1100);
      this.screen?.classList.remove('shuffle');
      // Which back stays is arbitrary: the result is sealed and not known to this page yet.
      const keep = Math.floor(Math.random() * left.length);
      left.forEach((x, i) => { if (i !== keep) x.el.classList.add('gone'); });
      left[keep].setCaption('SEALED · opens during the fight');
      this.say('SEALED · opens during the fight');
      await sleep(600);
    } else if (opts.curse) {
      const mine = opts.curse[0];
      const idxLeft = c.map((_, i) => i).filter((i) => i !== slot);
      const target = idxLeft.find((i) => opts.ids[i] === mine) ?? idxLeft[0];
      this.say('Rolling your Curse…');
      const seq: number[] = [];
      const total = 7;
      for (let i = 0; i < total; i++) seq.push(idxLeft[(i + (idxLeft.indexOf(target) + total) % 2) % 2]);
      seq[total - 1] = target;
      for (let i = 0; i < total; i++) {
        c.forEach((x, j) => { if (j !== slot) x.setState(j === seq[i] ? 'hover' : 'idle'); });
        this.host.sound('ui_click');
        await sleep(110 + ((380 - 110) * i) / (total - 1));
      }
      c.forEach((x, j) => { if (j !== slot) x.setState(j === target ? 'picked' : 'idle'); });
      this.say(`Your Curse: ${CARD_BY_ID[mine].name} · Bot's Curse: ${CARD_BY_ID[opts.curse[1]].name}`);
      this.host.sound('hit_body_heavy');
      await sleep(900);
    }
  }

  async beatSecretPick(opts: { slot: number; cat: CardCategory }): Promise<void> {
    this.cards.forEach((c, i) => { if (i !== opts.slot) c.el.classList.add('dim'); });
    this.cards[opts.slot].setSealed(true);
    this.cards[opts.slot].setCaption(this.simulated ? 'SEALED · local burn check' : 'SEALED · burn check on chain');
    this.say('If the bot picked the same card, it burns in public. You then get a hidden new ' + (opts.cat === 'mission' ? 'Mission.' : 'Intrigue: no, nobody gets one.'));
    await sleep(1100);
  }

  async beatUpgrade(opts: { slot: number; ids: string[]; botCard: string | null; burned: boolean }): Promise<void> {
    const c = this.cards;
    const mine = CARD_BY_ID[opts.ids[opts.slot]].name;
    if (opts.burned) {
      c[opts.slot].setState('burned');
      this.say(`${mine} burns. Nobody gets an Upgrade this round.`);
      this.host.sound('hit_body_heavy');
      await sleep(2200);
      return;
    }
    c.forEach((x, i) => x.setState(i === opts.slot ? 'picked' : 'idle'));
    const bi = opts.ids.indexOf(opts.botCard as string);
    if (bi >= 0) c[bi].el.classList.add('bot-pick');
    c[opts.slot].el.classList.add('my-pick');
    this.say(`You: ${mine} · Bot: ${opts.botCard ? CARD_BY_ID[opts.botCard].name : 'nothing'} (public, active next fight)`);
    await sleep(1500);
  }

  // ---------- countdown ----------

  async countdown(): Promise<void> {
    this.holdCount = true;
    const s = this.mount('bf-count');
    const n = h('div', 'bf-count-n');
    s.append(n);
    for (const t of ['3', '2', '1']) {
      n.textContent = t;
      n.classList.remove('go'); void n.offsetWidth; n.classList.add('go');
      this.host.sound('countdown_beep');
      await sleep(450);
    }
    this.closeScreen();
    this.holdCount = false;
    this.pump();
  }

  // ---------- settlement ----------

  settlement(o: { wins: [number, number]; again: () => void }): void {
    const m = this.model;
    const s = this.mount('bf-settle');
    const local = this.simulated;
    const tips = local ? PRACTICE_TIPS : TIPS;
    const lead = o.wins[0] === o.wins[1] ? null : o.wins[0] > o.wins[1] ? 0 : 1;
    const fightScore = `Fights ${o.wins[0]} – ${o.wins[1]}.`;
    const stageLabels = local ? ['Report queued locally', 'Report received locally', 'Secret cards scored locally', 'Result ready']
      : ['sent', 'mined', 'scored on encrypted data', 'KMS decrypted the winner and your rows'];
    this.closePop();
    const row = (id: string, label: string, pub = false) =>
      `<tr data-row="${id}"><th>${label}</th><td data-c="${id}0" class="${pub ? 'pub' : 'cipher'}"></td><td data-c="${id}1" class="${pub ? 'pub' : 'cipher'}"></td></tr>`;
    s.innerHTML = `
      <div class="bf-settle-in">
        <h2 id="bf-settle-title">${m.pvp && local ? 'COUNTING THE SIMULATED LEDGER' : local ? 'COUNTING THE LOCAL LEDGER' : 'COUNTING THE ENCRYPTED LEDGER'}</h2>
        <p class="bf-sub" id="bf-score-summary">${fightScore} ${lead === null ? 'Fight points are tied.' : 'Adding the secret points.'}</p>
        <div class="bf-verdict" id="bf-verdict" hidden></div>
        <div class="bf-settle-grid">
          <table class="bf-ledger" aria-label="Ledger">
            <thead><tr><th></th><th>YOU</th><th>BOT <small>(disclosed after the match)</small></th></tr></thead>
            <tbody>${row('fights', 'Fights won <small>public</small>', true)}${row('vuln', 'Hits on the other\'s Vulnerability')}${row('mission', 'Missions')}${row('intrigue', 'Intrigue')}${row('total', 'Total')}</tbody>
          </table>
          <div class="bf-steps"><h3>${local ? 'WHAT THE LOCAL LEDGER IS DOING' : 'WHAT THE CHAIN IS DOING'}</h3><ol id="bf-steps"></ol><p class="bf-tip" id="bf-tip"></p><p class="bf-slow" id="bf-slow" hidden>${local ? 'Still waiting for the local result.' : 'Still working. Keep watching, or open the receipt meanwhile.'}</p></div>
        </div>
        <div class="bf-sbtns">
          <button class="btn alt" id="bf-skip" type="button" disabled>SKIP TO RESULT</button>
          <button class="btn alt" id="bf-receipt" type="button" ${local ? 'hidden' : ''}>RECEIPT</button>
          <button class="btn" id="bf-again" type="button" hidden>${m.pvp ? 'REMATCH' : 'PLAY AGAIN'}</button>
        </div>
        <p class="bf-practice" id="bf-result-practice" hidden>${(m.pvp ? PVP_LABEL : BOT_PRACTICE_LABEL)[m.ledger.kind]}</p>
        <p class="bf-verify" id="bf-verify" ${local ? '' : 'data-waiting'} hidden>${local ? 'Simulated ledger - not on chain' : spin() + '<span>verifying on chain…</span>'}</p>
        <pre class="bf-receipt" id="bf-rec" hidden></pre>
      </div>`;
    const q = <T extends HTMLElement>(sel: string) => s.querySelector(sel) as T;
    const cell = (id: string) => q<HTMLElement>(`[data-c="${id}"]`);
    // Public row opens at once.
    const roundWin = SCORING.roundWin;
    cell('fights0').textContent = `+${o.wins[0] * roundWin} (${o.wins[0]} × ${roundWin})`;
    cell('fights1').textContent = `+${o.wins[1] * roundWin} (${o.wins[1]} × ${roundWin})`;
    cell('fights0').classList.add('open'); cell('fights1').classList.add('open');
    // Scrambling ciphertext, changes every 120 ms.
    const hex = () => '0x' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0') + '…';
    const sealedIds = ['vuln', 'mission', 'intrigue', 'total'].flatMap((k) => [`${k}0`, `${k}1`]);
    const open = new Set<string>();
    const scramble = () => { for (const id of sealedIds) if (!open.has(id)) cell(id).textContent = local ? 'Pending' : hex(); };
    scramble();
    this.ticks.add(scramble);
    // Steps.
    const stepsEl = q<HTMLOListElement>('#bf-steps');
    const st = { sent: false, mined: false, scored: false, decrypt: false, red: '' };
    const t0 = nowS();
    const paintSteps = () => {
      const seq: [boolean, string][] = [[st.sent, stageLabels[0]], [st.mined, stageLabels[1]], [st.scored, stageLabels[2]], [dataIn, local ? 'Preparing the local result' : 'KMS decrypting the winner and your rows']];
      let runIdx = seq.findIndex(([ok]) => !ok);
      stepsEl.innerHTML = seq.map(([ok, txt], i) => {
        const run = i === runIdx;
        return `<li class="${ok ? 'ok' : run ? (st.red ? 'run red' : 'run') : ''}"${run ? ' data-waiting' : ''}>${ok ? '<b>✓</b>' : run ? spin() : '<b>·</b>'}<span>${txt}${run ? ` · ${(nowS() - t0).toFixed(0)} s${st.red && i === 3 ? ' — ' + st.red : ''}` : ''}</span></li>`;
      }).join('');
    };
    let dataIn = false;
    let revealing = false;

    let skip = false;
    const tip = q<HTMLElement>('#bf-tip');
    let tipN = 0;
    const tipTick = () => { const k = Math.floor((nowS() - t0) / 5) % tips.length; if (k !== tipN || !tip.textContent) { tipN = k; tip.textContent = tips[k]; } };
    tipTick();
    const slow = q<HTMLElement>('#bf-slow');
    const upd = () => {
      if (!dataIn) paintSteps();
      tipTick();
      if (!dataIn && nowS() - t0 > 90) slow.hidden = false;
    };
    this.ticks.add(upd);
    upd();

    const verdictEl = q<HTMLElement>('#bf-verdict');
    const verify = q<HTMLElement>('#bf-verify');
    const againBtn = q<HTMLButtonElement>('#bf-again');
    const skipBtn = q<HTMLButtonElement>('#bf-skip');
    const recEl = q<HTMLElement>('#bf-rec');
    againBtn.addEventListener('click', () => {
      this.host.sound('ui_click');
      if (m.pvp) { againBtn.disabled = true; againBtn.textContent = 'WAITING FOR OPPONENT…'; againBtn.classList.add('waiting'); }
      o.again();
    });
    skipBtn.addEventListener('click', () => { skip = true; });
    q<HTMLElement>('#bf-receipt').addEventListener('click', () => {
      recEl.hidden = !recEl.hidden;
      recEl.textContent = m.ledger.log.map((l) => `${(l.at - t0).toFixed(1).padStart(7)} s  ${l.e.t}${'label' in l.e ? ' ' + (l.e as { label: string }).label : ''}${'stage' in l.e ? ' ' + (l.e as { stage: string }).stage : ''}`).join('\n');
    });

    const reveal = async () => {
      if (revealing) return;
      revealing = true;
      dataIn = true;
      skipBtn.disabled = false;
      this.paintStepsDone(stepsEl, stageLabels);
      const L = m.settleLines;
      const win = m.outcome as 0 | 1;
      const steps: [string, string, string][] = [];
      if (L) {
        const S = SCORING;
        steps.push(['vuln0', `+${L.vuln[0]}`, `${L.hitsOn[1]} hit${L.hitsOn[1] === 1 ? '' : 's'} × ${S.vulnHit}`]);
        steps.push(['vuln1', `+${L.vuln[1]}`, `${L.hitsOn[0]} hit${L.hitsOn[0] === 1 ? '' : 's'} × ${S.vulnHit}`]);
        steps.push(['mission0', `+${L.mission[0]}`, `${L.missionKills[0]} kill${L.missionKills[0] === 1 ? '' : 's'}`]);
        steps.push(['mission1', `+${L.mission[1]}`, `${L.missionKills[1]} kill${L.missionKills[1] === 1 ? '' : 's'}`]);
        steps.push(['intrigue0', `+${L.bonus[0]}`, '']);
        steps.push(['intrigue1', `+${L.bonus[1]}`, '']);
      }
      for (const [id, val, sub] of steps) {
        const c = cell(id);
        open.add(id);
        c.classList.remove('cipher');
        c.innerHTML = `${val}${sub ? ` <small>${sub}</small>` : ''}`;
        c.classList.add('open');
        this.host.sound('ui_click');
        if (!skip) await sleep(900);
      }
      if (L) {
        for (const i of [0, 1]) {
          open.add(`total${i}`);
          const c = cell(`total${i}`);
          c.classList.remove('cipher');
          c.textContent = String(L.total[i]);
          c.classList.add('open', 'tot');
        }
        if (!skip) await sleep(700);
      } else {
        for (const id of sealedIds) { open.add(id); cell(id).classList.remove('cipher'); cell(id).textContent = '🔒 sealed'; }
      }

      this.ticks.delete(scramble);
      const youWin = win === 0;
      const fightsWin = lead;
      const totalTie = !!L && L.total[0] === L.total[1];
      q<HTMLElement>('#bf-score-summary').textContent = fightScore + ' ' + (lead === null
        ? (totalTie ? 'The final fight breaks the points tie.' : 'Secret points break the fight tie.')
        : lead !== win ? 'Secret points overturn the fight score.'
        : 'The fight lead holds after secret points.');
      const twist = fightsWin !== null && fightsWin !== win
        ? `You ${fightsWin === 0 ? 'won' : 'lost'} the fights ${o.wins[0]}–${o.wins[1]} and ${youWin ? 'won' : 'lost'} the match.` : '';
      verdictEl.hidden = false;
      verdictEl.className = `bf-verdict ${youWin ? 'win' : 'lose'}`;
      verdictEl.innerHTML = `<b>${youWin ? 'YOU WIN' : 'YOU LOSE'}</b>${twist ? `<span>${twist}</span>` : ''}`;
      q<HTMLElement>('#bf-settle-title').textContent = 'MATCH RESULT';
      this.host.sound(youWin ? 'match_win_fanfare' : 'death');
      s.classList.add('done');
      againBtn.hidden = false;
      skipBtn.hidden = true;
      verify.hidden = false;
      const seeVerified = () => {
        if (m.verified) { verify.innerHTML = '<b>✓</b><span>Verified on chain</span>'; verify.removeAttribute('data-waiting'); verify.classList.add('ok'); this.ticks.delete(seeVerified); }
      };
      if (!local) { this.ticks.add(seeVerified); seeVerified(); }
      q<HTMLElement>('#bf-result-practice').hidden = false;
      againBtn.focus({ preventScroll: true });
    };
    const poll = () => {
      for (const l of m.ledger.log) {
        if (l.e.t === 'final.sent') st.sent = true;
        else if (l.e.t === 'final.mined') st.mined = true;
        else if (l.e.t === 'job.stage' && l.e.label === 'final' && (l.e.stage === 'scoring' || l.e.stage === 'decrypting' || l.e.stage === 'done')) st.scored = true;
        else if (l.e.t === 'decrypt.retry' && l.e.label === 'final' && !dataIn) st.red = `${local ? 'Local reveal' : 'Relayer slow'} — retrying automatically (attempt ${l.e.attempt + 1})`;
        else if (l.e.t === 'tx.retry' && l.e.label === 'final' && !dataIn) st.red = `${local ? 'Local report' : 'Transaction dropped'} — trying again (attempt ${l.e.attempt + 1})`;
      }
      if (!dataIn && m.outcome !== null && (m.settleLines !== null || m.ledger.log.some((l) => l.e.t === 'breakdown.ready'))) { this.ticks.delete(poll); void reveal(); }
    };
    this.ticks.add(poll);
    poll();
  }

  private paintStepsDone(el: HTMLElement, labels: string[]): void {
    el.innerHTML = labels.map((t) => `<li class="ok"><b>✓</b><span>${t}</span></li>`).join('');
  }
}

/** Bot wording -> PvP wording, in place (text nodes only; idempotent). */
function pvpWords(root: HTMLElement): void {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n.nodeValue ?? '';
    if (!/bot|Bot|BOT|local ledger|LOCAL LEDGER|locally/.test(t)) continue;
    const r = t.replace(/\blocal ledger\b/g, 'simulated ledger').replace(/\bLOCAL LEDGER\b/g, 'SIMULATED LEDGER').replace(/\blocally\b/g, 'in the simulated ledger').replace(/\bthe bot's\b/g, "your opponent's").replace(/\bThe bot's\b/g, "Your opponent's").replace(/\bthe bot\b/g, 'your opponent').replace(/\bThe bot\b/g, 'Your opponent')
      .replace(/\bBOT\b/g, 'OPPONENT').replace(/\bBot\b/g, 'Opponent').replace(/\bbot\b/g, 'opponent');
    if (r !== t) n.nodeValue = r;
  }
}
