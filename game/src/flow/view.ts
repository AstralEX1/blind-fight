// FlowView: every DOM screen of the between-fight flow (FLOW.md section 4): title steps, draft, countdown, HUD slots,
// chain chip, banners, hint ticker, settlement. It only reads FlowModel state and never waits on the ledger.
// Every element that waits for the chain carries [data-waiting] and a running CSS animation (the journey test checks it).
import { BOT_PRACTICE_LABEL, PVP_LABEL, cardRule } from '../match-config';
import { ChainLedger } from '../chain/chain-ledger';
import { D5_ADDRESS, ETHERSCAN, practiceUrl } from '../chain/config';
import { offerDuelEntry } from '../league/mission-cup';
import { rememberResult, resultLink } from '../chain/receipt-link';
import { FACT_BIT, DRAFT, SCORING, type CardCategory } from '../sim/carddata';
import { DISPLAY_CARDS as CARD_BY_ID } from '../sim/practice-cards';
import type { SecretKind } from '../sim/sim-chain-ledger';
import { POWER } from '../sim/builds';
import { WEAPONS, type WeaponId } from '../sim/constants';
import { LOAN_SECONDS, STARTER_PROFILES, type StarterId } from '../sim/starters';
import type { Player } from '../sim/world';
import { starterIcon, starterName } from './starter-art';
import { BuildRail, cardBack } from './deck';
import { diceIcon, nextCard } from './kit-draft';
import { seededRng } from '../sim/pools';
import type { CardCue } from './score-note';
import { categoryLabel, playstyle } from './card-copy';
import { missionNote, practiceHighlight, weakSpotNote } from './score-note';
import { forecastPick } from './forecast';
import { CardView, cardName, cardIcon, cardText, cardMarkup, lockIcon, isSecretCategory } from './cardview';
import { sealSvg } from '../ui/seal';
import type { Banner, FlowModel, ModelEvent } from './model';
import './flow.css';
import './v4/flow.skin.css';
import './draft.css';
import './battle.css';
import { paintRead, readHeadline, trigger } from './read-panel';
import './read.css';
import './result.css';
import { fundingSeconds, recordingBlocked, RoundRecap, type PlayHighlight, verificationStage, warmupStage, warmupTx } from './chain-wait';
import './chain-wait.css';
import { TransactionChip, shortHash, txName, TX_STATE } from './transactions';

const WARMUP_TIPS = [
  'Win rounds and complete missions to score.',
  'Jump again in midair to reach a higher ledge.',
  'Zama scores your encrypted build.',
  'Hold toward a wall to slow your fall.',
  'Pick a weakness your rival rarely triggers.',
  'Release jump early for a short hop.',
  'Changing missions keeps the points you earned.',
  'Tap jump against a wall to climb it.',
];

export interface ViewHost { sound(name: string): void; autoplay: boolean; replay?: PlayHighlight }

const RULES: Record<CardCategory, string> = {
  vulnerability: `You lose <b class="bf-cost">−${SCORING.vulnHit} pts</b> per matching KO`,
  mission: `<b class="bf-score">+${SCORING.missionKill} pts</b> per matching KO · Max ${SCORING.missionCap} KOs`,
  upgrade: '<b class="bf-passive">Passive</b> always on · <b class="bf-power">Active</b> on block',
  curse: 'Penalize your rival until the match ends',
  intrigue: 'Change the final score',
};
const PRACTICE_TIPS = [`Both missions share a ${SCORING.missionCap}-KO limit.`, 'A self-out never triggers a secret card.', 'Replacing a card keeps points from earlier rounds.'];
const FACT_LABELS: Record<keyof typeof FACT_BIT, string> = {
  MELEE: 'melee', BLAST: 'blast', WORLD: 'arena hazard', CLOSE: 'close range', LONG: 'long shot',
  VICTIM_AIR: 'rival airborne', KILLER_AIR: 'you airborne', REBOUND: 'ricochet',
  BLOCK: 'during or within 3s of your block', FLAWLESS: 'you had ≤35 HP missing',
};
const signed = (n: number) => n < 0 ? `−${-n}` : n > 0 ? `+${n}` : '0';
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
const DEAL_STAGGER = 55;
const DEAL_DURATION = 275;
const nowS = (): number => performance.now() / 1000;
const spin = (): string => '<i class="bf-spin" aria-hidden="true"></i>';

export interface DraftChoice { slot: number; auto: boolean }
export interface DraftHand { cat: CardCategory; key?: number; ids: string[]; secs: number }

export class FlowView {
  private model!: FlowModel;
  private root = h('div', 'bf-root');
  private hud = h('div', 'bf-hud');
  private chip = h('div', 'bf-chip');
  private transactions = new TransactionChip(this.chip);
  private bannerBox = h('div', 'bf-banners');
  private screen: HTMLElement | null = null;
  private ticks = new Set<() => void>();
  private offModel: (() => void) | null = null;
  private offSettlement?: () => void;
  private queue: Banner[] = [];
  private bannerBusy = false;
  private holdExt = false;
  private holdCount = false;
  private hands: CardView[][] = [];
  private build: BuildRail | null = null;
  private endChoice: (() => void) | null = null;
  private status!: HTMLElement;
  private tickerEl: HTMLElement | null = null;
  private tickerRound = 0;
  private title!: HTMLElement | null;
  private popover: HTMLElement | null = null;
  private recap: RoundRecap | null = null;

  constructor(private host: ViewHost) {
    document.body.append(this.root);
    this.root.append(this.hud, this.chip, this.bannerBox);
    this.hud.hidden = true;
    this.chip.setAttribute('role', 'status');
    this.chip.addEventListener('click', event => {
      if (!(event.target as Element).closest('[data-retry-duel]') || !this.model.duelIssue) return;
      if (!this.model.retryChain()) this.say('No retry available. Check the receipt.');
    });
    this.title = document.getElementById('bf-setup');
    window.setInterval(() => { for (const f of this.ticks) f(); }, 100);
    document.addEventListener('click', (ev) => {
      if (this.popover && !(ev.target as HTMLElement).closest('.bf-slot, .bf-pill, .bf-pop')) this.closePop();
    });
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') this.closePop();
    });
    this.paintChip();
    this.ticks.add(() => this.paintChip());
    // PvP: the same screens name a person, not the bot. One rewrite pass over new text keeps the bot copy in one place.
    new MutationObserver(changes => {
      if (!this.model?.pvp) return;
      for (const change of changes) {
        if (change.type === 'characterData') pvpWords(change.target);
        else change.addedNodes.forEach(pvpWords);
      }
    }).observe(this.root, { childList: true, subtree: true, characterData: true });
  }

  get coversArena(): boolean {
    return !!this.screen && !this.screen.matches('.bf-count, .bf-warmup, .is-replaying');
  }

  replayProgress(value: number, next: boolean): void { this.recap?.progress(value, next); }

  /** Keep the normal controls live while the real private deal opens in the background. */
  warmup(): void {
    const s = this.mount('bf-warmup');
    this.showHud(false);
    const touch = matchMedia('(pointer: coarse)').matches;
    const keys = touch ? [['Left stick', 'Move'], ['Aim', 'Attack'], ['↑', 'Jump']]
      : [['A D', 'Move'], ['Space', 'Jump'], ['Click', 'Attack'], ['Shift', 'Block']];
    s.innerHTML = `<div class="bf-spar-label"><b>WARM-UP</b><span>No points</span></div>
      <div class="bf-spar-load">
        <div class="bf-deal-stage" role="status" aria-atomic="true" data-waiting>
          <i aria-hidden="true">${cardBack().repeat(3)}</i><strong></strong>
          <time aria-hidden="true" hidden></time>
        </div>
        <a hidden target="_blank" rel="noopener noreferrer">View transaction <code></code> ↗</a>
        <nav hidden aria-label="While you wait">
          <a target="_blank" rel="noopener noreferrer" href="${esc(practiceUrl(location.href))}">Practice ↗</a>
          <a target="_blank" rel="noopener noreferrer" href="/?receipt=1&amp;contract=0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B&amp;tx=0x957fbea6a087a652ee53089f2307f7d95fa0fb7cbb7e6d559873f6c57be59755">Verified match ↗</a>
        </nav>
      </div>
      <div class="bf-spar-tip"><b>TIP</b><span></span></div>
      <div class="bf-spar-keys">${keys.map(([key, label]) => `<span><kbd>${key}</kbd>${label}</span>`).join('')}</div>`;
    const stage = s.querySelector<HTMLElement>('.bf-deal-stage')!;
    const link = s.querySelector('a')!;
    const tip = s.querySelector('.bf-spar-tip span')!;
    const model = this.model;
    // Animate only changed copy. Never replace a focused explorer link on a receipt update.
    const update = (el: Element, text: string) => {
      if (el.textContent === text) return;
      const next = document.createElement('span');
      next.textContent = text;
      el.replaceChildren(next);
    };
    const paint = () => {
      const tx = warmupTx(model);
      s.inert = !!model.chainFail;
      stage.toggleAttribute('data-waiting', !model.chainFail && tx?.status !== 'failed');
      const elapsed = fundingSeconds(model);
      update(stage.querySelector('strong')!, warmupStage(model, elapsed));
      const clock = stage.querySelector('time')!;
      clock.hidden = elapsed === null;
      if (elapsed !== null) update(clock, `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`);
      s.querySelector('nav')!.hidden = elapsed === null || elapsed < 15;
      const grant = model.ledger instanceof ChainLedger && model.ledger.grantHash;
      link.hidden = !tx && !grant;
      if (!tx) {
        if (grant) {
          link.href = ETHERSCAN + '/tx/' + grant;
          link.querySelector('code')!.textContent = shortHash(grant);
          link.setAttribute('aria-label', 'View gas transfer on Sepolia Etherscan');
        }
        return;
      }
      link.href = ETHERSCAN + '/tx/' + tx.hash;
      link.querySelector('code')!.textContent = shortHash(tx.hash);
      link.setAttribute('aria-label', `${txName(tx)} · ${TX_STATE[tx.status]} · View on Sepolia Etherscan`);
    };
    let index = 0;
    update(tip, WARMUP_TIPS[index]);
    const timer = window.setInterval(() => {
      if (!model.chainFail && !document.hidden) update(tip, WARMUP_TIPS[++index % WARMUP_TIPS.length]);
    }, 6000);
    const off = model.on(e => { if (e.t === 'chain') paint(); });
    const elapsedTimer = window.setInterval(() => { if (!model.chainFail && !document.hidden) paint(); }, 1000);
    this.endChoice = () => { off(); window.clearInterval(timer); window.clearInterval(elapsedTimer); };
    paint();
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
    this.transactions.reset();
    this.model = model;
    this.queue = [];
    this.cueEnds = 0;
    this.root.querySelector('.bf-card-cues')?.remove();
    this.bannerBox.innerHTML = '';
    this.bannerBusy = false;
    this.offModel = model.on((e) => this.onModel(e));
    this.paintTitle();
    document.getElementById('bf-resume')?.remove();
    if (!model.pvp && !model.started && model.ledger instanceof ChainLedger) {
      const ledger = model.ledger;
      void ledger.savedAction().then(saved => {
        const play = document.getElementById('btn-play');
        if (!saved || !play || this.model !== model || model.started) return;
        const { action, legacy } = saved;
        const resume = document.createElement('button');
        resume.id = 'bf-resume';
        resume.type = 'button';
        resume.textContent = legacy ? (action === 'resume' ? 'Resume D5' : 'Check D5') : (action === 'resume' ? 'Resume match' : 'Check again');
        if (legacy) resume.dataset.bfTip = 'Previous Sepolia match · unranked. Check is read-only. Resume may send transactions.';
        if (action === 'resume') resume.setAttribute('aria-describedby', 'solo-terms');
        resume.onclick = () => {
          if (model.started || this.model !== model) return;
          if (legacy) {
            ledger.selectLegacyStart(legacy);
            play.dataset.legacyRecovery = 'true';
          }
          if (action === 'check') ledger.check();
          else play.click();
        };
        play.before(resume);
      });
    }
    this.paintChip();
    this.paintHud();
  }

  private cueEnds = 0;
  get showingCardCue(): boolean { return performance.now() < this.cueEnds; }

  flashCards(cues: CardCue[]): void {
    this.root.querySelector('.bf-card-cues')?.remove();
    this.cueEnds = 0;
    if (!cues.length) return;
    this.cueEnds = performance.now() + 2460;
    const tray = h('div', 'bf-card-cues');
    tray.setAttribute('role', 'status');
    for (const cue of cues) {
      const mission = cue.points > 0;
      const tag = mission ? `Mission · ${cue.count}/${SCORING.missionCap}` : cue.points ? 'Weakness' : 'Insurance';
      const title = cardName(CARD_BY_ID[cue.id]);
      const tile = h('div', 'bf-card-cue ' + (mission ? 'gain' : cue.points ? 'loss' : 'saved'));
      tile.innerHTML = `<span class="bf-turn" aria-hidden="true">${cardIcon(cue.id)}</span>
        <span><small>${tag}</small><b>${esc(title)}</b></span><strong>${signed(cue.points)} <small>PTS</small></strong>`;
      tray.append(tile);
    }
    this.root.append(tray);
    // One local cue even if both fighters score on the same tick.
    this.host.sound(cues.some(c => c.points < 0) ? 'ui_error' : cues.some(c => c.points > 0) ? 'coin_stake' : 'card_land');
    window.setTimeout(() => tray.remove(), 2500);
  }

  setHold(h2: boolean): void { this.holdExt = h2; if (!h2) this.pump(); }
  showHud(on: boolean): void { this.hud.hidden = !on; if (!on) this.closePop(); }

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
      case 'hint': {
        this.paintTicker();
        const m = this.model;
        const r = m.match?.round;
        if (!this.screen && r && e.round < r && e.round >= (r < 4 ? 1 : 4) && m.hints.get(e.round)?.state === 'ready') {
          const read = m.readFor(r);
          if (read?.tested && read.candidates.length < 3) {
            this.queue.push({ tone:'hint', small:true, title:'RIVAL READ', text:[readHeadline(read), trigger(read.commonMask)].filter(Boolean).join(' · ') });
            this.pump();
          }
        }
        break;
      }
      case 'chain':
        this.paintChip(e.e.t === 'chain.tx');
        if (e.e.t === 'card.ready') { this.paintTicker(); this.build?.refresh(); }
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
    box.hidden = this.simulated && s.ready;
    const home = document.getElementById('screen-start');
    const solo = this.model.offline ? 'PRACTICE' : 'VS BOT';
    if (home && !this.model.pvp) {
      home.querySelector('#choose-solo')!.textContent = solo;
      if (!home.classList.contains('ranked-ready')) home.querySelector('#mode-name')!.textContent = solo;
    }
    document.getElementById('bf-practice')!.textContent = (this.model.pvp ? PVP_LABEL : BOT_PRACTICE_LABEL)[this.model.ledger.kind];
    const mode = document.querySelector<HTMLAnchorElement>('#bf-mode');
    if (mode) {
      mode.hidden = this.model.pvp;
      mode.href = this.model.offline ? '/' : '?practice=1&lat=0';
      mode.textContent = this.model.offline ? '← MAIN MENU' : 'Practice';
      mode.dataset.bfTip = this.model.offline ? 'Return to standard play' : 'Six rounds against a bot. No transactions.';
    }
    const play = document.getElementById('btn-play');
    if (play && !this.model.pvp) {
      play.innerHTML = this.simulated ? 'PLAY' : '<span>PLAY <small>ON SEPOLIA</small></span>';
      play.dataset.bfTip = this.simulated ? 'Six rounds against a bot' : 'Start a match with Sepolia transactions';
    }
    if (!this.model.started) {
      box.innerHTML = '<li>Solo Play starts Sepolia transactions.</li>';
      return;
    }
    const step = (done: boolean, run: boolean, txt: string) =>
      `<li class="${done ? 'ok' : run ? 'run' : ''}"${run && !done ? ' data-waiting' : ''}>${done ? '<b>✓</b>' : run ? spin() : '<b>·</b>'}<span>${txt}</span></li>`;
    box.innerHTML = [
      step(this.simulated || s.sent || s.created, !this.simulated && !s.sent && !s.created, this.simulated || s.sent || s.created ? 'Session ready' : 'Checking session'),
      step(s.ready || s.created, !s.created && !s.ready, s.retry ? `Retrying setup · ${s.retry + 1}` : this.simulated ? 'Dealing cards' : 'Dealing encrypted cards'),
      step(s.ready, s.created && !s.ready, 'Cards ready'),
    ].join('');
  }

  // ---------- chain failure screen ----------

  /** Keep the current attempt mounted. Escape must not drop the player into a paused arena. */
  private paintFail(): void {
    const f = this.model?.chainFail ?? null;
    this.paintChip();
    let el = this.root.querySelector<HTMLDialogElement>('dialog.bf-fail');
    if (!f) {
      if (!el) return;
      el.close();
      el.remove();
      if (this.screen && document.activeElement === document.body) {
        this.screen.inert = false;
        this.screen.tabIndex = -1;
        this.screen.focus({ preventScroll: true });
      }
      return;
    }
    if (!el) {
      el = document.createElement('dialog');
      el.className = 'bf-fail';
      el.setAttribute('aria-labelledby', 'bf-fail-title');
      el.setAttribute('aria-describedby', 'bf-fail-why');
      this.root.append(el);
    }
    const last = this.model.ledger.txs?.at(-1);
    const reverted = f.reason === 'tx' && f.label === 'setup' && last?.operation === 'createBotMatch' &&
      last.status === 'failed' && this.model.ledger instanceof ChainLedger && !this.model.ledger.checkOnly;
    const ledger = this.model.ledger;
    const check = ledger instanceof ChainLedger && ledger.checkOnly;
    const busy = f.label === 'checking';
    const ready = f.label === 'continue' || f.label === 'resume-ready';
    const label = busy ? 'Checking…' : check ? 'Check again' : ready ? (f.label === 'resume-ready' ? 'Resume match' : 'Continue') : 'Retry';
    const head = ready ? 'Ready to continue' : f.label === 'storage' ? 'Storage unavailable' :
      f.reason === 'funding' ? 'Test gas unavailable' : f.reason === 'locked' ? 'Match open in another tab' : reverted ? 'Match creation failed' : 'Checking Sepolia';
    const sponsorReverted = f.label === 'sponsor-reverted';
    const why = ready || busy || sponsorReverted || f.label === 'storage' ? f.error : f.reason === 'funding'
      ? check ? 'We could not confirm enough test gas. Check the same request again.' : 'The sponsor could not cover this match. No match was sent.'
      : f.reason === 'locked' ? 'Return to the other tab to continue your match.'
      : reverted ? 'Sepolia reverted the setup transaction. Retry to start a new match.'
      : f.label === 'session' ? f.error : 'This step is not confirmed. Your game is paused.';
    // Inconsistent storage stops here. Only a reload or Practice is offered, never a write.
    const storage = f.label === 'storage';
    el.innerHTML = `<div class="bf-fail-in"><h2 id="bf-fail-title" tabindex="-1">${head}</h2><p id="bf-fail-why">${esc(why)}<br>${check || busy || storage ? 'Read only. No transactions.' : label + ' may send Sepolia transactions.'}</p>
      <div class="bf-sbtns">${storage ? '' : `<button class="btn" type="button" data-a="retry" ${busy ? 'disabled' : ''}>${label}</button>`}
      <a class="btn alt" data-a="practice" target="_blank" rel="noopener noreferrer" href="${esc(practiceUrl(location.href))}">Practice</a></div>
      <p class="bf-practice">Practice opens in a new tab.</p></div>`;
    const action = el.querySelector('button');
    if (!el.open) el.showModal();
    const heading = el.querySelector('h2')!;
    if (!action) {
      el.oncancel = event => { event.preventDefault(); heading.focus({ preventScroll: true }); };
      heading.focus({ preventScroll: true });
      return;
    }
    // Activation needs a fresh key press on this button. A held key (repeat) or a
    // Space released here after a press elsewhere is not consent.
    let pressed = false;
    action.onkeydown = event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.repeat) event.preventDefault();
      else pressed = true;
    };
    action.onkeyup = event => {
      if (event.key === ' ' && !pressed) event.preventDefault();
      pressed = false;
    };
    action.onclick = () => {
      if (!el?.open || action.disabled || this.model.chainFail !== f) return;
      action.disabled = true;
      this.host.sound('ui_click');
      if (!check && !this.model.started) {
        document.getElementById('btn-play')?.click();
        return;
      }
      if (!(check ? ledger.check() : this.model.retryChain())) {
        action.disabled = false;
        action.focus({ preventScroll: true });
      }
    };
    // Repeated Enter on Check must not consent to a new write, even for an instant confirmation.
    const focus = busy || ready || reverted || sponsorReverted ? heading : action;
    el.oncancel = event => { event.preventDefault(); focus.focus({ preventScroll: true }); };
    focus.focus({ preventScroll: true });
  }

  // ---------- chain chip ----------

  private paintChip(receiptChanged = false): void {
    if (!this.model || !this.model.started) { this.chip.hidden = true; return; }
    this.chip.hidden = false;
    const c = this.chip;
    const m = this.model;
    if (m.pvp && m.duelIssue && !m.verified) {
      if (c.dataset.k !== 'duel-retry') {
        this.transactions.reset();
        c.dataset.k = 'duel-retry';
        c.className = 'bf-chip bf-retry-chip';
        c.removeAttribute('data-waiting');
        c.innerHTML = '<button type="button" data-retry-duel aria-label="Retry Sepolia confirmation">Retry Sepolia</button>';
      }
      return;
    }
    if (c.dataset.k === 'duel-retry') this.transactions.reset();
    const txs = m.ledger.txs;
    if (!this.simulated && txs?.length) {
      if (receiptChanged || !this.transactions.active) this.transactions.paint(txs);
      return;
    }
    const text = this.simulated ? (m.pvp ? 'PvP' : 'Practice') :
      m.chainFail ? 'Sepolia · Paused' : m.ledger.jobs().length ? 'Preparing deal' : 'Sepolia';
    if (c.dataset.k === text) return;
    c.dataset.k = text;
    c.textContent = text;
  }

  // ---------- HUD (Secret Build slots, Combat Build) ----------

  private equipment: {
    button: HTMLButtonElement; timeBar: HTMLElement; id: StarterId;
    boosted: boolean; loan: WeaponId | null; remaining: number;
  }[] = [];

  /** A combat pickup changes just one socket, never the card buttons or their focus. */
  updateEquipment(players: readonly Player[], me: 0 | 1): void {
    if (this.hud.hidden) return;
    for (let i = 0; i < this.equipment.length; i++) {
      const slot = this.equipment[i];
      const p = players[i === 0 ? me : 1 - me];
      const boosted = !!p.boosted;
      const loan = p.usingStarter ? null : p.weapon;
      if (boosted !== slot.boosted || loan !== slot.loan) {
        slot.boosted = boosted;
        slot.loan = loan;
        const b = slot.button;
        b.toggleAttribute('data-boosted', boosted);
        b.toggleAttribute('data-borrowing', !!loan);
        const owner = i === 0 ? 'Your' : 'Rival’s';
        b.setAttribute('aria-label', owner + ' starter · ' + starterName(slot.id) +
          (boosted ? ' · Boosted' : '') + (loan ? ' · Holding ' + WEAPONS[loan].name : ''));
        if (b.getAttribute('aria-expanded') === 'true') this.describeStarter(b);
      }
      // A 40px gauge has no more than 40 distinct steps. Avoid a style rewrite every frame.
      const remaining = loan ? Math.ceil(40 * (p.loanT ?? 0) / LOAN_SECONDS) : 0;
      if (remaining !== slot.remaining) {
        slot.remaining = remaining;
        slot.timeBar.style.transform = `scaleX(${remaining / 40})`;
      }
    }
  }

  private paintHud(): void {
    const m = this.model;
    if (!m) return;
    this.closePop();
    const kinds: SecretKind[] = ['mission', 'vulnerability', 'intrigue'];
    const card = (id: string, cls: string, seat: 0 | 1) => {
      const c = CARD_BY_ID[id];
      const name = esc(cardName(c));
      const role = seat ? 'Rival' : isSecretCategory(c.category) ? 'Private' : 'Yours';
      const power = m.offline && POWER[id];
      const family = power ? ` data-family="${power.family}"` : '';
      return `<button type="button" class="${cls} cat-${c.category}" data-kind="${c.category}" data-card="${id}" data-seat="${seat}"${family}
        aria-label="${role} · ${categoryLabel(c.category, m.offline)} · ${name}" aria-expanded="false">${cardIcon(id)}<b>${name}</b></button>`;
    };
    const mine = kinds.map(k => {
      const s = m.slots[k];
      if (s.state === 'known' && s.card) return card(s.card, 'bf-slot known', 0);
      if (s.state === 'unavailable') return '<span class="bf-slot unavailable">Reveal unavailable</span>';
      if (s.state === 'empty') {
        // The owner can review an early choice before its D5 slot opens.
        // Never cover a still-active mission or weakness with its replacement.
        const plan = k === 'mission' ? m.planned.get(2) : k === 'intrigue' ? m.planned.get(6) : undefined;
        return plan ? card(plan, 'bf-slot planned', 0) : '';
      }
      return `<span class="bf-slot sealed" data-kind="${k}" data-waiting role="status">
        ${spin()}<span>${esc(s.note)}<small></small></span></span>`;
    }).join('');
    const hand = (seat: 0 | 1) => {
      const id = m.match?.starters?.[seat];
      const label = seat ? 'Rival’s' : 'Your';
      const active = m.combat(seat);
      const powers = active.filter(c => !c.bad).map(c => card(c.id, 'bf-pill good', seat));
      if (id) while (powers.length < 2) powers.push('<span class="bf-vacant" aria-hidden="true"></span>');
      const curse = active.filter(c => c.bad).map(c => card(c.id, 'bf-pill bad', seat));
      const starter = id ? `<button type="button" class="bf-pill bf-loadout" data-seat="${seat}" data-starter="${id}"
        aria-label="${label} starter · ${starterName(id)}" aria-expanded="false">${starterIcon(id)}
        <span class="bf-charge" aria-hidden="true"></span><span class="bf-loan" aria-hidden="true"><i></i></span></button>` : '';
      return `${starter}<div class="bf-pills" role="group" aria-label="${label} public cards">${powers.join('')}${curse.join('')}</div>`;
    };
    // A single sealed stack does not depend on the number or IDs of the rival's private cards.
    this.hud.innerHTML = `
      <div class="bf-hud-me" role="group" aria-label="Your build">
        ${hand(0)}<div class="bf-slots" role="group" aria-label="Your secret cards">${mine}</div>
      </div>
      <div class="bf-hud-bot" role="group" aria-label="Rival’s build">
        ${hand(1)}<div class="bf-slots" role="img" aria-label="Rival's secret build is sealed">
          <span class="bf-slot sealed bot" aria-hidden="true">${sealSvg()}</span>
        </div>
      </div>`;
    this.equipment = Array.from(this.hud.querySelectorAll<HTMLButtonElement>('.bf-loadout'), button => ({
      button, timeBar: button.querySelector<HTMLElement>('.bf-loan i')!, id: button.dataset.starter as StarterId,
      boosted: false, loan: null, remaining: 0,
    }));
    this.hud.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.addEventListener('click', () => this.openPop(b)));
    this.ticks.delete(this.slotTick);
    if (kinds.some(k => m.slots[k].state === 'sealed')) this.ticks.add(this.slotTick);
  }

  // Update the elapsed text only. Rebuilding the whole HUD steals keyboard focus and closes open details.
  private slotTick = (): void => {
    this.hud.querySelectorAll<HTMLElement>('.bf-hud-me .sealed').forEach(el => {
      const slot = this.model.slots[el.dataset.kind as SecretKind];
      const sec = Math.floor(nowS() - slot.since);
      const small = el.querySelector('small')!;
      const time = sec >= 2 ? ` · ${sec}s` : '';
      if (small.textContent !== time) small.textContent = time;
    });
  };

  private describeStarter(btn: HTMLElement): void {
    if (!this.popover) return;
    const slot = this.equipment[Number(btn.dataset.seat)];
    if (!slot) return;
    const name = starterName(slot.id);
    const [base, charged] = STARTER_PROFILES[slot.id];
    this.popover.querySelector('strong')!.textContent = name + (slot.boosted ? ' · Boosted' : '');
    this.popover.querySelector('p')!.innerHTML = slot.loan
      ? `${esc(WEAPONS[slot.loan].name)} · ${esc(name)} returns when time or charges run out.`
      : slot.boosted ? `Base damage · <b class="bf-gain">${charged.damage}</b> this fight · ${base.damage} next fight`
        : `Base damage · ${base.damage} → <b class="bf-gain">${charged.damage}</b> with a <b class="bf-power">bolt</b>`;
  }

  private openPop(btn: HTMLElement): void {
    const wasOpen = btn.getAttribute('aria-expanded') === 'true';
    this.closePop();
    if (wasOpen) return;
    const c = CARD_BY_ID[btn.dataset.card!];
    const starter = btn.dataset.starter as StarterId | undefined;
    if (!c && !starter) return;
    const rival = btn.dataset.seat === '1';
    const role = btn.classList.contains('planned') ? (c.category === 'mission' ? 'Starts in round 2' : 'Final score')
      : rival ? 'Rival' : c && isSecretCategory(c.category) ? 'Only you' : 'Your build';
    const pop = h('div', `bf-pop bf-history cat-${c?.category ?? 'starter'}${rival ? ' rival' : ''}`);
    pop.setAttribute('role', 'status');
    if (btn.dataset.family) pop.dataset.family = btn.dataset.family;
    const rule = c ? cardRule(cardText(c, this.model.offline, !rival && c.category === 'curse', this.model.match?.starters?.[rival ? 1 : 0]), this.model.ledger.kind) : '';
    pop.innerHTML = `<span>${starter ? starterIcon(starter) : cardIcon(c.id)}</span><div>
      <small>${role} · ${c ? categoryLabel(c.category, this.model.offline) : 'Starter'}</small>
      <strong>${c ? esc(cardName(c)) : ''}</strong><p>${c ? cardMarkup(rule, c.category, c.id) : ''}</p></div>
      <button type="button" aria-label="Close card details">×</button>`;
    pop.querySelector('button')!.onclick = () => { this.closePop(); btn.focus({preventScroll:true}); };
    btn.setAttribute('aria-expanded', 'true');
    this.hud.append(pop);
    this.popover = pop;
    if (starter) this.describeStarter(btn);
    this.host.sound('card_tick');
  }

  private closePop(): void {
    if (!this.popover) return;
    this.hud.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded','false');
    this.popover.remove();
    this.popover = null;
  }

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
    this.host.sound(b.tone === 'public' ? 'card_land' : 'card_hover');
    requestAnimationFrame(() => el.classList.add('in'));
    const hold = b.small ? 2500 : 3500;
    window.setTimeout(() => {
      el.classList.remove('in');
      window.setTimeout(() => { el.remove(); window.setTimeout(() => { this.bannerBusy = false; this.pump(); }, 250); }, 300);
    }, 300 + hold);
  }

  // ---------- draft ----------

  private mount(cls: string): HTMLElement {
    this.closePop();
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
    this.endChoice?.();
    this.endChoice = null;
    this.build?.dispose();
    this.build = null;
    this.screen?.remove(); this.screen = null; this.tickerEl = null; this.tickerRound = 0; this.ticks.delete(this.tickerTick); this.ticks.delete(this.dealTick); }

  async shuffle(): Promise<void> {
    const s = this.mount('bf-shuffle');
    const touch = matchMedia('(pointer: coarse)').matches;
    const actions = touch ? [['Left stick', 'Move'], ['Hold up', 'Jump'], ['Down', 'Crouch'], ['Aim', 'Attack'], ['Shield', 'Block / skill']]
      : [['A D', 'Move'], ['Space', 'Jump'], ['S', 'Crouch'], ['Click / J', 'Attack'], ['Shift', 'Block / skill']];
    s.innerHTML = `<div class="bf-shuffle-art" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => `<i style="--i:${i};--side:${i % 2 ? 1 : -1}">${cardBack()}</i>`).join('')}</div>
      <h2>SHUFFLING</h2><p>${this.simulated ? 'Win rounds, pick powers and complete private missions · Simulated scoring' : 'Sepolia · Encrypted deal'}</p>
      <div class="bf-controls">${actions.map(([key, label]) => `<span><kbd>${key}</kbd>${label}</span>`).join('')}</div>`;
    this.host.sound('card_shuffle');
    await sleep(this.host.autoplay ? 900 : this.model.onboarding ? 2300 : 1350);
  }

  /** DEALING: card backs shimmer while the setup is not ready; the timer is hidden (FLOW.md 4.2). */
  async dealing(cat: CardCategory, round: number, ready: Promise<unknown>, worldName: string): Promise<void> {
    // A chain Upgrade hand shows one extra client bonus power (Match.shown).
    const n = DRAFT[cat].shown + (cat === 'upgrade' && !this.model.offline ? 1 : 0);
    const s = this.mount('bf-draft dealing');
    s.innerHTML = `<header class="bf-head"><div class="bf-tag ${isSecretCategory(cat) ? 'sec' : 'pub'}">${isSecretCategory(cat) ? 'SECRET' : 'PUBLIC'} · ${round}/${SCORING.rounds}</div><h2>${categoryLabel(cat, this.model.offline).toUpperCase()}</h2><p class="bf-next">${esc(worldName)}</p></header>
      <div class="bf-cards"></div>
      <p class="bf-deal" data-waiting>${spin()}<span>${this.simulated ? 'Dealing…' : 'Dealing on chain…'} <b id="bf-deal-t">0.0</b>s</span></p>
      <p class="bf-deal-slow" hidden>${this.simulated ? 'Still dealing.' : 'Waiting for Sepolia.'} Your timer hasn’t started.</p>`;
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
  async choose(o: DraftHand & { round: number; worldName: string }): Promise<DraftChoice> {
    return (await this.chooseMany([o], o.round, o.worldName))[0];
  }

  chooseMany(offers: DraftHand[], round: number, worldName: string): Promise<DraftChoice[]> {
    const first = offers[0];
    const paired = offers.length > 1;
    const secs = Math.max(...offers.map(o => o.secs));
    const secret = isSecretCategory(first.cat);
    const s = this.mount(`bf-draft ${secret ? 'secret' : 'combat'}`);
    this.closePop();
    s.dataset.category = first.cat;
    if (paired) s.classList.add('paired');
    else s.dataset.hand = String(first.ids.length);
    const practice = this.model.offline;
    if (practice) s.classList.add('practice-hand');
    // No weakness in practice R1. Classic rooms never return private clues.
    const clues = round > (practice ? 2 : 1) && (!this.model.pvp || !this.simulated);
    const clue = clues ? `<button class="bf-clue" type="button" data-tip-button>
      <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="2" fill="none"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span></span></button>` : '';
    const seal = this.simulated ? (this.model.pvp ? 'PRIVATE · ROOM' : 'PRIVATE · SIMULATED') : 'FHE · ENCRYPTED SCORING';
    const headers = offers.map(({cat, key = round}) => {
      const privateCard = isSecretCategory(cat);
      const replacement = (cat === 'vulnerability' && key === 4) || (cat === 'mission' && key === 5);
      const title = categoryLabel(cat, practice).toUpperCase() + (replacement ? ' II' : '');
      const rule = !privateCard ? RULES[cat]
        : cat === 'mission' ? `Rounds ${key===2?(practice?'1–4':'2–4'):'5–6'} · <b class="bf-score">+${SCORING.missionKill} pts</b> per KO · ${SCORING.missionCap} across both missions`
        : cat === 'vulnerability' ? `Rounds ${key===1?(practice?'2–3':'1–3'):'4–6'} · <b class="bf-cost">−${SCORING.vulnHit} pts</b> if you fall this way`
        : 'Your hidden rule for the final score';
      return `<header class="bf-head">
        <div class="bf-tag ${privateCard ? 'sec' : 'pub'}">${privateCard ? sealSvg() + ' ' + (paired ? 'PRIVATE' : seal) : 'PUBLIC'}</div>
        <h2>${title}</h2>${paired ? '' : clue}
        <p class="bf-rule"><span class="bf-caption">${rule}</span></p>
      </header>`;
    });
    const rows = offers.map(({cat,ids}) => `<div class="bf-cards" data-category="${cat}" data-hand="${ids.length}" role="group" aria-label="Choose a card${paired ? ' · ' + categoryLabel(cat,practice) : ''}"></div>`);
    s.innerHTML = `
      <div class="bf-stage-tag"><b>ROUND ${round} / ${SCORING.rounds}</b><span>${esc(worldName)}</span></div>
      ${paired ? `<div class="bf-pair-clue">${clue}</div>` : headers[0]}
      <div class="bf-body">
        <div class="bf-side">
          <div class="bf-draw-pile" aria-hidden="true"><i>${cardBack()}</i><i>${cardBack()}</i><i>${cardBack()}</i></div>
          <aside class="bf-ticker" aria-label="${secret && !clues ? 'Draft tip' : 'Hints from the last fight'}"></aside>
        </div>
        ${paired ? `<div class="bf-pair">${rows.map((row,i) => `<section class="bf-hand">${headers[i]}${row}</section>`).join('')}</div>` : rows[0]}
      </div>
      <footer class="bf-foot">
        <nav class="bf-build-path" aria-label="Your build"></nav>
        <div class="bf-commit">
          ${practice ? `<button class="bf-roll" type="button" aria-label="Pick a random card" data-bf-tip="Preview a random card. Lock in to confirm.">${diceIcon}</button>` : ''}
          <div class="bf-timer" role="timer"><i></i><b>${secs}</b></div>
          <div class="bf-act"><button class="btn bf-lock" type="button">LOCK IN</button></div>
        </div>
      </footer>
      <div class="bf-meta">
        <div class="bf-opp" id="bf-opp"${practice ? ' hidden' : ''}></div>
        <p class="bf-status" role="status" aria-live="polite"></p>
      </div>`;
    this.build = new BuildRail(s.querySelector<HTMLElement>('.bf-build-path')!, this.model, first.key ?? round, first.cat, sound => this.host.sound(sound), false, offers.length);
    this.status = s.querySelector('.bf-status') as HTMLElement;
    const touch = matchMedia('(pointer: coarse)').matches;
    this.tickerEl = s.querySelector('.bf-ticker') as HTMLElement;
    // Keep the compact panel toggle separate from the individual KO details.
    const tk = this.tickerEl;
    tk.setAttribute('aria-live', 'polite');
    const toggleHints = () => {
      const open = tk.classList.toggle('open');
      const toggle = tk.querySelector<HTMLButtonElement>('.bf-read-toggle');
      toggle?.setAttribute('aria-expanded', String(open));
      if (!open && tk.contains(document.activeElement)) toggle?.focus({ preventScroll:true });
    };
    tk.addEventListener('click', event => {
      const target = event.target as Element;
      if (target.closest('[data-tip-button]')) return;
      toggleHints();
    });
    s.addEventListener('pointerdown', e => { if (tk.classList.contains('open') && !tk.contains(e.target as Node)) toggleHints(); });
    tk.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    this.tickerRound = secret && !clues ? 0 : round - 1;
    const opp = s.querySelector('#bf-opp') as HTMLElement;
    const btn = s.querySelector('.bf-lock') as HTMLButtonElement;
    const roll = s.querySelector<HTMLButtonElement>('.bf-roll');
    const bar = s.querySelector('.bf-timer i') as HTMLElement;
    const num = s.querySelector('.bf-timer b') as HTMLElement;
    const allSecret = offers.every(o => isSecretCategory(o.cat));
    opp.innerHTML = this.model.pvp ? 'Rival choosing<span class="bf-dots"></span>'
      : allSecret ? sealSvg() + 'Bot pick sealed' : 'Bot choosing<span class="bf-dots"></span>';
    const groups = s.querySelectorAll<HTMLElement>('.bf-cards');
    const captions = s.querySelectorAll<HTMLElement>('.bf-rule');
    let hotkey = 0;
    const hands = offers.map(({cat,ids}, index) => {
      const row = groups[index];
      const start = hotkey + 1;
      const kit = this.model.match?.starters?.[cat === 'curse' ? 1 : 0];
      const cards = ids.map((id, i) => {
        const card = new CardView({id, category:cat, hotkey:++hotkey, offline:practice, kit, ledgerKind:this.model.ledger.kind});
        const fan = i - (ids.length - 1) / 2;
        card.el.style.setProperty('--d', `${i * DEAL_STAGGER}ms`);
        card.el.style.setProperty('--fan', String(fan));
        card.el.style.setProperty('--hand-edge', String(Math.abs(fan)));
        card.el.classList.add('deal');
        row.append(card.el);
        return card;
      });
      const caption = captions[index];
      const forecast = h('span','bf-forecast');
      forecast.setAttribute('aria-live','polite');
      caption.append(forecast);
      const title = caption.parentElement!.querySelector('h2')!.textContent;
      const prompt = touch ? title : `${title} ${start}–${hotkey}`;
      return { index, cat, ids, cards, row, caption, forecast, start, prompt, sel:-1 };
    });
    type Hand = typeof hands[number];
    this.hands = hands.map(hand => hand.cards);
    const showPreview = (o: Hand, i: number) => {
      const { cat, caption, forecast } = o;
      if (isSecretCategory(cat)) {
        const tip = i < 0 ? '' : playstyle(o.ids[i]);
        caption.classList.toggle('predicting', !!tip);
        forecast.textContent = tip;
        return;
      }
      const value = i < 0 ? null : forecastPick(o.ids[i], this.model.match);
      caption.classList.toggle('predicting', !!value);
      if (!value) { forecast.replaceChildren(); return; }
      const { target, label, from, to } = value;
      const cost = cat === 'curse' || o.ids[i] === 'upg_phoenix';
      forecast.innerHTML = `<b>${target}</b> ${label} <i>${from}</i> <strong class="${cost ? 'bf-cost' : 'bf-gain'}">→ ${to}</strong>`;
    };
    this.host.sound('card_deal');
    this.dealFromPile(s);
    this.paintTicker();
    this.ticks.add(this.tickerTick);
    if (this.tickerRound) this.model.visibleHints.add(this.tickerRound);

    return new Promise<DraftChoice[]>((resolve) => {
      let active = hands[0];
      let done = false;
      const t0 = this.model.playClock();
      const missing = () => hands.find(hand => hand.sel < 0);
      const instruction = () => `Pick ${hands.filter(h => h.sel < 0).map(h => h.prompt).join(' + ')}`;
      btn.disabled = paired;
      this.say(paired ? instruction() : touch ? 'Tap to choose' : `1–${first.ids.length} to choose · Enter to lock in`);
      const select = (hand: Hand, i: number) => {
        if (done || this.model.chainFail) return;
        active = hand;
        if (i === hand.sel) return;
        hand.sel = i;
        this.build?.preview(hand.ids[i], hand.index);
        showPreview(hand, i);
        s.classList.add('has-pick');
        hand.cards.forEach((c, j) => c.setState(j === i ? 'picked' : 'idle'));
        this.host.sound('card_hover');
        if (missing()) { this.say(instruction()); return; }
        btn.disabled = false;
        btn.classList.add('ready');
        const selected = paired ? 'Both cards selected' : cardName(CARD_BY_ID[hand.ids[i]]);
        this.say(hand.cat === 'curse' ? `Give ${selected} to your rival`
          : `${selected} · ${touch ? 'Tap Lock In' : 'Enter to lock in'}`);
      };
      const finish = (auto: boolean) => {
        if (done || this.model.chainFail) return;
        done = true;
        window.removeEventListener('keydown', onKey);
        this.ticks.delete(timer);
        btn.disabled = true;
        btn.classList.remove('ready');
        btn.classList.add('is-locked');
        btn.innerHTML = `${allSecret ? sealSvg() : ''}<span>LOCKED</span>`;
        if (roll) roll.disabled = true;
        this.build?.close();
        s.classList.add('locked');
        if (!allSecret && !this.model.pvp) opp.innerHTML = lockIcon() + 'Bot locked in';
        for (const hand of hands) {
          hand.cards.forEach(c => { c.el.disabled = true; });
          if (hand.row.querySelector('.cv:hover')) showPreview(hand,hand.sel);
        }
        this.say(paired ? 'Both cards locked in.' : secret ? `${categoryLabel(first.cat, practice)} locked in.`
          : `${cardName(CARD_BY_ID[first.ids[active.sel]])} locked in.`);
        this.host.sound('card_pick');
        resolve(hands.map(hand => ({ slot:hand.sel, auto })));
      };
      const lock = () => {
        if (done || this.model.chainFail) return;
        const pending = missing();
        if (pending) {
          this.say(paired ? instruction() : 'Pick a card first');
          const { row } = pending;
          row.classList.remove('nudge'); void row.offsetWidth; row.classList.add('nudge');
          return;
        }
        finish(false);
      };
      const onKey = (ev: KeyboardEvent) => {
        if (this.model.chainFail || ev.repeat || ev.ctrlKey || ev.altKey || ev.metaKey || this.root.querySelector('.bf-fail')) return;
        if (ev.key === 'Escape' && tk.classList.contains('open')) {
          toggleHints(); tk.querySelector<HTMLElement>('.bf-read-toggle')?.focus({ preventScroll:true }); return;
        }
        const n = Number(ev.key);
        const target = hands.find(h => n >= h.start && n < h.start + h.ids.length);
        const keyPick = (hand: Hand, i: number) => {
          s.classList.add('using-keys');
          select(hand, i);
          hand.cards[i].el.focus({preventScroll:true});
        };
        if (target) keyPick(target, n - target.start);
        else if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(ev.key)) {
          keyPick(active, nextCard(active.cards.map(c=>c.el),active.sel,ev.key));
        } else if (ev.key === 'Enter') {
          const idx = active.cards.findIndex(c => c.el === ev.target);
          if (idx >= 0 && active.sel !== idx) keyPick(active, idx);
          else if (idx >= 0 || ev.target === btn || !(ev.target instanceof HTMLButtonElement)) lock();
          else return;
        } else return;
        ev.preventDefault();
      };
      window.addEventListener('keydown', onKey);
      let hoveredAt = -Infinity;
      for (const hand of hands) hand.cards.forEach((c, i) => {
        c.el.addEventListener('pointerenter', e => {
          if (done || e.pointerType !== 'mouse' || i === hand.sel || !matchMedia('(hover:hover) and (pointer:fine)').matches) return;
          if (nowS() - t0 > .35) showPreview(hand, i);
          const t = performance.now();
          if (t - hoveredAt > 70 && nowS() - t0 > .35) { this.host.sound('card_tick'); hoveredAt = t; }
        });
        c.el.addEventListener('pointerleave', e => { if (!done && e.pointerType === 'mouse' && i !== hand.sel) showPreview(hand,hand.sel); });
        c.el.addEventListener('pointerdown', () => s.classList.remove('using-keys'));
        c.el.addEventListener('focus', () => { active = hand; });
        c.el.addEventListener('click', () => select(hand, i));
        c.el.addEventListener('dblclick', () => { select(hand, i); lock(); });
      });
      btn.addEventListener('click', lock);
      if (roll) {
        // A die only changes the current selection. Neither the deal nor any bot roll is rerun.
        const draw = seededRng(this.model.seed, 130 + 2*round + Number(secret));
        roll.addEventListener('click',()=>{
          if (done || this.model.chainFail) return;
          const hand = missing() ?? hands[0];
          const n = hand.ids.length, sel = hand.sel;
          select(hand, sel<0 ? Math.floor(draw()*n) : (sel+1+Math.floor(draw()*(n-1)))%n);
          if (!touch) hand.cards[hand.sel].el.focus({preventScroll:true});
        });
      }
      const fillMissing = () => {
        for (const hand of hands) if (hand.sel < 0) select(hand, Math.floor(Math.random() * hand.ids.length));
      };
      let started = false;
      let hurried = false;
      let lastTick = secs;
      const dealMs = DEAL_STAGGER * (Math.max(...hands.map(h => h.ids.length)) - 1) + DEAL_DURATION;
      const timer = () => {
        if (this.model.chainFail) return;
        if (!started) { if ((this.model.playClock() - t0) * 1000 < dealMs) return; started = true; }
        const t = this.model.playClock() - t0 - dealMs / 1000;
        const left = Math.max(0, secs - t);
        bar.style.transform = `scaleX(${left / secs})`;
        const seconds = Math.ceil(left);
        if (seconds !== lastTick) {
          lastTick = seconds;
          num.textContent = String(seconds);
          if (seconds <= 3 && seconds > 0) this.host.sound('ui_click');
        }
        if (left <= 4 && !hurried) { hurried = true; s.classList.add('hurry'); }
        if (left <= 0) {
          fillMissing();
          finish(true);
        }
      };
      this.endChoice = () => {
        done = true;
        window.removeEventListener('keydown', onKey);
        this.ticks.delete(timer);
      };
      this.ticks.add(timer);
      timer();
      if (this.host.autoplay) {
        window.setTimeout(() => { fillMissing(); window.setTimeout(lock, 250); }, dealMs + 300);
      }
    });
  }

  private dealFromPile(s: HTMLElement): void {
    if (document.documentElement.classList.contains('bf-calm') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const pile = s.querySelector('.bf-draw-pile')!;
    const origin = pile.getBoundingClientRect();
    // Both hands fan out concurrently. A flying back carries no game data.
    const cards = this.hands.flatMap(hand => hand.map(({ el }, i) => ({ el, i, rect: el.getBoundingClientRect() })));
    cards.forEach(({ el, rect, i }) => {
      // Only the artwork moves. A press and release during the deal must hit the same slot.
      const front = el.querySelector<HTMLElement>('.cv-flip')!;
      const sheet = h('span', 'bf-deal-sheet');
      front.replaceWith(sheet);
      sheet.append(front);
      const delay = i * DEAL_STAGGER;
      const dx = origin.left + origin.width / 2 - rect.left - rect.width / 2;
      const dy = origin.top + origin.height / 2 - rect.top - rect.height / 2;
      const turn = origin.width ? 96 : 0;
      const edge = `translate(${dx * .44}px, ${dy * .44 - 16}px) rotate(-6deg) scale(.065, .76)`;
      let hideFace: Animation | undefined;
      if (turn) {
        const back = h('i', 'bf-flying-back', cardBack());
        sheet.append(back);
        // Exchange the two faces edge-on. The seal on the true back is reserved for locking.
        hideFace = front.animate([{opacity:0}, {opacity:0}], {delay, duration:turn, fill:'backwards', id:'deal-face'});
        back.animate([{opacity:1}, {opacity:1}], {delay, duration:turn, fill:'backwards'});
      }
      // On compact screens we fan the hand in place, avoiding a sweep across the phone.
      const frames: Keyframe[] = turn ? [
        {transform:`translate(${dx}px, ${dy}px) rotate(-4deg) scale(${Math.min(origin.width / rect.width, origin.height / rect.height)})`, opacity:0, easing:'ease-out'},
        {transform:edge, opacity:1, offset:turn / DEAL_DURATION, easing:'cubic-bezier(.22,.86,.24,1)'},
        {transform:'none', opacity:1},
      ] : [{transform:'translateY(18px) scale(.92)',opacity:0,easing:'cubic-bezier(.18,.84,.24,1)'},{transform:'none',opacity:1}];
      const deal = sheet.animate(frames, {duration:DEAL_DURATION, delay, fill:'backwards'});
      const stop = () => { deal.cancel(); cleanup(); };
      const cleanup = () => {
        el.removeEventListener('pointerdown', stop);
        el.removeEventListener('focus', stop);
        hideFace?.cancel();
        sheet.replaceWith(front);
      };
      deal.onfinish = cleanup;
      el.addEventListener('pointerdown', stop);
      el.addEventListener('focus', stop);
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
    if (r === 0 && this.screen?.classList.contains('secret')) {
      const chain = m.ledger.kind === 'chain';
      const label = chain ? 'ZAMA FHE' : m.pvp ? 'PRIVATE PICKS' : 'PRACTICE';
      el.hidden = false;
      el.innerHTML = `<h3 data-short="INFO +">${label}<button type="button" class="bf-read-toggle" aria-expanded="${el.classList.contains('open')}" aria-label="How private picks work"></button></h3>
        <p>${chain ? 'Zama scores encrypted picks. Each locks as its round starts.' : m.pvp ? 'Pick privately. Reveal after the match.' : 'Simulated scoring. No chain transactions.'}</p>
        <p>Choose a card to see a play tip.</p>`;
      return;
    }
    el.hidden = r < 1 && !m.onboarding;
    if (el.hidden) return;
    paintRead(el, m, r + 1);

    // Retain the per-KO tooltips only where the private read exposes this round.
    const row = m.hints.get(r);
    if (row?.state === 'pending') {
      const wait = el.querySelector('[data-waiting]');
      if (wait) {
        const elapsed = h('span', 'bf-options');
        elapsed.setAttribute('data-elapsed', '');
        elapsed.setAttribute('aria-hidden', 'true');
        wait.after(' ', elapsed);
        this.tickerTick();
      }
      return;
    }
    if (row?.state !== 'ready' || !row.kills) return;
    const summary = Array.from(el.querySelectorAll('p.bf-options')).find(p => p.textContent?.startsWith(`R${r} · `));
    if (!summary) return;
    const credited = row.recs.filter((rec) => !rec.selfOut && rec.killer === 0);
    const facts = (i: number) => Object.entries(FACT_BIT).filter(([, bit]) => ((credited[i]?.mask ?? 0) & (1 << bit)) !== 0).map(([id]) => FACT_LABELS[id as keyof typeof FACT_BIT]).join(', ');
    const dots = row.bits.map((hit, i) => {
      const result = hit ? 'Hit' : 'Miss';
      const tip = esc(`${result} · ${facts(i) || 'No matching condition'}`);
      return `<button type="button" data-tip-button data-bf-tip="${tip}" class="bf-dot ${hit ? 'hit' : 'miss'}" aria-label="KO ${i + 1} · ${tip}">${hit ? '●' : '○'}</button>`;
    });
    summary.innerHTML = `R${r} · ${dots.join('')}`;
  }

  // ---------- resolve beats ----------

  say(t: string): void { if (this.status) this.status.textContent = t; }

  async beatSecretPick(opts: { slot: number; cat: CardCategory; hand?: number }): Promise<void> {
    const cards = this.hands[opts.hand ?? 0];
    if (opts.hand) this.host.sound('card_pick');
    cards.forEach((c, i) => { if (i !== opts.slot) c.el.classList.add('dim'); });
    const chosen = cards[opts.slot];
    chosen.el.classList.add('lock-stamp', 'my-pick');
    // Lock timeline (design audit 30 #3): flip 0–260 ms, seal stamp 185–410 ms (draft.css), hold to 1110 ms,
    // carry into the tray slot 1110–1430 ms (deck.ts collect), the slot catches it (220 ms), then the screen fades out.
    if (!chosen.el.isConnected) return;
    chosen.setSealed(true);
    chosen.setCaption(this.simulated ? 'PRIVATE PICK' : 'FHE · PLANNED');
    this.say(`${categoryLabel(opts.cat, this.model.offline)} added to your private build.`);
    await Promise.all([this.build?.collect(chosen.el, true), sleep(1620)]);
  }

  async beatUpgrade(opts: { slot: number; ids: string[]; botCard: string | null; debuff: boolean }): Promise<void> {
    const c = this.hands.at(-1)!;
    if (this.hands.length > 1) this.host.sound('card_pick');
    const mine = cardName(CARD_BY_ID[opts.ids[opts.slot]]);
    c.forEach((x, i) => x.setState(i === opts.slot ? 'picked' : 'idle'));
    const bi = opts.ids.indexOf(opts.botCard as string);
    if (bi >= 0) {
      c[bi].el.classList.add('bot-pick');
      c[bi].el.dataset.rival = this.model.pvp ? 'RIVAL' : 'BOT';
    }
    c[opts.slot].el.classList.add('my-pick');
    const other = opts.botCard ? cardName(CARD_BY_ID[opts.botCard]) : 'none';
    this.say(opts.botCard === opts.ids[opts.slot] ? `Both players get ${mine}.` : opts.debuff ? `You give ${mine} · You receive ${other}` : `You · ${mine} / ${this.model.pvp ? 'Rival' : 'Bot'} · ${other}`);
    await Promise.all([this.build?.collect(c[opts.slot].el, false), sleep(2000)]);
  }

  // ---------- countdown ----------

  async countdown(worldName: string, worldLine?: string): Promise<void> {
    this.holdCount = true;
    const s = this.mount('bf-count');
    // Both builds are sealed before anyone moves. Two identical backs: nothing here depends on a hidden card.
    const back = (who: string) => `<figure class="bf-count-back"><span>${sealSvg()}</span><figcaption>${who}</figcaption></figure>`;
    s.innerHTML = `<div class="bf-count-row" aria-hidden="true">${back('YOU')}<div class="bf-count-n"></div>${back(this.model.pvp ? 'RIVAL' : 'BOT')}</div>
      <p class="bf-count-cap">Both builds sealed</p>
      ${worldLine ? `<p class="bf-count-world"><b>${esc(worldName)}</b> · ${esc(worldLine)}</p>` : ''}`;
    const n = s.querySelector('.bf-count-n') as HTMLElement;
    // Only the arena calls FIGHT, when input becomes live.
    for (const t of ['3', '2', '1']) {
      n.textContent = t;
      n.classList.remove('go', 'out'); void n.offsetWidth; n.classList.add('go');
      this.host.sound('countdown_beep');
      await sleep(330);
      n.classList.add('out');
      await sleep(120);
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
    const sealedPvp = m.pvp && !local;
    this.showHud(false);
    s.classList.toggle('chain', !local);
    s.classList.toggle('practice-result', local);
    const calm = document.documentElement.classList.contains('bf-calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;

    const tips = PRACTICE_TIPS;
    const lead = o.wins[0] === o.wins[1] ? null : o.wins[0] > o.wins[1] ? 0 : 1;
    const roundScore = `Rounds ${o.wins[0]}–${o.wins[1]}.`;
    const stageLabels = ['Report queued', 'Report received', 'Cards scored', 'Result ready'];
    this.closePop();
    const row = (id: string, label: string, pub = false) =>
      `<tr data-row="${id}"><th>${label}</th><td data-c="${id}0" class="${pub ? 'pub' : 'cipher'}"></td><td data-c="${id}1" class="${pub ? 'pub' : 'cipher'}"></td></tr>`;
    s.innerHTML = `
      <div class="bf-settle-in">
        <h2 id="bf-settle-title">Scoring secret cards…</h2>
        <p class="bf-sub"><span id="bf-score-summary">${roundScore}</span>
          <a data-public-receipt target="_blank" rel="noopener noreferrer" hidden>Receipt ↗</a></p>
        <div class="bf-verdict" id="bf-verdict" role="status" hidden></div>
        ${m.pvp ? '<p id="league-shift" class="cup-shift" role="status" hidden></p>' : ''}
        <nav ${local ? '' : 'hidden'} class="bf-build-path" aria-label="Your final build"></nav>
        <div class="bf-settle-grid">
          <table class="bf-ledger" aria-label="Ledger">
            <thead><tr><th scope="col">POINTS</th><th scope="col">YOU</th><th scope="col">${m.pvp ? 'RIVAL' : 'BOT'}</th></tr></thead>
            <tbody>${row('fights', 'Rounds won', true)}${row('vuln', 'Weakness loss')}${row('mission', 'Missions')}${row('intrigue', categoryLabel('intrigue', m.offline))}${row('total', 'Total')}</tbody>
          </table>
          <div class="bf-recap" hidden></div>
          <div class="bf-steps" ${local ? '' : 'hidden'}><h3>SCORE CHECK</h3><ol id="bf-steps"></ol><p class="bf-tip" id="bf-tip"></p><p class="bf-slow" id="bf-slow" hidden>Waiting for results…</p></div>
        </div>
        <div class="bf-sbtns">
          <button class="btn alt" id="bf-skip" type="button" disabled ${local ? '' : 'hidden'}>SKIP</button>
          <button class="btn alt" id="bf-receipt" type="button" aria-controls="bf-chain" aria-expanded="false" ${local ? 'hidden' : ''}>TRANSACTIONS</button>
          ${m.pvp ? '<button class="btn alt" id="league-home" type="button">MENU</button>' : ''}
          <button class="btn" id="bf-again" type="button" hidden>${m.pvp ? 'REMATCH' : 'PLAY AGAIN'}</button>
          ${!m.pvp && local && o.changeSettings ? '<button class="btn alt" id="bf-settings" type="button" hidden>MENU</button>' : ''}
        </div>
        <p class="bf-verify" id="bf-verify" ${local ? 'hidden' : 'data-waiting'}>${m.offline ? 'Local score · Not verified · Not on chain' : local ? 'Simulated ledger - not on chain' : spin() + '<span>Waiting for Sepolia…</span>'}</p>
        <p class="bf-practice" id="bf-result-practice" hidden>${local ? (m.pvp ? PVP_LABEL : BOT_PRACTICE_LABEL).simulated : sealedPvp ? 'Signed rounds · Private score' : 'Bot match · Your browser reported the fights.'}</p>
        <div class="bf-chainbox" id="bf-chain" hidden></div>
      </div>`;
    if (local) this.build = new BuildRail(s.querySelector<HTMLElement>('.bf-build-path')!, this.model, 6, 'intrigue', key => this.host.sound(key), true);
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

    let skip = !local || calm;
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
    const spinner = verify.querySelector('.bf-spin');
    const updateVerification = () => {
      if (local || m.verified) return;
      const blocked = recordingBlocked(m);
      verify.toggleAttribute('data-waiting', !blocked);
      if (blocked) spinner?.remove();
      else if (spinner && !spinner.parentElement) verify.prepend(spinner);
      verify.querySelector('span:last-child')!.textContent = sealedPvp && m.duelIssue
        ? 'Retry Sepolia. Leaving stops unsent transactions.' : verificationStage(m, blocked);
    };
    if (sealedPvp) {
      const exit = q<HTMLButtonElement>('#league-home');
      const enableExit = () => {
        if (this.screen !== s || m.verified) { this.ticks.delete(enableExit); return; }
        if (!m.duelIssue && nowS()-t0 < 75) return;
        exit.classList.add('bf-leave-pending');
        exit.textContent = 'LEAVE DUEL';
        exit.title = 'Leaving stops any unsent transactions.';
        this.ticks.delete(enableExit);
      };
      this.ticks.add(enableExit);
      enableExit();
    }
    if (!local) {
      updateVerification();
      if (this.host.replay && m.match?.roundWinners.length === 6 && !m.verified) {
        this.recap = new RoundRecap(s, this.host.replay, m, !calm && !matchMedia('(orientation: portrait)').matches);
      }
    }
    const proof = q<HTMLAnchorElement>('[data-public-receipt]');
    const updateLink = () => {
      if (local || !m.chainMatch) return;
      const tx = m.ledger.txs?.find(t => t.operation === 'settle' && t.status === 'confirmed');
      // A bot's state read may carry an unconfirmed send hash. A cooperative duel
      // also verifies the peer's settlement receipt, which isn't in our tx list.
      const url = resultLink(m.chainMatch, tx?.hash ?? (m.pvp ? m.settlementHash : undefined));
      rememberResult(url);
      proof.href = url;
      proof.dataset.bfTip = 'Checks the on-chain result, not the fight simulation.';
      proof.hidden = false;
    };
    updateLink();
    againBtn.addEventListener('click', () => {
      this.host.sound('ui_click');
      this.offSettlement?.();
      if (!local) rememberResult();
      if (m.pvp) { againBtn.disabled = true; againBtn.textContent = 'WAITING…'; againBtn.classList.add('waiting'); }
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
        this.recap?.hide();
        this.paintChainBox(receipt);
        updateLink();
        receiptBtn.scrollIntoView({ block: 'start' });
      }
    });

    const showRows = async () => {
      const L = m.settleLines;
      const steps: [string, string, string][] = [];
      if (sealedPvp && m.personalScore) {
        const { vulnPts, missionPts, bonus, total } = m.personalScore;
        steps.push(['vuln0', signed(vulnPts), ''], ['mission0', signed(missionPts), ''],
          ['intrigue0', signed(bonus), ''], ['total0', String(total), '']);
        cell('total0').classList.add('tot');
        if (m.verified && m.chainMatch && m.ledger.enterCup) {
          offerDuelEntry(q('.bf-settle-in'), m.chainMatch, m.ledger.enterCup.bind(m.ledger));
        }
      } else if (L) {
        // Only local settlement has raw counts. Chain rows expose final awards,
        // which can include a cap, a multiplier or an ignored weakness hit.
        for (const p of [0, 1]) {
          const n = L.hitsOn[p];
          const detail = weakSpotNote(n,L.vuln[p],L.counted?.losses[p] ?? L.paidHitsOn?.[p]);
          steps.push([`vuln${p}`, signed(L.vuln[p]), local ? detail : '']);
        }
        for (const p of [0, 1]) {
          const n = L.missionKills?.[p];
          const detail = n === undefined ? '' : missionNote(n,L.mission[p],L.counted?.missions[p]);
          steps.push([`mission${p}`, signed(L.mission[p]), local ? detail : '']);
        }
        for (const p of [0, 1]) steps.push([`intrigue${p}`, signed(L.bonus[p]), '']);
      }
      for (const [id, val, sub] of steps) {
        const c = cell(id);
        c.classList.remove('cipher');
        c.innerHTML = `${val}${sub ? ` <small>${sub}</small>` : ''}`;
        c.classList.add('open');
        c.classList.toggle('bf-loss', val.startsWith('−'));
        c.classList.toggle('bf-gain', val.startsWith('+'));
        if (!skip) { this.host.sound('card_tick'); await sleep(240); }
      }
      if (L) {
        for (const i of [0, 1]) {
          const c = cell(`total${i}`);
          c.classList.remove('cipher');
          c.textContent = String(L.total[i]);
          c.classList.add('open', 'tot');
        }
        if (!skip) await sleep(300);
      }
    };

    const paintSummary = () => {
      const L = m.settleLines;
      let explanation = '';
      if (sealedPvp) {
        explanation = m.personalScore ? 'Rival score sealed.' : m.breakdownUnavailable ? 'Details unavailable.' : 'Opening your score…';
        if (m.breakdownUnavailable) for (const id of sealedIds) if (id.endsWith('0')) cell(id).textContent = '—';
      } else if (!L && !local) {
        explanation = m.breakdownUnavailable ? 'Score details unavailable. The result stands.' : 'Opening score details…';
        if (m.breakdownUnavailable) for (const id of sealedIds) cell(id).textContent = '—';
      } else if (L && !m.draw) {
        const tied = L.total[0] === L.total[1];
        explanation = lead === null
          ? (tied ? 'The final round breaks the points tie.' : 'Secret points break the tie.')
          : lead !== m.outcome ? 'Secret points overturn the round lead.'
          : tied ? 'Round wins break the points tie.' : 'The round lead holds after secret points.';
      }
      q<HTMLElement>('#bf-score-summary').textContent = [roundScore, explanation].filter(Boolean).join(' ');
    };

    const paintVerdict = () => {
      const result = m.draw ? 'draw' : m.outcome === 0 ? 'win' : 'lose';
      // Do not replay the animation unless settlement corrects the decrypted result.
      if (verdictEl.classList.contains(result)) return;
      verdictEl.hidden = false;
      verdictEl.className = `bf-verdict ${result}`;
      verdictEl.innerHTML = `<b>${m.draw ? 'DRAW' : result === 'win' ? 'YOU WIN' : 'YOU LOSE'}</b>`;
      q<HTMLElement>('#bf-settle-title').textContent = 'MATCH RESULT';
      if (result === 'win' && !calm) {
        const sparks = h('span', 'bf-victory');
        sparks.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 18; i++) {
          const bit = h('i');
          bit.style.setProperty('--angle', (i * 20) + 'deg');
          bit.style.setProperty('--len', (45 + i % 5 * 9) + 'px');
          sparks.append(bit);
        }
        verdictEl.append(sparks);
      }
    };

    const reveal = async () => {
      if (dataIn || m.outcome === null || (sealedPvp && !m.verified)) return;
      this.recap?.dispose(receiptBtn);
      this.recap = null;
      // Show the bot verdict without unlocking Play Again or exposing score details early.
      if (!local && !m.verified) { paintVerdict(); return; }
      dataIn = true;
      this.ticks.delete(upd);
      if (local) {
        skipBtn.disabled = false;
        this.paintStepsDone(stepsEl, stageLabels);
        await showRows();
        if (this.screen !== s) return;
      } else if (m.settleLines || m.personalScore) void showRows();
      const win = m.outcome;
      const draw = m.draw;
      const L = m.settleLines;
      if (!local) paintSummary();
      else {
        const totalTie = !!L && L.total[0] === L.total[1];
        const decider = draw ? 'The match ended in a draw.'
          : totalTie ? (lead === null ? 'The final round breaks the points tie.' : 'The player with more rounds wins the tie.')
          : lead === null ? 'Secret points break the tie.'
          : lead !== win ? 'Secret cards turned the match around.'
          : local && !m.pvp && L ? practiceHighlight(L,win) : 'Secret points didn’t change the winner.';
        q<HTMLElement>('#bf-score-summary').textContent = roundScore + ' ' + decider;
        // Only the simulated ledger discloses both complete rows here. Never infer an unavailable score.
        if (local && L) {
          const recap = q<HTMLElement>('.bf-recap');
          // Deductions extend left of the shared zero and earnings right. Even a
          // negative total has a real bar and no segment needs a negative width.
          const debit = L.vuln.map(n => Math.max(0, -n));
          const zero = Math.max(...debit);
          const scale = zero + Math.max(1, ...L.total.map((n, p) => n + debit[p]));
          const bars = ([0,1] as const).map(p => {
            const earned = L.total[p] - L.roundPts[p] + debit[p];
            const player = p === 0 ? 'YOU' : m.pvp ? 'RIVAL' : 'BOT';
            const loss = debit[p] ? `<em class="bf-loss">− ${debit[p]}</em>` : '';
            return `<div class="bf-recap-row"><span>${player}</span><b>${L.roundPts[p]} <em>+ ${earned}</em> ${loss}</b>
              <div aria-hidden="true" style="--zero:${zero / scale}">
                <i class="debit" style="--score:${debit[p] / scale}"></i>
                <i style="--score:${L.roundPts[p] / scale}"></i>
                <i class="earned" style="--score:${earned / scale}"></i>
              </div></div>`;
          }).join('');
          recap.innerHTML = `<h3>HOW YOU SCORED</h3>${bars}<div class="bf-key"><span>Rounds</span><span>Cards</span>${zero ? '<span class="debit">Lost</span>' : ''}</div>`;
          recap.hidden = false;
          q<HTMLElement>('.bf-steps').hidden = true;
        }
      }
      paintVerdict();
      if (m.offline) {
        proof.textContent = 'Example receipt #4 ↗';
        proof.href = '?scanner=4';
        proof.dataset.bfTip = 'Public example in Scanner. This practice match is local and has no receipt.';
        proof.hidden = false;
      }
      s.classList.add('done');
      againBtn.hidden = sealedPvp;
      if (sealedPvp) {
        const exit = q<HTMLButtonElement>('#league-home');
        exit.textContent = 'MENU';
        exit.title = '';
      }
      if (settingsBtn) settingsBtn.hidden = false;
      skipBtn.hidden = true;
      verify.hidden = false;
      if (!local) {
        verify.innerHTML = '<b>✓</b><span>Score verified on chain</span>';
        verify.removeAttribute('data-waiting');
        verify.classList.add('ok');
      }
      q<HTMLElement>('#bf-result-practice').hidden = local && !m.pvp;
      if (receipt.hidden && document.activeElement !== receiptBtn && document.activeElement !== proof) (sealedPvp ? q<HTMLElement>('#league-home') : againBtn).focus({ preventScroll: true });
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
      updateVerification();
      if (event.e.t === 'chain.tx' && !receipt.hidden) this.paintChainBox(receipt);
      if (event.e.t === 'chain.tx' || event.e.t === 'settled') updateLink();
      if (event.e.t === 'outcome.ready' || event.e.t === 'settled') void reveal();
      const lateTwist = event.e.t === 'card.ready' && event.e.round === 6 && m.personalScore;
      if (dataIn && (lateTwist || event.e.t === 'breakdown.ready' || event.e.t === 'breakdown.private' || event.e.t === 'breakdown.unavailable')) {
        paintSummary();
        if (event.e.t !== 'breakdown.unavailable') void showRows();
      }
    });
    this.offSettlement = () => {
      this.recap?.dispose();
      this.recap = null;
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
      <p>${m.pvp ? 'Both players signed the rounds. The contract scored encrypted picks.' : 'Your secret picks stay encrypted during play. The browser reports the fights. The contract checks the score.'}</p>
      ${cm && cm.contract.toLowerCase() === D5_ADDRESS?.toLowerCase() ? `<p>${a('?scanner=' + encodeURIComponent(cm.id), 'Match scanner ↗')}</p>` : ''}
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
function pvpWords(root: Node): void {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = root.nodeType === Node.TEXT_NODE ? root : w.nextNode(); n; n = w.nextNode()) {
    const t = n.nodeValue ?? '';
    if (!/bot|Bot|BOT|local ledger|LOCAL LEDGER|locally/.test(t)) continue;
    const r = t.replace(/\blocal ledger\b/g, 'simulated ledger').replace(/\bLOCAL LEDGER\b/g, 'SIMULATED LEDGER').replace(/\blocally\b/g, 'in the simulated ledger').replace(/\bthe bot's\b/g, "your opponent's").replace(/\bThe bot's\b/g, "Your opponent's").replace(/\bthe bot\b/g, 'your opponent').replace(/\bThe bot\b/g, 'Your opponent')
      .replace(/\bBOT\b/g, 'OPPONENT').replace(/\bBot\b/g, 'Opponent').replace(/\bbot\b/g, 'opponent');
    if (r !== t) n.nodeValue = r;
  }
}
