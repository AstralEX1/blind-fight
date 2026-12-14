import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { RULES, type Clan, type Fighter, type FighterProfile, type CupResult, type LeagueAction, type Prize, type Standings } from '../../game/src/league/types';
import { Gems, verifyWalletLink } from './gems';

export class LeagueError extends Error {}
type Seat = 0 | 1;
export interface Verdict { winner: Seat | null; reason: 'settled' | 'forfeit' | 'void'; rounds: number }
type Entrant = Pick<Fighter, 'id' | 'clanId' | 'clan'>;
export interface Fixture { id: string; pair: [Entrant | null, Entrant | null]; confirmed?: number }
export type Awards = [CupResult, CupResult];
// Optional in-process tournament rewards share a transaction with the result.
// The extension can add a receipt, never change rank or grant a skin.
export interface LeagueExtension {
  rollover?(previous: string): void;
  open?(fixture: Fixture, choices: [unknown,unknown], eligible: boolean): void;
  confirmed?(fixture: Fixture): number | undefined;
  finish?(fixture: Fixture, verdict: Verdict, awards: Awards): Awards;
  release?(fixture: Fixture): void;
  view?(id: number): unknown;
}
type Row = Record<string, unknown>;
const players = 'players', clans = 'clans';
const order = 'cups DESC, wins DESC, losses ASC, id ASC';
const playerBoard = `SELECT p.id,p.name,p.cups,p.wins,p.losses,p.draws,p.equipped,p.clanId,
  (SELECT name FROM clans WHERE id=p.clanId) clan, row_number() OVER(ORDER BY ${order}) rank FROM players p`;
const clanBoard = `SELECT c.id,c.name,c.cups,c.wins,c.losses,c.draws,
  (SELECT count(*) FROM players WHERE clanId=c.id) count,
  (SELECT count(*) FROM prizes WHERE kind='clan' AND id=c.id) banners,
  row_number() OVER(ORDER BY ${order}) rank FROM clans c WHERE active=1`;

function nameOf(value: unknown): string {
  const name = typeof value === 'string' ? value.normalize('NFKC').trim().replace(/ +/g,' ') : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{2,15}$/u.test(name))
    throw new LeagueError('Use 3–16 letters, numbers, spaces or . _ - and start with a letter or number.');
  return name;
}
function seasonAt(now: number) {
  const d = new Date(now);
  return { season: d.toISOString().slice(0, 7), ends: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) };
}
export function noCups(reason: CupResult['reason'], season = ''): CupResult {
  return { season, result: 'unranked', reason, delta: 0, cups: 0, clan: null, clanDelta: 0 };
}

// One authoritative rooms process. Only start()/finish() ever link a verified room to persistent scores.
export class League {
  private db: DatabaseSync;
  private extension?: LeagueExtension;
  readonly gems: Gems;
  /** S6: Secret League is the only ranking. The monthly Cup ladder only runs when a legacy test opts in. */
  private legacyRanking: boolean;
  constructor(filename: string, private clock = Date.now, extend?: (db: DatabaseSync) => LeagueExtension,
    options: { legacyRanking?: boolean } = {}) {
    this.legacyRanking = options.legacyRanking === true;
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS season (key INTEGER PRIMARY KEY CHECK(key=1), month TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS clans (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, folded TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
        cups INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS clan_names ON clans(folded) WHERE active=1;
      CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY, identity TEXT UNIQUE NOT NULL, name TEXT NOT NULL, folded TEXT UNIQUE NOT NULL,
        clanId INTEGER REFERENCES clans(id), equipped INTEGER NOT NULL DEFAULT 0,
        cups INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS members ON players(clanId);
      CREATE TABLE IF NOT EXISTS prizes (
        season TEXT NOT NULL, kind TEXT NOT NULL, rank INTEGER NOT NULL, id INTEGER NOT NULL,
        name TEXT NOT NULL, cups INTEGER NOT NULL, PRIMARY KEY(season,kind,rank));
      CREATE INDEX IF NOT EXISTS owners ON prizes(kind,id);
      CREATE TABLE IF NOT EXISTS results (
        id TEXT PRIMARY KEY, season TEXT NOT NULL, day INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL,
        awards TEXT NOT NULL, ranked INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS pairs ON results(day,a,b);
      CREATE TABLE IF NOT EXISTS activity (
        matchId TEXT NOT NULL REFERENCES results(id), player INTEGER NOT NULL, rival TEXT NOT NULL,
        result TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(matchId,player));
      CREATE INDEX IF NOT EXISTS recent ON activity(player);
    `);
    this.migrateProfiles();
    this.gems = new Gems(this.db);
    this.extension = extend?.(this.db);
    this.rollover();
  }
  /** Run `fn` atomically against this database (used by the Secret League reader for Gems). */
  atomic<T>(fn: () => T): T { return this.transaction(fn); }
  close(): void { this.db.close(); }
  private one<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }
  private all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }
  private run(sql: string, ...params: SQLInputValue[]) { return this.db.prepare(sql).run(...params); }
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  // Upgrade older rooms once, atomically. Activity stores each player's actual clipped delta in booking order.
  // Receipt seats are NOT sorted like results.a/b. Match the winning/losing seat by outcome, ignoring draws.
  private migrateProfiles(): void {
    if (this.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='fighter_careers'")) return;
    this.transaction(() => this.db.exec(`
      CREATE TABLE fighter_careers (
        player INTEGER PRIMARY KEY REFERENCES players(id), wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, bestCups INTEGER NOT NULL);
      CREATE TABLE clan_contributions (
        player INTEGER NOT NULL REFERENCES players(id), clan INTEGER NOT NULL REFERENCES clans(id),
        net INTEGER NOT NULL, partial INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(player,clan));
      INSERT INTO fighter_careers(player,wins,losses,draws,bestCups)
        SELECT player, sum(result='win'), sum(result='loss'), sum(result='draw'), max(cups)
        FROM (
          SELECT a.player, a.result, sum(a.delta) OVER (PARTITION BY a.player,r.season ORDER BY a.rowid) cups
          FROM activity a JOIN results r ON r.id=a.matchId WHERE r.ranked=1
        ) GROUP BY player;

      -- Historical awards contain clan names only. Never credit a new clan for a retired namesake.
      WITH names AS (
        SELECT name, max(CASE WHEN active=1 THEN id END) clan, count(*)>1 ambiguous FROM clans GROUP BY name
      )
      INSERT INTO clan_contributions(player,clan,net,partial)
        SELECT a.player, n.clan, CASE WHEN n.ambiguous THEN 0 ELSE sum(award.value->>'clanDelta') END, n.ambiguous
        FROM activity a JOIN results r ON r.id=a.matchId
        JOIN json_each(r.awards) award ON award.value->>'result'=a.result
        JOIN names n ON n.name=award.value->>'clan'
        WHERE r.ranked=1 AND r.season=(SELECT month FROM season) AND a.result IN ('win','loss')
          AND n.clan IS NOT NULL AND award.value->>'clanDelta'<>0
        GROUP BY a.player,n.clan;
    `));
  }

  // Close even across restarts. No fake winners for idle seasons. Each match belongs to its UTC verdict month.
  // S6: the monthly rollover is off. Prizes, cups and pools stay as history; nothing resets or pays out.
  rollover(now = this.clock()) {
    const current = seasonAt(now);
    if (!this.legacyRanking) return current;
    const previous = this.one<{ month: string }>('SELECT month FROM season')?.month;
    if (previous && previous > current.season) throw new LeagueError('Season clock unavailable. Try again later.');
    if (previous !== current.season) this.transaction(() => {
      if (previous) {
        for (const [kind, table, limit] of [['player', players, RULES.playerPrizes], ['clan', clans, RULES.clanPrizes]] as const) {
          this.run(`INSERT INTO prizes SELECT ?, ?, row_number() OVER(ORDER BY ${order}), id, name, cups
            FROM ${table} WHERE cups>0 ${kind === 'clan' ? 'AND active=1' : ''} ORDER BY ${order} LIMIT ?`, previous, kind, limit);
        }
        this.extension?.rollover?.(previous);
        this.run('DELETE FROM clan_contributions');
        for (const table of [players, clans]) this.run(`UPDATE ${table} SET cups=0,wins=0,losses=0,draws=0`);
      }
      this.run('INSERT OR REPLACE INTO season VALUES(1,?)', current.season);
    });
    return current;
  }

  identify(identity: string): number {
    const old = this.one('SELECT id FROM players WHERE identity=?', identity);
    if (old) return Number(old.id);
    const name = 'Rook ' + randomUUID().slice(0, 8).toUpperCase();
    return Number(this.run('INSERT INTO players(identity,name,folded) VALUES(?,?,?)', identity, name, name.toLowerCase()).lastInsertRowid);
  }
  profile(id: number) {
    const profile = this.one<Pick<Fighter,'id'|'name'|'clanId'|'clan'|'equipped'|'cups'>>(`SELECT p.id, p.name, p.clanId, c.name clan, p.equipped, p.cups
      FROM players p LEFT JOIN clans c ON c.id=p.clanId WHERE p.id=?`, id);
    if (!profile) throw new LeagueError('Fighter unavailable.');
    return profile;
  }
  private titles(id: number): Prize[] {
    return this.all<Prize>("SELECT season,kind,rank,id,name,cups FROM prizes WHERE kind='player' AND id=? ORDER BY season DESC LIMIT 12", id);
  }
  private publicFighter(id: number): FighterProfile {
    if (!Number.isSafeInteger(id) || id <= 0) throw new LeagueError('Fighter unavailable.');
    const player = this.one<Fighter>(`SELECT * FROM (${playerBoard}) WHERE id=?`, id);
    if (!player) throw new LeagueError('Fighter unavailable.');
    const career = this.one<FighterProfile['career']>('SELECT wins,losses,draws,bestCups FROM fighter_careers WHERE player=?', id)
      ?? { wins: 0, losses: 0, draws: 0, bestCups: 0 };
    const current = player.clanId === null ? null : this.one<{ net: number; partial: number }>(
      'SELECT net,partial FROM clan_contributions WHERE player=? AND clan=?', id, player.clanId);
    const sealed = this.one<{ played: number; wins: number }>(`SELECT count(*) played, coalesce(sum(result='win'),0) wins
      FROM activity WHERE player=? AND matchId GLOB 'd5:*'`, id);
    return { player, prizes: this.titles(id), career, contribution: current?.net ?? 0,
      ...(sealed?.played ? { sealed } : {}),
      ...(current?.partial ? { contributionPartial: true } : {}) };
  }
  /** `walletNonce` is the identity challenge this connection already answered; a wallet link must sign it. */
  request(id: number, action: LeagueAction, walletNonce = ''): Standings {
    const now = this.clock(), { season, ends } = this.rollover(now);
    if (!action || typeof action !== 'object') throw new LeagueError('Unknown league action.');
    const profile = this.profile(id);
    let filter = '', focus: number | null = profile.clanId;
    this.transaction(() => {
      switch (action.op) {
        case 'view':
          if (typeof action.search === 'string') filter = action.search.trim().slice(0, 16).toLowerCase();
          if (Number.isSafeInteger(action.clanId)) focus = action.clanId!;
          break;
        case 'rename': {
          const name = nameOf(action.name);
          if (this.one('SELECT id FROM players WHERE folded=? AND id<>?', name.toLowerCase(), id)) throw new LeagueError('That name is taken.');
          this.run('UPDATE players SET name=?,folded=? WHERE id=?', name, name.toLowerCase(), id);
          break;
        }
        case 'create':
        case 'join': {
          if (profile.clanId) throw new LeagueError('Leave your current clan first.');
          if (action.op === 'create') {
            const name = nameOf(action.name);
            if (this.one('SELECT id FROM clans WHERE folded=? AND active=1', name.toLowerCase())) throw new LeagueError('That clan already exists.');
            focus = Number(this.run('INSERT INTO clans(name,folded) VALUES(?,?)', name, name.toLowerCase()).lastInsertRowid);
          } else {
            if (!Number.isSafeInteger(action.clanId) || !this.one('SELECT id FROM clans WHERE id=? AND active=1', action.clanId))
              throw new LeagueError('This clan is no longer active.');
            if (Number(this.one('SELECT count(*) n FROM players WHERE clanId=?', action.clanId)?.n) >= RULES.seats)
              throw new LeagueError('This clan is full.');
            focus = action.clanId;
          }
          this.run('UPDATE players SET clanId=? WHERE id=?', focus, id);
          break;
        }
        case 'leave':
          if (!profile.clanId) throw new LeagueError('You are not in a clan.');
          this.run('UPDATE players SET clanId=NULL WHERE id=?', id);
          this.run('UPDATE clans SET active=0 WHERE id=? AND NOT EXISTS (SELECT 1 FROM players WHERE clanId=?)', profile.clanId, profile.clanId);
          focus = null;
          break;
        case 'equip':
          if (typeof action.enabled !== 'boolean' || (action.enabled && !this.one("SELECT 1 FROM prizes WHERE kind='player' AND id=?", id)))
            throw new LeagueError('Finish in the top 10 to unlock Solar Crown.');
          this.run('UPDATE players SET equipped=? WHERE id=?', Number(action.enabled), id);
          break;
        case 'wallet': {
          if (!walletNonce || action.nonce !== walletNonce || !verifyWalletLink(action.address, action.signature, action.nonce))
            throw new LeagueError('Wallet signature rejected. Reconnect and try again.');
          const linked = this.gems.link(id, action.address, now);
          if (linked === 'taken') throw new LeagueError('This wallet is linked to another fighter.');
          if (linked === 'other') throw new LeagueError('This fighter already has a linked wallet.');
          break;
        }
        default: throw new LeagueError('Unknown league action.');
      }
    });
    const clan = focus ? this.one<Clan>(`SELECT * FROM (${clanBoard}) WHERE id=?`, focus) : null;
    const board = <T>(query: string, table: 'players' | 'clans') => this.all<T>(
      `SELECT * FROM (${query}) WHERE id IN (SELECT id FROM ${table} WHERE instr(folded, ?) > 0) ORDER BY rank LIMIT 50`, filter);
    return {
      ...(action.op === 'view' && action.fighterId !== undefined ? { fighter: this.publicFighter(action.fighterId) } : {}),
      now, season, ends, extension: this.extension?.view?.(id), me: this.one<Fighter>(`SELECT * FROM (${playerBoard}) WHERE id=?`, id)!,
      players: board<Fighter>(playerBoard, players), clans: board<Clan>(clanBoard, clans),
      detail: clan ? {
        clan,
        members: this.all<Fighter>(`SELECT * FROM (${playerBoard}) WHERE clanId=? ORDER BY rank`, clan.id),
        banners: this.all<Prize>("SELECT * FROM prizes WHERE kind='clan' AND id=? ORDER BY season DESC LIMIT 6", clan.id),
      } : null,
      prizes: this.titles(id),
      podium: this.all<Prize>('SELECT * FROM prizes WHERE season=(SELECT max(season) FROM prizes) ORDER BY kind DESC, rank'),
      recent: this.all('SELECT rival, result, delta, reason FROM activity WHERE player=? ORDER BY rowid DESC LIMIT 5', id),
      wallet: this.gems.wallet(id), gems: this.gems.balance(id),
    };
  }

  start(ids: [number | null, number | null]): Fixture {
    const entrant = (id: number | null) => id ? this.profile(id) : null;
    return { id: randomUUID(), pair: [entrant(ids[0]), entrant(ids[1])] };
  }
  open(ids: [number | null, number | null], choices: [unknown, unknown]): Fixture {
    this.rollover();
    const fixture = this.start(ids);
    const extension = this.extension;
    if (!extension?.open) return fixture;
    // A failed lookup must roll back any reservations made while opening this fixture.
    this.transaction(() => {
      extension.open?.(fixture, choices, this.eligibility(fixture.pair) === null);
      const confirmed = extension.confirmed?.(fixture);
      if (confirmed === undefined) return;
      if (confirmed !== 0 && (!Number.isInteger(confirmed) || confirmed < 1 || confirmed > 255 ||
        confirmed !== choices[0] || confirmed !== choices[1])) throw new LeagueError('Invalid room choice.');
      fixture.confirmed = confirmed;
    });
    return fixture;
  }
  private capped(a: number, b: number, day: number): boolean {
    return Number(this.one('SELECT count(*) n FROM results WHERE day=? AND a=? AND b=? AND ranked=1', day, Math.min(a,b), Math.max(a,b))?.n) >= RULES.dailyPairLimit;
  }
  eligibility([a,b]: Fixture['pair'], now = this.clock()): 'friendly' | 'limit' | null {
    if (!a || !b || a.id === b.id || (a.clanId && a.clanId === b.clanId)) return 'friendly';
    return this.capped(a.id, b.id, Math.floor(now / 86400000)) ? 'limit' : null;
  }
  release(fixture: Fixture): void { this.extension?.release?.(fixture); }
  finish({ id, pair }: Fixture, verdict: Verdict, source: 'room' | 'duel' = 'room'): Awards {
    const now = this.clock(), { season } = this.rollover(now);
    return this.transaction(() => {
      const prior = this.one<{ awards: string }>('SELECT awards FROM results WHERE id=?', id);
      if (prior) return JSON.parse(prior.awards) as Awards;
      const [a,b] = pair;
      const reason = verdict.reason === 'void' || verdict.rounds < (verdict.reason === 'settled' ? 6 : 1) ||
        (verdict.reason === 'forfeit' && verdict.winner === null) ? 'void' : this.eligibility(pair, now);
      // `outcome` is what the economy extension settles stakes on. It equals `awards` on the legacy ladder.
      const save = (awards: Awards, outcome: Awards = awards): Awards => {
        const extra = source === 'room' && this.extension?.finish?.({ id, pair }, verdict, structuredClone(outcome));
        if (extra) for (const seat of [0, 1] as const) {
          if (extra[seat].extension !== undefined) awards[seat].extension = extra[seat].extension;
        }
        const i = a?.id ?? 0, j = b?.id ?? 0;
        // `ranked` keeps feeding the daily pair limit for credit stakes, even with no cups.
        this.run('INSERT INTO results VALUES(?,?,?,?,?,?,?)', id, season, Math.floor(now / 86400000), Math.min(i,j), Math.max(i,j),
          JSON.stringify(awards), Number(outcome[0].result !== 'unranked'));
        return awards;
      };
      if (reason || !a || !b) return save([noCups(reason ?? 'friendly', season), noCups(reason ?? 'friendly', season)]);
      if (!this.legacyRanking) {
        // S6: Classic, Ranked and FHE duels write no cups, standings, careers or clan contributions.
        const decided = (seat: Seat): CupResult => ({ season, delta: 0, cups: 0, clan: null, clanDelta: 0, reason: verdict.reason,
          result: verdict.winner === null ? 'draw' : verdict.winner === seat ? 'win' : 'loss' });
        return save([noCups('friendly', season), noCups('friendly', season)], [decided(0), decided(1)]);
      }
      const current = [this.profile(a.id), this.profile(b.id)];
      const score = (seat: Seat, entry: Entrant): CupResult => {
        const draw = verdict.winner === null, won = verdict.winner === seat;
        const change = draw ? 0 : won ? RULES.win : -RULES.loss;
        const column = draw ? 'draws' : won ? 'wins' : 'losses';
        const update = (table: 'players' | 'clans', key: number) => {
          const before = Number(this.one(`SELECT cups FROM ${table} WHERE id=?`, key)!.cups);
          const delta = Math.max(0, before + change) - before;
          this.run(`UPDATE ${table} SET cups=cups+?, ${column}=${column}+1 WHERE id=?`, delta, key);
          return { delta, cups: before + delta };
        };
        const { delta, cups } = update(players, entry.id);
        const clanDelta = entry.clanId ? update(clans, entry.clanId).delta : 0;
        this.run(`INSERT INTO fighter_careers(player,${column},bestCups) VALUES(?,1,?)
          ON CONFLICT(player) DO UPDATE SET ${column}=${column}+1, bestCups=max(bestCups,excluded.bestCups)`, entry.id, cups);
        if (entry.clanId && clanDelta) this.run(`INSERT INTO clan_contributions(player,clan,net) VALUES(?,?,?)
          ON CONFLICT(player,clan) DO UPDATE SET net=net+excluded.net`, entry.id, entry.clanId, clanDelta);
        return { season, delta, cups, clan: entry.clan, clanDelta, result: draw ? 'draw' : won ? 'win' : 'loss', reason: verdict.reason };
      };
      const awards: Awards = [score(0,a), score(1,b)];
      save(awards);
      awards.forEach((award, i) => this.run('INSERT INTO activity VALUES(?,?,?,?,?,?)', id, current[i].id, current[1-i].name, award.result, award.delta, award.reason));
      return awards;
    });
  }
}
