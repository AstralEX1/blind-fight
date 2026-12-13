// FlowView: every DOM screen of the between-fight flow (FLOW.md section 4): title steps, draft, countdown, HUD slots,
// chain chip, banners, hint ticker, settlement. It only reads FlowModel state and never waits on the ledger.
// Every element that waits for the chain carries [data-waiting] and a running CSS animation (the journey test checks it).
import { BOT_PRACTICE_LABEL, PVP_LABEL } from '../match-config';
import { ETHERSCAN, practiceUrl } from '../chain/config';
import { rememberResult, resultLink } from '../chain/receipt-link';
import type { TxOperation, TxProgress } from '../chain/sdk/events';
import { CARD_BY_ID, FACT_BIT, DRAFT, SCORING, type CardCategory } from '../sim/carddata';
import type { SecretKind } from '../sim/sim-chain-ledger';
import { CardView, isSecretCategory } from './cardview';
import type { Banner, FlowModel, ModelEvent } from './model';
import './flow.css';
import './v4/flow.skin.css';
import './draft.css';

export interface ViewHost { sound(name: string): void; autoplay: boolean }

const NAMES: Record<CardCategory, string> = { vulnerability: 'VULNERABILITY', mission: 'MISSION', upgrade: 'UPGRADE', curse: 'CURSE', intrigue: 'INTRIGUE' };
const RULES: Record<CardCategory, string> = {
  vulnerability: `Pick a weakness you can avoid. Your rival earns +${SCORING.vulnHit} for each matching KO.`,
  mission: `Choose a goal. Earn +${SCORING.missionKill} per matching KO, up to ${SCORING.missionCap} KOs.`,
  upgrade: 'Pick a power. Both players can keep the same card.',
  curse: 'Choose a drawback for your rival. Both players see the effects.',
  intrigue: 'Choose a secret scoring rule. It applies at the end of the match.',
};

const PRACTICE_TIPS = ['The local ledger counts your secret cards in this browser.', 'The bot does not use your hidden cards.', 'Self-outs award a fight point, but never match a secret card.'];
const TX_NAME: Record<TxOperation, string> = {
  createBotMatch: 'Match', createPvP: 'Match', joinPvP: 'Join', abort: 'Abort', publishPublicDeals: 'Shuffle',
  draft: 'Pick', lockPick: 'Pick', forceLock: 'Auto-pick', report: 'Fight', prepareScore: 'Scoring',
  finalize: 'Final score', settle: 'Result', discloseBreakdown: 'Details',
};
const TX_STATE = { submitted: 'Submitted', unknown: 'Receipt unknown', confirmed: 'Confirmed', failed: 'Failed' };
const txName = (tx: TxProgress) => `${TX_NAME[tx.operation]}${tx.round ? ` R${tx.round}` : ''}`;
const SECRET_HELP = 'Secrets only count kills your foe caused.';
const FACT_LABELS: Record<keyof typeof FACT_BIT, string> = { MELEE: 'melee', BLAST: 'blast', WORLD: 'the arena', CLOSE: 'point-blank', LONG: 'from range', VICTIM_AIR: 'in the air', KILLER_AIR: 'in mid-air', REBOUND: 'ricochet', BLOCK: 'after you block', FLAWLESS: 'barely hurt' };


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
  private offSettlement?: () => void;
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
    this.offSettlement?.();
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
      case 'banner':
        // The draft already has a seal and a hint ticker. Keep private reads in the HUD.
        if (!this.screen?.matches('.bf-draft, .bf-settle')) { this.queue.push(e.banner); this.pump(); }
        break;
      case 'hint': this.paintTicker(); break;
      case 'chain':
        this.paintChip();
        if (e.e.t === 'card.ready') this.paintTicker();
        break;
      case 'fail': this.paintFail(); break;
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
    const play = document.getElementById('btn-play');
    if (play && !this.model.pvp) play.textContent = this.simulated ? 'PLAY VS BOT' : 'PLAY ON SEPOLIA';
    if (!this.model.started) {
      box.innerHTML = '<li>Play starts a Sepolia session. No transactions until then.</li>';
      return;
    }
    const step = (done: boolean, run: boolean, txt: string) =>
      `<li class="${done ? 'ok' : run ? 'run' : ''}"${run && !done ? ' data-waiting' : ''}>${done ? '<b>✓</b>' : run ? spin() : '<b>·</b>'}<span>${txt}</span></li>`;
    box.innerHTML = [
      step(this.simulated || s.sent || s.created, !this.simulated && !s.sent && !s.created, this.simulated || s.sent || s.created ? 'Session ready' : 'Checking session'),
      step(s.ready || s.created, !s.created && !s.ready, s.retry ? `Retrying match setup… attempt ${s.retry + 1}` : this.simulated ? 'Dealing your cards in the local ledger' : 'Dealing your cards on chain (FHE random)'),
      step(s.ready, s.created && !s.ready, 'Your secret pools are ready'),
    ].join('');
  }

  // ---------- chain failure screen ----------

  /** Chain mode: a blocking failure (no gas, failed tx, burner locked by another tab) covers the screen with Retry and
   *  Play practice instead. It closes on its own when a retry is accepted (model.chainFail = null). */
  private paintFail(): void {
    const f = this.model?.chainFail ?? null;
    this.paintChip();
    let el = this.root.querySelector<HTMLElement>('.bf-fail');
    if (!f) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'bf-fail'; el.setAttribute('role', 'alertdialog'); this.root.append(el); }
    const head = f.reason === 'funding' ? 'NO SEPOLIA GAS FOR THIS SESSION' : f.reason === 'locked' ? 'THIS MATCH IS OPEN IN ANOTHER TAB' : 'THE CHAIN STOPPED ANSWERING';
    const why = f.reason === 'funding'
      ? 'This browser needs Sepolia ETH. Check your invite or retry when the sponsor is available. Any confirmed transactions stay on chain.'
      : f.reason === 'locked'
        ? 'Another tab is using this game account. Close that tab, then press Retry.'
        : f.label === 'session' ? 'The match has not started. Retry the connection or play locally.'
        : `The step "${esc(f.label)}" could not be confirmed. The game is paused.`;
    el.innerHTML = `<div class="bf-fail-in"><h2>${head}</h2><p>${why}</p><p class="bf-fail-err"><small>${esc(f.error.slice(0, 180))}</small></p>
      <div class="bf-sbtns"><button class="btn" type="button" data-a="retry">RETRY</button><a class="btn alt" data-a="practice" href="${esc(practiceUrl(location.href))}">PLAY PRACTICE INSTEAD</a></div>
      <p class="bf-practice">Practice runs on a local simulated ledger. Nothing goes on chain.</p></div>`;
    el.querySelector('[data-a="retry"]')!.addEventListener('click', () => {
      this.host.sound('ui_click');
      if (!this.model.retryChain()) location.reload();
    });
  }

  // ---------- chain chip ----------

  private paintChip(): void {
    if (!this.model || !this.model.started) { this.chip.hidden = true; return; }
    this.chip.hidden = false;
    const c = this.chip;
    const m = this.model;
    const tx = m.ledger.txs?.at(-1);
    const busy = !this.simulated && !m.verified && !m.chainFail && tx?.status === 'submitted';
    let text = this.simulated ? (m.pvp ? 'PvP practice' : 'Practice') : 'Sepolia';
    if (!this.simulated && !m.verified) {
      if (m.chainFail) text = 'Sepolia · Paused';
      else if (tx) text = `${txName(tx)} · ${TX_STATE[tx.status]}`;
      else if (m.ledger.jobs().length) text = 'Preparing deal';
    }
    if (c.dataset.k === text) return;
    c.dataset.k = text;
    c.className = `bf-chip${busy ? ' busy' : ''}`;
    c.toggleAttribute('data-waiting', busy);
    c.innerHTML = `${busy ? spin() : ''}<span>${esc(text)}</span>`;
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
      else if (s.state === 'known') txt = esc(CARD_BY_ID[s.card as string].name);
      else if (s.state === 'unavailable') txt = 'Reveal unavailable';
      return `<button class="bf-slot ${st}" data-kind="${k}" ${s.state === 'sealed' ? 'data-waiting' : ''} ${s.state === 'known' ? '' : 'tabindex="-1"'}><em>${lab[k]}</em><span>${txt}</span></button>`;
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
        <div class="bf-hud-h">BOT</div>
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
    if (s.matches('.bf-draft, .bf-settle')) {
      this.queue.length = 0;
      this.bannerBox.replaceChildren();
    }
    this.root.append(s);
    this.screen = s;
    return s;
  }
  closeScreen(): void {
    this.offSettlement?.();
    this.screen?.remove(); this.screen = null; this.tickerEl = null; this.tickerRound = 0;
    this.ticks.delete(this.tickerTick); this.ticks.delete(this.dealTick);
  }

  private buildPath(round: number, cat: CardCategory): string {
    const m = this.model;
    const ids = [m.picks.get(1), m.picks.get(2), m.match?.upgrades[0][0], m.picks.get(4), m.match?.curse[1], m.picks.get(5), m.match?.upgrades[0][1], m.picks.get(6)];
    const current = round <= 3 ? round - 1 : round === 4 ? (cat === 'curse' ? 4 : 3) : round === 5 ? (cat === 'upgrade' ? 6 : 5) : 7;
    return ['Weakness', 'Mission', 'Power', 'Weakness II', 'Debuff', 'Mission II', 'Power', 'Twist'].map((title, i) => {
      const name = ids[i] ? CARD_BY_ID[ids[i]!].name : title;
      return `<span class="${i < current ? 'held' : i === current ? 'current' : ''}" title="${esc(name)}"><b>${i + 1}</b><i>${esc(name)}</i></span>`;
    }).join('');
  }

  async shuffle(): Promise<void> {
    const s = this.mount('bf-shuffle');
    const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    const actions = touch ? [['Left stick', 'Move'], ['Up', 'Jump'], ['Down', 'Crouch'], ['Right stick', 'Aim + attack'], ['Shield', 'Block / skill']]
      : [['A D', 'Move'], ['Space', 'Jump'], ['S', 'Crouch'], ['Click', 'Attack'], ['Shift', 'Block / skill']];
    s.innerHTML = `<div class="bf-shuffle-art" aria-hidden="true">${Array.from({ length: 9 }, (_, i) => `<i style="--i:${i};--side:${i % 2 ? 1 : -1}"><b>BF</b></i>`).join('')}</div>
      <h2>SHUFFLING THE DECK</h2><p>${this.simulated ? 'Local shuffle · Practice' : 'Sepolia · Waiting for the encrypted deal'}</p>
      <div class="bf-controls">${actions.map(([key, label]) => `<span><kbd>${key}</kbd>${label}</span>`).join('')}</div>`;
    this.host.sound('card_shuffle');
    await sleep(this.host.autoplay ? 900 : 2450);
  }

  /** DEALING: card backs shimmer while the setup is not ready; the timer is hidden (FLOW.md 4.2). */
  async dealing(cat: CardCategory, round: number, ready: Promise<unknown>, worldName: string): Promise<void> {
    const n = DRAFT[cat].shown;
    const s = this.mount('bf-draft dealing');
    s.innerHTML = `<header class="bf-head"><div class="bf-tag ${isSecretCategory(cat) ? 'sec' : 'pub'}">${isSecretCategory(cat) ? 'SECRET BUILD' : 'COMBAT BUILD'} · ${round}/${SCORING.rounds}</div><h2>${NAMES[cat]}</h2><p class="bf-next">NEXT: ${esc(worldName)}</p></header>
      <div class="bf-cards"></div>
      <p class="bf-deal" data-waiting>${spin()}<span>${this.simulated ? 'Dealing locally…' : 'Dealing from the on-chain shuffle…'} <b id="bf-deal-t">0.0</b> s · the timer starts when the cards land</span></p>
      <p class="bf-deal-slow" hidden>${this.simulated ? 'The local ledger is taking longer than usual.' : 'The chain is slow right now. Cards land as soon as the deal opens.'}</p>`;
    const row = s.querySelector('.bf-cards') as HTMLElement;
    for (let i = 0; i < n; i++) { const c = new CardView({ id: null, category: cat, sealed: true, ledgerKind: this.model.ledger.kind }); c.el.disabled = true; c.el.classList.add('shimmer'); row.append(c.el); }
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
    const s = this.mount(`bf-draft ${secret ? 'secret' : 'combat'}`);
    this.closePop();
    s.innerHTML = `
      <header class="bf-head">
        <div class="bf-tag ${secret ? 'sec' : 'pub'}">${secret ? 'SECRET BUILD' : 'COMBAT BUILD'} · ${round}/${SCORING.rounds}</div>
        <h2>${NAMES[cat]}</h2>
        <p class="bf-rule">${round === 4 && secret ? 'Replace your weakness for fights 4–6. Past points stay.' : round === 5 && secret ? `New goal for fights 5–6. The ${SCORING.missionCap}-KO cap spans both missions.` : RULES[cat]}</p>
        <nav class="bf-build-path" aria-label="Your build">${this.buildPath(round, cat)}</nav>
        <p class="bf-next">NEXT: ${esc(o.worldName)}</p>
      </header>
      <div class="bf-body"><aside class="bf-ticker" aria-label="Hints from the last fight"></aside><div class="bf-cards" role="group" aria-label="Choose a card"></div></div>
      <footer class="bf-foot">
        <div class="bf-opp" id="bf-opp"></div>
        <div class="bf-timer" role="timer"><i></i><b>--</b></div>
        <div class="bf-act"><button class="btn bf-lock" type="button">LOCK IN</button></div>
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
    opp.innerHTML = this.model.pvp ? `Opponent: choosing<span class="bf-dots"></span>` : secret ? 'Bot: choice sealed' : `Bot: choosing<span class="bf-dots"></span>`;
    this.cards = o.ids.map((id, i) => new CardView({ id, category: cat, hotkey: i + 1, ledgerKind: this.model.ledger.kind }));
    this.cards.forEach((c, i) => {
      c.el.style.setProperty('--d', `${i * 70}ms`);
      c.el.classList.add('deal');
      row.append(c.el);
    });
    this.host.sound('card_deal');
    this.paintTicker();
    this.ticks.add(this.tickerTick);
    if (this.model.visibleHints) this.model.visibleHints.add(round - 1);

    return new Promise<DraftChoice>((resolve) => {
      let sel = -1;
      let done = false;
      const t0 = this.model.playClock();
      const select = (i: number) => {
        if (done || this.model.chainFail) return;
        sel = i;
        this.cards.forEach((c, j) => c.setState(j === i ? 'picked' : 'idle'));
        this.host.sound('card_hover');
        btn.classList.add('ready');
        this.status.textContent = `${CARD_BY_ID[o.ids[i]].name} selected · ${matchMedia('(pointer: coarse)').matches ? 'Tap Lock In' : 'Enter to lock in'}`;
      };
      const finish = (auto: boolean) => {
        if (done || this.model.chainFail) return;
        done = true;
        window.removeEventListener('keydown', onKey);
        this.ticks.delete(timer);
        this.cards.forEach((c) => { c.el.disabled = true; });
        btn.disabled = true;
        if (secret) {
          // Give immediate feedback, even if the other player has not locked yet.
          this.cards.forEach((c, i) => { if (i !== sel) c.el.classList.add('dim'); });
          this.cards[sel].el.classList.add('lock-stamp');
          this.cards[sel].setSealed(true);
          this.say(`${NAMES[cat]} locked in.`);
        } else {
          this.say(`${CARD_BY_ID[o.ids[sel]].name} locked in.`);
          if (!this.model.pvp) opp.textContent = 'Bot: locked in';
        }
        if (auto) this.status.textContent = 'Auto-picked at time-out';
        this.host.sound('card_pick');
        resolve({ slot: sel, auto });
      };
      const lock = () => {
        if (done || this.model.chainFail) return;
        if (sel < 0) {
          this.status.textContent = 'Select a card first (tap it, or press 1–' + o.ids.length + ').';
          row.classList.remove('nudge'); void row.offsetWidth; row.classList.add('nudge');
          return;
        }
        finish(false);
      };
      const onKey = (ev: KeyboardEvent) => {
        if (this.model.chainFail || (ev.repeat && ev.key === 'Enter')) return;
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
        if (this.model.chainFail) return;
        if (!started) { if ((this.model.playClock() - t0) * 1000 < dealMs) return; started = true; }
        const t = this.model.playClock() - t0 - dealMs / 1000;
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
    if (row?.state === 'unavailable') lines.push(`<p class="bf-tk-row dim">Hint for fight ${r} could not be read from the chain. It is not a miss.</p>`);
    else if (!row || row.state === 'none') lines.push(`<p class="bf-tk-row">No kills by you in fight ${r}: no Vulnerability hints.</p>`);
    else if (row.state === 'pending') {
      lines.push(`<p class="bf-tk-row" data-waiting>Your kills on the bot's Vulnerability: ${Array.from({ length: row.kills }, () => '<i class="bf-dot wait"></i>').join('')} <span class="bf-wait">${this.simulated ? 'opening hints…' : 'decrypting…'} <span data-elapsed>${(nowS() - row.since).toFixed(1)} s</span></span> ${spin()}</p>`);
    } else {
      const credited = row.recs.filter((rec) => !rec.selfOut && rec.killer === 0);
      const facts = (i: number) => Object.entries(FACT_BIT).filter(([, bit]) => ((credited[i]?.mask ?? 0) & (1 << bit)) !== 0).map(([id]) => FACT_LABELS[id as keyof typeof FACT_BIT]).join(', ');
      lines.push(`<p class="bf-tk-row flash">Your kills on the bot's Vulnerability: ${row.bits.map((b, i) => `<i title="${esc(facts(i))}" class="bf-dot ${b ? 'hit' : 'miss'}" aria-label="${b ? 'hit' : 'miss'}">${b ? '●' : '○'}</i>`).join('')}</p>`);
    }
    const sealed = (txt: string) => `<p class="bf-tk-row dim">${txt}: still sealed, shows once it opens</p>`;
    lines.push(loc.vuln === null ? sealed('Bot hits on your Vulnerability') : `<p class="bf-tk-row">Bot hit your Vulnerability ×${loc.vuln}</p>`);
    if (r >= 2) lines.push(loc.mission === null ? sealed('Your Mission') : `<p class="bf-tk-row">Mission +${loc.mission} ${loc.missionTotal === null ? '' : `(${loc.missionTotal}/${loc.cap})`}</p>`);
    const t = m.totalHits();
    lines.push(`<p class="bf-tk-foot">So far: ${t.dots} ● of ${t.kills} kills</p>`);
    if (m.onboarding && r === 1) lines.push('<p class="bf-tk-legend">● = this kill hit their Vulnerability. ○ = it did not. Only you see this.</p>');
    el.innerHTML = `<h3>HINTS · FIGHT ${r}</h3>${lines.join('')}`;
  }

  // ---------- resolve beats ----------

  say(t: string): void { if (this.status) this.status.textContent = t; }

  async beatSecretPick(cat: CardCategory): Promise<void> {
    if (this.model.pvp) this.say(`${NAMES[cat]} locked in.`);
    await sleep(850);
  }

  async beatUpgrade(opts: { slot: number; ids: string[]; botCard: string | null; debuff: boolean }): Promise<void> {
    const c = this.cards;
    const mine = CARD_BY_ID[opts.ids[opts.slot]].name;
    c.forEach((x, i) => x.setState(i === opts.slot ? 'picked' : 'idle'));
    const bi = opts.ids.indexOf(opts.botCard as string);
    if (bi >= 0) c[bi].el.classList.add('bot-pick');
    c[opts.slot].el.classList.add('my-pick');
    const other = opts.botCard ? CARD_BY_ID[opts.botCard].name : 'none';
    this.say(opts.botCard === opts.ids[opts.slot] ? `Both players get ${mine}.` : opts.debuff ? `You give ${mine} · You receive ${other}` : `You: ${mine} · Bot: ${other}`);
    await sleep(1050);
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

  settlement(o: { wins: [number, number]; again: () => void; changeSettings?: () => void }): void {
    const m = this.model;
    const s = this.mount('bf-settle');
    const local = this.simulated;
    s.classList.toggle('chain', !local);
    const tips = PRACTICE_TIPS;
    const lead = o.wins[0] === o.wins[1] ? null : o.wins[0] > o.wins[1] ? 0 : 1;
    const fightScore = `Fights ${o.wins[0]} – ${o.wins[1]}.`;
    const stageLabels = ['Report queued locally', 'Report received locally', 'Secret cards scored locally', 'Result ready'];
    this.closePop();
    const row = (id: string, label: string, pub = false) =>
      `<tr data-row="${id}"><th>${label}</th><td data-c="${id}0" class="${pub ? 'pub' : 'cipher'}"></td><td data-c="${id}1" class="${pub ? 'pub' : 'cipher'}"></td></tr>`;
    s.innerHTML = `
      <div class="bf-settle-in">
        <h2 id="bf-settle-title">${m.pvp && local ? 'COUNTING THE SIMULATED LEDGER' : local ? 'COUNTING THE LOCAL LEDGER' : 'CHECKING THE SCORE'}</h2>
        <p class="bf-sub" id="bf-score-summary">${fightScore} ${lead === null ? 'Fight points are tied.' : 'Adding the secret points.'}</p>
        <div class="bf-verdict" id="bf-verdict" role="status" hidden></div>
        <div class="bf-settle-grid">
          <table class="bf-ledger" aria-label="Ledger">
            <thead><tr><th></th><th>YOU</th><th>BOT</th></tr></thead>
            <tbody>${row('fights', 'Fights won <small>public</small>', true)}${row('vuln', 'Hits on the other\'s Vulnerability')}${row('mission', 'Missions')}${row('intrigue', 'Intrigue')}${row('total', 'Total')}</tbody>
          </table>
          <div class="bf-steps" ${local ? '' : 'hidden'}><h3>WHAT THE LOCAL LEDGER IS DOING</h3><ol id="bf-steps"></ol><p class="bf-tip" id="bf-tip"></p><p class="bf-slow" id="bf-slow" hidden>Still waiting for the local result.</p></div>
        </div>
        <div class="bf-sbtns">
          <button class="btn alt" id="bf-skip" type="button" disabled ${local ? '' : 'hidden'}>SKIP TO RESULT</button>
          <button class="btn alt" id="bf-receipt" type="button" aria-controls="bf-chain" aria-expanded="false" ${local ? 'hidden' : ''}>RECEIPT</button>
          <button class="btn" id="bf-again" type="button" hidden>${m.pvp ? 'REMATCH' : 'PLAY AGAIN'}</button>
          ${!m.pvp && local && o.changeSettings ? '<button class="btn alt" id="bf-settings" type="button" hidden>CHANGE SETTINGS</button>' : ''}
        </div>
        <p class="bf-verify" id="bf-verify" ${local ? 'hidden' : 'data-waiting'}>${local ? 'Simulated ledger - not on chain' : spin() + '<span>Waiting for the result on Sepolia…</span>'}</p>
        <p class="bf-practice" id="bf-result-practice" hidden>${local ? (m.pvp ? PVP_LABEL : BOT_PRACTICE_LABEL).simulated : 'Bot practice · Your browser reports fights. The contract verifies the score.'}</p>
        <div class="bf-chainbox" id="bf-chain" hidden></div>
      </div>`;
    const q = <T extends HTMLElement>(sel: string) => s.querySelector(sel) as T;
    const cell = (id: string) => q<HTMLElement>(`[data-c="${id}"]`);
    // Public row opens at once.
    const roundWin = SCORING.roundWin;
    cell('fights0').textContent = `+${o.wins[0] * roundWin} (${o.wins[0]} × ${roundWin})`;
    cell('fights1').textContent = `+${o.wins[1] * roundWin} (${o.wins[1]} × ${roundWin})`;
    cell('fights0').classList.add('open'); cell('fights1').classList.add('open');
    // These are placeholders, not hashes or ciphertext.
    const sealedIds = ['vuln', 'mission', 'intrigue', 'total'].flatMap((k) => [`${k}0`, `${k}1`]);
    for (const id of sealedIds) cell(id).textContent = local ? 'Pending' : 'Sealed';
    // Steps.
    const stepsEl = q<HTMLOListElement>('#bf-steps');
    const st = { sent: false, mined: false, scored: false, decrypt: false, red: '' };
    const t0 = nowS();
    const paintSteps = () => {
      const seq: [boolean, string][] = [[st.sent, stageLabels[0]], [st.mined, stageLabels[1]], [st.scored, stageLabels[2]], [dataIn, 'Preparing the local result']];
      let runIdx = seq.findIndex(([ok]) => !ok);
      stepsEl.innerHTML = seq.map(([ok, txt], i) => {
        const run = i === runIdx;
        return `<li class="${ok ? 'ok' : run ? (st.red ? 'run red' : 'run') : ''}"${run ? ' data-waiting' : ''}>${ok ? '<b>✓</b>' : run ? spin() : '<b>·</b>'}<span>${txt}${run ? ` · ${(nowS() - t0).toFixed(0)} s${st.red && i === 3 ? ' — ' + st.red : ''}` : ''}</span></li>`;
      }).join('');
    };
    let dataIn = false;
    let revealing = false;

    let skip = !local;
    const tip = q<HTMLElement>('#bf-tip');
    let tipN = 0;
    const tipTick = () => { const k = Math.floor((nowS() - t0) / 5) % tips.length; if (k !== tipN || !tip.textContent) { tipN = k; tip.textContent = tips[k]; } };
    const slow = q<HTMLElement>('#bf-slow');
    const upd = () => {
      if (!dataIn) paintSteps();
      tipTick();
      if (!dataIn && nowS() - t0 > 90) slow.hidden = false;
    };
    if (local) { this.ticks.add(upd); upd(); }

    const verdictEl = q<HTMLElement>('#bf-verdict');
    const verify = q<HTMLElement>('#bf-verify');
    const againBtn = q<HTMLButtonElement>('#bf-again');
    const settingsBtn = s.querySelector<HTMLButtonElement>('#bf-settings');
    const skipBtn = q<HTMLButtonElement>('#bf-skip');
    const receipt = q<HTMLElement>('#bf-chain');
    const receiptBtn = q<HTMLButtonElement>('#bf-receipt');
    const updateLink = () => {
      if (local || !m.chainMatch) return;
      const tx = m.ledger.txs?.find(t => t.operation === 'settle' && t.status === 'confirmed');
      const url = resultLink(m.chainMatch, tx?.hash);
      rememberResult(url);
      const a = receipt.querySelector<HTMLAnchorElement>('[data-public-receipt]');
      if (a) a.href = url;
    };
    updateLink();
    againBtn.addEventListener('click', () => {
      this.host.sound('ui_click');
      this.offSettlement?.();
      if (!local) rememberResult();
      if (m.pvp) { againBtn.disabled = true; againBtn.textContent = 'WAITING FOR OPPONENT…'; againBtn.classList.add('waiting'); }
      o.again();
    });
    settingsBtn?.addEventListener('click', () => {
      this.host.sound('ui_click');
      this.closeScreen();
      o.changeSettings?.();
    });
    skipBtn.addEventListener('click', () => { skip = true; });
    if (!local) receiptBtn.addEventListener('click', () => {
      receipt.hidden = !receipt.hidden;
      receiptBtn.setAttribute('aria-expanded', String(!receipt.hidden));
      if (!receipt.hidden) {
        this.paintChainBox(receipt);
        updateLink();
        receiptBtn.scrollIntoView({ block: 'start' });
      }
    });

    const showRows = async () => {
      const L = m.settleLines;
      const steps: [string, string, string][] = [];
      if (L) {
        // Modifiers and caps mean points cannot be divided back into hits or kills.
        for (const seat of [0, 1]) steps.push([`vuln${seat}`, `+${L.vuln[seat]}`, '']);
        for (const seat of [0, 1]) steps.push([`mission${seat}`, `+${L.mission[seat]}`, '']);
        steps.push(['intrigue0', `+${L.bonus[0]}`, '']);
        steps.push(['intrigue1', `+${L.bonus[1]}`, '']);
      }
      for (const [id, val, sub] of steps) {
        const c = cell(id);
        c.classList.remove('cipher');
        c.innerHTML = `${val}${sub ? ` <small>${sub}</small>` : ''}`;
        c.classList.add('open');
        if (local) this.host.sound('ui_click');
        if (!skip) await sleep(900);
      }
      if (L) {
        for (const i of [0, 1]) {
          const c = cell(`total${i}`);
          c.classList.remove('cipher');
          c.textContent = String(L.total[i]);
          c.classList.add('open', 'tot');
        }
        if (!skip) await sleep(700);
      }
    };

    const paintSummary = () => {
      const L = m.settleLines;
      let explanation = '';
      if (!L && !local) {
        explanation = m.breakdownUnavailable ? 'Score details unavailable. The result stands.' : 'Opening score details…';
        if (m.breakdownUnavailable) for (const id of sealedIds) cell(id).textContent = '—';
      } else if (L && !m.draw) {
        const tied = L.total[0] === L.total[1];
        explanation = lead === null
          ? (tied ? 'The final fight breaks the points tie.' : 'Secret points break the fight tie.')
          : lead !== m.outcome ? 'Secret points overturn the fight score.'
          : tied ? 'Fight wins break the points tie.' : 'The fight lead holds after secret points.';
      }
      q<HTMLElement>('#bf-score-summary').textContent = [fightScore, explanation].filter(Boolean).join(' ');
    };

    const reveal = async () => {
      if (revealing || m.outcome === null || (!local && !m.verified)) return;
      revealing = true;
      dataIn = true;
      this.ticks.delete(upd);
      if (local) {
        skipBtn.disabled = false;
        this.paintStepsDone(stepsEl, stageLabels);
        await showRows();
        if (this.screen !== s) return;
      } else if (m.settleLines) void showRows();
      const win = m.outcome;
      const draw = m.draw;
      const youWin = !draw && win === 0;
      const fightsWin = lead;
      paintSummary();
      const twist = fightsWin !== null && fightsWin !== win
        ? `You ${fightsWin === 0 ? 'won' : 'lost'} the fights ${o.wins[0]}–${o.wins[1]} and ${youWin ? 'won' : 'lost'} the match.` : '';
      verdictEl.hidden = false;
      verdictEl.className = `bf-verdict ${draw ? 'draw' : youWin ? 'win' : 'lose'}`;
      verdictEl.innerHTML = draw ? '<b>DRAW</b><span>The points are tied.</span>' : `<b>${youWin ? 'YOU WIN' : 'YOU LOSE'}</b>${twist ? `<span>${twist}</span>` : ''}`;
      q<HTMLElement>('#bf-settle-title').textContent = 'MATCH RESULT';
      this.host.sound(youWin ? 'match_win_fanfare' : 'death');
      s.classList.add('done');
      againBtn.hidden = false;
      if (settingsBtn) settingsBtn.hidden = false;
      skipBtn.hidden = true;
      verify.hidden = false;
      if (!local) {
        verify.innerHTML = '<b>✓</b><span>Score verified on chain</span>';
        verify.removeAttribute('data-waiting');
        verify.classList.add('ok');
      }
      q<HTMLElement>('#bf-result-practice').hidden = false;
      if (receipt.hidden && document.activeElement !== receiptBtn) againBtn.focus({ preventScroll: true });
    };
    const poll = () => {
      for (const l of m.ledger.log) {
        if (l.e.t === 'final.sent') st.sent = true;
        else if (l.e.t === 'final.mined') st.mined = true;
        else if (l.e.t === 'job.stage' && l.e.label === 'final' && (l.e.stage === 'scoring' || l.e.stage === 'decrypting' || l.e.stage === 'done')) st.scored = true;
        else if (l.e.t === 'decrypt.retry' && l.e.label === 'final' && !dataIn) st.red = `Local reveal — retrying automatically (attempt ${l.e.attempt + 1})`;
        else if (l.e.t === 'tx.retry' && l.e.label === 'final' && !dataIn) st.red = `Local report — trying again (attempt ${l.e.attempt + 1})`;
      }
      if (!dataIn && m.outcome !== null && m.ledger.log.some((l) => l.e.t === 'breakdown.ready')) { this.ticks.delete(poll); void reveal(); }
    };
    const off = local ? null : m.on(event => {
      if (event.t !== 'chain') return;
      if (event.e.t === 'chain.tx' && !receipt.hidden) this.paintChainBox(receipt);
      if (event.e.t === 'chain.tx' || event.e.t === 'settled') updateLink();
      if (event.e.t === 'settled') void reveal();
      if (dataIn && (event.e.t === 'breakdown.ready' || event.e.t === 'breakdown.unavailable')) {
        paintSummary();
        if (event.e.t === 'breakdown.ready') void showRows();
      }
    });
    this.offSettlement = () => {
      off?.();
      this.offSettlement = undefined;
      this.ticks.delete(upd);
      this.ticks.delete(poll);
    };
    if (local) { this.ticks.add(poll); poll(); }
    else void reveal();
  }

  /** Result screen, chain mode: match id, Etherscan links and what is public vs sealed. Claims stay inside SDK.md and
   *  the Sol review: round wins are public, hints can point at a card, combat is browser-attested. */
  private paintChainBox(box: HTMLElement): void {
    const m = this.model;
    const cm = m.chainMatch;

    const a = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
    const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
    if (!box.hasChildNodes()) box.innerHTML = `
      <h3>SEPOLIA${cm ? ` · MATCH #${esc(cm.id)}` : ''}</h3>
      <p>${cm ? `Contract ${a(`${ETHERSCAN}/address/${cm.contract}`, short(cm.contract))}` : ''}${cm?.burner ? ` · Player ${a(`${ETHERSCAN}/address/${cm.burner}`, short(cm.burner))}` : ''}</p>
      <p>Your secret picks stay encrypted during play. The browser reports the fights. The contract checks the score.</p>
      ${cm ? '<p><a data-public-receipt target="_blank" rel="noopener noreferrer">Check this match without a wallet ↗</a></p>' : ''}
      <ul class="bf-txs"></ul>`;
    const list = box.querySelector('.bf-txs')!;
    for (const tx of m.ledger.txs ?? []) {
      // Preserve focus and scroll position when a receipt arrives while a link is open.
      let item = list.querySelector<HTMLElement>(`[data-hash="${tx.hash}"]`);
      if (!item) {
        item = h('li', '', `<b>${esc(txName(tx))}</b><span></span>${a(`${ETHERSCAN}/tx/${tx.hash}`, short(tx.hash))}`);
        item.dataset.hash = tx.hash;
        list.append(item);
      }
      if (item.dataset.status === tx.status) continue;
      item.dataset.status = tx.status;
      item.querySelector('span')!.textContent = TX_STATE[tx.status] + (tx.block ? ` · #${tx.block}` : '');
    }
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
