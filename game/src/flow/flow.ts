// Flow: the controller Arena talks to. One match = one FlowModel (match + simulated chain) shown by one FlowView.
// Arena calls: newMatch() -> draft() -> [battles: battle()] -> ... -> settlement(). Nothing here awaits a chain result
// except the two places FLOW.md allows: DEALING before the first draft and the settlement verdict.
import { COMBAT_DRAFT_TIMEOUT_S } from '../match-config';
import { DRAFT, SCORING, type CardCategory } from '../sim/carddata';
import type { Stats } from '../sim/constants';
import type { BattleResult } from '../sim/match';
import type { Seat, SecretLedger } from '../sim/ledger';
import type { SecretKind } from '../sim/sim-chain-ledger';
import { FlowModel } from './model';
import { FlowView, type ViewHost } from './view';

const ONBOARD_UPGRADE = ['New layer — Combat Build: Upgrades are public and change how you fight from the next second.', 'Second Upgrade: fix your Curse or double down.'];
const ONBOARD: Partial<Record<CardCategory, string>> = {
  vulnerability: 'New layer — Secret Build: a hidden weakness. When the opponent kills you that way, they score points nobody can see.',
  mission: 'New layer — Mission: a secret goal that scores hidden points. The bot does not use your Mission when it fights.',
  curse: 'New layer — Curse: a public debuff. You choose what you can live without.',
  intrigue: 'Last secret — Intrigue: a hidden score twist that only counts at the end.',
};

/** PvP: the room's side of a draft. Secret picks never pass through here: only "locked". */
export interface RemoteDraft {
  /** Lock in (public slot for Upgrade and the Curse ban; nothing for a secret draft) and wait until both locked.
   *  Resolves with the opponent's public slot (undefined for a secret draft). */
  lock(round: number, cat: CardCategory, slot: number): Promise<number | null | undefined>;
  /** The opponent's public Curse ban, for the ledger roll. */
  curseBan(slot: number): void;
  /** The draft beat and countdown are done here. Curse round: the rolled Curse of each seat (local seats). */
  go(round: number, curse?: [string, string]): void;
  /** The draft opponent line (choosing / locked). */
  oppLocked(): boolean;
}

export class Flow {
  readonly view: FlowView;
  model: FlowModel;
  private next: FlowModel | null = null;
  private search: string;
  private upgradeN = 0;
  private used = false;
  /** PvP: the room's side of the drafts (null in bot mode). */
  remote: RemoteDraft | null = null;

  constructor(host: ViewHost, search: string) {
    this.search = search;
    this.view = new FlowView(host);
    // The setup goes out at page load, before Play (FLOW.md 3.0).
    this.model = new FlowModel(search);
    this.view.attach(this.model);
  }

  get seed(): number { return this.model.seed; }

  /** A PvP match: a FlowModel over the PvP ledger (local seats, you = 0) and the room as the opponent's side. */
  newPvpMatch(seed: number, ledger: SecretLedger, remote: RemoteDraft): void {
    this.model.dispose();
    this.next?.dispose();
    this.next = null;
    this.model = new FlowModel(this.search, seed, { ledger });
    this.used = true;
    this.upgradeN = 0;
    this.remote = remote;
    this.view.attach(this.model);
    this.view.showHud(true);
  }

  /** A new match: the first one uses the model created at page load, later ones the model prewarmed on the result screen. */
  newMatch(): void {
    if (this.remote) { this.remote = null; this.used = true; this.model.dispose(); this.model = new FlowModel(this.search); this.next = null; }
    else if (this.used) {
      this.model.dispose();
      this.model = this.next ?? new FlowModel(this.search);
      this.next = null;
    }
    this.used = true;
    this.upgradeN = 0;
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
  async draft(worldName: string): Promise<void> {
    const model = this.model;
    let m = model.match;
    const round = m?.round ?? 1;
    const category: CardCategory = m?.category ?? 'vulnerability';
    if (!m) {
      // DEALING: the setup is not done yet (only possible for draft 1).
      await this.view.dealing(category, round, model.matchReady, worldName);
      m = model.match;
      if (!m) throw new Error('match setup failed');
    }
    const ids = m.shown();
    const secret = category === 'vulnerability' || category === 'mission' || category === 'intrigue';
    const onboard: string[] = [];
    if (model.onboarding) {
      if (category === 'upgrade') onboard.push(ONBOARD_UPGRADE[this.upgradeN] ?? '');
      else if (ONBOARD[category]) onboard.push(ONBOARD[category] as string);
    }
    if (category === 'upgrade') this.upgradeN++;
    const secs = model.onboarding && round === 1 ? 25 : secret ? 15 : COMBAT_DRAFT_TIMEOUT_S;
    const choice = await this.view.choose({ cat: category, round, ids, secs, worldName, onboard: onboard.filter(Boolean) });
    let picks: [number | null | undefined, number | null | undefined] = [choice.slot, undefined];
    const remote = this.remote;
    if (remote) {
      this.view.setOpp(remote.oppLocked() ? 'Opponent: locked ✓' : 'Opponent: choosing<span class="bf-dots"></span>');
      this.view.waitLine(remote.oppLocked() ? 'Locked in.' : 'Locked in. Waiting for your opponent to lock in…');
      const opp = await remote.lock(round, category, choice.slot);
      this.view.waitLine(null);
      this.view.setOpp('Opponent: locked ✓');
      if (category === 'upgrade') picks = [choice.slot, opp ?? null];
      if (category === 'curse') remote.curseBan(opp as number);
    }
    if (secret) model.lockSecret(category as SecretKind);
    const evStart = m.events.length;
    const reveal = await m.draft(picks);
    const evs = m.events.slice(evStart);
    // Resolve beat (FLOW.md 3.1-3.6). Secret results are not known here: they arrive later as chain events.
    if (category === 'vulnerability') await this.view.beatBan({ slot: choice.slot, secret: true, ids });
    else if (category === 'curse') await this.view.beatBan({ slot: choice.slot, secret: false, curse: reveal?.curse, ids });
    else if (category === 'upgrade') {
      const burned = evs.some((e) => e.t === 'burn');
      const bot = evs.find((e) => e.t === 'upgrade' && e.seat === 1);
      await this.view.beatUpgrade({ slot: choice.slot, ids, botCard: bot && bot.t === 'upgrade' ? bot.card : burned ? ids[choice.slot] : null, burned });
    } else await this.view.beatSecretPick({ slot: choice.slot, cat: category });
    model.combatChanged();
    await this.view.countdown();
    if (remote) {
      remote.go(round, reveal?.curse);
      this.view.waitLine('Waiting for your opponent…');
    }
  }

  /** One finished battle of the live Arena fight. Returns the round winner or null while the round goes on. */
  async battle(b: BattleResult): Promise<Seat | null> {
    return this.model.recordBattle(b, this.model.match?.round ?? 1);
  }

  /** After round 6: the settlement screen. The ledger call is not awaited by the UI. */
  settlement(again: () => void): void {
    const m = this.model.match;
    if (!m) return;
    const wins: [number, number] = [m.wins[0], m.wins[1]];
    this.model.markOnboarded();
    this.next = new FlowModel(this.search); // prewarm the next match setup while the ledger is counted
    void m.settle().catch((err) => console.error('settle failed', err));
    this.view.settlement({ wins, again });
  }

  closeScreens(): void { this.view.closeScreen(); }
  get rounds(): number { return SCORING.rounds; }
  get draftTable(): typeof DRAFT { return DRAFT; }
}
