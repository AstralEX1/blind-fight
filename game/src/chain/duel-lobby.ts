import { leagueUrl, serverUrl } from '../net/client';
import type { NetSession } from '../net/session';
import type { SeatInfo } from '../net/protocol';
import { ChainLedger, newChainClient } from './chain-ledger';
import { chainConfig, type ChainConfig } from './config';
import { SealedDuel } from './sealed-duel';

export function duelConfig(): ChainConfig | null {
  const cfg = chainConfig(location.search);
  // Neither the invite URL nor the relay may choose an RPC, deployment, or signing domain.
  if (import.meta.env.VITE_SEALED_DUELS !== '1' || !cfg?.sponsorUrl || /^0x0{40}$/i.test(cfg.address)
      || serverUrl() !== leagueUrl() || new URLSearchParams(location.search).has('autoplay')) return null;
  return cfg;
}

interface LobbyIO {
  waiting(text: string): void;
  fail(reason: string): void;
}

// One explicit confirmation per player per room. No SDK client exists before that click.
export class DuelLobby {
  private closed = false;
  private preparing = false;
  private paired = false;
  private ledger?: ChainLedger;
  private off?: () => void;
  private deadline?: number;
  private handedOff = false;
  private coordinator?: SealedDuel;

  constructor(
    readonly cfg: ChainConfig, readonly seat: 0 | 1, private session: NetSession, private io: LobbyIO,
  ) {}

  get duel() { return this.coordinator; }

  async confirm() {
    if (this.closed || this.preparing || this.coordinator || !this.paired) return;
    this.preparing = true;
    this.io.waiting('Checking Sepolia…');
    this.deadline = window.setTimeout(() => this.fail('Invite expired. Start a new duel.'), 240_000);
    try {
      const client = await newChainClient(this.cfg, true);
      if (this.closed) return;
      const duel = new SealedDuel(client, this.seat, this.cfg.address, {
        send: msg => { if (!this.closed) this.session.sendSealed(msg); },
        fail: reason => this.fail(reason),
      });
      this.coordinator = duel;
      const ledger = new ChainLedger(this.cfg, { client: async () => client, duel });
      this.ledger = ledger;
      this.off = ledger.on(e => {
        if (this.closed || this.handedOff) return;
        if (e.t === 'chain.fail') this.fail(e.error);
        if (e.t === 'match.setupSent' || e.t === 'match.created') this.io.waiting('Sealing cards…');
      });
      await ledger.prepareDuel();
      if (this.closed) return;
      this.io.waiting('Waiting for your rival…');
      const nonce = this.session.duelChallenge;
      const proof = nonce ? await ledger.proveDuelSeat(nonce) : undefined;
      if (!this.closed && nonce === this.session.duelChallenge) this.session.ready(client.address, proof);
    } catch {
      this.fail('Could not open this Sepolia session.');
    }
  }

  pairedSeats(seats: [SeatInfo, SeatInfo]) {
    if (this.closed) return;
    this.paired = true;
    const button = document.querySelector<HTMLButtonElement>('#btn-lobby-ready')!;
    document.querySelector('#lobby-title')!.textContent = 'SEALED DUEL';
    const stakes = this.session.duelChallenge ? 'Win +10 · Loss −6' : 'No cups';
    document.querySelector('#lobby-sub')!.textContent = `Public address & signed rounds · Sponsored test ETH · ${stakes}`;
    document.querySelectorAll('#screen-lobby .lg-seat, #arena-confirmed').forEach(node => node.remove());
    button.textContent = 'SEAL ON SEPOLIA';
    button.disabled = this.preparing;
    if (seats[this.seat].ready && !this.coordinator) return this.fail('Confirm this duel again.');
    if (!seats[0].ready || !seats[1].ready) return;
    const [a, b] = seats;
    if (!a.addr || !b.addr || !this.coordinator) return this.fail('Both players must confirm.');
    this.io.waiting('Dealing on Sepolia…');
    this.coordinator.pair([a.addr, b.addr]);
  }

  take(seed: number): ChainLedger | undefined {
    if (this.closed || this.handedOff || !this.coordinator?.accepts(seed) || !this.ledger) return;
    this.handedOff = true;
    window.clearTimeout(this.deadline);
    this.off?.();
    return this.ledger;
  }

  private fail(reason: string) {
    if (this.closed) return;
    this.dispose();
    this.io.fail(reason);
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.deadline);
    this.off?.();
    this.coordinator?.dispose();
    this.ledger?.dispose();
  }
}
