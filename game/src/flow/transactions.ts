import { ETHERSCAN } from '../chain/config';
import type { TxOperation, TxProgress } from '../chain/sdk/events';
import './transactions.css';

const TX_NAME: Record<TxOperation, string> = {
  createBotMatch: 'Match', createPvP: 'Match', joinPvP: 'Join', abort: 'Abort', publishPublicDeals: 'Shuffle',
  draft: 'Pick', lockPick: 'Pick', forceLock: 'Auto-pick', report: 'Fight', prepareScore: 'Scoring',
  finalize: 'Final score', settle: 'Result', discloseBreakdown: 'Details',
};
export const TX_STATE = { submitted: 'Submitted', unknown: 'Receipt unknown', confirmed: 'Confirmed', failed: 'Failed' };
export const txName = (tx: TxProgress) => `${TX_NAME[tx.operation]}${tx.round ? ` R${tx.round}` : ''}`;

const mark = { submitted: '', confirmed: '✓', unknown: '?', failed: '!' };
export const shortHash = (hash: string) => hash.slice(0, 6) + '…' + hash.slice(-4);

/** One quiet line while playing, a non-modal list of public receipts on demand.
 * The ledger validates and deduplicates hashes. No transaction is started here. */
export class TransactionChip {
  private toggle = document.createElement('button');
  private list = document.createElement('section');
  private rows = new Map<string, HTMLAnchorElement>();
  private outside = (e: Event) => {
    if (!this.host.contains(e.target as Node)) this.close();
  };
  private escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
    this.toggle.focus({ preventScroll: true });
  };

  constructor(private host: HTMLElement) {
    this.toggle.type = 'button';
    this.toggle.className = 'tx-toggle';
    this.toggle.innerHTML = '<i aria-hidden="true"></i><b class="tx-total"></b><span class="tx-label"></span><span class="tx-state"></span><s aria-hidden="true"></s>';
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.setAttribute('aria-controls', 'bf-tx-history');
    this.list.className = 'tx-list';
    this.list.id = 'bf-tx-history';
    this.list.hidden = true;
    this.list.setAttribute('aria-label', 'Sepolia transactions');
    this.list.innerHTML = '<header>Sepolia <span>Etherscan ↗</span></header>';
    this.toggle.onclick = () => {
      if (!this.list.hidden) { this.close(); return; }
      this.list.hidden = false;
      this.list.scrollTop = 0;
      this.toggle.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', this.outside, true);
      document.addEventListener('focusin', this.outside, true);
      document.addEventListener('keydown', this.escape, true);
    };
    // A keyboard click on the toggle or explorer must not lock in a draft pick.
    host.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
  }

  get active(): boolean { return this.toggle.parentElement === this.host; }

  private close(): void {
    this.list.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', this.outside, true);
    document.removeEventListener('focusin', this.outside, true);
    document.removeEventListener('keydown', this.escape, true);
  }

  reset(): void {
    this.close();
    for (const row of this.rows.values()) row.remove();
    this.rows.clear();
    this.host.replaceChildren();
    delete this.host.dataset.k;
    this.host.className = 'bf-chip';
    this.host.removeAttribute('data-waiting');
    this.host.setAttribute('role', 'status');
  }

  paint(txs: readonly TxProgress[]): void {
    if (!this.active) {
      this.host.className = 'bf-chip tx-live';
      this.host.removeAttribute('role');
      this.host.replaceChildren(this.toggle, this.list);
    }
    const latest = txs[txs.length - 1];
    this.toggle.dataset.status = latest.status;
    this.toggle.querySelector('i')!.textContent = mark[latest.status];
    this.toggle.querySelector('.tx-total')!.textContent = 'TX ' + txs.length;
    this.toggle.querySelector('.tx-label')!.textContent = txName(latest);
    this.toggle.querySelector('.tx-state')!.textContent =
      latest.status === 'confirmed' ? shortHash(latest.hash) : latest.status === 'unknown' ? 'Checking' : TX_STATE[latest.status];
    this.toggle.setAttribute('aria-label', 'Sepolia transactions, ' + txs.length + '. ' + txName(latest) + ', ' + TX_STATE[latest.status]);
    this.host.toggleAttribute('data-waiting', latest.status === 'submitted');
    for (const tx of txs) {
      let row = this.rows.get(tx.hash);
      if (!row) {
        row = document.createElement('a');
        row.href = ETHERSCAN + '/tx/' + tx.hash;
        row.target = '_blank';
        row.rel = 'noopener noreferrer';
        row.innerHTML = '<i aria-hidden="true"></i><b></b><span></span><code></code>';
        row.querySelector('b')!.textContent = txName(tx);
        row.querySelector('code')!.textContent = shortHash(tx.hash);
        this.list.querySelector('header')!.after(row);
        this.rows.set(tx.hash, row);
      }
      if (row.dataset.status === tx.status) continue;
      row.dataset.status = tx.status;
      row.querySelector('i')!.textContent = mark[tx.status];
      row.querySelector('span')!.textContent = TX_STATE[tx.status];
      row.title = txName(tx) + ' · ' + TX_STATE[tx.status] + (tx.block ? ' · Block ' + tx.block : '') + ' · Open on Etherscan';
    }
  }
}
