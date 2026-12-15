import type { FlowModel } from './model';
import type { ChainEvent } from '../sim/sim-chain-ledger';

export type PlayHighlight = (round: number | null) => boolean;

export function warmupTx(model: FlowModel) {
  const tx = model.ledger.txs?.at(-1);
  if (tx?.operation === 'createBotMatch' && tx.status === 'failed' && !model.setup.sent) return undefined;
  return tx && ['createBotMatch', 'createPvP', 'joinPvP', 'publishPublicDeals'].includes(tx.operation) ? tx : undefined;
}

export function fundingSeconds(model: FlowModel, now = performance.now() / 1000): number | null {
  if (model.setup.sent || model.setup.created || warmupTx(model)) return null;
  const log = model.ledger.log;
  for (let i = log.length - 1; i >= 0; i--) {
    const { e, at } = log[i];
    if (e.t === 'chain.ok' || (e.t === 'chain.startup' && e.stage === 'funded')) return null;
    if (e.t === 'chain.startup' && e.stage === 'funding') return Math.max(0, Math.floor(now - at));
  }
  return null;
}

/** Initial funding and encryption race. Show the current dependency, never a made-up ETA. */
export function warmupStage(model: FlowModel, elapsed = fundingSeconds(model)): string {
  const tx = warmupTx(model);
  if (tx?.status === 'failed') return 'Transaction failed';
  if (tx?.status === 'unknown') return 'Rechecking receipt';
  if (tx?.status === 'submitted') return tx.operation === 'publishPublicDeals' ? 'Confirming shuffle' : 'Confirming on Sepolia';
  if (model.setup.created) return 'Shuffling your deck';
  if (tx?.status === 'confirmed') return 'Opening your match';
  if (model.setup.sent) return 'Confirming on Sepolia';
  const saw = (stage: Extract<ChainEvent, { t: 'chain.startup' }>['stage']) =>
    model.ledger.log.some(({ e }) => e.t === 'chain.startup' && e.stage === stage);
  if (elapsed !== null) return elapsed >= 45 ? 'Still waiting for test gas' : 'Waiting for test gas…';
  if (saw('encrypted')) return 'Sending to Sepolia';
  if (saw('encrypting')) return 'Encrypting your deal';
  return 'Connecting to Sepolia';
}

export function recordingBlocked(model: FlowModel): boolean {
  if (model.pvp || model.verified || model.outcome === null) return false;
  return !!model.chainFail || model.ledger.txs?.filter(tx => tx.operation === 'settle').at(-1)?.status === 'failed';
}

export function verificationStage(model: FlowModel, blocked = recordingBlocked(model)): string {
  if (blocked) return 'Result not recorded yet · Retry to record';
  if (model.ledger.txs?.at(-1)?.status === 'unknown') return 'Rechecking the last transaction on Sepolia';
  if (model.outcome !== null) return model.pvp ? 'Score decrypted · Confirming on Sepolia' : 'Recording on chain…';
  if (model.ledger.log.some(({ e }) => e.t === 'final.mined')) return 'Opening the encrypted result';
  const reports = new Set<number>();
  for (const { e } of model.ledger.log) if (e.t === 'report.mined') reports.add(e.round);
  if (reports.size === 6) return 'Scoring secret cards';
  return 'Rounds confirmed on Sepolia · ' + reports.size + ' / 6';
}

/** Only the six public round winners are used here. Secret points can overturn that lead. */
export class RoundRecap {
  private readonly el = document.createElement('div');
  private readonly toggle = document.createElement('button');
  private current = 0;
  private bar: HTMLElement | null = null;

  constructor(private screen: HTMLElement, private play: PlayHighlight, model: FlowModel, auto: boolean) {
    const match = model.match!;
    const [you, other] = match.wins;
    const rival = model.pvp ? 'RIVAL' : 'BOT';
    this.el.className = 'bf-round-recap';
    this.el.innerHTML = `
      <div class="bf-replay-head">
        <div class="bf-replay-round"><span>HIGHLIGHTS</span><b></b></div>
        <div class="bf-round-count"><span>YOU</span><b>${you}–${other}</b><span>${rival}</span><small>Rounds won · Scoring secret cards…</small></div>
      </div>
      <nav aria-label="Watch round highlights">${match.roundWinners.map((seat, i) => {
        const name = seat === 0 ? 'YOU' : rival;
        return `<button type="button" data-replay-round="${i + 1}" aria-label="Replay round ${i + 1}, won by ${name}" aria-pressed="false" class="${seat ? 'rival' : 'own'}">
          <span>R${i + 1}</span><b>${name}</b><i></i></button>`;
      }).join('')}</nav>`;
    this.toggle.type = 'button';
    this.toggle.className = 'btn alt';
    this.toggle.dataset.toggleReplay = '';
    this.toggle.textContent = 'HIGHLIGHTS';
    this.toggle.onclick = () => this.current ? this.hide() : this.select(1);
    screen.querySelector('.bf-sbtns')!.prepend(this.toggle);
    screen.append(this.el);
    this.el.querySelectorAll<HTMLButtonElement>('button').forEach((button, i) => {
      button.onclick = () => this.select(i + 1);
    });
    if (auto) this.select(1);
  }

  private select(round: number): void {
    if (!this.play(round)) { this.hide(); return; }
    // Keep the transactions button and the scrollable panel in sync when jumping back to the reel.
    this.screen.querySelector<HTMLElement>('#bf-chain')!.hidden = true;
    this.screen.querySelector('#bf-receipt')!.setAttribute('aria-expanded', 'false');
    this.current = round;
    this.screen.classList.add('is-replaying');
    this.screen.scrollTop = 0;
    this.toggle.textContent = 'SCORECARD';
    this.el.querySelector('.bf-replay-round b')!.textContent = 'ROUND ' + round;
    this.el.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === round)));
    this.bar = this.el.querySelector('[aria-pressed=true] i');
    this.progress(0, false);
  }

  progress(value: number, next: boolean): void {
    if (this.bar) this.bar.style.transform = 'scaleX(' + value + ')';
    if (next && this.current) this.select(this.current % 6 + 1);
  }

  hide(): void {
    this.play(null);
    this.screen.classList.remove('is-replaying');
    this.toggle.textContent = 'HIGHLIGHTS';
    this.current = 0;
    this.bar = null;
  }

  dispose(focusTarget?: HTMLElement): void {
    if (document.activeElement === this.toggle || this.el.contains(document.activeElement)) {
      focusTarget?.focus({ preventScroll: true });
    }
    this.hide();
    this.el.remove();
    this.toggle.remove();
  }
}
