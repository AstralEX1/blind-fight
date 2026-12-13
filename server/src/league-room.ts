import { League, noCups, type Awards, type Fixture } from './league';
import type { Room, Conn } from './room';

type Seat = 0 | 1;
export class LeagueRoom {
  private ids: [number | null, number | null] = [null, null];
  private fixture?: Fixture;
  private awards?: Awards;
  searching = false;
  constructor(private league: League, private room: Room) {
    room.onMatchStart = () => {
      this.searching = false;
      this.awards = undefined;
      this.fixture = undefined;
      try { this.fixture = league.open(this.ids, [room.seats[0]?.info.choice, room.seats[1]?.info.choice]); }
      catch { console.error('League unavailable at room start.'); }
      for (const seat of room.seats) {
        const profile = seat?.info.league;
        if (!profile) continue;
        if (this.fixture?.confirmed === undefined) delete profile.confirmed;
        else profile.confirmed = this.fixture.confirmed;
      }
    };
    room.onVerdict = verdict => {
      if (this.awards) return;
      const fixture = this.fixture;
      if (fixture) {
        // A committed result is idempotent by fixture id. Never infer a different winner on retry.
        for (let attempt = 0; attempt < 2; attempt++) {
          try { this.awards = league.finish(fixture, verdict); break; }
          catch { if (attempt === 1) console.error('League unavailable at room settlement.'); }
        }
        if (!this.awards) {
          try { league.release(fixture); }
          catch { console.error('League reservation recovery pending.'); }
        }
      }
      this.awards ??= [noCups('offline'), noCups('offline')];
      this.receipt(0);
      this.receipt(1);
    };
  }

  receipt(seat: Seat) {
    if (this.awards) this.room.send(seat, { t: 'cups', matchId: this.fixture?.id ?? '', award: this.awards[seat] });
  }
  /** Only public, solo queue entries are visible. Invite codes and private rooms stay private. */
  waitingPlayer(): number | null {
    if (!this.searching || this.room.state() !== 'waiting') return null;
    const [a,b] = this.room.seats;
    if (!!a === !!b) return null;
    return this.ids[a ? 0 : 1];
  }
  matches(id: number) {
    const rival = this.waitingPlayer();
    return rival !== null && !this.league.eligibility(this.league.start([rival, id]).pair);
  }
  add(conn: Conn, id: number | null, msg: { name?: string; look?: unknown; addr?: string }): Seat | null {
    const { seats } = this.room;
    if (this.room.state() !== 'waiting' || (seats[0] && seats[1])) return null;
    this.league.rollover();
    const profile = id ? this.league.profile(id) : null;
    const other = seats[0] ? 0 : 1;
    const opponent = seats[other]?.info.league;
    if (opponent) delete opponent.unranked;
    const unranked = opponent ? this.league.eligibility(this.league.start([this.ids[other], id]).pair) ?? undefined : undefined;
    const look = msg.look && typeof msg.look === 'object' ? { ...msg.look, solarCrown: !!profile?.equipped } : undefined;
    const seat = this.room.addSeat(conn, profile?.name ?? msg.name ?? 'Player', look, msg.addr,
      profile ? { cups: profile.cups, clan: profile.clan, unranked } : undefined);
    if (seat !== null) this.ids[seat] = id;
    return seat;
  }
}
