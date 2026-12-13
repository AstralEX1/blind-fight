import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Awards, type Fixture, type League, noCups } from './league';
import type { DuelEvidence, DuelVerifier } from './duel-verifier';

type Stored = { id: string; evidence: string; pair: string; expires: number };
export type Receipt = (id: string, awards: Awards) => void;
const unranked = (why: 'offline'|'void'): Awards => [noCups(why), noCups(why)];

// A seat has already proved its game account to this room. Persist only what
// the public verifier needs while waiting for settlement. No signatures or hints.
export class DuelCredits {
  private listeners = new Map<string, WeakRef<Receipt>>();
  private polling = false;
  private readonly game: string;

  constructor(private db: DatabaseSync, game: string, private verifier: DuelVerifier, private now = Date.now) {
    this.game = game.toLowerCase();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pending_duels(
        id TEXT PRIMARY KEY, game TEXT NOT NULL, pair TEXT NOT NULL, evidence TEXT NOT NULL,
        expires INTEGER NOT NULL, due INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS duel_due ON pending_duels(game,due);
      DELETE FROM pending_duels WHERE id IN (SELECT id FROM results);
    `);
    this.db.prepare('DELETE FROM pending_duels WHERE expires <= ?').run(this.now());
  }

  // Take the lower bound before either client can create the D5 match.
  async checkpoint(): Promise<number | undefined> {
    try { return await this.verifier.checkpoint(); }
    catch { return undefined; }
  }

  enqueue(pair: Fixture['pair'], evidence: DuelEvidence, notify: Receipt): boolean {
    if (!pair[0] || !pair[1] || pair[0].id === pair[1].id) return false;
    const key = `d5:${createHash('sha256').update(`11155111/${this.game}/${evidence.id}`).digest('hex')}`;
    const rows = pair.map(p => ({ id:p!.id, clanId:p!.clanId, clan:p!.clan }));
    const now = this.now();
    const { changes } = this.db.prepare(`INSERT OR IGNORE INTO pending_duels(id,game,pair,evidence,expires,due)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM results WHERE id=?)`).run(
      key, this.game, JSON.stringify(rows), JSON.stringify(evidence), now + 2 * 3600_000, now, key);
    if (!changes) return false;
    this.listeners.set(key, new WeakRef(notify));
    return true;
  }

  // Serialise checks per evidence row, bound RPC concurrency, and keep the game ticker synchronous.
  async poll(league: League): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const now = this.now();
      const batch = this.db.prepare(`SELECT id,pair,evidence,expires FROM pending_duels
        WHERE game=? AND due<=? ORDER BY due,rowid LIMIT 3`).all(this.game, now) as Stored[];
      await Promise.all(batch.map(async row => {
        this.db.prepare('UPDATE pending_duels SET due=? WHERE id=?').run(now + 15_000, row.id);
        if (row.expires <= now) return this.complete(row.id, unranked('offline'));
        let winner: Awaited<ReturnType<DuelVerifier['verify']>>;
        try { winner = await this.verifier.verify(JSON.parse(row.evidence)); }
        catch { return this.complete(row.id, unranked('void')); }
        if (winner === undefined) return;
        if (winner !== 0 && winner !== 1 && winner !== null) return this.complete(row.id, unranked('void'));
        // finish is idempotent even if a crash occurs between its commit and retiring the pending row.
        const fixture = { id: row.id, pair: JSON.parse(row.pair) as Fixture['pair'] };
        const awards = league.finish(fixture, { winner, reason: 'settled', rounds: 6 }, 'duel');
        this.complete(row.id, awards);
      }));
    } finally { this.polling = false; }
  }

  private complete(id: string, awards: Awards) {
    this.db.prepare('DELETE FROM pending_duels WHERE id=?').run(id);
    const listener = this.listeners.get(id)?.deref();
    this.listeners.delete(id);
    listener?.(id, awards);
  }
}
