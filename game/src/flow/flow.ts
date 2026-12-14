// Flow: the controller Arena talks to. One match = one FlowModel (match + simulated chain) shown by one FlowView.
// Arena calls: newMatch() -> draft() -> [battles: battle()] -> ... -> settlement(). Nothing here awaits a chain result
// except the two places FLOW.md allows: DEALING before the first draft and the settlement verdict.
import { COMBAT_DRAFT_TIMEOUT_S } from '../match-config';
import { DRAFT, SCORING, type CardCategory } from '../sim/carddata';
import type { Stats } from '../sim/constants';
import { PRIVATE_BUILD, pickRound, type BattleResult } from '../sim/match';
import type { Seat, SecretLedger } from '../sim/ledger';
import type { SecretKind } from '../sim/sim-chain-ledger';
import { rememberResult } from '../chain/receipt-link';
import { FlowModel } from './model';
import { FlowView, type ViewHost } from './view';

/** PvP: the room's side of a draft. Secret picks never pass through here: only "locked". */
export interface RemoteDraft {
  /** Lock in (public slot for Upgrade and the Curse; nothing for a secret draft) and wait until both locked.
   *  Resolves with the opponent's public slot (undefined for a secret draft). */
  lock(round: number, cat: CardCategory, slot: number): Promise<number | null | undefined>;
  go(round: number): void;
  /** The draft opponent line (choosing / locked). */
  oppLocked(): boolean;
}

export class Flow {
  readonly view: FlowView;
  model: FlowModel;

  private search: string;
  private used = false;
  /** PvP: the room's side of the drafts (null in bot mode). */
  remote: RemoteDraft | null = null;

  constructor(host: ViewHost, search: string) {
    this.search = search;
    this.view = new FlowView(host);
    // The title has no authority to start a match. It may ask the sponsor for test gas (chain/prefund.ts).
    this.model = new FlowModel(search);
    this.view.attach(this.model);
  }

  get seed(): number { return this.model.seed; }

  /** A PvP match: a FlowModel over the PvP ledger (local seats, you = 0) and the room as the opponent's side. */
  newPvpMatch(seed: number, ledger: SecretLedger, remote: RemoteDraft): void {
    this.model.dispose();

    this.model = new FlowModel(this.search, seed, { ledger });
    this.used = true;
    this.remote = remote;
    this.view.attach(this.model);
    this.view.showHud(true);
  }

  /** Restore the original title after leaving PvP without activating a chain account. */
  leavePvp(): void {
    if (!this.model.pvp) return;
    if (this.model.ledger.kind === 'chain') rememberResult();
    this.remote = null;
    this.model.dispose();
    this.model = new FlowModel(this.search);
    this.used = false;
    this.view.attach(this.model);
  }

  /** Called only by Play and Rematch. */
  newMatch(): void {
    if (this.used) {
      this.remote = null;
      this.model.dispose();
      this.model = new FlowModel(this.search);
    }
    this.model.activate();
    this.used = true;
    this.view.attach(this.model);
    this.view.showHud(true);
  }

  statsOf(seat: Seat): Stats { return (this.model.match as NonNullable<FlowModel['match']>).statsOf(seat); }
  get round(): number { return this.model.match?.round ?? 1; }
  get nextBattleNumber(): number { return this.model.match?.nextBattleNumber ?? 1; }
  get wins(): [number, number] { return this.model.match ? [...this.model.match.wins] as [number, number] : [0, 0]; }
  get phase(): string { return this.model.match?.phase ?? 'draft'; }

  setHold(h: boolean): void { this.view.setHold(h); }

  /** The draft of the current round, from header to the end of the countdown. */
  async draft(worldName: string, worldLine?: string): Promise<void> {
    const model = this.model;
    if (model.ledger.kind === 'simulated' && (model.match === null || model.match.round === 1)) await this.view.shuffle();
    let m = model.match;
    const round = m?.round ?? 1;
    if (!m) {
      // DEALING: the setup is not done yet (only possible for draft 1).
      await this.view.dealing('mission', round, model.matchReady, worldName);
      if (model !== this.model) return;
      m = model.match;
      if (!m) throw new Error('match setup failed');
    }
    const category = m.category;
    const remote = this.remote;
    const secret = category !== 'upgrade' && category !== 'curse';
    // Only present this intermission's choices. The contract still accepts
    // each private slot at its original deadline. Never send a planned ID.
    if (secret) for (const [key, cat] of PRIVATE_BUILD) {
      if (pickRound(key, model.offline) !== round || model.planned.has(key)) continue;
      const hand = m.privateHand(key, cat);
      const pick = await this.view.choose({ cat, round, key, ids:hand, secs:30, worldName });
      if (model !== this.model) return;
      model.planned.set(key, hand[pick.slot]);
      await this.view.beatSecretPick({ slot:pick.slot, cat });
      if (model !== this.model) return;
    }
    // FAST-START: the match opened on the secret deal. A public hand may still be on its way from the relayer.
    const pending = secret ? null : model.ledger.publicPending?.() ?? null;
    if (pending) {
      await this.view.dealing(category, round, pending, worldName);
      if (model !== this.model) return;
    }
    if (!secret) m.syncShown();
    const ids = m.shown();
    const choice = secret ? { slot: ids.indexOf(model.planned.get(m.secretSlot)!) }
      : await this.view.choose({ cat:category, round, ids, secs:COMBAT_DRAFT_TIMEOUT_S, worldName });
    if (model !== this.model) return;
    if (choice.slot < 0) throw new Error('Missing card in the private build');
    const evStart = m.events.length;
    if (secret && round !== 3) model.lockSecret(category as SecretKind, m.secretSlot, ids[choice.slot]);
    // D5 has an absolute lock deadline. Queue this player's encrypted choice immediately,
    // while the room waits for the other seat. The room only learns that a pick was made.
    const early = !!remote && secret && model.ledger.kind === 'chain';
    let reveal: Awaited<ReturnType<typeof m.draft>>;
    if (remote) {
      this.view.setOpp(remote.oppLocked() ? 'Rival locked ✓' : 'Rival choosing<span class="bf-dots"></span>');
      this.view.waitLine(remote.oppLocked() ? 'Locked in.' : 'Waiting for your rival…');
      const [opp, submitted] = await Promise.all([
        remote.lock(round, category, choice.slot),
        early ? m.draft([choice.slot, undefined]) : undefined,
      ]);
      if (model !== this.model) return;
      this.view.waitLine(null);
      this.view.setOpp('Rival locked ✓');
      reveal = early ? submitted ?? null : await m.draft([choice.slot, secret ? undefined : opp ?? null]);
    } else reveal = await m.draft([choice.slot, undefined]);
    if (model !== this.model) return;
    const evs = m.events.slice(evStart);
    if (category === 'upgrade' || category === 'curse') {
      const bot = evs.find((e) => e.t === 'upgrade' && e.seat === 1);
      const botCard = category === 'curse' ? reveal?.curse?.[0] : bot?.t === 'upgrade' ? bot.card : null;
      await this.view.beatUpgrade({ slot: choice.slot, ids, botCard: botCard ?? null, debuff: category === 'curse' });
    }
    if (model !== this.model) return;
    model.combatChanged();
    if (m.phase === 'draft') return this.draft(worldName, worldLine);
    const status = document.getElementById('fight-status');
    if (status) status.textContent = `Round ${round}. 3, 2, 1.`;
    await this.view.countdown(worldName, worldLine);
    if (model !== this.model) return;
    if (remote) {
      remote.go(round);
      this.view.waitLine('Waiting for your rival…');
    }
  }

  /** One finished battle of the live Arena fight. Returns the round winner or null while the round goes on. */
  async battle(b: BattleResult): Promise<Seat | null> {
    return this.model.recordBattle(b, this.model.match?.round ?? 1);
  }

  /** After round 6: the settlement screen. The ledger call is not awaited by the UI. */
  settlement(again: () => void, changeSettings?: () => void): void {
    const m = this.model.match;
    if (!m) return;
    const wins: [number, number] = [m.wins[0], m.wins[1]];
    this.model.markOnboarded();

    void m.settle().catch((err) => console.error('settle failed', err));
    this.view.settlement({ wins, again, changeSettings });
  }

  closeScreens(): void { this.view.closeScreen(); }
  get rounds(): number { return SCORING.rounds; }
  get draftTable(): typeof DRAFT { return DRAFT; }
}
