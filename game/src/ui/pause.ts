import { BuildRail } from '../flow/deck';
import type { Flow } from '../flow/flow';
import './pause.css';

/** Local practice only. The network, draft deadlines and ledger are never suspended here. */
export class PracticePause {
  private button = document.querySelector<HTMLButtonElement>('#pause-fight')!;
  private dialog = document.querySelector<HTMLDialogElement>('#practice-pause')!;
  private resume = document.querySelector<HTMLButtonElement>('#resume-fight')!;
  private rail: BuildRail | null = null;
  private unsubscribe?: () => void;
  private events = new AbortController();
  private settings = Array.from(this.dialog.querySelectorAll<HTMLButtonElement>('[data-setting]'));
  private allowed = false;

  constructor(private flow: Flow, private clearInput: () => void, private sound: (key: string) => void) {
    const { signal } = this.events;
    this.button.addEventListener('click', () => this.open(), { signal });
    this.resume.addEventListener('click', () => this.close(), { signal });
    this.dialog.addEventListener('cancel', e => {
      e.preventDefault();
      if (this.dialog.querySelector('.bf-history')) this.rail?.close();
      else this.close();
    }, { signal });
    for (const toggle of this.settings) {
      toggle.addEventListener('click', () => {
        this.setting(toggle).click();
        this.syncSettings();
      }, { signal });
    }
    const reduced = matchMedia('(prefers-reduced-motion:reduce)');
    reduced.addEventListener('change', () => this.syncSettings(), { signal });
    window.addEventListener('keydown', e => {
      if (document.querySelector('#guide[open], #loot-panel[open]')) return;
      if (!this.allowed || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      if (e.key !== 'Escape' && e.code !== 'KeyP') return;
      if (e.key === 'Escape' && document.querySelector('.bf-hud .bf-pop')) return;
      if (e.key === 'Escape' && this.dialog.querySelector('.bf-history')) {
        // Leave the dialog open while the rail closes its own inspector.
        e.preventDefault();
        return;
      }
      e.preventDefault();
      if (!e.repeat) this.dialog.open ? this.close() : this.open();
    }, { capture:true, signal });
    window.addEventListener('blur', () => this.open(true), {signal});
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.open(true); }, {signal});
  }

  private setting(button: HTMLButtonElement): HTMLButtonElement {
    return document.getElementById(button.dataset.setting!) as HTMLButtonElement;
  }

  private syncSettings(): void {
    this.settings.forEach(b => {
      const target = this.setting(b);
      b.textContent = target.textContent;
      b.disabled = target.disabled;
      b.setAttribute('aria-pressed', target.getAttribute('aria-pressed')!);
    });
  }

  /** Called before advancing the solo fight or its clock. */
  update(available: boolean): boolean {
    if (available !== this.allowed) {
      this.allowed = available;
      this.button.hidden = !available;
      if (!available && this.dialog.open) this.close();
    }
    return this.dialog.open;
  }

  private open(quiet = false): void {
    if (!this.allowed || this.dialog.open) return;
    this.clearInput();
    this.syncSettings();
    const round = this.flow.round;
    this.dialog.querySelector('#pause-round')!.textContent = `PRACTICE · ROUND ${round} / 6`;
    this.rail = new BuildRail(this.dialog.querySelector('nav')!, this.flow.model, round, 'fight', this.sound);
    this.unsubscribe = this.flow.model.on(e => {
      if (e.t === 'slot' || e.t === 'combat') this.rail?.refresh();
    });
    this.dialog.showModal();
    if (!quiet) this.sound('ui_click');
  }

  private close(): void {
    this.dialog.close();
    this.button.blur();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.rail?.dispose();
    this.rail = null;
    this.dialog.querySelector('nav')!.replaceChildren();
    this.sound('ui_click');
  }

  dispose(): void {
    if (this.dialog.open) this.close();
    this.events.abort();
    this.button.hidden = true;
  }
}
