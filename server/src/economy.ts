// One League process owns this SQLite file. No addresses, deposits or token transfers.
import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { RULES } from '../../game/src/league/types';
import { cleanStake, DRAW_SIZE, quote, STARTING_POINTS, type ArenaBalance, type ArenaReceipt,
  type ArenaResult, type Stake } from '../../game/src/economy/types';
import type { Awards, Fixture, Verdict } from './league';

type Duel = { id: string; a: number; b: number; stake: Stake; status: ArenaResult | 'locked'; receipts: string | null };
type Participant = { id: number; rank: number };
type Pool = Pick<ArenaBalance, 'jackpot' | 'seasonPool' | 'fighterPool' | 'clanPool'>;

// Largest remainders. Stable rank / player ID breaks equal fractional shares.
function divide(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const amounts = weights.map(w => Math.floor(total * w / sum));
  const left = total - amounts.reduce((a, b) => a + b, 0);
  const order = weights.map((w, i) => ({ i, fraction: total * w % sum }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  for (const { i } of order.slice(0, left)) amounts[i]++;
  return amounts;
}

export class Economy {
  constructor(private db: DatabaseSync, private draw = () => randomInt(DRAW_SIZE)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS arena_wallet (
        player INTEGER PRIMARY KEY REFERENCES players(id),
        points INTEGER NOT NULL CHECK(points >= 0)) STRICT;
      CREATE TABLE IF NOT EXISTS arena_pool (
        id INTEGER PRIMARY KEY CHECK(id=1), jackpot INTEGER NOT NULL CHECK(jackpot>=0),
        fighterPool INTEGER NOT NULL CHECK(fighterPool>=0), clanPool INTEGER NOT NULL CHECK(clanPool>=0)) STRICT;
      INSERT OR IGNORE INTO arena_pool VALUES(1,0,0,0);
      CREATE TABLE IF NOT EXISTS arena_duels (
        id TEXT PRIMARY KEY, a INTEGER NOT NULL, b INTEGER NOT NULL, stake INTEGER NOT NULL,
        status TEXT NOT NULL, receipts TEXT) STRICT;
      CREATE INDEX IF NOT EXISTS arena_first ON arena_duels(a,status);
      CREATE INDEX IF NOT EXISTS arena_second ON arena_duels(b,status);
      CREATE INDEX IF NOT EXISTS arena_open ON arena_duels(status) WHERE status='locked';
      CREATE TABLE IF NOT EXISTS arena_contributors (
        season TEXT NOT NULL, player INTEGER NOT NULL, clan INTEGER NOT NULL,
        PRIMARY KEY(season,player,clan)) STRICT;
      CREATE TABLE IF NOT EXISTS arena_prizes (
        season TEXT NOT NULL, kind TEXT NOT NULL, rank INTEGER NOT NULL, player INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK(amount>0), PRIMARY KEY(season,kind,player)) STRICT;
      CREATE INDEX IF NOT EXISTS arena_history ON arena_prizes(player,season);
      CREATE TABLE IF NOT EXISTS arena_closed (season TEXT PRIMARY KEY) STRICT;
    `);
    // Room simulations cannot survive a process restart. A previous uncommitted finish has
    // rolled back, so restore any holds that still exist. Reopening twice is harmless.
    this.atomic(() => {
      for (const row of db.prepare("SELECT * FROM arena_duels WHERE status='locked'").all())
        this.closeDuel(row as Duel, 'recovered', null);
    });
  }

  private atomic<T>(fn: () => T): T {
    this.db.exec('SAVEPOINT arena');
    try {
      const answer = fn();
      this.db.exec('RELEASE arena');
      return answer;
    } catch (error) {
      this.db.exec('ROLLBACK TO arena; RELEASE arena');
      throw error;
    }
  }

  private pool(): Pool {
    return this.db.prepare('SELECT jackpot,fighterPool,clanPool,fighterPool+clanPool seasonPool FROM arena_pool WHERE id=1').get() as Pool;
  }
  private available(player: number) {
    // A credit grant is materialized only on the first balance change.
    return Number(this.db.prepare('SELECT points FROM arena_wallet WHERE player=?').get(player)?.points ?? STARTING_POINTS);
  }
  private credit(player: number, delta: number) {
    this.db.prepare('INSERT OR IGNORE INTO arena_wallet VALUES(?,?)').run(player, STARTING_POINTS);
    this.db.prepare('UPDATE arena_wallet SET points=points+? WHERE player=?').run(delta, player);
  }
  private reserved(player: number): number {
    return Number(this.db.prepare("SELECT sum(stake) total FROM arena_duels WHERE status='locked' AND (a=? OR b=?)")
      .get(player, player)?.total ?? 0);
  }
  view(id: number): ArenaBalance {
    const prizes = this.db.prepare(`SELECT season,kind,rank,amount FROM arena_prizes
      WHERE player=? ORDER BY season DESC,kind LIMIT 6`).all(id) as ArenaBalance['prizes'];
    const history = this.db.prepare(`SELECT id,a,receipts FROM arena_duels
      WHERE (a=? OR b=?) AND receipts IS NOT NULL AND stake>0 ORDER BY rowid DESC LIMIT 5`).all(id, id);
    const recent = history.map(r => ({ matchId: String(r.id),
      ...(JSON.parse(String(r.receipts)) as ArenaReceipt[])[r.a === id ? 0 : 1] }));
    return { available: this.available(id), reserved: this.reserved(id), ...this.pool(), prizes, recent };
  }

  /** Recover only a hold that survived two rolled-back attempts to record the same verdict. */
  release(fixture: Fixture): void {
    this.atomic(() => {
      const duel = this.db.prepare("SELECT * FROM arena_duels WHERE id=? AND status='locked'").get(fixture.id) as Duel | undefined;
      if (duel && duel.a === fixture.pair[0]?.id && duel.b === fixture.pair[1]?.id) this.closeDuel(duel, 'refund', null);
    });
  }

  /** Share only the matched stake with the two seats. */
  confirmed(fixture: Fixture): number | undefined {
    const row = this.db.prepare('SELECT stake FROM arena_duels WHERE id=?').get(fixture.id);
    return row && Number(row.stake);
  }

  /** Called once both seats pressed Ready. The default and every automatic rematch are free. */
  open(fixture: Fixture, choices: [unknown, unknown], eligible: boolean): void {
    const [a, b] = fixture.pair;
    const [first, second] = choices.map(cleanStake);
    if (!a || !b || (!first && !second)) return;
    this.atomic(() => {
      if (this.db.prepare('SELECT 1 FROM arena_duels WHERE id=?').get(fixture.id)) return;
      let status: Duel['status'] = 'locked';
      if (!eligible || a.id === b.id || (a.clanId !== null && a.clanId === b.clanId)) status = 'ineligible';
      else if (!first || first !== second) status = 'unmatched';
      else if ([a.id,b.id].some(id => this.reserved(id) || this.available(id) < first)) status = 'unavailable';
      const stake = status === 'locked' ? first : 0;
      if (stake) {
        this.credit(a.id, -stake);
        this.credit(b.id, -stake);
      }
      this.db.prepare('INSERT INTO arena_duels VALUES(?,?,?,?,?,NULL)').run(fixture.id, a.id, b.id, stake, status);
    });
  }

  // Each seat sees the public draw and its own resulting balance, never the other wallet.
  private closeDuel(d: Duel, result: ArenaResult, winner: 0 | 1 | null): ArenaReceipt[] {
    const { stake } = d;
    const q = quote(stake);
    let roll: number | null = null, bonus = 0;
    if (result === 'paid') {
      roll = this.draw();
      if (!Number.isInteger(roll) || roll < 0 || roll >= DRAW_SIZE) throw new RangeError('Invalid draw');
      if (roll < q.threshold) bonus = this.pool().jackpot + q.jackpot;
      this.db.prepare('UPDATE arena_pool SET jackpot=jackpot+?-?, fighterPool=fighterPool+?, clanPool=clanPool+? WHERE id=1')
        .run(q.jackpot, bonus, q.season / 2, q.season / 2);
    }
    const receipts = [d.a, d.b].map((id, seat) => {
      const returned = winner === null ? stake : winner !== seat ? 0 : result === 'forfeit' ? q.pot : q.payout + bonus;
      if (returned) this.credit(id, returned);
      return { result, stake, net: returned - stake, balance: this.available(id), roll, bonus };
    });
    this.db.prepare('UPDATE arena_duels SET status=?, receipts=? WHERE id=?').run(result, JSON.stringify(receipts), d.id);
    return receipts;
  }

  /** League calls this within the verdict transaction, before it persists the pair of receipts. */
  finish(fixture: Fixture, verdict: Verdict, awards: Awards): Awards {
    const w = verdict.winner;
    const decisive = w !== null && awards[w].result === 'win' && awards[1-w].result === 'loss';
    const complete = decisive && verdict.reason === 'settled' && verdict.rounds === 6 && awards[w].reason === 'settled';
    if (complete) {
      // A free ranked win counts too. Joining a winning clan just before rollover does not.
      const seat = fixture.pair[w]!;
      this.db.prepare('INSERT OR IGNORE INTO arena_contributors VALUES(?,?,?)')
        .run(awards[w].season, seat.id, seat.clanId ?? 0);
    }
    const d = this.db.prepare('SELECT * FROM arena_duels WHERE id=?').get(fixture.id) as Duel | undefined;
    if (!d) return awards;
    if (d.a !== fixture.pair[0]?.id || d.b !== fixture.pair[1]?.id) throw new Error('Arena seat mismatch');
    // A ranked walkover after a completed round forfeits the stake. Leaving before opening
    // losing cards cannot recover it. No draw or prize-pool points on a walkover.
    const forfeit = decisive && verdict.reason === 'forfeit' && verdict.rounds >= 1 && awards[w].reason === 'forfeit';
    const result = d.status !== 'locked' ? d.status : complete ? 'paid' : forfeit ? 'forfeit' : 'refund';
    const receipts = d.receipts ? JSON.parse(d.receipts) as ArenaReceipt[] :
      this.closeDuel(d, result, result === 'paid' || result === 'forfeit' ? w : null);
    const withReceipt = (seat: 0 | 1) => ({ ...awards[seat], extension: receipts[seat] });
    return [withReceipt(0), withReceipt(1)];
  }

  /** Snapshot ranks come from League. A missing eligible group carries its share forward. */
  rollover(season: string): void {
    if (!this.db.prepare('INSERT OR IGNORE INTO arena_closed VALUES(?)').run(season).changes) return;
    const {fighterPool: personal, clanPool: clans} = this.pool();
    if (!personal && !clans) return;
    const ranks = (kind: string) => this.db.prepare('SELECT id,rank FROM prizes WHERE season=? AND kind=? ORDER BY rank')
      .all(season, kind) as Participant[];
    const pay = (kind: string, rank: number, id: number, amount: number) => {
      if (!amount) return;
      this.db.prepare('INSERT INTO arena_prizes VALUES(?,?,?,?,?)').run(season, kind, rank, id, amount);
      this.credit(id, amount);
      const column = kind === 'player' ? 'fighterPool' : 'clanPool';
      this.db.prepare(`UPDATE arena_pool SET ${column}=${column}-? WHERE id=1`).run(amount);
    };
    const solo = ranks('player').filter(p => this.db.prepare(
      'SELECT 1 FROM arena_contributors WHERE season=? AND player=?').get(season, p.id));
    const prizes = divide(personal, solo.map(p => RULES.playerPrizes + 1 - p.rank));
    solo.forEach((p, i) => pay('player', p.rank, p.id, prizes[i]));
    const teams = ranks('clan').map(p => ({ ...p, members: this.db.prepare(`
      SELECT c.player FROM arena_contributors c JOIN players p ON p.id=c.player
      WHERE season=? AND c.clan=? AND p.clanId=c.clan ORDER BY c.player`).all(season, p.id) }))
      .filter(p => p.members.length > 0);
    const funds = divide(clans, teams.map(p => RULES.clanPrizes + 1 - p.rank));
    teams.forEach((p, i) => {
      const shares = divide(funds[i], p.members.map(() => 1));
      p.members.forEach((m, j) => pay('clan', p.rank, Number(m.player), shares[j]));
    });
  }
}
